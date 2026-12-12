// ============================================================================
// KASVILLAGE FROST QR SIGNER — 2-device vault over camera/QR transport
// ============================================================================
// Pure logic — NO UI, NO storage, NO fetch. All crypto is IMPORTED from
// canonical_agreement_steps.ts (L1-proven). This module adds ONLY:
//   1. Vault setup (pubkey exchange -> shared FROST address, fixed counter)
//   2. Vault spend templates (arbitrary recipient + change back to vault)
//   3. Cosigner verify+sign (cosigner receives nothing; human confirms recipient)
//   4. Chunked QR codec (templates exceed one QR frame)
//
// Flow:
//   SETUP  : phone shows setup QR -> cosigner scans, shows its setup QR ->
//            both call deriveVault() -> SAME address + verification code.
//   SPEND  : phone vaultBuildSpendTemplate() -> chunked QR#1 -> cosigner
//            vaultCosignTemplate() (verify, human-confirm, sign; k dies here)
//            -> QR#2 -> phone vaultAggregate() -> buildTxBody -> broadcast
//            via existing submit path. Phone MUST destroy nonces after.
//
// Nonce rules inherited unchanged: one k per input, k exists only during
// the ceremony, reuse leaks the wallet key.
// ============================================================================

import { sha256 } from '@noble/hashes/sha256';
import { secp256k1 as _secp } from '@noble/curves/secp256k1';
import {
  deriveAggregateKey,
  deriveAddress,
  p2pkScript,
  isPureP2PK,
  assertLMatch,
  verificationCode,
  computeSighash,
  generateNonce,
  partialSign2,
  aggregateSigs,
  verifySig,
  buildTxBody,
  encodeTemplate,
  parseTemplate,
  encodeResponse,
  parseResponse,
  type TxTemplate,
  type SellerResponse,
  type FrostNonce,
  type CanonicalInput,
  type CanonicalOutput,
} from './canonical_agreement_steps';

// ============================================================================
// HELPERS (local, no crypto)
// ============================================================================

function hexToBytes(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++)
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}
function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export type KaspaNetwork = 'mainnet' | 'testnet-10' | 'testnet-11';

// ============================================================================
// SECTION 1: VAULT IDENTITY
// ============================================================================

/** Deterministic counter from vaultId — same formula as deriveFrostAddressLocal. */
export function vaultCounterFromId(vaultId: string): number {
  return Number(
    BigInt('0x' + bytesToHex(sha256(new TextEncoder().encode(vaultId)))) % 2147483646n
  ) + 1;
}

export interface VaultInfo {
  vaultId: string;
  counter: number;
  network: KaspaNetwork;
  myPubkey: string;        // compressed 33-byte hex
  cosignerPubkey: string;  // compressed 33-byte hex
  aggXOnly: string;
  p2sh?: boolean;          // KV_VAULT_P2SH: vault lives at the HASHED address (chain never shows the key)
  address: string;
  escrowScript: string;    // p2pkScript(aggXOnly)
  verificationCode: string; // both devices display; humans compare
  createdAt: number;
  paperCosign?: boolean;    // KV_PAPER_COSIGN: cosigner is a paper/QR key, not a second phone
}

/**
 * Derive the shared vault from both pubkeys. BOTH devices call this and MUST
 * display the SAME address + verification code before any funds move.
 */
export function deriveVault(params: {
  vaultId: string;
  myPubkey: string;
  cosignerPubkey: string;
  network: KaspaNetwork;
  p2sh?: boolean;          // KV_VAULT_P2SH: true = hashed address; MUST match what the vault was created with
}): VaultInfo {
  const counter = vaultCounterFromId(params.vaultId);
  const agg = deriveAggregateKey(params.myPubkey, params.cosignerPubkey, counter);
  const SQ = require('./kv_savings_core');
  return {
    vaultId: params.vaultId,
    counter,
    network: params.network,
    myPubkey: params.myPubkey,
    cosignerPubkey: params.cosignerPubkey,
    aggXOnly: agg.aggXOnly,
    address: params.p2sh ? SQ.sqP2shAddress(agg.aggXOnly, params.network) : deriveAddress(agg.aggXOnly, params.network),
    escrowScript: params.p2sh ? SQ.sqP2shScript(agg.aggXOnly) : p2pkScript(agg.aggXOnly),
    ...(params.p2sh ? { p2sh: true } : {}),
    verificationCode: verificationCode(params.myPubkey, params.cosignerPubkey),
    createdAt: Date.now(),
  };
}

