// KV_STORE_HASHED / KV_P2SH_SENDER / KV_VAULT_P2SH unit test - pledge stakes and
// the cards vault behind hashed (P2SH) addresses, plus the REST sender's reveal.
// run: npx -y tsx _test_pledge_p2sh.ts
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
const P = require('./payload_publish');
const C = require('./canonical_agreement_steps');
const { sqP2shAddress, sqP2shScript, sqRedeem } = require('./kv_savings_core');
const { kvAddressValid } = require('./kaspa_rest_tx');

let pass = 0, fail = 0;
const ok = (n: string, c: boolean, x = '') => { if (c) { pass++; console.log('  ok  ' + n); } else { fail++; console.log('  FAIL ' + n + (x ? ' - ' + x : '')); } };

const ownerPriv = bytesToHex((secp256k1 as any).utils.randomPrivateKey());

console.log('1. store slot derivation - same key, two forms');
const classic = P.deriveStoreKeys(ownerPriv, 7, 'mainnet');
const hashed = P.deriveStoreKeys(ownerPriv, 7, 'mainnet', true);
ok('classic unchanged (kaspa:q..., = deriveAddress)', classic.address === C.deriveAddress(classic.xonlyPubkeyHex, 'mainnet') && classic.address.split(':')[1][0] === 'q');
ok('hashed = sqP2shAddress of the SAME key', hashed.address === sqP2shAddress(classic.xonlyPubkeyHex, 'mainnet') && hashed.privateKeyHex === classic.privateKeyHex);
ok('hashed address is kaspa:p... and valid', hashed.address.split(':')[1][0] === 'p' && kvAddressValid(hashed.address));
ok('p2sh flags recorded', hashed.p2sh === true && !classic.p2sh);
const forms = P.storeKeyForms(ownerPriv, 7, 'mainnet');
ok('storeKeyForms returns both', forms.classic.address === classic.address && forms.hashed.address === hashed.address);
const tnHashed = P.deriveStoreKeys(ownerPriv, 7, 'testnet-10', true);
ok('testnet form gets kaspatest:p...', tnHashed.address.startsWith('kaspatest:p'));

