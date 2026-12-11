// ============================================================================
// KASPA REST API TRANSACTION — with KIP-9 storage mass + fee calculation
// ============================================================================
// Sighash: https://kaspa-mdbook.aspectron.com/transactions/sighashes.html
// Mass: https://kaspa-mdbook.aspectron.com/transactions/constraints/mass.html
// KIP-9: https://github.com/kaspanet/kips/blob/master/kip-0009.md
// Fees: https://kaspa-mdbook.aspectron.com/transactions/constraints/fees.html
// Dust: https://kaspa-mdbook.aspectron.com/transactions/constraints/dust.html
// ============================================================================

// Polyfill crypto.getRandomValues for Hermes (React Native)
import { uploadPerTxProof } from './wallet_merkle_archive';
import { uploadToIrys } from './arweave_upload';
import * as ExpoCrypto from 'expo-crypto';
if (typeof globalThis.crypto === 'undefined') {
  (globalThis as any).crypto = {};
}
if (typeof globalThis.crypto.getRandomValues === 'undefined') {
  (globalThis.crypto as any).getRandomValues = (buffer: Uint8Array) => {
    const bytes = ExpoCrypto.getRandomBytes(buffer.length);
    buffer.set(bytes);
    return buffer;
  };
}

import { schnorr, secp256k1 } from '@noble/curves/secp256k1';
import { blake2b } from '@noble/hashes/blake2b';
import { sha256 } from '@noble/hashes/sha256';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils';

export type KaspaNetwork = 'mainnet' | 'testnet-10' | 'testnet-11';

const API_BASES: Record<KaspaNetwork, string> = {
  'mainnet': 'https://api.kaspa.org',
  'testnet-10': 'https://api-tn10.kaspa.org',
  'testnet-11': 'https://api-tn11.kaspa.org',
};

// ============================================================================
// CONSTANTS
// ============================================================================
const SUBNETWORK_ID_NATIVE = '0000000000000000000000000000000000000000';
const HASH_KEY = new TextEncoder().encode('TransactionSigningHash');
const SIG_HASH_ALL = 0x01;
const MASS_PER_TX_BYTE = 1n;
const MASS_PER_SCRIPT_PUB_KEY_BYTE = 10n;
const MASS_PER_SIG_OP = 1000n;
const MAXIMUM_STANDARD_TX_MASS = 100_000n;
const MINIMUM_RELAY_TX_FEE = 1000n; // sompi per 1000 grams
// Toccata (activated 2026-06-30, live on TN10): minimum standard fee is
// 100 sompi * max(compute grams, 2 * tx bytes). Mempool policy, enforced on
// RPC submission and (post-activation) P2P relay. MINIMUM_RELAY_TX_FEE above
// stays at the pre-fork value because the dust rule derives from it and
// Toccata does not change dust policy.
const MIN_STANDARD_FEE_RATE = 100n; // sompi per gram
const HASH_SIZE = 32;
const SUBNETWORK_ID_SIZE = 20;

// ============================================================================
// TYPES
// ============================================================================
export interface RestTxResult {
  success: boolean; txId?: string; explorerUrl?: string; error?: string;
  predictedTxId?: string;   // set when prepareOnly — the frozen tx's id
  preparedTx?: any;         // set when prepareOnly — signed body, NOT broadcast
}

interface UtxoResponse {
  address: string;
  outpoint: { transactionId: string; index: number };
  utxoEntry: { amount: string; scriptPublicKey: { scriptPublicKey: string }; blockDaaScore: string; isCoinbase: boolean };
}

// ============================================================================
// HELPERS
// ============================================================================
function writeU16LE(n: number): Uint8Array { return new Uint8Array([n & 0xff, (n >> 8) & 0xff]); }
function writeU32LE(n: number): Uint8Array { return new Uint8Array([n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, (n >> 24) & 0xff]); }
function writeU64LE(n: bigint): Uint8Array {
  const buf = new Uint8Array(8); let v = n;
  for (let i = 0; i < 8; i++) { buf[i] = Number(v & 0xFFn); v >>= 8n; }
  return buf;
}
function writeU8(n: number): Uint8Array { return new Uint8Array([n]); }
function concat(...arrays: Uint8Array[]): Uint8Array {
  let len = 0; for (const a of arrays) len += a.length;
  const r = new Uint8Array(len); let off = 0;
  for (const a of arrays) { r.set(a, off); off += a.length; }
  return r;
}
function hashBlake2b(data: Uint8Array): Uint8Array {
  return blake2b(data, { dkLen: 32, key: HASH_KEY } as any);
}

// ============================================================================
// TRANSACTION ID (v0) — verified against rusty-kaspa consensus test vectors
// Serialize: version u16 | inputs_len u64 | per-input[outpoint 32 + index u32 +
//   empty-var-bytes(sig excluded) + sequence u64] | outputs_len u64 |
//   per-output[value u64 + spk_version u16 + script var-bytes] | lockTime u64 |
//   subnetwork 20b | gas u64 | payload var-bytes.  (mass + sig_op_count excluded)
// Hash: blake2b-256 keyed with utf8 "TransactionID".
// ============================================================================
const TXID_HASH_KEY = new TextEncoder().encode('TransactionID');
function _varBytes(b: Uint8Array): Uint8Array { return concat(writeU64LE(BigInt(b.length)), b); }

export interface TxIdInput { prevTxId: string; prevIndex: number; sequence: bigint; }
export interface TxIdOutput { amount: bigint; scriptVersion: number; scriptHex: string; }
export interface TxIdTx {
  version: number;
  inputs: TxIdInput[];
  outputs: TxIdOutput[];
  lockTime: bigint;
  subnetworkId: string; // 40-hex (20 bytes)
  gas: bigint;
  payloadHex: string;   // '' for empty
}

export function computeTxId(tx: TxIdTx): string {
  if (tx.version !== 0) throw new Error('computeTxId: only v0 supported');
  const parts: Uint8Array[] = [];
  parts.push(writeU16LE(tx.version));
  parts.push(writeU64LE(BigInt(tx.inputs.length)));
  for (const inp of tx.inputs) {
    parts.push(hexToBytes(inp.prevTxId));
    parts.push(writeU32LE(inp.prevIndex));
    parts.push(_varBytes(new Uint8Array(0)));      // signature script excluded
    parts.push(writeU64LE(inp.sequence));          // sig_op_count excluded (inside excluded block)
  }
  parts.push(writeU64LE(BigInt(tx.outputs.length)));
  for (const out of tx.outputs) {
    parts.push(writeU64LE(out.amount));
    parts.push(writeU16LE(out.scriptVersion));
    parts.push(_varBytes(hexToBytes(out.scriptHex)));
  }
  parts.push(writeU64LE(tx.lockTime));
  parts.push(hexToBytes(tx.subnetworkId));
  parts.push(writeU64LE(tx.gas));
  parts.push(_varBytes(tx.payloadHex ? hexToBytes(tx.payloadHex) : new Uint8Array(0)));
  const preimage = concat(...parts);
  return bytesToHex(blake2b(preimage, { dkLen: 32, key: TXID_HASH_KEY } as any));
}


// ============================================================================
// TX SIZE ESTIMATION (from rusty-kaspa)
// ============================================================================
function estimateTxSize(inputCount: number, outputScriptLengths: number[], sigScriptLen: number, payloadLen: number): bigint {
  let size = 0n;
  size += 2n; // tx version
  size += 8n; // input count
  for (let i = 0; i < inputCount; i++) {
    size += 36n; // outpoint (32 txid + 4 index)
    size += 8n;  // sig script length field
    size += BigInt(sigScriptLen); // signature script
    size += 8n;  // sequence
  }
  size += 8n; // output count
  for (const scriptLen of outputScriptLengths) {
    size += 8n;  // value
    size += 2n;  // script version
    size += 8n;  // script length field
    size += BigInt(scriptLen); // script
  }
  size += 8n;  // locktime
  size += BigInt(SUBNETWORK_ID_SIZE); // subnetwork
  size += 8n;  // gas
  size += BigInt(HASH_SIZE); // payload hash
  size += 8n;  // payload length field
  size += BigInt(payloadLen); // payload
  return size;
}

// ============================================================================
// COMPUTE MASS
// ============================================================================
function computeMass(inputCount: number, outputScripts: Uint8Array[], sigScriptLen: number, payloadLen: number): bigint {
  const txSize = estimateTxSize(inputCount, outputScripts.map(s => s.length), sigScriptLen, payloadLen);
  const massForSize = txSize * MASS_PER_TX_BYTE;
  
  let totalScriptPubKeySize = 0n;
  for (const s of outputScripts) totalScriptPubKeySize += 2n + BigInt(s.length); // version(u16) + script
  const scriptMass = totalScriptPubKeySize * MASS_PER_SCRIPT_PUB_KEY_BYTE;
  
  const sigOpsMass = BigInt(inputCount) * MASS_PER_SIG_OP;
  
  return massForSize + scriptMass + sigOpsMass;
}

// ============================================================================
// KIP-9 STORAGE MASS
// ============================================================================
// [KV_STORAGE_MASS_KIP9] rusty-kaspa consensus/core/src/mass calc_storage_mass:
//   harmonic_outs = Σ C / v_out   (v_out == 0 -> u64::MAX, i.e. unpayable)
//   relaxed (|O| == 1 OR |O| <= |I| <= 2): mass = max(0, harmonic_outs - Σ C / v_in)
//   general:                                mass = max(0, harmonic_outs - |I| * (C / mean(v_in)))
// C = STORAGE_MASS_PARAMETER = SOMPI_PER_KASPA * 10_000 = 10^12.
export const STORAGE_MASS_PARAMETER = 1_000_000_000_000n;
const U64_MAX = 18_446_744_073_709_551_615n;
export function storageMass(inputValues: bigint[], outputValues: bigint[]): bigint {
  const C = STORAGE_MASS_PARAMETER;
  const outsLen = BigInt(outputValues.length);
  const insLen = BigInt(inputValues.length);
  if (outsLen === 0n) return 0n;
  let harmonicOuts = 0n;
  for (const v of outputValues) harmonicOuts += v > 0n ? C / v : U64_MAX;
  if (harmonicOuts > U64_MAX) return U64_MAX;
  if (insLen === 0n) return harmonicOuts;
  let ins = 0n;
  if (outsLen === 1n || (outsLen <= insLen && insLen <= 2n)) {
    for (const v of inputValues) ins += v > 0n ? C / v : U64_MAX;
  } else {
    let sumIns = 0n;
    for (const v of inputValues) sumIns += v;
    const meanIns = sumIns / insLen;
    ins = insLen * (meanIns > 0n ? C / meanIns : U64_MAX);
  }
  return harmonicOuts > ins ? harmonicOuts - ins : 0n;
}

/** Largest change (sompi) the builder will silently absorb into the fee to stay under the
 *  storage-mass limit. C / 0.2 KAS = 50k mass, so larger change can never be the culprit. */
export const KV_MAX_ABSORB_CHANGE = 20_000_000n;
/**
 * [KV_STORAGE_MASS_KIP9] Decide the output set for recipient + change under KIP-9.
 * Returns whether change is kept, the storage mass of the chosen set, or an error.
 */
export function kvPlanOutputs(inputValues: bigint[], sendAmount: bigint, change: bigint, changeScriptLen: number):
  { keepChange: boolean; storageMass: bigint; error?: string } {
  const withChange = change > 0n && keepChange(change, changeScriptLen);
  const outs = withChange ? [sendAmount, change] : [sendAmount];
  const sm = storageMass(inputValues, outs);
  if (sm <= MAXIMUM_STANDARD_TX_MASS) return { keepChange: withChange, storageMass: sm };
  if (withChange) {
    const sm1 = storageMass(inputValues, [sendAmount]);
    if (sm1 <= MAXIMUM_STANDARD_TX_MASS) {
      if (change <= KV_MAX_ABSORB_CHANGE) return { keepChange: false, storageMass: sm1 };
      return { keepChange: true, storageMass: sm, error: `Change of ${Number(change) / 1e8} KAS would push storage mass to ${sm} (limit ${MAXIMUM_STANDARD_TX_MASS}). Adjust the amount.` };
    }
  }
  return { keepChange: withChange, storageMass: sm, error: `Amount too small for KIP-9 storage mass: output of ${Number(sendAmount) / 1e8} KAS gives storage mass ${sm} (limit ${MAXIMUM_STANDARD_TX_MASS}). Send at least ~0.2 KAS.` };
}

