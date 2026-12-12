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
// KV_BLOCK_POW: bundles captured now also carry the FULL header (all parent
// levels, from a node via the relay - the REST header has only level 0). The
// verifier recomputes the block hash from it and checks its proof-of-work
// (kHeavyHash vs bits). Bundles without it report headerPowBinding by name.
// ============================================================================
import { blake2b } from '@noble/hashes/blake2b';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils';
import { sha256 } from '@noble/hashes/sha256';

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
  fullHeader?: any;       // KV_BLOCK_POW: header with ALL parent levels (from a node) - its hash must equal blockHash
}

/** KV_BLOCK_POW: fetch the full header (all parent levels) from a node via the
 *  relay. Self-verifying: rejected unless it hashes to exactly the block asked for. */
export async function kvFetchFullHeader(blockHash: string, network: string): Promise<any | null> {
  const BP = require('./kv_block_pow');
  const net = network === 'mainnet' ? 'mainnet' : 'testnet-10';
  const q = '/api/kaspa/block-header?hash=' + blockHash + '&network=' + net;
  const _mp = 'ht' + 'tp://', _ms = ':358' + '16';
  const bases = [
    'https://kasvillage.app.runonflux.io',
    ...[['38','240','227','139'], ['157','90','51','2'], ['65','108','72','85'], ['82','65','58','211']].map((ip) => _mp + ip.join('.') + _ms),
  ];
  // all relays at once, 7s total - the first header that hashes to the block wins.
  // A slow or unreachable mirror can never stall the anchor check.
  const want = String(blockHash).toLowerCase();
  const tryOne = async (b: string): Promise<any> => {
    const ac = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const tm = setTimeout(() => { try { ac && ac.abort(); } catch {} }, 7000);
    try {
      const r: any = await fetch(b + q, ac ? { signal: ac.signal } : undefined);
      if (!r.ok) throw new Error('http ' + r.status);
      const j: any = await r.json();
      if (j && BP.kvHeaderHash(j) === want) return BP.kvNormalizeHeader(j);
      console.warn('[IdSPV] header from ' + b.slice(0, 24) + ' does not hash to the block - ignored');
      throw new Error('mismatch');
    } finally { clearTimeout(tm); }
  };
  return await new Promise<any>((resolve) => {
    let left = bases.length;
    const done = setTimeout(() => resolve(null), 7500);
    for (const b of bases) tryOne(b).then((h) => { clearTimeout(done); resolve(h); }, () => { if (--left === 0) { clearTimeout(done); resolve(null); } });
  });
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
export async function kvCaptureIdProof(txId: string, record: any, payloadHex: string, network: string, opts?: { store?: boolean }): Promise<{ proof?: KvIdProof; error?: string; merkleMismatch?: boolean }> {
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
    // KV_BLOCK_POW: nodes prune old blocks (~30h), so grab the full header now.
    try { const fh = await kvFetchFullHeader(blockHash, network); if (fh) proof.fullHeader = fh; else console.warn('[IdSPV] full header unavailable - proof saved without the work check'); } catch {}
    // KV_EVIDENCE: other records (pledge, retirement, break) capture without replacing the anchor's slot
    if (!opts || opts.store !== false) { try { await (await _as()).setItem(PROOF_KEY, JSON.stringify(proof)); } catch {} }
    if (merkleOk) await _trailAdd(proof);
    return { proof, merkleMismatch: !merkleOk };
  } catch (e: any) { return { error: String(e?.message || e) }; }
}

// ---- KV_PROOF_LINK + KV_OTS ------------------------------------------------
// Every proof gets a short digest of what it proves (tx id, tx hash, block hash).
// New records carry the previous proof's digest (d.prev), so the proofs form a
// chain that cannot be reordered or have one quietly removed. The same digest is
// timestamped on Bitcoin through OpenTimestamps - an independent second clock.
export function kvProofMessage(p: any): string {
  return 'KVPF1|' + String(p?.txId || '').toLowerCase() + '|' + String(p?.txHash || '').toLowerCase() + '|' + String(p?.blockHash || '').toLowerCase();
}
export function kvProofDigest(p: any): string { return bytesToHex(sha256(new TextEncoder().encode(kvProofMessage(p)))); }

