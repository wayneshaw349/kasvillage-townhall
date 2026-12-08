// ============================================================================
// KV_ID_SPV — the identity commitment must outlive pruning.
//
// Kaspa prunes ordinary history after ~30 hours, so "earliest commitment wins"
// cannot lean on every node remembering the record. This captures, while the
// tx is still fresh, a self-contained existence bundle:
//   { signed record, payload, txId, including-block header, that block's txIds }
// Verification forever, offline, with plain hashes:
//   record signature -> the identity key really said it
//   txId in blockTxIds + merkle(blockTxIds) == header.hashMerkleRoot
//   header.daaScore/time -> WHEN (the ordering that "earliest" rests on)
// Merkle algorithm mirrored from rusty-kaspa crypto/merkle (verified against
// source Dec 8 2026): branch = blake2b-256 keyed "MerkleBranchHash" over
// left||right; a missing right sibling pairs with the ZERO hash; one leaf is
// its own root. The capture ALSO recomputes the root on-device immediately -
// if it ever disagrees with the live header, the user is told loudly instead
// of trusting an unproven bundle for years.
// Honest seam: recomputing the BLOCK HASH from the header (PoW binding) is not
// implemented; the bundle stores the header verbatim and the verifier reports
// that check as not-performed. The merkle root + signature are the teeth.
// ============================================================================
import { blake2b } from '@noble/hashes/blake2b';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils';

const BRANCH_KEY = new TextEncoder().encode('MerkleBranchHash');
const ZERO32 = new Uint8Array(32);
const PROOF_KEY = 'kv_id_commit_proof';

/** Kaspa merkle root over tx ids (hex, REST byte order). */
export function kvMerkleRoot(txIdsHex: string[]): string {
  if (!txIdsHex.length) return bytesToHex(ZERO32);
  let level = txIdsHex.map((h) => hexToBytes(h));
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

export interface KvIdProof {
  v: 1;
  record: any;            // the signed commitment record (k:'identity', d.idnext)
  payloadHex: string;
  txId: string;
  blockHash: string;      // including block
  header: any;            // that block's header, verbatim from the node
  blockTxIds: string[];
  daaScore: number;
  blockTime: number;
  capturedAt: number;
  merkleOkAtCapture: boolean; // recomputed against the LIVE header when captured
}

async function _as(): Promise<any> { return require('@react-native-async-storage/async-storage').default; }

/** Capture the bundle for a commitment tx (call while the tx is fresh). */
export async function kvCaptureIdProof(txId: string, record: any, payloadHex: string, network: string): Promise<{ proof?: KvIdProof; error?: string; merkleMismatch?: boolean }> {
  const base = network === 'mainnet' ? 'https://api.kaspa.org' : 'https://api-tn10.kaspa.org';
  try {
    const tr = await fetch(base + '/transactions/' + txId + '?resolve_previous_outpoints=no');
    if (!tr.ok) return { error: 'tx not indexed yet (' + tr.status + ')' };
    const tx: any = await tr.json();
    const blockHash = Array.isArray(tx.block_hash) ? (tx.block_hash[0] || '') : (tx.block_hash || '');
    if (!blockHash) return { error: 'tx not in a block yet' };
    const br = await fetch(base + '/blocks/' + blockHash + '?includeTransactions=true');
    if (!br.ok) return { error: 'block fetch failed (' + br.status + ')' };
    const blk: any = await br.json();
    const ids: string[] = (blk?.verboseData?.transactionIds || []).map((x: string) => String(x).toLowerCase());
    const header = blk?.header || {};
    if (!ids.length || !header.hashMerkleRoot) return { error: 'block data incomplete' };
    if (!ids.includes(txId.toLowerCase())) return { error: 'tx not listed in its own block - try again' };
    const merkleOk = kvMerkleRoot(ids) === String(header.hashMerkleRoot).toLowerCase();
    const proof: KvIdProof = {
      v: 1, record, payloadHex, txId: txId.toLowerCase(), blockHash, header, blockTxIds: ids,
      daaScore: Number(header.daaScore || tx.block_daa_score || 0), blockTime: Number(tx.block_time || header.timestamp || 0),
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
export function kvIdProofVerify(proof: KvIdProof): { ok: boolean; checks: Record<string, boolean | string> } {
  const P = require('./kaspa_payload');
  const checks: Record<string, boolean | string> = {};
  try {
    checks.recordSigned = !!proof?.record && P.verifyRecord(proof.record) === true;
    checks.recordIsCommitment = !!proof?.record?.d?.idnext && proof.record.k === 'identity';
    const dec = P.decodePayloadHex(proof.payloadHex);
    checks.payloadMatchesRecord = !!dec && JSON.stringify(dec) === JSON.stringify(proof.record);
    checks.txInBlock = Array.isArray(proof.blockTxIds) && proof.blockTxIds.includes(String(proof.txId).toLowerCase());
    checks.merkleRoot = kvMerkleRoot(proof.blockTxIds) === String(proof.header?.hashMerkleRoot || '').toLowerCase();
    checks.headerPowBinding = 'not-checked (header stored verbatim; block hash recompute not implemented)';
    checks.when = proof.daaScore > 0 ? ('DAA ' + proof.daaScore) : false;
  } catch (e: any) { checks.exception = String(e?.message || e); }
  const ok = checks.recordSigned === true && checks.recordIsCommitment === true && checks.payloadMatchesRecord === true
    && checks.txInBlock === true && checks.merkleRoot === true && typeof checks.when === 'string';
  return { ok, checks };
}

/** The bundle as a shareable JSON string (what you hand a verifier or keep off-phone). */
export async function kvIdProofExport(): Promise<string | null> {
  const p = await kvStoredIdProof();
  return p ? JSON.stringify(p) : null;
}
