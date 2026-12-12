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
type Pin = { top: string; n: number; firstT: number; links: Record<string, string>; legacy?: string[]; idnext?: string; retiredT?: number; to?: string;
  wpk?: string; pqWait?: string; pqOk?: string; pqEarly?: { rs: string; to: string; w: string }; // KV_WOTS
  brokenT?: number; brokenTx?: string }; // KV_BREAK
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
    for (const k of Object.keys(raw)) { const p = raw[k]; if (p && p.top && p.n) m.set(k, { top: String(p.top), n: Number(p.n), firstT: Number(p.firstT || 0), links: p.links || {}, legacy: Array.isArray(p.legacy) ? p.legacy.slice(-200) : [], ...(p.idnext ? { idnext: String(p.idnext) } : {}), ...(p.retiredT ? { retiredT: Number(p.retiredT), to: String(p.to || '') } : {}),
      ...(p.wpk ? { wpk: String(p.wpk) } : {}), ...(p.pqWait ? { pqWait: String(p.pqWait) } : {}), ...(p.pqOk ? { pqOk: String(p.pqOk) } : {}), ...(p.pqEarly ? { pqEarly: p.pqEarly } : {}), ...(p.pl ? { pl: String(p.pl) } : {}), ...(p.brokenT ? { brokenT: Number(p.brokenT), brokenTx: String(p.brokenTx || '') } : {}) } as any); }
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
// ---------------------------------------------------------------------------
// KV_ID_RETIRE (reader side). An identity's ANCHOR commits idnext =
// H('KV-ID-NEXT-V1|' + successorXonly). A 'retire' record - signed by the old
// key, stamped with the seed chain, and co-signed by the successor whose hash
// matches the anchored idnext - retires the old key: every record of the old
// key that LANDS after the retirement is rejected, and the successor inherits
// the same seed chain. A cracked old key alone can do none of this (no seed
// link, no successor key).
// ---------------------------------------------------------------------------
export const KV_RETIRE_TAG = 'KVRT1';
export function kvRetireMsg(oldXonly: string, toXonly: string): Uint8Array {
  return sha256(new TextEncoder().encode(KV_RETIRE_TAG + '|' + String(oldXonly).toLowerCase() + '|' + String(toXonly).toLowerCase()));
}
function _idnextOf(xonly: string): string { return bytesToHex(sha256(new TextEncoder().encode('KV-ID-NEXT-V1|' + String(xonly).toLowerCase()))); }
/** Pure check of a retire record against the old identity's anchored idnext. */
export function kvRetireCheck(r: any, idnext: string): { ok: boolean; why?: string; to?: string } {
  try {
    if (!r || r.k !== 'retire' || !r.d) return { ok: false, why: 'not a retire record' };
    const oldX = _xo(r.o); const toX = _xo(String(r.d.to || ''));
    if (!/^[0-9a-f]{64}$/.test(toX)) return { ok: false, why: 'bad successor key' };
    if (toX === oldX) return { ok: false, why: 'successor equals retired key' };
    if (!idnext || _idnextOf(toX) !== String(idnext).toLowerCase()) return { ok: false, why: 'successor does not match the anchored commitment' };
    const { schnorr } = require('@noble/curves/secp256k1');
    if (!/^[0-9a-f]{128}$/i.test(String(r.d.sig2 || ''))) return { ok: false, why: 'missing successor signature' };
    if (!schnorr.verify(hexToBytes(String(r.d.sig2)), kvRetireMsg(oldX, toX), hexToBytes(toX))) return { ok: false, why: 'successor signature invalid' };
    return { ok: true, to: toX };
  } catch { return { ok: false, why: 'retire check failed' }; }
}
// KV_WOTS: the hash-only signature over the retirement. Its key's hash (wpk)
// was committed in advance; when an identity committed one, its successor is
// accepted only once this verifies (the old key is blocked either way).
export function kvRetirePqMsg(oldXonly: string, toXonly: string, retireSig: string): Uint8Array {
  return new TextEncoder().encode('KVWR1|' + String(oldXonly).toLowerCase() + '|' + String(toXonly).toLowerCase() + '|' + String(retireSig).toLowerCase());
}
function _pqVerify(pin: Pin, oldX: string, to: string, retireSig: string, wB64: string): boolean {
  try {
    const W = require('./kv_wots');
    const sig = W.wotsFromB64(wB64);
    return !!pin.wpk && !!sig && W.wotsVerify(pin.wpk, kvRetirePqMsg(oldX, to, retireSig), sig);
  } catch { return false; }
}
// KV_PQ_MIGRATE: hand the identity to a post-quantum key of ANY scheme, signed
// ONLY by the committed Winternitz key (today's curve key cannot vouch for a
// key type it does not speak). Names the new key by hash (pk may be KBs).
export const KV_PQ_SCHEME_RE = /^[a-z0-9][a-z0-9-]{1,23}$/;
export function kvRetireToPqMsg(oldXonly: string, scheme: string, pkHash: string, pledgeSpk: string = ''): Uint8Array {
  // the pledge destination is inside the hash-only signature: after the hand-over
  // the ONLY legitimate move of the old address's coins is the sweep to it
  return new TextEncoder().encode('KVWR2|' + String(oldXonly).toLowerCase() + '|' + String(scheme).toLowerCase() + '|' + String(pkHash).toLowerCase() + '|' + String(pledgeSpk).toLowerCase());
}
function _pqVerifyRaw(pin: Pin, msg: Uint8Array, wB64: string): boolean {
  try { const W = require('./kv_wots'); const sig = W.wotsFromB64(wB64); return !!pin.wpk && !!sig && W.wotsVerify(pin.wpk, msg, sig); } catch { return false; }
}
function _pqConfirm(m: Map<string, Pin>, pin: Pin, retireSig: string): void {
  pin.pqOk = retireSig; delete pin.pqWait; delete pin.pqEarly;
  const to = String(pin.to || '');
  if (to && !m.has(to)) m.set(to, { top: pin.top, n: pin.n, firstT: Number(pin.retiredT || 0), links: {}, legacy: [] });
  _persist();
}
/** UI: where an identity's quantum-safe retirement stands on this phone. */
export function kvChainRetirePq(o: string): 'not-committed' | 'waiting' | 'confirmed' | 'not-retired' {
  const p = _pins && _pins.get(_xo(o));
  if (!p || !p.wpk) return 'not-committed';
  if (p.pqOk) return 'confirmed';
  return p.retiredT ? 'waiting' : 'not-retired';
}

