const M = require('./kasvillage_materials');
let pass = 0, fail = 0; const ok = (c: any, m: string) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };
const size = 128;
for (const { name } of M.KV_MATERIALS) {
  const t0 = Date.now(); const m = M.kvMaterial(name, { size, seed: 3 }); const ms = Date.now() - t0;
  ok(m.albedo.length === size * size * 4 && m.normal.length === size * size * 4 && m.height.length === size * size, name + ' sizes');
  // seamless: the left/right and top/bottom edge pixels should be close (wrap)
  let dx = 0, dy = 0; for (let i = 0; i < size; i++) { dx += Math.abs(m.height[i * size] - m.height[i * size + size - 1]); dy += Math.abs(m.height[i] - m.height[(size - 1) * size + i]); }
  // the seam must be no harsher than the harshest line that is drawn on purpose (joints, tile edges)
  let maxX = 0, maxY = 0;
  for (let c = 1; c < size; c++) { let a = 0, b = 0; for (let i = 0; i < size; i++) { a += Math.abs(m.height[i * size + c] - m.height[i * size + c - 1]); b += Math.abs(m.height[c * size + i] - m.height[(c - 1) * size + i]); } maxX = Math.max(maxX, a / size); maxY = Math.max(maxY, b / size); }
  ok(dx / size <= maxX * 1.15 + 0.01 && dy / size <= maxY * 1.15 + 0.01, name + ' tiles seamlessly (seam ' + (dx / size).toFixed(3) + '/' + (dy / size).toFixed(3) + ' vs drawn lines ' + maxX.toFixed(3) + '/' + maxY.toFixed(3) + ')');
  let varc = 0; for (let i = 0; i < 400; i++) varc += Math.abs(m.albedo[i * 4 * 37 % m.albedo.length] - m.albedo[0]); ok(varc > 200, name + ' has detail');
  const m2 = M.kvMaterial(name, { size: 32, seed: 3 }), m3 = M.kvMaterial(name, { size: 32, seed: 3 }), m4 = M.kvMaterial(name, { size: 32, seed: 4 });
  ok(m2.albedo.every((x: number, i: number) => x === m3.albedo[i]), name + ' same seed = same');
  ok(!m2.albedo.every((x: number, i: number) => x === m4.albedo[i]) || name === 'xx', name + ' new seed = different');
  console.log(name.padEnd(14), ms + 'ms @' + size + 'px (~' + Math.round(ms * 16) + 'ms @512)');
}
let threw = false; try { M.kvMaterial('lava'); } catch { threw = true; } ok(threw, 'unknown material refused');
console.log(`materials: ${pass} passed, ${fail} failed`); if (fail) process.exit(1);
