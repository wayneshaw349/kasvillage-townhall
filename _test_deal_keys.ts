// KV_DEAL_KEYS unit test - one-time escrow keys per agreement, chain-authorized.
// run: npx -y tsx _test_deal_keys.ts
import { secp256k1, schnorr } from '@noble/curves/secp256k1';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils';

(globalThis as any).__DEV__ = false;
const mem = new Map<string, string>();
const AS = { getItem: async (k: string) => (mem.has(k) ? mem.get(k)! : null), setItem: async (k: string, v: string) => { mem.set(k, v); }, removeItem: async (k: string) => { mem.delete(k); } };
const Module = require('module');
const _load = Module._load;
Module._load = function (request: string, ...args: any[]) {
  if (request === '@react-native-async-storage/async-storage') return { __esModule: true, default: AS, ...AS };
  return _load.call(this, request, ...args);
};
const _orig = Module._resolveFilename;
Module._resolveFilename = function (request: string, ...args: any[]) {
  if (request === 'expo-secure-store' || request === 'expo-crypto' || request === 'react-native') return _orig.call(this, './_test_stubs/' + request + '.js', ...args);
  if (/^expo-|^@react-native-async-storage/.test(request)) return _orig.call(this, './_test_stubs/generic.js', ...args);
  return _orig.call(this, request, ...args);
};
const SS = require('expo-secure-store');
const DK = require('./kv_deal_keys');
const IC = require('./kv_id_chain');
const C = require('./canonical_agreement_steps');
const FC = require('./frost_complete');
const P = require('./kv_proposal');
const { sqP2shAddress, sqP2shScript } = require('./kv_savings_core');

let pass = 0, fail = 0;
const ok = (n: string, c: boolean, x = '') => { if (c) { pass++; console.log('  ok  ' + n); } else { fail++; console.log('  FAIL ' + n + (x ? ' - ' + x : '')); } };