// ============================================================================
// DUST CHECK
// ============================================================================
// [KV_DUST_148] rusty-kaspa is_transaction_output_dust:
//   (value * 1000) / (3 * (serialized_output_size + 148)) < MINIMUM_RELAY_TX_FEE
// +148 = size of the input that will later spend it. P2PK (34-byte script) -> 600 sompi.
export function isDust(valueSompi: bigint, scriptLen: number): boolean {
  const outputSize = 8n + 2n + 8n + BigInt(scriptLen); // value + version + length + script
  return (valueSompi * 1000n) / (3n * (outputSize + 148n)) < MINIMUM_RELAY_TX_FEE;
}
/** Conservative fixed floor for change outputs; below it change is absorbed into the fee. */
export const CHANGE_DUST_THRESHOLD = 600n;
export function keepChange(change: bigint, scriptLen: number): boolean {
  return change >= CHANGE_DUST_THRESHOLD && !isDust(change, scriptLen);
}

// [KV_TXID_TRUTH] the locally predicted txid is the truth for relay submits.
// Returns the id to record, or an error when the relay reports a different id.
export function kvResolveSubmittedTxId(predicted: string, reported: string | undefined | null):
  { txId: string } | { error: string } {
  const r = String(reported || '').trim().toLowerCase();
  const p = String(predicted || '').trim().toLowerCase();
  if (p) {
    if (!r) return { txId: p };
    if (r === p) return { txId: p };
    return { error: 'Relay reported txid ' + r + ' but this transaction\'s id is ' + p + ' — treating as NOT sent.' };
  }
  if (r && /^[0-9a-f]{64}$/.test(r)) return { txId: r };
  return { error: 'Submitted, but no transaction id could be confirmed — check the explorer before retrying.' };
}

// ============================================================================
// FEE CALCULATION
// ============================================================================
function calculateMinFee(totalMass: bigint): bigint {
  let fee = (totalMass * MINIMUM_RELAY_TX_FEE) / 1000n;
  if (fee === 0n) fee = MINIMUM_RELAY_TX_FEE;
  return fee;
}

// AUDIT 2026-11-01: exact KAS text -> sompi (no float). One comma with no dot = decimal comma ("1,5" = 1.5).
// Returns 0n for junk, thousands separators, or more than 8 decimals.
export function kvParseKasToSompi(text: any): bigint {
  let t = String(text == null ? '' : text).trim().replace(/\s+/g, '');
  if (t.indexOf('.') < 0 && (t.match(/,/g) || []).length === 1) t = t.replace(',', '.');
  const m = /^(\d*)(?:\.(\d{0,8}))?$/.exec(t);
  if (!m || (!m[1] && !m[2])) return 0n;
  return BigInt(m[1] || '0') * 100_000_000n + BigInt(((m[2] || '') + '00000000').slice(0, 8));
}
// AUDIT 2026-11-01: the fee-estimate endpoint is untrusted - floor AND cap it (10x the standard rate)
export const KV_MAX_FEE_RATE = MIN_STANDARD_FEE_RATE * 10n;
export const KV_MAX_FEE_SOMPI = 100_000_000n; // absolute ceiling: 1 KAS per tx
export function kvClampFeeRate(raw: any): bigint {
  const n = Number(raw);
  if (!isFinite(n) || n <= 0) return MIN_STANDARD_FEE_RATE;
  const est = BigInt(Math.ceil(Math.min(n, 1e12)));
  return est < MIN_STANDARD_FEE_RATE ? MIN_STANDARD_FEE_RATE : (est > KV_MAX_FEE_RATE ? KV_MAX_FEE_RATE : est);
}
// Refuse absurd fees: > 1 KAS always; > 10% of the amount for plain (no-payload, non-sweep) sends.
export function kvFeeCeilingError(fee: bigint, sendAmount: bigint, sweep: boolean, hasPayload: boolean): string {
  if (fee > KV_MAX_FEE_SOMPI) return 'Network fee of ' + (Number(fee) / 1e8) + ' KAS is above the 1 KAS safety ceiling - nothing was sent. Try again later.';
  if (!sweep && !hasPayload && sendAmount > 0n && fee * 10n > sendAmount) return 'Network fee of ' + (Number(fee) / 1e8) + ' KAS is more than 10% of the ' + (Number(sendAmount) / 1e8) + ' KAS being sent - nothing was sent. Send a larger amount or try again later.';
  return '';
}

async function fetchFeeEstimate(network: KaspaNetwork): Promise<bigint> {
  try {
    const resp = await fetch(`${API_BASES[network]}/info/fee-estimate`);
    if (resp.ok) {
      const data = await resp.json();
      // Returns priority buckets — use normal priority
      const normalFee = data?.normalBuckets?.[0]?.feerate || data?.priorityBucket?.feerate || 1;
      return kvClampFeeRate(normalFee); // AUDIT 2026-11-01: floor + 10x cap
    }
  } catch {}
  return MIN_STANDARD_FEE_RATE; // offline fallback: Toccata floor, never 1 sompi/gram
}

// ============================================================================
// SIGHASH (BIP-143-like for Kaspa)
// ============================================================================
function hashPrevOutputs(inputs: { txId: Uint8Array; index: number }[]): Uint8Array {
  const parts: Uint8Array[] = [];
  for (const inp of inputs) { parts.push(inp.txId); parts.push(writeU32LE(inp.index)); }
  return hashBlake2b(concat(...parts));
}
function hashSequences(inputs: { sequence: bigint }[]): Uint8Array {
  const parts: Uint8Array[] = [];
  for (const inp of inputs) parts.push(writeU64LE(inp.sequence));
  return hashBlake2b(concat(...parts));
}
function hashSigOpCounts(inputs: { sigOpCount: number }[]): Uint8Array {
  const buf = new Uint8Array(inputs.length);
  for (let i = 0; i < inputs.length; i++) buf[i] = inputs[i].sigOpCount;
  return hashBlake2b(buf);
}
function hashOutputs(outputs: { value: bigint; scriptVersion: number; script: Uint8Array }[]): Uint8Array {
  const parts: Uint8Array[] = [];
  for (const out of outputs) {
    parts.push(writeU64LE(out.value));
    parts.push(writeU16LE(out.scriptVersion));
    parts.push(writeU64LE(BigInt(out.script.length)));
    parts.push(out.script);
  }
  return hashBlake2b(concat(...parts));
}

export function computeSighash(
  txVersion: number,
  inputs: { txId: Uint8Array; index: number; sequence: bigint; sigOpCount: number; scriptVersion: number; scriptPubKey: Uint8Array; value: bigint }[],
  outputs: { value: bigint; scriptVersion: number; script: Uint8Array }[],
  inputIndex: number,
  subnetworkId: Uint8Array,
  lockTime: bigint, gas: bigint, isNative: boolean, payload: Uint8Array,
): Uint8Array {
  const inp = inputs[inputIndex];
  const payloadHash = isNative ? new Uint8Array(32) : hashBlake2b(payload);
  
  return hashBlake2b(concat(
    writeU16LE(txVersion),
    hashPrevOutputs(inputs),
    hashSequences(inputs),
    hashSigOpCounts(inputs),
    inp.txId, writeU32LE(inp.index),
    writeU16LE(inp.scriptVersion),
    writeU64LE(BigInt(inp.scriptPubKey.length)),
    inp.scriptPubKey,
    writeU64LE(inp.value),
    writeU64LE(inp.sequence),
    writeU8(inp.sigOpCount),
    hashOutputs(outputs),
    writeU64LE(lockTime),
    subnetworkId,
    writeU64LE(gas),
    payloadHash,
    writeU8(SIG_HASH_ALL),
  ));
}

// ============================================================================
// PAYLOAD SIGHASH — SEPARATE PATH. computeSighash above is untouched and keeps
// serving all empty-payload txs (plain sends, FROST-adjacent, refunds).
// This variant applies the post-Crescendo rule: payload hash commits the actual
// payload (keyed-blake2b over var_bytes) instead of the zero hash.
// ============================================================================
export function computeSighashPayload(
  txVersion: number,
  inputs: { txId: Uint8Array; index: number; sequence: bigint; sigOpCount: number; scriptVersion: number; scriptPubKey: Uint8Array; value: bigint }[],
  outputs: { value: bigint; scriptVersion: number; script: Uint8Array }[],
  inputIndex: number,
  subnetworkId: Uint8Array,
  lockTime: bigint, gas: bigint, isNative: boolean, payload: Uint8Array,
): Uint8Array {
  const inp = inputs[inputIndex];
  const payloadHash = (isNative && payload.length === 0)
    ? new Uint8Array(32)
    : hashBlake2b(concat(writeU64LE(BigInt(payload.length)), payload));

  return hashBlake2b(concat(
    writeU16LE(txVersion),
    hashPrevOutputs(inputs),
    hashSequences(inputs),
    hashSigOpCounts(inputs),
    inp.txId, writeU32LE(inp.index),
    writeU16LE(inp.scriptVersion),
    writeU64LE(BigInt(inp.scriptPubKey.length)),
    inp.scriptPubKey,
    writeU64LE(inp.value),
    writeU64LE(inp.sequence),
    writeU8(inp.sigOpCount),
    hashOutputs(outputs),
    writeU64LE(lockTime),
    subnetworkId,
    writeU64LE(gas),
    payloadHash,
    writeU8(SIG_HASH_ALL),
  ));
}

// ============================================================================
// SEND KASPA VIA REST API
// ============================================================================
// Decode Kaspa bech32m address to scriptPublicKey bytes
export function kvAddressValid(address: string): boolean { // KV_ADDR_CHECKSUM: bech32 (40-bit polymod) + prefix + charset + length
  const C = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l'; const a = String(address || '');
  const m = /^(kaspa|kaspatest|kaspadev|kaspasim):([a-z0-9]+)$/.exec(a); if (!m) return false;
  const d: number[] = []; for (const ch of m[2]) { const v = C.indexOf(ch); if (v < 0) return false; d.push(v); }
  if (d.length < 8 + 53) return false;
  let c = 1n; for (const v of [...Array.from(m[1]).map((x) => x.charCodeAt(0) & 31), 0, ...d]) { const c0 = c >> 35n; c = ((c & 0x07ffffffffn) << 5n) ^ BigInt(v);
    if (c0 & 1n) c ^= 0x98f2bc8e61n; if (c0 & 2n) c ^= 0x79b76d99e2n; if (c0 & 4n) c ^= 0xf33e5fb3c4n; if (c0 & 8n) c ^= 0xae2eabe2a8n; if (c0 & 16n) c ^= 0x1e4f43e470n; }
  return (c ^ 1n) === 0n;
}
/** KV_PAYOUT_HOME: the output script an address pays to, as hex (P2PK or P2SH). */
export function kvAddressScriptHex(address: string): string { return bytesToHex(addressToScript(address)); }
function addressToScript(address: string): Uint8Array {
  if (!kvAddressValid(address)) throw new Error('Invalid Kaspa address (checksum failed) - check every character'); // KV_ADDR_CHECKSUM
  const CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
  const colonIdx = address.indexOf(':');
  const dataPart = address.slice(colonIdx + 1);
  // Decode 5-bit to 8-bit
  const data5: number[] = [];
  for (const c of dataPart) { const v = CHARSET.indexOf(c); if (v >= 0) data5.push(v); }
  // Remove 8-char checksum
  const payload5 = data5.slice(0, data5.length - 8);
  // Convert 5-bit to 8-bit
  let bits = 0, acc = 0;
  const payload8: number[] = [];
  for (const v of payload5) { acc = (acc << 5) | v; bits += 5; while (bits >= 8) { bits -= 8; payload8.push((acc >> bits) & 0xff); acc &= (1 << bits) - 1; } }
  const payloadBytes = new Uint8Array(payload8);
  const version = payloadBytes[0]; // 0x00 = P2PK, 0x08 = P2SH
  const hashOrKey = payloadBytes.slice(1);
  if (version === 0x00) {
    // P2PK: <push 32> <xonly_pubkey> OP_CHECKSIG
    return hexToBytes('20' + bytesToHex(hashOrKey) + 'ac');
  } else if (version === 0x08) {
    // P2SH: OP_HASH256 <push 32> <script_hash> OP_EQUAL
    return hexToBytes('aa20' + bytesToHex(hashOrKey.slice(0, 32)) + '87');
  }
  throw new Error('Unsupported address version: 0x' + version.toString(16));
}

