// stat_records.ts — signed reputation records. Counterparty signature = attestation.
// Deterministic record bytes (both phones derive identically) → only sigs travel, inside existing pastes.
// Hash chain prevents silent omission. Verification is local + one keyless UTXO query.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { sha256 } from '@noble/hashes/sha256';
import { schnorr } from '@noble/curves/secp256k1';
import { poseidon2 } from 'poseidon-lite';

// ---------- Poseidon digest (BN254, circuit-aligned for future halo2-lib sig circuit) ----------
const BN254_P = BigInt('21888242871839275222246405745257275088548364400416034343698204186575808495617');
/** Absorb arbitrary bytes: 31-byte chunks packed as field elements, chained via poseidon2. */
function poseidonBytes(b: Uint8Array): bigint {
  let acc = 0n;
  for (let i = 0; i < b.length; i += 31) {
    let chunk = 0n;
    for (let j = i; j < Math.min(i + 31, b.length); j++) chunk = (chunk << 8n) | BigInt(b[j]);
    acc = poseidon2([acc, chunk % BN254_P]);
  }
  return acc;
}
function fieldToHex32(f: bigint): string { return f.toString(16).padStart(64, '0'); }
/** 32-byte digest for schnorr signing / chain linkage. */
function poseidonDigest(b: Uint8Array): Uint8Array { return unhexStd(fieldToHex32(poseidonBytes(b))); }
function unhexStd(h: string): Uint8Array { const o = new Uint8Array(h.length / 2); for (let i = 0; i < o.length; i++) o[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16); return o; }

// ---------- types ----------
export interface ChainAnchor {                 // filled post-broadcast; NOT in signed bytes
  releaseTxId: string;
  releaseDaaScore: number;
  blockHash: string;
  acceptingBlockHash: string;
  blockTime: number;
  utxoCommitment: string;    // muhash of accepting block's UTXO set state
}

export interface StatRecord {
  v: 1 | 2;                   // 1 = legacy (weaker: cp sig covers core only); 2 = KV_STAT_V2 (also binds escrow/timeout/description)
  agrId: string;
  frostAddr: string;          // escrow address — binds record to this exact agreement
  escrowTxId: string;         // funding/escrow outpoint txid (replay binding)
  escrowDaaScore: number;     // DAA of escrow confirmation (known pre-ceremony → signed)
  myPubkey: string;           // x-only or compressed — normalized before hashing
  cpPubkey: string;
  buyerAmountSompi: string;
  sellerAmountSompi: string;
  network: string;            // 'testnet-10' | 'mainnet'
  agreementType: string;      // 'trade' | 'simple'
  timeoutN: number;
  descriptionHash: string;    // sha256 hex of description (raw stays off the export)
  outcome: 'complete' | 'cancel' | 'deadlock';
  frostCounter: number;       // public; travels in the proposal paste. OUTSIDE signed bytes:
                              // deriveAddress(deriveAggregateKey(pk1, pk2, frostCounter)) must
                              // equal frostAddr, so a forged counter fails derivation on its own.
  anchor: ChainAnchor | null; // set after broadcast via setAnchor()
  ts: number;                 // creation time (informational, not security-relevant)
  prevHash: string;           // hex sha256 of previous record's signedBytes; 64 zeros for genesis
}

export interface ChainedRecord extends StatRecord {
  selfHash: string;           // sha256(signedBytes(record)) hex
  cpSignature: string;        // counterparty schnorr sig over signedBytes, hex — the attestation
  mySignature: string;        // our own sig (what we handed the counterparty), hex
}

const CHAIN_KEY = 'kv_stat_chain_v1';
const GENESIS = '0'.repeat(64);

// ---------- helpers ----------
const xonly = (pk: string) => (pk || '').replace(/^0[23]/, '').toLowerCase();
const hex = (b: Uint8Array) => Array.from(b).map(x => x.toString(16).padStart(2, '0')).join('');
const unhex = (h: string) => { const o = new Uint8Array(h.length / 2); for (let i = 0; i < o.length; i++) o[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16); return o; };

/** Canonical signed bytes — the CORE record both phones derive identically.
 *  prevHash is NOT here: the counterparty cannot know your chain tip. Chain linkage is
 *  structural (selfHash covers core+prevHash; next record commits to selfHash). */
