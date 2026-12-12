// kv_retire_pledge.ts - KV_RETIRE_PLEDGE: the retirement canary.
//
// At retirement the coins at the main (identity) address are PLEDGED: they stay
// there forever. A transaction that sends them to the owner's hidden home is
// signed in advance and kept as written intent ("pre-spent") - it is NEVER
// broadcast. The address is then locked hands-off in the wallet.
//
// So after retirement there are only two possibilities:
//   - the coins never move  -> the key was never cracked;
//   - the coins move        -> the key was cracked or stolen, because the owner
//     said publicly, in advance, that they never would. A move to anywhere other
//     than the pledged home is plainly theft.
// No sweeping, no racing: the canary's job is to PROVE, not to rescue.
//
// Before retirement, an early warning: every owner spend of identity coins
// carries the seed's next hash link (KVTW1 payload, kaspa_rest_tx). A spend
// without one means someone holds the key but not the seed.
//
// Money safety: the early-warning payload is best-effort and NEVER blocks a
// send (kaspa_rest_tx falls back to a plain tx).

import { schnorr } from '@noble/curves/secp256k1';
import { sha256 } from '@noble/hashes/sha256';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils';

export const KV_TW_PREFIX = 'KVTW1|';
export const KV_PLEDGE_RULE = 'KVRP2';
const K_PLEDGE = 'kv_retire_pledge_v1';
const K_PRESPENT = 'kv_retire_prespent_v1';
const K_KNOWN = 'kv_known_sends_v1';
const K_TW_ARMED = 'kv_tripwire_armed_v1';
const SUBNETWORK_ID_NATIVE = '0000000000000000000000000000000000000000';

// not async: awaiting a module object probes .then (a stubbed module would hang)
function _as(): any { return require('@react-native-async-storage/async-storage').default; }
async function _ss(): Promise<any> { return require('expo-secure-store'); }
function _base(network: string): string { return network === 'mainnet' ? 'https://api.kaspa.org' : 'https://api-tn10.kaspa.org'; }

async function _identity(): Promise<{ priv: string; pub: string; addr: string } | null> {
  try {
    const SS = await _ss();
    const priv = (await SS.getItemAsync('kv_private_key')) || '';
    const pub = (await SS.getItemAsync('kv_public_key')) || '';
    if (!/^[0-9a-f]{64}$/i.test(priv) || pub.length < 66) return null;
    const { kaspaAddressFromXOnly } = require('./wallet_registration_v2');
    const net = require('./kv_net').KV_NET as string;
    const addr = kaspaAddressFromXOnly(hexToBytes(pub.slice(2, 66)), net === 'mainnet' ? 'kaspa' : 'kaspatest');
    return { priv, pub, addr };
  } catch { return null; }
}

// ---------------------------------------------------------------------------
// Known sends - txids this device broadcast on purpose (any path). The
// tripwire never alarms on these. Capped; oldest drop off.
// ---------------------------------------------------------------------------
export async function kvKnownSendAdd(txId: string): Promise<void> {
  try {
    if (!/^[0-9a-f]{64}$/i.test(String(txId))) return;
    const AS = _as();
    const cur: string[] = JSON.parse((await AS.getItem(K_KNOWN)) || '[]');
    if (cur.includes(txId)) return;
    cur.push(String(txId).toLowerCase());
    await AS.setItem(K_KNOWN, JSON.stringify(cur.slice(-500)));
  } catch {}
}
export async function kvKnownSends(): Promise<Set<string>> {
  try { const AS = _as(); return new Set(JSON.parse((await AS.getItem(K_KNOWN)) || '[]')); } catch { return new Set(); }
}