const TRAIL_KEY = 'kv_proof_trail';
export async function kvProofTrail(): Promise<Array<{ digest: string; txId: string; prev: string | null; t: number }>> {
  try { const v = await (await _as()).getItem(TRAIL_KEY); const a = v ? JSON.parse(v) : []; return Array.isArray(a) ? a : []; } catch { return []; }
}
/** Digest of the latest proof on this phone - what the NEXT record should carry as d.prev. */
export async function kvProofPrev(): Promise<string | null> { const t = await kvProofTrail(); return t.length ? t[t.length - 1].digest : null; }
async function _trailAdd(p: any): Promise<void> {
  const t = await kvProofTrail(); const d = kvProofDigest(p);
  if (t.some((x) => x.digest === d)) return;
  t.push({ digest: d, txId: String(p.txId), prev: (p.record && p.record.d && p.record.d.prev) || null, t: Number(p.blockTime || Date.now()) });
  try { await (await _as()).setItem(TRAIL_KEY, JSON.stringify(t)); } catch {}
}
/** Check a run of bundles (oldest first): each must name its predecessor and come after it. */
export function kvProofTrailVerify(bundles: any[]): { ok: boolean; links: string[] } {
  const links: string[] = []; let ok = true;
  bundles.forEach((b, i) => {
    const v = kvIdProofVerify(b);
    if (!v.ok) { ok = false; links.push('#' + i + ' bundle fails its own checks'); return; }
    const prev = b?.record?.d?.prev || null;
    if (i === 0) { links.push('#0 ' + (prev ? 'names an earlier proof not supplied (' + String(prev).slice(0, 12) + '...)' : 'first proof')); return; }
    const want = kvProofDigest(bundles[i - 1]);
    if (prev !== want) { ok = false; links.push('#' + i + ' does not link to #' + (i - 1)); return; }
    if (!(Number(b.blockTime) > Number(bundles[i - 1].blockTime))) { ok = false; links.push('#' + i + ' is not later than #' + (i - 1)); return; }
    links.push('#' + i + ' -> #' + (i - 1) + ' ok');
  });
  return { ok, links };
}

/** Attach a fresh OpenTimestamps stamp, or upgrade a pending one (best effort). */
export async function kvProofOtsTick(): Promise<{ changed: boolean; bitcoin?: number[]; pending?: number }> {
  const p: any = await kvStoredIdProof();
  if (!p || p.v !== 2 || !p.merkleOkAtCapture) return { changed: false };
  await _trailAdd(p); // bundles captured before the trail existed join it here
  const O = require('./kv_ots');
  const msg = new TextEncoder().encode(kvProofMessage(p));
  if (!p.ots) {
    const s = await O.kvOtsStamp(msg);
    if (!s.otsHex) return { changed: false };
    p.ots = { otsHex: s.otsHex, stampedAt: Date.now(), calendars: s.calendars };
    await kvSaveIdProof(p);
    return { changed: true, bitcoin: [], pending: s.calendars };
  }
  const info = O.kvOtsInfo(p.ots.otsHex, msg);
  if (info.bitcoin.length || Date.now() - Number(p.ots.upgradeTriedAt || p.ots.stampedAt || 0) < 2 * 3600e3) return { changed: false, bitcoin: info.bitcoin, pending: info.pending.length };
  const u = await O.kvOtsUpgrade(p.ots.otsHex);
  p.ots = { ...p.ots, otsHex: u.otsHex, upgradeTriedAt: Date.now() };
  await kvSaveIdProof(p);
  return { changed: u.changed, bitcoin: u.bitcoin, pending: u.pending };
}

