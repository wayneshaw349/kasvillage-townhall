// kv_tx_labels.ts - KV_TX_LABELS: say what each history line WAS.
//
// History knows only that coins moved. This names the move from what the phone
// already keeps - no extra network calls:
//   deals         -> each deal's escrow address and description (local_agreements)
//   savings slips -> each slip's address (Savings QR list)
//   identity      -> the anchor proof and the evidence list (pledge, retirement,
//                    quantum key, break notice, migration)
//   records       -> a KasVillage record carried in the tx itself (payload)
//   hidden coins  -> the wallet's own hidden addresses
// Display only.

export interface KvLabelCtx {
  deals: Map<string, { desc: string; agrId: string }>;
  slips: Map<string, string>;
  byTx: Map<string, string>;
  hidden: Set<string>;
}

const EVIDENCE_LABEL: Record<string, string> = {
  pledge: 'Retirement pledge',
  retire: 'Key retired',
  retirepq: 'Quantum-safe hand-over',
  migrate: 'Identity moved to post-quantum key',
  break: 'Broken-key notice',
  'wots-declare': 'Quantum-safe key committed',
};
const RECORD_LABEL: Record<string, string> = {
  identity: 'Identity record',
  pledge: 'Retirement pledge',
  retire: 'Key retired',
  retirepq: 'Quantum-safe hand-over',
  break: 'Broken-key notice',
  store: 'Store published',
  content: 'Published content',
  listing: 'Listing published',
  delist: 'Listing removed',
  flag: 'Report filed',
  grant: 'Access granted',
  board: 'Board post',
  announce: 'Announcement',
};

const short = (s: string, n = 28) => { const t = String(s || '').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };

export async function kvLabelContext(identityAddr: string, mine: Set<string>): Promise<KvLabelCtx> {
  const ctx: KvLabelCtx = { deals: new Map(), slips: new Map(), byTx: new Map(), hidden: new Set() };
  for (const a of mine) if (a !== identityAddr) ctx.hidden.add(a);
  try {
    const all = await require('./local_agreements').listAgreements();
    for (const a of all || []) {
      if (!a || !a.frostAddress) continue;
      let desc = String(a.description || '');
      try { desc = require('./kv_usd_deal').stripUsdTag(desc); } catch {}
      ctx.deals.set(String(a.frostAddress), { desc: desc || String(a.agrId || '').slice(0, 12), agrId: String(a.agrId || '') });
    }
  } catch {}
  try {
    const rows = await require('./kv_savings_qr').sqList();
    for (const r of rows || []) if (r && r.addr) ctx.slips.set(String(r.addr), String(r.label || ''));
  } catch {}
  try {
    const ev = await require('./kv_evidence').kvEvidenceList();
    for (const e of ev || []) if (e && e.txId && EVIDENCE_LABEL[e.kind]) ctx.byTx.set(String(e.txId).toLowerCase(), EVIDENCE_LABEL[e.kind]);
  } catch {}
  try {
    const p = await require('./kv_id_spv').kvStoredIdProof();
    if (p && p.txId) ctx.byTx.set(String(p.txId).toLowerCase(), 'Identity anchor');
  } catch {}
  try {
    const pg = await require('./kv_retire_pledge').kvPledgeStored();
    if (pg && pg.txId) ctx.byTx.set(String(pg.txId).toLowerCase(), 'Retirement pledge');
  } catch {}
  return ctx;
}

/** A better label for one transaction, or null to keep the plain Sent/Received. */
export function kvLabelTx(tx: any, ctx: KvLabelCtx, baseType: string): { label: string; kind: 'deal' | 'savings' | 'identity' | 'hidden' | 'record' } | null {
  try {
    const id = String(tx.transaction_id || '').toLowerCase();
    const known = ctx.byTx.get(id);
    if (known) return { label: known, kind: 'identity' };
    const ins: string[] = (tx.inputs || []).map((i: any) => String(i.previous_outpoint_address || ''));
    const outs: string[] = (tx.outputs || []).map((o: any) => String(o.script_public_key_address || ''));
    // deals
    for (const a of outs) { const d = ctx.deals.get(a); if (d && !ins.includes(a)) return { label: 'Deal deposit: ' + short(d.desc), kind: 'deal' }; }
    for (const a of ins) { const d = ctx.deals.get(a); if (d) return { label: (baseType === 'receive' ? 'Deal payout: ' : 'Deal released: ') + short(d.desc), kind: 'deal' }; }
    // savings slips
    for (const a of ins) if (ctx.slips.has(a)) return { label: 'Savings slip redeemed', kind: 'savings' };
    for (const a of outs) if (ctx.slips.has(a)) return { label: 'Savings slip printed', kind: 'savings' };
    // a KasVillage record carried in the tx
    const pl = String(tx.payload || '');
    if (pl && pl.length > 8) {
      try {
        const r = require('./kaspa_payload').decodePayloadHex(pl);
        if (r && r.k) return { label: RECORD_LABEL[String(r.k)] || 'KasVillage record', kind: 'record' };
      } catch {}
    }
    // hidden addresses
    if (baseType === 'self' && outs.length && outs.every((a) => ctx.hidden.has(a))) return { label: 'Moved to a hidden address', kind: 'hidden' };
    if (baseType === 'receive' && outs.some((a) => ctx.hidden.has(a)) && !ins.some((a) => ctx.hidden.has(a))) return { label: 'Received (hidden address)', kind: 'hidden' };
    return null;
  } catch { return null; }
}