// ---------------------------------------------------------------------------
// Tripwire payload - 'KVTW1|ci|cl|cn' (utf8, carried as the tx payload).
// kvChainVerifyLink(top, n, ci, cl) proves it hashes to the pinned/own chain top.
// ---------------------------------------------------------------------------
export function kvTripwireParse(payloadHex: string): { ci: number; cl: string; cn: number } | null {
  try {
    const b = hexToBytes(String(payloadHex || ''));
    let s = ''; for (const x of b) s += String.fromCharCode(x);
    if (!s.startsWith(KV_TW_PREFIX)) return null;
    const p = s.split('|');
    const ci = Number(p[1]), cl = String(p[2] || '').toLowerCase(), cn = Number(p[3]);
    if (!Number.isInteger(ci) || !Number.isInteger(cn) || !/^[0-9a-f]{64}$/.test(cl)) return null;
    return { ci, cl, cn };
  } catch { return null; }
}

/** Is this payload an owner move? Valid KVTW1 link against the chain top, or a
 *  signed+stamped KvRecord by the owner (anchors, publishes, the pledge itself). */
export function kvOwnerPayloadOk(payloadHex: string, ownerPub: string, chainTop: { top: string; n: number } | null): boolean {
  try {
    const tw = kvTripwireParse(payloadHex);
    if (tw && chainTop) return require('./kv_id_chain').kvChainVerifyLink(chainTop.top, chainTop.n, tw.ci, tw.cl);
    const P = require('./kaspa_payload');
    const r = P.decodePayloadHex(payloadHex);
    if (r && String(r.o).toLowerCase() === String(ownerPub).toLowerCase()) {
      // signature check directly (the sync chain gate may not be warmed here)
      const msg = sha256(new TextEncoder().encode(P.canonicalBody(r)));
      const xonly = r.o.length === 66 ? r.o.slice(2) : r.o;
      if (!schnorr.verify(hexToBytes(r.sig), msg, hexToBytes(xonly))) return false;
      if (chainTop && Number.isInteger(r.ci) && typeof r.cl === 'string')
        return require('./kv_id_chain').kvChainVerifyLink(chainTop.top, chainTop.n, Number(r.ci), String(r.cl));
      return true;
    }
    return false;
  } catch { return false; }
}
// ---------------------------------------------------------------------------
// The pledge record (published at retirement)
// ---------------------------------------------------------------------------
export async function kvPledgeStored(): Promise<any | null> {
  try { const AS = _as(); const v = await AS.getItem(K_PLEDGE); return v ? JSON.parse(v) : null; } catch { return null; }
}

/** Build the signed pledge record. The pledged home (where the pre-spent tx
 *  points) is reserved ONCE from the seed and reused. */
export async function kvPledgeRecord(network: string): Promise<{ record: any; payloadHex: string; dest: string; destSpk: string; destIndex: number } | { error: string }> {
  const id = await _identity();
  if (!id) return { error: 'No identity key on this phone.' };
  try {
    const HL = require('./kv_home_lane');
    if ((await HL.kvLaneSeedStatus()) !== 'active') return { error: 'Set up the money seed first (Receive -> Money seed) - the pledge rests on it.' };
    const AS = _as();
    const prevStored = (await kvPledgeStored()) || JSON.parse((await AS.getItem(K_PLEDGE + '_dest')) || 'null');
    let dest: string, destSpk: string, destIndex: number;
    if (prevStored && prevStored.dest && prevStored.destSpk) { dest = prevStored.dest; destSpk = prevStored.destSpk; destIndex = prevStored.destIndex; }
    else {
      const k = await HL.kvReserveChange(network);
      if (!k) return { error: 'Could not reserve the pledged home.' };
      dest = k.address; destSpk = k.spkHex; destIndex = k.index;
      try { await AS.setItem(K_PLEDGE + '_dest', JSON.stringify({ dest, destSpk, destIndex })); } catch {}
    }
    const P = require('./kaspa_payload');
    const IC = require('./kv_id_chain');
    let prev: string | null = null; try { prev = await require('./kv_id_spv').kvProofPrev(); } catch {}
    const body: any = {
      k: 'pledge', v: 2, o: id.pub, t: Date.now(),
      d: { rule: KV_PLEDGE_RULE, dest, destSpk,
        note: 'retired: the coins at this address stay here forever; the only move I ever authorized is to dest; any move means this key was cracked or stolen',
        ...(prev ? { prev } : {}) },
    };
    const record = P.signRecord(await IC.kvChainStamp(body, id.pub), id.priv);
    return { record, payloadHex: P.buildPayloadHex(record), dest, destSpk, destIndex };
  } catch (e: any) { return { error: String(e?.message || e) }; }
}

