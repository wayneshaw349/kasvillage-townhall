// kv_my_relay.ts - KV_MY_RELAY: let a person use their OWN relay instead of the village one.
// One switch for the whole app: requests to the village relay are pointed at yours.
// Safe by design: relays never touch money or keys, signed records are still checked on
// this phone, and if your relay does not answer the app quietly falls back to the village relay.
import AsyncStorage from '@react-native-async-storage/async-storage';

export const KV_VILLAGE_RELAY = 'https://kasvillage.app.runonflux.io';
const KEY = 'kv_my_relay_v1';
export const KV_RELAY_IMAGE = 'wayneshaw349/kasvillage-townhall:v88';

type Setting = { url: string; on: boolean };
let cur: Setting = { url: '', on: false };
let installed = false;

export function kvCleanRelayUrl(raw: string): string {
  let u = String(raw || '').trim().replace(/\/+$/, '');
  if (u && !/^https?:\/\//i.test(u)) u = 'https://' + u;
  return u;
}

/** http:// is only allowed for home / Tailscale addresses; anything public must be https. */
export function kvRelayUrlProblem(u: string): string {
  if (!u) return 'Type your relay address first.';
  let host = '';
  try { host = new URL(u).hostname; } catch { return 'That does not look like a web address.'; }
  if (u.toLowerCase().startsWith('https://')) return '';
  const priv = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|127\.|localhost$)/.test(host) || host.endsWith('.ts.net');
  return priv ? '' : 'Public addresses must start with https:// (http:// is only for your home network or Tailscale).';
}

export async function kvLoadMyRelay(): Promise<Setting> {
  try { const r = await AsyncStorage.getItem(KEY); if (r) cur = { url: '', on: false, ...JSON.parse(r) }; } catch {}
  return cur;
}
export async function kvSaveMyRelay(s: Setting): Promise<void> {
  cur = s; try { await AsyncStorage.setItem(KEY, JSON.stringify(s)); } catch {}
}
export const kvMyRelayNow = () => cur;

/** Ask a relay if it is alive. Returns a short plain-words result. */
export async function kvTestRelay(u: string): Promise<{ ok: boolean; msg: string; ms?: number }> {
  const p = kvRelayUrlProblem(u); if (p) return { ok: false, msg: p };
  const t0 = Date.now();
  try {
    const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), 8000);
    const r = await (origFetch || fetch)(u + '/health', { signal: ctl.signal } as any);
    clearTimeout(tm);
    if (!r.ok) return { ok: false, msg: 'It answered, but with an error (' + r.status + ').' };
    const j: any = await r.json().catch(() => null);
    if (!j || j.status !== 'ok') return { ok: false, msg: 'Something answered, but it is not a KasVillage relay.' };
    return { ok: true, msg: 'Working ✓ answered in ' + (Date.now() - t0) + ' ms', ms: Date.now() - t0 };
  } catch {
    return { ok: false, msg: 'No answer. Check the address, that the relay is running, and that this phone can reach it.' };
  }
}

let origFetch: typeof fetch | null = null;
/** Installed once at app start. Only rewrites requests aimed at the village relay. */
export function kvInstallRelayRewrite(): void {
  if (installed) return; installed = true;
  kvLoadMyRelay();
  origFetch = (globalThis as any).fetch;
  const base = origFetch!;
  (globalThis as any).fetch = async (input: any, init?: any) => {
    const s = cur;
    if (s.on && s.url && typeof input === 'string' && input.startsWith(KV_VILLAGE_RELAY)) {
      const mine = s.url + input.slice(KV_VILLAGE_RELAY.length);
      try { return await base(mine, init); }
      catch { return base(input, init); } // your relay did not answer - use the village relay this time
    }
    return base(input, init);
  };
}