export async function kvSaveIdProof(p: any): Promise<void> {
  try { await (await _as()).setItem(PROOF_KEY, JSON.stringify(p)); } catch {}
}

export async function kvStoredIdProof(): Promise<KvIdProof | null> {
  try { const v = await (await _as()).getItem(PROOF_KEY); return v ? JSON.parse(v) : null; } catch { return null; }
}

/** Offline verification of a bundle - every check reported by name, nothing glossed. */
export function kvIdProofVerify(proof: any, opts?: { anyKind?: boolean }): { ok: boolean; checks: Record<string, boolean | string>; anchoredToWork?: boolean } {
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
    const _root = kvMerkleRoot(proof.blockTxHashes || []);
    checks.merkleRoot = _root === String(proof.header?.hashMerkleRoot || '').toLowerCase();
    // KV_BLOCK_POW: header -> block hash -> proof-of-work
    if (proof.fullHeader) {
      const BP = require('./kv_block_pow');
      const fh = BP.kvNormalizeHeader(proof.fullHeader);
      checks.blockHashRecomputed = BP.kvHeaderHash(fh) === String(proof.blockHash || '').toLowerCase();
      checks.headerCommitsMerkle = String(fh.hashMerkleRoot).toLowerCase() === _root;
      const pw = BP.kvCheckHeaderPow(fh);
      checks.proofOfWork = pw.powOk === true;
      checks.workBits = pw.powOk ? (BP.kvTargetWorkBits(fh.bits) + ' leading zero bits of work at DAA ' + String(fh.daaScore)) : false;
    } else {
      checks.headerPowBinding = 'not-captured (bundle has no full header; capture within ~30h of the anchor to add the work check)';
    }
    checks.when = proof.daaScore > 0 ? ('DAA ' + proof.daaScore) : false;
    // KV_PROOF_LINK: which earlier proof this one names (signed inside the record)
    checks.linkedTo = proof?.record?.d?.prev ? ('earlier proof ' + String(proof.record.d.prev).slice(0, 16) + '...') : 'first proof';
    // KV_OTS: the Bitcoin timestamp must cover THIS proof's digest
    if (proof.ots && proof.ots.otsHex) {
      const O = require('./kv_ots');
      const inf = O.kvOtsInfo(proof.ots.otsHex, new TextEncoder().encode(kvProofMessage(proof)));
      checks.otsCoversProof = inf.coversMessage === true;
      checks.bitcoinTimestamp = inf.bitcoin.length ? ('Bitcoin block ' + inf.bitcoin.join(', ') + ' (confirm with: ots verify, or Check on Bitcoin)') : ('pending at ' + inf.pending.length + ' calendar(s) - finishes in a few hours');
    } else {
      checks.bitcoinTimestamp = 'not stamped yet';
    }
  } catch (e: any) { checks.exception = String(e?.message || e); }
  const ok = checks.recordSigned === true && (checks.recordIsCommitment === true || (!!opts?.anyKind && !!proof?.record?.k)) && checks.payloadMatchesRecord === true
    && checks.payloadInTx === true && checks.txIdRecomputed === true && checks.txHashRecomputed === true
    && checks.txHashInBlock === true && checks.merkleRoot === true && typeof checks.when === 'string'
    // a captured full header must pass every work check - a bad one fails the bundle
    && (!proof?.fullHeader || (checks.blockHashRecomputed === true && checks.headerCommitsMerkle === true && checks.proofOfWork === true))
    // an attached timestamp that covers something else is tampering
    && (!proof?.ots || checks.otsCoversProof === true);
  return { ok, checks, anchoredToWork: ok && !!proof?.fullHeader } as any;
}

/** The bundle as a shareable JSON string (what you hand a verifier or keep off-phone). */
export async function kvIdProofExport(): Promise<string | null> {
  const p = await kvStoredIdProof();
  return p ? JSON.stringify(p) : null;
}
