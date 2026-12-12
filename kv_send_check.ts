// kv_send_check.ts - KV_SEND_CHECK: plain send confirmation + look-alike address warning.
//
// Address poisoning: a thief sends you dust from an address whose first and last
// characters match one you really pay, hoping you copy it from history next time.
// This keeps a list of addresses you have paid (on this phone only) and warns when
// a new recipient matches one of them at the ends but differs in the middle.
// Display only.

const K_PAID = 'kv_paid_addrs_v1';
function _as(): any { return require('@react-native-async-storage/async-storage').default; }

const body = (a: string) => String(a || '').trim().toLowerCase().replace(/^kaspa(test)?:/, '');

export async function kvPaidList(): Promise<string[]> {
  try { return JSON.parse((await _as().getItem(K_PAID)) || '[]'); } catch { return []; }
}

export async function kvPaidAdd(addr: string): Promise<void> {
  try {
    const a = String(addr || '').trim(); if (!a) return;
    const cur = (await kvPaidList()).filter((x) => x !== a);
    cur.push(a);
    await _as().setItem(K_PAID, JSON.stringify(cur.slice(-300)));
  } catch {}
}

/** Pure: a paid address that looks like `to` (same first 4 + last 4) but is NOT `to`. */
export function kvLookAlike(to: string, paid: string[]): string | null {
  const t = body(to); if (t.length < 20) return null;
  for (const p of paid) {
    const b = body(p);
    if (!b || b === t) continue;
    if (b.slice(0, 5) === t.slice(0, 5) && b.slice(-4) === t.slice(-4)) return p;
  }
  return null;
}

export const kvPaidBefore = (to: string, paid: string[]) => paid.some((p) => body(p) === body(to));

/** Split an address into [prefix, start, middle, end] so the start and end can be shown bold. */
export function kvAddrParts(addr: string, n = 6): [string, string, string, string] {
  const a = String(addr || '').trim();
  const m = a.match(/^(kaspa(?:test)?:)?(.*)$/i);
  const pre = (m && m[1]) || ''; const b = (m && m[2]) || a;
  if (b.length <= n * 2) return [pre, b, '', ''];
  return [pre, b.slice(0, n), b.slice(n, -n), b.slice(-n)];
}
