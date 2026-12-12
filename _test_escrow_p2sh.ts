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

console.log('4. paste proposal carries the escrow form');
{
  const P = require('./kv_proposal');
  const base = { buyerPrivKeyHex: bPriv, buyerPubkey: bPub, sellerPubkey: sPub, agrId: AGR, buyerAddress: 'kaspa:qp7592kfylul443ee5950xe7xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx', sellerAddress: 'kaspa:qqp6m6cd5r3jdpehk4y6l8k4v275upr7lc8qpvsxde5a2gkg2hx2s3ekukcs2', buyerAmountSompi: 600000000, sellerAmountSompi: 500000000, network: 'mainnet', buyerR: bPub, verificationCode: require('./frost_complete').generateVerificationCode(bPub, sPub), description: 'Cat', frostCounter: 1408711188, timeoutN: 1130, agreementType: 'trade' as const };
  const t2 = P.generateProposal({ ...base, escrowForm: 'p2sh' });
  const r2 = P.parseProposal(t2);
  ok('new paste parses with form p2sh + valid signature', !!r2 && r2.valid !== false && r2.escrowForm === 'p2sh' && r2.frostCounter === 1408711188);
  const t1 = P.generateProposal(base); // form omitted -> p2pk token still signed
  const r1 = P.parseProposal(t1);
  ok('form defaults to p2pk and signs valid', !!r1 && r1.valid !== false && r1.escrowForm === 'p2pk');
  // an OLD-format paste (no form token at all) still parses, form undefined
  const oldBody = t1.split('|'); oldBody.splice(15, 1); // drop the form token -> old v2 shape (sig now misplaced, resign)
  const oldPaste = (() => { const body = oldBody.slice(0, 15).join('|'); const sig = require('@noble/curves/secp256k1').secp256k1.sign(require('@noble/hashes/sha256').sha256(new TextEncoder().encode('KV_SIG_V1:' + body.split('|').slice(1).join('|'))), hexToBytes(bPriv)).toCompactRawBytes(); return body + '|' + bytesToHex(sig); })();
  const r0 = P.parseProposal(oldPaste);
  ok('old-format paste still parses (form undefined)', !!r0 && r0.valid !== false && r0.escrowForm === undefined);
  // tampered form token breaks the signature
  const evil = t2.replace('|p2sh|', '|p2pk|');
  const re = P.parseProposal(evil);
  ok('tampered form token fails the signature gate', !!re && re.valid === false);
}

console.log('5. kill template returns to the hashed escrow');
{
  const esc = sqP2shScript(aggX);
  const k = C.buildKillTx({ sellerPrivKeyHex: sPriv, sellerPubkey: sPub, buyerPubkey: bPub, counter: fd2.frostCounter, predictedEscrowUtxo: { txId: 'ef'.repeat(32), index: 0, amount: '500000000', scriptPubKey: esc }, agrId: AGR });
  const v = C.verifyKillTemplate(k.template, { predictedTxId: 'ef'.repeat(32), escrowScript: esc });
  ok('hashed kill verifies (output = escrow hash)', v.valid === true, v.error);
  const evil = JSON.parse(JSON.stringify(k.template)); evil.o[0].s = C.p2pkScript('11'.repeat(32));
  ok('kill paying a wallet instead of escrow refused', C.verifyKillTemplate(evil, { predictedTxId: 'ef'.repeat(32), escrowScript: esc }).valid === false);
}

