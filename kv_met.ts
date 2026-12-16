// kv_met.ts - KV_MET: optional "met in person" proof between two phones.
// Two quick QR scans, face to face:
//   1. Phone A shows an OFFER: its key + a fresh random code + the time, signed.
//   2. Phone B scans it (must be under 2 minutes old) and shows a REPLY that signs A's fresh code.
//   3. Phone A scans the reply. Both phones now hold signed proof they met.
// Nothing is posted anywhere: the proof lives only on the two phones (privacy by default).
// Sharing it (e.g. in a Phone Proof record) is a separate, opt-in choice.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { schnorr } from '@noble/curves/secp256k1';
import { sha256 } from '@noble/hashes/sha256';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils';

const KEY = 'kv_met_v1';
const SHARE_KEY = 'kv_met_share_v1';
export const KV_MET_FRESH_MS = 120_000;

export type KvMetRecord = { with: string; withAddr?: string; t: number; offer: string; reply: string; role: 'offered' | 'answered' };

const enc = (s: string) => new TextEncoder().encode(s);
const x = (pub: string) => (pub.length === 66 ? pub.slice(2) : pub).toLowerCase();
const dOffer = (pub: string, nonce: string, t: number) => sha256(enc('KV_MET_OFFER|' + x(pub) + '|' + nonce + '|' + t));
const dReply = (pubA: string, nonceA: string, pubB: string, nonceB: string, t: number) => sha256(enc('KV_MET_REPLY|' + x(pubA) + '|' + nonceA + '|' + x(pubB) + '|' + nonceB + '|' + t));
const rnd = () => bytesToHex((require('@noble/curves/secp256k1').secp256k1 as any).utils.randomPrivateKey()).slice(0, 32);

let pending: { nonce: string; t: number; offer: string } | null = null;

async function myKeys(): Promise<{ priv: string; pub: string }> {
  const SS = require('expo-secure-store');
  const priv = (await SS.getItemAsync('kv_private_key')) || '';
  const pub = (await SS.getItemAsync('kv_public_key')) || '';
  if (!/^[0-9a-f]{64}$/i.test(priv) || pub.length < 64) throw new Error('No identity key on this phone.');
  return { priv, pub };
}

function addrOf(pub: string): string {
  try { return require('./wallet_registration_v2').kaspaAddressFromXOnly(hexToBytes(x(pub))); } catch { return ''; }
}

export async function kvMetList(): Promise<KvMetRecord[]> {
  try { return JSON.parse((await AsyncStorage.getItem(KEY)) || '[]'); } catch { return []; }
}
async function save(r: KvMetRecord) {
  const all = await kvMetList();
  if (!all.some((a) => a.offer === r.offer && a.reply === r.reply)) all.unshift(r);
  try { await AsyncStorage.setItem(KEY, JSON.stringify(all.slice(0, 500))); } catch {}
}
export async function kvMetPeople(): Promise<number> {
  const s = new Set((await kvMetList()).map((r) => x(r.with))); return s.size;
}
/** Did I meet the owner of this key (or address) in person? */
export async function kvMetWith(pubOrAddr: string): Promise<KvMetRecord | null> {
  const k = String(pubOrAddr || '').toLowerCase();
  for (const r of await kvMetList()) if (x(r.with) === x(k) || (r.withAddr && r.withAddr.toLowerCase() === k)) return r;
  return null;
}
export async function kvMetShareOn(): Promise<boolean> { try { return (await AsyncStorage.getItem(SHARE_KEY)) === '1'; } catch { return false; } }
export async function kvMetSetShare(on: boolean) { try { await AsyncStorage.setItem(SHARE_KEY, on ? '1' : '0'); } catch {} }

// ---- step 1 (phone A) ----
export async function kvMetOffer(now = Date.now()): Promise<string> {
  const { priv, pub } = await myKeys();
  const nonce = rnd();
  const sig = bytesToHex(schnorr.sign(dOffer(pub, nonce, now), hexToBytes(priv)));
  const offer = ['KVMET1', x(pub), nonce, String(now), sig].join('|');
  pending = { nonce, t: now, offer };
  return offer;
}

