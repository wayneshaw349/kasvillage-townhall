// ============================================================================
// KV_ID_CHAIN — one-time hash links prove the SEED on every signed record.
//
// Why: a future quantum crack of the public identity key forges signatures,
// but it cannot reverse a hash. So each record carries, inside its signed
// bytes, the next link of an S/KEY-style chain derived from the money seed:
//   l0 = sha256(seed + 'KV-ID-CHAIN-V1')        (never revealed)
//   li = sha256(l(i-1))  for i = 1..N            (N = 1000)
//   top = lN                                     (published in the anchor)
// Records reveal links DOWNWARD (l999, l998, ...); a verifier hashes the
// revealed link (N - i) times and compares with the top. Identity becomes
// signature + seed possession: an attacker needs the key AND the seed.
//
// Honest limits, stated plainly:
// - A revealed link is public. Within Kaspa's ~1s window a front-runner could
//   copy it - but the link sits INSIDE the signed bytes, so reusing it on
//   different content needs the cracked key too, and readers alarm on any
//   index reused with different content. Same front-run-only tier as money.
// - Readers pin a publisher's chain top on FIRST VERIFIED CONTACT (TOFU, like
//   the foreign-commitment alarm). Records seen before any pin pass as today.
// - Restore on a new phone cannot know how many links were used (Kaspa prunes
//   history), so an import burns a safety margin of 128 links. 1000 links at
//   a few records a week is years; re-anchoring a fresh chain is the refill.
// ============================================================================
import * as SecureStore from 'expo-secure-store';
import { sha256 } from '@noble/hashes/sha256';
import { bytesToHex, hexToBytes, utf8ToBytes } from '@noble/hashes/utils';

export const KV_CHAIN_N = 1000;        // links per chain
export const KV_CHAIN_MAX_N = 4096;    // verifier cap (a huge cn must never DoS readers)
const RESTORE_SKIP = 128;              // links burned on a seed import (used-count unknowable)
const K_USED = 'kv_idchain_used';      // links revealed so far (persisted BEFORE reveal returns)
const AS_PINS = 'kv_idchain_pins';     // reader-side pins: xonly -> { top, n, firstT, links }

function _h(b: Uint8Array): Uint8Array { return sha256(b); }

/** li for the ACTIVE seed, or null. i=0 is the secret base; i=N is the top. */
async function _link(i: number): Promise<string | null> {
  const seed = await require('./kv_home_lane').kvSeedHexIfActive();
  if (!seed) return null;
  let v = sha256(utf8ToBytes(seed + 'KV-ID-CHAIN-V1'));
  for (let k = 0; k < i; k++) v = _h(v);
  return bytesToHex(v);
}

/** The chain top (lN) for the anchor record. Null until the seed card is verified. */
export async function kvChainTop(): Promise<{ top: string; n: number } | null> {
  const t = await _link(KV_CHAIN_N);
  return t ? { top: t, n: KV_CHAIN_N } : null;
}

async function _int(key: string, dflt: number): Promise<number> {
  try { const v = await SecureStore.getItemAsync(key); const n = parseInt(String(v), 10); return Number.isFinite(n) && n >= 0 ? n : dflt; } catch { return dflt; }
}

/** How many links remain (display / low-warning). Null when no active seed. */
export async function kvChainStatus(): Promise<{ used: number; left: number } | null> {
  if (!(await require('./kv_home_lane').kvSeedHexIfActive())) return null;
  const used = await _int(K_USED, 0);
  return { used, left: Math.max(0, KV_CHAIN_N - used) };
}

/** Seed import on a (possibly) different phone: the used-count is unknowable, so
 *  skip a margin once. Reusing an index with new content would read as forgery. */
export async function kvChainRestoreSkip(): Promise<void> {
  try {
    const cur = await SecureStore.getItemAsync(K_USED);
    if (cur === null || cur === undefined) await SecureStore.setItemAsync(K_USED, String(RESTORE_SKIP));
  } catch {}
}

/** Reveal the next link: counter persists BEFORE the link leaves this function,
 *  so a crash can waste a link but never reuse one (one-key-per-life rule). */
export async function kvChainReveal(): Promise<{ ci: number; cl: string; cn: number } | null> {
  const used = await _int(K_USED, 0);
  if (used >= KV_CHAIN_N) throw new Error('identity chain exhausted (' + KV_CHAIN_N + ' links used) - publish a fresh anchor to start a new chain');
  await SecureStore.setItemAsync(K_USED, String(used + 1));
  const ci = KV_CHAIN_N - 1 - used;
  const cl = await _link(ci);
  if (!cl) return null;
  return { ci, cl, cn: KV_CHAIN_N };
}

