// ============================================================================
// KV_ID_SPV — the identity commitment must outlive pruning.
//
// Kaspa prunes ordinary history after ~30 hours, so "earliest commitment wins"
// cannot lean on every node remembering the record. This captures, while the
// tx is still fresh, a self-contained existence bundle; verification forever,
// offline, with plain hashes.
//
// v2 (Dec 8 2026 - fixes the field bug Wayne's first live anchor caught):
// a block header's hashMerkleRoot commits to transaction HASHES, not IDs.
//   tx hash = FULL encoding (signature scripts + sig-op counts + mass commit)
//   tx id   = the same encoding with sig scripts emptied, sig-ops and mass
//             skipped (rusty-kaspa consensus/core/src/hashing/tx.rs)
// The v1 bundle hashed the IDs - mathematically correct tree, wrong leaves,
// and the on-device recompute flagged it loudly on the FIRST live capture
// exactly as designed. v2:
//   leaves   = each block tx's hash (from the node, order as given; if the
//              REST DB fallback scrambled the order, small blocks are
//              re-ordered by search until the root matches - the ROOT is the
//              proof, the stored order is just its witness)
//   binding  = OUR tx's id AND hash are recomputed LOCALLY from the raw tx
//              fields stored in the bundle (serializer ported from rusty-kaspa
//              and pinned by the consensus merkle_root_test vector in
//              _test_id_spv) - no node assertion stands between the record
//              and the merkle root
// Honest seam, unchanged: recomputing the BLOCK HASH from the header (PoW
// binding) is not implemented; the verifier reports that check by name.
// ============================================================================
import { blake2b } from '@noble/hashes/blake2b';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils';

const BRANCH_KEY = new TextEncoder().encode('MerkleBranchHash');
const TXHASH_KEY = new TextEncoder().encode('TransactionHash');
const ZERO32 = new Uint8Array(32);
const PROOF_KEY = 'kv_id_commit_proof';

/** Kaspa merkle root over 32-byte leaves (hex). Mirrors rusty-kaspa crypto/merkle. */
export function kvMerkleRoot(leavesHex: string[]): string {
  if (!leavesHex.length) return bytesToHex(ZERO32);
  let level = leavesHex.map((h) => hexToBytes(h));
  while (level.length > 1) {
    const next: Uint8Array[] = [];
    for (let i = 0; i < level.length; i += 2) {
      const right = i + 1 < level.length ? level[i + 1] : ZERO32;
      const buf = new Uint8Array(64); buf.set(level[i], 0); buf.set(right, 32);
      next.push(blake2b(buf, { dkLen: 32, key: BRANCH_KEY } as any));
    }
    level = next;
  }
  return bytesToHex(level[0]);
}

// ---------------------------------------------------------------------------
// v0 transaction serialization (rusty-kaspa consensus/core/src/hashing/tx.rs)
// ---------------------------------------------------------------------------
const _u16 = (n: number) => { const b = new Uint8Array(2); new DataView(b.buffer).setUint16(0, n, true); return b; };
const _u32 = (n: number) => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, n, true); return b; };
const _u64 = (n: bigint) => { const b = new Uint8Array(8); new DataView(b.buffer).setBigUint64(0, n, true); return b; };
const _vb = (x: Uint8Array) => { const o = new Uint8Array(8 + x.length); o.set(_u64(BigInt(x.length)), 0); o.set(x, 8); return o; };
const _cat = (parts: Uint8Array[]) => { let L = 0; for (const p of parts) L += p.length; const o = new Uint8Array(L); let at = 0; for (const p of parts) { o.set(p, at); at += p.length; } return o; };

export interface KvFullTx {
  version: number;                      // our payload txs are always v0
  inputs: { prevTxId: string; prevIndex: number; sequence: string | number; sigScriptHex: string; sigOpCount: number }[];
  outputs: { amount: string; scriptVersion: number; scriptHex: string }[];
  lockTime: string | number;
  subnetworkId: string;                 // 40-hex
  gas: string | number;
  payloadHex: string;
  mass: string | number;                // storage-mass commitment (written only when > 0 for v0)
}

