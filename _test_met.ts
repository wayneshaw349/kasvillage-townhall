// _test_met.ts - KV_MET: two phones meet, both keep a proof; stale, forged and replayed codes fail.
const Module = require('module'); const orig = Module._load;
let store: Record<string, string> = {}; let secure: Record<string, string> = {};
Module._load = function (r: string, ...a: any[]) {
  if (r === '@react-native-async-storage/async-storage') return { __esModule: true, default: { getItem: async (k: string) => store[k] ?? null, setItem: async (k: string, v: string) => { store[k] = v; } } };
  if (r === 'expo-secure-store') return { getItemAsync: async (k: string) => secure[k] ?? null };
  if (r === './wallet_registration_v2') return { kaspaAddressFromXOnly: () => 'kaspa:test' };
  return orig.call(this, r, ...a);
};
const { secp256k1 } = require('@noble/curves/secp256k1');
const { bytesToHex } = require('@noble/hashes/utils');
let pass = 0, fail = 0; const ok = (c: boolean, m: string) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };
const mk = () => { const p = bytesToHex(secp256k1.utils.randomPrivateKey()); return { priv: p, pub: bytesToHex(secp256k1.getPublicKey(p, true)) }; };
(async () => {
  const A = mk(), B = mk();
  const phoneA = { s: {} as any, k: { kv_private_key: A.priv, kv_public_key: A.pub } };
  const phoneB = { s: {} as any, k: { kv_private_key: B.priv, kv_public_key: B.pub } };
  const M = require('./kv_met');
  const use = (ph: any) => { store = ph.s; secure = ph.k; };
  const T = 1_800_000_000_000;
  use(phoneA); const offer = await M.kvMetOffer(T);
  use(phoneB); const ans = await M.kvMetAnswer(offer, T + 5000); ok(!!ans.reply, 'B answers a fresh offer');
  use(phoneA); const fin = await M.kvMetFinish(ans.reply, T + 9000); ok(fin.ok, 'A finishes');
  use(phoneA); ok((await M.kvMetPeople()) === 1, 'A met 1 person'); ok(!!(await M.kvMetWith(B.pub)), 'A knows it met B');
  use(phoneB); ok(!!(await M.kvMetWith(A.pub)), 'B knows it met A');
  use(phoneA); const recA = (await M.kvMetList())[0]; ok(M.kvMetVerifyRecord(recA), 'record verifies for anyone');
  ok(!M.kvMetVerifyRecord({ ...recA, reply: recA.reply.replace(/.$/, (c: string) => (c === '0' ? '1' : '0')) }), 'tampered record fails');
  use(phoneB); const stale = await M.kvMetAnswer(offer, T + 200_000); ok(!!stale.error, 'stale offer refused (>2 min)');
  use(phoneA); const again = await M.kvMetFinish(ans.reply, T + 10_000); ok(!!again.error, 'replayed reply refused');
  const forged = offer.replace(/\|(\d+)\|/, (_m: string, t: string) => '|' + (Number(t) + 1) + '|');
  ok(!M.kvMetCheckOffer(forged, T).ok, 'forged offer time fails signature');
  use(phoneA); const self = await M.kvMetAnswer(await M.kvMetOffer(T), T + 1000); ok(!!self.error, 'cannot meet yourself');
  console.log('met in person: ' + pass + ' passed, ' + fail + ' failed'); if (fail) process.exit(1);
})();