// SPENT-TRACK: outpoints consumed by txs this session (REST index lags ~1-2s,
// so back-to-back sends rebuild on already-spent UTXOs -> orphan rejection).
const _spentOutpoints = new Set<string>();
// Change outputs from our own accepted txs · chainable before REST sees them.
const _pendingChange = new Map<string, { txId: string; index: number; amount: string; script: string; address: string; at?: number }>(); // KV_PHANTOM_CHANGE

// Did this txid reach the chain? (used when a submit errors ambiguously)
async function _kvLanded(network: string, txid: string): Promise<boolean> {
  for (let i = 0; i < 3; i++) {
    await new Promise((r) => setTimeout(r, 2500));
    try {
      const base = network === 'mainnet' ? 'https://api.kaspa.org' : 'https://api-tn10.kaspa.org';
      const r = await fetch(base + '/transactions/' + txid + '?inputs=false&outputs=false');
      if (r.ok) { const j: any = await r.json(); if (j && (j.transaction_id === txid || j.hash)) return true; }
    } catch {}
  }
  return false;
}

// AUDIT 2026-12-07: everything the hot wallet holds right now (public + hidden), net of coins
// already spent this session and including chained (not yet indexed) outputs. null = a read
// failed (caller keeps its own, smaller figure - the safe direction for a reserve check).
async function _kvWholeWalletSompi(network: KaspaNetwork, senderAddress: string, lane: any): Promise<bigint | null> {
  try {
    const addrs = [senderAddress, ...lane.laneKeys.map((k: any) => k.address)];
    const seen = new Set<string>();
    let sum = 0n;
    for (const a of addrs) {
      const r = await fetch(`${API_BASES[network]}/addresses/${a}/utxos`);
      if (!r.ok) return null;
      const list: any[] = await r.json();
      for (const u of list) {
        const k = (u.outpoint?.transactionId || '') + ':' + (u.outpoint?.index ?? 0);
        seen.add(k);
        if (_spentOutpoints.has(k)) continue;
        sum += BigInt(u.utxoEntry?.amount || '0');
      }
    }
    const mine = new Set(addrs);
    for (const [k, c] of _pendingChange) if (mine.has(c.address) && !seen.has(k) && !_spentOutpoints.has(k)) sum += BigInt(c.amount);
    return sum;
  } catch { return null; }
}

// KV_PUBLIC_PROOF: make sure the public identity address can fund `amount` (+1 KAS fee/payload
// buffer) on its own; if not, move the gap (+ the working float) from hidden lane coins.
async function _kvRefillIdentity(params: any): Promise<{ ok: boolean; error?: string; moved?: bigint } | null> {
  const { senderAddress, network } = params;
  const r = await fetch(`${API_BASES[network as KaspaNetwork]}/addresses/${senderAddress}/utxos`);
  if (!r.ok) return { ok: false, error: 'Could not read your public address (' + r.status + ') - nothing was sent.' };
  const list: any[] = await r.json();
  let reserved = new Set<string>();
  try { reserved = await (await import('./utxo_ledger')).getReservedInputKeys(); } catch {}
  const seen = new Set<string>();
  let have = 0n;
  for (const u of list) {
    const k = (u.outpoint?.transactionId || '') + ':' + (u.outpoint?.index ?? 0);
    seen.add(k);
    if (_spentOutpoints.has(k) || reserved.has(k)) continue;
    have += BigInt(u.utxoEntry?.amount || '0');
  }
  for (const [k, c] of _pendingChange) if (c.address === senderAddress && !seen.has(k) && !_spentOutpoints.has(k) && !reserved.has(k)) have += BigInt(c.amount);
  const need = BigInt(params.amountSompi || 0n) + 100_000_000n;
  if (have >= need) return null;
  const { KV_FLOAT_SOMPI } = require('./kv_home_lane');
  let last = '';
  for (const top of [need - have + KV_FLOAT_SOMPI, need - have]) {
    console.log('[REST-TX] public-proof refill: moving', Number(top) / 1e8, 'KAS from hidden addresses to', String(senderAddress).slice(0, 22));
    const res = await sendKaspaViaRest({ senderAddress, recipientAddress: senderAddress, amountSompi: top, privateKeyHex: params.privateKeyHex, network, _laneRefill: true });
    if (res.success) return { ok: true, moved: top };
    last = String(res.error || '');
  }
  return { ok: false, error: 'Could not move hidden coins to your public address for this ' + (params.fundingAgrId ? 'agreement funding' : 'listing') + ' - nothing was sent. ' + last };
}

