// kv_retire_pledge.ts - KV_RETIRE_PLEDGE: retirement pledge + tripwire + pre-signed sweep.
//
// The identity address's public key is exposed on chain the first time it spends.
// A future machine that cracks that one key could spend the float and, worse,
// act under this identity. This module takes the profit and the disguise away,
// IN ADVANCE, with three pieces:
//
//  1. PLEDGE (on chain, signed, chain-stamped, linked to the proof trail):
//     "any spend from my identity key that does not carry my seed's next hash
//      link is not me; whatever sits there belongs at <dest> (my hidden home)".
//     Published while the key is unquestionably still the owner's - a rule set
//     before any dispute, timestamped by Kaspa (and the proof trail's Bitcoin
//     stamps around it).
//
//  2. TRIPWIRE (wallet-side): every owner spend of identity-address coins now
//     carries a KVTW1 payload with the next hash-chain link (kaspa_rest_tx).
//     Only the seed can produce that link. So a spend from the identity address
//     WITHOUT a valid link or record is key-without-seed = a cracked/stolen key.
//     kvTripwireCheck() scans the address and raises exactly that alarm.
//
//  3. PRE-SIGNED SWEEP (committed exit): a transaction signed in advance that
//     moves every identity-address coin to the pledged hidden home. It is kept
//     as plain data - ANYONE can broadcast it with no key, so even after the
//     key is cracked (or the phone is gone) the float returns to the owner.
//     It goes stale when the address's coins change; kvSweepRebuild re-signs.
//
// Money safety: the tripwire payload is best-effort and NEVER blocks a send
// (kaspa_rest_tx falls back to a plain tx). The sweep pays only to the pledged
// hidden home derived from the owner's own seed.

import { schnorr } from '@noble/curves/secp256k1';
import { sha256 } from '@noble/hashes/sha256';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils';

export const KV_TW_PREFIX = 'KVTW1|';
export const KV_PLEDGE_RULE = 'KVRP1';
const K_PLEDGE = 'kv_retire_pledge_v1';
const K_SWEEP = 'kv_retire_sweep_v1';
const K_KNOWN = 'kv_known_sends_v1';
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
// The pledge record
// ---------------------------------------------------------------------------
export async function kvPledgeStored(): Promise<any | null> {
  try { const AS = _as(); const v = await AS.getItem(K_PLEDGE); return v ? JSON.parse(v) : null; } catch { return null; }
}

/** Build the signed pledge record. Reserves the sweep destination (a dedicated
 *  hidden home key from the seed) on first call. */
export async function kvPledgeRecord(network: string): Promise<{ record: any; payloadHex: string; dest: string; destSpk: string; destIndex: number } | { error: string }> {
  const id = await _identity();
  if (!id) return { error: 'No identity key on this phone.' };
  try {
    const HL = require('./kv_home_lane');
    if ((await HL.kvLaneSeedStatus()) !== 'active') return { error: 'Set up the money seed first (Receive -> Money seed) - the pledge rests on it.' };
    // the destination is reserved ONCE and reused forever after (a draft that
    // never publishes must not burn a fresh home index per preview)
    const AS = _as();
    const prevStored = (await kvPledgeStored()) || JSON.parse((await AS.getItem(K_PLEDGE + '_dest')) || 'null');
    let dest: string, destSpk: string, destIndex: number;
    if (prevStored && prevStored.dest && prevStored.destSpk) { dest = prevStored.dest; destSpk = prevStored.destSpk; destIndex = prevStored.destIndex; }
    else {
      const k = await HL.kvReserveChange(network);
      if (!k) return { error: 'Could not reserve a hidden home for the sweep destination.' };
      dest = k.address; destSpk = k.spkHex; destIndex = k.index;
      try { await AS.setItem(K_PLEDGE + '_dest', JSON.stringify({ dest, destSpk, destIndex })); } catch {}
    }
    const P = require('./kaspa_payload');
    const IC = require('./kv_id_chain');
    let prev: string | null = null; try { prev = await require('./kv_id_spv').kvProofPrev(); } catch {}
    const body: any = {
      k: 'pledge', v: 1, o: id.pub, t: Date.now(),
      d: { rule: KV_PLEDGE_RULE, dest, destSpk, note: 'spends from this key without my seed link are not me; exposed coins belong at dest', ...(prev ? { prev } : {}) },
    };
    const record = P.signRecord(await IC.kvChainStamp(body, id.pub), id.priv);
    return { record, payloadHex: P.buildPayloadHex(record), dest, destSpk, destIndex };
  } catch (e: any) { return { error: String(e?.message || e) }; }
}

