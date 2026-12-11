const M = require('./kasvillage_materials');
let pass = 0, fail = 0; const ok = (c: any, m: string) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };
const t0 = Date.now(); let slow = '';
for (const name of Object.keys(M.KV_MATERIAL_PRESETS)) {
  const s = Date.now(); const m = M.kvMaterial(name, { size: 256 }); const ms = Date.now() - s;
  if (ms > 1500) slow += name + ':' + ms + ' ';
  const a = m.albedo, n = m.normal; let bad = false; for (let i = 0; i < a.length; i++) if (!(a[i] >= 0 && a[i] <= 255)) { bad = true; break; }
  ok(!bad && a.length === 256 * 256 * 4 && n.length === a.length, name + ' maps sized');
  // not flat: colour and height vary
  let mn = 1, mx = 0; for (let i = 0; i < m.height.length; i++) { const h = m.height[i]; if (h < mn) mn = h; if (h > mx) mx = h; }
  ok(mx - mn > 0.08, name + ' has relief ' + (mx - mn).toFixed(2));
  // tiles: left/right and top/bottom edges continue (small difference)
  const N = 256; let ed = 0; for (let y = 0; y < N; y++) ed += Math.abs(m.height[y * N] - m.height[y * N + N - 1]);
  ok(ed / N < 0.12, name + ' tiles horizontally ' + (ed / N).toFixed(3));
}
const a = M.kvMaterial('red_brick', { size: 128, seed: 5 }), b = M.kvMaterial('red_brick', { size: 128, seed: 5 });
ok(a === b, 'cached by recipe');
const c = M.kvMaterial({ type: 'bricks', size: 128, seed: 5, palette: ['#6e2f22', '#8f4630', '#a85a3c'] });
let same = true; for (let i = 0; i < 400; i++) if (c.albedo[i] !== M.kvMaterial({ type: 'bricks', size: 128, seed: 5, palette: ['#6e2f22', '#8f4630', '#a85a3c'] }).albedo[i]) same = false;
ok(same, 'deterministic');
const d = M.kvMaterial('red_brick', { size: 128, seed: 6 }); let diff = 0; for (let i = 0; i < a.albedo.length; i += 4) if (a.albedo[i] !== d.albedo[i]) diff++;
ok(diff > 1000, 'different seed -> different stones');
let threw = false; try { M.kvMaterial('nope'); } catch { threw = true; } ok(threw, 'unknown preset throws');
// the module must pass the wallet's own safety scan
(globalThis as any).__DEV__ = false;
const src = require('fs').readFileSync('./kasvillage_materials.ts', 'utf8');
const r = require('./procedural_sdk').scanDAppCode("import { kvFetch } from './procedural_sdk';\n" + src);
ok(r.passed, 'module passes the SDK scan ' + JSON.stringify(r.violations.slice(0, 3)));
console.log('256px all presets in', Date.now() - t0, 'ms', slow ? 'SLOW: ' + slow : '');
console.log(`materials: ${pass} passed, ${fail} failed`); if (fail) process.exit(1);