/** The transaction HASH - the merkle leaf. FULL encoding: sig scripts, sig-op counts, mass. */
export function kvTxFullHash(tx: KvFullTx): string {
  if (Number(tx.version) !== 0) throw new Error('kvTxFullHash: only v0 supported');
  const parts: Uint8Array[] = [_u16(0), _u64(BigInt(tx.inputs.length))];
  for (const i of tx.inputs) {
    parts.push(hexToBytes(i.prevTxId));
    parts.push(_u32(i.prevIndex));
    parts.push(_vb(i.sigScriptHex ? hexToBytes(i.sigScriptHex) : new Uint8Array(0)));
    parts.push(new Uint8Array([Number(i.sigOpCount || 0) & 0xff]));   // v0 expects the sig-op-count field
    parts.push(_u64(BigInt(i.sequence)));
  }
  parts.push(_u64(BigInt(tx.outputs.length)));
  for (const o of tx.outputs) {
    parts.push(_u64(BigInt(o.amount)));
    parts.push(_u16(Number(o.scriptVersion || 0)));
    parts.push(_vb(hexToBytes(o.scriptHex)));
  }
  parts.push(_u64(BigInt(tx.lockTime)));
  parts.push(hexToBytes(tx.subnetworkId));
  parts.push(_u64(BigInt(tx.gas)));
  parts.push(_vb(tx.payloadHex ? hexToBytes(tx.payloadHex) : new Uint8Array(0)));
  const mass = BigInt(tx.mass || 0);
  if (mass > 0n) parts.push(_u64(mass));                              // v0: mass only when > 0
  return bytesToHex(blake2b(_cat(parts), { dkLen: 32, key: TXHASH_KEY } as any));
}

/** The transaction ID from the same fields (sig scripts emptied, sig-ops + mass skipped). */
export function kvTxIdOf(tx: KvFullTx): string {
  const { computeTxId } = require('./kaspa_rest_tx');
  return computeTxId({
    version: Number(tx.version),
    inputs: tx.inputs.map((i) => ({ prevTxId: i.prevTxId, prevIndex: i.prevIndex, sequence: BigInt(i.sequence) })),
    outputs: tx.outputs.map((o) => ({ amount: BigInt(o.amount), scriptVersion: Number(o.scriptVersion || 0), scriptHex: o.scriptHex })),
    lockTime: BigInt(tx.lockTime), subnetworkId: tx.subnetworkId, gas: BigInt(tx.gas), payloadHex: tx.payloadHex || '',
  });
}

export interface KvIdProof {
  v: 2;
  record: any;            // the signed commitment record (k:'identity', d.idnext)
  payloadHex: string;
  txId: string;
  txHash: string;         // OUR tx's full hash = our merkle leaf
  tx: KvFullTx;           // raw fields - lets any verifier recompute id AND hash
  blockHash: string;
  header: any;            // that block's header, verbatim from the node
  blockTxHashes: string[];// the LEAVES (tx hashes, in the order that proved the root)
  daaScore: number;
  blockTime: number;
  capturedAt: number;
  merkleOkAtCapture: boolean;
}

async function _as(): Promise<any> { return require('@react-native-async-storage/async-storage').default; }

/** Root match with order salvage: the REST DB fallback can return a block's txs
 *  unordered; for small blocks search the orders until one proves the root. */
export function kvMerkleMatch(leaves: string[], wantRoot: string): { ok: boolean; ordered: string[] } {
  const want = String(wantRoot || '').toLowerCase();
  if (kvMerkleRoot(leaves) === want) return { ok: true, ordered: leaves };
  if (leaves.length >= 2 && leaves.length <= 7) {
    const perm = (arr: string[], pre: string[]): string[] | null => {
      if (!arr.length) return kvMerkleRoot(pre) === want ? pre : null;
      for (let i = 0; i < arr.length; i++) {
        const r = perm(arr.slice(0, i).concat(arr.slice(i + 1)), pre.concat([arr[i]]));
        if (r) return r;
      }
      return null;
    };
    const found = perm(leaves, []);
    if (found) { console.log('[IdSPV] block txs arrived unordered - order recovered by search'); return { ok: true, ordered: found }; }
  }
  return { ok: false, ordered: leaves };
}

