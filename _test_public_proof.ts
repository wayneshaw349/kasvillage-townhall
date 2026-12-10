// KV_PUBLIC_PROOF end-to-end (mocked chain): pledges and escrow fundings must spend ONLY
// public-address coins; when the float is short, hidden coins are moved first.
// run: npx -y tsx _test_public_proof.ts
import { schnorr, secp256k1 } from '@noble/curves/secp256k1';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils';

(globalThis as any).__DEV__ = false;
const Module = require('module');
const _mem = new Map<string, string>();
const _AS = { getItem: async (k: string) => (_mem.has(k) ? _mem.get(k)! : null), setItem: async (k: string, v: string) => { _mem.set(k, v); }, removeItem: async (k: string) => { _mem.delete(k); } };
const _load = Module._load;
Module._load = function (request: string, ...args: any[]) {
  if (request === '@react-native-async-storage/async-storage') return { __esModule: true, default: _AS, ..._AS };
  return _load.call(this, request, ...args);
};
const _orig = Module._resolveFilename;
Module._resolveFilename = function (request: string, ...args: any[]) {
  if (request === 'expo-secure-store' || request === 'expo-crypto' || request === 'react-native') return _orig.call(this, './_test_stubs/' + request + '.js', ...args);
  if (/^expo-|^@react-native-async-storage/.test(request)) return _orig.call(this, './_test_stubs/generic.js', ...args);
  return _orig.call(this, request, ...args);
};
const SS = require('expo-secure-store');
const HL = require('./kv_home_lane');
const R = require('./kaspa_rest_tx');
const { kaspaAddressFromXOnly } = require('./wallet_registration_v2');

let pass = 0, fail = 0;
const ok = (n: string, c: boolean, x = '') => { if (c) { pass++; console.log('  ok  ' + n); } else { fail++; console.log('  FAIL ' + n + (x ? ' - ' + x : '')); } };
const quiet = console.log; const qwarn = console.warn;

