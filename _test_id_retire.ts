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

  console.log('W. KV_WOTS - hash-only signature over the retirement');
  const W = require('./kv_wots');
  const ws = new Uint8Array(32).fill(9); const wpk0 = W.wotsPublicKey(ws);
  const wm = new TextEncoder().encode('m1'); const wsig = W.wotsSign(ws, wm);
  ok('wots: sign/verify, 1088-byte signature', wsig.length === 1088 && W.wotsVerify(wpk0, wm, wsig) === true);
  ok('wots: other message fails', W.wotsVerify(wpk0, new TextEncoder().encode('m2'), wsig) === false);
  const flip = Uint8Array.from(wsig); flip[100] ^= 1;
  ok('wots: one flipped bit fails', W.wotsVerify(wpk0, wm, flip) === false);
  ok('wots: base64 round trip', W.wotsVerify(wpk0, wm, W.wotsFromB64(W.wotsToB64(wsig))) === true);
  ok('anchor commits the hash-only key (d.wpk = seed-derived WOTS pk)', anc.record.d.wpk === (await ID.kvIdWotsPk()));
  await new Promise((r) => setTimeout(r, 50)); IC._kvChainResetForTest(); mem.delete('kv_idchain_pins'); await IC.kvChainWarm();
  IC.kvChainNoteBlockTime(anc.record, 1_000_000); P.verifyRecord(anc.record);
  IC.kvChainNoteBlockTime(rr.record, 2_000_000); P.verifyRecord(rr.record);
  const rinfo = IC.kvChainRetired(idPub);
  ok('retirement registered, hand-over WAITING for the hash-only signature', !!rinfo && rinfo.pq === 'waiting');
  const pq = await RT.kvRetirePqRecord(rr.record);
  ok('companion builds and fits one payload (<= 2048 bytes)', !('error' in pq) && pq.payloadHex.length / 2 <= 2048, String((pq as any).error || pq.payloadHex.length / 2));
  const forgedPq = JSON.parse(JSON.stringify(pq.record)); forgedPq.d.w = W.wotsToB64(W.wotsSign(new Uint8Array(32).fill(1), new TextEncoder().encode('x')));
  const forgedPqSigned = P.signRecord(await IC.kvChainStamp({ k: 'retirepq', v: 1, o: idPub, t: Date.now(), d: forgedPq.d }, idPub), idPriv);
  IC.kvChainNoteBlockTime(forgedPqSigned, 3_600_000);
  ok('companion with a wrong hash-only signature is rejected (even with a seed link)', P.verifyRecord(forgedPqSigned) === false && IC.kvChainRetired(idPub).pq === 'waiting');
  const wrongRs = P.signRecord(await IC.kvChainStamp({ k: 'retirepq', v: 1, o: idPub, t: Date.now(), d: { ...pq.record.d, rs: 'ab'.repeat(16) } }, idPub), idPriv);
  IC.kvChainNoteBlockTime(wrongRs, 3_650_000);
  ok('companion for a different retirement is rejected', P.verifyRecord(wrongRs) === false);
  IC.kvChainNoteBlockTime(pq.record, 3_700_000);
  ok('genuine companion lands AFTER the retirement and is accepted', P.verifyRecord(pq.record) === true);
  ok('hand-over now CONFIRMED with hash-only cryptography', IC.kvChainRetired(idPub).pq === 'confirmed' && IC.kvChainRetirePq(idPub) === 'confirmed');
  const again = await RT.kvRetirePqRecord(rr.record);
  ok('re-signing the SAME retirement is allowed (identical message)', !('error' in again) && again.record.d.w === pq.record.d.w);
  const otherRet = JSON.parse(JSON.stringify(rr.record)); otherRet.sig = 'cd'.repeat(64);
  const refuse = await RT.kvRetirePqRecord(otherRet);
  ok('one-time guard: a DIFFERENT retirement is refused', 'error' in refuse && /DIFFERENT/.test(refuse.error));
  const lateStore = P.signRecord(await IC.kvChainStamp({ k: 'store', v: 1, o: idPub, t: Date.now(), d: { name: 'x' } }, idPub), idPriv);
  IC.kvChainNoteBlockTime(lateStore, 3_800_000);
  ok('the companion exemption does not reopen the old key for anything else', P.verifyRecord(lateStore) === false);

  console.log('W2. companion arriving BEFORE the retirement; no wpk = old behavior');
  IC._kvChainResetForTest(); mem.delete('kv_idchain_pins'); mem.delete('kv_idchain_used');
  const id2 = rid(); const pub2 = bytesToHex(secp256k1.getPublicKey(hexToBytes(id2), true));
  await SS.setItemAsync('kv_private_key', id2); await SS.setItemAsync('kv_public_key', pub2);
  await SS.setItemAsync('kv_lane_seed', rid()); await SS.deleteItemAsync?.('kv_wots_used_1'); await SS.setItemAsync('kv_wots_used_1', '');
  await IC.kvChainWarm();
  const anc2 = await ID.kvIdCommitRecord(); IC.kvChainNoteBlockTime(anc2.record, 10_000_000);
  ok('second identity anchored with wpk', P.verifyRecord(anc2.record) === true && IC.kvChainRetirePq(pub2) === 'not-retired');
  const rrW2 = await RT.kvRetireRecord();
  const pq2 = await RT.kvRetirePqRecord(rrW2.record);
  IC.kvChainNoteBlockTime(pq2.record, 10_100_000);
  ok('companion first: held, not yet effective', P.verifyRecord(pq2.record) === true && IC.kvChainRetired(pub2) === null);
  IC.kvChainNoteBlockTime(rrW2.record, 10_200_000);
  ok('retirement arrives: confirmed immediately from the held companion', P.verifyRecord(rrW2.record) === true && IC.kvChainRetired(pub2).pq === 'confirmed');
  const fx1 = await RT.kvRetireRecordFixed(); const fx2 = await RT.kvRetireRecordFixed();
  ok('the retirement is fixed once built (reused verbatim)', !('error' in fx1) && fx1.record.sig === fx2.record.sig);

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  if (fail) process.exit(1);
})();