/** Stamp MY OWN record (rec.o must be my key) before signing. No seed = unchanged. */
export async function kvChainStamp<T extends { o: string }>(rec: T, myPubkey?: string): Promise<T> {
  try {
    if (myPubkey && String(rec.o).toLowerCase() !== String(myPubkey).toLowerCase()) return rec; // mod/cold-key records are not mine to stamp
    if (!(await require('./kv_home_lane').kvSeedHexIfActive())) return rec;
    const r = await kvChainReveal();
    if (!r) return rec;
    return { ...rec, ci: r.ci, cl: r.cl, cn: r.cn };
  } catch (e) { console.warn('[IdChain] stamp skipped:', e); return rec; }
}

/** Pure math: does the link belong to this chain? (<= KV_CHAIN_MAX_N hashes) */
export function kvChainVerifyLink(top: string, n: number, ci: number, cl: string): boolean {
  if (!Number.isInteger(ci) || !Number.isInteger(n) || ci < 0 || n <= 0 || ci >= n || n > KV_CHAIN_MAX_N) return false;
  if (!/^[0-9a-f]{64}$/i.test(String(cl)) || !/^[0-9a-f]{64}$/i.test(String(top))) return false;
  let v = hexToBytes(String(cl).toLowerCase());
  for (let k = ci; k < n; k++) v = _h(v);
  return bytesToHex(v) === String(top).toLowerCase();
}

// ---------------------------------------------------------------------------
// READER SIDE - TOFU pins. verifyRecord() is synchronous and called everywhere,
// so pins live in memory and load once per session (kvChainWarm at every fetch
// entry); persistence back to AsyncStorage is best-effort fire-and-forget.
// Fail-open before warm-up: a record checked before pins load passes exactly
// as it does today - warm-up runs before any network records arrive.
// ---------------------------------------------------------------------------
type Pin = { top: string; n: number; firstT: number; links: Record<string, string>; legacy?: string[] };
// KV_BACKDATE_FIX: when a record landed on chain (block time, ms), keyed by its
// signature. Filled by fetchRecords; the minimum wins, so a keeper's later
// replay of an old record still counts from the ORIGINAL landing.
const _bt = new Map<string, number>();
/** fetchRecords calls this for every record it hands out. */
export function kvChainNoteBlockTime(r: any, blockTime: number): void {
  try {
    const sig = String(r && r.sig || ''); const bt = Number(blockTime || 0);
    if (!/^[0-9a-f]{128}$/i.test(sig) || !(bt > 0)) return;
    const cur = _bt.get(sig);
    if (cur === undefined || bt < cur) _bt.set(sig, bt);
    if (_bt.size > 5000) { const k = _bt.keys().next().value; if (k !== undefined) _bt.delete(k); }
  } catch {}
}
const _sig16 = (r: any) => String(r && r.sig || '').slice(0, 16);
let _pins: Map<string, Pin> | null = null;
let _alarm: { o: string; ci: number } | null = null;

async function _AS(): Promise<any> { return require('@react-native-async-storage/async-storage').default; }

export async function kvChainWarm(): Promise<void> {
  if (_pins) return;
  const m = new Map<string, Pin>();
  try {
    const raw = JSON.parse((await (await _AS()).getItem(AS_PINS)) || '{}');
    for (const k of Object.keys(raw)) { const p = raw[k]; if (p && p.top && p.n) m.set(k, { top: String(p.top), n: Number(p.n), firstT: Number(p.firstT || 0), links: p.links || {}, legacy: Array.isArray(p.legacy) ? p.legacy.slice(-200) : [] }); }
  } catch {}
  _pins = m;
}
function _persist(): void {
  const m = _pins; if (!m) return;
  (async () => { try { const o: any = {}; for (const [k, p] of m) o[k] = p; await (await _AS()).setItem(AS_PINS, JSON.stringify(o)); } catch {} })();
}
const _xo = (o: string) => (String(o || '').length === 66 ? String(o).slice(2) : String(o || '')).toLowerCase();
const _sig8 = (r: any) => String(r.sig || '').slice(0, 8);

/** The last forgery alarm (an index reused with different content), for UI. */
export function kvChainAlarm(): { o: string; ci: number } | null { return _alarm; }

