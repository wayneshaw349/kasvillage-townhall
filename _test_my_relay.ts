// _test_my_relay.ts - KV_MY_RELAY address rules + fetch rewrite/fallback
const Module = require('module'); const orig = Module._load;
const store: Record<string, string> = {};
Module._load = function (r: string, ...a: any[]) { if (r === '@react-native-async-storage/async-storage') return { default: { getItem: async (k: string) => store[k] ?? null, setItem: async (k: string, v: string) => { store[k] = v; } } }; return orig.call(this, r, ...a); };
let pass = 0, fail = 0; const ok = (c: boolean, m: string) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };
(async () => {
  const calls: string[] = []; let downHost = '';
  (globalThis as any).fetch = async (u: string) => { calls.push(u); if (downHost && u.startsWith(downHost)) throw new Error('down'); return { ok: true, status: 200, json: async () => ({ status: 'ok' }) }; };
  const M = require('./kv_my_relay');
  ok(M.kvCleanRelayUrl('myrelay.com/') === 'https://myrelay.com', 'adds https, trims slash');
  ok(M.kvRelayUrlProblem('https://myrelay.com') === '', 'https ok');
  ok(M.kvRelayUrlProblem('http://100.64.189.97:8080') === '', 'tailscale http ok');
  ok(M.kvRelayUrlProblem('http://192.168.1.5:8080') === '', 'home http ok');
  ok(M.kvRelayUrlProblem('http://8.8.8.8:8080') !== '', 'public http refused');
  ok(M.kvRelayUrlProblem('') !== '', 'empty refused');
  M.kvInstallRelayRewrite();
  await (globalThis as any).fetch(M.KV_VILLAGE_RELAY + '/user-stats'); ok(calls.pop() === M.KV_VILLAGE_RELAY + '/user-stats', 'off: unchanged');
  await M.kvSaveMyRelay({ url: 'http://100.64.1.2:8080', on: true });
  await (globalThis as any).fetch(M.KV_VILLAGE_RELAY + '/user-stats'); ok(calls.pop() === 'http://100.64.1.2:8080/user-stats', 'on: rewritten');
  await (globalThis as any).fetch('https://api.kaspa.org/info'); ok(calls.pop() === 'https://api.kaspa.org/info', 'other hosts untouched');
  downHost = 'http://100.64.1.2:8080'; calls.length = 0;
  await (globalThis as any).fetch(M.KV_VILLAGE_RELAY + '/x'); ok(calls.length === 2 && calls[1] === M.KV_VILLAGE_RELAY + '/x', 'falls back when own relay down');
  downHost = ''; const t = await M.kvTestRelay('https://good.example'); ok(t.ok, 'test ok');
  console.log('my relay: ' + pass + ' passed, ' + fail + ' failed'); if (fail) process.exit(1);
})();