export function kvMetCheckOffer(offer: string, now = Date.now()): { ok: true; pub: string; nonce: string; t: number } | { ok: false; why: string } {
  const p = String(offer || '').trim().split('|');
  if (p[0] !== 'KVMET1' || p.length !== 5) return { ok: false, why: 'That is not a "met in person" code.' };
  const [, pub, nonce, ts, sig] = p; const t = Number(ts);
  if (!isFinite(t) || Math.abs(now - t) > KV_MET_FRESH_MS) return { ok: false, why: 'That code is too old. Ask them to show a fresh one - it only works face to face, within 2 minutes.' };
  try { if (!schnorr.verify(hexToBytes(sig), dOffer(pub, nonce, t), hexToBytes(pub))) return { ok: false, why: 'The code\'s signature does not check out.' }; }
  catch { return { ok: false, why: 'The code could not be read.' }; }
  return { ok: true, pub, nonce, t };
}

// ---- step 2 (phone B) ----
export async function kvMetAnswer(offer: string, now = Date.now()): Promise<{ reply: string } | { error: string }> {
  const c = kvMetCheckOffer(offer, now);
  if (!c.ok) return { error: c.why };
  const { priv, pub } = await myKeys();
  if (x(pub) === x(c.pub)) return { error: 'That is your own code.' };
  const nonceB = rnd();
  const sig = bytesToHex(schnorr.sign(dReply(c.pub, c.nonce, pub, nonceB, now), hexToBytes(priv)));
  const reply = ['KVMET2', x(c.pub), c.nonce, x(pub), nonceB, String(now), sig].join('|');
  await save({ with: c.pub, withAddr: addrOf(c.pub), t: now, offer: String(offer).trim(), reply, role: 'answered' });
  return { reply };
}

export function kvMetCheckReply(reply: string): { ok: true; pubA: string; nonceA: string; pubB: string; t: number } | { ok: false; why: string } {
  const p = String(reply || '').trim().split('|');
  if (p[0] !== 'KVMET2' || p.length !== 7) return { ok: false, why: 'That is not a "met in person" reply.' };
  const [, pubA, nonceA, pubB, nonceB, ts, sig] = p; const t = Number(ts);
  try { if (!schnorr.verify(hexToBytes(sig), dReply(pubA, nonceA, pubB, nonceB, t), hexToBytes(pubB))) return { ok: false, why: 'The reply\'s signature does not check out.' }; }
  catch { return { ok: false, why: 'The reply could not be read.' }; }
  return { ok: true, pubA, nonceA, pubB, t };
}

// ---- step 3 (phone A) ----
export async function kvMetFinish(reply: string, now = Date.now()): Promise<{ ok: true; with: string } | { error: string }> {
  const c = kvMetCheckReply(reply);
  if (!c.ok) return { error: c.why };
  if (!pending || c.nonceA !== pending.nonce) return { error: 'That reply is for a different code. Show your code again and let them scan it.' };
  if (Math.abs(now - pending.t) > KV_MET_FRESH_MS) return { error: 'Too slow - the code expired. Start again face to face.' };
  const { pub } = await myKeys();
  if (x(c.pubA) !== x(pub)) return { error: 'That reply was made for someone else.' };
  await save({ with: c.pubB, withAddr: addrOf(c.pubB), t: c.t, offer: pending.offer, reply: String(reply).trim(), role: 'offered' });
  pending = null;
  return { ok: true, with: c.pubB };
}

/** Anyone can re-check a shared record: both signatures, same fresh code, close in time. */
export function kvMetVerifyRecord(r: KvMetRecord): boolean {
  const o = kvMetCheckOffer(r.offer, Number(String(r.offer).split('|')[3]));
  const p = kvMetCheckReply(r.reply);
  if (!o.ok || !p.ok) return false;
  return x(o.pub) === x(p.pubA) && o.nonce === p.nonceA && Math.abs(p.t - o.t) <= KV_MET_FRESH_MS;
}
