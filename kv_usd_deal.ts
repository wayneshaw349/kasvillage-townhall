// kv_usd_deal.ts - KV_USD_DEAL: USD-priced ITEM agreements, paid in KAS.
//
// The buyer locks the dollar price in KAS plus a buffer. At release both phones settle at the
// live KAS price: the seller gets exactly the dollar amount's worth (plus their own deposit back),
// the buyer gets the rest back. It is a payment term for a real item - never a price contract:
//   - item agreements only (never collateral / simple agreements / IOUs)
//   - short deadlines (<= 14 days) and a capped buffer (<= 30%), no leverage, no fee taken
//   - if KAS falls further than the buffer, the seller simply receives the whole escrow
// Terms travel inside the agreement description as a plain tag both parties can read:
//   "Vintage coat [USD 100.00 @0.026063 +20%]"   (dollars, KAS/USD rate at creation, buffer %)

export interface UsdTerms { usd: number; rate: number; buf: number; }

export const USD_MAX_TIMEOUT_MIN = 14 * 24 * 60;   // 14 days
export const USD_MAX_BUFFER_PCT = 30;
export const USD_PRICE_TOL = 0.02;                 // the seller accepts a buyer price up to 2% above its own
export const USD_MIN_REFUND_SOMPI = 20_000_000n;   // 0.2 KAS: smaller refunds go to the seller (dust/storage-mass)

const TAG_RE = /\s*\[USD (\d{1,7}\.\d{2}) @(\d+\.\d{1,12}) \+(\d{1,2})%\]\s*$/;

export function formatUsdTag(t: UsdTerms): string {
  return '[USD ' + t.usd.toFixed(2) + ' @' + t.rate.toFixed(8).replace(/0+$/, '').replace(/\.$/, '.0') + ' +' + Math.round(t.buf) + '%]';
}

export function parseUsdTerms(desc: string | null | undefined): UsdTerms | null {
  const m = String(desc || '').match(TAG_RE);
  if (!m) return null;
  const usd = Number(m[1]), rate = Number(m[2]), buf = Number(m[3]);
  if (!(usd > 0) || !(rate > 0) || !(buf >= 0) || buf > USD_MAX_BUFFER_PCT) return null;
  return { usd, rate, buf };
}

export function stripUsdTag(desc: string): string { return String(desc || '').replace(TAG_RE, ''); }

/** Suggested buffer from how long the deal can run. */
export function suggestBufferPct(timeoutMinutes: number): number {
  const d = Number(timeoutMinutes || 0) / 1440;
  if (d <= 1) return 10;
  if (d <= 7) return 20;
  return 25;
}

/** Whole KAS the buyer locks: dollars at today's rate, plus the buffer, rounded UP. */
export function kasToLock(usd: number, rate: number, buf: number): number {
  return Math.ceil((usd / rate) * (1 + buf / 100));
}

/** Sompi worth exactly `usd` at `usdPerKas` (rounded up - the seller is never a sompi short). */
export function usdToSompi(usd: number, usdPerKas: number): bigint {
  const cents = BigInt(Math.round(usd * 100));
  const microRate = BigInt(Math.round(usdPerKas * 1e10));       // USD per KAS, scaled 1e10
  if (microRate <= 0n) throw new Error('bad KAS price');
  // sompi = usd / rate * 1e8 = cents/100 * 1e10/microRate * 1e8
  const num = cents * 10_000_000_000n * 100_000_000n;
  const den = 100n * microRate;
  return (num + den - 1n) / den;
}

/** Fresh KAS price (refreshes once if stale). Throws when none is available - never guesses. */
export async function liveUsdPerKas(): Promise<number> {
  const F = require('./kas_price_feed');
  let p = F.getKasPrice();
  if (!p || p.isStale) { try { await F.refreshPrice(); } catch {} p = F.getKasPrice(); }
  if (!p || p.isStale || !(p.usdPerKas > 0)) throw new Error('No live KAS price right now - connect to the internet and try again.');
  return Number(p.usdPerKas);
}

/** Terms for an agreement: this phone's own saved copy, else from the given description(s). */
export async function loadUsdTerms(agrId: string, ...descs: Array<string | null | undefined>): Promise<UsdTerms | null> {
  const SS = require('expo-secure-store');
  const key = 'kv_usd_terms_' + String(agrId || '').replace(/[^A-Za-z0-9_.-]/g, '');
  try { const s = await SS.getItemAsync(key); if (s) { const t = parseUsdTerms(s); if (t) return t; } } catch {}
  let found: UsdTerms | null = null;
  for (const d of descs) { found = parseUsdTerms(d); if (found) break; }
  if (!found && agrId) {
    try { const la = await (await import('./local_agreements')).getAgreement(agrId); found = parseUsdTerms(la && (la as any).description); } catch {}
  }
  if (found && agrId) { try { await SS.setItemAsync(key, formatUsdTag(found)); } catch {} }
  return found;
}

/** Template marker (transported, not signed): this 2-output template is a USD RELEASE, not a cancel. */
export const USD_TMPL_FLAG = 'ux';
export function kvTmplIsComplete(tmpl: any): boolean {
  const o = (tmpl && tmpl.o) || [];
  return o.length === 1 || (tmpl && tmpl[USD_TMPL_FLAG] === '1');
}
