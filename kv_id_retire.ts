// kv_id_retire.ts - KV_ID_RETIRE: retiring the identity key (writer side).
//
// The retire record is signed by the OLD key, stamped with the seed's hash
// chain, and co-signed by the SUCCESSOR key - the one whose hash the anchor
// committed (d.idnext). Every KasVillage phone that knows the anchor then:
//   - rejects any record of the old key that lands after the retirement, and
//   - accepts the successor under the same seed chain.
// (reader rules: kv_id_chain.ts _afterStamped / kvRetireCheck)
//
// This file builds the record and checks READINESS. The one-tap switch of the
// wallet itself to the successor key is deliberately not here yet: gen-1
// hidden addresses, game pledges, open deals and older stealth receipts are
// derived from the identity key, and a switch before they are moved would
// strand them. kvRetireReadiness lists exactly what still depends on the old key.

import * as SecureStore from 'expo-secure-store';
import { schnorr } from '@noble/curves/secp256k1';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils';

/** Build the signed retire record (does NOT publish). */
export async function kvRetireRecord(): Promise<{ record: any; payloadHex: string; successorXonly: string } | { error: string }> {
  try {
    const priv = (await SecureStore.getItemAsync('kv_private_key')) || '';
    const pub = (await SecureStore.getItemAsync('kv_public_key')) || '';
    if (!/^[0-9a-f]{64}$/i.test(priv) || pub.length < 66) return { error: 'No identity key on this phone.' };
    const ID = require('./kv_id_commit');
    const nk = await ID.kvIdNextKey();
    if (!nk) return { error: 'Set up the money seed first - the successor key derives from it.' };
    const IC = require('./kv_id_chain');
    const oldX = pub.slice(2, 66).toLowerCase();
    const sig2 = bytesToHex(schnorr.sign(IC.kvRetireMsg(oldX, nk.xonlyPubkeyHex), hexToBytes(nk.privateKeyHex)));
    let prev: string | null = null; try { prev = await require('./kv_id_spv').kvProofPrev(); } catch {}
    let pl = ''; try { const pg = await require('./kv_retire_pledge').kvPledgeStored(); if (pg && pg.txId && pg.destSpk) pl = String(pg.destSpk); } catch {}
    const body: any = { k: 'retire', v: 1, o: pub, t: Date.now(), d: { to: nk.xonlyPubkeyHex, sig2, ...(prev ? { prev } : {}), ...(pl ? { pl } : {}) } };
    const P = require('./kaspa_payload');
    const record = P.signRecord(await IC.kvChainStamp(body, pub), priv);
    return { record, payloadHex: P.buildPayloadHex(record), successorXonly: nk.xonlyPubkeyHex };
  } catch (e: any) { return { error: String(e?.message || e) }; }
}

// ---------------------------------------------------------------------------
// KV_WOTS - the quantum-safe half of the retirement.
// The retirement above is fixed once built (stored), because the companion
// signs its exact signature with a ONE-TIME key. Signing a second, different
// retirement would leak that key - so the signed message is persisted BEFORE
// the signature is released and any other message is refused forever.
// ---------------------------------------------------------------------------
const K_RETIRE_FIXED = 'kv_retire_record_v1';
const K_WOTS_USED = 'kv_wots_used_1';

/** The retirement record, built once and then reused verbatim. */
export async function kvRetireRecordFixed(): Promise<{ record: any; payloadHex: string; successorXonly: string } | { error: string }> {
  try {
    const AS = require('@react-native-async-storage/async-storage').default;
    const have = await AS.getItem(K_RETIRE_FIXED);
    if (have) { const j = JSON.parse(have); if (j && j.record && j.payloadHex) return j; }
    const r = await kvRetireRecord();
    if ('error' in r) return r;
    await AS.setItem(K_RETIRE_FIXED, JSON.stringify(r));
    return r;
  } catch (e: any) { return { error: String(e?.message || e) }; }
}