/** Publish the pledge on chain (0.2 KAS self-send carrying the record), store it,
 *  and build the first sweep. */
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
  try { await kvKnownSendAdd(String(res.txId)); } catch {}
  try { await kvSweepRebuild(network); } catch {}
  return { txId: res.txId };
}

// ---------------------------------------------------------------------------
// Pre-signed sweep - identity-address coins -> the pledged hidden home.
// Stored as a ready-to-POST transaction: broadcasting needs NO key.
// ---------------------------------------------------------------------------
export async function kvSweepStored(): Promise<any | null> {
  try { const AS = _as(); const v = await AS.getItem(K_SWEEP); return v ? JSON.parse(v) : null; } catch { return null; }
}

/** Build + sign the sweep from the given utxos (exposed for tests). */
export function kvSweepBuild(utxos: Array<{ txId: string; index: number; amount: bigint; spkHex: string }>, destSpk: string, privHex: string): { tx: any; txId: string; totalSompi: string; fee: string } | { error: string } {
  if (!utxos.length) return { error: 'nothing at the identity address' };
  const R = require('./kaspa_rest_tx');
  const take = utxos.slice(0, 50); // one tx; a bigger float can sweep again
  let total = 0n; for (const u of take) total += u.amount;
  const fee = 10000n + 2000n * BigInt(take.length);
  if (total <= fee + 2000n) return { error: 'exposed coins are below dust + fee - nothing worth sweeping' };
  const inputs = take.map((u) => ({ txId: hexToBytes(u.txId), index: u.index, sequence: 0n, sigOpCount: 1, scriptVersion: 0, scriptPubKey: hexToBytes(u.spkHex), value: u.amount }));
  const outputs = [{ value: total - fee, scriptVersion: 0, script: hexToBytes(destSpk) }];
  const subnet = hexToBytes(SUBNETWORK_ID_NATIVE);
  const priv = hexToBytes(privHex);
  const signed = inputs.map((_, i) => {
    const sh = R.computeSighash(0, inputs, outputs, i, subnet, 0n, 0n, true, new Uint8Array(0));
    const sig = schnorr.sign(sh, priv);
    return { previousOutpoint: { transactionId: take[i].txId, index: take[i].index }, signatureScript: '41' + bytesToHex(sig) + '01', sequence: '0', sigOpCount: 1 };
  });
  const tx = {
    version: 0, inputs: signed,
    outputs: [{ amount: (total - fee).toString(), scriptPublicKey: { version: 0, scriptPublicKey: destSpk } }],
    lockTime: '0', subnetworkId: SUBNETWORK_ID_NATIVE, gas: '0', payload: '',
  };
  const txId = R.computeTxId({
    version: 0,
    inputs: take.map((u) => ({ prevTxId: u.txId, prevIndex: u.index, sequence: 0n })),
    outputs: [{ amount: total - fee, scriptVersion: 0, scriptHex: destSpk }],
    lockTime: 0n, subnetworkId: SUBNETWORK_ID_NATIVE, gas: 0n, payloadHex: '',
  });
  return { tx, txId, totalSompi: total.toString(), fee: fee.toString() };
}

/** Re-sign the sweep against the address's CURRENT coins. Call after anything
 *  lands at or leaves the identity address. */
export async function kvSweepRebuild(network: string): Promise<{ txId?: string; totalSompi?: string; empty?: boolean; unchanged?: boolean; error?: string }> {
  const id = await _identity();
  const pledge = await kvPledgeStored();
  if (!id) return { error: 'No identity key on this phone.' };
  if (!pledge || !pledge.destSpk) return { error: 'No pledge yet.' };
  try {
    const r = await fetch(_base(network) + '/addresses/' + encodeURIComponent(id.addr) + '/utxos');
    if (!r.ok) return { error: 'utxo lookup failed (' + r.status + ')' };
    const j: any[] = await r.json();
    const utxos = (Array.isArray(j) ? j : []).map((u: any) => ({
      txId: String(u.outpoint.transactionId), index: Number(u.outpoint.index),
      amount: BigInt(u.utxoEntry.amount), spkHex: String(u.utxoEntry.scriptPublicKey.scriptPublicKey),
    })).sort((a, b) => (b.amount > a.amount ? 1 : -1));
    const AS = _as();
    if (!utxos.length) { await AS.setItem(K_SWEEP, JSON.stringify({ empty: true, builtAt: Date.now(), keys: [] })); return { empty: true }; }
    const keys = utxos.map((u) => u.txId + ':' + u.index);
    const old = await kvSweepStored();
    if (old && !old.empty && JSON.stringify(old.keys) === JSON.stringify(keys)) return { unchanged: true, txId: old.txId, totalSompi: old.totalSompi };
    const b = kvSweepBuild(utxos, pledge.destSpk, id.priv);
    if ('error' in b) { await AS.setItem(K_SWEEP, JSON.stringify({ empty: true, builtAt: Date.now(), keys, note: b.error })); return { empty: true }; }
    await AS.setItem(K_SWEEP, JSON.stringify({ tx: b.tx, txId: b.txId, totalSompi: b.totalSompi, fee: b.fee, keys, builtAt: Date.now() }));
    return { txId: b.txId, totalSompi: b.totalSompi };
  } catch (e: any) { return { error: String(e?.message || e) }; }
}

