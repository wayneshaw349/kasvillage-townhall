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
console.log('2. storeActiveKeys - where does the money live?');
const picksClassic = await P.storeActiveKeys(ownerPriv, 7, 'mainnet', async () => 123n);
ok('live classic pledge -> stays classic (old listings keep working)', picksClassic.address === classic.address && !picksClassic.p2sh);
const picksHashed = await P.storeActiveKeys(ownerPriv, 7, 'mainnet', async () => 0n);
ok('empty classic -> new money parks hashed', picksHashed.address === hashed.address && picksHashed.p2sh === true);
let flaky = 0;
const picksAfterRetry = await P.storeActiveKeys(ownerPriv, 7, 'mainnet', async () => { if (flaky++ < 2) throw new Error('timeout'); return 0n; });
ok('flaky probe retries, then picks', picksAfterRetry.address === hashed.address && flaky === 3);
let threw = '';
try { await P.storeActiveKeys(ownerPriv, 7, 'mainnet', async () => { throw new Error('offline'); }); } catch (e: any) { threw = String(e.message); }
ok('dead probe throws - never silently picks a form', /could not read the chain/.test(threw));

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

console.log('5. cards vault formula');
const vPriv = (secp256k1 as any).utils.randomPrivateKey();
const vComp = bytesToHex(secp256k1.getPublicKey(vPriv, true));
const vAddr = sqP2shAddress(vComp.slice(2), 'mainnet');
ok('vault address is hashed + valid', vAddr.startsWith('kaspa:p') && kvAddressValid(vAddr));
ok('restore check: sqP2shAddress(preview pub) matches stored', sqP2shAddress(vComp.slice(2), 'mainnet') === vAddr);

console.log('\n' + pass + ' passed, ' + fail + ' failed');
if (fail) process.exit(1);
})();