(async () => {
  // this phone = the SELLER identity; a second in-memory identity plays the buyer
  const sIdPriv = bytesToHex((secp256k1 as any).utils.randomPrivateKey());
  const sIdPub = bytesToHex(secp256k1.getPublicKey(hexToBytes(sIdPriv), true));
  const seed = bytesToHex((secp256k1 as any).utils.randomPrivateKey());
  await SS.setItemAsync('kv_private_key', sIdPriv);
  await SS.setItemAsync('kv_public_key', sIdPub);
  const AGR = 'AGR_dealkeys001';

  console.log('1. one-time key derivation - seed-gated, per-agreement');
  ok('no seed -> no deal key', (await DK.kvDealKey(AGR)) === null);
  ok('no seed -> no token', (await DK.kvDealToken(AGR)) === null);
  await SS.setItemAsync('kv_lane_seed', seed);
  await SS.setItemAsync('kv_lane_seed_ok', '1');
  const k1 = await DK.kvDealKey(AGR);
  ok('active seed -> compressed pub + priv', !!k1 && /^0[23][0-9a-f]{64}$/.test(k1.pubkeyHex) && /^[0-9a-f]{64}$/.test(k1.privateKeyHex));
  ok('deterministic (restore from seed+agrId)', (await DK.kvDealKey(AGR)).privateKeyHex === k1.privateKeyHex);
  ok('different agreement -> different key', (await DK.kvDealKey('AGR_other')).privateKeyHex !== k1.privateKeyHex);
  ok('deal key is NOT the identity key', k1.pubkeyHex !== sIdPub);

  console.log('2. authorization token - identity-signed + chain-stamped, cached');
  await IC.kvChainWarm();
  const used0 = (await IC.kvChainStatus()).used;
  const tok = await DK.kvDealToken(AGR);
  ok('token minted KVDK1|...', !!tok && tok.startsWith('KVDK1|' + AGR + '|'));
  ok('one chain link consumed', (await IC.kvChainStatus()).used === used0 + 1);
  ok('re-fetch is cached - no second link burned', (await DK.kvDealToken(AGR)) === tok && (await IC.kvChainStatus()).used === used0 + 1);
  const v1 = DK.kvDealTokenVerify(tok, sIdPub, AGR);
  ok('verifies against the right identity + agreement', !!v1 && v1.dealPub === k1.pubkeyHex.toLowerCase());
  ok('re-verify passes (same link, same content = repost rule)', !!DK.kvDealTokenVerify(tok, sIdPub, AGR));
  const otherId = bytesToHex(secp256k1.getPublicKey((secp256k1 as any).utils.randomPrivateKey(), true));
  ok('wrong identity refused', DK.kvDealTokenVerify(tok, otherId, AGR) === null);
  ok('wrong agreement refused', DK.kvDealTokenVerify(tok, sIdPub, 'AGR_other') === null);
  ok('tampered signature refused', DK.kvDealTokenVerify(tok.slice(0, -2) + '00', sIdPub, AGR) === null);
  // attacker reuses the token's chain link on a DIFFERENT deal key
  const evilParts = tok.split('|'); const evilPub = '02' + 'ab'.repeat(32);
  const evilMsg = require('@noble/hashes/sha256').sha256(new TextEncoder().encode('KVDK1|' + AGR + '|' + evilPub + '|' + evilParts[3] + '|' + evilParts[4] + '|' + evilParts[5] + '|' + evilParts[6]));
  const evilSig = bytesToHex(schnorr.sign(evilMsg, hexToBytes(sIdPriv))); // even WITH the (cracked) identity key...
  const evilTok = ['KVDK1', AGR, evilPub, evilParts[3], evilParts[4], evilParts[5], evilParts[6], evilSig].join('|');
  ok('reused chain link on a different deal key refused (ALARM) - cracked key alone is not enough', DK.kvDealTokenVerify(evilTok, sIdPub, AGR) === null);

  console.log('3. proposal v4 carries the token in the signed body');
  const bIdPriv = bytesToHex((secp256k1 as any).utils.randomPrivateKey());
  const bIdPub = bytesToHex(secp256k1.getPublicKey(hexToBytes(bIdPriv), true));
  const base = { buyerPrivKeyHex: bIdPriv, buyerPubkey: bIdPub, sellerPubkey: sIdPub, agrId: AGR, buyerAddress: 'kaspa:qp7592kfylul443ee5950xe7xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx', sellerAddress: 'kaspa:qqp6m6cd5r3jdpehk4y6l8k4v275upr7lc8qpvsxde5a2gkg2hx2s3ekukcs2', buyerAmountSompi: 600000000, sellerAmountSompi: 500000000, network: 'mainnet', buyerR: bIdPub, verificationCode: FC.generateVerificationCode(bIdPub, sIdPub), description: 'Cat', frostCounter: 7, timeoutN: 1130, agreementType: 'trade' as const, escrowForm: 'p2sh' as const };
  const t4 = P.generateProposal({ ...base, dealKey: tok });
  const r4 = P.parseProposal(t4);
  ok('v4 parses: signed, dealKey intact', !!r4 && r4.valid === true && r4.dealKey === tok && r4.escrowForm === 'p2sh');
  const t3 = P.generateProposal(base);
  const r3 = P.parseProposal(t3);
  ok('no token -> v3 shape unchanged', !!r3 && r3.valid === true && r3.dealKey === undefined && t3.split('|').length === 17);
  const evil4 = t4.split('|'); evil4[16] = btoa(evilTok);
  const re4 = P.parseProposal(evil4.join('|'));
  ok('swapping the token in transit breaks the proposal signature', !!re4 && re4.valid === false);

  console.log('4. full ceremony on one-time keys - outputs still pay identities');
  // buyer's deal key: an independent throwaway (their phone derives it from THEIR seed)
  const bDealPrivB = (secp256k1 as any).utils.randomPrivateKey();
  const bDeal = { privateKeyHex: bytesToHex(bDealPrivB), pubkeyHex: bytesToHex(secp256k1.getPublicKey(bDealPrivB, true)) };
  const sDeal = k1;
  const fd = FC.deriveFrostAddressLocal({ pubkeyA: bDeal.pubkeyHex, pubkeyB: sDeal.pubkeyHex, network: 'mainnet', agreementId: AGR, frostCounter: 7, p2sh: true });
  const fdStatic = FC.deriveFrostAddressLocal({ pubkeyA: bIdPub, pubkeyB: sIdPub, network: 'mainnet', agreementId: AGR, frostCounter: 7, p2sh: true });
  ok('deal escrow differs from the static-key escrow (nothing derivable from identities)', fd.address !== fdStatic.address);
  const aggX = fd.aggregatedPubkey.slice(2);
  const esc = sqP2shScript(aggX);
  const sx = sIdPub.slice(2), bx = bIdPub.slice(2);
  const KAS = 100_000_000n;
  // refund: signed under the DEAL aggregate, paying the seller IDENTITY
  const refund = C.buildSellerRefund({ sellerPrivKeyHex: sDeal.privateKeyHex, sellerPubkey: sDeal.pubkeyHex, buyerPubkey: bDeal.pubkeyHex, counter: 7, predictedEscrowUtxo: { txId: 'ab'.repeat(32), index: 0, amount: (5n * KAS).toString(), scriptPubKey: esc }, fundDAA: 1000n, N: 1130n, agrId: AGR, refundTo: sIdPub });
  ok('refund output pays the seller IDENTITY, not the throwaway key', refund.template.o[0].s === C.p2pkScript(sx));
  const co = C.cosignRefundTemplate({ privateKeyHex: bDeal.privateKeyHex, myPubkey: bDeal.pubkeyHex, funderPubkey: sDeal.pubkeyHex, counter: 7, template: refund.template, expected: { predictedTxId: 'ab'.repeat(32), escrowScript: esc, N: 1130n, currentDAA: 1000n }, funderOutXOnly: sIdPub });
  ok('buyer co-signs under deal keys with the identity-output check', !('error' in co));
  if (!('error' in co)) {
    const agg = C.buyerAggregate({ nonces: refund.nonces, buyerPubkey: sDeal.pubkeyHex, sellerPubkey: bDeal.pubkeyHex, counter: 7, template: refund.template, sellerResponse: co.response });
    ok('refund aggregate verifies (BIP340 under the deal aggregate)', !('error' in agg) && agg.signatures.length === 1);
  }
  // release: build under deal keys, outputs to identity (outA/outB)
  const rel = C.buyerBuildTemplate({ privateKeyHex: bDeal.privateKeyHex, buyerPubkey: bDeal.pubkeyHex, sellerPubkey: sDeal.pubkeyHex, outA: bIdPub, outB: sIdPub, counter: 7, utxos: [{ txId: 'cd'.repeat(32), index: 0, amount: (20n * KAS).toString(), scriptPubKey: esc }], buyerAmountSompi: 0n, releaseMode: 'release', agrId: AGR });
  ok('release output pays the seller identity', rel.template.o.length === 1 && rel.template.o[0].s === C.p2pkScript(sx));
  const sr = C.sellerSignTemplate({ privateKeyHex: sDeal.privateKeyHex, sellerPubkey: sDeal.pubkeyHex, buyerPubkey: bDeal.pubkeyHex, myOutXOnly: sIdPub, buyerOutXOnly: bIdPub, counter: 7, template: rel.template });
  ok('seller verifies "pays ME" against the identity while signing with the deal key', !('error' in sr) && sr.verification.valid === true);
  if (!('error' in sr)) {
    const agg2 = C.buyerAggregate({ nonces: rel.nonces, buyerPubkey: bDeal.pubkeyHex, sellerPubkey: sDeal.pubkeyHex, counter: 7, template: rel.template, sellerResponse: sr.response });
    ok('release aggregate verifies', !('error' in agg2) && agg2.signatures.length === 1);
  }
  // release to a declared hidden home, still under deal keys
  const home = bytesToHex(schnorr.getPublicKey((secp256k1 as any).utils.randomPrivateKey()));
  const homeAddr = sqP2shAddress(home, 'mainnet');
  const pd = 'KVHA1|' + homeAddr + '|' + sx + '|' + bytesToHex(schnorr.sign(require('@noble/hashes/sha256').sha256(new TextEncoder().encode('KVHA1|' + homeAddr + '|' + sx)), hexToBytes(sIdPriv)));
  const rel2 = C.buyerBuildTemplate({ privateKeyHex: bDeal.privateKeyHex, buyerPubkey: bDeal.pubkeyHex, sellerPubkey: sDeal.pubkeyHex, outA: bIdPub, outB: sIdPub, payoutB: pd, counter: 7, utxos: [{ txId: 'ef'.repeat(32), index: 0, amount: (20n * KAS).toString(), scriptPubKey: esc }], buyerAmountSompi: 0n, releaseMode: 'release', agrId: AGR });
  ok('deal keys + declared payout: output = hidden seed home', rel2.template.o[0].s === sqP2shScript(home) && rel2.template.pdb === pd);
  const sr2 = C.sellerSignTemplate({ privateKeyHex: sDeal.privateKeyHex, sellerPubkey: sDeal.pubkeyHex, buyerPubkey: bDeal.pubkeyHex, myOutXOnly: sIdPub, buyerOutXOnly: bIdPub, counter: 7, template: rel2.template });
  ok('seller signs it (declaration verifies against the identity)', !('error' in sr2) && sr2.verification.valid === true && sr2.verification.myPayoutAddress === homeAddr);
  // cancel under deal keys with amount checks (outputs identity fallback)
  const can = C.buyerBuildTemplate({ privateKeyHex: bDeal.privateKeyHex, buyerPubkey: bDeal.pubkeyHex, sellerPubkey: sDeal.pubkeyHex, outA: bIdPub, outB: sIdPub, counter: 7, utxos: [{ txId: '12'.repeat(32), index: 0, amount: (20n * KAS).toString(), scriptPubKey: esc }], buyerAmountSompi: 15n * KAS, sellerAmountSompi: 5n * KAS, releaseMode: 'cancel', agrId: AGR });
  const src = C.sellerSignTemplate({ privateKeyHex: sDeal.privateKeyHex, sellerPubkey: sDeal.pubkeyHex, buyerPubkey: bDeal.pubkeyHex, myOutXOnly: sIdPub, buyerOutXOnly: bIdPub, counter: 7, template: can.template, expectedBuyerAmountSompi: 15n * KAS, expectedSellerAmountSompi: 5n * KAS });
  ok('cancel split checked against identities under deal keys', !('error' in src) && src.verification.valid === true && can.template.o[0].s === C.p2pkScript(bx));
  // attack: template built to pay the throwaway DEAL key instead of the identity
  const steal = C.buyerBuildTemplate({ privateKeyHex: bDeal.privateKeyHex, buyerPubkey: bDeal.pubkeyHex, sellerPubkey: sDeal.pubkeyHex, counter: 7, utxos: [{ txId: '34'.repeat(32), index: 0, amount: (20n * KAS).toString(), scriptPubKey: esc }], buyerAmountSompi: 0n, releaseMode: 'release', agrId: AGR });
  const srSteal = C.sellerSignTemplate({ privateKeyHex: sDeal.privateKeyHex, sellerPubkey: sDeal.pubkeyHex, buyerPubkey: bDeal.pubkeyHex, myOutXOnly: sIdPub, buyerOutXOnly: bIdPub, counter: 7, template: steal.template });
  ok('a release paying the deal key (not my identity) is refused', 'error' in srSteal);

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
