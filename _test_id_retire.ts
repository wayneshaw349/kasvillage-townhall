// KV_ID_RETIRE + KV_PROOF_KIT unit test.
// run: npx -y tsx _test_id_retire.ts
import { schnorr, secp256k1 } from '@noble/curves/secp256k1';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils';

(globalThis as any).__DEV__ = false;
const mem = new Map<string, string>();
const AS = { getItem: async (k: string) => (mem.has(k) ? mem.get(k)! : null), setItem: async (k: string, v: string) => { mem.set(k, v); }, removeItem: async (k: string) => { mem.delete(k); } };
const Module = require('module');
const _load = Module._load;
Module._load = function (request: string, ...args: any[]) {
  if (request === '@react-native-async-storage/async-storage') return { __esModule: true, default: AS, ...AS };
  if (request === 'expo/fetch') return {};
  return _load.call(this, request, ...args);
};
const _orig = Module._resolveFilename;
Module._resolveFilename = function (request: string, ...args: any[]) {
  if (request === 'expo-secure-store' || request === 'expo-crypto' || request === 'react-native') return _orig.call(this, './_test_stubs/' + request + '.js', ...args);
  if (/^expo-|^@react-native-async-storage/.test(request)) return _orig.call(this, './_test_stubs/generic.js', ...args);
  return _orig.call(this, request, ...args);
};
const SS = require('expo-secure-store');
const P = require('./kaspa_payload');
const IC = require('./kv_id_chain');
const ID = require('./kv_id_commit');
const RT = require('./kv_id_retire');
const PK = require('./kv_id_proofkit');

let pass = 0, fail = 0;
const ok = (n: string, c: boolean, x = '') => { if (c) { pass++; console.log('  ok  ' + n); } else { fail++; console.log('  FAIL ' + n + (x ? ' - ' + x : '')); } };
const rid = () => bytesToHex((secp256k1 as any).utils.randomPrivateKey());

