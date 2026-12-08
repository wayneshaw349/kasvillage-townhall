// KV_ID_SPV unit test - pruning-proof bundle for the identity commitment.
// run: npx -y tsx _test_id_spv.ts
import { schnorr, secp256k1 } from '@noble/curves/secp256k1';
import { blake2b } from '@noble/hashes/blake2b';
import { sha256 } from '@noble/hashes/sha256';
import { bytesToHex, hexToBytes, utf8ToBytes } from '@noble/hashes/utils';

(globalThis as any).__DEV__ = false;
const mem = new Map<string, string>();
const AS = { getItem: async (k: string) => (mem.has(k) ? mem.get(k)! : null), setItem: async (k: string, v: string) => { mem.set(k, v); }, removeItem: async (k: string) => { mem.delete(k); } };
const Module = require('module');
const _orig = Module._resolveFilename;
const _load = Module._load;
Module._load = function (request: string, ...args: any[]) {
  if (request === '@react-native-async-storage/async-storage') return { __esModule: true, default: AS, ...AS };
  return _load.call(this, request, ...args);
};
Module._resolveFilename = function (request: string, ...args: any[]) {
  if (request === 'expo-secure-store' || request === 'expo-crypto' || request === 'react-native') return _orig.call(this, './_test_stubs/' + request + '.js', ...args);
  if (/^expo-/.test(request)) return _orig.call(this, './_test_stubs/generic.js', ...args);
  return _orig.call(this, request, ...args);
};
const SS = require('expo-secure-store');
const SPV = require('./kv_id_spv');
const ID = require('./kv_id_commit');
const P = require('./kaspa_payload');

let pass = 0, fail = 0;
const ok = (n: string, c: boolean, x = '') => { if (c) { pass++; console.log('  ok  ' + n); } else { fail++; console.log('  FAIL ' + n + (x ? ' - ' + x : '')); } };

// Faithful reimplementation of rusty-kaspa calc_merkle_root (pot-sized array,
// None-propagation, ZERO right-sibling) to cross-check the app's simpler loop.
const KEY = new TextEncoder().encode('MerkleBranchHash');
const Z = new Uint8Array(32);
const H2 = (l: Uint8Array, r: Uint8Array) => { const b = new Uint8Array(64); b.set(l); b.set(r, 32); return blake2b(b, { dkLen: 32, key: KEY } as any); };
function rustMerkle(ids: string[]): string {
  if (!ids.length) return bytesToHex(Z);
  if (ids.length === 1) return ids[0];
  const pot = 1 << Math.ceil(Math.log2(ids.length));
  const vec: (Uint8Array | null)[] = new Array(2 * pot - 1).fill(null);
  ids.forEach((h, i) => { vec[i] = hexToBytes(h); });
  let off = pot;
  for (let i = 0; i < 2 * pot - 2; i += 2, off++) {
    vec[off] = vec[i] === null ? null : H2(vec[i]!, vec[i + 1] ?? Z);
  }
  return bytesToHex(vec[vec.length - 1]!);
}