/** Synchronous gate used by verifyRecord. ok=false means REJECT the record. */
export function kvChainGateSync(r: any): { ok: boolean; why?: string } {
  try {
    const m = _pins; if (!m) return { ok: true }; // not warmed yet - behave as before
    const xo = _xo(r && r.o); if (!/^[0-9a-f]{64}$/.test(xo)) return { ok: true };
    const stamped = r && Number.isInteger(r.ci) && typeof r.cl === 'string';
    const pin = m.get(xo);
    if (!pin) {
      if (!stamped) return { ok: true };                    // no chain claimed, none pinned - today's behavior
      const n = Number(r.cn || 0); const ci = Number(r.ci);
      if (!(Number.isInteger(ci) && ci >= 0 && n > 0 && n <= KV_CHAIN_MAX_N && ci < n && /^[0-9a-f]{64}$/i.test(String(r.cl)))) return { ok: false, why: 'bad stamp' };
      let v = hexToBytes(String(r.cl).toLowerCase()); for (let k = ci; k < n; k++) v = _h(v);
      const top = bytesToHex(v); // the link DEFINES the top on first contact (TOFU)
      const _l = _bt.get(String(r.sig || ''));
      m.set(xo, { top, n, firstT: Number(_l || r.t || 0), links: { [String(ci)]: _sig8(r) }, legacy: [] });
      _persist();
      return { ok: true };
    }
    if (!stamped) {
      // Legacy records from before this publisher adopted the chain keep working
      // (keepers replay them verbatim); anything newer must carry a link.
      // KV_BACKDATE_FIX: "before" is judged by when the record LANDED ON CHAIN,
      // never by the date written inside it - a cracked key can write any date,
      // but it cannot move a block back in time. Unknown landing time = reject.
      const s16 = _sig16(r);
      if (pin.legacy && pin.legacy.includes(s16)) return { ok: true };
      const landed = _bt.get(String(r.sig || ''));
      if (landed !== undefined && pin.firstT > 0 && landed < pin.firstT) {
        (pin.legacy = pin.legacy || []).push(s16);
        if (pin.legacy.length > 200) pin.legacy = pin.legacy.slice(-200);
        _persist();
        return { ok: true };
      }
      return { ok: false, why: landed === undefined ? 'unstamped record with unknown chain time (identity uses a hash chain)' : 'missing stamp (landed after the chain was adopted)' };
    }
    if (!kvChainVerifyLink(pin.top, pin.n, Number(r.ci), String(r.cl))) return { ok: false, why: 'stamp does not match the pinned chain' };
    const key = String(r.ci); const seen = pin.links[key];
    if (seen && seen !== _sig8(r)) { _alarm = { o: xo, ci: Number(r.ci) }; console.warn('[IdChain] ALARM: link #' + r.ci + ' of ' + xo.slice(0, 12) + ' reused with DIFFERENT content - possible cracked key. Report this.'); return { ok: false, why: 'link reused with different content' }; }
    if (!seen) {
      pin.links[key] = _sig8(r);
      const ks = Object.keys(pin.links); if (ks.length > 96) { ks.sort((a, b) => Number(b) - Number(a)); for (const k of ks.slice(96)) delete pin.links[k]; } // keep the newest (lowest-index) 96
      { const _l = _bt.get(String(r.sig || '')) || Number(r.t || 0); if (_l && _l < pin.firstT) pin.firstT = _l; } // a stamped record needs the seed, so its time is the owner's
      _persist();
    }
    return { ok: true };
  } catch { return { ok: true }; } // the gate must never take the mailbox down
}

/** Pin (or check) a publisher's chain from their ANCHOR record - authoritative source. */
export function kvChainPinFromAnchor(xonly: string, top: string, n: number, t: number): 'pinned' | 'match' | 'CONFLICT' {
  const m = _pins; const xo = _xo(xonly);
  if (!m || !/^[0-9a-f]{64}$/.test(xo) || !/^[0-9a-f]{64}$/i.test(top)) return 'match';
  const pin = m.get(xo);
  if (!pin) { m.set(xo, { top: top.toLowerCase(), n, firstT: Number(t || 0), links: {} }); _persist(); return 'pinned'; }
  return pin.top === top.toLowerCase() ? 'match' : 'CONFLICT';
}

/** Test hook: reset in-memory pins (never used by the app). */
export function _kvChainResetForTest(): void { _pins = null; _alarm = null; _bt.clear(); }
