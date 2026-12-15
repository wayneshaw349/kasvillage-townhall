// kv_id_proofkit.ts - KV_PROOF_KIT: "prove it's really me", live, without retiring.
//
// Someone doubts an identity. They send a fresh challenge. The owner answers with:
//   - the NEXT unused link of their seed's hash chain (only the seed can make it;
//     hashes stay strong against quantum machines), bound to the challenge by
//     HMAC(link, challenge), and
//   - a signature by the identity key over the whole answer.
// The checker verifies the link hashes up to the chain top declared in the
// owner's ANCHOR on chain, that the link is fresher than any they have seen,
// and that the anchor record really belongs to this identity.
//
// Why not sign with the committed successor key? That would publish the
// successor's public key early, and the successor is kept hashed precisely so
// a quantum machine has nothing to work on until the day it takes over.
//
// A revealed link is one-time: the wallet never reuses it, and readers alarm if
// it shows up again with different content.

import * as SecureStore from 'expo-secure-store';
import { schnorr } from '@noble/curves/secp256k1';
import { sha256 } from '@noble/hashes/sha256';
import { hmac } from '@noble/hashes/hmac';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils';

export const KV_CHALLENGE_PREFIX = 'KVCH1|';
export const KV_ANSWER_PREFIX = 'KVIP1|';
const MAX_AGE_MS = 15 * 60 * 1000;

function _canon(o: any): string { const k = Object.keys(o).sort(); return '{' + k.map((x) => JSON.stringify(x) + ':' + JSON.stringify(o[x])).join(',') + '}'; }
function _b64(s: string): string { return (globalThis as any).btoa(unescape(encodeURIComponent(s))); }
function _unb64(s: string): string { return decodeURIComponent(escape((globalThis as any).atob(s))); }

/** A fresh challenge to send to the person who must prove themselves. */
export function kvProofKitChallenge(): string {
  const r = new Uint8Array(16);
  try { (globalThis as any).crypto.getRandomValues(r); } catch { r.set(require('expo-crypto').getRandomBytes(16)); } // KV_NO_MATH_RANDOM
  return KV_CHALLENGE_PREFIX + bytesToHex(r) + '|' + Date.now();
}

/** Owner side: answer a challenge. Consumes one chain link. */
export async function kvProofKitAnswer(challenge: string): Promise<{ answer: string } | { error: string }> {
  try {
    const c = String(challenge || '').trim();
    if (!c.startsWith(KV_CHALLENGE_PREFIX) || c.length > 120) return { error: 'That is not a KasVillage challenge (it starts with KVCH1|).' };
    const priv = (await SecureStore.getItemAsync('kv_private_key')) || '';
    const pub = (await SecureStore.getItemAsync('kv_public_key')) || '';
    if (!/^[0-9a-f]{64}$/i.test(priv) || pub.length < 66) return { error: 'No identity key on this phone.' };
    const proof = await require('./kv_id_spv').kvStoredIdProof();
    const anchorTx = proof && proof.txId ? String(proof.txId) : '';
    if (!anchorTx) return { error: 'Anchor your identity first (Receive -> Anchor identity) - the proof points at it.' };
    const IC = require('./kv_id_chain');
    const top = await IC.kvChainTop();
    if (!top) return { error: 'Set up the money seed first - the proof uses its hash chain.' };
    const L = await IC.kvChainReveal();
    if (!L) return { error: 'No hash-chain links left - re-anchor to start a new chain.' };
    const mac = bytesToHex(hmac(sha256 as any, hexToBytes(L.cl), new TextEncoder().encode(c)));
    const body: any = { v: 1, o: pub, c, ci: L.ci, cl: L.cl, cn: L.cn, top: top.top, anchorTx, mac };
    const sig = bytesToHex(schnorr.sign(sha256(new TextEncoder().encode(_canon(body))), hexToBytes(priv)));
    return { answer: KV_ANSWER_PREFIX + _b64(JSON.stringify({ ...body, sig })) };
  } catch (e: any) { return { error: String(e?.message || e) }; }
}

export interface ProofKitResult { ok: boolean; checks: Record<string, boolean | string>; who?: string; ci?: number }