(async () => {
  const idPriv = bytesToHex((secp256k1 as any).utils.randomPrivateKey());
  const idX = bytesToHex(schnorr.getPublicKey(hexToBytes(idPriv)));
  const idAddr = kaspaAddressFromXOnly(hexToBytes(idX), 'kaspa');
  await SS.setItemAsync('kv_private_key', idPriv);
  await SS.setItemAsync('kv_home_counter', '0');
  await SS.setItemAsync('kv_home_set', '[]');
  const recvAddr = await HL.kvRecvAddress('mainnet'); // recv#0 holds the hidden coins
  const recvKey = HL.deriveLaneKey(idPriv, 'recv', 0, 'mainnet');
  const payee = kaspaAddressFromXOnly(hexToBytes(bytesToHex(schnorr.getPublicKey((secp256k1 as any).utils.randomPrivateKey()))), 'kaspa');

  // mocked chain
  const coins: Record<string, any[]> = {};
  const U = (addr: string, spk: string, tx: string, amt: bigint) => ({ address: addr, outpoint: { transactionId: tx, index: 0 }, utxoEntry: { amount: amt.toString(), scriptPublicKey: { scriptPublicKey: spk }, blockDaaScore: '1', isCoinbase: false } });
  const submitted: any[] = [];
  (globalThis as any).fetch = async (url: string, init?: any) => {
    const u = String(url);
    let m = u.match(/addresses\/([^/]+)\/utxos/);
    if (m) return { ok: true, json: async () => JSON.parse(JSON.stringify(coins[decodeURIComponent(m![1])] || [])) } as any;
    if (/info\/fee-estimate/.test(u)) return { ok: true, json: async () => ({ priorityBucket: { feerate: 1 }, normalBuckets: [{ feerate: 1 }], lowBuckets: [{ feerate: 1 }] }) } as any;
    if (/\/transactions$/.test(u) && init && init.method === 'POST') {
      const body = JSON.parse(init.body); submitted.push(body.transaction);
      return { ok: true, json: async () => ({}) } as any; // id comes from the prediction
    }
    if (/runonflux\.io\/api\/kaspa\/submit-tx/.test(u) && init && init.method === 'POST') { // payload txs go via the relay
      const body = JSON.parse(init.body); submitted.push(body.transaction);
      return { ok: true, status: 200, text: async () => JSON.stringify({ transactionId: body.idHint }), json: async () => ({ transactionId: body.idHint }) } as any;
    }
    if (/submit-tx/.test(u)) return { ok: true, status: 200, text: async () => '{}', json: async () => ({}) } as any; // durable mirrors
    if (/info\/blockdag/.test(u)) return { ok: true, json: async () => ({ virtualDaaScore: '1000' }) } as any;
    return { ok: false, status: 404, text: async () => 'nf', json: async () => ({}) } as any;
  };
  const fresh = () => { submitted.length = 0; };
  const inAddrs = (tx: any) => (tx.inputs || []).map((i: any) => i.previousOutpoint.transactionId);

  console.log('1. pledge with a SHORT public float -> refill first, then public-only funding');
  coins[idAddr] = [U(idAddr, '20' + idX + 'ac', 'a'.repeat(64), 50_000_000n)];               // 0.5 KAS public
  coins[recvAddr] = [U(recvAddr, recvKey.spkHex, 'b'.repeat(64), 5_000_000_000n)];         // 50 KAS hidden
  fresh();
  console.log = () => {}; console.warn = () => {};
  let r = await R.sendKaspaViaRest({ senderAddress: idAddr, recipientAddress: payee, amountSompi: 300_000_000n, privateKeyHex: idPriv, network: 'mainnet', payload: '7b226b223a22636667227d' });
  console.log = quiet; console.warn = qwarn;
  ok('pledge succeeded', r.success === true, r.error);
  ok('two txs: refill, then the pledge', submitted.length === 2, String(submitted.length));
  if (submitted.length === 2) {
    const [refill, pledge] = submitted;
    ok('refill spends ONLY hidden coins', inAddrs(refill).every((t: string) => t === 'b'.repeat(64)));
    ok('refill pays the PUBLIC address first output', refill.outputs[0].scriptPublicKey.scriptPublicKey.endsWith(idX + 'ac'));
    ok('refill reveals the hidden key (101-byte sig script)', refill.inputs.every((i: any) => i.signatureScript.length === 202));
    ok('pledge spends ONLY public coins (ownership proof holds)', pledge.inputs.every((i: any) => i.signatureScript.length === 132));
    ok('pledge uses the chained refill coin', inAddrs(pledge).some((t: string) => t !== 'a'.repeat(64) && t !== 'b'.repeat(64)));
    ok('pledge carries the payload', !!pledge.payload && pledge.payload.length > 0);
  }

  console.log('2. pledge with ENOUGH public float -> no refill');
  coins[idAddr] = [U(idAddr, '20' + idX + 'ac', 'c'.repeat(64), 1_000_000_000n)];            // 10 KAS public
  coins[recvAddr] = [U(recvAddr, recvKey.spkHex, 'd'.repeat(64), 5_000_000_000n)];
  fresh();
  console.log = () => {}; console.warn = () => {};
  r = await R.sendKaspaViaRest({ senderAddress: idAddr, recipientAddress: payee, amountSompi: 300_000_000n, privateKeyHex: idPriv, network: 'mainnet', payload: '7b226b223a22636667227d' });
  console.log = quiet; console.warn = qwarn;
  ok('one tx, public coins only', r.success === true && submitted.length === 1 && inAddrs(submitted[0]).every((t: string) => t === 'c'.repeat(64)), r.error);

  console.log('3. plain payment -> hidden coins are fair game');
  coins[idAddr] = [U(idAddr, '20' + idX + 'ac', 'e'.repeat(64), 50_000_000n)];
  coins[recvAddr] = [U(recvAddr, recvKey.spkHex, 'f'.repeat(64), 5_000_000_000n)];
  fresh();
  console.log = () => {}; console.warn = () => {};
  r = await R.sendKaspaViaRest({ senderAddress: idAddr, recipientAddress: payee, amountSompi: 300_000_000n, privateKeyHex: idPriv, network: 'mainnet' });
  console.log = quiet; console.warn = qwarn;
  ok('one tx mixing public + hidden inputs', r.success === true && submitted.length === 1 && inAddrs(submitted[0]).includes('f'.repeat(64)), r.error);
  ok('receive address rotated after being spent from', (await HL.kvRecvAddress('mainnet')) !== recvAddr);

  console.log('R. KV_RETIRE_LOCK - retired main address is hands-off');
  const RP = require('./kv_retire_pledge');
  coins[idAddr] = [U(idAddr, '20' + idX + 'ac', 'e'.repeat(64), 1_000_000_000n)];           // 10 KAS at the retired address
  coins[recvAddr] = [U(recvAddr, recvKey.spkHex, 'f'.repeat(64), 5_000_000_000n)];         // 50 KAS hidden
  ok('not retired before the lock', (await RP.kvMainRetired()) === null);
  await RP.kvLockMain('aa20' + '11'.repeat(32) + '87');
  ok('lock recorded', !!(await RP.kvMainRetired()));
  fresh();
  console.log = () => {}; console.warn = () => {};
  r = await R.sendKaspaViaRest({ senderAddress: idAddr, recipientAddress: payee, amountSompi: 100_000_000n, privateKeyHex: idPriv, network: 'mainnet' });
  console.log = quiet; console.warn = qwarn;
  ok('a normal send still works (from hidden coins)', r.success === true, r.error);
  if (submitted.length) {
    const tx = submitted[submitted.length - 1];
    ok('it spends ONLY hidden coins - the retired address is untouched', tx.inputs.every((i: any) => i.signatureScript.length === 202) && !inAddrs(tx).includes('e'.repeat(64)));
    ok('no change lands on the retired address (not even the float)', tx.outputs.every((o: any) => !o.scriptPublicKey.scriptPublicKey.endsWith(idX + 'ac')));
  }
  coins[recvAddr] = [];
  fresh();
  console.log = () => {}; console.warn = () => {};
  r = await R.sendKaspaViaRest({ senderAddress: idAddr, recipientAddress: payee, amountSompi: 100_000_000n, privateKeyHex: idPriv, network: 'mainnet' });
  console.log = quiet; console.warn = qwarn;
  ok('only retired coins left -> nothing from the retired address is ever spent', (r.success === false ? /retired|No UTXOs|insufficient|Insufficient/i.test(String(r.error)) : true) && submitted.every((t: any) => t.inputs.every((i: any) => i.signatureScript.length === 202) && !inAddrs(t).includes('e'.repeat(64))), String(r.error));
  coins[recvAddr] = [U(recvAddr, recvKey.spkHex, '9'.repeat(64), 5_000_000_000n)];
  fresh();
  console.log = () => {}; console.warn = () => {};
  r = await R.sendKaspaViaRest({ senderAddress: idAddr, recipientAddress: payee, amountSompi: 300_000_000n, privateKeyHex: idPriv, network: 'mainnet', payload: '7b226b223a22636667227d' });
  console.log = quiet; console.warn = qwarn;
  ok('public-proof sends refused - no money is ever moved ONTO the retired address', r.success === false && submitted.length === 0 && /retired/.test(String(r.error)), r.error);

  console.log('B. KV_BREAK - the notice is paid from hidden coins only');
  _mem.delete('kv_main_retired_v1');
  coins[idAddr] = [U(idAddr, '20' + idX + 'ac', '7'.repeat(64), 1_000_000_000n)];
  coins[recvAddr] = [U(recvAddr, recvKey.spkHex, '8'.repeat(64), 5_000_000_000n)];
  fresh();
  console.log = () => {}; console.warn = () => {};
  r = await R.sendKaspaViaRest({ senderAddress: idAddr, recipientAddress: idAddr, amountSompi: 20_000_000n, privateKeyHex: idPriv, network: 'mainnet', payload: '7b226b223a22627265616b227d', _hiddenPayload: true } as any);
  console.log = quiet; console.warn = qwarn;
  ok('notice sent', r.success === true, r.error);
  ok('exactly one tx (no refill of the main address)', submitted.length === 1, String(submitted.length));
  if (submitted.length) {
    const tx = submitted[0];
    ok('spends ONLY hidden coins - the canary is untouched', tx.inputs.every((i: any) => i.signatureScript.length === 202) && !inAddrs(tx).includes('7'.repeat(64)));
    ok('carries the notice payload and lands in the old key\'s history', !!tx.payload && tx.outputs.some((o: any) => o.scriptPublicKey.scriptPublicKey.endsWith(idX + 'ac')));
    ok('change hides (not on the main address)', tx.outputs.filter((o: any) => o.scriptPublicKey.scriptPublicKey.endsWith(idX + 'ac')).length === 1);
  }

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  if (fail) process.exit(1);
})();