/** Broadcast the stored sweep (needs no key - plain REST submit). */
export async function kvSweepBroadcast(network: string): Promise<{ txId?: string; error?: string }> {
  const s = await kvSweepStored();
  if (!s || s.empty || !s.tx) return { error: 'No sweep is stored (or nothing is exposed).' };
  try {
    const resp = await fetch(_base(network) + '/transactions', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ transaction: s.tx, allowOrphan: false }),
    });
    if (!resp.ok) return { error: 'submit failed (' + resp.status + '): ' + (await resp.text()).slice(0, 200) };
    const j: any = await resp.json();
    const txId = String(j.transactionId || j.txId || s.txId);
    try { await kvKnownSendAdd(txId); } catch {}
    return { txId };
  } catch (e: any) { return { error: String(e?.message || e) }; }
}

/** The sweep as text, for printing or keeping off-phone (panic card: anyone can
 *  POST this to any Kaspa node's /transactions - no key involved). */
export async function kvSweepExport(): Promise<string | null> {
  const s = await kvSweepStored();
  if (!s || s.empty || !s.tx) return null;
  return JSON.stringify({ kind: 'KV_SWEEP1', network: require('./kv_net').KV_NET, txId: s.txId, totalSompi: s.totalSompi, builtAt: s.builtAt, transaction: s.tx });
}

// ---------------------------------------------------------------------------
// Tripwire check - scan identity-address spends; anything not sent by this
// device and not carrying an owner payload is a key-without-seed alarm.
// ---------------------------------------------------------------------------
export async function kvTripwireCheck(network: string): Promise<{ ok: boolean; alarms: Array<{ txId: string; time: number }>; checked: number; error?: string }> {
  const id = await _identity();
  if (!id) return { ok: true, alarms: [], checked: 0, error: 'no identity' };
  try {
    const r = await fetch(_base(network) + '/addresses/' + encodeURIComponent(id.addr) + '/full-transactions?limit=50&resolve_previous_outpoints=light');
    if (!r.ok) return { ok: true, alarms: [], checked: 0, error: 'lookup failed (' + r.status + ')' };
    const txs: any[] = await r.json();
    const known = await kvKnownSends();
    // only spends AFTER the pledge went on chain are judged - older history predates
    // the rule (and the known-sends list), so it can never be evidence of anything
    const pg = await kvPledgeStored();
    if (!pg || !pg.txId) return { ok: true, alarms: [], checked: 0 };
    const since = Number(pg.t || 0) - 10 * 60_000; // small margin for clock skew
    let top: { top: string; n: number } | null = null;
    try { top = await require('./kv_id_chain').kvChainTop(); } catch {}
    const alarms: Array<{ txId: string; time: number }> = [];
    let checked = 0;
    for (const t of Array.isArray(txs) ? txs : []) {
      const txId = String(t.transaction_id || t.transactionId || '').toLowerCase();
      const spendsMine = (t.inputs || []).some((i: any) => String(i.previous_outpoint_address || '') === id.addr);
      if (!spendsMine) continue;
      const bt = Number(t.block_time || 0);
      if (bt && bt < since) continue;
      if (txId === String(pg.txId).toLowerCase()) continue; // the pledge itself
      checked++;
      if (known.has(txId)) continue;
      if (kvOwnerPayloadOk(String(t.payload || ''), id.pub, top)) continue;
      alarms.push({ txId, time: Number(t.block_time || 0) });
    }
    return { ok: alarms.length === 0, alarms, checked };
  } catch (e: any) { return { ok: true, alarms: [], checked: 0, error: String(e?.message || e) }; }
}

