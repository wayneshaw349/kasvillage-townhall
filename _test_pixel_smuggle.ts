// _test_pixel_smuggle.ts - KV_PIXEL_SMUGGLE scanner check
(globalThis as any).__DEV__ = false;
const { scanDAppCode } = require('./procedural_sdk');
let pass = 0, fail = 0;
const ok = (c: boolean, m: string) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };
const head = "import { kvMaterial } from './kasvillage_materials';\n";
const has = (code: string) => scanDAppCode(head + code).violations.some((v: any) => v.pattern === 'pixel_smuggling');
const nums = '[' + Array.from({ length: 4000 }, (_, i) => i % 256).join(',') + ']';
const b64 = "'" + 'QUJD'.repeat(1200) + "'";
const hex = "'" + 'ab'.repeat(3500) + "'";
ok(has('const px = ' + nums + ';\nctx.putImageData(new ImageData(new Uint8ClampedArray(px), 10, 100), 0, 0);'), 'number array + putImageData');
ok(has('const s = ' + b64 + ';\nconst t = new THREE.DataTexture(decode(s), 64, 64);'), 'base64 + DataTexture');
ok(has('const h = ' + hex + ';\ngl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 4, 4, 0, gl.RGBA, gl.UNSIGNED_BYTE, fromHex(h));'), 'hex + texImage2D');
ok(has('const b = ' + b64 + ';\nnew Blob([dec(b)], { type: "image/png" });'), 'base64 + image blob');
ok(!has('const level = ' + nums + ';\nfunction draw(){}'), 'big level array, no pixel sink: allowed');
ok(!has('const img = ctx.createImageData(64,64); for (let i=0;i<img.data.length;i++) img.data[i]=noise(i);\nctx.putImageData(img,0,0);'), 'code-drawn pixels: allowed');
ok(!has("const m = kvMaterial('bricks'); ctx.putImageData(m.albedo, 0, 0);"), 'materials: allowed');
console.log('pixel smuggle: ' + pass + ' passed, ' + fail + ' failed'); if (fail) process.exit(1);