/** The companion record: Winternitz signature over the exact retirement. */
export async function kvRetirePqRecord(retire: any): Promise<{ record: any; payloadHex: string } | { error: string }> {
  try {
    const priv = (await SecureStore.getItemAsync('kv_private_key')) || '';
    const pub = (await SecureStore.getItemAsync('kv_public_key')) || '';
    if (!/^[0-9a-f]{64}$/i.test(priv) || pub.length < 66) return { error: 'No identity key on this phone.' };
    if (!retire || retire.k !== 'retire' || !/^[0-9a-f]{128}$/i.test(String(retire.sig || ''))) return { error: 'Not a retirement record.' };
    const ID = require('./kv_id_commit');
    const wseed = await ID.kvIdWotsSeed();
    if (!wseed) return { error: 'Money seed not active - the hash-only key derives from it.' };
    const IC = require('./kv_id_chain');
    const W = require('./kv_wots');
    const oldX = pub.slice(2, 66).toLowerCase();
    const to = String(retire.d.to).toLowerCase();
    const msg = IC.kvRetirePqMsg(oldX, to, retire.sig);
    const { sha256 } = require('@noble/hashes/sha256');
    const mh = bytesToHex(sha256(msg));
    const used = await SecureStore.getItemAsync(K_WOTS_USED);
    if (used && used !== mh) return { error: 'The one-time retirement key already signed a DIFFERENT retirement. Refusing - a second signature would weaken it.' };
    if (!used) await SecureStore.setItemAsync(K_WOTS_USED, mh); // persisted BEFORE the signature exists
    const w = W.wotsToB64(W.wotsSign(wseed, msg));
    const body: any = { k: 'retirepq', v: 1, o: pub, t: Date.now(), d: { rs: String(retire.sig).slice(0, 32).toLowerCase(), to, w } };
    const P = require('./kaspa_payload');
    const record = P.signRecord(await IC.kvChainStamp(body, pub), priv);
    const payloadHex = P.buildPayloadHex(record);
    if (payloadHex.length / 2 > 2048) return { error: 'Companion record too large for one payload (' + payloadHex.length / 2 + ' bytes).' };
    return { record, payloadHex };
  } catch (e: any) { return { error: String(e?.message || e) }; }
}

/** KV_PQ_MIGRATE: migration-day record - retire this identity key and name a
 *  post-quantum successor (any scheme, by hash of its public key). Signed by
 *  the committed Winternitz key; shares its one-time guard with the classic
 *  companion (the key signs ONE hand-over, ever). */
export async function kvRetireToPqRecord(scheme: string, pqPublicKey: Uint8Array): Promise<{ record: any; payloadHex: string; pkHash: string } | { error: string }> {
  try {
    const IC = require('./kv_id_chain');
    const sch = String(scheme || '').toLowerCase();
    if (!IC.KV_PQ_SCHEME_RE.test(sch)) return { error: 'Scheme label must be 2-24 chars: a-z, 0-9, dash (e.g. ml-dsa-44, falcon-512).' };
    if (!(pqPublicKey instanceof Uint8Array) || pqPublicKey.length < 32) return { error: 'Post-quantum public key missing.' };
    const priv = (await SecureStore.getItemAsync('kv_private_key')) || '';
    const pub = (await SecureStore.getItemAsync('kv_public_key')) || '';
    if (!/^[0-9a-f]{64}$/i.test(priv) || pub.length < 66) return { error: 'No identity key on this phone.' };
    const wseed = await require('./kv_id_commit').kvIdWotsSeed();
    if (!wseed) return { error: 'Money seed not active - the hash-only key derives from it.' };
    const { sha256 } = require('@noble/hashes/sha256');
    const pkHash = bytesToHex(sha256(pqPublicKey));
    const oldX = pub.slice(2, 66).toLowerCase();
    let pl = ''; try { const pg = await require('./kv_retire_pledge').kvPledgeStored(); if (pg && pg.txId && pg.destSpk) pl = String(pg.destSpk).toLowerCase(); } catch {}
    const msg = IC.kvRetireToPqMsg(oldX, sch, pkHash, pl);
    const mh = bytesToHex(sha256(msg));
    const used = await SecureStore.getItemAsync(K_WOTS_USED);
    if (used && used !== mh) return { error: 'The one-time retirement key already signed a DIFFERENT hand-over. Refusing - a second signature would weaken it.' };
    if (!used) await SecureStore.setItemAsync(K_WOTS_USED, mh); // persisted BEFORE the signature exists
    const W = require('./kv_wots');
    const body: any = { k: 'retirepq', v: 2, o: pub, t: Date.now(), d: { s: sch, pkh: pkHash, ...(pl ? { pl } : {}), w: W.wotsToB64(W.wotsSign(wseed, msg)) } };
    const P = require('./kaspa_payload');
    const record = P.signRecord(await IC.kvChainStamp(body, pub), priv);
    const payloadHex = P.buildPayloadHex(record);
    if (payloadHex.length / 2 > 2048) return { error: 'Migration record too large for one payload.' };
    return { record, payloadHex, pkHash };
  } catch (e: any) { return { error: String(e?.message || e) }; }
}

