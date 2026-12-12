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
ok('precheck refuses 101 slips (new cap 100)', sqPrecheck2(100_000n * KAS, 101) !== '');
const big = sqPlan2([{ txId: '00'.repeat(32), index: 0, amount: 1000n * KAS }], 10);
ok('10-slip plan fits mass', !big.error && big.coinValues!.length === 10);
if (!big.error) {
  const f = sqFee2([1000n * KAS], big.coinValues!);
  ok('10-slip mass under limit', f.mass <= SQ_MAX_MASS, 'mass=' + f.mass);
}


// ---- KV_SQ_SHEET: batch deposits ------------------------------------------------
console.log('9. KV_SQ_SHEET - batch slips, KIP-9 storage mass');
const { sqStorageMass, sqMaxSlips, SQ_MAX_QRS } = require('./kv_savings_core');
ok('cap raised to 100', SQ_MAX_QRS === 100);
// node formula: C*(sum 1/out - |ins|^2/sum ins)
ok('storage: 10 x 1 KAS from 10 KAS = 99,000', sqStorageMass([10n * KAS], Array.from({ length: 10 }, () => KAS)) === 99_000n);
ok('storage: big slips are cheap (100 x 100 KAS = 9,999)', sqStorageMass([10_000n * KAS], Array.from({ length: 100 }, () => 100n * KAS)) === 9_999n);
ok('storage clamps at 0', sqStorageMass([KAS], [2n * KAS]) === 0n);
const tooMany = sqPlan2([{ txId: '0'.repeat(64), index: 0, amount: 50n * KAS }], 50);
ok('50 x 1 KAS refused BEFORE money moves (KIP-9)', !!tooMany.error && /KIP-9/.test(tooMany.error));
const sheet100 = sqPlan2([{ txId: '0'.repeat(64), index: 0, amount: 10_000n * KAS }], 100);
ok('100 x 100 KAS allowed', !tooMany.coinValues && !sheet100.error && sheet100.coinValues!.length === 100);
if (!sheet100.error) {
  const st = sqStorageMass([10_000n * KAS], sheet100.coinValues!);
  const by = sqFee2([10_000n * KAS], sheet100.coinValues!);
  ok('100-slip split under both mass limits', st <= SQ_MAX_MASS && by.mass <= SQ_MAX_MASS, 'storage=' + st + ' bytes=' + by.mass);
}
ok('101 slips refused', !!sqPlan2([{ txId: '0'.repeat(64), index: 0, amount: 100_000n * KAS }], 101).error);
const m1 = sqMaxSlips(10n * KAS); const m2 = sqMaxSlips(1_000n * KAS); const m3 = sqMaxSlips(37_900_000n * KAS);
ok('max slips ~ rule of thumb (10/KAS of slip size): 10 KAS -> ' + m1 + ', 1000 KAS -> ' + m2, m1 >= 8 && m1 <= 10 && m2 >= 90 && m2 <= 100);
ok('$1M-scale deposit -> full 100', m3 === 100);
ok('tiny deposit -> 0', sqMaxSlips(KAS / 2n) === 0);
// a 20-slip signed batch round-trips and the sheet HTML holds every slip twice
const funded20: SqCoin = { txId: 'f'.repeat(64), index: 0, amount: 2_000n * KAS };
const v20 = sqSignAllV2({ privHex: priv, net: 'mainnet', funded: [funded20], n: 20, hotXonly });
ok('20-slip batch signs', !('error' in v20));
if (!('error' in v20)) {
  ok('20 fresh keys, 20 hashed addresses', v20.coinPrivs.length === 20 && new Set(v20.coinAddrs).size === 20 && v20.coinAddrs.every((a: string) => a.startsWith('kaspa:p')));
  const html = require('./kv_savings_note').sheetPrintHtml({ qrs: v20.qrs, outs: v20.exits.map((e: any) => e.outSompi.toString()), hotLast6: 'abc123', net: 'mainnet', usdPerKas: 0 });
  ok('sheet: every slip printed twice (original + backup)', (html.match(/<svg /g) || []).length === 40);
  ok('sheet: one original page + one backup page of 20', (html.match(/class="page"/g) || []).length === 2 && html.includes('ORIGINAL · sheet 1 of 1') && html.includes('BACKUP COPY · sheet 1 of 1'));
  ok('sheet: slips numbered', html.includes('Slip 1 of 20') && html.includes('Slip 20 of 20'));
  const html50 = require('./kv_savings_note').sheetPrintHtml({ qrs: Array.from({ length: 50 }, (_, i) => v20.qrs[i % 20]), outs: Array.from({ length: 50 }, () => '100000000'), hotLast6: 'abc123', net: 'mainnet', usdPerKas: 0 });
  ok('50 slips -> 3+3 pages', (html50.match(/class="page"/g) || []).length === 6);
  const routed = require('./kv_savings_qr').sqPrintHtml(v20.qrs, v20.exits.map((e: any) => e.outSompi.toString()), 'abc123', 'mainnet', 0);
  ok('12+ slips auto-route to the sheet layout', routed.includes('sheet 1 of 1'));
}