/** Publish the pledge (0.2 KAS self-send carrying the record). Called by the
 *  retirement flow - the pledge belongs to retirement, not before it. */
export async function kvPledgePublish(network: string): Promise<{ txId?: string; already?: boolean; error?: string }> {
  const have = await kvPledgeStored();
  if (have && have.txId) return { already: true };
  const r = await kvPledgeRecord(network);
  if ('error' in r) return { error: r.error };
  const id = await _identity();
  if (!id) return { error: 'No identity key on this phone.' };
  const res = await require('./kaspa_rest_tx').sendKaspaViaRest({
    senderAddress: id.addr, recipientAddress: id.addr, amountSompi: 20_000_000n,
    privateKeyHex: id.priv, network, payload: r.payloadHex,
  });
  if (!res.success) return { error: res.error || 'send failed' };
  try {
    const AS = _as();
    await AS.setItem(K_PLEDGE, JSON.stringify({ record: r.record, txId: res.txId, dest: r.dest, destSpk: r.destSpk, destIndex: r.destIndex, t: Date.now() }));
  } catch {}
  try { await require('./kv_evidence').kvEvidenceAdd('pledge', String(res.txId), r.record, r.payloadHex); } catch {}
  try { await kvKnownSendAdd(String(res.txId)); } catch {}
  return { txId: res.txId };
}

// ---------------------------------------------------------------------------
// The pre-spent transaction - written intent, NEVER broadcast. Signed over the
// canary coins, paying the pledged home. It shows what the owner authorized;
// anything else that moves the canary is theft.
// ---------------------------------------------------------------------------
export async function kvPreSpentStored(): Promise<any | null> {
  try { const AS = _as(); const v = await AS.getItem(K_PRESPENT); return v ? JSON.parse(v) : null; } catch { return null; }
}

/** Sign (do not send) a spend of the given coins to the pledged home. */
export function kvPreSpentBuild(utxos: Array<{ txId: string; index: number; amount: bigint; spkHex: string }>, destSpk: string, privHex: string): { tx: any; txId: string; totalSompi: string; fee: string } | { error: string } {
  if (!utxos.length) return { error: 'nothing at the identity address' };
  const R = require('./kaspa_rest_tx');
  const take = utxos.slice(0, 50);
  let total = 0n; for (const u of take) total += u.amount;
  const fee = 10000n + 2000n * BigInt(take.length);
  if (total <= fee + 2000n) return { error: 'the canary is below dust + fee' };
  const inputs = take.map((u) => ({ txId: hexToBytes(u.txId), index: u.index, sequence: 0n, sigOpCount: 1, scriptVersion: 0, scriptPubKey: hexToBytes(u.spkHex), value: u.amount }));
  const outputs = [{ value: total - fee, scriptVersion: 0, script: hexToBytes(destSpk) }];
  const subnet = hexToBytes(SUBNETWORK_ID_NATIVE);
  const priv = hexToBytes(privHex);
  const signed = inputs.map((_, i) => {
    const sh = R.computeSighash(0, inputs, outputs, i, subnet, 0n, 0n, true, new Uint8Array(0));
    return { previousOutpoint: { transactionId: take[i].txId, index: take[i].index }, signatureScript: '41' + bytesToHex(schnorr.sign(sh, priv)) + '01', sequence: '0', sigOpCount: 1 };
  });
  const tx = { version: 0, inputs: signed, outputs: [{ amount: (total - fee).toString(), scriptPublicKey: { version: 0, scriptPublicKey: destSpk } }], lockTime: '0', subnetworkId: SUBNETWORK_ID_NATIVE, gas: '0', payload: '' };
  const txId = R.computeTxId({ version: 0, inputs: take.map((u) => ({ prevTxId: u.txId, prevIndex: u.index, sequence: 0n })), outputs: [{ amount: total - fee, scriptVersion: 0, scriptHex: destSpk }], lockTime: 0n, subnetworkId: SUBNETWORK_ID_NATIVE, gas: 0n, payloadHex: '' });
  return { tx, txId, totalSompi: total.toString(), fee: fee.toString() };
}