/** Capture the bundle for a commitment tx (call while the tx is fresh). */
export async function kvCaptureIdProof(txId: string, record: any, payloadHex: string, network: string): Promise<{ proof?: KvIdProof; error?: string; merkleMismatch?: boolean }> {
  const base = network === 'mainnet' ? 'https://api.kaspa.org' : 'https://api-tn10.kaspa.org';
  try {
    // light resolution: we need the INPUT VALUES to compute the storage-mass commitment
    // (the REST 'mass' column holds the COMPUTE mass - Wayne's first anchor proved the
    // committed mass is the KIP-9 storage mass, 50720 vs 2577 on the real block).
    const tr = await fetch(base + '/transactions/' + txId + '?resolve_previous_outpoints=light');
    if (!tr.ok) return { error: 'tx not indexed yet (' + tr.status + ')' };
    const txr: any = await tr.json();
    const blockHash = Array.isArray(txr.block_hash) ? (txr.block_hash[0] || '') : (txr.block_hash || '');
    if (!blockHash) return { error: 'tx not in a block yet' };
    const br = await fetch(base + '/blocks/' + blockHash + '?includeTransactions=true');
    if (!br.ok) return { error: 'block fetch failed (' + br.status + ')' };
    const blk: any = await br.json();
    const header = blk?.header || {};
    const btxs: any[] = Array.isArray(blk?.transactions) ? blk.transactions : [];
    if (!btxs.length || !header.hashMerkleRoot) return { error: 'block data incomplete' };
    const vd = (t: any) => t?.verboseData || t?.verbose_data || {};
    const leaves = btxs.map((t) => String(vd(t).hash || '').toLowerCase());
    if (leaves.some((h) => !/^[0-9a-f]{64}$/.test(h))) return { error: 'block tx hashes unavailable from this API' };
    const mine = btxs.find((t) => String(vd(t).transactionId || '').toLowerCase() === txId.toLowerCase());
    if (!mine) return { error: 'tx not listed in its own block - try again' };
    // Rebuild OUR tx from raw fields; version/lockTime/gas/sequence are the sender's
    // constants (v0 / 0 / 0 / 0) and the payload is the record we are proving.
    const tx: KvFullTx = {
      version: 0,
      inputs: (mine.inputs || []).map((i: any) => ({
        prevTxId: String(i?.previousOutpoint?.transactionId || i?.previous_outpoint_hash || '').toLowerCase(),
        prevIndex: Number(i?.previousOutpoint?.index ?? i?.previous_outpoint_index ?? 0),
        sequence: '0',
        sigScriptHex: String(i?.signatureScript || i?.signature_script || '').toLowerCase(),
        sigOpCount: Number(i?.sigOpCount ?? i?.sig_op_count ?? 1),
      })),
      outputs: (mine.outputs || []).map((o: any) => ({
        amount: String(o?.amount ?? 0),
        scriptVersion: 0,
        scriptHex: String(o?.scriptPublicKey?.scriptPublicKey || o?.script_public_key || '').toLowerCase(),
      })),
      lockTime: '0', subnetworkId: '0000000000000000000000000000000000000000', gas: '0',
      payloadHex: String(payloadHex || '').toLowerCase(),
      mass: '0',
    };
    // The committed mass (inside the hash when > 0) is the KIP-9 STORAGE mass. Compute it
    // from the real input/output values; also try the node-reported masses and 0, and keep
    // whichever candidate actually lands among the block's leaves. The winner is stored in
    // the bundle, so offline verification stays a pure recompute.
    const candidates: string[] = [];
    try {
      const inVals: bigint[] = (txr.inputs || []).map((i: any) => BigInt(i?.previous_outpoint_amount ?? i?.previous_outpoint_resolved?.amount ?? 0));
      const outVals: bigint[] = tx.outputs.map((o) => BigInt(o.amount));
      if (inVals.length && !inVals.some((v: bigint) => v <= 0n)) candidates.push(String(require('./kaspa_rest_tx').storageMass(inVals, outVals)));
    } catch {}
    for (const m of [vd(mine).mass, txr.mass, 0]) { const s = String(m ?? 0); if (/^\d+$/.test(s) && !candidates.includes(s)) candidates.push(s); }
    let ourHash = '';
    for (const m of candidates) {
      const h = kvTxFullHash({ ...tx, mass: m });
      if (leaves.includes(h)) { tx.mass = m; ourHash = h; break; }
    }
    if (!ourHash) { tx.mass = candidates[0] || '0'; ourHash = kvTxFullHash(tx); }
    const idOk = kvTxIdOf(tx) === txId.toLowerCase();
    const inBlock = leaves.includes(ourHash);
    const mm = kvMerkleMatch(leaves, String(header.hashMerkleRoot));
    const merkleOk = mm.ok && inBlock && idOk;
    if (!idOk) console.warn('[IdSPV] local txid recompute differs - raw fields incomplete?');
    if (!inBlock) console.warn('[IdSPV] our recomputed tx hash is not among the block leaves (tried masses: ' + candidates.join(',') + ')');
    const proof: KvIdProof = {
      v: 2, record, payloadHex, txId: txId.toLowerCase(), txHash: ourHash, tx,
      blockHash, header, blockTxHashes: mm.ordered,
      daaScore: Number(header.daaScore || txr.block_daa_score || 0), blockTime: Number(txr.block_time || header.timestamp || 0),
      capturedAt: Date.now(), merkleOkAtCapture: merkleOk,
    };
    try { await (await _as()).setItem(PROOF_KEY, JSON.stringify(proof)); } catch {}
    return { proof, merkleMismatch: !merkleOk };
  } catch (e: any) { return { error: String(e?.message || e) }; }
}