(async () => {
console.log('2. KV_SLOT_GEN - where does the money live? (one key per pledge life)');
(globalThis as any).__KV_TEST_FAST = true;
const g = (n: number) => P.deriveStoreKeys(ownerPriv, 7, 'mainnet', true, n);
ok('gen 0 = the original hashed key', g(0).address === hashed.address && g(0).privateKeyHex === classic.privateKeyHex);
ok('gen 1, 2 are fresh distinct keys', g(1).privateKeyHex !== g(0).privateKeyHex && g(2).privateKeyHex !== g(1).privateKeyHex && g(1).address.startsWith('kaspa:p'));
// mock chain: address -> { bal, txc }
const mk = (m: Record<string, [bigint, number]>, failFirst = 0) => { let f = failFirst; return {
  bal: async (a: string) => { if (f > 0) { f--; throw new Error('timeout'); } return (m[a] || [0n, 0])[0]; },
  txc: async (a: string) => (m[a] || [0n, 0])[1],
}; };
let k = await P.storeActiveKeys(ownerPriv, 7, 'mainnet', mk({}));
ok('brand-new slot -> hashed gen 0', k.address === g(0).address);
k = await P.storeActiveKeys(ownerPriv, 7, 'mainnet', mk({ [classic.address]: [123n, 1] }));
ok('live classic listing keeps its classic address', k.address === classic.address);
k = await P.storeActiveKeys(ownerPriv, 7, 'mainnet', mk({ [g(0).address]: [5n, 1] }));
ok('live hashed listing keeps gen 0 (updates land where readers look)', k.address === g(0).address);
k = await P.storeActiveKeys(ownerPriv, 7, 'mainnet', mk({ [g(0).address]: [0n, 2] }));
ok('reclaimed gen 0 (key revealed) -> republish goes to FRESH gen 1', k.address === g(1).address);
k = await P.storeActiveKeys(ownerPriv, 7, 'mainnet', mk({ [g(0).address]: [0n, 2], [g(1).address]: [0n, 2] }));
ok('two lives retired -> gen 2', k.address === g(2).address);
k = await P.storeActiveKeys(ownerPriv, 7, 'mainnet', mk({ [classic.address]: [0n, 3] }));
ok('reclaimed classic -> gen 1 (gen 0 shares the revealed classic key)', k.address === g(1).address);
let lk0 = await P.storeListedKeys(ownerPriv, 7, 'mainnet', mk({ [classic.address]: [0n, 3] }));
ok('delist of a reclaimed classic listing targets classic', lk0.address === classic.address);
k = await P.storeActiveKeys(ownerPriv, 7, 'mainnet', mk({ [classic.address]: [0n, 3], [g(0).address]: [7n, 1] }));
ok('old build parked at gen 0 after classic -> still LIVE there (no stranded listing)', k.address === g(0).address);
let lk = await P.storeListedKeys(ownerPriv, 7, 'mainnet', mk({ [g(0).address]: [0n, 2] }));
ok('delist after reclaim targets the LAST listing address, not a fresh key', lk.address === g(0).address);
lk = await P.storeListedKeys(ownerPriv, 7, 'mainnet', mk({ [g(0).address]: [0n, 2], [g(1).address]: [9n, 1] }));
ok('listed = the live generation', lk.address === g(1).address);
const hold = await P.storeSlotHoldings(ownerPriv, 7, 'mainnet', mk({ [classic.address]: [4n, 1], [g(0).address]: [0n, 2], [g(1).address]: [9n, 1] }));
ok('holdings cover classic + every used gen', hold.length === 3 && hold.reduce((s: bigint, h: any) => s + h.bal, 0n) === 13n);
const hold0 = await P.storeSlotHoldings(ownerPriv, 7, 'mainnet', mk({}));
ok('untouched slot -> only classic (2 reads)', hold0.length === 1 && hold0[0].bal === 0n);
k = await P.storeActiveKeys(ownerPriv, 7, 'mainnet', mk({}, 2));
ok('flaky probe retries, then picks', k.address === g(0).address);
let threw = '';
try { await P.storeActiveKeys(ownerPriv, 7, 'mainnet', { bal: async () => { throw new Error('offline'); }, txc: async () => 0 }); } catch (e: any) { threw = String(e.message); }
ok('dead probe throws - never silently picks a key', /could not read the chain/.test(threw));

console.log('3. KV_P2SH_SENDER - detection + reveal (mirrors sendKaspaViaRest)');
const sPriv = hexToBytes(classic.privateKeyHex);
const xOnly = bytesToHex(schnorr.getPublicKey(sPriv));
const redeemHex = '20' + xOnly + 'ac';
ok('redeem = sqRedeem of the slot key', redeemHex === sqRedeem(xOnly));
const spkHex = 'aa20' + bytesToHex(blake2b(hexToBytes(redeemHex), { dkLen: 32 })) + '87';
ok('detection math: aa20+blake2b(redeem)+87 = sqP2shScript', spkHex === sqP2shScript(xOnly));
// a sweep input exactly as the REST sender signs it: sighash commits the utxo's P2SH spk
const ins = [{ txId: 'f'.repeat(64), index: 0, value: 199999999n, scriptPubKey: spkHex }];
const outs = [{ value: 199990000n, script: C.p2pkScript(bytesToHex(schnorr.getPublicKey((secp256k1 as any).utils.randomPrivateKey()))) }];
const sighash = C.computeSighash(ins, outs, 0);
const sig = schnorr.sign(sighash, sPriv);
ok('slot-key signature verifies against the sighash', schnorr.verify(sig, sighash, hexToBytes(xOnly)));
const redeemBytes = hexToBytes(redeemHex);
const sigScript = new Uint8Array([65, ...sig, 1, 34, ...redeemBytes]); // 41<sig64>01 + 22<redeem>
ok('signature script is 101 bytes (41<sig>01 22<redeem>)', sigScript.length === 101);
ok('revealed redeem hashes back to the utxo spk', 'aa20' + bytesToHex(blake2b(sigScript.slice(67), { dkLen: 32 })) + '87' === spkHex);
const classicSpk = C.p2pkScript(xOnly);
ok('classic sender NOT detected as hashed (zero behavior change)', 'aa20' + bytesToHex(blake2b(hexToBytes(classicSpk), { dkLen: 32 })) + '87' !== classicSpk && classicSpk === redeemHex);

console.log('4. odd-Y keys: compressed-pub slice == BIP340 x-only (vault formula)');
let oddSeen = false, allMatch = true, allVerify = true;
for (let i = 0; i < 12; i++) {
  const pk = (secp256k1 as any).utils.randomPrivateKey();
  const comp = bytesToHex(secp256k1.getPublicKey(pk, true));
  if (comp.startsWith('03')) oddSeen = true;
  const xo = bytesToHex(schnorr.getPublicKey(pk));
  if (comp.slice(2) !== xo) allMatch = false;
  const h = new Uint8Array(32).fill(i + 1);
  if (!schnorr.verify(schnorr.sign(h, pk), h, hexToBytes(comp.slice(2)))) allVerify = false;
}
ok('pub.slice(2) === schnorr x-only for every key (odd-Y included: ' + oddSeen + ')', allMatch);
ok('signatures verify against pub.slice(2) for every key', allVerify);

console.log('5. KV_SLOT_SEED - new slot generations re-root on the money seed');
{
  const seed = bytesToHex((secp256k1 as any).utils.randomPrivateKey());
  const sg = (n: number) => P.deriveStoreKeysSeed(seed, 7, 'mainnet', n);
  ok('seed keys are hashed-only and valid', sg(0).address.startsWith('kaspa:p') && kvAddressValid(sg(0).address) && sg(0).p2sh === true && sg(0).seedRooted === true);
  ok('seed keys independent of the identity root', sg(0).privateKeyHex !== g(0).privateKeyHex && sg(0).address !== g(0).address);
  ok('generations distinct, derivation deterministic', sg(1).privateKeyHex !== sg(0).privateKeyHex && P.deriveStoreKeysSeed(seed, 7, 'mainnet', 1).address === sg(1).address);
  ok('nonce-separated', P.deriveStoreKeysSeed(seed, 8, 'mainnet', 0).address !== sg(0).address);
  const mks = (m: Record<string, [bigint, number]>) => ({ ...mk(m), seedHex: seed });
  let k5 = await P.storeActiveKeys(ownerPriv, 7, 'mainnet', mks({}));
  ok('fresh slot + seed active -> new money goes to SEED gen 0', k5.address === sg(0).address);
  k5 = await P.storeActiveKeys(ownerPriv, 7, 'mainnet', mks({ [g(0).address]: [5n, 1] }));
  ok('live identity-rooted listing keeps its address (updates land where readers look)', k5.address === g(0).address);
  k5 = await P.storeActiveKeys(ownerPriv, 7, 'mainnet', mks({ [g(0).address]: [0n, 2] }));
  ok('identity gen reclaimed -> republish goes to the SEED key of the next untouched gen', k5.address === sg(1).address);
  k5 = await P.storeActiveKeys(ownerPriv, 7, 'mainnet', mks({ [sg(0).address]: [9n, 1] }));
  ok('live seed-rooted listing keeps its seed address', k5.address === sg(0).address);
  k5 = await P.storeActiveKeys(ownerPriv, 7, 'mainnet', mks({ [sg(0).address]: [0n, 2] }));
  ok('seed gen reclaimed (key revealed) -> fresh SEED gen 1, never reused', k5.address === sg(1).address);
  k5 = await P.storeActiveKeys(ownerPriv, 7, 'mainnet', mks({ [classic.address]: [123n, 1] }));
  ok('live classic listing still keeps classic (nothing strands)', k5.address === classic.address);
  let lk5 = await P.storeListedKeys(ownerPriv, 7, 'mainnet', mks({ [g(0).address]: [0n, 2], [sg(1).address]: [9n, 1] }));
  ok('listed = the live seed generation', lk5.address === sg(1).address);
  const hold5 = await P.storeSlotHoldings(ownerPriv, 7, 'mainnet', mks({ [classic.address]: [4n, 1], [g(0).address]: [2n, 1], [sg(0).address]: [9n, 1] }));
  ok('holdings sum across classic + identity gens + seed gens', hold5.length === 3 && hold5.reduce((s: bigint, h: any) => s + h.bal, 0n) === 15n);
  ok('reclaim can sign a seed holding (priv matches its own address)', (() => {
    const h = hold5.find((x: any) => x.keys.seedRooted);
    return !!h && sqP2shAddress(bytesToHex(schnorr.getPublicKey(hexToBytes(h.keys.privateKeyHex))), 'mainnet') === h.keys.address;
  })());
  // no probe injection -> the scan asks kv_home_lane; stub SecureStore holds the seed
  const SS = require('expo-secure-store');
  const HL = require('./kv_home_lane');
  ok('no seed in SecureStore -> kvSeedHexIfActive null (old behavior untouched)', (await HL.kvSeedHexIfActive()) === null);
  await SS.setItemAsync('kv_lane_seed', seed);
  ok('unverified seed never roots pledges', (await HL.kvSeedHexIfActive()) === null);
  await SS.setItemAsync('kv_lane_seed_ok', '1');
  ok('verified seed resolves', (await HL.kvSeedHexIfActive()) === seed.toLowerCase());
  k5 = await P.storeActiveKeys(ownerPriv, 7, 'mainnet', mk({}));
  ok('scan without injection reads the ACTIVE seed from the phone', k5.address === sg(0).address);
  await SS.deleteItemAsync('kv_lane_seed'); await SS.deleteItemAsync('kv_lane_seed_ok');
}

console.log('6. cards vault formula');
const vPriv = (secp256k1 as any).utils.randomPrivateKey();
const vComp = bytesToHex(secp256k1.getPublicKey(vPriv, true));
const vAddr = sqP2shAddress(vComp.slice(2), 'mainnet');
ok('vault address is hashed + valid', vAddr.startsWith('kaspa:p') && kvAddressValid(vAddr));
ok('restore check: sqP2shAddress(preview pub) matches stored', sqP2shAddress(vComp.slice(2), 'mainnet') === vAddr);

console.log('\n' + pass + ' passed, ' + fail + ' failed');
if (fail) process.exit(1);
})();