async function _canaryUtxos(addr: string, network: string): Promise<Array<{ txId: string; index: number; amount: bigint; spkHex: string }> | null> {
  try {
    const r = await fetch(_base(network) + '/addresses/' + encodeURIComponent(addr) + '/utxos');
    if (!r.ok) return null;
    const j: any[] = await r.json();
    return (Array.isArray(j) ? j : []).map((u: any) => ({ txId: String(u.outpoint.transactionId), index: Number(u.outpoint.index), amount: BigInt(u.utxoEntry.amount), spkHex: String(u.utxoEntry.scriptPublicKey.scriptPublicKey) }))
      .sort((a, b) => (b.amount > a.amount ? 1 : -1));
  } catch { return null; }
}

/** Write (re-write) the pre-spent tx over the coins sitting there now. Signing
 *  only - nothing is sent. */
export async function kvPreSpentWrite(network: string): Promise<{ txId?: string; totalSompi?: string; empty?: boolean; error?: string }> {
  const id = await _identity();
  const pledge = await kvPledgeStored();
  if (!id) return { error: 'No identity key on this phone.' };
  if (!pledge || !pledge.destSpk) return { error: 'No pledge yet.' };
  const utxos = await _canaryUtxos(id.addr, network);
  if (!utxos) return { error: 'utxo lookup failed' };
  const AS = _as();
  if (!utxos.length) { await AS.setItem(K_PRESPENT, JSON.stringify({ empty: true, writtenAt: Date.now() })); return { empty: true }; }
  const b = kvPreSpentBuild(utxos, pledge.destSpk, id.priv);
  if ('error' in b) { await AS.setItem(K_PRESPENT, JSON.stringify({ empty: true, writtenAt: Date.now(), note: b.error })); return { empty: true }; }
  await AS.setItem(K_PRESPENT, JSON.stringify({ tx: b.tx, txId: b.txId, totalSompi: b.totalSompi, fee: b.fee, writtenAt: Date.now() }));
  return { txId: b.txId, totalSompi: b.totalSompi };
}

/** Evidence copy (text): the pledge and the pre-spent tx it authorized. */
export async function kvPledgeEvidence(): Promise<string | null> {
  const p = await kvPledgeStored();
  if (!p || !p.txId) return null;
  const s = await kvPreSpentStored();
  let evidence: any = null; try { evidence = JSON.parse(await require('./kv_evidence').kvEvidenceExport()); } catch {}
  return JSON.stringify({ kind: 'KV_PLEDGE_EVIDENCE1', network: require('./kv_net').KV_NET, pledgeTx: p.txId, pledgedHome: p.dest, rule: p.record?.d?.note,
    preSpent: s && s.tx ? { txId: s.txId, totalSompi: s.totalSompi, writtenAt: s.writtenAt, transaction: s.tx } : null,
    evidence });
}