export function signedBytes(r: StatRecord): Uint8Array {
  // KV_STAT_V2: v2 records additionally bind escrowTxId, escrowDaaScore, timeoutN and
  // descriptionHash under the counterparty signature. escrowTxId comes from the shared
  // template's first input (field `t`), timeoutN/description from the shared proposal.
  // escrowDaaScore is NOT available pre-ceremony (templates carry no DAA) and is signed as 0
  // by current callers - it binds nothing until a caller supplies a real, shared value.
  // prevHash stays OUT for the reason above (each party has its own chain tip); it is bound
  // structurally by selfHash + the next record's prevHash. v1 bytes are unchanged so
  // existing stored records keep verifying.
  if (r.v === 2) {
    const s2 = [
      'KVSTAT4', r.agrId, r.frostAddr,
      xonly(r.myPubkey) < xonly(r.cpPubkey) ? xonly(r.myPubkey) : xonly(r.cpPubkey),
      xonly(r.myPubkey) < xonly(r.cpPubkey) ? xonly(r.cpPubkey) : xonly(r.myPubkey),
      r.buyerAmountSompi, r.sellerAmountSompi, r.network, r.agreementType,
      r.outcome,
      String(r.escrowTxId || ''), String(Number(r.escrowDaaScore || 0)), String(Number(r.timeoutN || 0)), String(r.descriptionHash || ''),
    ].join('|');
    return new TextEncoder().encode(s2);
  }
  const s = [
    'KVSTAT3', r.agrId, r.frostAddr,
    xonly(r.myPubkey) < xonly(r.cpPubkey) ? xonly(r.myPubkey) : xonly(r.cpPubkey), // party order canonical:
    xonly(r.myPubkey) < xonly(r.cpPubkey) ? xonly(r.cpPubkey) : xonly(r.myPubkey), // sorted, so both phones hash identically
    r.buyerAmountSompi, r.sellerAmountSompi, r.network, r.agreementType,
    r.outcome,
  ].join('|');
  return new TextEncoder().encode(s);
}

/** selfHash covers core + prevHash → chain continuity is verifiable structurally. */
export function recordHash(r: StatRecord): string {
  return hex(poseidonDigest(new TextEncoder().encode(hex(poseidonDigest(signedBytes(r))) + '|' + r.prevHash)));
}
// NOTE: anchor + ts are intentionally OUTSIDE the signed bytes: release anchor isn't known
// when sigs are exchanged (pre-broadcast), and ts differs per device. Binding comes from
// agrId + frostAddr + escrowTxId, unique per agreement.

export function descHash(description: string): string { return hex(sha256(new TextEncoder().encode(description || ''))); }

/** Sign a record with the wallet key (schnorr over sha256 of signed bytes). */
export function signRecord(r: StatRecord, privKeyHex: string): string {
  return hex(schnorr.sign(poseidonDigest(signedBytes(r)), unhex(privKeyHex)));
}

/** Verify a signature over a record against a pubkey (x-only or compressed). */
export function verifyRecordSig(r: StatRecord, sigHex: string, pubkey: string): boolean {
  try { return schnorr.verify(unhex(sigHex), poseidonDigest(signedBytes(r)), unhex(xonly(pubkey))); }
  catch { return false; }
}

// ---------- chain storage (device-local) ----------
export async function loadChain(): Promise<ChainedRecord[]> {
  try { const j = await AsyncStorage.getItem(CHAIN_KEY); return j ? JSON.parse(j) : []; } catch { return []; }
}

/** Tip hash for building the next record's prevHash. */
export async function chainTip(): Promise<string> {
  const c = await loadChain(); return c.length ? c[c.length - 1].selfHash : GENESIS;
}

/** Build the next record (prevHash auto-filled from tip). Both sides call with mirrored my/cp. */
export async function buildRecord(p: Omit<StatRecord, 'v' | 'prevHash' | 'ts'>): Promise<StatRecord> {
  return { v: 2, ...p, ts: Date.now(), prevHash: await chainTip() }; // KV_STAT_V2: new records are v2
}