/** KV_BREAK: has the owner announced this key broken (per this phone's pins)? */
export function kvChainBroken(o: string): { brokenT: number; tx: string } | null {
  const p = _pins && _pins.get(_xo(o)); return p && p.brokenT ? { brokenT: p.brokenT, tx: String(p.brokenTx || '') } : null;
}
/** How many identities this phone knows were announced broken (a systemic signal if many). */
export function kvChainBrokenCount(): number { let n = 0; if (_pins) for (const p of _pins.values()) if (p.brokenT) n++; return n; }

/** Has this identity been retired (per this phone's pins)? */
export function kvChainRetired(o: string): { retiredT: number; to: string; pq: 'not-committed' | 'waiting' | 'confirmed'; pledgeTo: string } | null {
  const p = _pins && _pins.get(_xo(o));
  return p && p.retiredT ? { retiredT: p.retiredT, to: String(p.to || ''), pq: !p.wpk ? 'not-committed' : p.pqOk ? 'confirmed' : 'waiting', pledgeTo: (p as any).pl || '' } : null;
}
// After a stamped record passed its link check: learn the anchor's idnext
// (earliest wins) and register a valid retirement.
function _afterStamped(m: Map<string, Pin>, pin: Pin, xo: string, r: any): { ok: boolean; why?: string } {
  if (r && r.k === 'identity' && r.d && /^[0-9a-f]{64}$/i.test(String(r.d.idnext || '')) && !pin.idnext) { pin.idnext = String(r.d.idnext).toLowerCase(); _persist(); }
  // KV_WOTS: the hash-only retirement key (first stamped declaration wins - a
  // cracked EC key cannot stamp, so it cannot plant or swap this)
  if (r && r.k === 'identity' && r.d && /^[0-9a-f]{64}$/i.test(String(r.d.wpk || '')) && !pin.wpk && !pin.retiredT) { pin.wpk = String(r.d.wpk).toLowerCase(); _persist(); }
  if (r && r.k === 'retire') {
    if (pin.retiredT) return { ok: true }; // already registered (a repost of the same retirement)
    const c = kvRetireCheck(r, pin.idnext || '');
    if (!c.ok) return { ok: false, why: 'retirement rejected: ' + c.why };
    const landed = _bt.get(String(r.sig || '')) || Number(r.t || 0);
    pin.retiredT = landed; pin.to = c.to; // the OLD key is blocked from here on, either way
    if (r.d && /^aa20[0-9a-f]{64}87$/i.test(String(r.d.pl || ''))) (pin as any).pl = String(r.d.pl).toLowerCase();
    const rsig = String(r.sig || '').toLowerCase();
    if (!pin.wpk) {
      if (!m.has(c.to!)) m.set(c.to!, { top: pin.top, n: pin.n, firstT: landed, links: {}, legacy: [] }); // successor inherits the seed chain
    } else if (pin.pqEarly && rsig.startsWith(pin.pqEarly.rs) && pin.pqEarly.to === c.to && _pqVerify(pin, xo, c.to!, rsig, pin.pqEarly.w)) {
      _pqConfirm(m, pin, rsig); // the companion arrived first
      return { ok: true };
    } else { pin.pqWait = rsig; delete pin.pqEarly; } // successor waits for the hash-only signature
    _persist();
  }
  if (r && r.k === 'break' && r.d) {
    // only a seed-linked record reaches here: a thief with the key alone cannot announce or cancel this
    const landed = _bt.get(String(r.sig || '')) || Number(r.t || 0);
    let at = Number(r.d.at || 0);
    if (!(at > 0) || (landed && at > landed + 60_000)) at = landed; // cannot claim a break in the future
    if (!pin.brokenT || at < pin.brokenT) { pin.brokenT = at; pin.brokenTx = /^[0-9a-f]{64}$/i.test(String(r.d.tx || '')) ? String(r.d.tx).toLowerCase() : ''; _persist(); }
    return { ok: true };
  }
  if (r && r.k === 'retirepq' && r.d && r.d.pkh !== undefined) {
    // migration-day path: self-sufficient hand-over to a post-quantum key
    if (!pin.wpk) return { ok: false, why: 'no hash-only key committed for this identity' };
    if (pin.retiredT) return { ok: !!(pin.to && pin.to === 'pq:' + String(r.d.s) + ':' + String(r.d.pkh).toLowerCase()), why: 'already retired' };
    const sch = String(r.d.s || '').toLowerCase(); const pkh = String(r.d.pkh || '').toLowerCase();
    if (!KV_PQ_SCHEME_RE.test(sch) || !/^[0-9a-f]{64}$/.test(pkh)) return { ok: false, why: 'bad post-quantum successor' };
    const pl = String(r.d.pl || '').toLowerCase();
    if (pl && !/^aa20[0-9a-f]{64}87$/.test(pl)) return { ok: false, why: 'pledge destination is not a hidden home' };
    if (!_pqVerifyRaw(pin, kvRetireToPqMsg(xo, sch, pkh, pl), String(r.d.w || ''))) return { ok: false, why: 'hash-only migration signature invalid' };
    const landed = _bt.get(String(r.sig || '')) || Number(r.t || 0);
    pin.retiredT = landed; pin.to = 'pq:' + sch + ':' + pkh; pin.pqOk = 'v2'; delete pin.pqWait; delete pin.pqEarly;
    if (pl) (pin as any).pl = pl;
    _persist();
    return { ok: true };
  }
  if (r && r.k === 'retirepq' && r.d && pin.wpk && !pin.pqOk) {
    const rs = String(r.d.rs || '').toLowerCase(); const to = _xo(String(r.d.to || '')); const w = String(r.d.w || '');
    if (!/^[0-9a-f]{32}$/.test(rs) || !/^[0-9a-f]{64}$/.test(to)) return { ok: false, why: 'bad retirement companion' };
    if (pin.pqWait) {
      if (!pin.pqWait.startsWith(rs) || pin.to !== to) return { ok: false, why: 'companion is for a different retirement' };
      if (!_pqVerify(pin, xo, to, pin.pqWait, w)) return { ok: false, why: 'hash-only retirement signature invalid' };
      _pqConfirm(m, pin, pin.pqWait);
    } else if (!pin.retiredT) {
      if (w.length > 2000) return { ok: false, why: 'companion too large' };
      pin.pqEarly = { rs, to, w }; _persist(); // hold until the retirement itself arrives
    }
  }
  return { ok: true };
}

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
      if (r && r.k === 'retire') return { ok: false, why: 'retirement for an identity this phone has not anchored' };
      const top = bytesToHex(v); // the link DEFINES the top on first contact (TOFU)
      const _l = _bt.get(String(r.sig || ''));
      const _np: Pin = { top, n, firstT: Number(_l || r.t || 0), links: { [String(ci)]: _sig8(r) }, legacy: [] };
      m.set(xo, _np);
      _persist();
      return _afterStamped(m, _np, xo, r);
    }
    if (pin.brokenT && r.k !== 'break' && r.k !== 'retire' && r.k !== 'retirepq') {
      // KV_BREAK: the owner announced (with a seed link) that this key fell at brokenT
      const landedB = _bt.get(String(r.sig || ''));
      if (landedB === undefined || landedB > pin.brokenT) return { ok: false, why: 'key reported broken by its owner' };
    }
    if (pin.retiredT && r.k !== 'retire' && r.k !== 'retirepq' && r.k !== 'break') {
      // KV_ID_RETIRE: the old key means nothing after its retirement LANDED.
      const landed = _bt.get(String(r.sig || ''));
      if (landed === undefined || landed > pin.retiredT) return { ok: false, why: 'key retired (successor ' + String(pin.to || '').slice(0, 12) + '…)' };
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
    return _afterStamped(m, pin, xo, r);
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