export async function sendKaspaViaRest(params: {
  senderAddress: string;
  recipientAddress: string;
  amountSompi: bigint;
  privateKeyHex: string;
  network: KaspaNetwork;
  payload?: string;
  prepareOnly?: boolean;    // freeze + predict txid, do NOT broadcast
  fundingAgrId?: string;    // OWN-AGR-SPEND: UTXOs committed to THIS agreement are spendable by its own funding tx
  sweepAll?: boolean;       // [KV_SWEEP_ALL] with amountSompi 0n: send EVERY coin (minus fee) to recipient
  preview?: string;         // [KV_TX_SIM] who is asking; shows the simulated tx and waits for the user before signing
  _laneRefill?: boolean;    // KV_PUBLIC_PROOF (internal): move hidden lane coins to the public identity address
  _hiddenPayload?: boolean; // KV_BREAK: payload tx paid from hidden coins only (never touches the main address)
}): Promise<RestTxResult> {
  const { senderAddress, recipientAddress, amountSompi, privateKeyHex, network } = params;
  let payload = params.payload; // KV_TRIPWIRE: may gain the owner link below
  // KV_TUTORIAL_GUARD: practice mode never broadcasts. prepareOnly gets a fake frozen tx too.
  if (require('./kv_tutorial').kvIsTutorial()) {
    const r = await require('./kv_tutorial').kvTutorialTx();
    if (params.prepareOnly) return { success: true, predictedTxId: r.txId, preparedTx: { tutorial: true } };
    return r;
  }
  try {
    // [KV_SWEEP_ALL] 0n = "send all" is only legal to self or with an explicit sweepAll flag.
    // A kv://pay of 1e-9 KAS rounds to 0n and must not send a whole coin to a third party.
    const _toSelf = recipientAddress === senderAddress;
    const _sweep = amountSompi === 0n && (params.sweepAll === true || _toSelf);
    const _sweepAllCoins = amountSompi === 0n && params.sweepAll === true;
    if (amountSompi < 0n || (amountSompi === 0n && !_sweep)) return { success: false, error: 'Amount too small: ' + amountSompi + ' sompi' };
    if (!_toSelf && amountSompi > 0n && amountSompi < CHANGE_DUST_THRESHOLD) return { success: false, error: 'Amount too small: ' + amountSompi + ' sompi is below the ~600 sompi dust limit' };
    if (String(recipientAddress).split(':')[0] !== String(senderAddress).split(':')[0]) throw new Error(String(recipientAddress).split(':')[0] === 'kaspatest'
      ? 'That is a TESTNET (practice) address. Real KAS cannot go there - nothing was sent. Use a kaspa: address.'
      : 'That is a MAINNET address but this wallet is in Tutorial (testnet). Nothing was sent. Go Real on the Dashboard to pay it.'); // KV_ADDR_SAMENET
    // KV_HOME_LANE: when the hot wallet itself spends, its coins live across the identity
    // address AND the hashed lane addresses (kaspa:p...). Gather them all; each input signs
    // with its own key; change above the float hides at a FRESH hashed home address.
    // Store slots, savings slips and vaults use their own keys -> _lane stays null there.
    let _lane: any = null;
    try { _lane = await require('./kv_home_lane').kvWalletFor(senderAddress, privateKeyHex, network); } catch (e) { console.warn('[REST-TX] home-lane probe skipped:', e); }
    // KV_PUBLIC_PROOF: other phones verify some txs from your PUBLIC address alone - a pledge
    // counts as yours only if EVERY input is your kaspa:q address (kvOwnFundedSompi), and
    // escrow fundings feed your reputation only when that address funds them (counterparty
    // scan). So records/pledges (payload) and agreement fundings spend public coins only;
    // when the float is short, hidden coins are first moved to the public address (one
    // internal transfer, chained so this tx can use it immediately).
    // KV_BREAK: a hidden-paid notice (break announcement) carries a payload but must NOT
    // spend or refill the main address - it is paid from hidden coins only
    const _hidPay = !!params._hiddenPayload;
    const _pub = !!_lane && !params._laneRefill && !_hidPay && ((!!payload && payload.length > 0) || !!params.fundingAgrId);
    let _refilled = 0n;
    if (_pub) {
      // KV_RETIRE_LOCK: never move money ONTO a retired main address
      try { if (await require('./kv_retire_pledge').kvMainRetired()) return { success: false, error: 'Your main address is retired, so it can no longer fund public proofs (pledges, agreement). Use your new identity.' }; } catch {}
      const _rf = await _kvRefillIdentity(params);
      if (_rf && !_rf.ok) return { success: false, error: _rf.error };
      if (_rf && _rf.moved) _refilled = _rf.moved;
    }
    // 1. Fetch raw UTXOs from L1 + filter through UTXO ledger
    const resp = await fetch(`${API_BASES[network]}/addresses/${senderAddress}/utxos`);
    if (!resp.ok) throw new Error(`UTXO fetch failed: ${resp.status}`);
    const utxos: UtxoResponse[] = await resp.json();
    for (const u of utxos) if (!(u as any).address) (u as any).address = senderAddress;
    console.log('[REST-TX] UTXOs fetched:', utxos.length, 'from', senderAddress);
    if (_lane && !_pub) {
      if (params._laneRefill) { const _id = utxos.splice(0, utxos.length); console.log('[REST-TX] refill: lane coins only (', _id.length, 'public coins left alone)'); }
      for (const lk of _lane.laneKeys) {
        try {
          const lr = await fetch(`${API_BASES[network]}/addresses/${lk.address}/utxos`);
          if (!lr.ok) throw new Error('lane UTXO fetch failed: ' + lr.status);
          const lu: UtxoResponse[] = await lr.json();
          if (lu.length) { try { await _lane.markFunded(lk.address); } catch {} for (const u of lu) { (u as any).address = lk.address; utxos.push(u); } }
          else { try { await _lane.pruneEmpty(lk.address); } catch {} }
        } catch (e) {
          // a sweep must see EVERY coin; a normal send just loses that address's balance this tx
          if (amountSompi === 0n) throw new Error('Could not read one of the wallet\'s hashed addresses - try again (nothing was sent): ' + String((e as any)?.message || e));
          console.warn('[REST-TX] lane fetch skipped (coins stay safe, just not spendable this tx):', e);
        }
      }
      console.log('[REST-TX] + home-lane coins -> total', utxos.length);
    }
    // SPENT-TRACK: drop outpoints already consumed this session
    {
      const _before = utxos.length;
      const _kept = utxos.filter(u => !_spentOutpoints.has(((u as any).outpoint?.transactionId || '') + ':' + ((u as any).outpoint?.index ?? 0)));
      utxos.length = 0; utxos.push(..._kept);
      if (_kept.length !== _before) console.log('[REST-TX] Spent filter:', _before, '->', utxos.length);
      for (const [k, c] of _pendingChange) {
        if (params._laneRefill ? !(_lane && _lane.addrSet.has(c.address)) : (c.address !== senderAddress && !(_lane && !_pub && _lane.addrSet.has(c.address)))) continue; // KV_PUBLIC_PROOF
        if (_spentOutpoints.has(k)) continue;
        if (c.at && Date.now() - c.at > 90000 && !utxos.some(u => ((u as any).outpoint?.transactionId || '') + ':' + ((u as any).outpoint?.index ?? 0) === k)) { console.log('[REST-TX] dropping stale remembered change', k); _pendingChange.delete(k); continue; }
        if (utxos.some(u => ((u as any).outpoint?.transactionId || '') + ':' + ((u as any).outpoint?.index ?? 0) === k)) { _pendingChange.delete(k); continue; }
        utxos.push({ address: c.address, outpoint: { transactionId: c.txId, index: c.index }, utxoEntry: { amount: c.amount, scriptPublicKey: { scriptPublicKey: c.script }, blockDaaScore: '0', isCoinbase: false } } as any);
        console.log('[REST-TX] Chained pending change:', k, c.amount);
      }
    }
    // KV_RETIRE_LOCK: after retirement the main address is hands-off - the only
    // legitimate move from it is the pledged sweep (so ANY other spend is theft).
    let _mainRetired = false;
    try { _mainRetired = !!(await require('./kv_retire_pledge').kvMainRetired()); } catch {}
    if (_mainRetired || _hidPay) {
      const _b = utxos.length;
      const _kept2 = utxos.filter(u => (u as any).address !== senderAddress);
      utxos.length = 0; utxos.push(..._kept2);
      if (_b !== utxos.length) console.log('[REST-TX] retired main address: ' + (_b - utxos.length) + ' coin(s) left for the pledged sweep');
    }
    if (!utxos.length) return { success: false, error: _mainRetired ? 'Your main address is retired - its coins move only through the pledged sweep (Profile -> Retirement pledge). Your hidden balance is empty.' : 'No UTXOs available' };

    // Filter to ledger-free UTXOs (exclude collateral + IOU-backed)
    try {
      const { getFreeUtxoKeys } = await import('./utxo_ledger');
      const freeKeys = await getFreeUtxoKeys(senderAddress);
      /* OWN-AGR-SPEND removed: virtual ledger has no coin tags to unlock */
      if (freeKeys && freeKeys.size > 0) {
        const before = utxos.length;
        const filtered = utxos.filter(u => (_lane && _lane.addrSet.has((u as any).address)) // KV_HOME_LANE: lane coins pass
          || _pendingChange.has(((u as any).outpoint?.transactionId || '') + ':' + ((u as any).outpoint?.index ?? 0)) // chained (refill/change) coins are ours and not indexed yet
          || freeKeys.has(`${(u as any).outpoint?.transactionId || (u as any).transactionId}:${(u as any).outpoint?.index ?? (u as any).index ?? 0}`));
        if (filtered.length > 0) { utxos.length = 0; utxos.push(...filtered); console.log('[REST-TX] Ledger filter:', before, '->', utxos.length, 'free'); }
      }
    } catch (e) { console.warn('[REST-TX] Ledger filter skipped:', e); }
    // AUDIT 2026-11-01: inputs frozen in a prepared (not yet broadcast) tx are never spent here, even if they are the only coins
    try {
      const _res: Set<string> = await (await import('./utxo_ledger')).getReservedInputKeys();
      if (_res.size) { const _k = utxos.filter(u => !_res.has(((u as any).outpoint?.transactionId || '') + ':' + ((u as any).outpoint?.index ?? 0))); if (_k.length !== utxos.length) { console.log('[REST-TX] Reserved filter:', utxos.length, '->', _k.length); utxos.length = 0; utxos.push(..._k); } }
    } catch (e) { console.warn('[REST-TX] reserved-input filter skipped:', e); }
    if (!utxos.length) return { success: false, error: 'No spendable coins: the rest are held by a prepared agreement funding tx' }; // AUDIT 2026-11-01

    console.log('[REST-TX] First UTXO:', JSON.stringify(utxos[0]));
    
    // 2. Derive keys
    const privKeyBytes = hexToBytes(privateKeyHex);
    const pubKey = secp256k1.getPublicKey(privKeyBytes, true);
    const xOnlyPubkey = pubKey.slice(1);
    let senderScript = hexToBytes('20' + bytesToHex(xOnlyPubkey) + 'ac');
    // KV_P2SH_SENDER: the sender address may be the HASH of this key's p2pk script
    // (kaspa:p..., KIP-22 form — same recipe as the savings/escrow vaults). The sighash
    // already commits each utxo's own spk, so signing is unchanged; the reveal happens
    // in the signature script: 41<sig>01 + 22<redeem>. Change stays behind the hash.
    const _redeemHex = '20' + bytesToHex(xOnlyPubkey) + 'ac';
    let _senderP2sh = false;
    try {
      const _sspk = addressToScript(senderAddress);
      if (bytesToHex(_sspk) === 'aa20' + bytesToHex(blake2b(hexToBytes(_redeemHex), { dkLen: 32 })) + '87') {
        _senderP2sh = true;
        senderScript = _sspk;
      }
    } catch {}
    console.log('[REST-TX] PubKey (compressed):', bytesToHex(pubKey));
    console.log('[REST-TX] x-only pubkey:', bytesToHex(xOnlyPubkey));
    console.log('[REST-TX] Sender script:', bytesToHex(senderScript), _senderP2sh ? '(hashed/P2SH sender)' : '');
    // KV_HOME_LANE: per-input keys - every spendable spk maps to the key that signs it
    const _spkKey = new Map<string, { priv: Uint8Array; redeem: Uint8Array | null }>();
    _spkKey.set('20' + bytesToHex(xOnlyPubkey) + 'ac', { priv: privKeyBytes, redeem: null });
    try { _spkKey.set(require('./kv_savings_core').sqP2shScript(bytesToHex(xOnlyPubkey)), { priv: privKeyBytes, redeem: hexToBytes(_redeemHex) }); } catch {}
    if (_lane) for (const lk of _lane.laneKeys) _spkKey.set(lk.spkHex, { priv: hexToBytes(lk.privateKeyHex), redeem: hexToBytes('20' + lk.xonlyPubkeyHex + 'ac') });
    let recipientScript = recipientAddress === senderAddress ? senderScript : addressToScript(recipientAddress);
    let _selfHome: any = null;
    let _laneCommitIdx: number | null = null; // AUDIT 2026-12-07: home index consumed only after confirm
    if (_toSelf && _lane && !params._laneRefill && !_hidPay) { // KV_BREAK: a notice must land IN the old key's history
      // KV_HOME_LANE: a self-send is consolidation - land it behind a fresh hash.
      // (Send your whole balance to yourself = everything hides in one tx.)
      try { _selfHome = await require('./kv_home_lane').kvPeekChange(network); } catch {} // committed after the user confirms
      if (_selfHome) { _laneCommitIdx = _selfHome.index; recipientScript = hexToBytes(_selfHome.spkHex); console.log('[REST-TX] self-send hides at fresh home #' + _selfHome.index, _selfHome.address.slice(0, 24)); }
    }

    // Signature script length: 1(push) + 64(sig) + 1(hashtype) = 66; +1+34 redeem reveal when hashed
    const sigScriptLen = (_senderP2sh || _lane) ? 101 : 66;
    // KV_HOME_LANE: estimate change with the 35-byte hashed script so the fee always covers it
    const _chgEstScript = _lane ? hexToBytes('aa' + '00'.repeat(33) + '87') : senderScript;
    let payloadBytes = payload ? hexToBytes(payload) : new Uint8Array(0);
    // KV_TRIPWIRE: an owner spend of exposed identity coins will carry the seed's
    // next hash link, so a spend WITHOUT one marks a cracked/stolen key. Decided
    // for real after coin selection; here we only reserve payload space in the
    // fee estimate. Best-effort: any failure leaves the tx exactly as before.
    let _twPlan = false;
    if (!payload && _lane && !(params as any).__twSkip) {
      try { const _tc = await require('./kv_id_chain').kvChainStatus(); _twPlan = !!(_tc && _tc.left > 1); } catch {}
    }
    const _plEstLen = payloadBytes.length || (_twPlan ? 96 : 0);
    
    // 3. Fee estimation loop — select UTXOs, calculate mass, adjust fee
    let fee = 10000n; // Initial estimate
    let selectedUtxos: UtxoResponse[] = [];
    let selectedAmount = 0n;
    
    for (let attempt = 0; attempt < 3; attempt++) {
      selectedUtxos = [];
      selectedAmount = 0n;
      const effectiveAmount = amountSompi === 0n ? 0n : amountSompi;
      const totalNeeded = effectiveAmount + fee;
      
      for (const u of utxos) {
        // [KV_SWEEP_BATCH] a sweep of a chunk-funded address can hold hundreds of coins; cap each
        // tx at ~90% of the mass limit and leave the rest for the caller's next sweep call.
        if (_sweepAllCoins && selectedUtxos.length > 0
            && computeMass(selectedUtxos.length + 1, [recipientScript], sigScriptLen, _plEstLen) > (MAXIMUM_STANDARD_TX_MASS * 9n) / 10n) break;
        selectedUtxos.push(u);
        selectedAmount += BigInt(u.utxoEntry.amount);
        if (!_sweepAllCoins && selectedAmount >= totalNeeded) break; // [KV_SWEEP_ALL] sweep takes every coin
      }
      
      console.log('[REST-TX] Fee attempt', attempt, '- need:', totalNeeded.toString(), 'have:', selectedAmount.toString(), 'fee:', fee.toString());
      if (selectedAmount < totalNeeded) {
        return { success: false, error: `Insufficient balance: have ${selectedAmount} sompi, need ${totalNeeded}` };
      }
      
      // Build outputs for mass calculation
      const loopSendAmount = amountSompi === 0n ? selectedAmount - fee : amountSompi;
      const change = selectedAmount - loopSendAmount - fee;
      const outputScripts = [recipientScript];
      const outputValues = [loopSendAmount];
      const inputValues = selectedUtxos.map(u => BigInt(u.utxoEntry.amount));
      const plan = kvPlanOutputs(inputValues, loopSendAmount, change, _chgEstScript.length); // [KV_STORAGE_MASS_KIP9]
      if (plan.error) return { success: false, error: plan.error };
      if (plan.keepChange) { // [KV_DUST_148] sub-600 change -> fee; KIP-9 small change -> fee
        outputScripts.push(_chgEstScript);
        outputValues.push(change);
      }
      
      // Dust check
      for (let i = 0; i < outputValues.length; i++) {
        if (isDust(outputValues[i], outputScripts[i].length)) {
          return { success: false, error: `Output ${i} is dust (${outputValues[i]} sompi). Minimum: ~600 sompi for P2PK.` };
        }
      }
      
      // Compute mass
      const cMass = computeMass(selectedUtxos.length, outputScripts, sigScriptLen, _plEstLen);
      const sMass = plan.storageMass;
      const totalMass = cMass > sMass ? cMass : sMass;
      
      if (totalMass > MAXIMUM_STANDARD_TX_MASS) {
        return { success: false, error: `Transaction too large: mass ${totalMass} exceeds limit ${MAXIMUM_STANDARD_TX_MASS}` };
      }
      
      // Calculate fee from mass. Toccata fee basis: the transient-mass term
      // (2 * tx bytes) can exceed both compute and storage mass for
      // payload-carrying transactions, so it joins the max.
      const feeTxBytes = estimateTxSize(selectedUtxos.length, outputScripts.map(s => s.length), sigScriptLen, _plEstLen);
      const transientMass = 2n * feeTxBytes;
      const feeMass = totalMass > transientMass ? totalMass : transientMass;
      const feeRate = await fetchFeeEstimate(network); // already floored at MIN_STANDARD_FEE_RATE
      const newFee = feeMass * feeRate;
      
      if (newFee <= fee) break; // Fee is sufficient
      fee = newFee; // Recalculate with higher fee
    }
    
    // 4. Build final outputs (amountSompi=0 means send all: to self, or to recipient with sweepAll)
    const sendAmount = amountSompi === 0n ? selectedAmount - fee : amountSompi;
    const change = selectedAmount - sendAmount - fee;

    /* BALANCE-FLOOR (v2): committed collateral + IOU backing is value-level, not
       coin-level. After this send, wallet balance must not drop below the locked
       total — unless this send IS the funding for a committed agreement
       (fundingAgrId), whose own commitment is excluded from the floor. */
    try {
      const { getLockedTotals, getAgreementCommitments } = await import('./utxo_ledger');
      const lt = await getLockedTotals(senderAddress); // KV_LOCK_SCOPE: only this wallet's locks
      // AUDIT 2026-10-31: the floor protects the MAIN wallet's collateral/IOU backing. Pledge
      // and vault addresses hold none of it, so applying it there blocked reclaims and vault sends.
      const _mains: string[] = [];
      try { const SS = require('expo-secure-store'); for (const k of ['kaspa_address_real', 'kaspa_address_tutorial', 'kaspa_address', 'kv_kaspa_address']) { const a = await SS.getItemAsync(k); if (a) _mains.push(a); } } catch {}
      let floor = (!_mains.length || _mains.indexOf(senderAddress) >= 0) ? lt.total : 0n;
      // AUDIT pass 3: paying an IOU spends exactly the value its own lock reserves.
      if ((params as any).settlingIouId) {
        try { const L = await import('./utxo_ledger'); const rows: any[] = ((await (L as any).getTaggedUtxos()).iou || []); for (const r of rows) if (r.iouId === (params as any).settlingIouId) floor -= BigInt(r.entry?.amountSompi || 0); } catch {}
        if (floor < 0n) floor = 0n;
      }
      if (params.fundingAgrId) {
        const own = await getAgreementCommitments(params.fundingAgrId);
        for (const e of own) { if (e.status === 'collateral-committed') floor -= BigInt(e.amountSompi); }
        if (floor < 0n) floor = 0n;
      }
      if (floor > 0n) {
        let walletTotal = 0n;
        for (const u of utxos) walletTotal += BigInt(u.utxoEntry?.amount || (u as any).amount || '0');
        // AUDIT 2026-12-07: collateral + IOU reserve value across the WHOLE wallet. Public-proof
        // txs (and refills) gather only one side, so measure everything the wallet holds.
        if (_lane && (_pub || params._laneRefill)) { const _w = await _kvWholeWalletSompi(network, senderAddress, _lane); if (_w !== null) walletTotal = _w; }
        const after = (recipientAddress === senderAddress) ? walletTotal - fee : walletTotal - sendAmount - fee; // self-send only costs the fee
        if (after < floor) {
          return { success: false, error: `Would spend reserved value: ${Number(floor) / 1e8} KAS locked (collateral + IOU), wallet would drop to ${Number(after) / 1e8} KAS. Settle or reduce the amount.` };
        }
      }
    } catch (e) { console.warn('[REST-TX] balance-floor check failed (non-fatal):', e); }
    // KV_TRIPWIRE: attach the link only when this tx actually spends an
    // identity-address coin (those are the exposed ones; lane coins stay
    // payload-free so nothing ties them to the identity).
    let _twAttached = false;
    if (_twPlan) {
      try {
        const _idSpk = bytesToHex(senderScript).toLowerCase();
        if (selectedUtxos.some(u => String(u.utxoEntry.scriptPublicKey.scriptPublicKey).toLowerCase() === _idSpk)) {
          const _L = await require('./kv_id_chain').kvChainReveal();
          if (_L) {
            payload = bytesToHex(new TextEncoder().encode('KVTW1|' + _L.ci + '|' + _L.cl + '|' + _L.cn));
            payloadBytes = hexToBytes(payload);
            _twAttached = true;
            console.log('[REST-TX] tripwire link attached (ci', _L.ci + ')');
          }
        }
      } catch (e) { console.warn('[REST-TX] tripwire skipped (non-fatal):', e); }
    }
    const outputsData: { value: bigint; scriptVersion: number; script: Uint8Array }[] = [
      { value: sendAmount, scriptVersion: 0, script: recipientScript },
    ];
    if (sendAmount <= 0n || isDust(sendAmount, recipientScript.length)) return { success: false, error: 'Amount too small: ' + sendAmount + ' sompi after fee' };
    { const _fe = kvFeeCeilingError(fee, sendAmount, amountSompi === 0n, payloadBytes.length > 0); if (_fe) return { success: false, error: _fe }; } // AUDIT 2026-11-01
    const _finalPlan = kvPlanOutputs(selectedUtxos.map(u => BigInt(u.utxoEntry.amount)), sendAmount, change, _chgEstScript.length); // [KV_STORAGE_MASS_KIP9]
    if (_finalPlan.error) return { success: false, error: _finalPlan.error };
    // KV_HOME_LANE: change above the float hides at a fresh home hash; small change keeps
    // the identity float alive (pledge-ownership proofs check the funder's main address).
    let _chgScript = senderScript;
    let _chgAddr = senderAddress;
    if (change > 0n && _finalPlan.keepChange) {
      if (_selfHome) { _chgScript = hexToBytes(_selfHome.spkHex); _chgAddr = _selfHome.address; }
      else if (_lane && (_mainRetired || _hidPay || change > require('./kv_home_lane').KV_FLOAT_SOMPI)) {
        try {
          const _ck = await require('./kv_home_lane').kvPeekChange(network); // committed after confirm, BEFORE broadcast
          if (_ck) { _chgScript = hexToBytes(_ck.spkHex); _chgAddr = _ck.address; _laneCommitIdx = _ck.index; console.log('[REST-TX] change -> fresh hashed home #' + _ck.index, _ck.address.slice(0, 24)); }
        } catch (e) { console.warn('[REST-TX] change stays at identity (reserve failed):', e); }
      }
      outputsData.push({ value: change, scriptVersion: 0, script: _chgScript });
    } else if (change > 0n) {
      fee += change; // Absorb dust change into fee (v2: locked value is balance-level, never rides a specific coin)
    }
    
    // [KV_TX_SIM] simulate before signing (opt-in user-facing sends only)
    if (params.preview) {
      let _wt = 0n; for (const u of utxos) _wt += BigInt(u.utxoEntry?.amount || (u as any).amount || '0');
      if (_lane && _pub) { try { const _w = await _kvWholeWalletSompi(network, senderAddress, _lane); if (_w !== null) _wt = _w; } catch {} } // AUDIT 2026-12-07: whole wallet, not just the public side
      // KV_HOME_LANE: tell the simulation what the hybrid wallet is really doing
      let _selfOwned = recipientAddress === senderAddress;
      if (!_selfOwned && _lane) { try { _selfOwned = _lane.addrSet.has(recipientAddress) || await require('./kv_home_lane').kvIsMyWalletAddr(recipientAddress); } catch {} }
      const _hiddenIn = _lane ? selectedUtxos.filter((u: any) => u.address && u.address !== senderAddress).length : 0;
      const _ok = await require('./tx_preview').confirmSimulatedTx({ requester: String(params.preview), from: senderAddress, to: recipientAddress, amountSompi: sendAmount, changeSompi: (change > 0n && _finalPlan.keepChange) ? change : 0n, feeSompi: fee, walletSompi: _wt, payloadHex: payload || '', inputs: selectedUtxos.length, prepareOnly: !!params.prepareOnly,
        selfOwned: _selfOwned, hiddenInputs: _hiddenIn, changeHidden: _chgAddr !== senderAddress, refilledSompi: _refilled });
      if (!_ok) return { success: false, error: 'Cancelled after simulation - nothing was sent' };
    }
    // AUDIT 2026-12-07: the user confirmed (or no preview) - consume the hidden home index now,
    // BEFORE broadcast, so a crash after broadcast can never lose track of the change address.
    if (_laneCommitIdx !== null) {
      try { await require('./kv_home_lane').kvCommitChange(_laneCommitIdx); }
      catch (e) { return { success: false, error: 'Could not record the hidden change address - nothing was sent. Try again.' }; }
    }

    // 5. Sign inputs
    const inputsData = selectedUtxos.map(u => ({
      txId: hexToBytes(u.outpoint.transactionId),
      index: u.outpoint.index,
      sequence: 0n,
      sigOpCount: 1,
      scriptVersion: 0,
      scriptPubKey: hexToBytes(u.utxoEntry.scriptPublicKey.scriptPublicKey),
      value: BigInt(u.utxoEntry.amount),
    }));
    
    const subnetworkId = hexToBytes(SUBNETWORK_ID_NATIVE);
    const signedInputs: any[] = [];
    
    for (let i = 0; i < inputsData.length; i++) {
      const sighash = payloadBytes.length > 0
        ? computeSighashPayload(0, inputsData, outputsData, i, subnetworkId, 0n, 0n, true, payloadBytes)
        : computeSighash(0, inputsData, outputsData, i, subnetworkId, 0n, 0n, true, payloadBytes);
      // KV_HOME_LANE: sign with the key that owns THIS input's spk (identity or a lane key)
      const _ik = _spkKey.get(bytesToHex(inputsData[i].scriptPubKey)) || { priv: privKeyBytes, redeem: _senderP2sh ? hexToBytes(_redeemHex) : null };
      const sig = schnorr.sign(sighash, _ik.priv);
      const sigWithType = concat(sig, writeU8(SIG_HASH_ALL));
      const sigScript = _ik.redeem
        ? concat(writeU8(sigWithType.length), sigWithType, writeU8(_ik.redeem.length), _ik.redeem) // KV_P2SH_SENDER: reveal the p2pk redeem
        : concat(writeU8(sigWithType.length), sigWithType);
      
      signedInputs.push({
        previousOutpoint: { transactionId: selectedUtxos[i].outpoint.transactionId, index: selectedUtxos[i].outpoint.index },
        signatureScript: bytesToHex(sigScript),
        sequence: '0',
        sigOpCount: 1,
      });
    }
    
    // 6. Build & submit
    const tx = {
      version: 0,
      inputs: signedInputs,
      outputs: outputsData.map(o => ({
        amount: o.value.toString(),
        scriptPublicKey: { version: o.scriptVersion, scriptPublicKey: bytesToHex(o.script) },
      })),
      lockTime: '0',
      subnetworkId: SUBNETWORK_ID_NATIVE,
      gas: '0',
      payload: payload || '',
    };
    
    // PREDICT_TXID_CHECKPOINT — predict this tx's id before broadcast (for refund escrow-UTXO prediction)
    let _predictedTxId = '';
    try {
      _predictedTxId = computeTxId({
        version: 0,
        inputs: inputsData.map(inp => ({ prevTxId: bytesToHex(inp.txId), prevIndex: inp.index, sequence: inp.sequence })),
        outputs: outputsData.map(o => ({ amount: o.value, scriptVersion: o.scriptVersion, scriptHex: bytesToHex(o.script) })),
        lockTime: 0n,
        subnetworkId: SUBNETWORK_ID_NATIVE,
        gas: 0n,
        payloadHex: payload || '',
      });
      console.log('[REST-TX] PREDICTED txid:', _predictedTxId, '| escrow outpoint =', _predictedTxId + ':0');
    } catch (e) { console.warn('[REST-TX] txid prediction failed (non-fatal):', e); }
    // FREEZE POINT — return the signed-but-unbroadcast tx + its predicted id
    if (params.prepareOnly) {
      if (!_predictedTxId) return { success: false, error: 'txid prediction failed — cannot prepare refund' };
      console.log('[REST-TX] PREPARE-ONLY — frozen, not broadcast. txid:', _predictedTxId);
      return { success: true, predictedTxId: _predictedTxId, preparedTx: tx };
    }
    console.log('[REST-TX] === SUBMITTING TX ===');
    console.log('[REST-TX] Inputs:', signedInputs.length);
    console.log('[REST-TX] Outputs:', outputsData.length);
    console.log('[REST-TX] Fee:', fee.toString(), 'sompi');
    console.log('[REST-TX] Payload:', payload ? payload.slice(0, 40) + '...' : 'none');
    console.log('[REST-TX] TX JSON:', JSON.stringify(tx).slice(0, 200) + '...');
    let result: any;
    if (payload && payload.length > 0) {
      console.log('[REST-TX] payload present -> submitting via wRPC (REST strips payload)');
      try { (tx as any).__payloadAddress = params.recipientAddress || ''; } catch {}
      const _w = await _wrpcSubmit(tx, network, _predictedTxId);
      if (_w.error && /orphan/i.test(_w.error) && !(params as any).__orphanRebuilt) {
        let _ph = 0;
        for (const u of selectedUtxos) { const k = ((u as any).outpoint?.transactionId || '') + ':' + ((u as any).outpoint?.index ?? 0); if (_pendingChange.has(k)) { _pendingChange.delete(k); _spentOutpoints.add(k); _ph++; } }
        if (_ph) { console.warn('[REST-TX] orphan came from remembered change that never landed - dropped ' + _ph + ', rebuilding from real coins'); return sendKaspaViaRest({ ...params, __orphanRebuilt: true } as any); }
      }
      if (_w.error && _w.mayLand) return { success: false, error: 'wRPC submit unconfirmed: ' + _w.error + (_predictedTxId ? ' (it may still land: check tx ' + _predictedTxId.slice(0, 12) + '… before retrying)' : '') }; // AUDIT 2026-11-01
      if (_w.error) {
        console.error('[REST-TX] wRPC submit FAILED:', _w.error);
        // AUDIT 2026-10-31: a timeout/disconnect can happen AFTER the node accepted the tx.
        // Before calling it failed (which invites a retry = double payment), look it up.
        if (_predictedTxId && !/orphan|already spent|double|insufficient|rejected|invalid|mass|fee/i.test(_w.error) && await _kvLanded(network, _predictedTxId)) {
          console.warn('[REST-TX] submit errored but the tx IS on chain - treating as sent');
          result = { transactionId: _predictedTxId };
        } else {
          if (_twAttached) { console.warn('[REST-TX] tripwire tx rejected and not on chain - resending plain (the link is optional, money is not)'); return sendKaspaViaRest({ ...params, __twSkip: true } as any); }
          return { success: false, error: 'wRPC submit failed: ' + _w.error + (_predictedTxId ? ' (it may still land: check tx ' + _predictedTxId.slice(0, 12) + '… before retrying)' : '') };
        }
      } else {
        // [KV_TXID_TRUTH] relay is untrusted: predicted id wins; a different id = failure.
        const _rid = kvResolveSubmittedTxId(_predictedTxId, _w.transactionId);
        if ('error' in _rid) {
          console.error('[REST-TX] relay txid rejected:', _rid.error);
          return { success: false, error: _rid.error };
        }
        result = { transactionId: _rid.txId };
      }
    } else {
      // AUDIT 2026-11-01: a non-OK/thrown REST submit may still have reached the node - look up the predicted id first
      let _subErr = '';
      try {
        const submitResp = await fetch(`${API_BASES[network]}/transactions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ transaction: tx, allowOrphan: false }),
        });
        if (!submitResp.ok) {
          const errBody = await submitResp.text();
          console.error('[REST-TX] Submit FAILED:', submitResp.status, errBody);
          _subErr = `Submit failed (${submitResp.status}): ${errBody}`;
        } else result = await submitResp.json();
      } catch (e: any) { _subErr = 'Submit failed: ' + String((e && e.message) || e); }
      if (_subErr) {
        if (_predictedTxId && !/orphan|already spent|double|insufficient|rejected|invalid|mass|fee/i.test(_subErr) && await _kvLanded(network, _predictedTxId)) {
          console.warn('[REST-TX] submit errored but the tx IS on chain - treating as sent');
          result = { transactionId: _predictedTxId };
        } else {
          return { success: false, error: _subErr + (_predictedTxId ? ' (it may still land: check tx ' + _predictedTxId.slice(0, 12) + '… before retrying)' : '') };
        }
      }
    }
    console.log('[REST-TX] Submit response:', JSON.stringify(result));
    if (_predictedTxId) {
      const _nodeTxId = result.transactionId || '';
      console.log('[REST-TX] PREDICT CHECK:', _predictedTxId === _nodeTxId ? 'MATCH ✓' : ('MISMATCH ✗ node=' + _nodeTxId));
    }
    // [KV_TXID_TRUTH] never fabricate an id (was sha256(JSON(tx))): empty -> predicted id.
    const txId: string = result.transactionId || _predictedTxId || '';
    if (!txId) {
      for (const u of selectedUtxos) _spentOutpoints.add(((u as any).outpoint?.transactionId || '') + ':' + ((u as any).outpoint?.index ?? 0));
      return { success: false, error: 'Submitted, but no transaction id could be confirmed — check the explorer before retrying.' };
    }
    const explorerBase = network === 'mainnet' ? 'https://explorer.kaspa.org/txs/' : 'https://explorer-tn10.kaspa.org/txs/';

    /* re-anchor removed: v2 IOU locks are value-level; nothing coin-anchored to move */
    
    // Merkle archive: per-TX proof to Arweave (fire-and-forget, ~0.6 KB, free)
    uploadPerTxProof({
      txId,
      txIndex: 0,
      amountSompi: amountSompi,
      scriptPubKey: bytesToHex(recipientScript),
      daaScore: 0,
      txType: recipientAddress === senderAddress ? 'self' : 'send',
      balanceAfter: 0,
      uploadFn: async (data, tags) => {
        const r = await uploadToIrys(data, tags);
        return r.txId || '';
      },
      network: network === 'mainnet' ? 'mainnet' : 'testnet',
    }).catch(e => console.warn('[REST-TX] Merkle proof failed (non-fatal):', e));

    // SPENT-TRACK: record consumed inputs + chainable change
    try {
      for (const u of selectedUtxos) {
        _spentOutpoints.add(((u as any).outpoint?.transactionId || '') + ':' + ((u as any).outpoint?.index ?? 0));
      }
      // KV_RECV_ROTATE: spending from the current receive address just revealed its key -
      // rotate so the Receive screen never hands out a revealed address again.
      if (_lane) {
        try {
          const HL = require('./kv_home_lane');
          const _cur = await HL.kvRecvAddress(network);
          if (_cur && selectedUtxos.some((u: any) => u.address === _cur)) {
            const _nx = await HL.kvRecvAddress(network, true);
            console.log('[REST-TX] receive address spent from -> rotated to', String(_nx).slice(0, 24));
          }
        } catch (e) { console.warn('[REST-TX] receive rotate skipped:', e); }
      }
      // chain only the change output that actually exists in this tx (index 1)
      if (params._laneRefill && /^[0-9a-f]{64}$/i.test(txId)) { // KV_PUBLIC_PROOF: the refilled public coin is spendable right away
        _pendingChange.set(txId + ':0', { txId, index: 0, amount: outputsData[0].value.toString(), script: bytesToHex(outputsData[0].script), address: senderAddress, at: Date.now() });
      }
      const _chgOut = outputsData.length > 1 ? outputsData[1] : null;
      if (_chgOut && _chgOut.value > 0n && /^[0-9a-f]{64}$/i.test(txId)) {
        _pendingChange.set(txId + ':1', { txId, index: 1, amount: _chgOut.value.toString(), script: bytesToHex(_chgOut.script), address: _chgAddr, at: Date.now() }); // KV_HOME_LANE: remember the REAL change script/address
      }
    } catch (e) { console.warn('[REST-TX] spent-track record failed:', e); }
    try { require('./kv_retire_pledge').kvKnownSendAdd(String(txId)); } catch {} // KV_TRIPWIRE: never alarm on own sends
    return { success: true, txId, explorerUrl: explorerBase + txId };
  } catch (e: any) {
    console.error('[REST-TX] EXCEPTION:', e.message, e.stack?.slice(0, 200));
    return { success: false, error: e.message || 'Transaction failed' };
  }
}

// ============================================================================
// BROADCAST A PREPARED (FROZEN) TX — the body must be byte-identical to the one
// whose txid was predicted, or the refund points at a UTXO that never exists.
// ============================================================================
// ============================================================================
// WRPC SUBMIT — REST SubmitTxModel silently strips the payload field, so any tx
// carrying a payload must go to the node over wRPC (@kcoin/kaspa-web3.js).
// Takes the REST-shaped tx object; returns { transactionId } or { error }.
// ============================================================================
async function _wrpcSubmit(restTx: any, network: KaspaNetwork, idHint: string): Promise<{ transactionId?: string; error?: string; mayLand?: boolean }> {
  // KV_ORPHAN_RETRY: a chained tx can reach a node that has not seen its parent yet - resend the same tx
  const _waits = [3000];   // inner retry already waits 12 s; a real orphan is rebuilt by the sender
  let _r = await _wrpcSubmitOnce(restTx, network, idHint);
  for (let _i = 0; _i < _waits.length && _r.error && /orphan/i.test(_r.error); _i++) {
    console.warn('[REST-TX] parent not on this node yet (orphan) - resending same tx in ' + _waits[_i] + 'ms');
    await new Promise((res) => setTimeout(res, _waits[_i]));
    _r = await _wrpcSubmitOnce(restTx, network, idHint);
    if (_r.error && /already (in the mempool|accepted)|duplicate/i.test(_r.error)) return _kvRelayClaim(network, idHint, 'relay says already in mempool'); // AUDIT 2026-11-01
  }
  return _r;
}
// AUDIT 2026-11-01: an "already in mempool" / empty-id relay reply is only a claim - confirm it on the public API.
async function _kvRelayClaim(network: KaspaNetwork, idHint: string, why: string): Promise<{ transactionId?: string; error?: string; mayLand?: boolean }> {
  if (idHint && await _kvLanded(network, idHint)) return { transactionId: idHint };
  return { error: why + ' but the tx is not visible on the public API yet', mayLand: true };
}
async function _wrpcSubmitOnce(restTx: any, network: KaspaNetwork, idHint: string): Promise<{ transactionId?: string; error?: string; mayLand?: boolean }> {
  // RELAY-SUBMIT: public tn10 wRPC is borsh-only and REST strips payloads, so
  // payload txs go through the TownHall relay (stateless forwarder; the txid
  // commits the payload, so PREDICT CHECK verifies the broadcast independently).
  const RELAYS = [
    'https://kasvillage.app.runonflux.io/api/kaspa/submit-tx',
  ];
  let lastErr = 'no relay reachable';
  let _orphanTries = 0;
  // orphan retries re-enter the loop; extend the iteration list so 'continue'
  // has somewhere to go: same relay repeated.
  const ATTEMPTS = [...RELAYS, ...Array(6).fill(RELAYS[0])];
  for (const url of ATTEMPTS) {
    try {
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ transaction: restTx, allowOrphan: false, network: String(network).startsWith('testnet') ? 'testnet-10' : 'mainnet', idHint, payloadAddress: (restTx && restTx.__payloadAddress) || '', payload_address: (restTx && restTx.__payloadAddress) || '' }),
      });
      const bodyText = await resp.text();
      let j: any = {};
      try { j = JSON.parse(bodyText); } catch {}
      if (resp.status === 422 || (resp.status === 400 && j.error)) {
        const em = String(j.error || bodyText.slice(0, 200));
        if (/already accepted by the consensus|already in the mempool/i.test(em)) { console.log('[REST-TX] relay says tx already in - verifying on public API'); return _kvRelayClaim(network, idHint, 'relay says already in mempool'); } // AUDIT 2026-11-01
        // orphan-retry: parent tx not yet visible on the node that got this
        // submit (LB / mempool sync gap). The tx is fine — wait, resubmit.
        if (/orphan/i.test(em) && (_orphanTries = (_orphanTries || 0) + 1) <= 6) {
          console.log('[REST-TX] orphan (parent not propagated yet) — retry ' + _orphanTries + '/6 in 2s');
          await new Promise((r) => setTimeout(r, 2000));
          continue;
        }
        // Node/gate rejection is final — same result on any relay.
        return { error: em };
      }
      if (!resp.ok) { lastErr = 'relay ' + resp.status + ': ' + bodyText.slice(0, 200); continue; }
      // Durable-records mirror: the Flux relay's disk is recycled on redeploy,
      // so fan the accepted tx out to the persistent VPS relays too. Same txid
      // -> mempool dedupes; each relay files the payload record on its own
      // disk. Fire-and-forget: never blocks or fails the primary submit.
      try {
        const _mp = 'ht'+'tp://', _ms = ':358'+'16/api/kaspa/submit-tx';
        const MIRRORS = [
          _mp + ['38','240','227','139'].join('.') + _ms,
          _mp + ['157','90','51','2'].join('.') + _ms,
          _mp + ['65','108','72','85'].join('.') + _ms,
          _mp + ['82','65','58','211'].join('.') + _ms,
        ];
        const mBody = JSON.stringify({ transaction: restTx, allowOrphan: false, network: String(network).startsWith('testnet') ? 'testnet-10' : 'mainnet', idHint, payloadAddress: (restTx && restTx.__payloadAddress) || '', payload_address: (restTx && restTx.__payloadAddress) || '' });
        for (const mu of MIRRORS) {
          fetch(mu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: mBody }).catch(() => {});
        }
      } catch {}
      if (!(j && j.transactionId)) return _kvRelayClaim(network, idHint, 'relay accepted with no txid'); // AUDIT 2026-11-01
      return { transactionId: j.transactionId };
    } catch (e: any) {
      lastErr = String((e && e.message) || e);
    }
  }
  return { error: 'relay submit failed: ' + lastErr };
}

export async function broadcastPreparedTx(tx: any, network: KaspaNetwork): Promise<RestTxResult> {
  if (require('./kv_tutorial').kvIsTutorial()) return require('./kv_tutorial').kvTutorialTx(); // KV_TUTORIAL_GUARD
  try {
    let result: any;
    if (tx && tx.payload && tx.payload.length > 0) {
      console.log('[REST-TX] prepared tx carries payload -> wRPC broadcast');
      // [KV_TXID_TRUTH] recompute the id from the frozen body itself
      let _pred = (tx.__predictedTxId as string) || '';
      try {
        _pred = computeTxId({
          version: 0,
          inputs: (tx.inputs || []).map((i: any) => ({ prevTxId: i.previousOutpoint.transactionId, prevIndex: Number(i.previousOutpoint.index), sequence: BigInt(i.sequence || 0) })),
          outputs: (tx.outputs || []).map((o: any) => ({ amount: BigInt(o.amount), scriptVersion: Number(o.scriptPublicKey?.version || 0), scriptHex: o.scriptPublicKey?.scriptPublicKey || '' })),
          lockTime: BigInt(tx.lockTime || 0),
          subnetworkId: tx.subnetworkId || SUBNETWORK_ID_NATIVE,
          gas: BigInt(tx.gas || 0),
          payloadHex: tx.payload || '',
        });
      } catch (e) { console.warn('[REST-TX] prepared txid recompute failed:', e); }
      const _w = await _wrpcSubmit(tx, network, _pred);
      if (_w.error) {
        console.error('[REST-TX] Prepared wRPC submit FAILED:', _w.error);
        return { success: false, error: 'wRPC submit failed: ' + _w.error + (_w.mayLand && _pred ? ' (it may still land: check tx ' + _pred.slice(0, 12) + '… before retrying)' : '') }; // AUDIT 2026-11-01
      }
      const _rid = kvResolveSubmittedTxId(_pred, _w.transactionId);
      if ('error' in _rid) return { success: false, error: _rid.error };
      result = { transactionId: _rid.txId };
    } else {
      const submitResp = await fetch(`${API_BASES[network]}/transactions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ transaction: tx, allowOrphan: false }),
      });
      if (!submitResp.ok) {
        const errBody = await submitResp.text();
        console.error('[REST-TX] Prepared submit FAILED:', submitResp.status, errBody);
        return { success: false, error: `Submit failed (${submitResp.status}): ${errBody}` };
      }
      result = await submitResp.json();
    }
    const txId = result.transactionId || '';
    const explorerBase = network === 'mainnet' ? 'https://explorer.kaspa.org/txs/' : 'https://explorer-tn10.kaspa.org/txs/';
    console.log('[REST-TX] Prepared tx broadcast:', txId);
    try { require('./kv_retire_pledge').kvKnownSendAdd(String(txId)); } catch {} // KV_TRIPWIRE: never alarm on own sends
    return { success: true, txId, explorerUrl: explorerBase + txId };
  } catch (e: any) {
    return { success: false, error: e.message || 'Broadcast failed' };
  }
}

