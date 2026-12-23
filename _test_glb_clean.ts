// _test_glb_clean.ts - KV_GLB_CLEAN: textured model in -> picture-free, colour-split model out
(globalThis as any).__DEV__ = false;
const { kvCleanGlb, kvB64Encode, kvB64Decode } = require('./kv_glb_clean');
const { kvGltfBlobCheck } = require('./procedural_sdk');
const pako = require('pako');
let pass = 0, fail = 0;
const ok = (c: boolean, m: string) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };
function png(w: number, h: number, f: (x: number, y: number) => number[]): Buffer {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const c = f(x, y); raw.set(c, y * (w * 3 + 1) + 1 + x * 3); }
  const chunk = (t: string, d: Buffer) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); return Buffer.concat([l, Buffer.from(t), d, Buffer.alloc(4)]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', Buffer.from(pako.deflate(raw))), chunk('IEND', Buffer.alloc(0))]);
}
// two quads: left uses red half of texture, right uses green half; texture has a "face" pattern marker
const tex = png(64, 64, (x) => x < 32 ? [200, 30, 30] : [30, 160, 60]);
const pos = new Float32Array([0,0,0, 1,0,0, 1,1,0, 0,1,0,  2,0,0, 3,0,0, 3,1,0, 2,1,0]);
const uv = new Float32Array([0.1,0.1, 0.4,0.1, 0.4,0.9, 0.1,0.9,  0.6,0.1, 0.9,0.1, 0.9,0.9, 0.6,0.9]);
const idx = new Uint16Array([0,1,2, 0,2,3, 4,5,6, 4,6,7]);
const parts = [Buffer.from(pos.buffer), Buffer.from(uv.buffer), Buffer.from(idx.buffer), tex];
const views: any[] = []; let off = 0; const bins: Buffer[] = [];
parts.forEach(p => { while (off % 4) { bins.push(Buffer.alloc(1)); off++; } views.push({ buffer: 0, byteOffset: off, byteLength: p.length }); bins.push(p); off += p.length; });
while (off % 4) { bins.push(Buffer.alloc(1)); off++; }
const json = { asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
  meshes: [{ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 }, indices: 2, material: 0 }] }],
  materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }], textures: [{ source: 0 }], images: [{ bufferView: 3, mimeType: 'image/png' }],
  accessors: [{ bufferView: 0, componentType: 5126, count: 8, type: 'VEC3', min: [0,0,0], max: [3,1,0] }, { bufferView: 1, componentType: 5126, count: 8, type: 'VEC2' }, { bufferView: 2, componentType: 5123, count: 12, type: 'SCALAR' }],
  bufferViews: views, buffers: [{ byteLength: off }] };
let js = Buffer.from(JSON.stringify(json)); while (js.length % 4) js = Buffer.concat([js, Buffer.from(' ')]);
const bin = Buffer.concat(bins);
const h = Buffer.alloc(12); h.write('glTF'); h.writeUInt32LE(2, 4); h.writeUInt32LE(28 + js.length + bin.length, 8);
const c0 = Buffer.alloc(8); c0.writeUInt32LE(js.length); c0.writeUInt32LE(0x4e4f534a, 4);
const c1 = Buffer.alloc(8); c1.writeUInt32LE(bin.length); c1.writeUInt32LE(0x004e4942, 4);
const input = new Uint8Array(Buffer.concat([h, c0, js, c1, bin]));
ok(kvGltfBlobCheck(kvB64Encode(input)) !== 'ok', 'input with texture is flagged');
const r = kvCleanGlb(input, { maxColors: 12 });
ok(r.hadTexture, 'texture was read');
ok(r.triangles === 4, 'all triangles kept: ' + r.triangles);
ok(r.palette.length === 2, '2 colours found: ' + r.palette.join(','));
const near = (hx: string, c: number[]) => { const v = [1,3,5].map(i => parseInt(hx.slice(i, i + 2), 16)); return v.every((x, i) => Math.abs(x - c[i]) < 6); };
ok(r.palette.some((p: string) => near(p, [200,30,30])) && r.palette.some((p: string) => near(p, [30,160,60])), 'colours match the texture');
const outB64 = kvB64Encode(r.glb);
ok(kvGltfBlobCheck(outB64) === 'ok', 'output passes the scanner');
const outBuf = Buffer.from(r.glb);
ok(outBuf.indexOf(Buffer.from('IHDR')) < 0 && outBuf.indexOf(Buffer.from([0x89, 0x50, 0x4e, 0x47])) < 0, 'no picture bytes left in the file');
const oj = JSON.parse(outBuf.subarray(20, 20 + outBuf.readUInt32LE(12)).toString());
ok(!oj.images && !oj.textures && oj.materials.length === 2, 'no images/textures, 2 materials');
ok(oj.meshes[0].primitives.every((p: any) => !p.attributes.TEXCOORD_0), 'UVs removed');
ok(Buffer.from(kvB64Decode(outB64)).equals(outBuf), 'base64 round trip');
// three.js-style re-read: positions intact
const pv = oj.bufferViews[oj.accessors[oj.meshes[0].primitives[0].attributes.POSITION].bufferView];
const back = new Float32Array(outBuf.buffer.slice(outBuf.byteOffset + 28 + outBuf.readUInt32LE(12) + pv.byteOffset, outBuf.byteOffset + 28 + outBuf.readUInt32LE(12) + pv.byteOffset + pv.byteLength));
ok(back.length === 24 && back[3] === 1 && back[19] === 1, 'positions copied exactly');
let threw = ''; try { kvCleanGlb(new Uint8Array([1, 2, 3])); } catch (e: any) { threw = e.message; } ok(/not a \.glb/.test(threw), 'friendly error for non-glb');
const many = { asset: { version: '2.0' }, materials: Array.from({ length: 17 }, () => ({})) };
let mj = Buffer.from(JSON.stringify(many)); while (mj.length % 4) mj = Buffer.concat([mj, Buffer.from(' ')]);
const mh = Buffer.alloc(20); mh.write('glTF'); mh.writeUInt32LE(2, 4); mh.writeUInt32LE(20 + mj.length + 4008, 8); mh.writeUInt32LE(mj.length, 12); mh.writeUInt32LE(0x4e4f534a, 16);
ok(kvGltfBlobCheck(Buffer.concat([mh, mj, Buffer.alloc(4008, 1)]).toString('base64')) !== 'ok', '17 materials flagged (16 max)');
console.log('glb clean: ' + pass + ' passed, ' + fail + ' failed'); if (fail) process.exit(1);