/** Append once counterparty sig is in hand and verified. Idempotent per agrId+outcome. */
export async function appendRecord(r: StatRecord, mySigHex: string, cpSigHex: string, myPrivKeyHex?: string): Promise<{ ok: boolean; error?: string }> {
  // KV_TUTORIAL_CHAIN: practice deals (simulated coins) never become reputation
  try { if (require('./kv_tutorial').kvIsTutorial()) { console.log('[StatChain] tutorial deal - not recorded'); return { ok: true }; } } catch {}
  if (!verifyRecordSig(r, cpSigHex, r.cpPubkey)) {
    // KV_STAT_V2: a counterparty on an older build signs v1 bytes. Accept it, but store the
    // record as v1 (legacy / weaker binding) so the bundle verifies honestly as v1.
    const legacy: StatRecord = { ...r, v: 1 };
    if (r.v === 2 && verifyRecordSig(legacy, cpSigHex, r.cpPubkey)) {
      console.log('[StatChain] cp signed legacy v1 bytes - storing record as v1 (weaker binding)');
      r = legacy;
      // KV_STAT_V1_RESIGN: mySignature was made over v2 bytes; it would not verify against the
      // stored v1 record. Re-sign the v1 bytes when we have the key, else drop the stale sig.
      if (mySigHex) {
        try { mySigHex = myPrivKeyHex ? signRecord(legacy, myPrivKeyHex) : ''; }
        catch { mySigHex = ''; }
      }
    } else {
      return { ok: false, error: 'cp signature invalid' };
    }
  }
  const chain = await loadChain();
  if (chain.some(c => c.agrId === r.agrId && c.outcome === r.outcome)) return { ok: true }; // already recorded
  const tip = chain.length ? chain[chain.length - 1].selfHash : GENESIS;
  if (r.prevHash !== tip) return { ok: false, error: 'prevHash != chain tip (rebuild record)' };
  const rec: ChainedRecord = { ...r, selfHash: recordHash(r), cpSignature: cpSigHex, mySignature: mySigHex };
  chain.push(rec);
  await AsyncStorage.setItem(CHAIN_KEY, JSON.stringify(chain));
  console.log('[StatChain] appended', r.agrId.slice(0, 12), r.outcome, 'len:', chain.length);
  return { ok: true };
}

/** Attach chain anchor after broadcast (outside signed bytes, so safe to patch in). */
export async function setAnchor(agrId: string, anchor: ChainAnchor): Promise<void> {
  const chain = await loadChain();
  const i = chain.findIndex(c => c.agrId === agrId);
  if (i >= 0) { chain[i].anchor = anchor; await AsyncStorage.setItem(CHAIN_KEY, JSON.stringify(chain)); }
}

/** Fetch full anchor for a release tx: DAA, block hashes, time, and accepting block's muhash. */
export async function fetchAnchor(releaseTxId: string, network: string): Promise<ChainAnchor | null> {
  const base = network === 'mainnet' ? 'https://api.kaspa.org' : 'https://api-tn10.kaspa.org';
  try {
    const tx = await (await fetch(base + '/transactions/' + releaseTxId + '?resolve_previous_outpoints=no')).json();
    const acceptingHash = tx.accepting_block_hash || '';
    let utxoCommitment = '';
    let daaFromHeader = 0;
    if (acceptingHash) {
      try {
        const blk = await (await fetch(base + '/blocks/' + acceptingHash + '?includeTransactions=false')).json();
        utxoCommitment = blk?.header?.utxoCommitment || '';
        daaFromHeader = Number(blk?.header?.daaScore || 0);
      } catch {}
    }
    return {
      releaseTxId,
      releaseDaaScore: daaFromHeader || Number(tx.block_daa_score || 0), // header daaScore is authoritative; blue_score is NOT daa
      blockHash: Array.isArray(tx.block_hash) ? (tx.block_hash[0] || '') : (tx.block_hash || ''),
      acceptingBlockHash: acceptingHash,
      blockTime: Number(tx.block_time || 0),
      utxoCommitment,
    };
  } catch (e) { console.warn('[StatChain] fetchAnchor failed:', e); return null; }
}

// ---------- bundle export / verify ----------
export async function exportBundle(): Promise<string> {
  const chain = await loadChain();
  // KV_MET: only when the owner switched "Show my in-person meetings" on - otherwise they stay private
  let met: any[] | undefined;
  try { const M = require('./kv_met'); if (await M.kvMetShareOn()) met = (await M.kvMetList()).map((r: any) => ({ offer: r.offer, reply: r.reply })); } catch {}
  return JSON.stringify({ kind: 'KVSTAT-BUNDLE', v: 1, records: chain, ...(met && met.length ? { met } : {}) });
}

/** Full local verification of someone else's bundle: sigs, chain continuity, per-record binding.
 *  ownerPubkey = the identity whose reputation is claimed (their myPubkey in every record). */
