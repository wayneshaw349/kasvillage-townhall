// KVSQ2 unit test - run: npx -y tsx _test_kvsq2.ts   (not committed)
import { blake2b } from '@noble/hashes/blake2b';
import { schnorr, secp256k1 } from '@noble/curves/secp256k1';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils';

// stub the native modules so the pure chain code loads under node
const Module = require('module');
const _orig = Module._resolveFilename;
Module._resolveFilename = function (request: string, ...args: any[]) {
  if (request === 'expo-secure-store' || request === 'expo-crypto' || request === 'react-native') return _orig.call(this, './_test_stubs/' + request + '.js', ...args);
  return _orig.call(this, request, ...args);
};
const {
  sqSignAll, sqSignAllV2, sqParse, sqSignSweepBack, sqP2shAddress, sqP2shScript, sqRedeem,
  sqPrecheck2, sqPlan2, sqExitFee2, sqFee2, p2pk, SQ_MAX_MASS,
} = require('./kv_savings_core');
const { kvAddressValid, computeSighash } = require('./kaspa_rest_tx');
type SqCoin = { txId: string; index: number; amount: bigint };

let pass = 0, fail = 0;
const ok = (name: string, cond: boolean, extra = '') => { if (cond) { pass++; console.log('  ok  ' + name); } else { fail++; console.log('  FAIL ' + name + (extra ? ' - ' + extra : '')); } };

const KAS = 100_000_000n;
const priv = bytesToHex((secp256k1 as any).utils.randomPrivateKey());
const xonly = bytesToHex(secp256k1.getPublicKey(hexToBytes(priv), true).slice(1));
const hotPriv = bytesToHex((secp256k1 as any).utils.randomPrivateKey());
const hotXonly = bytesToHex(secp256k1.getPublicKey(hexToBytes(hotPriv), true).slice(1));

// ---- 1. address encoding ------------------------------------------------------
console.log('1. hashed (P2SH) address');
for (const net of ['mainnet', 'testnet-10'] as const) {
  const addr = sqP2shAddress(xonly, net);
  ok('checksum valid (' + net + ')', kvAddressValid(addr), addr);
  ok('prefix (' + net + ')', addr.startsWith(net === 'mainnet' ? 'kaspa:' : 'kaspatest:'));
  // independent decode: 5-bit -> bytes, version 8 + 32-byte hash that equals blake2b-256(redeem)
  const C = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
  const d = Array.from(addr.slice(addr.indexOf(':') + 1)).map((c) => C.indexOf(c));
  const p5 = d.slice(0, d.length - 8);
  let bits = 0, acc = 0; const p8: number[] = [];
  for (const v of p5) { acc = (acc << 5) | v; bits += 5; while (bits >= 8) { bits -= 8; p8.push((acc >> bits) & 0xff); acc &= (1 << bits) - 1; } }
  ok('payload = version 8 + 32 bytes (' + net + ')', p8.length === 33 && p8[0] === 8);
  const hash = bytesToHex(new Uint8Array(p8.slice(1)));
  const expect = bytesToHex(blake2b(hexToBytes(sqRedeem(xonly)), { dkLen: 32 }));
  ok('payload = blake2b-256(redeem) (' + net + ')', hash === expect);
  ok('script matches address (' + net + ')', sqP2shScript(xonly) === 'aa20' + hash + '87');
}
ok('address differs from P2PK form', !sqP2shAddress(xonly, 'mainnet').includes(xonly));