// ---------------------------------------------------------------------------
// KV_RETIRE_LOCK - retirement in one call, in the right order:
//   1. pledge on chain + sweep signed (the main address's exit is fixed)
//   2. retirement record(s) published, naming that pledge
//   3. main address locked hands-off (only the sweep may move its coins)
// ---------------------------------------------------------------------------
async function _selfPublish(payloadHex: string, network: string): Promise<{ txId?: string; error?: string }> {
  const priv = (await SecureStore.getItemAsync('kv_private_key')) || '';
  const pub = (await SecureStore.getItemAsync('kv_public_key')) || '';
  const { kaspaAddressFromXOnly } = require('./wallet_registration_v2');
  const addr = kaspaAddressFromXOnly(hexToBytes(pub.slice(2, 66)), network === 'mainnet' ? 'kaspa' : 'kaspatest');
  const res = await require('./kaspa_rest_tx').sendKaspaViaRest({ senderAddress: addr, recipientAddress: addr, amountSompi: 20_000_000n, privateKeyHex: priv, network, payload: payloadHex });
  return res.success ? { txId: res.txId } : { error: res.error || 'send failed' };
}

/** Migration day: retire to a post-quantum key. */
export async function kvRetireToPqPublish(scheme: string, pqPublicKey: Uint8Array, network: string): Promise<{ txId?: string; pledgeTx?: string; sweepTx?: string; error?: string }> {
  const RP = require('./kv_retire_pledge');
  if (await RP.kvMainRetired()) return { error: 'This identity is already retired on this phone.' };
  const pr = await RP.kvRetirementPledgeReady(network);
  if (pr.error) return { error: pr.error };
  const rec = await kvRetireToPqRecord(scheme, pqPublicKey);
  if ('error' in rec) return { error: rec.error };
  const pub = await _selfPublish(rec.payloadHex, network);
  if (pub.error) return { error: pub.error };
  await RP.kvLockMain(String(pr.destSpk));
  // the pledge EXECUTES at retirement: sweep whatever sits at the old address now,
  // while the key is still unbroken - nothing left behind means nothing to race for
  let sweepTx: string | undefined;
  try { const rb = await RP.kvSweepRebuild(network); if (rb && rb.txId) { const b = await RP.kvSweepBroadcast(network); sweepTx = b.txId; } } catch {}
  return { txId: pub.txId, pledgeTx: pr.txId, sweepTx };
}

/** Compromise before migration day: classic retirement (+ its hash-only companion). */
export async function kvRetirePublish(network: string): Promise<{ txId?: string; pqTx?: string; pledgeTx?: string; sweepTx?: string; error?: string }> {
  const RP = require('./kv_retire_pledge');
  if (await RP.kvMainRetired()) return { error: 'This identity is already retired on this phone.' };
  const pr = await RP.kvRetirementPledgeReady(network);
  if (pr.error) return { error: pr.error };
  const rr = await kvRetireRecordFixed();
  if ('error' in rr) return { error: rr.error };
  if (!rr.record.d.pl) return { error: 'The stored retirement predates the pledge - clear it and rebuild.' };
  const a = await _selfPublish(rr.payloadHex, network);
  if (a.error) return { error: a.error };
  let pqTx: string | undefined;
  try {
    const c = await kvRetirePqRecord(rr.record);
    if (!('error' in c)) { const b = await _selfPublish(c.payloadHex, network); pqTx = b.txId; }
  } catch {}
  await RP.kvLockMain(String(pr.destSpk));
  // the pledge EXECUTES at retirement: sweep whatever sits at the old address now,
  // while the key is still unbroken - nothing left behind means nothing to race for
  let sweepTx: string | undefined;
  try { const rb = await RP.kvSweepRebuild(network); if (rb && rb.txId) { const b = await RP.kvSweepBroadcast(network); sweepTx = b.txId; } } catch {}
  return { txId: a.txId, pqTx, pledgeTx: pr.txId, sweepTx };
}

/** For identities anchored before the hash-only key existed: publish a stamped
 *  identity record that declares it (same idnext). Readers take the first. */
export async function kvWotsDeclareStatus(): Promise<'declared' | 'needed' | 'unknown'> {
  try {
    const st = await require('./kv_id_commit').kvIdCommitStatus();
    if (st.state !== 'committed') return 'unknown';
    if (st.earliestRecord && st.earliestRecord.d && st.earliestRecord.d.wpk) return 'declared';
    const AS = require('@react-native-async-storage/async-storage').default;
    return (await AS.getItem('kv_wots_declared_tx')) ? 'declared' : 'needed';
  } catch { return 'unknown'; }
}
export async function kvWotsDeclare(): Promise<{ txId?: string; already?: boolean; error?: string }> {
  const s = await kvWotsDeclareStatus();
  if (s === 'declared') return { already: true };
  if (s !== 'needed') return { error: 'Anchor your identity first (Receive -> Anchor identity).' };
  const rec = await require('./kv_id_commit').kvIdCommitRecord();
  if ('error' in rec) return { error: rec.error };
  if (!rec.record.d.wpk) return { error: 'Could not derive the hash-only key (money seed active?).' };
  const priv = (await SecureStore.getItemAsync('kv_private_key')) || '';
  const pub = (await SecureStore.getItemAsync('kv_public_key')) || '';
  const { kaspaAddressFromXOnly } = require('./wallet_registration_v2');
  const net = require('./kv_net').KV_NET as string;
  const addr = kaspaAddressFromXOnly(hexToBytes(pub.slice(2, 66)), net === 'mainnet' ? 'kaspa' : 'kaspatest');
  const res = await require('./kaspa_rest_tx').sendKaspaViaRest({ senderAddress: addr, recipientAddress: addr, amountSompi: 20_000_000n, privateKeyHex: priv, network: net, payload: rec.payloadHex });
  if (!res.success) return { error: res.error || 'send failed' };
  try { await require('@react-native-async-storage/async-storage').default.setItem('kv_wots_declared_tx', String(res.txId)); } catch {}
  return { txId: res.txId };
}

