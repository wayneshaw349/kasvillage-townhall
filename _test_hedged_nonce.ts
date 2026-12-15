// _test_hedged_nonce.ts - KV_HEDGED_NONCE: 2-of-2 agreement signatures still verify,
// and nonces stay unpredictable even with a broken random source.
(globalThis as any).__DEV__ = false;
const C = require('./canonical_agreement_steps');
const { secp256k1 } = require('@noble/curves/secp256k1');
const { bytesToHex } = require('@noble/hashes/utils');
let pass = 0, fail = 0; const ok = (c: boolean, m: string) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };
const sighash = bytesToHex(secp256k1.utils.randomPrivateKey());
for (let t = 0; t < 5; t++) {
  const a = bytesToHex(secp256k1.utils.randomPrivateKey()), b = bytesToHex(secp256k1.utils.randomPrivateKey());
  const A = bytesToHex(secp256k1.getPublicKey(a, true)), B = bytesToHex(secp256k1.getPublicKey(b, true));
  const agg = C.deriveAggregateKey(A, B, 0, 'agr' + t); const x = agg.aggXOnly || agg.aggPubkey.slice(2);
  const na = C.generateNonce(a, A, B, 0, 'agr' + t), nb = C.generateNonce(b, A, B, 0, 'agr' + t);
  ok(na.k !== na.k2, 'k != k2');
  const pa = C.partialSign2(na, nb.R_hex, nb.R2_hex, x, sighash), pb = C.partialSign2(nb, na.R_hex, na.R2_hex, x, sighash);
  const sig = C.aggregateSigs(pa.R_agg_x_hex, pa.s_hex, pb.s_hex);
  ok(C.verifySig(sig, sighash, x), 'two-nonce 2-of-2 signature verifies (' + t + ')');
}
// broken RNG: random source returns all zeros - nonces must still differ per key
const orig = secp256k1.utils.randomPrivateKey; secp256k1.utils.randomPrivateKey = () => new Uint8Array(32).fill(0).map((_, i) => (i === 31 ? 1 : 0));
const a = bytesToHex(orig()), b = bytesToHex(orig());
const A = bytesToHex(secp256k1.getPublicKey(a, true)), B = bytesToHex(secp256k1.getPublicKey(b, true));
const n1 = C.generateNonce(a, A, B, 0, 'z'), n2 = C.generateNonce(b, A, B, 0, 'z'), n3 = C.generateNonce(a, A, B, 1, 'z');
ok(n1.k !== n2.k && n1.k !== n3.k && n1.k2 !== n3.k2, 'with a dead random source, nonces still depend on key + agreement');
secp256k1.utils.randomPrivateKey = orig;
console.log('hedged nonce: ' + pass + ' passed, ' + fail + ' failed'); if (fail) process.exit(1);