// ---- 2. sign all v2 ------------------------------------------------------------
console.log('2. sqSignAllV2: 10 KAS -> 3 slips');
const funded: SqCoin[] = [{ txId: 'ab'.repeat(32), index: 0, amount: 10n * KAS }];
const r = sqSignAllV2({ privHex: priv, net: 'mainnet', funded, n: 3, hotXonly });
if ('error' in r) { ok('signAllV2', false, r.error); } else {
  ok('3 QRs, 3 keys, 3 addresses', r.qrs.length === 3 && r.coinPrivs.length === 3 && r.coinAddrs.length === 3);
  ok('slip keys all different', new Set(r.coinPrivs).size === 3 && new Set(r.coinAddrs).size === 3);
  ok('slip addresses are not the deposit address', !r.coinAddrs.includes(sqP2shAddress(xonly, 'mainnet')));
  ok('slip addresses valid + hashed', r.coinAddrs.every((a, i) => kvAddressValid(a) && a === sqP2shAddress(r.coinXonlys[i], 'mainnet')));
  const outSum = r.splitTx.outputs.reduce((a: bigint, o: any) => a + BigInt(o.amount), 0n);
  ok('split outputs + fee = deposit', outSum < 10n * KAS && 10n * KAS - outSum < 1n * KAS, 'fee=' + (10n * KAS - outSum));
  ok('split outputs pay hashed scripts', r.splitTx.outputs.every((o: any, i: number) => o.scriptPublicKey.scriptPublicKey === sqP2shScript(r.coinXonlys[i])));
  ok('split input reveals deposit script', r.splitTx.inputs[0].signatureScript.endsWith('22' + sqRedeem(xonly)) && r.splitTx.inputs[0].signatureScript.length === 202);
  // every QR parses, is v2, spends the split, pays the hot wallet
  r.qrs.forEach((q, i) => {
    const p = sqParse(q);
    if ('error' in p) { ok('QR ' + i + ' parses', false, p.error); return; }
    ok('QR ' + i + ' parses as v2 spending the split', p.qr.v === 2 && p.qr.coinTxId === r.splitTxId && p.qr.coinIndex === i);
    ok('QR ' + i + ' pays only the hot wallet', p.tx.outputs.length === 1 && p.tx.outputs[0].scriptPublicKey.scriptPublicKey === p2pk(hotXonly));
    ok('QR ' + i + ' reveals its own slip script', p.tx.inputs[0].signatureScript === '41' + p.qr.sig + '01' + '22' + sqRedeem(r.coinXonlys[i]));
    ok('QR ' + i + ' txId matches exits', p.txId === r.exits[i].txId);
  });
  // tamper checks
  const q0 = r.qrs[0];
  const flip = (s: string, at: number) => s.slice(0, at) + (s[at] === 'a' ? 'b' : 'a') + s.slice(at + 1);
  ok('tampered signature refused', 'error' in sqParse(flip(q0, q0.length - 2)));
  const parts = q0.split('|'); parts[6] = (BigInt(parts[6]) + 1n).toString();
  ok('tampered amount refused', 'error' in sqParse(parts.join('|')));
  ok('downgrade KVSQ2->KVSQ1 refused', 'error' in sqParse('KVSQ1' + q0.slice(5)));
  ok('upgrade KVSQ1 prefix on v2 sig refused (reverse)', 'error' in sqParse(q0.replace('KVSQ2', 'KVSQ3')));
  // exit value sanity: out = coin - exitFee
  r.exits.forEach((e, i) => ok('exit ' + i + ' fee exact', e.outSompi === e.coin.amount - sqExitFee2(e.coin.amount)));
}

// ---- 3. n=1 still gets a fresh hashed slip -------------------------------------
console.log('3. one-slip deposit still moves to a fresh key');
const r1 = sqSignAllV2({ privHex: priv, net: 'mainnet', funded: [{ txId: 'cd'.repeat(32), index: 0, amount: 2n * KAS }], n: 1, hotXonly });
if ('error' in r1) ok('n=1', false, r1.error);
else ok('n=1 splits to a different hashed address', r1.splitTx !== null && r1.coinAddrs[0] !== sqP2shAddress(xonly, 'mainnet'));

// ---- 4. KVSQ1 still works -------------------------------------------------------
console.log('4. KVSQ1 back-compat');
const o = sqSignAll({ privHex: priv, net: 'mainnet', funded, n: 2, hotXonly });
if ('error' in o) ok('old signAll', false, o.error);
else {
  const p = sqParse(o.qrs[0]);
  ok('old QR parses as v1', !('error' in p) && (p as any).qr.v === 1);
  ok('old sig script has no revealed script', !('error' in p) && (p as any).tx.inputs[0].signatureScript.length === 132);
}

// ---- 5. sweep back from hashed addresses ----------------------------------------
console.log('5. p2sh sweep back');
const sw = sqSignSweepBack(priv, [{ txId: 'ef'.repeat(32), index: 0, amount: 5n * KAS }], hotXonly, true);
if ('error' in sw) ok('sweep', false, sw.error);
else {
  ok('sweep reveals script, pays hot', sw.tx.inputs[0].signatureScript.endsWith('22' + sqRedeem(xonly)) && sw.tx.outputs[0].scriptPublicKey.scriptPublicKey === p2pk(hotXonly));
  // verify the sweep signature against a recomputed sighash (independent check)
  const sig = sw.tx.inputs[0].signatureScript.slice(2, 2 + 128);
  const ins = [{ txId: hexToBytes('ef'.repeat(32)), index: 0, sequence: 0n, sigOpCount: 1, scriptVersion: 0, scriptPubKey: hexToBytes(sqP2shScript(xonly)), value: 5n * KAS }];
  const outs = [{ value: BigInt(sw.tx.outputs[0].amount), scriptVersion: 0, script: hexToBytes(p2pk(hotXonly)) }];
  const h = computeSighash(0, ins, outs, 0, hexToBytes('00'.repeat(20)), 0n, 0n, true, new Uint8Array(0));
  ok('sweep signature verifies', schnorr.verify(hexToBytes(sig), h, hexToBytes(xonly)));
}

// ---- 6. plan / precheck limits ---------------------------------------------------
console.log('6. plan + precheck');
ok('precheck ok: 12 KAS / 10 slips', sqPrecheck2(12n * KAS, 10) === '');
ok('precheck refuses dust slips', sqPrecheck2(5n * KAS, 10) !== '');
ok('precheck refuses 0', sqPrecheck2(0n, 3) !== '');
ok('precheck refuses 11 slips', sqPrecheck2(100n * KAS, 11) !== '');
const big = sqPlan2([{ txId: '00'.repeat(32), index: 0, amount: 1000n * KAS }], 10);
ok('10-slip plan fits mass', !big.error && big.coinValues!.length === 10);
if (!big.error) {
  const f = sqFee2([1000n * KAS], big.coinValues!);
  ok('10-slip mass under limit', f.mass <= SQ_MAX_MASS, 'mass=' + f.mass);
}

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
