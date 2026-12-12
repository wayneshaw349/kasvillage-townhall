// KVSQ3 return-deposit test - born from Wayne's live cancel: a v3 deposit's
// return signed hashed coins classic-style ('false stack entry at end of
// script') because the path checked v === 2. run: npx -y tsx _test_sq_return.ts
import { secp256k1 } from '@noble/curves/secp256k1';
import { blake2b } from '@noble/hashes/blake2b';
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
  if (/^expo-/.test(request)) return _orig.call(this, './_test_stubs/generic.js', ...args);
  return _orig.call(this, request, ...args);
};
const SS = require('expo-secure-store');
const SQ = require('./kv_savings_qr');
const { sqP2shAddress, sqP2shScript, sqRedeem, p2pk } = require('./kv_savings_core');

let pass = 0, fail = 0;
const ok = (n: string, c: boolean, x = '') => { if (c) { pass++; console.log('  ok  ' + n); } else { fail++; console.log('  FAIL ' + n + (x ? ' - ' + x : '')); } };

(async () => {
  (globalThis as any).__KV_TEST_FAST = true;
  const rnd = () => bytesToHex((secp256k1 as any).utils.randomPrivateKey());
  const xo = (p: string) => bytesToHex(secp256k1.getPublicKey(hexToBytes(p), true).slice(1));
  const rootPriv = rnd(), rootX = xo(rootPriv);
  const coinPriv = rnd(), coinX = xo(coinPriv);
  const hotPriv = rnd(), hotX = xo(hotPriv);
  const coinAddr = sqP2shAddress(coinX, 'mainnet');
  const session = {
    v: 3, net: 'mainnet', priv: rootPriv, xonly: rootX, addr: sqP2shAddress(rootX, 'mainnet'), n: 1,
    depositSompi: '200000000', stage: 'signed', hot: 'kaspa:qtesthot', hotXonly: hotX,
    coinPrivs: [coinPriv], coinAddrs: [coinAddr], dests: [{ xonly: xo(rnd()), idx: 0 }],
    createdAt: Date.now(),
  };
  await SS.setItemAsync('kv_sq_session', JSON.stringify(session));

  console.log('1. returning a v3 deposit signs the HASHED coins with the reveal');
  let submitted: any = null;
  (globalThis as any).fetch = async (url: string, opt?: any) => {
    const u = String(url);
    if (u.includes('/utxos')) {
      const addr = decodeURIComponent(u.split('/addresses/')[1].split('/')[0]);
      const coins = addr === coinAddr ? [{ outpoint: { transactionId: 'ab'.repeat(32), index: 0 }, utxoEntry: { amount: '199000000' } }] : [];
      return { ok: true, json: async () => coins } as any;
    }
    if (u.endsWith('/transactions') && opt?.method === 'POST') { submitted = JSON.parse(opt.body); return { ok: true, json: async () => ({}) } as any; }
    if (/\/transactions\//.test(u)) return { ok: false, status: 404, json: async () => ({}), text: async () => '' } as any;
    return { ok: false, status: 404, json: async () => ({}), text: async () => '' } as any;
  };
  const r = await SQ.sqReturnToHot();
  ok('return accepted (pending, no sign error)', !r.error && r.pending === true, JSON.stringify(r));
  ok('a transaction was broadcast', !!submitted);
  const sig = String(submitted?.transaction?.inputs?.[0]?.signatureScript || '');
  ok('input reveals the redeem (P2SH spend, 101 bytes)', sig.length === 202 && sig.startsWith('41') && sig.endsWith('22' + sqRedeem(coinX)), 'len=' + sig.length);
  ok('revealed redeem hashes back to the coin spk', 'aa20' + bytesToHex(blake2b(hexToBytes(sqRedeem(coinX)), { dkLen: 32 })) + '87' === sqP2shScript(coinX));
  ok('sweep pays the HOT wallet', String(submitted?.transaction?.outputs?.[0]?.scriptPublicKey?.scriptPublicKey || '') === p2pk(hotX));
  const after = JSON.parse((await SS.getItemAsync('kv_sq_session')) || '{}');
  ok('session moved to returning with the sweep txid saved BEFORE broadcast', after.stage === 'returning' && /^[0-9a-f]{64}$/.test(String(after.returnTxId || '')));

  console.log('2. once the return lands and the coins are gone, the v3 keys are ARCHIVED hashed');
  (globalThis as any).fetch = async (url: string, opt?: any) => {
    const u = String(url);
    if (u.includes('/utxos')) return { ok: true, json: async () => [] } as any;
    if (/\/transactions\//.test(u)) return { ok: true, json: async () => ({}) } as any; // txLanded -> true
    return { ok: false, status: 404, json: async () => ({}), text: async () => '' } as any;
  };
  const r2 = await SQ.sqReturnToHot();
  ok('return completes', r2.done === true, JSON.stringify(r2));
  const arch = JSON.parse((await SS.getItemAsync('kv_sq_archive')) || '[]');
  const coinEntry = arch.find((e: any) => e.addr === coinAddr);
  ok('per-coin key archived WITH p2sh flag (v===2 used to drop v3 keys here)', !!coinEntry && coinEntry.p2sh === true && coinEntry.priv === coinPriv);
  ok('root key archived hashed too', arch.some((e: any) => e.addr === session.addr && e.p2sh === true));
  ok('session cleared', (await SS.getItemAsync('kv_sq_session')) === null);

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