// ---------------------------------------------------------------------------
// Setup QR (single frame — fits easily)
// ---------------------------------------------------------------------------

export interface VaultSetupPayload {
  type: 'kvv_setup' | 'kvv_setup2';
  pubkey: string;
  vaultId: string;
  network: KaspaNetwork;
  name?: string;
  pv: 1 | 2;               // KV_VAULT_P2SH: 2 = this phone derives the HASHED vault address
}

/** New phones emit kvv_setup2 (hashed vault). An un-updated phone cannot parse it, so a mixed
 *  pair fails LOUDLY instead of the two phones silently deriving different addresses.
 *  Pass legacy=true (responder mirroring an old phone) to emit the old payload. */
export function makeVaultSetupQR(p: {
  pubkey: string; vaultId: string; network: KaspaNetwork; name?: string; legacy?: boolean;
}): string {
  const { legacy, ...rest } = p;
  const payload: VaultSetupPayload = { type: legacy ? 'kvv_setup' : 'kvv_setup2', ...rest, pv: legacy ? 1 : 2 };
  return JSON.stringify(payload);
}

export function parseVaultSetupQR(data: string): VaultSetupPayload | null {
  try {
    const obj = JSON.parse(data);
    if ((obj.type !== 'kvv_setup' && obj.type !== 'kvv_setup2') || !obj.pubkey || !obj.vaultId || !obj.network) return null;
    if (typeof obj.pubkey !== 'string' || obj.pubkey.length !== 66) return null;
    obj.pv = obj.type === 'kvv_setup2' ? 2 : 1;
    return obj as VaultSetupPayload;
  } catch { return null; }
}

// ============================================================================
// SECTION 2: SPEND — PHONE SIDE (build template)
// ============================================================================

/**
 * Build a vault spend template: pays recipientScript, change back to the vault.
 * One fresh k per input (same rule as buyerBuildTemplate). Phone keeps nonces
 * ONLY until vaultAggregate returns, then destroys them.
 */
/** [KV_VAULT_FEE_SHAPE] canonical vault min fee for the ACTUAL template shape (builder + verifier). */
export function vaultMinFee(inputCount: number, outputCount: number): bigint {
  return BigInt(inputCount * 115000 + outputCount * 48000 + 5000);
}
/** Highest fee an honest builder declares for this shape: a 1-output template may absorb
 *  change up to the 2-output fee + 600-sompi dust boundary. */
export function vaultMaxHonestFee(inputCount: number, outputCount: number): bigint {
  return outputCount === 1 ? vaultMinFee(inputCount, 2) + 600n : vaultMinFee(inputCount, outputCount);
}