// ============================================================================
// INSCRIBE IDENTITY VIA REST
// ============================================================================
export async function inscribeIdentityViaRest(params: {
  identityHash: string; address: string; privateKeyHex: string; network: KaspaNetwork;
}): Promise<RestTxResult> {
  if (require('./kv_tutorial').kvIsTutorial()) return require('./kv_tutorial').kvTutorialTx(); // KV_TUTORIAL_GUARD
  const marker = new TextEncoder().encode('KV2U');
  const version = new Uint8Array([0x02]);
  const hashBytes = hexToBytes(params.identityHash.slice(0, 64));
  const payloadData = concat(marker, version, hashBytes);
  
  console.log('[REST-TX] === inscribeIdentityViaRest ===');
  console.log('[REST-TX] address:', params.address);
  console.log('[REST-TX] network:', params.network);
  console.log('[REST-TX] identityHash:', params.identityHash.slice(0, 16) + '...');
  console.log('[REST-TX] payload:', bytesToHex(payloadData).slice(0, 40) + '...');
  return sendKaspaViaRest({
    senderAddress: params.address,
    recipientAddress: params.address,
    amountSompi: 0n,  // Send all back to self - inscription is in payload
    privateKeyHex: params.privateKeyHex,
    network: params.network,
    payload: bytesToHex(payloadData),
  });
}