/** One call for the UI: pledge state, sweep state, tripwire result. */
export async function kvPledgeStatus(network: string): Promise<{
  state: 'none' | 'live'; txId?: string; dest?: string;
  sweep?: { ready: boolean; totalKas?: string; txId?: string };
  tripwire?: { ok: boolean; alarms: Array<{ txId: string; time: number }>; checked: number; error?: string };
}> {
  const p = await kvPledgeStored();
  if (!p || !p.txId) return { state: 'none' };
  try { await kvSweepRebuild(network); } catch {}
  const s = await kvSweepStored();
  const tw = await kvTripwireCheck(network);
  return {
    state: 'live', txId: p.txId, dest: p.dest,
    sweep: s && !s.empty && s.tx ? { ready: true, totalKas: (Number(s.totalSompi) / 1e8).toFixed(4), txId: s.txId } : { ready: false },
    tripwire: tw,
  };
}

// ---------------------------------------------------------------------------
// KV_PANIC_CARD - the pre-signed sweep on paper.
// 'KVSW1|net|amountSompi|destSpk|txid:idx:sig128,...' rebuilds the exact
// signed transaction (sequence 0, sigOpCount 1, native subnet, no payload).
// NOT a secret: the only thing it can do is move the exposed coins to the
// owner's own hidden home. Safe to hand to a trusted friend.
// ---------------------------------------------------------------------------
export const KV_CARD_MAX_INPUTS = 6; // keeps the QR scannable at print size

export function kvSweepCardEncode(s: any, network: string): string | null {
  if (!s || s.empty || !s.tx) return null;
  const ins = s.tx.inputs as any[];
  if (!ins.length || ins.length > KV_CARD_MAX_INPUTS) return null;
  const parts = ins.map((i) => {
    const ss = String(i.signatureScript);
    return i.previousOutpoint.transactionId + ':' + i.previousOutpoint.index + ':' + ss.slice(2, 130);
  });
  const o = s.tx.outputs[0];
  return 'KVSW1|' + (network === 'mainnet' ? 'm' : 't') + '|' + o.amount + '|' + o.scriptPublicKey.scriptPublicKey + '|' + parts.join(',');
}

export function kvSweepCardDecode(text: string): { network: string; tx: any; txId: string; amountSompi: bigint; destSpk: string } | { error: string } {
  try {
    const p = String(text || '').trim().split('|');
    if (p[0] !== 'KVSW1' || p.length !== 5) return { error: 'Not a KasVillage panic card.' };
    const network = p[1] === 'm' ? 'mainnet' : p[1] === 't' ? 'testnet-10' : '';
    if (!network) return { error: 'Unknown network on card.' };
    if (!/^[0-9]+$/.test(p[2])) return { error: 'Bad amount on card.' };
    const amount = BigInt(p[2]);
    const destSpk = p[3].toLowerCase();
    if (!/^aa20[0-9a-f]{64}87$/.test(destSpk)) return { error: 'Card does not pay a hidden home - refusing.' };
    const ins = p[4].split(',').map((x) => x.split(':'));
    if (!ins.length || ins.length > 50 || ins.some((x) => x.length !== 3 || !/^[0-9a-f]{64}$/i.test(x[0]) || !/^[0-9]+$/.test(x[1]) || !/^[0-9a-f]{128}$/i.test(x[2]))) return { error: 'Damaged card.' };
    const tx = {
      version: 0,
      inputs: ins.map((x) => ({ previousOutpoint: { transactionId: x[0].toLowerCase(), index: Number(x[1]) }, signatureScript: '41' + x[2].toLowerCase() + '01', sequence: '0', sigOpCount: 1 })),
      outputs: [{ amount: amount.toString(), scriptPublicKey: { version: 0, scriptPublicKey: destSpk } }],
      lockTime: '0', subnetworkId: SUBNETWORK_ID_NATIVE, gas: '0', payload: '',
    };
    const R = require('./kaspa_rest_tx');
    const txId = R.computeTxId({
      version: 0,
      inputs: ins.map((x) => ({ prevTxId: x[0].toLowerCase(), prevIndex: Number(x[1]), sequence: 0n })),
      outputs: [{ amount, scriptVersion: 0, scriptHex: destSpk }],
      lockTime: 0n, subnetworkId: SUBNETWORK_ID_NATIVE, gas: 0n, payloadHex: '',
    });
    return { network, tx, txId, amountSompi: amount, destSpk };
  } catch (e: any) { return { error: String(e?.message || e) }; }
}