(async () => {
  const idPriv = rid();
  const idPub = bytesToHex(secp256k1.getPublicKey(hexToBytes(idPriv), true));
  await SS.setItemAsync('kv_private_key', idPriv);
  await SS.setItemAsync('kv_public_key', idPub);
  await SS.setItemAsync('kv_lane_seed', rid());
  await SS.setItemAsync('kv_lane_seed_ok', '1');
  await IC.kvChainWarm();

  console.log('1. anchor teaches readers the committed successor');
  const anc = await ID.kvIdCommitRecord();
  IC.kvChainNoteBlockTime(anc.record, 1_000_000);
  ok('anchor verifies (pins the chain + learns idnext)', P.verifyRecord(anc.record) === true);
  const early = P.signRecord(await IC.kvChainStamp({ k: 'store', v: 1, o: idPub, t: Date.now(), d: { name: 'before retirement' } }, idPub), idPriv);
  IC.kvChainNoteBlockTime(early, 1_500_000);
  ok('normal stamped record before retirement passes', P.verifyRecord(early) === true);

  console.log('2. retire record - old key + seed link + committed successor');
  const rr = await RT.kvRetireRecord();
  ok('builds', !('error' in rr), (rr as any).error);
  const nk = await ID.kvIdNextKey();
  ok('names the committed successor', rr.record.d.to === nk.xonlyPubkeyHex && ID.kvIdCommitHash(rr.record.d.to) === anc.record.d.idnext);
  ok('pure check passes against the anchored idnext', IC.kvRetireCheck(rr.record, anc.record.d.idnext).ok === true);
  const wrongTo = JSON.parse(JSON.stringify(rr.record)); const evil = rid();
  wrongTo.d.to = bytesToHex(schnorr.getPublicKey(hexToBytes(evil)));
  wrongTo.d.sig2 = bytesToHex(schnorr.sign(IC.kvRetireMsg(idPub.slice(2), wrongTo.d.to), hexToBytes(evil)));
  ok('a thief naming THEIR successor fails the anchor commitment', IC.kvRetireCheck(wrongTo, anc.record.d.idnext).ok === false);
  const noSig2 = JSON.parse(JSON.stringify(rr.record)); noSig2.d.sig2 = '00'.repeat(64);
  ok('successor must co-sign', IC.kvRetireCheck(noSig2, anc.record.d.idnext).ok === false);
  const bareRetire = P.signRecord({ k: 'retire', v: 1, o: idPub, t: Date.now(), d: rr.record.d }, idPriv);
  IC.kvChainNoteBlockTime(bareRetire, 1_900_000);
  ok('cracked key WITHOUT the seed cannot retire (no chain link -> rejected)', P.verifyRecord(bareRetire) === false);

  console.log('3. readers enforce the retirement');
  IC.kvChainNoteBlockTime(rr.record, 2_000_000);
  ok('genuine retire record accepted and registered', P.verifyRecord(rr.record) === true && !!IC.kvChainRetired(idPub) && IC.kvChainRetired(idPub).to === nk.xonlyPubkeyHex);
  ok('records that landed BEFORE retirement still pass', P.verifyRecord(early) === true);
  const late = P.signRecord(await IC.kvChainStamp({ k: 'store', v: 1, o: idPub, t: Date.now(), d: { name: 'after retirement' } }, idPub), idPriv);
  IC.kvChainNoteBlockTime(late, 2_500_000);
  ok('old key\'s record landing AFTER retirement is rejected - even with a valid seed link', P.verifyRecord(late) === false);
  const nolanding = P.signRecord(await IC.kvChainStamp({ k: 'store', v: 1, o: idPub, t: Date.now(), d: { name: 'unknown landing' } }, idPub), idPriv);
  ok('old key\'s record with unknown landing time is rejected', P.verifyRecord(nolanding) === false);
  const succPub = '02' + nk.xonlyPubkeyHex;
  const succRec = P.signRecord(await IC.kvChainStamp({ k: 'store', v: 1, o: succPub, t: Date.now(), d: { name: 'successor speaks' } }, succPub), nk.privateKeyHex);
  IC.kvChainNoteBlockTime(succRec, 3_000_000);
  ok('successor\'s stamped records are accepted on the inherited chain', P.verifyRecord(succRec) === true);
  const rr3 = await RT.kvRetireRecord(); // a repost of the retirement changes nothing
  IC.kvChainNoteBlockTime(rr3.record, 3_500_000);
  ok('retirement is registered once; the successor cannot be swapped later', P.verifyRecord(rr3.record) === true && IC.kvChainRetired(idPub).to === nk.xonlyPubkeyHex && IC.kvChainRetired(idPub).retiredT === 2_000_000);

  console.log('4. retirement needs the anchor first');
  await new Promise((r) => setTimeout(r, 50)); IC._kvChainResetForTest(); mem.delete('kv_idchain_pins'); await IC.kvChainWarm();
  const rr2 = await RT.kvRetireRecord();
  IC.kvChainNoteBlockTime(rr2.record, 5_000_000);
  ok('a retire seen by a phone that never saw the anchor is not trusted', P.verifyRecord(rr2.record) === false && IC.kvChainRetired(idPub) === null);

  console.log('5. readiness lists what still depends on the old key');
  await SS.setItemAsync('kv_lane_seed_ok', '0');
  (globalThis as any).fetch = async () => ({ ok: false, status: 503, json: async () => ({}) });
  const rd = await RT.kvRetireReadiness('mainnet');
  ok('not ready, and says why (seed off, chain unreachable)', rd.ready === false && rd.blockers.some((b: any) => /seed/i.test(b.what)), JSON.stringify(rd.blockers));
  await SS.setItemAsync('kv_lane_seed_ok', '1');

  console.log('6. Identity Proof Kit - prove it\'s me with a fresh seed link');
  await new Promise((r) => setTimeout(r, 50)); IC._kvChainResetForTest(); mem.delete('kv_idchain_pins'); await IC.kvChainWarm();
  const anchorTx = rid();
  mem.set('kv_id_commit_proof', JSON.stringify({ v: 2, txId: anchorTx }));
  const ch = PK.kvProofKitChallenge();
  ok('challenge format', /^KVCH1\|[0-9a-f]{32}\|\d+$/.test(ch));
  const an = await PK.kvProofKitAnswer(ch);
  ok('answer builds', !('error' in an), (an as any).error);
  const c1 = PK.kvProofKitCheck(an.answer, ch);
  ok('offline checks all pass', c1.ok === true, JSON.stringify(c1.checks));
  ok('wrong challenge fails', PK.kvProofKitCheck(an.answer, PK.kvProofKitChallenge()).ok === false);
  ok('stale answer fails (15 min)', PK.kvProofKitCheck(an.answer, ch, { now: Date.now() + 16 * 60000 }).ok === false);
  ok('replay of an OLDER link fails freshness', PK.kvProofKitCheck(an.answer, ch, { seenMinCi: c1.ci! }).ok === false);
  const raw = JSON.parse(decodeURIComponent(escape(atob(an.answer.slice(6)))));
  const forged = { ...raw, cl: rid() }; const { sig: _s, ...fb } = forged;
  const canon = (o: any) => '{' + Object.keys(o).sort().map((x) => JSON.stringify(x) + ':' + JSON.stringify(o[x])).join(',') + '}';
  forged.sig = bytesToHex(schnorr.sign(require('@noble/hashes/sha256').sha256(new TextEncoder().encode(canon(fb))), hexToBytes(idPriv)));
  const fAns = 'KVIP1|' + btoa(unescape(encodeURIComponent(JSON.stringify(forged))));
  const cf = PK.kvProofKitCheck(fAns, ch);
  ok('cracked key without the seed: forged link fails (even with a valid key signature)', cf.ok === false && cf.checks.identitySignature === true && cf.checks.seedLink === false);
  const other = rid();
  const stolen = { ...raw, o: bytesToHex(secp256k1.getPublicKey(hexToBytes(other), true)) }; const { sig: _s2, ...sb } = stolen;
  stolen.sig = bytesToHex(schnorr.sign(require('@noble/hashes/sha256').sha256(new TextEncoder().encode(canon(sb))), hexToBytes(other)));
  // offline it is self-consistent; the ANCHOR check is what ties the chain to the identity
  const sAns = 'KVIP1|' + btoa(unescape(encodeURIComponent(JSON.stringify(stolen))));
  const ancRec = (await ID.kvIdCommitRecord()).record;
  (globalThis as any).fetch = async (url: string) => {
    if (String(url).includes('/transactions/' + anchorTx)) return { ok: true, json: async () => ({ payload: P.buildPayloadHex(ancRec), block_time: 1765000000000 }) } as any;
    return { ok: false, status: 404, json: async () => ({}) } as any;
  };
  const v1 = await PK.kvProofKitVerify(an.answer, ch, 'mainnet');
  ok('full verify: anchor on chain belongs to this identity and declares this chain', v1.ok === true && v1.checks.anchorOnChain === true && v1.checks.anchorDeclaresThisChain === true, JSON.stringify(v1.checks));
  const v2 = await PK.kvProofKitVerify(sAns, ch, 'mainnet');
  ok('someone replaying the links under ANOTHER key fails the anchor check', v2.ok === false && v2.checks.anchorOnChain === false);
  const ch2 = PK.kvProofKitChallenge(); const an2 = await PK.kvProofKitAnswer(ch2);
  const v3 = await PK.kvProofKitVerify(an2.answer, ch2, 'mainnet');
  ok('a second proof later uses a newer link and passes', v3.ok === true && v3.ci! < v1.ci!);
  const v4 = await PK.kvProofKitVerify(an.answer, ch, 'mainnet');
  ok('the first (older) answer replayed after that fails', v4.ok === false && v4.checks.newerThanSeen === false);

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  if (fail) process.exit(1);
})();