// ---------------------------------------------------------------------------
// Tripwire. After the pledge: ANY spend of the address (not this phone's own
// pledge/retirement publishes) is the alarm - 'stolen' when it pays anywhere
// but the pledged home. Before the pledge (early warning): a spend without the
// seed link, after the tripwire was armed on this phone.
// ---------------------------------------------------------------------------
export type KvTripAlarm = { txId: string; time: number; kind: 'stolen' | 'pre-spent-sent' | 'unlinked' };
export async function kvTripwireCheck(network: string): Promise<{ ok: boolean; alarms: KvTripAlarm[]; checked: number; mode: 'canary' | 'early-warning'; error?: string }> {
  const id = await _identity();
  if (!id) return { ok: true, alarms: [], checked: 0, mode: 'early-warning', error: 'no identity' };
  const pg = await kvPledgeStored();
  const mode: 'canary' | 'early-warning' = pg && pg.txId ? 'canary' : 'early-warning';
  try {
    const AS = _as();
    let armed = Number((await AS.getItem(K_TW_ARMED)) || 0);
    if (!armed) { armed = Date.now(); await AS.setItem(K_TW_ARMED, String(armed)); }
    const since = (mode === 'canary' ? Number(pg.t || 0) : armed) - 10 * 60_000; // older history predates the rule
    const r = await fetch(_base(network) + '/addresses/' + encodeURIComponent(id.addr) + '/full-transactions?limit=50&resolve_previous_outpoints=light');
    if (!r.ok) return { ok: true, alarms: [], checked: 0, mode, error: 'lookup failed (' + r.status + ')' };
    const txs: any[] = await r.json();
    const known = await kvKnownSends();
    let top: { top: string; n: number } | null = null;
    try { top = await require('./kv_id_chain').kvChainTop(); } catch {}
    const home = mode === 'canary' ? String(pg.destSpk || '').toLowerCase() : '';
    const alarms: KvTripAlarm[] = [];
    let checked = 0;
    for (const t of Array.isArray(txs) ? txs : []) {
      const txId = String(t.transaction_id || t.transactionId || '').toLowerCase();
      if (!(t.inputs || []).some((i: any) => String(i.previous_outpoint_address || '') === id.addr)) continue;
      const bt = Number(t.block_time || 0);
      if (bt && bt < since) continue;
      if (mode === 'canary' && txId === String(pg.txId).toLowerCase()) continue; // the pledge itself
      checked++;
      if (known.has(txId)) continue; // this phone's own publishes (pledge, retirement)
      if (mode === 'canary') {
        const outs = (t.outputs || []).map((o: any) => String(o.script_public_key || o.scriptPublicKey || '').toLowerCase());
        const allHome = outs.length > 0 && outs.every((x: string) => x === home);
        alarms.push({ txId, time: bt, kind: allHome ? 'pre-spent-sent' : 'stolen' });
      } else {
        if (kvOwnerPayloadOk(String(t.payload || ''), id.pub, top)) continue;
        alarms.push({ txId, time: bt, kind: 'unlinked' });
      }
    }
    return { ok: !alarms.some((a) => a.kind !== 'pre-spent-sent'), alarms, checked, mode };
  } catch (e: any) { return { ok: true, alarms: [], checked: 0, mode, error: String(e?.message || e) }; }
}

/** One call for the UI. */
export async function kvPledgeStatus(network: string): Promise<{
  state: 'none' | 'live'; txId?: string; dest?: string; canaryKas?: string; preSpent?: boolean;
  tripwire?: { ok: boolean; alarms: KvTripAlarm[]; checked: number; mode: string; error?: string };
}> {
  try { await require('./kv_evidence').kvEvidenceTick(network); } catch {} // KV_EVIDENCE upkeep
  const tw = await kvTripwireCheck(network);
  const p = await kvPledgeStored();
  if (!p || !p.txId) return { state: 'none', tripwire: tw };
  let canaryKas: string | undefined;
  try { const id = await _identity(); const u = id ? await _canaryUtxos(id.addr, network) : null; if (u) canaryKas = (Number(u.reduce((a, x) => a + x.amount, 0n)) / 1e8).toFixed(4); } catch {}
  const s = await kvPreSpentStored();
  return { state: 'live', txId: p.txId, dest: p.dest, canaryKas, preSpent: !!(s && s.tx), tripwire: tw };
}

// ---------------------------------------------------------------------------
// KV_RETIRE_LOCK - the main address goes hands-off at retirement.
// ---------------------------------------------------------------------------
const K_MAIN_RETIRED = 'kv_main_retired_v1';
export async function kvMainRetired(): Promise<{ t: number; destSpk: string } | null> {
  try { const AS = _as(); const v = await AS.getItem(K_MAIN_RETIRED); return v ? JSON.parse(v) : null; } catch { return null; }
}
export async function kvLockMain(destSpk: string): Promise<void> {
  const AS = _as(); await AS.setItem(K_MAIN_RETIRED, JSON.stringify({ t: Date.now(), destSpk }));
}

