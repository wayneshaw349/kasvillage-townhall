// KV_ID_COMMIT unit test - identity anchored to the money seed.
// run: npx -y tsx _test_id_commit.ts
import { schnorr, secp256k1 } from '@noble/curves/secp256k1';
import { sha256 } from '@noble/hashes/sha256';
import { bytesToHex, hexToBytes, utf8ToBytes } from '@noble/hashes/utils';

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
const ID = require('./kv_id_commit');
const P = require('./kaspa_payload');
const { kaspaAddressFromXOnly } = require('./wallet_registration_v2');

let pass = 0, fail = 0;
const ok = (n: string, c: boolean, x = '') => { if (c) { pass++; console.log('  ok  ' + n); } else { fail++; console.log('  FAIL ' + n + (x ? ' - ' + x : '')); } };

(async () => {
  const idPriv = bytesToHex((secp256k1 as any).utils.randomPrivateKey());
  const idPub = bytesToHex(secp256k1.getPublicKey(hexToBytes(idPriv), true));
  const idAddr = kaspaAddressFromXOnly(hexToBytes(idPub.slice(2)), 'kaspa');
  const seed = bytesToHex((secp256k1 as any).utils.randomPrivateKey());
  await SS.setItemAsync('kv_private_key', idPriv);
  await SS.setItemAsync('kv_public_key', idPub);

  console.log('1. successor key gated on the seed');
  ok('no seed -> no successor key', (await ID.kvIdNextKey()) === null);
  await SS.setItemAsync('kv_lane_seed', seed);
  ok('unverified seed -> still none (paper first)', (await ID.kvIdNextKey()) === null);
  await SS.setItemAsync('kv_lane_seed_ok', '1');
  const nk = await ID.kvIdNextKey();
  ok('active seed -> successor derives', !!nk && /^[0-9a-f]{64}$/.test(nk.xonlyPubkeyHex));
  const nk2 = await ID.kvIdNextKey();
  ok('deterministic', nk2.privateKeyHex === nk.privateKeyHex);
  const expect = bytesToHex(sha256(utf8ToBytes(seed + 'KV-ID-NEXT-V1' + '1')));
  ok('derivation = sha256(seed + tag + n)', nk.privateKeyHex === expect);
  ok('successor != identity key', nk.privateKeyHex !== idPriv);
  ok('successor key verifies its own signatures (rotation-ready)', schnorr.verify(schnorr.sign(new Uint8Array(32).fill(7), hexToBytes(nk.privateKeyHex)), new Uint8Array(32).fill(7), hexToBytes(nk.xonlyPubkeyHex)));

  console.log('2. commitment record');
  const rec = await ID.kvIdCommitRecord();
  ok('record builds', !('error' in rec));
  ok('record is k=identity with d.idnext = tagged hash of the successor', rec.record.k === 'identity' && rec.record.d.idnext === ID.kvIdCommitHash(nk.xonlyPubkeyHex));
  ok('signed by the identity key (verifies)', P.verifyRecord(rec.record));
  const tampered = { ...rec.record, d: { idnext: ID.kvIdCommitHash(bytesToHex(schnorr.getPublicKey((secp256k1 as any).utils.randomPrivateKey()))) } };
  ok('tampered hash fails the signature', !P.verifyRecord(tampered));
  ok('hash reveals nothing (one-way, successor absent from record)', !JSON.stringify(rec.record).includes(nk.xonlyPubkeyHex) && !JSON.stringify(rec.record).includes(nk.privateKeyHex));

  console.log('3. earliest-wins from the chain');
  const tx = (payloadHex: string, t: number) => ({ transaction_id: bytesToHex(sha256(utf8ToBytes('t' + t))).slice(0, 64), payload: payloadHex, block_time: t });
  const otherHash = ID.kvIdCommitHash(bytesToHex(schnorr.getPublicKey((secp256k1 as any).utils.randomPrivateKey())));
  const foreignRec = P.signRecord({ k: 'identity', v: 1, o: idPub, t: 1, d: { idnext: otherHash } }, idPriv); // same signer, different (older) successor hash
  const strangerPriv = bytesToHex((secp256k1 as any).utils.randomPrivateKey());
  const strangerRec = P.signRecord({ k: 'identity', v: 1, o: bytesToHex(secp256k1.getPublicKey(hexToBytes(strangerPriv), true)), t: 1, d: { idnext: otherHash } }, strangerPriv);
  const forged = { ...P.signRecord({ k: 'identity', v: 1, o: idPub, t: 1, d: { idnext: otherHash } }, strangerPriv) }; // claims to be us, signed by someone else
  let chain: any[] = [];
  (globalThis as any).fetch = async (url: string) => {
    if (/full-transactions/.test(String(url))) return { ok: true, json: async () => chain } as any;
    return { ok: false, status: 404, json: async () => ({}) } as any;
  };
  let st = await ID.kvIdCommitStatus();
  ok('empty chain -> none', st.state === 'none' && st.count === 0);
  chain = [tx(P.buildPayloadHex(rec.record), 500)];
  st = await ID.kvIdCommitStatus();
  ok('our commitment -> committed', st.state === 'committed' && st.count === 1);
  chain = [tx(P.buildPayloadHex(rec.record), 500), tx(P.buildPayloadHex(foreignRec), 100)];
  st = await ID.kvIdCommitStatus();
  ok('EARLIER different commitment wins -> foreign (alarm)', st.state === 'foreign' && st.count === 2 && st.earliestT === 100);
  chain = [tx(P.buildPayloadHex(rec.record), 500), tx(P.buildPayloadHex(forged), 100)];
  st = await ID.kvIdCommitStatus();
  ok('forged record (wrong signature) is ignored even if earlier', st.state === 'committed');
  chain = [tx(P.buildPayloadHex(rec.record), 500), tx(P.buildPayloadHex(strangerRec), 100)];
  st = await ID.kvIdCommitStatus();
  ok("someone else's own identity record does not touch ours", st.state === 'committed' && st.count === 1);
  chain = [tx(P.buildPayloadHex(foreignRec), 700), tx(P.buildPayloadHex(rec.record), 500)];
  st = await ID.kvIdCommitStatus();
  ok('our EARLIER commitment beats a later different one', st.state === 'committed' && st.count === 2);

  console.log('4. publish guards');
  chain = [tx(P.buildPayloadHex(foreignRec), 100)];
  const pb = await ID.kvIdPublishCommit();
  ok('publish refuses over a foreign earliest commitment', pb.error !== undefined && /DIFFERENT/.test(pb.error));
  chain = [tx(P.buildPayloadHex(rec.record), 100)];
  const pb2 = await ID.kvIdPublishCommit();
  ok('publish is idempotent once committed', pb2.already === true);
  void idAddr;

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  if (fail) process.exit(1);
})();
