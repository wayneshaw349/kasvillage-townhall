// KV_ID_SPV unit test - pruning-proof bundle for the identity commitment (v2:
// merkle leaves are transaction HASHES, recomputed locally, pinned against the
// rusty-kaspa consensus merkle_root_test vector).
// run: npx -y tsx _test_id_spv.ts
import { secp256k1 } from '@noble/curves/secp256k1';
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
  if (request === 'expo/fetch') return {};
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
  ok('single tx: root = the leaf itself', SPV.kvMerkleRoot(['ab'.repeat(32)]) === 'ab'.repeat(32));
  const a = rid(), b = rid();
  ok('two leaves: keyed-blake2b branch', SPV.kvMerkleRoot([a, b]) === bytesToHex(H2(hexToBytes(a), hexToBytes(b))));
  ok('odd count pairs the last with the ZERO hash', SPV.kvMerkleRoot([a, b, a]) === bytesToHex(H2(H2(hexToBytes(a), hexToBytes(b)), H2(hexToBytes(a), Z))));
  ok('order matters', SPV.kvMerkleRoot([a, b]) !== SPV.kvMerkleRoot([b, a]));

  console.log('2. CONSENSUS VECTOR - rusty-kaspa merkle_root_test, tx HASHES as leaves');
  // The exact five transactions from consensus/core/src/merkle.rs. The header root
  // commits to tx HASHES (full encoding: sig scripts + sig-op counts + mass), which
  // is precisely the bug the first live anchor caught (v1 hashed the IDs).
  const MAXSEQ = '18446744073709551615';
  const txs: any[] = [
    { // coinbase
      version: 0, inputs: [],
      outputs: [{ amount: String(0x12a05f200), scriptVersion: 0, scriptHex: 'a914da1745e9b549bd0bfa1a569971c77eba30cd5a4b87' }],
      lockTime: '0', subnetworkId: '01' + '00'.repeat(19), gas: '0', payloadHex: '09' + '00'.repeat(18), mass: '0',
    },
    {
      version: 0,
      inputs: [
        { prevTxId: '165e38e8b3914595d9c641f3b8eec2f34611896b821a683b7a4edefe2c000000', prevIndex: 0xffffffff, sequence: MAXSEQ, sigScriptHex: '', sigOpCount: 0 },
        { prevTxId: '4bb07535dfd58e0b3cd64fd7155280872a0471bcf83095526ace0e38c6000000', prevIndex: 0xffffffff, sequence: MAXSEQ, sigScriptHex: '', sigOpCount: 0 },
      ],
      outputs: [], lockTime: '0', subnetworkId: '00'.repeat(20), gas: '0', payloadHex: '', mass: '0',
    },
    {
      version: 0,
      inputs: [{ prevTxId: '032e38e9c0a84c6046d687d10556dcacc41d275ec55fc00779ac88fdf357a187', prevIndex: 0, sequence: MAXSEQ, sigOpCount: 0,
        sigScriptHex: '493046022100c352d3dd993a981beba4a63ad15c209275ca9470abfcd57da93b58e4eb5dce82022100840792bc1f456062819f15d33ee7055cf7b5ee1af1ebcc6028d9cdb1c3af77480141' +
          '04f46db5e9d61a9dc27b8d64ad23e7383a4e6ca164593c2527c038c0857eb67ee8e825dca65046b82c9331586c82e0fd1f633f25f87c161bc6f8a630121df2b3d3' }],
      outputs: [
        { amount: String(0x2123e300), scriptVersion: 0, scriptHex: '76a914c398efa9c392ba6013c5e04ee729755ef7f58b3288ac' },
        { amount: String(0x108e20f00), scriptVersion: 0, scriptHex: '76a914948c765a6914d43f2a7ac177da2c2f6b52de3d7c88ac' },
      ],
      lockTime: '0', subnetworkId: '00'.repeat(20), gas: '0', payloadHex: '', mass: '0',
    },
    {
      version: 0,
      inputs: [{ prevTxId: 'c33ebff2a709f13d9f9a7569ab16a32786af7d7e2de09265e41c61d078294ecf', prevIndex: 1, sequence: MAXSEQ, sigOpCount: 0,
        sigScriptHex: '4730440220032d30df5ee6f57fa46cddb5eb8d0d9fe8de6b342d27942ae90a3231e0ba333e02203deee8060fdc70230a7f5b4ad7d7bc3e628cbe219a886b84269eaeb81e26b4fe0141' +
          '04ae31c31bf91278d99b8377a35bbce5b27d9fff15456839e919453fc7b3f721f0ba403ff96c9deeb680e5fd341c0fc3a7b90da4631ee39560639db462e9cb850f' }],
      outputs: [
        { amount: String(0xf4240), scriptVersion: 0, scriptHex: '76a914b0dcbf97eabf4404e31d952477ce822dadbe7e1088ac' },
        { amount: String(0x11d260c0), scriptVersion: 0, scriptHex: '76a9146b1281eec25ab4e1e0793ff4e08ab1abb3409cd988ac' },
      ],
      lockTime: '0', subnetworkId: '00'.repeat(20), gas: '0', payloadHex: '', mass: '0',
    },
    {
      version: 0,
      inputs: [{ prevTxId: '0b6072b386d4a773235237f64c1126ac3b240c84b917a3909ba1c43ded5f51f4', prevIndex: 0, sequence: MAXSEQ, sigOpCount: 0,
        sigScriptHex: '493046022100bb1ad26df930a51cce110cf44f7a48c3c561fd977500b1ae5d6b6fd13d0b3f4a022100c5b42951acedff14abba2736fd574bdb465f3e6f8da12e2c5303954aca7f78f30141' +
          '04a7135bfe824c97ecc01ec7d7e336185c81e2aa2c41ab175407c09484ce9694b44953fcb751206564a9c24dd094d42fdbfdd5aad3e063ce6af4cfaaea4ea14fbb' }],
      outputs: [{ amount: String(0xf4240), scriptVersion: 0, scriptHex: '76a91439aa3d569e06a1d7926dc4be1193c99bf2eb9ee088ac' }],
      lockTime: '0', subnetworkId: '00'.repeat(20), gas: '0', payloadHex: '', mass: '0',
    },
  ];
  const leaves0 = txs.map((t) => SPV.kvTxFullHash(t));
  ok('root matches the consensus fixture (mass 0)', SPV.kvMerkleRoot(leaves0) === '46ecf45be3baca349dfe8a78deaf053b0aa6d538974da50fd6efb4d266bc8d21', SPV.kvMerkleRoot(leaves0));
  const txsM = txs.map((t, i) => (i === 0 ? { ...t, mass: '7' } : t));
  const leavesM = txsM.map((t) => SPV.kvTxFullHash(t));
  ok('root matches with a mass commitment of 7 on the coinbase', SPV.kvMerkleRoot(leavesM) === '754a0159dc4b3daa1695284d96c82aba272a1143e42e6004af2baa1e3ced2307', SPV.kvMerkleRoot(leavesM));
  ok('hash != id for a signed tx (the v1 bug)', SPV.kvTxFullHash(txs[2]) !== SPV.kvTxIdOf(txs[2]));
  ok('order salvage recovers a scrambled small block', (() => { const s = [leaves0[3], leaves0[0], leaves0[4], leaves0[1], leaves0[2]]; const m = SPV.kvMerkleMatch(s, '46ecf45be3baca349dfe8a78deaf053b0aa6d538974da50fd6efb4d266bc8d21'); return m.ok && SPV.kvMerkleRoot(m.ordered) === '46ecf45be3baca349dfe8a78deaf053b0aa6d538974da50fd6efb4d266bc8d21'; })());

  console.log('3. capture + verify round trip (v2: leaves are hashes, binding recomputed locally)');
  const idPriv = bytesToHex((secp256k1 as any).utils.randomPrivateKey());
  const idPub = bytesToHex(secp256k1.getPublicKey(hexToBytes(idPriv), true));
  const seed = bytesToHex((secp256k1 as any).utils.randomPrivateKey());
  await SS.setItemAsync('kv_private_key', idPriv);
  await SS.setItemAsync('kv_public_key', idPub);
  await SS.setItemAsync('kv_lane_seed', seed);
  await SS.setItemAsync('kv_lane_seed_ok', '1');
  const rec = await ID.kvIdCommitRecord();
  ok('record builds', !('error' in rec));
  // OUR payload tx, raw fields exactly as the sender makes them (v0/0/0/seq 0)
  // real-world shape from Wayne's anchor: committed mass = KIP-9 STORAGE mass (50720),
  // while the REST 'mass' column reports the COMPUTE mass (2577) - the capture must
  // discover the right one from the input/output values, not trust the column.
  const ourTx = {
    version: 0,
    inputs: [{ prevTxId: rid(), prevIndex: 1, sequence: '0', sigScriptHex: '41' + 'cd'.repeat(64) + '01', sigOpCount: 1 }],
    outputs: [{ amount: '20000000', scriptVersion: 0, scriptHex: '20' + idPub.slice(2) + 'ac' }, { amount: '174440800', scriptVersion: 0, scriptHex: 'aa20' + 'ef'.repeat(32) + '87' }],
    lockTime: '0', subnetworkId: '00'.repeat(20), gas: '0', payloadHex: rec.payloadHex, mass: '50720',
  };
  ok('storage-mass formula reproduces the real committed mass', String(require('./kaspa_rest_tx').storageMass([199500000n], [20000000n, 174440800n])) === '50720');
  const txId = SPV.kvTxIdOf(ourTx);
  const ourHash = SPV.kvTxFullHash(ourTx);
  const otherHashes = [rid(), rid(), rid()];
  const blockLeaves = [otherHashes[0], ourHash, otherHashes[1], otherHashes[2]];
  const header = { hashMerkleRoot: SPV.kvMerkleRoot(blockLeaves), daaScore: '123456789', timestamp: '1765190000000' };
  const blockTxsJson = [
    { inputs: [], outputs: [], verboseData: { transactionId: rid(), hash: otherHashes[0], mass: '0' } },
    { inputs: ourTx.inputs.map((i) => ({ previousOutpoint: { transactionId: i.prevTxId, index: i.prevIndex }, signatureScript: i.sigScriptHex, sigOpCount: i.sigOpCount })),
      outputs: ourTx.outputs.map((o) => ({ amount: o.amount, scriptPublicKey: { scriptPublicKey: o.scriptHex } })),
      verboseData: { transactionId: txId, hash: ourHash, mass: '2577' } }, // DECOY: compute mass, not the commitment
    { inputs: [], outputs: [], verboseData: { transactionId: rid(), hash: otherHashes[1], mass: '0' } },
    { inputs: [], outputs: [], verboseData: { transactionId: rid(), hash: otherHashes[2], mass: '0' } },
  ];
  (globalThis as any).fetch = async (url: string) => {
    const u = String(url);
    if (/\/transactions\//.test(u)) return { ok: true, json: async () => ({ block_hash: ['deadbeef'], block_time: 1765190000000, block_daa_score: '123456789', mass: '2577', inputs: [{ previous_outpoint_amount: '199500000' }] }) } as any;
    if (/\/blocks\//.test(u)) return { ok: true, json: async () => ({ header, transactions: blockTxsJson }) } as any;
    return { ok: false, status: 404, json: async () => ({}) } as any;
  };
  const cap = await SPV.kvCaptureIdProof(txId, rec.record, rec.payloadHex, 'mainnet');
  ok('capture succeeds: storage mass discovered from values, decoy column ignored', !!cap.proof && cap.merkleMismatch === false && cap.proof.tx.mass === '50720');
  const stored = await SPV.kvStoredIdProof();
  ok('v2 bundle persisted with our tx hash + raw fields', !!stored && stored.v === 2 && stored.txHash === ourHash && stored.tx.payloadHex === rec.payloadHex);
  const v = SPV.kvIdProofVerify(stored);
  ok('offline verify passes every hard check', v.ok === true, JSON.stringify(v.checks));
  ok('the PoW seam is reported, not glossed', String(v.checks.headerPowBinding).includes('not-captured') && (v as any).anchoredToWork === false);

  console.log('4. tampering fails by name');
  const t1 = JSON.parse(JSON.stringify(stored)); t1.blockTxHashes = t1.blockTxHashes.filter((x: string) => x !== ourHash);
  ok('our hash removed from leaves -> txHashInBlock fails', SPV.kvIdProofVerify(t1).ok === false && SPV.kvIdProofVerify(t1).checks.txHashInBlock === false);
  const t2 = JSON.parse(JSON.stringify(stored)); t2.blockTxHashes[0] = rid();
  ok('swapped leaf -> merkleRoot fails', SPV.kvIdProofVerify(t2).checks.merkleRoot === false);
  const t3 = JSON.parse(JSON.stringify(stored)); t3.record.d.idnext = '00'.repeat(32);
  ok('edited commitment -> record signature fails', SPV.kvIdProofVerify(t3).checks.recordSigned === false);
  const t4 = JSON.parse(JSON.stringify(stored)); t4.tx.outputs[0].amount = '21000000';
  const v4 = SPV.kvIdProofVerify(t4);
  ok('edited raw tx -> local id/hash recompute fails', v4.checks.txIdRecomputed === false && v4.checks.txHashRecomputed === false);
  const t5 = JSON.parse(JSON.stringify(stored)); t5.payloadHex = P.buildPayloadHex(P.signRecord({ k: 'identity', v: 1, o: idPub, t: 9, d: { idnext: '11'.repeat(32) } }, idPriv));
  ok('payload/record mismatch caught', SPV.kvIdProofVerify(t5).checks.payloadMatchesRecord === false);
  ok('a v1 bundle is refused by name (re-capture message)', (() => { const r = SPV.kvIdProofVerify({ v: 1, record: stored.record }); return r.ok === false && String(r.checks.bundleVersion).includes('re-capture'); })());

  console.log('5. a live merkle mismatch is flagged at capture, bundle still kept');
  mem.delete('kv_id_commit_proof');
  const badHeader = { ...header, hashMerkleRoot: '22'.repeat(32) };
  (globalThis as any).fetch = async (url: string) => {
    const u = String(url);
    if (/\/transactions\//.test(u)) return { ok: true, json: async () => ({ block_hash: ['deadbeef'], block_time: 1, block_daa_score: '5', mass: '2577', inputs: [{ previous_outpoint_amount: '199500000' }] }) } as any;
    if (/\/blocks\//.test(u)) return { ok: true, json: async () => ({ header: badHeader, transactions: blockTxsJson }) } as any;
    return { ok: false, status: 404, json: async () => ({}) } as any;
  };
  const cap2 = await SPV.kvCaptureIdProof(txId, rec.record, rec.payloadHex, 'mainnet');
  ok('mismatch surfaces loudly', cap2.merkleMismatch === true && !!cap2.proof && cap2.proof.merkleOkAtCapture === false);

  console.log('6. a broken stored bundle is REPLACED on the next status check');
  ok('broken bundle is on disk', (await SPV.kvStoredIdProof()).merkleOkAtCapture === false);
  (globalThis as any).fetch = async (url: string) => {
    const u = String(url);
    if (/\/addresses\//.test(u)) return { ok: true, json: async () => ([{ payload: rec.payloadHex, transaction_id: txId, block_time: 1765190000000 }]) } as any;
    if (/\/transactions\//.test(u)) return { ok: true, json: async () => ({ block_hash: ['deadbeef'], block_time: 1765190000000, block_daa_score: '123456789', mass: '2577', inputs: [{ previous_outpoint_amount: '199500000' }] }) } as any;
    if (/\/blocks\//.test(u)) return { ok: true, json: async () => ({ header, transactions: blockTxsJson }) } as any;
    return { ok: false, status: 404, json: async () => ({}) } as any;
  };
  const st = await ID.kvIdCommitStatus();
  ok('status re-captures over the broken bundle', st.state === 'committed' && (st as any).proofRecaptured === true && (st as any).merkleMismatch !== true);
  const fixed = await SPV.kvStoredIdProof();
  ok('stored bundle is now v2 + clean and verifies', fixed.v === 2 && fixed.merkleOkAtCapture === true && SPV.kvIdProofVerify(fixed).ok === true);

  console.log('7. KV_BLOCK_POW: full header captured, block hash + proof-of-work checked');
  const BP = require('./kv_block_pow');
  const fullH: any = { version: 2, parentsByLevel: [[rid(), rid()], [rid()], [rid()]], hashMerkleRoot: SPV.kvMerkleRoot(blockLeaves),
    acceptedIdMerkleRoot: rid(), utxoCommitment: rid(), timestamp: '1765190000000', bits: 0x207fffff, nonce: '0',
    daaScore: '123456789', blueScore: '123000000', blueWork: '31b86c2051193a8fba24c7', pruningPoint: rid() };
  for (let n = 0; n < 64 && !BP.kvCheckHeaderPow(fullH).powOk; n++) fullH.nonce = String(n + 1);
  ok('test header mined at the easy target', BP.kvCheckHeaderPow(fullH).powOk === true);
  const fullHash = BP.kvHeaderHash(fullH);
  const restHeader = { ...header, parents: [{ parentHashes: fullH.parentsByLevel[0] }] }; // REST: level 0 only
  ok('REST header (level 0 only) cannot reproduce the block hash', BP.kvHeaderHash({ ...fullH, parentsByLevel: [fullH.parentsByLevel[0]] }) !== fullHash);
  let liarFirst = true;
  const mkFetch = (served: any) => async (url: string) => {
    const u = String(url);
    if (/block-header/.test(u)) {
      if (liarFirst) { liarFirst = false; return { ok: true, json: async () => ({ ...served, nonce: '999' }) } as any; } // first relay lies
      return { ok: true, json: async () => served } as any;
    }
    if (/\/transactions\//.test(u)) return { ok: true, json: async () => ({ block_hash: [fullHash], block_time: 1765190000000, block_daa_score: '123456789', mass: '2577', inputs: [{ previous_outpoint_amount: '199500000' }] }) } as any;
    if (/\/blocks\//.test(u)) return { ok: true, json: async () => ({ header: restHeader, transactions: blockTxsJson }) } as any;
    return { ok: false, status: 404, json: async () => ({}) } as any;
  };
  (globalThis as any).fetch = mkFetch(fullH);
  const cap7 = await SPV.kvCaptureIdProof(txId, rec.record, rec.payloadHex, 'mainnet');
  ok('a relay serving a header that does not hash to the block is ignored, the next one accepted', !!cap7.proof?.fullHeader && BP.kvHeaderHash(cap7.proof.fullHeader) === fullHash);
  const v7 = SPV.kvIdProofVerify(cap7.proof);
  ok('block hash recomputed + header commits the merkle root + PoW passes', v7.ok === true && v7.checks.blockHashRecomputed === true && v7.checks.headerCommitsMerkle === true && v7.checks.proofOfWork === true && (v7 as any).anchoredToWork === true, JSON.stringify(v7.checks));
  ok('no seam message once the header is captured', v7.checks.headerPowBinding === undefined && String(v7.checks.workBits).includes('bits of work'));
  const t7a = JSON.parse(JSON.stringify(cap7.proof)); t7a.fullHeader.nonce = '12345';
  ok('edited header -> block hash fails -> bundle fails', SPV.kvIdProofVerify(t7a).ok === false && SPV.kvIdProofVerify(t7a).checks.blockHashRecomputed === false);
  const t7b = JSON.parse(JSON.stringify(cap7.proof)); t7b.fullHeader.bits = 0x1a0fffff; t7b.blockHash = BP.kvHeaderHash(t7b.fullHeader);
  ok('a header claiming real difficulty without the work fails proofOfWork', SPV.kvIdProofVerify(t7b).checks.proofOfWork === false && SPV.kvIdProofVerify(t7b).ok === false);
  const t7c = JSON.parse(JSON.stringify(cap7.proof)); t7c.fullHeader.hashMerkleRoot = rid(); t7c.blockHash = BP.kvHeaderHash(t7c.fullHeader);
  ok('a header for a different tx set fails headerCommitsMerkle', SPV.kvIdProofVerify(t7c).checks.headerCommitsMerkle === false);

  console.log('8. an older clean bundle gains the full header on the next status check');
  const old = JSON.parse(JSON.stringify(cap7.proof)); delete old.fullHeader; await SPV.kvSaveIdProof(old);
  liarFirst = false;
  const f8 = mkFetch(fullH);
  (globalThis as any).fetch = async (url: string) => {
    if (/\/addresses\//.test(String(url))) return { ok: true, json: async () => ([{ payload: rec.payloadHex, transaction_id: txId, block_time: 1765190000000 }]) } as any;
    return f8(url);
  };
  const st8 = await ID.kvIdCommitStatus();
  const up = await SPV.kvStoredIdProof();
  ok('status adds the header to the stored bundle', (st8 as any).proofRecaptured === true && !!up.fullHeader && (SPV.kvIdProofVerify(up) as any).anchoredToWork === true);

  console.log('9. KV_OTS on the bundle: stamp, verify coverage, upgrade');
  const good = await SPV.kvStoredIdProof();
  const pMsg = new TextEncoder().encode(SPV.kvProofMessage(good));
  const vbx = (b: Uint8Array) => [b.length, ...b];
  const pend = (uri: string) => { const u = new TextEncoder().encode(uri); return [0x00, ...hexToBytes('83dfe30d2ef90c8e'), ...vbx(Uint8Array.from([u.length, ...u]))]; };
  (globalThis as any).fetch = async (url: string) => {
    if (String(url).endsWith('/digest')) return { ok: true, arrayBuffer: async () => Uint8Array.from([0xf0, ...vbx(new Uint8Array(4).fill(7)), 0x08, ...pend(String(url).replace('/digest', ''))]).buffer } as any;
    return { ok: false, status: 404 } as any;
  };
  const tk = await SPV.kvProofOtsTick();
  const withOts = await SPV.kvStoredIdProof();
  ok('tick stamps the proof digest at the calendars', tk.changed === true && !!withOts.ots?.otsHex && require('./kv_ots').kvOtsInfo(withOts.ots.otsHex, pMsg).coversMessage === true);
  const v9 = SPV.kvIdProofVerify(withOts);
  ok('verify: timestamp covers this proof, reported pending', v9.ok === true && v9.checks.otsCoversProof === true && String(v9.checks.bitcoinTimestamp).startsWith('pending'));
  const forged = JSON.parse(JSON.stringify(withOts)); forged.txHash = rid();
  ok('a timestamp moved onto a different proof fails', SPV.kvIdProofVerify(forged).checks.otsCoversProof === false);
  ok('a second tick inside 2h does not hammer the calendars', (await SPV.kvProofOtsTick()).changed === false);
  const aged = await SPV.kvStoredIdProof(); aged.ots.stampedAt = Date.now() - 3 * 3600e3; await SPV.kvSaveIdProof(aged);
  const O9 = require('./kv_ots');
  const pa = O9.otsAttestations(O9.otsParseFile(hexToBytes(aged.ots.otsHex)).root).filter((a: any) => a.kind === 'pending');
  (globalThis as any).fetch = async (url: string) => {
    const hit = pa.find((a: any) => url === a.uri + '/timestamp/' + a.commitment);
    if (hit) return { ok: true, arrayBuffer: async () => Uint8Array.from([0x08, 0x00, ...hexToBytes('0588960d73d71901'), 3, 0xb9, 0x9b, 0x37]).buffer } as any;
    return { ok: false, status: 404 } as any;
  };
  const tk2 = await SPV.kvProofOtsTick();
  const v9b = SPV.kvIdProofVerify(await SPV.kvStoredIdProof());
  ok('after a few hours the tick upgrades to a Bitcoin block', tk2.changed === true && tk2.bitcoin!.length > 0 && String(v9b.checks.bitcoinTimestamp).startsWith('Bitcoin block'), JSON.stringify(tk2));

  console.log('10. KV_PROOF_LINK: each new anchor names the proof before it');
  const trail = await SPV.kvProofTrail();
  ok('captured proof joined the trail', trail.length >= 1 && trail[trail.length - 1].digest === SPV.kvProofDigest(good));
  const rec2 = await ID.kvIdCommitRecord();
  ok('next anchor record carries d.prev = previous proof digest (signed)', rec2.record.d.prev === SPV.kvProofDigest(good) && P.verifyRecord(rec2.record) === true);
  // build a second bundle for rec2, in a later block
  const tx2 = { ...ourTx, inputs: [{ ...ourTx.inputs[0], prevTxId: rid() }], payloadHex: rec2.payloadHex };
  const h2 = SPV.kvTxFullHash(tx2);
  const leaves2 = [rid(), h2];
  const b2 = { ...good, record: rec2.record, payloadHex: rec2.payloadHex, tx: tx2, txId: SPV.kvTxIdOf(tx2), txHash: h2, blockHash: rid(),
    header: { hashMerkleRoot: SPV.kvMerkleRoot(leaves2) }, blockTxHashes: leaves2, blockTime: Number(good.blockTime) + 1000, fullHeader: undefined, ots: undefined };
  ok('second bundle verifies on its own and reports its link', SPV.kvIdProofVerify(b2).ok === true && String(SPV.kvIdProofVerify(b2).checks.linkedTo).startsWith('earlier proof'));
  const g0 = { ...good, ots: undefined };
  const tv = SPV.kvProofTrailVerify([g0, b2]);
  ok('trail [first, second] verifies', tv.ok === true, JSON.stringify(tv.links));
  ok('reordered trail fails', SPV.kvProofTrailVerify([b2, g0]).ok === false);
  const b2early = { ...b2, blockTime: Number(good.blockTime) - 1 };
  ok('a linked proof dated before its predecessor fails', SPV.kvProofTrailVerify([g0, b2early]).ok === false);
  const other = JSON.parse(JSON.stringify(g0)); other.blockHash = rid();
  ok('a different predecessor (one swapped out) breaks the link', SPV.kvProofTrailVerify([other, b2]).ok === false);
  ok('trail given only the later proof says a predecessor is missing', String(SPV.kvProofTrailVerify([b2]).links[0]).includes('not supplied'));

  console.log('11. KV_EVIDENCE - other records get the same proof + Bitcoin stamp, kept on the phone');
  const EV = require('./kv_evidence');
  const anchorBefore = JSON.stringify(await SPV.kvStoredIdProof());
  await EV.kvEvidenceAdd('pledge', txId, rec.record, rec.payloadHex);
  await EV.kvEvidenceAdd('pledge', txId, rec.record, rec.payloadHex);
  ok('added once (duplicates ignored)', (await EV.kvEvidenceList()).length === 1);
  liarFirst = false;
  const f11 = mkFetch(fullH);
  (globalThis as any).fetch = async (url: string, o: any) => {
    if (String(url).endsWith('/digest')) return { ok: true, arrayBuffer: async () => Uint8Array.from([0xf0, ...vbx(new Uint8Array(4).fill(7)), 0x08, ...pend(String(url).replace('/digest', ''))]).buffer } as any;
    return f11(url);
  };
  const e1 = await EV.kvEvidenceTick('mainnet');
  const ei = (await EV.kvEvidenceList())[0];
  ok('tick captures the inclusion proof (tx, merkle, header) and the full header', e1.captured === 1 && !!ei.proof && !!ei.proof.fullHeader, JSON.stringify(e1));
  ok('the anchor proof slot is NOT overwritten', JSON.stringify(await SPV.kvStoredIdProof()) === anchorBefore);
  const e2 = await EV.kvEvidenceTick('mainnet');
  ok('the same tick stamped it on the Bitcoin calendars; the next one leaves it alone', e1.stamped === 1 && e2.stamped === 0 && e2.captured === 0 && !!(await EV.kvEvidenceList())[0].proof.ots);
  const ev1 = EV.kvEvidenceVerify((await EV.kvEvidenceList())[0]);
  ok('verifies like the anchor: signature, tx, merkle, work, timestamp coverage', ev1.ok === true && /bits of work/.test(ev1.work) && /pending/.test(ev1.bitcoin), JSON.stringify(ev1.checks));
  const ex1 = JSON.parse(await EV.kvEvidenceExport());
  ok('export: one file with the anchor, every record and its proof, plus how to verify', ex1.kind === 'KV_EVIDENCE1' && ex1.records.length === 1 && !!ex1.records[0].proof && ex1.howToVerify.length === 5 && !!ex1.anchor);
  const tmp1 = JSON.parse(JSON.stringify((await EV.kvEvidenceList())[0])); tmp1.proof.record.d.x = 1;
  ok('an edited record fails verification', EV.kvEvidenceVerify(tmp1).ok === false);
  ok('a not-yet-captured item reports why', EV.kvEvidenceVerify({ kind: 'break', txId: 'a'.repeat(64), record: {}, payloadHex: '', addedAt: 0, lastError: 'tx not in a block yet' }).checks.proof.includes('not in a block'));

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  if (fail) process.exit(1);
})();