// ---- KVSQ3: slip exits pay hidden seed homes ------------------------------------
console.log('10. KVSQ3 - exits land at seed-derived hidden homes');
(async () => {})(); // (file runs top-level sync; v3 checks below are sync-safe via pre-derived keys)
const { sqSignAllV3 } = require('./kv_savings_core');
const HL3 = require('./kv_home_lane');
const seed3 = bytesToHex((secp256k1 as any).utils.randomPrivateKey());
const dests = [0, 1, 2].map((i) => ({ xonly: HL3.deriveLaneKey(seed3, 'sexit', i, 'mainnet', 2).xonlyPubkeyHex, idx: i }));
const funded3: SqCoin = { txId: 'e'.repeat(64), index: 0, amount: 30n * KAS };
const v3 = sqSignAllV3({ privHex: priv, net: 'mainnet', funded: [funded3], n: 3, dests });
ok('v3 signs', !('error' in v3));
if (!('error' in v3)) {
  ok('3 slips, 3 fresh hashed coin addresses', v3.qrs.length === 3 && v3.coinAddrs.every((a: string) => a.startsWith('kaspa:p')));
  const p0 = sqParse(v3.qrs[0]);
  ok('KVSQ3 parses with its home index', !('error' in p0) && (p0 as any).qr.v === 3 && (p0 as any).qr.homeIdx === 0);
  if (!('error' in p0)) {
    const q0 = (p0 as any).qr;
    ok('exit output pays the HASHED home (p2sh of the sexit key), not a p2pk', (p0 as any).tx.outputs[0].scriptPublicKey.scriptPublicKey === sqP2shScript(dests[0].xonly));
    ok('QR carries the home key the tx is signed to', q0.hotXonly === dests[0].xonly);
    // the dest is inside the SIGNED tx: a reprinted slip cannot redirect the money.
    // homeIdx itself is a LABEL - tampering it survives parse but fails the wallet's
    // derive-check (kvSlipExitXonly(homeIdx) != destXonly -> loud warning, wrong home never silently trusted)
    const parts = v3.qrs[0].split('|'); parts[8] = '7';
    const pT = sqParse(parts.join('|'));
    ok('tampered homeIdx still parses (label only) …', !('error' in pT) && (pT as any).qr.homeIdx === 7);
    ok('… but the derive-check catches it', HL3.deriveLaneKey(seed3, 'sexit', 7, 'mainnet', 2).xonlyPubkeyHex !== (pT as any).qr.hotXonly);
    const asV2 = v3.qrs[0].replace('KVSQ3', 'KVSQ2');
    ok('prefix downgrade refused (field count)', 'error' in sqParse(asV2));
    const sigT = parts.slice(); sigT[8] = '0'; sigT[7] = dests[1].xonly; // swap dest key -> signature over old output fails
    ok('swapped destination fails the signature', 'error' in sqParse([sigT[0],sigT[1],sigT[2],sigT[3],sigT[4],sigT[5],sigT[6],dests[1].xonly,'0',parts[9]].join('|')));
  }
  ok('wrong dest count refused', 'error' in sqSignAllV3({ privHex: priv, net: 'mainnet', funded: [funded3], n: 3, dests: dests.slice(0, 2) }));
}

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