export function vaultBuildSpendTemplate(params: {
  vault: VaultInfo;
  privateKeyHex: string;   // phone's key
  utxos: { txId: string; index: number; amount: string; scriptPubKey: string }[];
  recipientScript: string; // full scriptPubKey hex (pure P2PK)
  amountSompi: bigint;
  fee?: bigint;
}): {
  template: TxTemplate;
  templateB64: string;
  nonces: FrostNonce[];
  sighashes: string[];
} | { error: string } {
  const { vault, privateKeyHex, recipientScript, amountSompi } = params;

  if (!isPureP2PK(recipientScript)) {
    return { error: 'Recipient script is not standard P2PK — refusing.' };
  }

  const sorted = [...params.utxos].sort((a, b) => a.txId.localeCompare(b.txId));
  // Every input must be the vault escrow script — signing anything else is not a vault spend.
  for (let i = 0; i < sorted.length; i++) {
    if (sorted[i].scriptPubKey !== vault.escrowScript) {
      return { error: 'Input ' + i + ' is not a vault UTXO (script mismatch).' };
    }
  }

  const totalIn = sorted.reduce((s, u) => s + BigInt(u.amount), 0n);
  // [KV_VAULT_FEE_SHAPE] fee for the ACTUAL output count: 2 (recipient + change) when the
  // change is non-dust, else 1 output with the leftover absorbed into the declared fee.
  const fee2 = params.fee || vaultMinFee(sorted.length, 2);
  const fee1 = params.fee || vaultMinFee(sorted.length, 1);
  if (amountSompi + fee1 > totalIn) {
    return { error: 'Insufficient vault balance: need ' + (amountSompi + fee1) + ', have ' + totalIn };
  }

  const change = totalIn - amountSompi - fee2;
  const outputs: { v: string; s: string }[] = [{ v: amountSompi.toString(), s: recipientScript }];
  // [KV_VAULT_FEE_EXACT] dust change is absorbed into the DECLARED fee so the
  // cosigner's check (declared fee == sum(in) - sum(out)) holds exactly.
  let declaredFee = fee2;
  if (change > 600n) outputs.push({ v: change.toString(), s: vault.escrowScript }); // change stays in vault
  else declaredFee = totalIn - amountSompi; // 1 output: fee1 + leftover (<= fee2 - fee1 + 600)

  const nonces: FrostNonce[] = sorted.map(() =>
    generateNonce(privateKeyHex, vault.myPubkey, vault.cosignerPubkey, vault.counter)
  );

  const template: TxTemplate = {
    u: sorted.map((u) => ({ t: u.txId, i: u.index, a: u.amount, s: u.scriptPubKey })),
    o: outputs,
    f: declaredFee.toString(),
    R: nonces.map((n) => n.R_hex),
    R2: nonces.map((n) => n.R2_hex as string), // KV_MUSIG2: a hijacked cosigner can't run the dust/ROS forgery
    agr: 'VAULT_' + vault.vaultId,
    lt: '0',
  };

  const inputs: CanonicalInput[] = template.u.map((u) => ({
    txId: u.t, index: u.i, value: BigInt(u.a), scriptPubKey: u.s,
  }));
  const canonOutputs: CanonicalOutput[] = template.o.map((o) => ({
    value: BigInt(o.v), script: o.s,
  }));
  const sighashes: string[] = [];
  for (let i = 0; i < inputs.length; i++) {
    sighashes.push(bytesToHex(computeSighash(inputs, canonOutputs, i, 0n)));
  }

  return { template, templateB64: encodeTemplate(template), nonces, sighashes };
}

// ============================================================================
// SECTION 3: SPEND — COSIGNER SIDE (verify + human confirm + sign)
// ============================================================================

/**
 * Verify a vault spend template on the cosigner device. The cosigner receives
 * nothing, so the safety argument is:
 *   (a) every input is THE vault escrow (assertLMatch throws otherwise),
 *   (b) all outputs are pure P2PK, no inflation, fee sane, lockTime 0,
 *   (c) a HUMAN confirms the recipient script + amount shown on screen.
 * Returns the display info; caller shows it and only then calls vaultCosignTemplate.
 */
