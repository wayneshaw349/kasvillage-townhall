// KV_RETIRE_PLEDGE unit test - the retirement canary: pledge record, pre-spent
// intent (never broadcast), early warning before retirement, canary after.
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
  const idSpk = '20' + idPub.slice(2) + 'ac';
  await SS.setItemAsync('kv_private_key', idPriv);
  await SS.setItemAsync('kv_public_key', idPub);
  await SS.setItemAsync('kv_lane_seed', rid());
  await SS.setItemAsync('kv_lane_seed_ok', '1');

  console.log('1. pledge record - the canary rule, signed and chain-stamped');
  const rec = await RP.kvPledgeRecord('mainnet');
  ok('builds', !('error' in rec), (rec as any).error);
  ok('k=pledge, rule KVRP2, says the coins stay forever', rec.record.k === 'pledge' && rec.record.d.rule === 'KVRP2' && /stay here forever/.test(rec.record.d.note));
  ok('names the pledged home (hidden P2SH)', /^aa20[0-9a-f]{64}87$/.test(rec.record.d.destSpk));
  ok('chain-stamped', Number.isInteger(rec.record.ci) && /^[0-9a-f]{64}$/.test(rec.record.cl));
  ok('signature verifies', P.verifyRecord(rec.record) === true);
  const rec2 = await RP.kvPledgeRecord('mainnet');
  ok('pledged home is stable across rebuilds', !('error' in rec2) && rec2.record.d.dest === rec.record.d.dest);
  const tampered = JSON.parse(JSON.stringify(rec.record)); tampered.d.destSpk = 'aa20' + '00'.repeat(32) + '87';
  ok('redirected home breaks the signature', P.verifyRecord(tampered) === false);

  console.log('2. early-warning payloads - owner moves pass, bare-key moves do not');
  const top = await IC.kvChainTop();
  const L = await IC.kvChainReveal();
  const twHex = bytesToHex(new TextEncoder().encode('KVTW1|' + L.ci + '|' + L.cl + '|' + L.cn));
  ok('KVTW1 parses', JSON.stringify(RP.kvTripwireParse(twHex)) === JSON.stringify({ ci: L.ci, cl: L.cl, cn: L.cn }));
  ok('valid link passes', RP.kvOwnerPayloadOk(twHex, idPub, top) === true);
  ok('forged link fails', RP.kvOwnerPayloadOk(bytesToHex(new TextEncoder().encode('KVTW1|' + L.ci + '|' + rid() + '|' + L.cn)), idPub, top) === false);
  ok('empty payload fails', RP.kvOwnerPayloadOk('', idPub, top) === false);
  ok('a signed record by the owner passes', RP.kvOwnerPayloadOk(P.buildPayloadHex(rec.record), idPub, top) === true);
  const otherPriv = rid(); const otherPub = bytesToHex(secp256k1.getPublicKey(hexToBytes(otherPriv), true));
  ok('someone else\'s record does not pass', RP.kvOwnerPayloadOk(P.buildPayloadHex(P.signRecord({ k: 'store', v: 1, o: otherPub, t: Date.now(), d: {} }, otherPriv)), idPub, top) === false);

  console.log('3. pre-spent tx - written intent over the canary, NEVER sent');
  const u1 = { txId: rid(), index: 0, amount: 150_000_000n, spkHex: idSpk };
  const u2 = { txId: rid(), index: 1, amount: 50_000_000n, spkHex: idSpk };
  const b = RP.kvPreSpentBuild([u1, u2], rec.record.d.destSpk, idPriv);
  ok('builds', !('error' in b), (b as any).error);
  const fee = BigInt(b.fee);
  ok('one output -> the pledged home', b.tx.outputs.length === 1 && BigInt(b.tx.outputs[0].amount) === 200_000_000n - fee && b.tx.outputs[0].scriptPublicKey.scriptPublicKey === rec.record.d.destSpk);
  const inputs = [u1, u2].map((u) => ({ txId: hexToBytes(u.txId), index: u.index, sequence: 0n, sigOpCount: 1, scriptVersion: 0, scriptPubKey: hexToBytes(u.spkHex), value: u.amount }));
  const outputs = [{ value: 200_000_000n - fee, scriptVersion: 0, script: hexToBytes(rec.record.d.destSpk) }];
  let sigsOk = true;
  for (let i = 0; i < 2; i++) {
    const sh = R.computeSighash(0, inputs, outputs, i, hexToBytes('0000000000000000000000000000000000000000'), 0n, 0n, true, new Uint8Array(0));
    const ss = String(b.tx.inputs[i].signatureScript);
    if (!schnorr.verify(hexToBytes(ss.slice(2, 130)), sh, hexToBytes(idPub.slice(2)))) sigsOk = false;
  }
  ok('signatures are genuine (real intent, not a mock)', sigsOk);
  ok('the module has NO broadcast or panic-card functions', RP.kvSweepBroadcast === undefined && RP.kvPanicCardHtml === undefined && RP.kvSweepCardBroadcast === undefined);
  let posted = 0;
  mem.set('kv_retire_pledge_v1', JSON.stringify({ record: rec.record, txId: 'f0'.repeat(32), dest: rec.record.d.dest, destSpk: rec.record.d.destSpk, destIndex: rec.destIndex, t: Date.now() }));
  const utxoResp = [u1, u2].map((u) => ({ outpoint: { transactionId: u.txId, index: u.index }, utxoEntry: { amount: u.amount.toString(), scriptPublicKey: { scriptPublicKey: u.spkHex } } }));
  (globalThis as any).fetch = async (url: string, o: any) => {
    if (o && o.method === 'POST') posted++;
    if (/\/utxos$/.test(String(url))) return { ok: true, json: async () => utxoResp } as any;
    return { ok: false, status: 404 } as any;
  };
  const w = await RP.kvPreSpentWrite('mainnet');
  ok('writing the pre-spent tx stores it', !!w.txId && w.totalSompi === '200000000' && !!(await RP.kvPreSpentStored()).tx);
  ok('...and sends NOTHING to the network', posted === 0);
  const ev = JSON.parse(await RP.kvPledgeEvidence());
  ok('evidence copy carries pledge tx, rule, home and the pre-spent tx', ev.kind === 'KV_PLEDGE_EVIDENCE1' && ev.pledgeTx === 'f0'.repeat(32) && /forever/.test(ev.rule) && ev.preSpent.txId === w.txId);

  console.log('4. canary mode (after the pledge) - ANY move is the alarm');
  const pgT = Date.now();
  mem.set('kv_retire_pledge_v1', JSON.stringify({ record: rec.record, txId: 'f0'.repeat(32), dest: rec.record.d.dest, destSpk: rec.record.d.destSpk, destIndex: rec.destIndex, t: pgT }));
  const spendFrom = (id: string, bt: number, outs: string[], payload = '') => ({ transaction_id: id, block_time: bt, payload, inputs: [{ previous_outpoint_address: idAddr }], outputs: outs.map((x) => ({ script_public_key: x })) });
  const before = spendFrom(rid(), pgT - 86_400_000, ['aa20' + '33'.repeat(32) + '87']);
  const pledgeTx = spendFrom('f0'.repeat(32), pgT, [idSpk]);
  const retireTx = spendFrom(rid(), pgT + 500, [idSpk]); await RP.kvKnownSendAdd(retireTx.transaction_id);
  const L2 = await IC.kvChainReveal();
  const linkedThief = spendFrom(rid(), pgT + 1000, ['aa20' + '44'.repeat(32) + '87'], bytesToHex(new TextEncoder().encode('KVTW1|' + L2.ci + '|' + L2.cl + '|' + L2.cn)));
  const homeMove = spendFrom(rid(), pgT + 2000, [rec.record.d.destSpk]);
  const incoming = { transaction_id: rid(), block_time: pgT + 3000, payload: '', inputs: [{ previous_outpoint_address: 'kaspa:other' }], outputs: [{ script_public_key: idSpk }] };
  let feed: any[] = [before, pledgeTx, retireTx, incoming];
  (globalThis as any).fetch = async (url: string) => {
    if (/full-transactions/.test(String(url))) return { ok: true, json: async () => feed } as any;
    if (/\/utxos$/.test(String(url))) return { ok: true, json: async () => utxoResp } as any;
    return { ok: false, status: 404 } as any;
  };
  let tw = await RP.kvTripwireCheck('mainnet');
  ok('quiet canary: own publishes, deposits and older history never alarm', tw.mode === 'canary' && tw.ok === true && tw.alarms.length === 0, JSON.stringify(tw));
  feed = [before, pledgeTx, retireTx, incoming, linkedThief];
  tw = await RP.kvTripwireCheck('mainnet');
  ok('the canary moved -> STOLEN, even with a seed link (no move is legitimate now)', tw.ok === false && tw.alarms.length === 1 && tw.alarms[0].kind === 'stolen');
  feed = [before, pledgeTx, retireTx, homeMove];
  tw = await RP.kvTripwireCheck('mainnet');
  ok('the pre-spent tx itself being sent is reported, not called theft', tw.ok === true && tw.alarms.length === 1 && tw.alarms[0].kind === 'pre-spent-sent');
  const st = await RP.kvPledgeStatus('mainnet');
  ok('status: live, canary balance shown, pre-spent written', st.state === 'live' && st.canaryKas === '2.0000' && st.preSpent === true, JSON.stringify(st));

  console.log('5. early-warning mode (before any pledge) - only unlinked spends alarm');
  mem.delete('kv_retire_pledge_v1');
  const armedAt = Number(mem.get('kv_tripwire_armed_v1'));
  ok('tripwire armed once, on first check', armedAt > 0);
  const oldSpend = spendFrom(rid(), armedAt - 86_400_000, ['aa20' + '55'.repeat(32) + '87']);
  const L3 = await IC.kvChainReveal();
  const mine = spendFrom(rid(), armedAt + 1000, [idSpk], bytesToHex(new TextEncoder().encode('KVTW1|' + L3.ci + '|' + L3.cl + '|' + L3.cn)));
  const bare = spendFrom(rid(), armedAt + 2000, ['aa20' + '66'.repeat(32) + '87']);
  feed = [oldSpend, mine];
  tw = await RP.kvTripwireCheck('mainnet');
  ok('history before arming and linked owner spends stay quiet', tw.mode === 'early-warning' && tw.ok === true && tw.alarms.length === 0);
  feed = [oldSpend, mine, bare];
  tw = await RP.kvTripwireCheck('mainnet');
  ok('a spend without the seed link alarms', tw.ok === false && tw.alarms.length === 1 && tw.alarms[0].kind === 'unlinked');
  await RP.kvKnownSendAdd(bare.transaction_id);
  ok('"This was me" quiets it', (await RP.kvTripwireCheck('mainnet')).ok === true);
  ok('no pledge -> status none (tripwire still reported)', (await RP.kvPledgeStatus('mainnet')).state === 'none');

  console.log('6. KV_BREAK - the owner announces the key broken');
  await new Promise((r) => setTimeout(r, 30)); IC._kvChainResetForTest(); mem.delete('kv_idchain_pins'); await IC.kvChainWarm();
  const t0 = 50_000_000;
  const pre = P.signRecord(await IC.kvChainStamp({ k: 'store', v: 1, o: idPub, t: Date.now(), d: { name: 'before the break' } }, idPub), idPriv);
  IC.kvChainNoteBlockTime(pre, t0); ok('normal record before the break passes (pins the chain)', P.verifyRecord(pre) === true);
  const brk = await RP.kvBreakRecord({ txId: 'ab'.repeat(32), time: t0 + 1000, kind: 'stolen' });
  ok('break notice builds, seed-linked', !('error' in brk) && brk.record.k === 'break' && Number.isInteger(brk.record.ci));
  const fakeBreak = P.signRecord({ k: 'break', v: 1, o: idPub, t: Date.now(), d: { at: t0 + 1000, tx: 'cd'.repeat(32) } }, idPriv);
  IC.kvChainNoteBlockTime(fakeBreak, t0 + 1500);
  ok('a break WITHOUT the seed link (thief with key only) is rejected', P.verifyRecord(fakeBreak) === false && IC.kvChainBroken(idPub) === null);
  IC.kvChainNoteBlockTime(brk.record, t0 + 2000);
  ok('genuine notice accepted; key marked broken from the canary move', P.verifyRecord(brk.record) === true && IC.kvChainBroken(idPub)?.brokenT === t0 + 1000 && IC.kvChainBroken(idPub)?.tx === 'ab'.repeat(32));
  ok('records that landed before the break still pass', P.verifyRecord(pre) === true);
  const post = P.signRecord(await IC.kvChainStamp({ k: 'store', v: 1, o: idPub, t: Date.now(), d: { name: 'after the break' } }, idPub), idPriv);
  IC.kvChainNoteBlockTime(post, t0 + 5000);
  ok('anything the key signs after the break is rejected (even seed-linked)', P.verifyRecord(post) === false);
  const between = P.signRecord(await IC.kvChainStamp({ k: 'store', v: 1, o: idPub, t: Date.now(), d: { name: 'between move and notice' } }, idPub), idPriv);
  IC.kvChainNoteBlockTime(between, t0 + 1200);
  ok('...including what landed between the canary move and the notice', P.verifyRecord(between) === false);
  const future = await RP.kvBreakRecord({ txId: 'ef'.repeat(32), time: t0 + 99_000_000, kind: 'stolen' });
  IC.kvChainNoteBlockTime(future.record, t0 + 6000); P.verifyRecord(future.record);
  ok('a later notice cannot push the break date forward (earliest wins)', IC.kvChainBroken(idPub)?.brokenT === t0 + 1000);
  ok('systemic counter sees it', IC.kvChainBrokenCount() >= 1);

  console.log('7. KV_BREAK_CHECK - rule out the innocent explanations before announcing');
  const pg7 = Date.now();
  mem.set('kv_retire_pledge_v1', JSON.stringify({ record: rec.record, txId: 'f7'.repeat(32), dest: rec.record.d.dest, destSpk: rec.record.d.destSpk, destIndex: rec.destIndex, t: pg7 }));
  const HL7 = require('./kv_home_lane');
  const ownHome = await HL7.kvReserveChange('mainnet'); // one of this wallet's own hidden homes
  const out = (spk: string, amt: bigint, addr = '') => ({ script_public_key: spk, amount: amt.toString(), script_public_key_address: addr });
  const mv = (bt: number, outs: any[], payload = '') => ({ transaction_id: rid(), block_time: bt, payload, inputs: [{ previous_outpoint_address: idAddr, previous_outpoint_amount: '200000000' }], outputs: outs });
  let feed7: any[] = [];
  let left7 = utxoResp;
  (globalThis as any).fetch = async (url: string) => {
    if (/full-transactions/.test(String(url))) return { ok: true, json: async () => feed7 } as any;
    if (/\/utxos$/.test(String(url))) return { ok: true, json: async () => left7 } as any;
    return { ok: false, status: 404 } as any;
  };
  feed7 = [];
  ok('quiet: nothing moved', (await RP.kvBreakCheck('mainnet')).verdict === 'quiet');
  feed7 = [mv(pg7 + 1000, [out(rec.record.d.destSpk, 199_990_000n)])];
  ok('only to the pledged home -> pledged-home, nothing announced', (await RP.kvBreakCheck('mainnet')).verdict === 'pledged-home');
  feed7 = [mv(pg7 + 1000, [out(ownHome.spkHex, 199_990_000n, ownHome.address)])];
  const ff = await RP.kvBreakCheck('mainnet');
  ok('every coin stayed in your own wallet -> false flag', ff.verdict === 'false-flag' && ff.lostSompi === '0', JSON.stringify(ff));
  const theft = mv(pg7 + 2000, [out('aa20' + '99'.repeat(32) + '87', 150_000_000n, 'kaspa:thief'), out(ownHome.spkHex, 49_990_000n, ownHome.address)]);
  feed7 = [theft];
  left7 = [];
  const br = await RP.kvBreakCheck('mainnet');
  ok('coins left to a stranger -> broken, with the amounts', br.verdict === 'broken' && br.lostSompi === '150000000' && br.keptSompi === '49990000' && br.stillThereSompi === '0' && br.alarm?.txId === theft.transaction_id, JSON.stringify(br));
  ok('destination named', (br.destinations || []).includes('kaspa:thief'));
  await RP.kvKnownSendAdd(theft.transaction_id);
  ok('marked "This was me" -> no longer broken', (await RP.kvBreakCheck('mainnet')).verdict !== 'broken');
  (globalThis as any).fetch = async () => ({ ok: false, status: 503 }) as any;
  ok('chain unreachable -> unknown, nothing decided', (await RP.kvBreakCheck('mainnet')).verdict === 'unknown');

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  if (fail) process.exit(1);
})();