/** Make sure the pledge is on chain - retirement publishes it first. */
export async function kvRetirementPledgeReady(network: string): Promise<{ txId?: string; destSpk?: string; error?: string }> {
  let p = await kvPledgeStored();
  if (!p || !p.txId) {
    const r = await kvPledgePublish(network);
    if (r.error) return { error: 'Pledge not published: ' + r.error };
    p = await kvPledgeStored();
  }
  if (!p || !p.destSpk) return { error: 'Pledge missing after publish.' };
  return { txId: p.txId, destSpk: p.destSpk };
}

// ---------------------------------------------------------------------------
// KV_BREAK - announce publicly that this key is broken. Seed-linked (a thief
// holding only the key cannot announce or cancel it), dated to the move that
// tripped the alarm, and paid from HIDDEN coins so the canary is never touched.
// Every KasVillage phone that sees it rejects the key's records from that time.
// The owner decides - the app never announces by itself.
// ---------------------------------------------------------------------------
const K_BREAK = 'kv_break_published_v1';
export async function kvBreakPublished(): Promise<{ txId: string; at: number } | null> {
  try { const v = await _as().getItem(K_BREAK); return v ? JSON.parse(v) : null; } catch { return null; }
}
export async function kvBreakRecord(alarm: { txId: string; time: number; kind: string }): Promise<{ record: any; payloadHex: string } | { error: string }> {
  const id = await _identity();
  if (!id) return { error: 'No identity key on this phone.' };
  try {
    const P = require('./kaspa_payload');
    const IC = require('./kv_id_chain');
    const body: any = { k: 'break', v: 1, o: id.pub, t: Date.now(),
      d: { at: Number(alarm.time || Date.now()), tx: String(alarm.txId || '').toLowerCase(), kind: String(alarm.kind || ''),
        note: 'this key is broken: anything it signed from this time on is not me' } };
    const stamped = await IC.kvChainStamp(body, id.pub);
    if (!Number.isInteger(stamped.ci)) return { error: 'Your seed\u2019s hash chain is needed to prove the notice is yours (money seed active?).' };
    const record = P.signRecord(stamped, id.priv);
    return { record, payloadHex: P.buildPayloadHex(record) };
  } catch (e: any) { return { error: String(e?.message || e) }; }
}
export async function kvBreakPublish(network: string, alarm: { txId: string; time: number; kind: string }): Promise<{ txId?: string; already?: boolean; error?: string }> {
  if (await kvBreakPublished()) return { already: true };
  const r = await kvBreakRecord(alarm);
  if ('error' in r) return { error: r.error };
  const id = await _identity();
  if (!id) return { error: 'No identity key on this phone.' };
  const res = await require('./kaspa_rest_tx').sendKaspaViaRest({
    senderAddress: id.addr, recipientAddress: id.addr, amountSompi: 20_000_000n,
    privateKeyHex: id.priv, network, payload: r.payloadHex, _hiddenPayload: true,
  });
  if (!res.success) return { error: res.error || 'send failed' };
  try { await kvKnownSendAdd(String(res.txId)); } catch {}
  try { await _as().setItem(K_BREAK, JSON.stringify({ txId: res.txId, at: Number(alarm.time || Date.now()) })); } catch {}
  try { await require('./kv_evidence').kvEvidenceAdd('break', String(res.txId), r.record, r.payloadHex); } catch {}
  return { txId: res.txId };
}


