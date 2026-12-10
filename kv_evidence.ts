// kv_evidence.ts - KV_EVIDENCE: the phone keeps everything needed to rebuild
// and verify each identity record after Kaspa prunes it.
//
// For every record that matters as evidence (pledge, retirement, its hash-only
// companion, the migration hand-over, a break notice, the quantum-key
// declaration) the phone stores:
//   - the signed record itself;
//   - its inclusion proof (the full tx, the block's tx hashes -> merkle root,
//     the block header, and - when a relay has it - the full header for the
//     proof-of-work check);
//   - an OpenTimestamps stamp of the proof's digest, upgraded to a Bitcoin
//     block after a few hours.
// Export gives one JSON file anyone can check without KasVillage's servers:
// signatures, tx id, merkle root, block hash / work, and the Bitcoin date.
// Nothing here moves money.

const K_EVIDENCE = 'kv_evidence_v1';
export type KvEvidenceKind = 'pledge' | 'retire' | 'retirepq' | 'migrate' | 'break' | 'wots-declare';
export interface KvEvidenceItem {
  kind: KvEvidenceKind; txId: string; record: any; payloadHex: string; addedAt: number;
  proof?: any; lastTry?: number; lastError?: string;
}

function _as(): any { return require('@react-native-async-storage/async-storage').default; }
async function _load(): Promise<KvEvidenceItem[]> {
  try { const v = await _as().getItem(K_EVIDENCE); const a = v ? JSON.parse(v) : []; return Array.isArray(a) ? a : []; } catch { return []; }
}
async function _save(a: KvEvidenceItem[]): Promise<void> { try { await _as().setItem(K_EVIDENCE, JSON.stringify(a)); } catch {} }

/** Remember a published record. Proof capture happens on the next tick. */
export async function kvEvidenceAdd(kind: KvEvidenceKind, txId: string, record: any, payloadHex: string): Promise<void> {
  if (!/^[0-9a-f]{64}$/i.test(String(txId)) || !record) return;
  const a = await _load();
  if (a.some((x) => x.txId === String(txId).toLowerCase())) return;
  a.push({ kind, txId: String(txId).toLowerCase(), record, payloadHex: String(payloadHex || ''), addedAt: Date.now() });
  await _save(a);
}
export async function kvEvidenceList(): Promise<KvEvidenceItem[]> { return _load(); }

/** Capture missing proofs, stamp them, upgrade stamps. Best effort; safe to call often. */
export async function kvEvidenceTick(network: string): Promise<{ captured: number; stamped: number; upgraded: number; pending: number }> {
  const SPV = require('./kv_id_spv');
  const O = require('./kv_ots');
  const a = await _load();
  let captured = 0, stamped = 0, upgraded = 0, pending = 0, dirty = false;
  for (const it of a) {
    try {
      if (!it.proof) {
        if (it.lastTry && Date.now() - it.lastTry < 20_000) { pending++; continue; } // let the tx reach a block
        it.lastTry = Date.now(); dirty = true;
        const c = await SPV.kvCaptureIdProof(it.txId, it.record, it.payloadHex, network, { store: false });
        if (c.proof && c.proof.merkleOkAtCapture) {
          it.proof = c.proof; delete it.lastError; captured++;
          try { const fh = await SPV.kvFetchFullHeader(c.proof.blockHash, network); if (fh) it.proof.fullHeader = fh; } catch {}
        } else { it.lastError = c.error || (c.merkleMismatch ? 'merkle mismatch - will retry' : 'not captured'); pending++; continue; }
      }
      const msg = new TextEncoder().encode(SPV.kvProofMessage(it.proof));
      if (!it.proof.ots) {
        const s = await O.kvOtsStamp(msg);
        if (s.otsHex) { it.proof.ots = { otsHex: s.otsHex, stampedAt: Date.now(), calendars: s.calendars }; stamped++; dirty = true; }
        continue;
      }
      const info = O.kvOtsInfo(it.proof.ots.otsHex, msg);
      if (info.bitcoin.length) continue;
      if (Date.now() - Number(it.proof.ots.upgradeTriedAt || it.proof.ots.stampedAt || 0) < 2 * 3600e3) continue;
      const u = await O.kvOtsUpgrade(it.proof.ots.otsHex);
      it.proof.ots = { ...it.proof.ots, otsHex: u.otsHex, upgradeTriedAt: Date.now() }; dirty = true;
      if (u.bitcoin.length) upgraded++;
    } catch (e: any) { it.lastError = String(e?.message || e); dirty = true; }
  }
  if (dirty) await _save(a);
  return { captured, stamped, upgraded, pending };
}

/** Per-item verdict, using the same verifier as the anchor proof. */
export function kvEvidenceVerify(it: KvEvidenceItem): { ok: boolean; bitcoin: string; work: string; checks: Record<string, boolean | string> } {
  if (!it.proof) return { ok: false, bitcoin: 'no proof yet', work: '', checks: { proof: 'not captured yet' + (it.lastError ? ' (' + it.lastError + ')' : '') } };
  const v = require('./kv_id_spv').kvIdProofVerify(it.proof, { anyKind: true });
  return { ok: v.ok, bitcoin: String(v.checks.bitcoinTimestamp || ''), work: v.checks.proofOfWork === true ? String(v.checks.workBits) : String(v.checks.headerPowBinding || ''), checks: v.checks };
}

/** One file for outside verification. */
export async function kvEvidenceExport(): Promise<string> {
  const a = await _load();
  let anchor: any = null; try { anchor = await require('./kv_id_spv').kvStoredIdProof(); } catch {}
  return JSON.stringify({
    kind: 'KV_EVIDENCE1', network: require('./kv_net').KV_NET, exportedAt: new Date().toISOString(),
    howToVerify: [
      '1. Each record is signed: check the BIP-340 signature over the record body with its "o" key (or run the KasVillage verifier).',
      '2. proof.tx rebuilds the transaction: its id must equal txId, its payload must equal payloadHex.',
      '3. The tx hash plus proof.blockTxHashes must rebuild header.hashMerkleRoot.',
      '4. proof.fullHeader (when present) must hash to blockHash and meet its own difficulty (kHeavyHash).',
      '5. proof.ots is an OpenTimestamps file over sha256("KVPF1|txId|txHash|blockHash") - check it with `ots verify` against Bitcoin.',
    ],
    anchor,
    records: a.map((x) => ({ kind: x.kind, txId: x.txId, record: x.record, proof: x.proof || null })),
  });
}