export function vaultVerifySpendTemplate(
  template: TxTemplate,
  vault: VaultInfo,
): {
  valid: boolean;
  error?: string;
  recipientScript?: string;   // for human display (decode to address in UI)
  amountSompi?: bigint;
  changeSompi?: bigint;
  feeSompi?: bigint;
  /** [KV_VAULT_ALL_OUTPUTS] every non-change output (what actually leaves the vault). */
  outputs?: { script: string; sompi: bigint }[];
  /** Real fee = sum(inputs) - sum(outputs). Equals feeSompi when valid. */
  computedFeeSompi?: bigint;
  declaredFeeSompi?: bigint;
} {
  if (!Array.isArray(template.R) || template.R.length !== template.u.length) {
    return { valid: false, error: 'Template must carry one R nonce per input (v2).' };
  }
  if (template.agr !== 'VAULT_' + vault.vaultId) {
    return { valid: false, error: 'Template is for a different vault (' + template.agr + ').' };
  }
  if (BigInt(template.lt || '0') !== 0n) {
    return { valid: false, error: 'Vault spend must have no lockTime.' };
  }
  for (let i = 0; i < template.u.length; i++) {
    if (template.u[i].s !== vault.escrowScript) {
      return { valid: false, error: 'Input ' + i + ' is not this vault\'s escrow script.' };
    }
  }
  if (template.o.length < 1 || template.o.length > 2) {
    return { valid: false, error: 'Vault spend must have 1-2 outputs, saw ' + template.o.length };
  }
  for (let i = 0; i < template.o.length; i++) {
    // KV_VAULT_P2SH: change back to a hashed vault is its own escrow script, not pure P2PK
    if (template.o[i].s !== vault.escrowScript && !isPureP2PK(template.o[i].s)) {
      return { valid: false, error: 'Output ' + i + ' is not standard P2PK — possible covenant.' };
    }
  }

  const totalIn = template.u.reduce((s, u) => s + BigInt(u.a), 0n);
  const totalOut = template.o.reduce((s, o) => s + BigInt(o.v), 0n);
  const fee = BigInt(template.f);
  if (totalOut + fee > totalIn) {
    return { valid: false, error: 'Inflation: outputs + fee exceed inputs.' };
  }
  // [KV_VAULT_REAL_FEE] the fee the network actually takes is in - out. A
  // declared fee lower than that hides burned funds from the human.
  const computedFee = totalIn - totalOut;
  if (computedFee !== fee) {
    return {
      valid: false,
      error: 'Fee mismatch: request declares ' + fee + ' sompi but inputs - outputs = ' + computedFee +
        ' sompi. Refusing to sign.',
    };
  }
  const minFee = vaultMinFee(template.u.length, template.o.length); // [KV_VAULT_FEE_SHAPE]
  if (computedFee < minFee) {
    return { valid: false, error: 'Fee too low: ' + computedFee + ' < ' + minFee };
  }

  // [KV_VAULT_ALL_OUTPUTS] change = pays back to the vault; EVERY other output is a recipient.
  let change = 0n;
  const recipients: { script: string; sompi: bigint }[] = [];
  for (const o of template.o) {
    if (o.s === vault.escrowScript) change += BigInt(o.v);
    else recipients.push({ script: o.s, sompi: BigInt(o.v) });
  }
  const selfSweep = recipients.length === 0;
  const sent = selfSweep ? totalOut : recipients.reduce((s, r) => s + r.sompi, 0n);

  // Absurd-fee guard: > 1 KAS, or > 10% of the amount sent (the standard
  // minimum fee for this template shape is always allowed).
  const ONE_KAS = 100_000_000n;
  if (computedFee > ONE_KAS) {
    return { valid: false, error: 'Fee is absurd: ' + computedFee + ' sompi (> 1 KAS). Refusing to sign.' };
  }
  if (computedFee * 10n > sent && computedFee > vaultMaxHonestFee(template.u.length, template.o.length) + 1000n) { // [KV_VAULT_FEE_SHAPE]
    return {
      valid: false,
      error: 'Fee is absurd: ' + computedFee + ' sompi is more than 10% of the ' + sent +
        ' sompi being sent. Refusing to sign.',
    };
  }

  if (selfSweep) {
    // Self-sweep (consolidation back into vault) — allowed, recipient IS the vault
    return {
      valid: true,
      recipientScript: vault.escrowScript,
      amountSompi: totalOut,
      changeSompi: 0n,
      feeSompi: computedFee,
      outputs: [],
      computedFeeSompi: computedFee,
      declaredFeeSompi: fee,
    };
  }
  return {
    valid: true,
    recipientScript: recipients[0].script,
    amountSompi: sent,
    changeSompi: change,
    feeSompi: computedFee,
    outputs: recipients,
    computedFeeSompi: computedFee,
    declaredFeeSompi: fee,
  };
}

