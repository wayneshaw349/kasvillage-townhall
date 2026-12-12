// KV_HOME_LANE unit test - the hot wallet's money behind hashes.
// run: npx -y tsx _test_home_lane.ts
import { schnorr, secp256k1 } from '@noble/curves/secp256k1';
import { blake2b } from '@noble/hashes/blake2b';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils';

(globalThis as any).__DEV__ = false;
const Module = require('module');
const _orig = Module._resolveFilename;
Module._resolveFilename = function (request: string, ...args: any[]) {
  if (request === 'expo-secure-store' || request === 'expo-crypto' || request === 'react-native') return _orig.call(this, './_test_stubs/' + request + '.js', ...args);
  if (/^expo-|^@react-native-async-storage/.test(request)) return _orig.call(this, './_test_stubs/generic.js', ...args);
  return _orig.call(this, request, ...args);
};
const SS = require('expo-secure-store');
const HL = require('./kv_home_lane');
const C = require('./canonical_agreement_steps');
const { sqP2shScript, sqP2shAddress } = require('./kv_savings_core');
const { kvAddressValid } = require('./kaspa_rest_tx');
const { kaspaAddressFromXOnly } = require('./wallet_registration_v2');

let pass = 0, fail = 0;
const ok = (n: string, c: boolean, x = '') => { if (c) { pass++; console.log('  ok  ' + n); } else { fail++; console.log('  FAIL ' + n + (x ? ' - ' + x : '')); } };

