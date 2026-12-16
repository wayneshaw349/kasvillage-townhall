// kv_trust_weight.ts - KV_TRUST_WEIGHT: make fake trust expensive.
// 1) Variety: repeat deals with the SAME person count less each time (1, 1/2, 1/4, ...).
// 2) Stake: tiny deals count little - a deal counts fully only from 1 KAS up.
// Bad outcomes (unresolved) always count in full: you cannot wash away a bad deal.
export const KV_FULL_STAKE_KAS = 1;

export type KvDeal = { cp: string; kas: number; ok: boolean; t?: number };

export function kvDealWeight(kas: number): number {
  const k = Math.max(0, Number(kas) || 0);
  return Math.min(1, k / KV_FULL_STAKE_KAS);
}

export function kvEffectiveDeals(deals: KvDeal[]): { effSuccesses: number; badDeals: number; people: number; deals: number } {
  const seen: Record<string, number> = {};
  let eff = 0, bad = 0;
  const sorted = [...deals].sort((a, b) => (a.t || 0) - (b.t || 0));
  for (const d of sorted) {
    const key = String(d.cp || '?');
    const n = seen[key] || 0; seen[key] = n + 1;
    if (!d.ok) { bad += 1; continue; }
    eff += Math.pow(0.5, n) * kvDealWeight(d.kas);
  }
  return { effSuccesses: Math.round(eff * 100) / 100, badDeals: bad, people: Object.keys(seen).length, deals: deals.length };
}

/** Plain line for cards: "Based on 10 deals with 3 different people". */
export function kvTrustBasis(deals: number, people: number): string {
  if (!deals) return 'No deals yet';
  return 'Based on ' + deals + ' deal' + (deals === 1 ? '' : 's') + ' with ' + people + ' different ' + (people === 1 ? 'person' : 'people');
}