/**
 * Cosigner signs after the human confirmed. k is born and dies inside this call.
 */
export function vaultCosignTemplate(params: {
  privateKeyHex: string;   // cosigner's key
  vault: VaultInfo;        // cosigner's own VaultInfo (its myPubkey = cosigner key)
  template: TxTemplate;
}): { response: SellerResponse; responseB64: string } | { error: string } {
  const { privateKeyHex, vault, template } = params;

  const v = vaultVerifySpendTemplate(template, vault);
  if (!v.valid) return { error: v.error || 'Vault template verification failed' };
  if (!Array.isArray(template.R2) || template.R2.length !== template.u.length) {
    return { error: 'This vault template uses the old one-nonce signing - update KasVillage on both devices and build a fresh one.' };
  }

  const agg = deriveAggregateKey(vault.myPubkey, vault.cosignerPubkey, vault.counter);
  assertLMatch(agg, template.u, 'vaultCosignTemplate', vault.counter); // [L-GUARD]

  const inputs: CanonicalInput[] = template.u.map((u) => ({
    txId: u.t, index: u.i, value: BigInt(u.a), scriptPubKey: u.s,
  }));
  const outputs: CanonicalOutput[] = template.o.map((o) => ({
    value: BigInt(o.v), script: o.s,
  }));

  const partials: string[] = [];
  const myR: string[] = [];
  const myR2: string[] = [];
  for (let i = 0; i < inputs.length; i++) {
    const nonce = generateNonce(privateKeyHex, vault.myPubkey, vault.cosignerPubkey, vault.counter); // fresh (k, k2) per input
    myR.push(nonce.R_hex); myR2.push(nonce.R2_hex as string);
    const shHex = bytesToHex(computeSighash(inputs, outputs, i, 0n));
    partials.push(partialSign2(nonce, template.R[i], (template.R2 as string[])[i], agg.aggXOnly, shHex).s_hex);
  }

  const response: SellerResponse = { R: myR, R2: myR2, s: partials };
  return { response, responseB64: encodeResponse(response) };
}

// ============================================================================
// SECTION 4: SPEND — PHONE FINAL (aggregate + verify)
// ============================================================================

/**
 * Aggregate phone + cosigner partials, verify BIP340 per input, build tx body.
 * Caller broadcasts txBody via the existing submit path and MUST destroy nonces.
 */