/** Checker side, offline part: everything that needs no network. */
export function kvProofKitCheck(answer: string, challenge: string, opts: { now?: number; seenMinCi?: number } = {}): ProofKitResult {
  const checks: Record<string, boolean | string> = {};
  let a: any = null;
  try { const s = String(answer || '').trim(); if (s.startsWith(KV_ANSWER_PREFIX)) a = JSON.parse(_unb64(s.slice(KV_ANSWER_PREFIX.length))); } catch {}
  checks.format = !!a && a.v === 1;
  if (!checks.format) return { ok: false, checks };
  const now = opts.now || Date.now();
  checks.answersMyChallenge = String(a.c) === String(challenge || '').trim();
  const ct = Number(String(a.c).split('|')[2] || 0);
  checks.fresh = ct > 0 && now - ct < MAX_AGE_MS && ct <= now + 60000;
  try {
    const { sig, ...body } = a;
    const xo = String(a.o).length === 66 ? String(a.o).slice(2) : String(a.o);
    checks.identitySignature = schnorr.verify(hexToBytes(String(sig)), sha256(new TextEncoder().encode(_canon(body))), hexToBytes(xo));
  } catch { checks.identitySignature = false; }
  try { checks.seedLink = require('./kv_id_chain').kvChainVerifyLink(String(a.top), Number(a.cn), Number(a.ci), String(a.cl)); } catch { checks.seedLink = false; }
  try { checks.linkBoundToChallenge = bytesToHex(hmac(sha256 as any, hexToBytes(String(a.cl)), new TextEncoder().encode(String(a.c)))) === String(a.mac).toLowerCase(); } catch { checks.linkBoundToChallenge = false; }
  // S/KEY order: every new reveal has a LOWER index - an older (replayed) link fails
  checks.newerThanSeen = opts.seenMinCi === undefined ? 'first proof from this identity on this phone' : Number(a.ci) < opts.seenMinCi;
  const ok = checks.format === true && checks.answersMyChallenge === true && checks.fresh === true && checks.identitySignature === true
    && checks.seedLink === true && checks.linkBoundToChallenge === true && checks.newerThanSeen !== false;
  return { ok, checks, who: String(a.o), ci: Number(a.ci) };
}

/** Checker side, full: offline checks + the anchor on chain must belong to this
 *  identity and declare this chain top. */
export async function kvProofKitVerify(answer: string, challenge: string, network = require('./kv_net').KV_NET): Promise<ProofKitResult> {
  const AS = require('@react-native-async-storage/async-storage').default;
  let seen: Record<string, number> = {};
  try { seen = JSON.parse((await AS.getItem('kv_proofkit_seen')) || '{}'); } catch {}
  let a: any = null;
  try { a = JSON.parse(_unb64(String(answer).trim().slice(KV_ANSWER_PREFIX.length))); } catch {}
  const who = a ? String(a.o).toLowerCase() : '';
  const r = kvProofKitCheck(answer, challenge, { seenMinCi: who && seen[who] !== undefined ? seen[who] : undefined });
  if (!a || !r.checks.format) return r;
  try {
    const base = network === 'mainnet' ? 'https://api.kaspa.org' : 'https://api-tn10.kaspa.org';
    const resp = await fetch(base + '/transactions/' + encodeURIComponent(String(a.anchorTx)) + '?inputs=false&outputs=false');
    if (!resp.ok) { r.checks.anchorOnChain = 'could not reach the chain (' + resp.status + ')'; r.ok = false; return r; }
    const tx: any = await resp.json();
    const P = require('./kaspa_payload');
    const rec: any = P.decodePayloadHex(tx && tx.payload);
    const recOk = !!rec && rec.k === 'identity' && String(rec.o).toLowerCase() === who && P.verifyRecord(rec);
    r.checks.anchorOnChain = recOk;
    r.checks.anchorDeclaresThisChain = !!rec && !!rec.d && !!rec.d.chain && String(rec.d.chain.top).toLowerCase() === String(a.top).toLowerCase();
    r.checks.anchoredAt = tx && tx.block_time ? new Date(Number(tx.block_time)).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : 'unknown';
    r.ok = r.ok && r.checks.anchorOnChain === true && r.checks.anchorDeclaresThisChain === true;
  } catch (e: any) { r.checks.anchorOnChain = 'lookup failed: ' + String(e?.message || e); r.ok = false; }
  if (r.ok && who) { seen[who] = Number(a.ci); try { await AS.setItem('kv_proofkit_seen', JSON.stringify(seen)); } catch {} }
  return r;
}