export interface RetireBlocker { what: string; fix: string }

/** What still depends on the old key. Empty list = safe to switch. */
export async function kvRetireReadiness(network: string): Promise<{ ready: boolean; blockers: RetireBlocker[]; checked: string[] }> {
  const blockers: RetireBlocker[] = [];
  const checked: string[] = [];
  // 1. seed + anchor
  try {
    const HL = require('./kv_home_lane');
    if ((await HL.kvLaneSeedStatus()) !== 'active') blockers.push({ what: 'Money seed not active', fix: 'Receive -> Money seed: print and scan your seed card.' });
    else checked.push('money seed active');
  } catch { blockers.push({ what: 'Could not read the money seed', fix: 'Try again.' }); }
  try {
    const st = await require('./kv_id_commit').kvIdCommitStatus();
    if (st.state !== 'committed') blockers.push({ what: st.state === 'foreign' ? 'Anchor on chain is NOT yours' : 'Identity not anchored', fix: st.state === 'foreign' ? 'Investigate before anything else.' : 'Receive -> Anchor identity. The successor key must be committed before it can take over.' });
    else checked.push('anchor commits your successor');
  } catch { blockers.push({ what: 'Could not read your anchor from the chain', fix: 'Check your connection and try again.' }); }
  try {
    const w = await kvWotsDeclareStatus();
    if (w === 'needed') blockers.push({ what: 'Quantum-safe retirement key not declared', fix: 'Profile -> Identity Proof Kit -> Declare hash-only key (one small self-send).' });
    else if (w === 'declared') checked.push('hash-only retirement key committed');
  } catch {}
  try {
    const pg = await require('./kv_retire_pledge').kvPledgeStored();
    if (!pg || !pg.txId) checked.push('retirement pledge: will be published first, automatically');
    else checked.push('retirement pledge on chain');
  } catch {}
  // 2. open deals and locked value
  try {
    const act = await require('./local_agreements').listActiveAgreements();
    if (act.length) blockers.push({ what: act.length + ' open deal' + (act.length === 1 ? '' : 's'), fix: 'Finish or cancel them - deal payouts are tied to your current key.' });
    else checked.push('no open deals');
  } catch { checked.push('deals: could not read (treated as none)'); }
  try {
    const SS = SecureStore;
    const addr = (await SS.getItemAsync('kv_kaspa_address')) || (await SS.getItemAsync('kaspa_address')) || '';
    const lt = await require('./utxo_ledger').getLockedTotals(addr || undefined);
    if (lt.total > 0n) blockers.push({ what: (Number(lt.total) / 1e8).toFixed(2) + ' KAS locked as collateral / IOU backing', fix: 'Settle those first.' });
    else checked.push('nothing locked');
  } catch { checked.push('locks: could not read (treated as none)'); }
  // 3. coins derived from the identity key
  try {
    const g1 = await require('./kv_home_lane').kvLaneGen1Sompi(network);
    if (g1.failed) blockers.push({ what: 'Could not check older hidden addresses', fix: 'Try again when the network answers.' });
    else if (g1.sompi > 0n) blockers.push({ what: (Number(g1.sompi) / 1e8).toFixed(2) + ' KAS at ' + g1.addresses + ' hidden address' + (g1.addresses === 1 ? '' : 'es') + ' from before your seed card', fix: 'Send your balance to yourself - it lands at a seed-based hidden address.' });
    else checked.push('no pre-seed hidden coins');
  } catch { blockers.push({ what: 'Could not check older hidden addresses', fix: 'Try again.' }); }
  try {
    const pl = await require('./kv_reclaim').listMyPledges();
    const live = (pl || []).filter((p: any) => BigInt(p.sompi || 0) > 0n);
    if (live.length) blockers.push({ what: live.length + ' game/store pledge' + (live.length === 1 ? '' : 's') + ' parked under your key', fix: 'Profile -> My Pledges -> Reclaim.' });
    else checked.push('no parked pledges');
  } catch { blockers.push({ what: 'Could not read your pledges', fix: 'Profile -> My Pledges, then try again.' }); }
  return { ready: blockers.length === 0, blockers, checked };
}