// ---------------------------------------------------------------------------
// KV_BREAK_CHECK - before anything goes public, re-read the chain and rule out
// the innocent explanations:
//   1. false flag  - the move was yours (sent by this phone, carries your seed
//                    link, or every coin stayed inside your own wallet);
//   2. pledged home - the coins only went to the home your pledge named
//                    (the pre-spent move, not theft);
//   3. money        - how much actually left your control, and how much is
//                    still sitting at the address.
// Only 'broken' (not you, not the pledged move, money really left) unlocks
// the announcement.
// ---------------------------------------------------------------------------
export type KvBreakVerdict = 'quiet' | 'false-flag' | 'pledged-home' | 'broken' | 'unknown';
export async function kvBreakCheck(network: string): Promise<{
  verdict: KvBreakVerdict; why: string; alarm?: { txId: string; time: number; kind: string };
  lostSompi?: string; keptSompi?: string; stillThereSompi?: string; destinations?: string[];
}> {
  const id = await _identity();
  if (!id) return { verdict: 'unknown', why: 'No identity key on this phone.' };
  const tw = await kvTripwireCheck(network);
  if (tw.error) return { verdict: 'unknown', why: 'Could not read the chain (' + tw.error + '). Nothing was decided - try again.' };
  const bad = tw.alarms.filter((a) => a.kind !== 'pre-spent-sent');
  if (!bad.length) {
    return tw.alarms.length
      ? { verdict: 'pledged-home', why: 'The coins only moved to the home your pledge named - that is the pre-spent move, not theft.', alarm: tw.alarms[0] }
      : { verdict: 'quiet', why: 'Nothing moved that was not yours.' };
  }
  try {
    const r = await fetch(_base(network) + '/addresses/' + encodeURIComponent(id.addr) + '/full-transactions?limit=50&resolve_previous_outpoints=light');
    if (!r.ok) return { verdict: 'unknown', why: 'Could not re-read the chain (' + r.status + ').' };
    const txs: any[] = await r.json();
    // every address this wallet owns: main + all hidden homes it knows
    const mine = new Set<string>([id.addr]);
    const mineSpk = new Set<string>(['20' + id.pub.slice(2, 66).toLowerCase() + 'ac']);
    try {
      const w = await require('./kv_home_lane').kvWalletFor(id.addr, id.priv, network);
      if (w) { for (const a of w.addrSet || []) mine.add(String(a)); for (const k of w.laneKeys || []) if (k.spkHex) mineSpk.add(String(k.spkHex).toLowerCase()); }
    } catch {}
    const pg = await kvPledgeStored();
    if (pg && pg.destSpk) { mineSpk.add(String(pg.destSpk).toLowerCase()); if (pg.dest) mine.add(String(pg.dest)); }
    const known = await kvKnownSends();
    let lost = 0n, kept = 0n; const dests = new Set<string>();
    let worst: { txId: string; time: number; kind: string } | undefined;
    for (const a of bad) {
      if (known.has(a.txId)) continue; // marked "This was me" since the scan
      const t = txs.find((x: any) => String(x.transaction_id || '').toLowerCase() === a.txId);
      if (!t) continue;
      let txLost = 0n;
      for (const o of t.outputs || []) {
        const amt = BigInt(String(o.amount || '0'));
        const oa = String(o.script_public_key_address || '');
        const os = String(o.script_public_key || '').toLowerCase();
        if (mine.has(oa) || mineSpk.has(os)) kept += amt;
        else { txLost += amt; dests.add(oa || os.slice(0, 24)); }
      }
      if (txLost > 0n) { lost += txLost; if (!worst) worst = a; }
    }
    let still = 0n;
    try { const u = await _canaryUtxos(id.addr, network); if (u) still = u.reduce((s, x) => s + x.amount, 0n); } catch {}
    const base = { lostSompi: lost.toString(), keptSompi: kept.toString(), stillThereSompi: still.toString(), destinations: Array.from(dests).slice(0, 5) };
    if (!worst) return { verdict: 'false-flag', why: 'The flagged move kept every coin inside your own wallet (your main address or your hidden homes). That looks like you, e.g. another app using this key - not a thief.', ...base, alarm: bad[0] };
    return { verdict: 'broken', why: 'Coins left your control to an address that is not yours, without your seed link' + (pg && pg.txId ? ', against your published pledge' : '') + '.', alarm: worst, ...base };
  } catch (e: any) { return { verdict: 'unknown', why: String(e?.message || e) }; }
}
