// KV_RETIRE_PLEDGE unit test - pledge record, tripwire payloads, pre-signed sweep.
// run: npx -y tsx _test_retire_pledge.ts
import { schnorr, secp256k1 } from '@noble/curves/secp256k1';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils';

(globalThis as any).__DEV__ = false;
const mem = new Map<string, string>();
const AS = { getItem: async (k: string) => (mem.has(k) ? mem.get(k)! : null), setItem: async (k: string, v: string) => { mem.set(k, v); }, removeItem: async (k: string) => { mem.delete(k); } };
const Module = require('module');
const _load = Module._load;
Module._load = function (request: string, ...args: any[]) {
  if (request === '@react-native-async-storage/async-storage') return { __esModule: true, default: AS, ...AS };
  if (request === 'expo/fetch') return {};
  return _load.call(this, request, ...args);
};
const _orig = Module._resolveFilename;
Module._resolveFilename = function (request: string, ...args: any[]) {
  if (request === 'expo-secure-store' || request === 'expo-crypto' || request === 'react-native') return _orig.call(this, './_test_stubs/' + request + '.js', ...args);
  if (/^expo-|^@react-native-async-storage/.test(request)) return _orig.call(this, './_test_stubs/generic.js', ...args);
  return _orig.call(this, request, ...args);
};
const SS = require('expo-secure-store');
const RP = require('./kv_retire_pledge');
const R = require('./kaspa_rest_tx');
const P = require('./kaspa_payload');
const IC = require('./kv_id_chain');
const { kaspaAddressFromXOnly } = require('./wallet_registration_v2');

let pass = 0, fail = 0;
const ok = (n: string, c: boolean, x = '') => { if (c) { pass++; console.log('  ok  ' + n); } else { fail++; console.log('  FAIL ' + n + (x ? ' - ' + x : '')); } };
const rid = () => bytesToHex((secp256k1 as any).utils.randomPrivateKey());