export function vaultAggregate(params: {
  nonces: FrostNonce[];
  vault: VaultInfo;
  template: TxTemplate;
  cosignerResponse: SellerResponse;
}): { txBody: object; signatures: string[] } | { error: string } {
  const { nonces, vault, template, cosignerResponse } = params;

  if (!Array.isArray(nonces) || nonces.length !== template.u.length) {
    return { error: 'Have ' + (Array.isArray(nonces) ? nonces.length : 0) + ' nonce(s) for ' + template.u.length + ' input(s).' };
  }
  if (!Array.isArray(cosignerResponse.R) || cosignerResponse.R.length !== template.u.length) {
    return { error: 'Cosigner sent wrong R count — possible k reuse. Do NOT broadcast.' };
  }
  if (cosignerResponse.s.length !== template.u.length) {
    return { error: 'Cosigner sent ' + cosignerResponse.s.length + ' partial(s) for ' + template.u.length + ' input(s).' };
  }
  // KV_MUSIG2: two-nonce only, and the stored nonces must be the ones in the template.
  if (!Array.isArray(template.R2) || template.R2.length !== template.u.length) return { error: 'Vault template is one-nonce - build a fresh one.' };
  if (!Array.isArray(cosignerResponse.R2) || cosignerResponse.R2.length !== template.u.length) return { error: 'Cosigner answered with the old one-nonce signing. Do NOT broadcast - update KasVillage on the cosigner.' };
  for (let i = 0; i < nonces.length; i++) {
    if (nonces[i].k2 === undefined || nonces[i].R_hex !== template.R[i] || nonces[i].R2_hex !== template.R2[i]) return { error: 'Stored nonces do not match this template - build a fresh one.' };
  }

  const agg = deriveAggregateKey(vault.myPubkey, vault.cosignerPubkey, vault.counter);
  assertLMatch(agg, template.u, 'vaultAggregate', vault.counter); // [L-GUARD]

  const inputs: CanonicalInput[] = template.u.map((u) => ({
    txId: u.t, index: u.i, value: BigInt(u.a), scriptPubKey: u.s,
  }));
  const outputs: CanonicalOutput[] = template.o.map((o) => ({
    value: BigInt(o.v), script: o.s,
  }));

  const signatures: string[] = [];
  for (let i = 0; i < inputs.length; i++) {
    const shHex = bytesToHex(computeSighash(inputs, outputs, i, 0n));
    const myPartial = partialSign2(nonces[i], cosignerResponse.R[i], (cosignerResponse.R2 as string[])[i], agg.aggXOnly, shHex);
    const sigHex = aggregateSigs(myPartial.R_agg_x_hex, myPartial.s_hex, cosignerResponse.s[i]);
    if (!verifySig(sigHex, shHex, agg.aggXOnly)) {
      return { error: 'Input ' + i + ' failed BIP340 verification. Aborting.' };
    }
    signatures.push(sigHex);
  }

  // KV_VAULT_P2SH: a hashed vault's inputs reveal the aggregate-key script at spend time
  return { txBody: buildTxBody(template, signatures, vault.p2sh ? p2pkScript(agg.aggXOnly) : undefined), signatures };
}

// ============================================================================
// SECTION 5: CHUNKED QR CODEC
// ============================================================================
// Templates exceed one QR frame. Frame format (string, QR-friendly):
//   KVQ1|<sid>|<kind>|<seq>/<tot>|<chunk>
// sid  = 8-hex session id (sha256 of full payload, first 8)
// kind = 'T' (templateB64) | 'S' (responseB64)
// Animated-QR style: UI loops all frames; scanner collects until complete.

export const QR_CHUNK_SIZE = 280;

export interface QrFrameSet {
  sid: string;
  kind: 'T' | 'S';
  frames: string[];
}

export function chunkForQR(payloadB64: string, kind: 'T' | 'S', chunkSize = QR_CHUNK_SIZE): QrFrameSet {
  const sid = bytesToHex(sha256(new TextEncoder().encode(payloadB64))).slice(0, 8);
  const frames: string[] = [];
  const tot = Math.max(1, Math.ceil(payloadB64.length / chunkSize));
  for (let i = 0; i < tot; i++) {
    frames.push('KVQ1|' + sid + '|' + kind + '|' + (i + 1) + '/' + tot + '|' + payloadB64.slice(i * chunkSize, (i + 1) * chunkSize));
  }
  return { sid, kind, frames };
}

export class QrAssembler {
  private sid: string | null = null;
  private kind: 'T' | 'S' | null = null;
  private total = 0;
  private chunks = new Map<number, string>();

