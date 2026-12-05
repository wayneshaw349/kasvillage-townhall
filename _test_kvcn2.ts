// KVCN2 (hashed paper wallet) unit test - run: npx -y tsx _test_kvcn2.ts
import { secp256k1 } from '@noble/curves/secp256k1';
import { sha256 } from '@noble/hashes/sha256';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils';

(globalThis as any).__DEV__ = false;
const Module = require('module');
const _orig = Module._resolveFilename;
Module._resolveFilename = function (request: string, ...args: any[]) {
  if (request === 'expo-secure-store' || request === 'expo-crypto' || request === 'react-native') return _orig.call(this, './_test_stubs/' + request + '.js', ...args);
  if (/^expo-|^@react-native-async-storage/.test(request)) return _orig.call(this, './_test_stubs/generic.js', ...args);
  return _orig.call(this, request, ...args);
};
const { cnQr, cnParse } = require('./kv_cash_note');
const { sqP2shAddress, sqSignSweepBack, p2pk, sqRedeem } = require('./kv_savings_core');
const { kvAddressValid } = require('./kaspa_rest_tx');

let pass = 0, fail = 0;
const ok = (n: string, c: boolean, x = '') => { if (c) { pass++; console.log('  ok  ' + n); } else { fail++; console.log('  FAIL ' + n + (x ? ' - ' + x : '')); } };
const chk = (s: string) => bytesToHex(sha256(new TextEncoder().encode(s))).slice(0, 8);

const priv = bytesToHex((secp256k1 as any).utils.randomPrivateKey());
const xonly = bytesToHex(secp256k1.getPublicKey(hexToBytes(priv), true).slice(1));

console.log('1. KVCN2 round trip');
const q2 = cnQr('mainnet', priv, 150_000_000n);
ok('new notes are KVCN2', q2.startsWith('KVCN2|'));
const p2 = cnParse(q2);
if ('error' in p2) ok('parse v2', false, p2.error);
else {
  ok('parse v2: p2sh + printed amount', p2.p2sh === true && p2.printedSompi === 150_000_000n && p2.priv === priv);
  ok('v2 addr is the hashed address', p2.addr === sqP2shAddress(xonly, 'mainnet') && kvAddressValid(p2.addr));
}

console.log('2. KVCN1 back-compat');
const b1 = 'KVCN1|mainnet|' + priv + '|150000000';
const q1 = b1 + '|' + chk(b1);
const p1 = cnParse(q1);
if ('error' in p1) ok('parse v1', false, p1.error);
else {
  ok('v1 not p2sh', p1.p2sh === false);
  ok('v1 addr is the plain key address', p1.addr.includes(':q') && p1.addr !== p2 && kvAddressValid(p1.addr));
}
const b0 = 'KVCN1|mainnet|' + priv;
ok('old 4-field note still parses', !('error' in cnParse(b0 + '|' + chk(b0))));

console.log('3. tampering refused');
ok('prefix swap KVCN2->KVCN1 refused (checksum)', 'error' in cnParse('KVCN1' + q2.slice(5)));
ok('prefix swap KVCN1->KVCN2 refused (checksum)', 'error' in cnParse('KVCN2' + q1.slice(5)));
ok('tampered key refused', 'error' in cnParse(q2.replace(priv.slice(0, 8), priv.slice(0, 8).split('').reverse().join(''))));
ok('tampered amount refused', 'error' in cnParse(q2.replace('150000000', '950000000')));

console.log('4. v2 redeem signs a p2sh sweep');
const hotXonly = bytesToHex(secp256k1.getPublicKey(hexToBytes(bytesToHex((secp256k1 as any).utils.randomPrivateKey())), true).slice(1));
const sw = sqSignSweepBack(priv, [{ txId: 'aa'.repeat(32), index: 0, amount: 150_000_000n }], hotXonly, true);
if ('error' in sw) ok('sweep', false, sw.error);
else ok('sweep reveals note script, pays chosen wallet', sw.tx.inputs[0].signatureScript.endsWith('22' + sqRedeem(xonly)) && sw.tx.outputs[0].scriptPublicKey.scriptPublicKey === p2pk(hotXonly));

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