(async () => {
  const idPriv = rid();
  const idPub = bytesToHex(secp256k1.getPublicKey(hexToBytes(idPriv), true));
  const idAddr = kaspaAddressFromXOnly(hexToBytes(idPub.slice(2)), 'kaspa');
  await SS.setItemAsync('kv_private_key', idPriv);
  await SS.setItemAsync('kv_public_key', idPub);
  await SS.setItemAsync('kv_lane_seed', rid());
  await SS.setItemAsync('kv_lane_seed_ok', '1');

  console.log('1. pledge record - signed, chain-stamped, names the hidden destination');
  const rec = await RP.kvPledgeRecord('mainnet');
  ok('builds', !('error' in rec), (rec as any).error);
  ok('k=pledge, rule KVRP1', rec.record.k === 'pledge' && rec.record.d.rule === 'KVRP1');
  ok('destination is a hidden home (P2SH spk, kaspa: address)', /^aa20[0-9a-f]{64}87$/.test(rec.record.d.destSpk) && String(rec.record.d.dest).startsWith('kaspa:'));
  ok('chain-stamped (ci/cl/cn inside the signed bytes)', Number.isInteger(rec.record.ci) && /^[0-9a-f]{64}$/.test(rec.record.cl));
  ok('signature verifies as a normal record', P.verifyRecord(rec.record) === true);
  const rec2 = await RP.kvPledgeRecord('mainnet');
  ok('destination is stable across rebuilds', !('error' in rec2) && rec2.record.d.dest === rec.record.d.dest);
  const tampered = JSON.parse(JSON.stringify(rec.record)); tampered.d.destSpk = 'aa20' + '00'.repeat(32) + '87';
  ok('redirected destination breaks the signature', P.verifyRecord(tampered) === false);

  console.log('2. tripwire payloads - owner moves pass, bare-key moves do not');
  const top = await IC.kvChainTop();
  const L = await IC.kvChainReveal();
  const twHex = bytesToHex(new TextEncoder().encode('KVTW1|' + L.ci + '|' + L.cl + '|' + L.cn));
  ok('KVTW1 parses', JSON.stringify(RP.kvTripwireParse(twHex)) === JSON.stringify({ ci: L.ci, cl: L.cl, cn: L.cn }));
  ok('valid link passes', RP.kvOwnerPayloadOk(twHex, idPub, top) === true);
  const badHex = bytesToHex(new TextEncoder().encode('KVTW1|' + L.ci + '|' + rid() + '|' + L.cn));
  ok('forged link fails', RP.kvOwnerPayloadOk(badHex, idPub, top) === false);
  ok('empty payload fails', RP.kvOwnerPayloadOk('', idPub, top) === false);
  const pledgePayload = P.buildPayloadHex(rec.record);
  ok('a signed record by the owner passes (anchors, publishes, the pledge itself)', RP.kvOwnerPayloadOk(pledgePayload, idPub, top) === true);
  const otherPriv = rid(); const otherPub = bytesToHex(secp256k1.getPublicKey(hexToBytes(otherPriv), true));
  const foreign = P.signRecord({ k: 'store', v: 1, o: otherPub, t: Date.now(), d: {} }, otherPriv);
  ok('someone else\'s record does not pass', RP.kvOwnerPayloadOk(P.buildPayloadHex(foreign), idPub, top) === false);

  console.log('3. pre-signed sweep - every exposed coin to the pledged home, verifiable signatures');
  const u1 = { txId: rid(), index: 0, amount: 150_000_000n, spkHex: '20' + idPub.slice(2) + 'ac' };
  const u2 = { txId: rid(), index: 1, amount: 50_000_000n, spkHex: '20' + idPub.slice(2) + 'ac' };
  const b = RP.kvSweepBuild([u1, u2], rec.record.d.destSpk, idPriv);
  ok('builds', !('error' in b), (b as any).error);
  const fee = BigInt(b.fee);
  ok('one output = total - fee -> destination', b.tx.outputs.length === 1 && BigInt(b.tx.outputs[0].amount) === 200_000_000n - fee && b.tx.outputs[0].scriptPublicKey.scriptPublicKey === rec.record.d.destSpk);
  ok('fee is tiny and sane', fee > 0n && fee < 100_000n);
  ok('txid predicted', /^[0-9a-f]{64}$/.test(b.txId));
  // re-derive each sighash and check the embedded schnorr signatures
  const inputs = [u1, u2].map((u) => ({ txId: hexToBytes(u.txId), index: u.index, sequence: 0n, sigOpCount: 1, scriptVersion: 0, scriptPubKey: hexToBytes(u.spkHex), value: u.amount }));
  const outputs = [{ value: 200_000_000n - fee, scriptVersion: 0, script: hexToBytes(rec.record.d.destSpk) }];
  const subnet = hexToBytes('0000000000000000000000000000000000000000');
  let sigsOk = true;
  for (let i = 0; i < 2; i++) {
    const sh = R.computeSighash(0, inputs, outputs, i, subnet, 0n, 0n, true, new Uint8Array(0));
    const ss = String(b.tx.inputs[i].signatureScript);
    if (!(ss.startsWith('41') && ss.endsWith('01'))) sigsOk = false;
    else if (!schnorr.verify(hexToBytes(ss.slice(2, 130)), sh, hexToBytes(idPub.slice(2)))) sigsOk = false;
  }
  ok('both input signatures verify against the real sighash (broadcastable with no key)', sigsOk);
  ok('dust-only coins refuse to build', 'error' in RP.kvSweepBuild([{ ...u1, amount: 5000n }], rec.record.d.destSpk, idPriv));

  console.log('4. sweep storage - rebuild on change, stable when unchanged');
  mem.set('kv_retire_pledge_v1', JSON.stringify({ record: rec.record, txId: rid(), dest: rec.record.d.dest, destSpk: rec.record.d.destSpk, destIndex: rec.destIndex, t: Date.now() }));
  let utxoResp: any[] = [u1, u2].map((u) => ({ outpoint: { transactionId: u.txId, index: u.index }, utxoEntry: { amount: u.amount.toString(), scriptPublicKey: { scriptPublicKey: u.spkHex } } }));
  (globalThis as any).fetch = async (url: string) => {
    if (/\/utxos$/.test(String(url))) return { ok: true, json: async () => utxoResp } as any;
    return { ok: false, status: 404, text: async () => 'nf', json: async () => ({}) } as any;
  };
  const r1 = await RP.kvSweepRebuild('mainnet');
  ok('rebuild stores a sweep for the live coins', !!r1.txId && r1.totalSompi === '200000000');
  const r2 = await RP.kvSweepRebuild('mainnet');
  ok('same coins -> unchanged', r2.unchanged === true && r2.txId === r1.txId);
  utxoResp = [utxoResp[0]];
  const r3 = await RP.kvSweepRebuild('mainnet');
  ok('coins changed -> new sweep', !!r3.txId && r3.txId !== r1.txId);
  utxoResp = [];
  const r4 = await RP.kvSweepRebuild('mainnet');
  ok('nothing exposed -> sweep stands down', r4.empty === true);
  ok('export is null when empty', (await RP.kvSweepExport()) === null);
  utxoResp = [{ outpoint: { transactionId: u1.txId, index: 0 }, utxoEntry: { amount: u1.amount.toString(), scriptPublicKey: { scriptPublicKey: u1.spkHex } } }];
  await RP.kvSweepRebuild('mainnet');
  const exp = await RP.kvSweepExport();
  ok('export carries the ready-to-POST transaction', !!exp && JSON.parse(exp).kind === 'KV_SWEEP1' && !!JSON.parse(exp).transaction);

  console.log('5. tripwire scan - own sends quiet, stamped spends quiet, bare-key spends alarm');
  const pgT = Date.now();
  mem.set('kv_retire_pledge_v1', JSON.stringify({ record: rec.record, txId: 'f0'.repeat(32), dest: rec.record.d.dest, destSpk: rec.record.d.destSpk, destIndex: rec.destIndex, t: pgT }));
  const oldHistory = { transaction_id: rid(), block_time: pgT - 86_400_000, payload: '', inputs: [{ previous_outpoint_address: idAddr }] }; // a spend from last year
  const mySpend = { transaction_id: rid(), block_time: pgT + 1000, payload: '', inputs: [{ previous_outpoint_address: idAddr }] };
  await RP.kvKnownSendAdd(mySpend.transaction_id);
  const L2 = await IC.kvChainReveal();
  const stamped = { transaction_id: rid(), block_time: pgT + 2000, payload: bytesToHex(new TextEncoder().encode('KVTW1|' + L2.ci + '|' + L2.cl + '|' + L2.cn)), inputs: [{ previous_outpoint_address: idAddr }] };
  const thief = { transaction_id: rid(), block_time: pgT + 3000, payload: '', inputs: [{ previous_outpoint_address: idAddr }] };
  const incoming = { transaction_id: rid(), block_time: pgT + 4000, payload: '', inputs: [{ previous_outpoint_address: 'kaspa:other' }] };
  (globalThis as any).fetch = async (url: string) => {
    if (/full-transactions/.test(String(url))) return { ok: true, json: async () => [oldHistory, mySpend, stamped, thief, incoming] } as any;
    if (/\/utxos$/.test(String(url))) return { ok: true, json: async () => utxoResp } as any;
    return { ok: false, status: 404 } as any;
  };
  const tw = await RP.kvTripwireCheck('mainnet');
  ok('exactly the bare-key spend alarms', tw.ok === false && tw.alarms.length === 1 && tw.alarms[0].txId === thief.transaction_id, JSON.stringify(tw));
  ok('incoming payments are not spends, and history from BEFORE the pledge is never judged (3 checked)', tw.checked === 3 && !tw.alarms.some((a: any) => a.txId === oldHistory.transaction_id));
  await RP.kvKnownSendAdd(thief.transaction_id); // "this was me"
  const tw2 = await RP.kvTripwireCheck('mainnet');
  ok('dismissed -> quiet', tw2.ok === true && tw2.alarms.length === 0);

  console.log('6. status rollup');
  const st = await RP.kvPledgeStatus('mainnet');
  ok('live, sweep ready, tripwire ok', st.state === 'live' && st.sweep?.ready === true && st.tripwire?.ok === true, JSON.stringify(st));
  mem.delete('kv_retire_pledge_v1');
  ok('no pledge -> state none', (await RP.kvPledgeStatus('mainnet')).state === 'none');

  console.log('7. panic card - paper copy of the sweep, rebuilds the exact signed tx');
  mem.set('kv_retire_pledge_v1', JSON.stringify({ record: rec.record, txId: rid(), dest: rec.record.d.dest, destSpk: rec.record.d.destSpk, destIndex: rec.destIndex, t: Date.now() }));
  utxoResp = [u1, u2].map((u) => ({ outpoint: { transactionId: u.txId, index: u.index }, utxoEntry: { amount: u.amount.toString(), scriptPublicKey: { scriptPublicKey: u.spkHex } } }));
  (globalThis as any).fetch = async (url: string) => (/\/utxos$/.test(String(url)) ? { ok: true, json: async () => utxoResp } : { ok: false, status: 404 }) as any;
  await RP.kvSweepRebuild('mainnet');
  const sw = await RP.kvSweepStored();
  const code = RP.kvSweepCardEncode(sw, 'mainnet');
  ok('encodes compactly', !!code && code.startsWith('KVSW1|m|') && code.length < 700, String(code && code.length));
  const dec = RP.kvSweepCardDecode(code);
  ok('decodes to the identical txid', !('error' in dec) && dec.txId === sw.txId);
  ok('decoded tx is byte-identical to the stored one', JSON.stringify(dec.tx) === JSON.stringify(sw.tx));
  ok('refuses a card that does not pay a hidden home', 'error' in RP.kvSweepCardDecode(code.replace(rec.record.d.destSpk, '20' + idPub.slice(2) + 'ac')));
  ok('refuses damaged cards', 'error' in RP.kvSweepCardDecode(code.slice(0, -5)) && 'error' in RP.kvSweepCardDecode('hello'));
  const html = await RP.kvPanicCardHtml();
  ok('prints (two copies, QR, not-a-secret warning)', !!html.html && (html.html.match(/panic card/g) || []).length >= 2 && html.html.includes('<svg') && html.html.includes('Not a secret'));
  let posted: any = null;
  (globalThis as any).fetch = async (url: string, o: any) => { if (/\/transactions$/.test(String(url))) { posted = JSON.parse(o.body); return { ok: true, json: async () => ({ transactionId: dec.txId }) } as any; } return { ok: false, status: 404 } as any; };
  const bc = await RP.kvSweepCardBroadcast(code);
  ok('broadcast posts the rebuilt tx with no key', bc.txId === dec.txId && JSON.stringify(posted.transaction) === JSON.stringify(sw.tx));
  (globalThis as any).fetch = async () => ({ ok: false, status: 400, text: async () => 'transaction input already spent' }) as any;
  const stale = await RP.kvSweepCardBroadcast(code);
  ok('a stale card says the coins already moved', stale.spentAlready === true && /out of date/.test(String(stale.error)));
  const many = { ...sw, tx: { ...sw.tx, inputs: Array(7).fill(sw.tx.inputs[0]) } };
  ok('more than 6 coins -> no card (merge first)', RP.kvSweepCardEncode(many, 'mainnet') === null);

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  if (fail) process.exit(1);
})();
