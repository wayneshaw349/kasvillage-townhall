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
  ok(mx - mn > (/wallpaper|ceramic|porcelain|terracotta|velvet|gold|silver|bronze|pewter|steel/.test(name) ? 0.015 : 0.08), name + ' has relief ' + (mx - mn).toFixed(2));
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
const mx = M.kvMix('dirt_to_cobble', { size: 128 }); ok(mx.size === 128 && mx.albedo.length === 128 * 128 * 4, 'ground mix works');
ok(M.kvMaterial('grass_to_dirt', { size: 128 }).size === 128, 'mix presets reachable through kvMaterial');
const aged = M.kvMaterial('castle_stone', { size: 128, age: 1 }), fresh = M.kvMaterial('castle_stone', { size: 128, age: 0 });
let da = 0, df = 0; for (let i = 0; i < aged.albedo.length; i += 4) { da += aged.albedo[i]; df += fresh.albedo[i]; } ok(da < df, 'age darkens (grime/moss)');
const pud = M.kvMaterial('puddled_cobble', { size: 128 }); let shiny = 0; for (let i = 1; i < pud.orm.length; i += 4) if (pud.orm[i] < 20) shiny++; ok(shiny > 200, 'puddles are mirror-smooth ' + shiny);
const door = M.kvMaterial('castle_door', { size: 128 }); let metalPx = 0; for (let i = 2; i < door.orm.length; i += 4) if (door.orm[i] > 200) metalPx++; ok(metalPx > 500, 'door straps are metal');
(async () => {})();
const steel = M.kvMaterial('forged_steel', { size: 128 }); let met = 0; for (let i = 2; i < steel.orm.length; i += 4) if (steel.orm[i] > 250) met++; ok(met === 128 * 128, 'steel is fully metal');
const rug = M.kvMaterial('woven_rug', { size: 128 }); ok(rug.size === 128, 'rug builds');
ok(M.kvMaterialSizeFor(390, 3) === 256 || M.kvMaterialSizeFor(390, 3) === 512, 'size picker');
const png = M.kvMaterialPNG(M.kvMaterial('red_brick', { size: 128 }), 'albedo');
ok(png[0] === 137 && png[1] === 80 && png[12] === 73 && ((png[16] << 24) | (png[17] << 16) | (png[18] << 8) | png[19]) === 128, 'PNG header + width');
{ const zlib = require('zlib'); const idat = png.indexOf(73, 33); let off = 8, okInflate = false; while (off < png.length) { const len = (png[off] << 24 | png[off + 1] << 16 | png[off + 2] << 8 | png[off + 3]) >>> 0; const type = String.fromCharCode(png[off + 4], png[off + 5], png[off + 6], png[off + 7]); if (type === 'IDAT') { okInflate = zlib.inflateSync(Buffer.from(png.subarray(off + 8, off + 8 + len))).length === (128 * 4 + 1) * 128; } off += 12 + len; } ok(okInflate, 'PNG pixel data decodes'); }
ok(M.kvMaterialPNGDataURL(M.kvMaterial('gold', { size: 128 }), 'normal').startsWith('data:image/png;base64,iVBOR'), 'PNG data URL');
{ const L = { intensity: 1 }; const f = M.kvFlicker(L, { base: 2, amount: 0.3 }); const seen = new Set(); for (let i = 0; i < 50; i++) { f(0.05); seen.add(L.intensity.toFixed(3)); } ok(seen.size > 20 && L.intensity > 1 && L.intensity < 3, 'torch flicker varies'); }
{ const tex = { offset: { x: 0, y: 0 } }; const mat: any = { map: tex, normalMap: tex, normalScale: { set() {} } }; const fl = M.kvFlow(mat, { speed: [0, 0.1] }); fl(1); fl(1); ok(Math.abs(tex.offset.y - 0.2) < 1e-9, 'water flow slides'); }
let threw = false; try { M.kvMaterial('nope'); } catch { threw = true; } ok(threw, 'unknown preset throws');
// the module must pass the wallet's own safety scan
(globalThis as any).__DEV__ = false;
const src = require('fs').readFileSync('./kasvillage_materials.ts', 'utf8');
const r = require('./procedural_sdk').scanDAppCode("import { kvFetch } from './procedural_sdk';\n" + src);
ok(r.passed, 'module passes the SDK scan ' + JSON.stringify(r.violations.slice(0, 3)));
console.log('256px all presets in', Date.now() - t0, 'ms', slow ? 'SLOW: ' + slow : '');
M.kvMaterialsAsync(['gold', 'porcelain'], { size: 128 }).then((r: any) => { ok(r.gold && r.porcelain, 'async loader'); console.log(`materials: ${pass} passed, ${fail} failed`); if (fail) process.exit(1); });
if (0) console.log(`materials: ${pass} passed, ${fail} failed`); if (fail) process.exit(1);