/** Broadcast a scanned card - works on ANY phone, no key, no wallet needed. */
export async function kvSweepCardBroadcast(text: string): Promise<{ txId?: string; error?: string; spentAlready?: boolean }> {
  const d = kvSweepCardDecode(text);
  if ('error' in d) return { error: d.error };
  try {
    const resp = await fetch(_base(d.network) + '/transactions', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ transaction: d.tx, allowOrphan: false }),
    });
    if (!resp.ok) {
      const t = (await resp.text()).slice(0, 200);
      const gone = /not found|already spent|missing|orphan|double/i.test(t);
      return { error: gone ? 'The coins on this card already moved (spent or swept). The card is out of date.' : 'Submit failed (' + resp.status + '): ' + t, spentAlready: gone };
    }
    const j: any = await resp.json();
    const txId = String(j.transactionId || j.txId || d.txId);
    try { await kvKnownSendAdd(txId); } catch {}
    return { txId };
  } catch (e: any) { return { error: String(e?.message || e) }; }
}

/** Print HTML for the panic card (two copies). null if nothing is exposed or too many coins. */
export async function kvPanicCardHtml(): Promise<{ html?: string; error?: string }> {
  const s = await kvSweepStored();
  if (!s || s.empty || !s.tx) return { error: 'Nothing is exposed at your identity address, so there is nothing to put on a card.' };
  if (s.tx.inputs.length > KV_CARD_MAX_INPUTS) return { error: 'Your identity address holds ' + s.tx.inputs.length + ' separate coins - too many for one card. Send yourself a small amount first (it merges them), then print.' };
  const net = require('./kv_net').KV_NET as string;
  const code = kvSweepCardEncode(s, net);
  if (!code) return { error: 'Could not encode the sweep.' };
  const QR = require('qrcode');
  const q = QR.create(code, { errorCorrectionLevel: 'L' }); const n = q.modules.size; const dm = q.modules.data; const mg = 2;
  let path = ''; for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (dm[y * n + x]) path += 'M' + (x + mg) + ' ' + (y + mg) + 'h1v1h-1z';
  const kas = (Number(s.totalSompi) / 1e8).toFixed(4);
  const date = new Date().toISOString().slice(0, 10);
  const card = '<div class="card"><h2>KasVillage panic card</h2>' +
    '<svg viewBox="0 0 ' + (n + 2 * mg) + ' ' + (n + 2 * mg) + '" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#fff"/><path d="' + path + '" fill="#000"/></svg>' +
    '<p>Printed ' + date + '. Moves ' + kas + ' KAS from your identity address to your own hidden home if your identity key is ever stolen.</p>' +
    '<ul><li><b>Not a secret.</b> It can only send these coins to YOUR hidden home - safe to give a trusted friend.</li>' +
    '<li>Anyone can use it, on any phone with KasVillage: Savings QR &rarr; Redeem &rarr; scan. No key needed.</li>' +
    '<li>It covers the coins that sat there on ' + date + '. Reprint after money lands at or leaves your identity address.</li></ul></div>';
  const html = '<html><head><meta name="viewport" content="width=device-width"/><style>body{margin:0.4in;font-family:Helvetica,Arial,sans-serif}' +
    '.card{border:2px solid #7f1d1d;border-radius:10px;padding:0.3in;max-width:5in;margin:0 auto 0.3in;page-break-inside:avoid}' +
    'h2{margin:0 0 0.2in;font-size:14pt}.card svg{width:3in;height:3in;display:block;margin:0 auto}' +
    'p,li{font-size:9pt;color:#222;line-height:1.5}ul{padding-left:0.2in}</style></head><body>' + card + card + '</body></html>';
  return { html };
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

/** Make sure the pledge is on chain and the sweep is signed - retirement needs both. */
export async function kvRetirementPledgeReady(network: string): Promise<{ txId?: string; destSpk?: string; error?: string }> {
  let p = await kvPledgeStored();
  if (!p || !p.txId) {
    const r = await kvPledgePublish(network);
    if (r.error) return { error: 'Pledge not published: ' + r.error };
    p = await kvPledgeStored();
  }
  if (!p || !p.destSpk) return { error: 'Pledge missing after publish.' };
  try { await kvSweepRebuild(network); } catch {}
  return { txId: p.txId, destSpk: p.destSpk };
}

