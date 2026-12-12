// _test_block_pow.ts - KV_BLOCK_POW vectors from rusty-kaspa
const fs = require('fs');
const P = require('./kv_block_pow');
const { bytesToHex } = require('@noble/hashes/utils');
const { cshake256 } = require('@noble/hashes/sha3-addons');
const V = JSON.parse(fs.readFileSync(require('path').resolve('_vec_block_pow.json'), 'utf8'));
let pass = 0, fail = 0;
const ok = (c: boolean, m: string) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };

// 1. matrix heavy-hash vector (consensus/pow/src/matrix.rs test_heavy_hash)
ok(bytesToHex(P.kvHeavyHash(V.matrix, Uint8Array.from(V.hash))) === bytesToHex(Uint8Array.from(V.expected)), 'heavy_hash vector');

// 2. header hashes from rusty-kaspa JSON test DAGs (multi-level parents)
for (const h of V.headers) ok(P.kvHeaderHash(h) === h.hash, 'header hash ' + h.hash.slice(0, 12) + ' levels=' + h.parentsByLevel.length);

// 3. altering any field breaks the hash
const h0 = JSON.parse(JSON.stringify(V.headers[0]));
h0.nonce = Number(h0.nonce) + 1; ok(P.kvHeaderHash(h0) !== V.headers[0].hash, 'nonce tamper');
const h1 = JSON.parse(JSON.stringify(V.headers[0]));
h1.parentsByLevel = h1.parentsByLevel.slice(0, 1); ok(P.kvHeaderHash(h1) !== V.headers[0].hash, 'dropping parent levels breaks hash (why REST header is not enough)');
const h2 = JSON.parse(JSON.stringify(V.headers[0]));
h2.hashMerkleRoot = '00'.repeat(32); ok(P.kvHeaderHash(h2) !== V.headers[0].hash, 'merkle root tamper');

// 4. REST shape parses the same as relay shape
const rest = { ...V.headers[0], parents: V.headers[0].parentsByLevel.map((l: string[]) => ({ parentHashes: l })) }; delete rest.parentsByLevel;
ok(P.kvHeaderHash(rest) === V.headers[0].hash, 'REST parents shape');

// 5. cSHAKE domain check: the PoW hash equals cSHAKE256("ProofOfWorkHash") of pre|time|0x00*32|nonce
const pre = new Uint8Array(32).fill(42);
const a = P.kvPowHash(pre, 5435345234n, 432432432n);
const buf = new Uint8Array(80); buf.set(pre); const dv = new DataView(buf.buffer); dv.setBigUint64(32, 5435345234n, true); dv.setBigUint64(72, 432432432n, true);
ok(bytesToHex(a) === bytesToHex(cshake256(buf, { personalization: 'ProofOfWorkHash', dkLen: 32 })), 'pow hash layout');

// 6. compact target
ok(P.kvCompactTarget(0x1d00ffff) === 0xffffn << 208n, 'compact target btc genesis');
ok(P.kvCompactTarget(0x03123456) === 0x123456n, 'compact exp=3');
ok(P.kvCompactTarget(0x04923456) === 0n, 'negative compact rejected');

// 7. matrix generation is full-rank and deterministic
const m = P.kvPowMatrix(new Uint8Array(32).fill(7));
ok(m.length === 64 && m.every((r: number[]) => r.length === 64 && r.every((x) => x >= 0 && x < 16)), 'matrix shape');
ok(JSON.stringify(P.kvPowMatrix(new Uint8Array(32).fill(7))) === JSON.stringify(m), 'matrix deterministic');

// 8. PoW check on a test-DAG block (those DAGs skip PoW, so it must FAIL against a hard target, and the code must not throw)
const r = P.kvCheckHeaderPow({ ...V.headers[0], bits: 0x1a0fffff });
ok(r.hash !== V.headers[0].hash && r.powOk === false, 'pow check rejects unmined header at a real difficulty (bits are in the hash too)');
// and pass when the target is the maximum (any hash <= 2^255-ish)
const r2 = P.kvCheckHeaderPow({ ...V.headers[0], bits: 0x207fffff });
ok(r2.powOk === true, 'pow check passes at max target');

console.log(`block_pow: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
