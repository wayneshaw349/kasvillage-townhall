// KV_ESCROW_P2SH unit test - hashed agreement escrows, full two-nonce round.
// run: npx -y tsx _test_escrow_p2sh.ts
import { secp256k1 } from '@noble/curves/secp256k1';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils';

(globalThis as any).__DEV__ = false;
const Module = require('module');
const _orig = Module._resolveFilename;
Module._resolveFilename = function (request: string, ...args: any[]) {
  if (request === 'expo-secure-store' || request === 'expo-crypto' || request === 'react-native') return _orig.call(this, './_test_stubs/' + request + '.js', ...args);
  if (/^expo-|^@react-native-async-storage/.test(request)) return _orig.call(this, './_test_stubs/generic.js', ...args);
  return _orig.call(this, request, ...args);
};
const C = require('./canonical_agreement_steps');
const FC = require('./frost_complete');
const { sqP2shAddress, sqP2shScript } = require('./kv_savings_core');
const { kvAddressValid } = require('./kaspa_rest_tx');

let pass = 0, fail = 0;
const ok = (n: string, c: boolean, x = '') => { if (c) { pass++; console.log('  ok  ' + n); } else { fail++; console.log('  FAIL ' + n + (x ? ' - ' + x : '')); } };

const bPriv = bytesToHex((secp256k1 as any).utils.randomPrivateKey());
const bPub = bytesToHex(secp256k1.getPublicKey(hexToBytes(bPriv), true));
const sPriv = bytesToHex((secp256k1 as any).utils.randomPrivateKey());
const sPub = bytesToHex(secp256k1.getPublicKey(hexToBytes(sPriv), true));
const AGR = 'AGR_p2shtest01';

console.log('1. hashed escrow derivation');
const fd2 = FC.deriveFrostAddressLocal({ pubkeyA: bPub, pubkeyB: sPub, network: 'mainnet', agreementId: AGR, p2sh: true });
const fd1 = FC.deriveFrostAddressLocal({ pubkeyA: bPub, pubkeyB: sPub, network: 'mainnet', agreementId: AGR });
const aggX = fd2.aggregatedPubkey.slice(2);
ok('same aggregate key both forms', fd1.aggregatedPubkey === fd2.aggregatedPubkey && fd1.frostCounter === fd2.frostCounter);
ok('v2 address is hashed + valid', FC.kvIsHashedAddr(fd2.address) && fd2.address === sqP2shAddress(aggX, 'mainnet') && kvAddressValid(fd2.address));
ok('v1 address unchanged (classic q...)', !FC.kvIsHashedAddr(fd1.address) && fd1.address === C.deriveAddress(aggX, 'mainnet'));
ok('escrowScriptForAddress follows the form', C.escrowScriptForAddress(aggX, fd2.address) === sqP2shScript(aggX) && C.escrowScriptForAddress(aggX, fd1.address) === C.p2pkScript(aggX));
ok('p2sh flag recorded', fd2.p2sh === true && !fd1.p2sh);

console.log('2. full release round against the hashed escrow');
function round(escrowScript: string, label: string, expectSigLen: number, wantRedeem: boolean) {
  const KAS = 100_000_000n;
  const counter = fd2.frostCounter;
  const utxos = [{ txId: 'ab'.repeat(32), index: 0, amount: (20n * KAS).toString(), scriptPubKey: escrowScript }];
  const b = C.buyerBuildTemplate({ privateKeyHex: bPriv, buyerPubkey: bPub, sellerPubkey: sPub, counter, utxos, buyerAmountSompi: 15n * KAS, sellerAmountSompi: 5n * KAS, releaseMode: 'cancel', agrId: AGR });
  const sr = C.sellerSignTemplate({ privateKeyHex: sPriv, sellerPubkey: sPub, buyerPubkey: bPub, counter, template: b.template, expectedBuyerAmountSompi: 15n * KAS, expectedSellerAmountSompi: 5n * KAS });
  if ('error' in sr) { ok(label + ': seller cosign', false, sr.error); return; }
  ok(label + ': seller verification passed', sr.verification && sr.verification.valid !== false);
  const agg = C.buyerAggregate({ nonces: b.nonces, buyerPubkey: bPub, sellerPubkey: sPub, counter, template: b.template, sellerResponse: sr.response });
  if ('error' in agg) { ok(label + ': aggregate + BIP340', false, agg.error); return; }
  ok(label + ': aggregate + BIP340 verified', agg.signatures.length === 1);
  const sig = (agg.txBody as any).transaction.inputs[0].signatureScript as string;
  ok(label + ': signature script form', sig.length === expectSigLen && sig.startsWith('41'), 'len=' + sig.length);
  if (wantRedeem) ok(label + ': reveals the aggregate-key script', sig.endsWith('22' + C.p2pkScript(aggX)));
}
round(sqP2shScript(aggX), 'hashed', 202, true);
round(C.p2pkScript(aggX), 'classic', 132, false);

console.log('3. foreign hashed escrow refused by the cosigner L-guard');
{
  const KAS = 100_000_000n;
  const b = C.buyerBuildTemplate({ privateKeyHex: bPriv, buyerPubkey: bPub, sellerPubkey: sPub, counter: fd2.frostCounter, utxos: [{ txId: 'cd'.repeat(32), index: 0, amount: (20n * KAS).toString(), scriptPubKey: sqP2shScript(aggX) }], buyerAmountSompi: 15n * KAS, sellerAmountSompi: 5n * KAS, releaseMode: 'cancel', agrId: AGR });
  const evil = JSON.parse(JSON.stringify(b.template));
  evil.u[0].s = 'aa20' + 'ee'.repeat(32) + '87'; // a FOREIGN hash, not this deal's aggregate key
  let refused = false;
  try { const r = C.sellerSignTemplate({ privateKeyHex: sPriv, sellerPubkey: sPub, buyerPubkey: bPub, counter: fd2.frostCounter, template: evil }); refused = 'error' in r || (r.verification && r.verification.valid === false); }
  catch { refused = true; }
  ok('cosigning a foreign hash refused', refused);
}

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