// ============================================================================
// CHECK BALANCE VIA REST
// ============================================================================
export async function getBalanceRest(address: string, network: KaspaNetwork): Promise<bigint> {
  const resp = await fetch(`${API_BASES[network]}/addresses/${address}/balance`);
  if (!resp.ok) throw new Error(`Balance check failed: ${resp.status}`);
  const data = await resp.json();
  return BigInt(data.balance);
}

// ============================================================================
// FROST Release: Send from FROST address using pre-computed aggregate signature
// Instead of signing with a private key, uses the aggregate Schnorr sig
// from the FROST partial sig exchange
// ============================================================================

// ============================================================================
// CANONICAL FROST TX ? deterministic TX construction for 2-of-2 FROST
// Both buyer and seller MUST produce identical sighashes
// Rules: UTXOs sorted by txId+index, outputs sorted buyer?seller, no change
// ============================================================================
export interface CanonicalFrostTxParams {
  frostAddress: string;
  buyerAddress: string;
  sellerAddress: string;
  buyerAmountSompi: bigint;
  sellerAmountSompi: bigint;
  network: string;
  utxoSnapshot?: Array<{ t: string; i: number; a: string; s: string }>;
}

export interface CanonicalFrostTx {
  utxos: any[];
  inputs: { txId: Uint8Array; index: number; sequence: bigint; sigOpCount: number; scriptVersion: number; scriptPubKey: Uint8Array; value: bigint }[];
  outputs: { value: bigint; scriptVersion: number; script: Uint8Array }[];
  fee: bigint;
  totalIn: bigint;
  lockTime?: bigint; // 0/undefined for release/cancel; set for timelocked refund
}

