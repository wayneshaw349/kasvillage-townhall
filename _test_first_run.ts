// KV_FIRST_RUN unit test. run: npx -y tsx _test_first_run.ts
const mem = new Map<string, string>(); const sec = new Map<string, string>();
const AS = { getItem: async (k: string) => (mem.has(k) ? mem.get(k)! : null), setItem: async (k: string, v: string) => { mem.set(k, v); } };
let seed = 'none'; let proof: any = null; let hot = 'kaspa:qqabc';
const Module = require('module'); const _o = Module._load;
Module._load = function (r: string, ...a: any[]) {
  if (r === '@react-native-async-storage/async-storage') return { __esModule: true, default: AS };
  if (r === 'expo-secure-store') return { getItemAsync: async (k: string) => (sec.has(k) ? sec.get(k)! : null) };
  if (r === './kv_savings_qr') return { sqHotAddress: async () => hot };
  if (r === './kv_home_lane') return { kvLaneSeedStatus: async () => seed };
  if (r === './kv_id_spv') return { kvStoredIdProof: async () => proof };
  if (r === 'react-native') return { View: 'View', Text: 'Text', TouchableOpacity: 'T' };
  return _o.call(this, r, ...a);
};
const F = require('./kv_first_run');
let pass = 0, fail = 0;
const ok = (n: string, c: boolean, x = '') => { if (c) { pass++; console.log('  ok  ' + n); } else { fail++; console.log('  FAIL ' + n + (x ? ' - ' + x : '')); } };
(async () => {
  let s = await F.kvFirstRunState();
  ok('fresh wallet: nothing done', !s.backup && !s.seed && !s.anchor && !s.quantum, JSON.stringify(s));
  sec.set('kv_key_cards_addr', 'kaspa:qqOTHER');
  ok('key cards for a DIFFERENT wallet do not count', !(await F.kvFirstRunState()).backup);
  sec.set('kv_key_cards_addr', 'kaspa:qqabc');
  ok('key cards for this wallet count', (await F.kvFirstRunState()).backup);
  sec.delete('kv_key_cards_addr'); mem.set('kv_first_run_backup_done', '1');
  ok('"I already have my backup" counts', (await F.kvFirstRunState()).backup);
  seed = 'active';
  ok('money seed active', (await F.kvFirstRunState()).seed);
  proof = { record: { d: { idnext: 'x' } } };
  s = await F.kvFirstRunState();
  ok('anchored, quantum key not yet', s.anchor && !s.quantum);
  proof = { record: { d: { idnext: 'x', wpk: 'ab'.repeat(32) } } };
  ok('anchor that carries the quantum key counts', (await F.kvFirstRunState()).quantum);
  proof = { record: { d: {} } }; mem.set('kv_wots_declared_tx', 'f'.repeat(64));
  ok('a separate declaration counts', (await F.kvFirstRunState()).quantum);
  console.log('\n' + pass + ' passed, ' + fail + ' failed'); if (fail) process.exit(1);
})();