(async () => {
  console.log('1. merkle root matches the rusty-kaspa algorithm');
  const rid = () => bytesToHex(sha256(utf8ToBytes('tx' + Math.random())));
  let all = true;
  for (let n = 1; n <= 9; n++) {
    const ids = Array.from({ length: n }, rid);
    if (SPV.kvMerkleRoot(ids) !== rustMerkle(ids)) { all = false; console.log('   mismatch at n=' + n); }
  }
  ok('lengths 1..9 agree with the pot-array reference', all);
  ok('single tx: root = the txid itself', SPV.kvMerkleRoot(['ab'.repeat(32)]) === 'ab'.repeat(32));
  const a = rid(), b = rid();
  ok('two txs: keyed-blake2b branch', SPV.kvMerkleRoot([a, b]) === bytesToHex(H2(hexToBytes(a), hexToBytes(b))));
  ok('odd count pairs the last with the ZERO hash', SPV.kvMerkleRoot([a, b, a]) === bytesToHex(H2(H2(hexToBytes(a), hexToBytes(b)), H2(hexToBytes(a), Z))));
  ok('order matters (earliest-wins depends on real inclusion)', SPV.kvMerkleRoot([a, b]) !== SPV.kvMerkleRoot([b, a]));

  console.log('2. capture + verify round trip');
  const idPriv = bytesToHex((secp256k1 as any).utils.randomPrivateKey());
  const idPub = bytesToHex(secp256k1.getPublicKey(hexToBytes(idPriv), true));
  const seed = bytesToHex((secp256k1 as any).utils.randomPrivateKey());
  await SS.setItemAsync('kv_private_key', idPriv);
  await SS.setItemAsync('kv_public_key', idPub);
  await SS.setItemAsync('kv_lane_seed', seed);
  await SS.setItemAsync('kv_lane_seed_ok', '1');
  const rec = await ID.kvIdCommitRecord();
  ok('record builds', !('error' in rec));
  const txId = rid();
  const others = [rid(), rid(), rid()];
  const blockIds = [others[0], txId, others[1], others[2]];
  const header = { hashMerkleRoot: SPV.kvMerkleRoot(blockIds), daaScore: '123456789', timestamp: '1765190000000' };
  (globalThis as any).fetch = async (url: string) => {
    const u = String(url);
    if (/\/transactions\//.test(u)) return { ok: true, json: async () => ({ block_hash: ['deadbeef'], block_time: 1765190000000, block_daa_score: '123456789' }) } as any;
    if (/\/blocks\//.test(u)) return { ok: true, json: async () => ({ header, verboseData: { transactionIds: blockIds } }) } as any;
    return { ok: false, status: 404, json: async () => ({}) } as any;
  };
  const cap = await SPV.kvCaptureIdProof(txId, rec.record, rec.payloadHex, 'mainnet');
  ok('capture succeeds with a live-matching merkle root', !!cap.proof && cap.merkleMismatch === false);
  const stored = await SPV.kvStoredIdProof();
  ok('bundle persisted', !!stored && stored.txId === txId && stored.daaScore === 123456789);
  const v = SPV.kvIdProofVerify(stored);
  ok('offline verify passes every hard check', v.ok === true, JSON.stringify(v.checks));
  ok('the PoW seam is reported, not glossed', String(v.checks.headerPowBinding).includes('not-checked'));

  console.log('3. tampering fails by name');
  const t1 = JSON.parse(JSON.stringify(stored)); t1.blockTxIds = t1.blockTxIds.filter((x: string) => x !== txId);
  ok('tx removed from block -> txInBlock fails', SPV.kvIdProofVerify(t1).ok === false && SPV.kvIdProofVerify(t1).checks.txInBlock === false);
  const t2 = JSON.parse(JSON.stringify(stored)); t2.blockTxIds[0] = rid();
  ok('swapped block tx -> merkleRoot fails', SPV.kvIdProofVerify(t2).checks.merkleRoot === false);
  const t3 = JSON.parse(JSON.stringify(stored)); t3.record.d.idnext = '00'.repeat(32);
  ok('edited commitment -> record signature fails', SPV.kvIdProofVerify(t3).checks.recordSigned === false);
  const t4 = JSON.parse(JSON.stringify(stored)); t4.payloadHex = P.buildPayloadHex(P.signRecord({ k: 'identity', v: 1, o: idPub, t: 9, d: { idnext: '11'.repeat(32) } }, idPriv));
  ok('payload/record mismatch caught', SPV.kvIdProofVerify(t4).checks.payloadMatchesRecord === false);

  console.log('4. a live merkle mismatch is flagged at capture, bundle still kept');
  mem.delete('kv_id_commit_proof');
  const badHeader = { ...header, hashMerkleRoot: '22'.repeat(32) };
  (globalThis as any).fetch = async (url: string) => {
    const u = String(url);
    if (/\/transactions\//.test(u)) return { ok: true, json: async () => ({ block_hash: ['deadbeef'], block_time: 1, block_daa_score: '5' }) } as any;
    if (/\/blocks\//.test(u)) return { ok: true, json: async () => ({ header: badHeader, verboseData: { transactionIds: blockIds } }) } as any;
    return { ok: false, status: 404, json: async () => ({}) } as any;
  };
  const cap2 = await SPV.kvCaptureIdProof(txId, rec.record, rec.payloadHex, 'mainnet');
  ok('mismatch surfaces loudly', cap2.merkleMismatch === true && !!cap2.proof && cap2.proof.merkleOkAtCapture === false);

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  if (fail) process.exit(1);
})();