export interface RefundFrostTxParams {
  predictedTxId: string;      // escrow output txid predicted via computeTxId
  escrowOutputIndex: number;  // 0
  depositSompi: bigint;       // the funder's deposit sitting at the escrow
  escrowScriptHex: string;    // scriptPubKey of the escrow output (frost address script)
  ownAddress: string;         // where the refund returns funds (the funder)
  fundDAA: bigint;            // current DAA score at funding time
  N: bigint;                  // timeout window in DAA
}

// Builds a timelocked refund tx: spends the (predicted) escrow UTXO back to the funder,
// valid only after fundDAA + N. Signing uses the same FROST 2-of-2 ceremony as release.
export function buildRefundFrostTx(params: RefundFrostTxParams): CanonicalFrostTx {
  const FEE = 10000n;
  const { predictedTxId, escrowOutputIndex, depositSompi, escrowScriptHex, ownAddress, fundDAA, N } = params;
  if (depositSompi <= FEE) throw new Error('Refund: deposit too low for fee');
  const escrowScript = hexToBytes(escrowScriptHex);
  const ownScript = addressToScript(ownAddress);
  const inputs = [{
    txId: hexToBytes(predictedTxId),
    index: escrowOutputIndex,
    sequence: 0n,
    sigOpCount: 1,
    scriptVersion: 0,
    scriptPubKey: escrowScript,
    value: depositSompi,
  }];
  const outputs = [{ value: depositSompi - FEE, scriptVersion: 0, script: ownScript }];
  const utxos = [{
    outpoint: { transactionId: predictedTxId, index: escrowOutputIndex },
    utxoEntry: { amount: depositSompi.toString(), scriptPublicKey: { scriptPublicKey: escrowScriptHex } },
  }];
  return { utxos, inputs, outputs, fee: FEE, totalIn: depositSompi, lockTime: fundDAA + N };
}

export async function buildCanonicalFrostTx(params: CanonicalFrostTxParams): Promise<CanonicalFrostTx> {
  const { frostAddress, buyerAddress, sellerAddress, buyerAmountSompi, sellerAmountSompi, network } = params;
  const FEE = 10000n;

  // 1. Fetch and sort UTXOs deterministically (or use snapshot)
  let rawUtxos: any[];
  if (params.utxoSnapshot && params.utxoSnapshot.length > 0) {
    rawUtxos = params.utxoSnapshot.map(u => ({ outpoint: { transactionId: u.t, index: u.i }, utxoEntry: { amount: u.a, scriptPublicKey: { scriptPublicKey: u.s } } }));
    console.log('[FROST-Canonical] Using UTXO snapshot:', rawUtxos.length, 'UTXOs');
  } else {
    const apiBase = network === 'mainnet' ? 'https://api.kaspa.org' : (network === 'testnet-10' ? 'https://api-tn10.kaspa.org' : 'https://api-tn.kaspa.org');
    const utxoResp = await fetch(apiBase + '/addresses/' + frostAddress + '/utxos');
    if (!utxoResp.ok) throw new Error('Failed to fetch FROST UTXOs');
    rawUtxos = await utxoResp.json();
  }
  if (!rawUtxos || rawUtxos.length === 0) throw new Error('No UTXOs in FROST address');

  // Sort UTXOs by txId (ascending) then index (ascending) ? deterministic
  const utxos = [...rawUtxos].sort((a: any, b: any) => {
    const cmp = a.outpoint.transactionId.localeCompare(b.outpoint.transactionId);
    return cmp !== 0 ? cmp : a.outpoint.index - b.outpoint.index;
  });

  let totalIn = 0n;
  for (const u of utxos) totalIn += BigInt(u.utxoEntry.amount);

  // 2. Build outputs ? buyer first, seller second (deterministic order)
  const buyerScript = addressToScript(buyerAddress);
  const sellerScript = addressToScript(sellerAddress);
  
  // Distribute: total - fee split according to agreement amounts
  const available = totalIn - FEE;
  if (available <= 0n) throw new Error('FROST balance too low for fee');
  
  // Use exact agreement amounts if they sum to <= available
  let bOut = buyerAmountSompi;
  let sOut = sellerAmountSompi;
  const requestedTotal = bOut + sOut;
  
  if (requestedTotal > available) {
    // Scale down proportionally
    bOut = (available * buyerAmountSompi) / requestedTotal;
    sOut = available - bOut;
  } else if (requestedTotal < available) {
    // Extra goes to seller (dust remainder)
    sOut += (available - requestedTotal);
  }

  const outputs: { value: bigint; scriptVersion: number; script: Uint8Array }[] = [];
  if (bOut > 0n) outputs.push({ value: bOut, scriptVersion: 0, script: buyerScript });
  if (sOut > 0n) outputs.push({ value: sOut, scriptVersion: 0, script: sellerScript });

  // 3. Build input data
  const inputs = utxos.map((u: any) => ({
    txId: hexToBytes(u.outpoint.transactionId),
    index: u.outpoint.index,
    sequence: 0n,
    sigOpCount: 1,
    scriptVersion: 0,
    scriptPubKey: hexToBytes(u.utxoEntry.scriptPublicKey.scriptPublicKey),
    value: BigInt(u.utxoEntry.amount),
  }));

  return { utxos, inputs, outputs, fee: FEE, totalIn };
}

