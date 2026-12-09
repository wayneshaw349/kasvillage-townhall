// KV_ID_CHAIN unit test - one-time hash links prove the seed on every record.
// run: npx -y tsx _test_id_chain.ts
import { secp256k1 } from '@noble/curves/secp256k1';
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
const IC = require('./kv_id_chain');
const P = require('./kaspa_payload');

let pass = 0, fail = 0;
const ok = (n: string, c: boolean, x = '') => { if (c) { pass++; console.log('  ok  ' + n); } else { fail++; console.log('  FAIL ' + n + (x ? ' - ' + x : '')); } };

(async () => {
  const idPriv = bytesToHex((secp256k1 as any).utils.randomPrivateKey());
  const idPub = bytesToHex(secp256k1.getPublicKey(hexToBytes(idPriv), true));
  const seed = bytesToHex((secp256k1 as any).utils.randomPrivateKey());
  await SS.setItemAsync('kv_private_key', idPriv);
  await SS.setItemAsync('kv_public_key', idPub);

  console.log('1. chain gated on the seed');
  ok('no seed -> no top', (await IC.kvChainTop()) === null);
  const recNoSeed = await IC.kvChainStamp({ k: 'store', v: 1, o: idPub, t: Date.now(), d: {} }, idPub);
  ok('no seed -> record unstamped (today behavior)', recNoSeed.ci === undefined && recNoSeed.cl === undefined);
  await SS.setItemAsync('kv_lane_seed', seed);
  ok('unverified seed still refuses', (await IC.kvChainTop()) === null);
  await SS.setItemAsync('kv_lane_seed_ok', '1');
  const top = await IC.kvChainTop();
  ok('active seed -> top (lN), n=1000', !!top && /^[0-9a-f]{64}$/.test(top.top) && top.n === 1000);

  console.log('2. derivation math (S/KEY)');
  // recompute independently: l0 = sha256(seed+'KV-ID-CHAIN-V1'); li = sha256(l(i-1)); top = l1000
  let v = sha256(utf8ToBytes(seed + 'KV-ID-CHAIN-V1'));
  const links: string[] = [bytesToHex(v)];
  for (let i = 1; i <= 1000; i++) { v = sha256(v); links.push(bytesToHex(v)); }
  ok('top matches independent recompute', top.top === links[1000]);
  ok('verify math: hash l(i) up to the top', IC.kvChainVerifyLink(top.top, 1000, 997, links[997]) && !IC.kvChainVerifyLink(top.top, 1000, 996, links[997]));
  ok('n cap: a 1e6-length chain claim refused (reader DoS)', IC.kvChainVerifyLink(top.top, 1000000, 5, links[5]) === false);

  console.log('3. reveal consumes downward, persists BEFORE returning');
  const r1 = await IC.kvChainReveal();
  ok('first reveal = l999 (index 999)', r1.ci === 999 && r1.cl === links[999] && r1.cn === 1000);
  ok('counter persisted', (await SS.getItemAsync('kv_idchain_used')) === '1');
  const r2 = await IC.kvChainReveal();
  ok('second reveal = l998, never reuses', r2.ci === 998 && r2.cl === links[998]);
  const st = await IC.kvChainStatus();
  ok('status counts', st.used === 2 && st.left === 998);

  console.log('4. stamped records: link inside the SIGNED bytes');
  const stamped = P.signRecord(await IC.kvChainStamp({ k: 'store', v: 1, o: idPub, t: Date.now(), d: { name: 'Shop' } }, idPub), idPriv);
  ok('record carries ci/cl/cn and still sig-verifies', stamped.ci === 997 && stamped.cl === links[997] && P.verifyRecord(stamped));
  const tampered = { ...stamped, cl: links[996] };
  ok('swapping the link breaks the SIGNATURE (welded to content)', P.verifyRecord(tampered) === false);
  const modRec = await IC.kvChainStamp({ k: 'delist', v: 1, o: '02' + 'ab'.repeat(32), t: Date.now(), d: {} }, idPub);
  ok('a record signed as someone else (mod cold key) is never stamped', modRec.ci === undefined);

  console.log('5. reader TOFU pin + enforcement');
  IC._kvChainResetForTest();
  await IC.kvChainWarm();
  ok('first stamped record pins the chain and passes', IC.kvChainGateSync(stamped).ok === true);
  const unstampedNew = P.signRecord({ k: 'store', v: 1, o: idPub, t: stamped.t + 5000, d: { name: 'Fake Shop' } }, idPriv);
  ok('NEWER unstamped record from a pinned identity rejected (cracked-key forgery)', IC.kvChainGateSync(unstampedNew).ok === false);
  ok('verifyRecord itself now rejects it (reader chokepoint)', P.verifyRecord(unstampedNew) === false);
  const legacy = P.signRecord({ k: 'store', v: 1, o: idPub, t: stamped.t - 99999, d: { name: 'Old listing' } }, idPriv);
  // KV_BACKDATE_FIX: legacy is judged by when it LANDED, not the date inside it
  IC.kvChainNoteBlockTime(legacy, stamped.t - 90000);
  ok('OLDER unstamped record that LANDED before the chain is accepted (keeper reposts)', IC.kvChainGateSync(legacy).ok === true);
  const backdated = P.signRecord({ k: 'store', v: 1, o: idPub, t: stamped.t - 500000, d: { name: 'Forged old-dated listing' } }, idPriv);
  IC.kvChainNoteBlockTime(backdated, stamped.t + 60000); // written "old", but it landed AFTER the chain was adopted
  ok('BACKDATED forgery (old date inside, landed after the chain) rejected', IC.kvChainGateSync(backdated).ok === false);
  const noTime = P.signRecord({ k: 'store', v: 1, o: idPub, t: stamped.t - 400000, d: { name: 'No landing time' } }, idPriv);
  ok('unstamped record with unknown landing time rejected (never guess)', IC.kvChainGateSync(noTime).ok === false);
  IC.kvChainNoteBlockTime(legacy, stamped.t + 999999); // a keeper replays the genuine old record later
  ok('a later replay of a genuine legacy record still passes (earliest landing wins + remembered)', IC.kvChainGateSync(legacy).ok === true);
  ok('repost of the same stamped record (same sig, same index) passes', IC.kvChainGateSync(stamped).ok === true);
  const reuse = P.signRecord({ k: 'store', v: 1, o: idPub, t: stamped.t + 1, d: { name: 'Evil' }, ci: 997, cl: links[997], cn: 1000 }, idPriv);
  ok('same index with DIFFERENT content rejected + ALARM', IC.kvChainGateSync(reuse).ok === false && IC.kvChainAlarm() && IC.kvChainAlarm().ci === 997);
  const wrongChain = P.signRecord({ k: 'store', v: 1, o: idPub, t: stamped.t + 2, d: {}, ci: 500, cl: 'ab'.repeat(32), cn: 1000 }, idPriv);
  ok('a link from a different chain rejected', IC.kvChainGateSync(wrongChain).ok === false);
  const nextGood = P.signRecord({ k: 'store', v: 1, o: idPub, t: stamped.t + 3, d: { name: 'Shop v2' }, ci: 996, cl: links[996], cn: 1000 }, idPriv);
  ok('the next genuine link passes', IC.kvChainGateSync(nextGood).ok === true && P.verifyRecord(nextGood));
  const stranger = P.signRecord({ k: 'store', v: 1, o: '03' + 'cd'.repeat(32), t: Date.now(), d: {} }, idPriv);
  ok('unpinned identities unaffected (today behavior)', IC.kvChainGateSync(stranger).ok === true);

  console.log('6. anchor pin + conflict');
  ok('anchor pin on a fresh identity', IC.kvChainPinFromAnchor('ee'.repeat(32), 'ff'.repeat(32), 1000, 1) === 'pinned');
  ok('same top -> match', IC.kvChainPinFromAnchor('ee'.repeat(32), 'ff'.repeat(32), 1000, 2) === 'match');
  ok('different top -> CONFLICT (impersonation alarm)', IC.kvChainPinFromAnchor('ee'.repeat(32), 'aa'.repeat(32), 1000, 3) === 'CONFLICT');

  console.log('7. pins survive a reload (AsyncStorage)');
  IC._kvChainResetForTest();
  await IC.kvChainWarm();
  ok('pin reloaded: newer unstamped still rejected', IC.kvChainGateSync(unstampedNew).ok === false);
  ok('pin reloaded: genuine stamped still passes', IC.kvChainGateSync(nextGood).ok === true);

  console.log('8. restore margin (new phone cannot know the used-count)');
  await SS.deleteItemAsync('kv_idchain_used');
  await IC.kvChainRestoreSkip();
  const r3 = await IC.kvChainReveal();
  ok('import burns 128 links: next reveal is index 871', r3.ci === 1000 - 1 - 128 && r3.cl === links[871]);
  await IC.kvChainRestoreSkip();
  const r4 = await IC.kvChainReveal();
  ok('skip is once-only (never resets an existing counter)', r4.ci === 870);

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