export async function kvStoredIdProof(): Promise<KvIdProof | null> {
  try { const v = await (await _as()).getItem(PROOF_KEY); return v ? JSON.parse(v) : null; } catch { return null; }
}

/** Offline verification of a bundle - every check reported by name, nothing glossed. */
export function kvIdProofVerify(proof: any): { ok: boolean; checks: Record<string, boolean | string> } {
  const P = require('./kaspa_payload');
  const checks: Record<string, boolean | string> = {};
  try {
    if (!proof || proof.v !== 2) {
      checks.bundleVersion = 'v1 bundle (pre-fix leaves) - tap Check on the Receive screen to re-capture while the tx is fresh';
      return { ok: false, checks };
    }
    checks.recordSigned = !!proof?.record && P.verifyRecord(proof.record) === true;
    checks.recordIsCommitment = !!proof?.record?.d?.idnext && proof.record.k === 'identity';
    const dec = P.decodePayloadHex(proof.payloadHex);
    checks.payloadMatchesRecord = !!dec && JSON.stringify(dec) === JSON.stringify(proof.record);
    checks.payloadInTx = String(proof.tx?.payloadHex || '').toLowerCase() === String(proof.payloadHex || '').toLowerCase();
    checks.txIdRecomputed = (() => { try { return kvTxIdOf(proof.tx) === String(proof.txId).toLowerCase(); } catch { return false; } })();
    const h = (() => { try { return kvTxFullHash(proof.tx); } catch { return ''; } })();
    checks.txHashRecomputed = !!h && h === String(proof.txHash || '').toLowerCase();
    checks.txHashInBlock = !!h && Array.isArray(proof.blockTxHashes) && proof.blockTxHashes.includes(h);
    checks.merkleRoot = kvMerkleRoot(proof.blockTxHashes || []) === String(proof.header?.hashMerkleRoot || '').toLowerCase();
    checks.headerPowBinding = 'not-checked (header stored verbatim; block hash recompute not implemented)';
    checks.when = proof.daaScore > 0 ? ('DAA ' + proof.daaScore) : false;
  } catch (e: any) { checks.exception = String(e?.message || e); }
  const ok = checks.recordSigned === true && checks.recordIsCommitment === true && checks.payloadMatchesRecord === true
    && checks.payloadInTx === true && checks.txIdRecomputed === true && checks.txHashRecomputed === true
    && checks.txHashInBlock === true && checks.merkleRoot === true && typeof checks.when === 'string';
  return { ok, checks };
}

/** The bundle as a shareable JSON string (what you hand a verifier or keep off-phone). */
export async function kvIdProofExport(): Promise<string | null> {
  const p = await kvStoredIdProof();
  return p ? JSON.stringify(p) : null;
}