  /** Feed one scanned frame. Returns progress; payload set when complete. */
  feed(frame: string): { ok: boolean; have: number; total: number; kind?: 'T' | 'S'; payloadB64?: string; error?: string } {
    const parts = frame.split('|');
    if (parts.length !== 5 || parts[0] !== 'KVQ1') {
      return { ok: false, have: this.chunks.size, total: this.total, error: 'Not a KVQ1 frame' };
    }
    const [, sid, kind, seqTot, chunk] = parts;
    if (kind !== 'T' && kind !== 'S') return { ok: false, have: this.chunks.size, total: this.total, error: 'Bad kind' };
    const m = seqTot.match(/^(\d+)\/(\d+)$/);
    if (!m) return { ok: false, have: this.chunks.size, total: this.total, error: 'Bad seq' };
    const seq = parseInt(m[1], 10), tot = parseInt(m[2], 10);
    if (seq < 1 || seq > tot) return { ok: false, have: this.chunks.size, total: this.total, error: 'Seq out of range' };

    if (this.sid === null) { this.sid = sid; this.kind = kind as 'T' | 'S'; this.total = tot; }
    else if (this.sid !== sid) return { ok: false, have: this.chunks.size, total: this.total, error: 'Frame from a different session — reset and rescan' };
    else if (this.total !== tot || this.kind !== kind) return { ok: false, have: this.chunks.size, total: this.total, error: 'Inconsistent frame set' };

    this.chunks.set(seq, chunk);

    if (this.chunks.size === this.total) {
      let payload = '';
      for (let i = 1; i <= this.total; i++) payload += this.chunks.get(i) || '';
      // Integrity: sid must match reassembled payload
      const check = bytesToHex(sha256(new TextEncoder().encode(payload))).slice(0, 8);
      if (check !== this.sid) {
        this.reset();
        return { ok: false, have: 0, total: 0, error: 'Checksum mismatch — rescan from the start' };
      }
      return { ok: true, have: this.total, total: this.total, kind: this.kind!, payloadB64: payload };
    }
    return { ok: true, have: this.chunks.size, total: this.total, kind: this.kind! };
  }

  reset(): void { this.sid = null; this.kind = null; this.total = 0; this.chunks.clear(); }
}

// Convenience: full-payload helpers
export function templateToQRFrames(templateB64: string): QrFrameSet { return chunkForQR(templateB64, 'T'); }
export function responseToQRFrames(responseB64: string): QrFrameSet { return chunkForQR(responseB64, 'S'); }
export function parseAssembledTemplate(payloadB64: string): TxTemplate | null { return parseTemplate(payloadB64); }
export function parseAssembledResponse(payloadB64: string): SellerResponse | null { return parseResponse(payloadB64); }

// ============================================================================
// EXPORTS SUMMARY
// ============================================================================
// Vault identity : vaultCounterFromId, deriveVault, makeVaultSetupQR, parseVaultSetupQR
// Phone (spend)  : vaultBuildSpendTemplate, vaultAggregate
// Cosigner       : vaultVerifySpendTemplate, vaultCosignTemplate
// QR transport   : chunkForQR, QrAssembler, templateToQRFrames, responseToQRFrames,
//                  parseAssembledTemplate, parseAssembledResponse
// ============================================================================


// ============================================================================
// SECTION 6: PAPER COSIGN KEY (KV_PAPER_COSIGN)
// ============================================================================
// The cosigner can be a key that lives only on paper: shown ONCE as a QR + 64 hex at setup,
// never stored. At spend time it is scanned (or typed), signs with fresh two-nonce values,
// and is dropped. Format: KVCK1|<vaultId>|<network>|<64-hex private key>
// ============================================================================

export function makePaperCosignKey(vaultId: string, network: KaspaNetwork, p2sh = false): { privHex: string; pubkey: string; qr: string } {
  const privHex = bytesToHex((_secp as any).utils.randomPrivateKey());
  const pubkey = bytesToHex(_secp.getPublicKey(hexToBytes(privHex), true));
  // KVCK2 = the vault this key cosigns lives at a HASHED address (restore must re-derive it that way)
  return { privHex, pubkey, qr: (p2sh ? 'KVCK2|' : 'KVCK1|') + vaultId + '|' + network + '|' + privHex };
}

