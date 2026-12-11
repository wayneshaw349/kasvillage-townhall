const Mod = require('module'); const _ol = Mod._load; const RN = { View: 'View', Text: 'Text', TouchableOpacity: 'T', Modal: 'M', ScrollView: 'S', TextInput: 'I', Alert: { alert: () => {} } };
Mod._load = function (r: string, ...a: any[]) { if (r === 'react-native') return RN; return _ol.call(this, r, ...a); };
const G = require('./kv_guide');
let pass = 0, fail = 0; const ok = (c: any, m: string) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };
const ids = G.KV_GUIDE_TOPICS.map((t: any) => t.id);
ok(new Set(ids).size === ids.length, 'unique ids');
for (const id of ['concept','memoir','mode','receive','send','paynearby','agreement','iou','backup','slow','pubkey','profile','history','buy','bizstats','phoneproof']) ok(ids.includes(id), 'topic ' + id);
ok(G.KV_GUIDE_TOPICS.every((t: any) => G.KV_GUIDE_SECTIONS.includes(t.section)), 'sections valid');
ok(G.kvGuideSearch('backup').some((t: any) => t.id === 'backup'), 'search backup');
ok(G.kvGuideSearch('snail').some((t: any) => t.id === 'slow'), 'search snail');
ok(G.kvGuideSearch('').length === ids.length, 'empty search = all');
ok(G.kvGuideSearch('zzqqxx').length === 0, 'no match');
let ran = false; (globalThis as any).__kvMode = 'real'; G.kvExplainThen('send', () => { ran = true; }); ok(ran, 'real mode runs directly');
const ex = G.KV_GUIDE_TOPICS.map((t: any) => t.what + (t.why || '')).join(' ');
ok(!/untraceable|quantum-proof|\bnote\b|\bcash\b/i.test(ex.replace(/Cash Out|cash register/gi, '')), 'banned wording absent');
console.log(`guide: ${pass} passed, ${fail} failed`); if (fail) process.exit(1);
{ const G2 = require('./kv_guide'); let hit = ''; G2.kvRegisterGuideActions({ send: () => { hit = 'send'; } }, () => {});
  (globalThis as any).__kvGuideActions.send(); if (hit !== 'send') { console.log('FAIL register'); process.exit(1); } console.log('guide actions: ok'); }