export function verifyBundle(bundleJson: string, ownerPubkey: string): {
  ok: boolean; total: number; complete: number; deadlocks: number; errors: string[]; legacy?: number;
} {
  const errors: string[] = [];
  let records: ChainedRecord[] = [];
  try { const b = JSON.parse(bundleJson); records = b.records || []; if (b.kind !== 'KVSTAT-BUNDLE') errors.push('not a stat bundle'); }
  catch { return { ok: false, total: 0, complete: 0, deadlocks: 0, errors: ['unparseable'] }; }
  let prev = GENESIS; let complete = 0; let deadlocks = 0; let legacy = 0;
  const _seenAgr = new Set<string>(); const _seenEscrow = new Set<string>(); // AUDIT pass 3
  for (let i = 0; i < records.length; i++) {
    const r = records[i];
    // One genuine record re-chained N times must not count N times, and nobody can sign their own deal.
    if (_seenAgr.has(String(r.agrId))) errors.push('#' + i + ' duplicate agreement ' + String(r.agrId).slice(0, 16));
    _seenAgr.add(String(r.agrId));
    if (r.escrowTxId && _seenEscrow.has(String(r.escrowTxId))) errors.push('#' + i + ' duplicate escrow tx');
    if (r.escrowTxId) _seenEscrow.add(String(r.escrowTxId));
    if (xonly(r.cpPubkey) === xonly(r.myPubkey)) errors.push('#' + i + ' self-attested (counterparty is the owner)');
    if (xonly(r.myPubkey) !== xonly(ownerPubkey)) errors.push('#' + i + ' not owned by claimed identity');
    if (r.v !== 2) legacy++; // KV_STAT_V2: v1 = legacy, cp sig does not cover escrow/timeout/description
    if (r.prevHash !== prev) errors.push('#' + i + ' chain break (gap or reorder)');
    if (recordHash(r) !== r.selfHash) errors.push('#' + i + ' selfHash mismatch');
    if (!verifyRecordSig(r, r.cpSignature, r.cpPubkey)) errors.push('#' + i + ' cp signature invalid');
    prev = r.selfHash;
    if (r.outcome === 'complete') complete++;
    if (r.outcome === 'deadlock') deadlocks++;
  }
  return { ok: errors.length === 0, total: records.length, complete, deadlocks, errors, legacy };
}
// Residual risks by design: tail-truncation (owner can drop newest records — mitigate later
// with a signed count anchor or pledge-payload commitment) and record-count claims require
// the pledge UTXO liveness check (done by caller via keyless REST, never pruned).


/**
 * Backfill anchors for records that have none (typically the seller leg, which never
 * broadcasts the release). For each unanchored record, fetch the FROST address history
 * and find the transaction that spends OUT of escrow.
 *
 * Kill txs spend the escrow UTXO back INTO frostAddr, so they are filtered out by
 * requiring at least one output paying somewhere other than frostAddr. Refund txs are
 * NOT yet distinguished from release txs here — outcome derivation is a separate step.
 *
 * Bounded: at most maxRecords addresses per run. Safe to call on every app open.
 */
export async function backfillAnchors(maxRecords: number = 20): Promise<number> {
  const chain = await loadChain();
  const pending = chain.filter(c => c.frostAddr && (!c.anchor || !c.anchor.releaseTxId)).slice(0, maxRecords);
  if (!pending.length) return 0;

  let stamped = 0;
  for (const rec of pending) {
    try {
      const net = rec.network === 'mainnet' ? 'mainnet' : require('./kv_net').KV_NET;
      const base = net === 'mainnet' ? 'https://api.kaspa.org' : 'https://api-tn10.kaspa.org';
      const url = base + '/addresses/' + rec.frostAddr + '/full-transactions?limit=50&resolve_previous_outpoints=light';
      const txs = await (await fetch(url)).json();
      if (!Array.isArray(txs)) continue;

      const spends = txs.filter((t: any) =>
        Array.isArray(t.inputs) &&
        t.inputs.some((i: any) => i && i.previous_outpoint_address === rec.frostAddr) &&
        Array.isArray(t.outputs) &&
        t.outputs.some((o: any) => o && o.script_public_key_address && o.script_public_key_address !== rec.frostAddr)
      );
      if (!spends.length) continue;

      spends.sort((a: any, b: any) => Number(b.block_time || 0) - Number(a.block_time || 0));
      const txId = spends[0].transaction_id || spends[0].transactionId || '';
      if (!txId) continue;

      const fetched = await fetchAnchor(txId, net);
      await setAnchor(rec.agrId, fetched || {
        releaseTxId: txId, releaseDaaScore: 0, blockHash: '',
        acceptingBlockHash: '', blockTime: 0, utxoCommitment: '',
      });
      stamped++;
      console.log('[StatSig] anchor backfilled:', rec.agrId, txId.slice(0, 16));
    } catch (e) {
      console.warn('[StatSig] backfill failed for', rec.agrId, e);
    }
  }
  if (stamped) console.log('[StatSig] backfill stamped', stamped, 'of', pending.length, 'unanchored');
  return stamped;
}