export function canonicalSighash(tx: CanonicalFrostTx, inputIndex: number): Uint8Array {
  const subnetId = hexToBytes('0000000000000000000000000000000000000000');
  return computeSighash(0, tx.inputs, tx.outputs, inputIndex, subnetId, tx.lockTime ?? 0n, 0n, true, new Uint8Array(0));
}

export async function submitCanonicalFrostTx(params: {
  tx: CanonicalFrostTx;
  perInputSigner: (sighashHex: string, inputIndex: number) => string;
  network: string;
  buyerSighashes?: string[];
}): Promise<{ success: boolean; txId?: string; error?: string }> {
  const { tx, perInputSigner, network } = params;
  if (require('./kv_tutorial').kvIsTutorial()) return require('./kv_tutorial').kvTutorialTx(); // KV_TUTORIAL_GUARD
  const apiBase = network === 'mainnet' ? 'https://api.kaspa.org' : (network === 'testnet-10' ? 'https://api-tn10.kaspa.org' : 'https://api-tn.kaspa.org');

  const signedInputs = tx.utxos.map((u: any, idx: number) => {
    const sighash = params.buyerSighashes?.[idx] ? hexToBytes(params.buyerSighashes[idx]) : canonicalSighash(tx, idx);
    const sigHex = perInputSigner(params.buyerSighashes?.[idx] || bytesToHex(sighash), idx);
    console.log('[FROST-Canonical] Input', idx, 'sighash:', bytesToHex(sighash).slice(0,20), 'sig:', sigHex.slice(0,20));
    const sb = hexToBytes(sigHex);
    const swt = new Uint8Array(sb.length + 1); swt.set(sb); swt[sb.length] = 0x01;
    const ss = new Uint8Array(1 + swt.length); ss[0] = swt.length; ss.set(swt, 1);
    return { previousOutpoint: { transactionId: u.outpoint.transactionId, index: u.outpoint.index }, signatureScript: bytesToHex(ss), sequence: '0', sigOpCount: 1 };
  });

  const outputs = tx.outputs.map(o => ({
    amount: o.value.toString(),
    scriptPublicKey: { version: o.scriptVersion, scriptPublicKey: bytesToHex(o.script) },
  }));

  const txBody = {
    transaction: {
      version: 0, inputs: signedInputs, outputs,
      lockTime: (tx.lockTime ?? 0n).toString(), subnetworkId: '0000000000000000000000000000000000000000', gas: '0', payload: '',
    },
  };

  const submitResp = await fetch(apiBase + '/transactions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(txBody),
  });

  if (!submitResp.ok) {
    const errText = await submitResp.text();
    return { success: false, error: 'L1 rejected: ' + errText };
  }

  const result = await submitResp.json();
  { const _kid = result.transactionId || result.txId || ''; try { require('./kv_retire_pledge').kvKnownSendAdd(String(_kid)); } catch {} } // KV_TRIPWIRE
  return { success: true, txId: result.transactionId || result.txId || '' };
}

export async function sendKaspaWithSignature(params: {
  senderAddress: string;
  recipientAddress: string;
  amountSompi: bigint;
  aggregateSignature?: string;  // 64-byte hex Schnorr sig (optional when perInputSigner used)
  aggregatePubkey: string;     // 33-byte compressed pubkey of the FROST address
  network: string;
  recipients?: Array<{ address: string; amount: bigint }>;
  perInputSigner?: (sighashHex: string, inputIndex: number) => string;
}): Promise<{ success: boolean; txId?: string; error?: string }> {
  const { senderAddress, recipientAddress, amountSompi, aggregateSignature, aggregatePubkey, network } = params;
  if (require('./kv_tutorial').kvIsTutorial()) return require('./kv_tutorial').kvTutorialTx(); // KV_TUTORIAL_GUARD

  try {
    // 1. Fetch UTXOs for the FROST address
    const apiBase = network === 'mainnet' ? 'https://api.kaspa.org' : (network === 'testnet-10' ? 'https://api-tn10.kaspa.org' : 'https://api-tn.kaspa.org');
    const utxoResp = await fetch(apiBase + '/addresses/' + senderAddress + '/utxos');
    if (!utxoResp.ok) return { success: false, error: 'Failed to fetch FROST UTXOs' };
    const utxos = await utxoResp.json();
    
    if (!utxos || utxos.length === 0) {
      return { success: false, error: 'No UTXOs in FROST address' };
    }

    // 2. Select UTXOs to cover amount + fee
    const FEE = 10000n; // 0.0001 KAS
    const needed = amountSompi + FEE;
    let total = 0n;
    const selectedUtxos: any[] = [];
    for (const u of utxos) {
      selectedUtxos.push(u);
      total += BigInt(u.utxoEntry.amount);
      if (total >= needed) break;
    }
    if (total < needed) return { success: false, error: 'Insufficient FROST balance' };

    // 3. Build outputs
    const outputs: any[] = [];
    if (params.recipients && params.recipients.length > 0) {
      // Multi-output (simple collateral return)
      for (const r of params.recipients) {
        outputs.push({
          amount: r.amount.toString(),
          scriptPublicKey: { scriptPublicKey: addressToScriptPubKey(r.address), version: 0 },
        });
      }
    } else {
      outputs.push({
        amount: amountSompi.toString(),
        scriptPublicKey: { scriptPublicKey: addressToScriptPubKey(recipientAddress), version: 0 },
      });
    }
    
    // Change output
    const outputTotal = outputs.reduce((s, o) => s + BigInt(o.amount), 0n);
    const change = total - outputTotal - FEE;
    if (change > 0n) {
      outputs.push({
        amount: change.toString(),
        scriptPublicKey: { scriptPublicKey: addressToScriptPubKey(senderAddress), version: 0 },
      });
    }

    // 4. Build inputs with the AGGREGATE signature
    // The aggregate Schnorr sig is valid for ALL inputs from this FROST address
    // because they all share the same scriptPubKey (same aggregate pubkey)
    const SIG_HASH_ALL = 0x01;
    let sigScriptHex = '';
    if (aggregateSignature) {
      const sigBytes = hexToBytes(aggregateSignature);
      const sigWithType = new Uint8Array(sigBytes.length + 1);
      sigWithType.set(sigBytes);
      sigWithType[sigBytes.length] = SIG_HASH_ALL;
      const sigScript = new Uint8Array(1 + sigWithType.length);
      sigScript[0] = sigWithType.length;
      sigScript.set(sigWithType, 1);
      sigScriptHex = bytesToHex(sigScript);
    }

    // BUT: each input needs its OWN sighash signed
    // The aggregate sig was computed for a specific sighash
    // For multiple UTXOs, we need per-input sighashes
    // For simplicity: if there's only 1 UTXO, use the aggregate sig directly
    // For multiple UTXOs: the FROST protocol needs to produce a sig per input
    
    // IMPORTANT: For the initial implementation, we handle single-UTXO FROST addresses
    // Most FROST addresses will have exactly 1 UTXO (the collateral deposit)
    // Multi-UTXO FROST will be handled in a future update
    
    if (false /* multi-UTXO now handled by perInputSigner */) {
      console.warn('[FROST] Multiple UTXOs in FROST address — using first UTXO only');
      // Recalculate with single UTXO
      const singleUtxo = selectedUtxos[0];
      const singleAmount = BigInt(singleUtxo.utxoEntry.amount);
      if (singleAmount < needed) {
        return { success: false, error: 'Single UTXO insufficient. Multi-UTXO FROST not yet supported.' };
      }
      selectedUtxos.length = 1;
      // Recalculate change
      const newChange = singleAmount - outputTotal - FEE;
      if (newChange > 0n) {
        // Update or add change output
        const changeOut = outputs.find(o => o.scriptPublicKey.scriptPublicKey === addressToScriptPubKey(senderAddress));
        if (changeOut) changeOut.amount = newChange.toString();
        else outputs.push({
          amount: newChange.toString(),
          scriptPublicKey: { scriptPublicKey: addressToScriptPubKey(senderAddress), version: 0 },
        });
      }
    }

    // Per-input signing for multi-UTXO FROST
    const subnetId = hexToBytes('0000000000000000000000000000000000000000');
    const frostInputsData = selectedUtxos.map(u => ({ txId: hexToBytes(u.outpoint.transactionId), index: u.outpoint.index, sequence: 0n, sigOpCount: 1, scriptVersion: 0, scriptPubKey: hexToBytes(u.utxoEntry.scriptPublicKey.scriptPublicKey), value: BigInt(u.utxoEntry.amount) }));
    const frostOutputsData = outputs.map(o => ({ value: BigInt(o.amount), scriptVersion: 0, script: hexToBytes(o.scriptPublicKey.scriptPublicKey) }));
    const signedInputs = selectedUtxos.map((u, idx) => {
      let thisSigHex: string;
      if (params.perInputSigner) {
        const sighash = computeSighash(0, frostInputsData, frostOutputsData, idx, subnetId, 0n, 0n, true, new Uint8Array(0));
        thisSigHex = params.perInputSigner(bytesToHex(sighash), idx);
        console.log('[FROST-MultiUTXO] Input', idx, 'sighash:', bytesToHex(sighash).slice(0,20), 'sig:', thisSigHex.slice(0,20));
      } else { thisSigHex = aggregateSignature || ''; }
      const sb = hexToBytes(thisSigHex);
      const swt = new Uint8Array(sb.length + 1); swt.set(sb); swt[sb.length] = 0x01;
      const ss = new Uint8Array(1 + swt.length); ss[0] = swt.length; ss.set(swt, 1);
      return { previousOutpoint: { transactionId: u.outpoint.transactionId, index: u.outpoint.index }, signatureScript: bytesToHex(ss), sequence: '0', sigOpCount: 1 };
    });

    // 5. Submit transaction
    const txBody = {
      transaction: {
        version: 0,
        inputs: signedInputs,
        outputs,
        lockTime: '0',
        subnetworkId: '0000000000000000000000000000000000000000',
        gas: '0',
        payload: '',
      },
    };

    const submitResp = await fetch(apiBase + '/transactions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(txBody),
    });

    if (!submitResp.ok) {
      const errText = await submitResp.text();
      return { success: false, error: 'L1 rejected: ' + errText };
    }

    const result = await submitResp.json();
    { const _kid = result.transactionId || result.txId || ''; try { require('./kv_retire_pledge').kvKnownSendAdd(String(_kid)); } catch {} } // KV_TRIPWIRE
  return { success: true, txId: result.transactionId || result.txId || '' };

  } catch (e) {
    return { success: false, error: e instanceof Error ? e.message : String(e) };
  }
}

// Helper: convert address to scriptPubKey (reuse existing if available)
function addressToScriptPubKey(address: string): string {
  // Kaspa P2PK scriptPubKey: OP_DATA_32 <32-byte-pubkey> OP_CHECKSIG
  // Decode bech32 address to get the pubkey hash
  // The address payload (after prefix:) is the x-only pubkey in bech32
  const parts = address.split(':');
  if (parts.length !== 2) throw new Error('Invalid address format');
  const CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
  const data: number[] = [];
  for (const c of parts[1]) {
    const idx = CHARSET.indexOf(c);
    if (idx === -1) throw new Error('Invalid bech32 char: ' + c);
    data.push(idx);
  }
  // Remove checksum (last 8 chars = 8 * 5 bits)
  const dataWithoutChecksum = data.slice(0, data.length - 8);
  // Version byte
  const version = dataWithoutChecksum[0];
  // Convert 5-bit groups to 8-bit bytes
  const payload5bit = dataWithoutChecksum.slice(1);
  const payload: number[] = [];
  let acc = 0, bits = 0;
  for (const v of payload5bit) {
    acc = (acc << 5) | v;
    bits += 5;
    while (bits >= 8) {
      bits -= 8;
      payload.push((acc >> bits) & 0xff);
    }
  }
  // payload should be 32 bytes (x-only pubkey) or 33 bytes
  const pubkeyHex = payload.map(b => b.toString(16).padStart(2, '0')).join('');
  // P2PK: 20 <32-bytes> ac (OP_DATA_32 <pubkey> OP_CHECKSIG)
  return '20' + pubkeyHex.slice(0, 64) + 'ac';
}