(async () => {
const idPriv = bytesToHex((secp256k1 as any).utils.randomPrivateKey());
const idXonly = bytesToHex(schnorr.getPublicKey(hexToBytes(idPriv)));
const idAddr = kaspaAddressFromXOnly(hexToBytes(idXonly), 'kaspa');
await SS.setItemAsync('kv_private_key', idPriv);
// pre-seed counters so kvWalletFor's restore rescan (network reads) never fires in tests
await SS.setItemAsync('kv_home_counter', '0');
await SS.setItemAsync('kv_home_set', '[]');

console.log('1. lane derivation');
const h0 = HL.deriveLaneKey(idPriv, 'home', 0, 'mainnet');
const h0b = HL.deriveLaneKey(idPriv, 'home', 0, 'mainnet');
const h1 = HL.deriveLaneKey(idPriv, 'home', 1, 'mainnet');
const r0 = HL.deriveLaneKey(idPriv, 'recv', 0, 'mainnet');
ok('deterministic', h0.privateKeyHex === h0b.privateKeyHex && h0.address === h0b.address);
ok('indices and lanes give distinct keys', h0.privateKeyHex !== h1.privateKeyHex && h0.privateKeyHex !== r0.privateKeyHex);
ok('lane key is not the identity key (one-way child)', h0.privateKeyHex !== idPriv && h0.xonlyPubkeyHex !== idXonly);
ok('addresses are hashed + valid', h0.address.startsWith('kaspa:p') && kvAddressValid(h0.address) && r0.address.startsWith('kaspa:p'));
ok('address/spk match the shared recipe', h0.address === sqP2shAddress(h0.xonlyPubkeyHex, 'mainnet') && h0.spkHex === sqP2shScript(h0.xonlyPubkeyHex));
ok('testnet form', HL.deriveLaneKey(idPriv, 'home', 0, 'testnet-10').address.startsWith('kaspatest:p'));

console.log('2. receive address + change reservation');
const recv = await HL.kvRecvAddress('mainnet');
ok('recv address is recv#0', recv === r0.address);
const recv2 = await HL.kvRecvAddress('mainnet', true);
ok('fresh address rotates to recv#1', recv2 === HL.deriveLaneKey(idPriv, 'recv', 1, 'mainnet').address && recv2 !== recv);
const c0 = await HL.kvReserveChange('mainnet');
const c1 = await HL.kvReserveChange('mainnet');
ok('change reserves advance: home#0 then home#1', c0.index === 0 && c1.index === 1 && c0.address === h0.address);
ok('counter persisted before use', (await SS.getItemAsync('kv_home_counter')) === '2');
const setJson = JSON.parse(await SS.getItemAsync('kv_home_set'));
ok('possibly-funded set tracks reserves + recv', setJson.some((e: any) => e.l === 'home' && e.i === 0) && setJson.some((e: any) => e.l === 'recv' && e.i === 1));

console.log('3. wallet-mode detection');
const lane = await HL.kvWalletFor(idAddr, idPriv, 'mainnet');
ok('identity sender detected', !!lane && lane.laneKeys.length >= 3);
ok('lane set covers reserved homes + current recv', !!lane && lane.addrSet.has(h0.address) && lane.addrSet.has(h1.address) && lane.addrSet.has(recv2));
const stranger = bytesToHex((secp256k1 as any).utils.randomPrivateKey());
ok('foreign key -> null (store slots, slips, vaults untouched)', (await HL.kvWalletFor(idAddr, stranger, 'mainnet')) === null);
ok('foreign address -> null', (await HL.kvWalletFor(sqP2shAddress(idXonly, 'mainnet'), idPriv, 'mainnet')) === null);

console.log('4. mixed-input signing round (identity classic + two hashed lanes)');
const outPriv = (secp256k1 as any).utils.randomPrivateKey();
const ins = [
  { txId: 'a'.repeat(64), index: 0, value: 300000000n, scriptPubKey: '20' + idXonly + 'ac' },
  { txId: 'b'.repeat(64), index: 1, value: 200000000n, scriptPubKey: h0.spkHex },
  { txId: 'c'.repeat(64), index: 0, value: 100000000n, scriptPubKey: r0.spkHex },
];
const outs = [
  { value: 250000000n, script: C.p2pkScript(bytesToHex(schnorr.getPublicKey(outPriv))) },
  { value: 349990000n, script: h1.spkHex }, // change hides at fresh home#1
];
const spkKey = new Map<string, { priv: Uint8Array; redeem: string | null }>();
spkKey.set('20' + idXonly + 'ac', { priv: hexToBytes(idPriv), redeem: null });
for (const lk of [h0, r0]) spkKey.set(lk.spkHex, { priv: hexToBytes(lk.privateKeyHex), redeem: '20' + lk.xonlyPubkeyHex + 'ac' });
let allGood = true, lens: number[] = [];
for (let i = 0; i < ins.length; i++) {
  const sighash = C.computeSighash(ins, outs, i);
  const k = spkKey.get(ins[i].scriptPubKey)!;
  const sig = schnorr.sign(sighash, k.priv);
  const xo = bytesToHex(schnorr.getPublicKey(k.priv));
  if (!schnorr.verify(sig, sighash, hexToBytes(xo))) allGood = false;
  const script = k.redeem
    ? new Uint8Array([65, ...sig, 1, 34, ...hexToBytes(k.redeem)])
    : new Uint8Array([65, ...sig, 1]);
  lens.push(script.length);
  if (k.redeem) {
    const spk = 'aa20' + bytesToHex(blake2b(script.slice(67), { dkLen: 32 })) + '87';
    if (spk !== ins[i].scriptPubKey) allGood = false;
  }
}
ok('every input signs with its own key and verifies', allGood);
ok('script lengths: classic 66, hashed 101', lens[0] === 66 && lens[1] === 101 && lens[2] === 101);
ok('float rule: 2 KAS', HL.KV_FLOAT_SOMPI === 200000000n);

console.log('5. balance + rescan with mocked chain');
const funded = new Map<string, string>([[h0.address, '150000000'], [recv2, '50000000']]);
const realFetch = (globalThis as any).fetch;
(globalThis as any).fetch = async (url: string) => {
  const m = String(url).match(/addresses\/([^/]+)\/balance/);
  if (m) return { ok: true, json: async () => ({ balance: funded.get(decodeURIComponent(m[1])) || '0' }) } as any;
  return { ok: false, json: async () => ({}) } as any;
};
try {
  ok('lane extra sums only the lanes', (await HL.kvLaneExtraSompi('mainnet')) === 200000000n);
  await SS.deleteItemAsync('kv_home_set'); await SS.setItemAsync('kv_home_counter', '0'); await SS.setItemAsync('kv_recv_counter', '0');
  const rs = await HL.kvHomeRescan('mainnet', 12);
  ok('rescan finds the funded lanes', rs.found === 2);
  ok('rescan pushes counters past what it found', parseInt(await SS.getItemAsync('kv_home_counter'), 10) >= 1 && parseInt(await SS.getItemAsync('kv_recv_counter'), 10) >= 1);
  const set2 = JSON.parse(await SS.getItemAsync('kv_home_set'));
  ok('rescan rebuilds the funded set', set2.some((e: any) => e.l === 'home' && e.i === 0 && e.f === 1) && set2.some((e: any) => e.l === 'recv' && e.i === 1 && e.f === 1));
} finally { (globalThis as any).fetch = realFetch; }

console.log('6. KV_LANE_HISTORY - whole-wallet history merge');
await SS.setItemAsync('kv_home_counter', '2'); await SS.setItemAsync('kv_recv_counter', '1');
const hist = await HL.kvWalletHistoryAddrs('mainnet');
ok('history covers reserved homes + shown receive addresses', hist.includes(h0.address) && hist.includes(h1.address) && hist.includes(r0.address) && hist.includes(recv2));
const disp = await HL.kvLaneKeysForDisplay('mainnet');
ok('display keys carry address + script only (no private keys)', disp.length > 0 && disp.every((d: any) => d.address && d.spkHex && !('privateKeyHex' in d)));
const T = (id: string, t: number, ins: string[], outs: string[]) => ({ transaction_id: id, block_time: t, inputs: ins.map((a) => ({ previous_outpoint_address: a, previous_outpoint_amount: 100 })), outputs: outs.map((a) => ({ script_public_key_address: a, amount: 90 })) });
const chain: Record<string, any[]> = {
  [idAddr]: [T('aa', 3, [idAddr], ['kaspa:qstranger', h0.address]), T('bb', 1, ['kaspa:qpayer'], [idAddr])],
  [h0.address]: [T('aa', 3, [idAddr], ['kaspa:qstranger', h0.address])],
  [recv2]: [T('cc', 2, ['kaspa:qpayer'], [recv2])],
};
(globalThis as any).fetch = async (url: string) => {
  const m = String(url).match(/addresses\/([^/]+)\/full-transactions/);
  if (m) return { ok: true, json: async () => chain[decodeURIComponent(m[1])] || [] } as any;
  return { ok: false, json: async () => ({}) } as any;
};
try {
  const w = await HL.kvFetchWalletTxs(idAddr, 'mainnet', 50);
  ok('merged + de-duplicated (aa once)', w.txs.length === 3 && w.txs.filter((t: any) => t.transaction_id === 'aa').length === 1);
  ok('newest first', w.txs[0].transaction_id === 'aa' && w.txs[2].transaction_id === 'bb');
  ok('a receive at a hidden address is in the history', w.txs.some((t: any) => t.transaction_id === 'cc'));
  ok('mine = public + hidden addresses', w.mine.has(idAddr) && w.mine.has(h0.address) && w.mine.has(recv2) && !w.mine.has('kaspa:qstranger'));
  const strangerAddr = kaspaAddressFromXOnly(hexToBytes(bytesToHex(schnorr.getPublicKey((secp256k1 as any).utils.randomPrivateKey()))), 'kaspa');
  const w2 = await HL.kvFetchWalletTxs(strangerAddr, 'mainnet', 50);
  ok('someone else\'s address never pulls in this phone\'s lanes', w2.mine.size === 1);
} finally { (globalThis as any).fetch = realFetch; }

console.log('7. AUDIT 2026-12-07 - no burned indices');
await SS.setItemAsync('kv_home_counter', '5');
const pk1 = await HL.kvPeekChange('mainnet'); const pk2 = await HL.kvPeekChange('mainnet');
ok('peek does not consume (cancelled previews leave no gap)', pk1.index === 5 && pk2.index === 5 && (await SS.getItemAsync('kv_home_counter')) === '5');
await HL.kvCommitChange(5);
ok('commit consumes exactly that index', (await SS.getItemAsync('kv_home_counter')) === '6');
await HL.kvCommitChange(2);
ok('commit never moves the counter backwards', (await SS.getItemAsync('kv_home_counter')) === '6');
ok('recovery scan gap widened to 20', HL.KV_SCAN_GAP === 20);
await SS.setItemAsync('kv_recv_counter', '3');
const r3 = HL.deriveLaneKey(idPriv, 'recv', 3, 'mainnet').address;
(globalThis as any).fetch = async (url: string) => ({ ok: true, json: async () => ({ total: /transactions-count/.test(String(url)) ? 0 : 0 }) });
ok('Fresh on an UNUSED address keeps it (no burned index)', (await HL.kvRecvAddress('mainnet', true)) === r3 && (await SS.getItemAsync('kv_recv_counter')) === '3');
(globalThis as any).fetch = async () => ({ ok: true, json: async () => ({ total: 2 }) });
ok('Fresh on a USED address rotates', (await HL.kvRecvAddress('mainnet', true)) === HL.deriveLaneKey(idPriv, 'recv', 4, 'mainnet').address);
(globalThis as any).fetch = realFetch;

console.log('8. KV_LANE_SEED - identity shows WHO, the seed decides WHERE the money is');
// before any seed: status none, lanes derive from the identity key (gen 1)
ok('status starts none', (await HL.kvLaneSeedStatus()) === 'none');
const sc1 = await HL.kvLaneSeedCreate();
ok('create returns a KVLS1 card QR', !('error' in sc1) && /^KVLS1\|[0-9a-f]{64}\|[0-9a-f]{8}$/.test(sc1.qr));
const sc2 = await HL.kvLaneSeedCreate();
ok('create is idempotent (never a second seed)', !('error' in sc2) && sc2.qr === sc1.qr);
ok('printed but unverified -> NOT active', (await HL.kvLaneSeedStatus()) === 'unverified');
const seedHex = sc1.qr.split('|')[1];
const preRecv = await HL.kvRecvAddress('mainnet');
ok('unverified seed changes nothing (still identity-derived)', preRecv === HL.deriveLaneKey(idPriv, 'recv', parseInt(await SS.getItemAsync('kv_recv_counter'), 10) || 0, 'mainnet').address);
// damaged + tampered cards refused
const badChk = 'KVLS1|' + seedHex + '|00000000';
ok('checksum failure refused', (await HL.kvLaneSeedScan(badChk, 'mainnet')).error !== undefined);
ok('still unverified after bad card', (await HL.kvLaneSeedStatus()) === 'unverified');
// activation by scanning the real card
const act = await HL.kvLaneSeedScan(sc1.qr, 'mainnet');
ok('scanning the printed card activates', act.activated === true && (await HL.kvLaneSeedStatus()) === 'active');
// gen 2: new addresses derive from the SEED, not the identity key
const r2 = await HL.kvRecvAddress('mainnet');
const want2 = HL.deriveLaneKey(seedHex, 'recv', 0, 'mainnet', 2);
ok('receive now derives from the seed (gen 2, index 0)', r2 === want2.address && r2 !== preRecv);
ok('gen-2 address differs from identity-derived index 0', r2 !== HL.deriveLaneKey(idPriv, 'recv', 0, 'mainnet').address);
const spk2 = await HL.kvPeekChange('mainnet');
ok('change peeks from the seed root at its own counter', spk2.gen === 2 && spk2.index === 0 && spk2.privateKeyHex === HL.deriveLaneKey(seedHex, 'home', 0, 'mainnet', 2).privateKeyHex);
await HL.kvCommitChange(spk2.index);
ok('gen-2 commit advances the gen-2 counter only', (await SS.getItemAsync('kv_home_counter2')) === '1' && (await SS.getItemAsync('kv_home_counter')) === '6');
// legacy coins stay visible: wallet gathers BOTH generations
const lane2 = await HL.kvWalletFor(idAddr, idPriv, 'mainnet');
ok('wallet mode carries legacy + seed addresses together', !!lane2 && lane2.addrSet.has(h0.address) && lane2.addrSet.has(r2) && lane2.addrSet.has(want2.address));
const hist2 = await HL.kvWalletHistoryAddrs('mainnet');
ok('history covers both generations', hist2.includes(h0.address) && hist2.includes(r2));
// a DIFFERENT seed can never replace this one
const otherSeed = bytesToHex((secp256k1 as any).utils.randomPrivateKey());
const otherQr = 'KVLS1|' + otherSeed + '|' + bytesToHex(require('@noble/hashes/sha256').sha256(new TextEncoder().encode('KVLS1|' + otherSeed))).slice(0, 8);
const sw = await HL.kvLaneSeedScan(otherQr, 'mainnet');
ok('a different seed is refused (never overwrite)', sw.error !== undefined && /DIFFERENT/.test(sw.error));
ok('original seed untouched', (await SS.getItemAsync('kv_lane_seed')) === seedHex);
ok('re-scan of the right card says already active', (await HL.kvLaneSeedScan(sc1.qr, 'mainnet')).already === true);
// restore on a fresh phone: identity only -> gen 1; scanning the card imports + rescans
await SS.deleteItemAsync('kv_lane_seed'); await SS.deleteItemAsync('kv_lane_seed_ok');
ok('wiped phone: status none again', (await HL.kvLaneSeedStatus()) === 'none');
const funded2 = new Map<string, string>([[want2.address, '700000000']]);
(globalThis as any).fetch = async (url: string) => {
  const m2 = String(url).match(/addresses\/([^/]+)\/balance/);
  if (m2) return { ok: true, json: async () => ({ balance: funded2.get(decodeURIComponent(m2[1])) || '0' }) } as any;
  return { ok: true, json: async () => ({ total: 0 }) } as any;
};
try {
  const imp = await HL.kvLaneSeedScan(sc1.qr, 'mainnet');
  ok('scanning the card on a restored phone imports + activates', imp.imported === true && (await HL.kvLaneSeedStatus()) === 'active');
  ok('import rescan found the seed coins', ((await HL.kvLaneExtraSompi('mainnet'))) >= 700000000n);
} finally { (globalThis as any).fetch = realFetch; }

console.log('9. KVSQ3 sexit lane - reserve, watch, restore');
// (seed from section 8 is active again after the import test)
ok('sexit reserve needs the seed', (await (async () => { await SS.deleteItemAsync('kv_lane_seed_ok'); const r = await HL.kvReserveSlipExits(2, 'mainnet'); await SS.setItemAsync('kv_lane_seed_ok', '1'); return r; })()) === null);
await SS.setItemAsync('kv_sexit_counter', '0');
const sx = await HL.kvReserveSlipExits(3, 'mainnet');
ok('reserves 3 sexit homes, counter persisted BEFORE return', !!sx && sx.keys.length === 3 && (await SS.getItemAsync('kv_sexit_counter')) === '3');
ok('sexit keys: gen 2, own lane, distinct, hidden addresses', sx.keys.every((k: any, i: number) => k.gen === 2 && k.lane === 'sexit' && k.index === i && k.address.startsWith('kaspa:p')) && new Set(sx.keys.map((k: any) => k.privateKeyHex)).size === 3);
const seedNow = await SS.getItemAsync('kv_lane_seed');
ok('sexit lane is domain-separated from home/recv', sx.keys[0].privateKeyHex !== HL.deriveLaneKey(seedNow, 'home', 0, 'mainnet', 2).privateKeyHex && sx.keys[0].privateKeyHex !== HL.deriveLaneKey(seedNow, 'recv', 0, 'mainnet', 2).privateKeyHex);
ok('exit key resolves by index', (await HL.kvSlipExitXonly(1, 'mainnet')) === sx.keys[1].xonlyPubkeyHex);
await HL.kvMarkSlipExitFunded(1);
const laneS = await HL.kvWalletFor(idAddr, idPriv, 'mainnet');
ok('redeemed slip home joins wallet spends', !!laneS && laneS.addrSet.has(sx.keys[1].address));
ok('…and history', (await HL.kvWalletHistoryAddrs('mainnet')).includes(sx.keys[1].address));
ok('unredeemed homes stay unwatched (no wasted reads)', !laneS.addrSet.has(sx.keys[2].address));
await HL.kvMarkSlipExitFunded(9);
ok('restore-path mark pushes the counter past the tracker index', parseInt(await SS.getItemAsync('kv_sexit_counter'), 10) === 10);

console.log('\n' + pass + ' passed, ' + fail + ' failed');
if (fail) process.exit(1);
})();
