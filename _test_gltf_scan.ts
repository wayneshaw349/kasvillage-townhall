// _test_gltf_scan.ts - KV_GLTF_OK: picture-free 3D models pass, models with pictures still fail
(globalThis as any).__DEV__ = false;
const { scanDAppCode, kvGltfBlobCheck } = require('./procedural_sdk');
let pass = 0, fail = 0;
const ok = (c: boolean, m: string) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };
function glb(json: any, binLen = 6000): string {
  let js = Buffer.from(JSON.stringify(json)); while (js.length % 4) js = Buffer.concat([js, Buffer.from(' ')]);
  const bin = Buffer.alloc(binLen, 7);
  const h = Buffer.alloc(12); h.write('glTF', 0); h.writeUInt32LE(2, 4); h.writeUInt32LE(12 + 8 + js.length + 8 + bin.length, 8);
  const c0 = Buffer.alloc(8); c0.writeUInt32LE(js.length, 0); c0.writeUInt32LE(0x4e4f534a, 4);
  const c1 = Buffer.alloc(8); c1.writeUInt32LE(bin.length, 0); c1.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([h, c0, js, c1, bin]).toString('base64');
}
const base = { asset: { version: '2.0' }, meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1 }, material: 0 }] }], materials: [{ pbrMetallicRoughness: { baseColorFactor: [0.9, 0.8, 0.7, 1] } }] };
const clean = glb(base);
const withImg = glb({ ...base, images: [{ bufferView: 0, mimeType: 'image/png' }], textures: [{ source: 0 }] });
const withTex = glb({ ...base, textures: [{ source: 0 }] });
const withCol = glb({ ...base, meshes: [{ primitives: [{ attributes: { POSITION: 0, COLOR_0: 2 } }] }] });
const head = "import { kvMaterial } from './kasvillage_materials';\nconst loader = new GLTFLoader(); // uses createImageBitmap internally\n";
const smug = (code: string) => scanDAppCode(head + code).violations.some((v: any) => v.pattern === 'pixel_smuggling');
ok(kvGltfBlobCheck(clean) === 'ok', 'clean glb ok');
ok(kvGltfBlobCheck('data:model/gltf-binary;base64,' + clean) === 'ok', 'clean glb data uri ok');
ok(kvGltfBlobCheck(withImg) !== 'ok', 'glb with image flagged');
ok(kvGltfBlobCheck(withTex) !== 'ok', 'glb with texture flagged');
ok(kvGltfBlobCheck(withCol) !== 'ok', 'glb with vertex colours flagged');
ok(kvGltfBlobCheck('QUJD'.repeat(1200)) === 'not_gltf', 'random blob not gltf');
ok(!smug("const hero = '" + clean + "';\nloader.parse(dec(hero), '', g => scene.add(g.scene));\nconst t = createImageBitmap(x);"), 'clean model passes scan');
ok(smug("const hero = '" + withImg + "';\nconst t = createImageBitmap(x);"), 'model with picture fails scan');
ok(smug("const hero = '" + withCol + "';\nconst t = createImageBitmap(x);"), 'model with vertex colours fails scan');
ok(smug("const hero = '" + clean + "';\nconst p = '" + 'QUJD'.repeat(1200) + "';\nconst t = createImageBitmap(x);"), 'clean model + hidden blob still fails');
console.log('gltf scan: ' + pass + ' passed, ' + fail + ' failed'); if (fail) process.exit(1);