console.log('6. KV_PAYOUT_HOME - payouts land on declared hidden seed homes');
{
  const { schnorr } = require('@noble/curves/secp256k1');
  const { sha256 } = require('@noble/hashes/sha256');
  const KAS = 100_000_000n;
  const counter = fd2.frostCounter;
  const esc = sqP2shScript(aggX);
  const utxos = [{ txId: '12'.repeat(32), index: 0, amount: (20n * KAS).toString(), scriptPubKey: esc }];
  const mkDecl = (destXonly: string, idPriv: string, idXonly: string, net = 'mainnet') => {
    const addr = sqP2shAddress(destXonly, net);
    const sig = bytesToHex(schnorr.sign(sha256(new TextEncoder().encode('KVHA1|' + addr + '|' + idXonly)), hexToBytes(idPriv)));
    return { addr, decl: 'KVHA1|' + addr + '|' + idXonly + '|' + sig };
  };
  const sHome = bytesToHex(schnorr.getPublicKey((secp256k1 as any).utils.randomPrivateKey())); // seller's hidden home key
  const bHome = bytesToHex(schnorr.getPublicKey((secp256k1 as any).utils.randomPrivateKey()));
  const sx = sPub.slice(2), bx = bPub.slice(2);
  const sD = mkDecl(sHome, sPriv, sx);
  const bD = mkDecl(bHome, bPriv, bx);
  const okD = C.kvPayoutScript(sD.decl, sPub);
  ok('declaration verifies -> declared P2SH script', !!okD && okD.scriptHex === sqP2shScript(sHome) && okD.address === sD.addr);
  ok('wrong party key refused', C.kvPayoutScript(sD.decl, bPub) === null);
  ok('tampered signature refused', C.kvPayoutScript(sD.decl.slice(0, -2) + '00', sPub) === null);
  const classicDecl = 'KVHA1|' + C.deriveAddress(sx, 'mainnet') + '|' + sx + '|' + bytesToHex(schnorr.sign(sha256(new TextEncoder().encode('KVHA1|' + C.deriveAddress(sx, 'mainnet') + '|' + sx)), hexToBytes(sPriv)));
  ok('classic (kaspa:q) declaration refused - hashed only', C.kvPayoutScript(classicDecl, sPub) === null);

  // full release round: seller's whole payout lands at their hidden home
  const b = C.buyerBuildTemplate({ privateKeyHex: bPriv, buyerPubkey: bPub, sellerPubkey: sPub, counter, utxos, buyerAmountSompi: 0n, releaseMode: 'release', agrId: AGR, payoutB: sD.decl });
  ok('release template pays the declared hidden home + carries the proof', b.template.o.length === 1 && b.template.o[0].s === sqP2shScript(sHome) && b.template.pdb === sD.decl && b.template.pda === undefined);
  const sr = C.sellerSignTemplate({ privateKeyHex: sPriv, sellerPubkey: sPub, buyerPubkey: bPub, counter, template: b.template });
  ok('seller verifies + signs a hidden-home release', !('error' in sr) && sr.verification.valid === true && sr.verification.myPayoutAddress === sD.addr);
  if (!('error' in sr)) {
    const agg = C.buyerAggregate({ nonces: b.nonces, buyerPubkey: bPub, sellerPubkey: sPub, counter, template: b.template, sellerResponse: sr.response });
    ok('aggregate still verifies (outputs are not in the key path)', !('error' in agg) && agg.signatures.length === 1);
  }

  // cancel: both sides hidden, amounts still checked
  const c = C.buyerBuildTemplate({ privateKeyHex: bPriv, buyerPubkey: bPub, sellerPubkey: sPub, counter, utxos, buyerAmountSompi: 15n * KAS, sellerAmountSompi: 5n * KAS, releaseMode: 'cancel', agrId: AGR, payoutA: bD.decl, payoutB: sD.decl });
  ok('cancel pays both hidden homes', c.template.o.length === 2 && c.template.o[0].s === sqP2shScript(bHome) && c.template.o[1].s === sqP2shScript(sHome));
  ok('classify sees it as a cancel (declared scripts attributed)', C.classifyTemplateOutputs(c.template, sx, bx) === 'cancel');
  const src = C.sellerSignTemplate({ privateKeyHex: sPriv, sellerPubkey: sPub, buyerPubkey: bPub, counter, template: c.template, expectedBuyerAmountSompi: 15n * KAS, expectedSellerAmountSompi: 5n * KAS });
  ok('seller co-signs hidden-home cancel with amount checks', !('error' in src) && src.verification.valid === true);

  // attacks
  const evil1 = JSON.parse(JSON.stringify(b.template)); evil1.o[0].s = sqP2shScript(bHome); // swapped to an address the seller never declared
  const r1 = C.sellerSignTemplate({ privateKeyHex: sPriv, sellerPubkey: sPub, buyerPubkey: bPub, counter, template: evil1 });
  ok('output swapped to an undeclared hash -> refused', 'error' in r1);
  const evil2 = JSON.parse(JSON.stringify(b.template)); evil2.pdb = bD.decl; // attacker swaps in a proof signed by the WRONG key
  const r2 = C.sellerSignTemplate({ privateKeyHex: sPriv, sellerPubkey: sPub, buyerPubkey: bPub, counter, template: evil2 });
  ok('declaration signed by the wrong identity -> refused', 'error' in r2);
  const forged = C.buyerBuildTemplate({ privateKeyHex: bPriv, buyerPubkey: bPub, sellerPubkey: sPub, counter, utxos, buyerAmountSompi: 0n, releaseMode: 'release', agrId: AGR, payoutB: bD.decl }); // buyer "declares" for the seller with their own key
  ok('builder ignores a declaration that fails the party check (falls back classic)', forged.template.o[0].s === C.p2pkScript(sx) && forged.template.pdb === undefined);
  const refundT = C.buyerBuildTemplate({ privateKeyHex: sPriv, buyerPubkey: sPub, sellerPubkey: bPub, counter, utxos, buyerAmountSompi: 20n * KAS, releaseMode: 'refund', lockTime: 1000n, agrId: AGR, payoutA: mkDecl(sHome, sPriv, sx).decl });
  ok('refund templates stay classic (built pre-fund)', refundT.template.o[0].s === C.p2pkScript(sx) && refundT.template.pda === undefined);
}

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