/** Accepts the full KVCK1 QR text, or just the 64 hex characters (typed from paper). */
export function parsePaperCosignKey(raw: string, vault: VaultInfo): { privHex: string } | { error: string } {
  const t = String(raw || '').trim();
  let privHex = '';
  if (t.startsWith('KVCK1|') || t.startsWith('KVCK2|')) {
    const [, vid, net, k] = t.split('|');
    if (vid !== vault.vaultId) return { error: 'This cosign key belongs to a different vault.' };
    if (net !== vault.network) return { error: 'This cosign key is for ' + net + ', the vault is on ' + vault.network + '.' };
    privHex = String(k || '').toLowerCase();
  } else {
    privHex = t.replace(/[^0-9a-fA-F]/g, '').toLowerCase();
  }
  if (!/^[0-9a-f]{64}$/.test(privHex)) return { error: 'Not a cosign key (expected the QR or 64 hex characters).' };
  let pub = '';
  try { pub = bytesToHex(_secp.getPublicKey(hexToBytes(privHex), true)); } catch { return { error: 'Invalid key.' }; }
  if (pub !== vault.cosignerPubkey) return { error: 'This key does not match this vault\'s cosigner - check the paper.' };
  return { privHex };
}

/** Cosign a spend template with the scanned paper key (verify -> two-nonce sign). */
export function paperCosignTemplate(vault: VaultInfo, privHex: string, template: TxTemplate): { response: SellerResponse; responseB64: string } | { error: string } {
  const cosignerView: VaultInfo = { ...vault, myPubkey: vault.cosignerPubkey, cosignerPubkey: vault.myPubkey };
  return vaultCosignTemplate({ privateKeyHex: privHex, vault: cosignerView, template });
}

/** Recovery: rebuild a paper-cosign vault on a (new) phone from the restored wallet key
 *  plus the paper QR (which carries the vault id and network). Nothing secret is stored. */
export function restorePaperVault(raw: string, myPubkey: string): { vault: VaultInfo } | { error: string } {
  const t = String(raw || '').trim();
  if (!t.startsWith('KVCK1|') && !t.startsWith('KVCK2|')) return { error: 'Scan the cosign QR from your paper (it starts with KVCK).' };
  const p2sh = t.startsWith('KVCK2|'); // KV_VAULT_P2SH: KVCK2 vaults live at the hashed address
  const [, vid, net, k] = t.split('|');
  const privHex = String(k || '').toLowerCase();
  if (!vid || !/^[0-9a-f]{64}$/.test(privHex) || !['mainnet', 'testnet-10', 'testnet-11'].includes(String(net))) return { error: 'Not a valid cosign QR.' };
  let pub = '';
  try { pub = bytesToHex(_secp.getPublicKey(hexToBytes(privHex), true)); } catch { return { error: 'Invalid key.' }; }
  if (pub === myPubkey) return { error: 'That key is this phone\'s own key.' };
  return { vault: { ...deriveVault({ vaultId: vid, myPubkey, cosignerPubkey: pub, network: net as KaspaNetwork, p2sh }), paperCosign: true } };
}

/** Public facts from a paper cosign QR (vault id, network, cosign pubkey). The private key in
 *  it is used only to compute the pubkey and is not returned or stored. */
export function paperQrPublic(raw: string): { vaultId: string; network: KaspaNetwork; pubkey: string; p2sh: boolean } | { error: string } {
  const t = String(raw || '').trim();
  if (!t.startsWith('KVCK1|') && !t.startsWith('KVCK2|')) return { error: 'Scan the cosign QR from your paper (it starts with KVCK).' };
  const [, vid, net, k] = t.split('|');
  if (!vid || !/^[0-9a-f]{64}$/i.test(String(k || '')) || !['mainnet', 'testnet-10', 'testnet-11'].includes(String(net))) return { error: 'Not a valid cosign QR.' };
  try { return { vaultId: vid, network: net as KaspaNetwork, pubkey: bytesToHex(_secp.getPublicKey(hexToBytes(String(k).toLowerCase()), true)), p2sh: t.startsWith('KVCK2|') }; }
  catch { return { error: 'Invalid key.' }; }
}
