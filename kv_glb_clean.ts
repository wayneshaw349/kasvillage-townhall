// kv_glb_clean.ts - KV_GLB_CLEAN: "Make it game-safe" for 3D models (e.g. from Tripo).
// Reads a GLB, looks at its texture ONCE to learn where each colour sits, groups the colours into a
// small palette (default 12), gives every triangle the nearest palette colour as a plain material,
// then throws the picture away: no images, no textures, no UVs, no vertex colours in the output.
// The picture bytes are not copied into the new file. Shape, skin (bones) and animations are kept.
// Pure TypeScript: runs on the phone and in Node.

export interface KvCleanResult {
  glb: Uint8Array;
  palette: string[];      // hex colours, one per material
  triangles: number;
  bytesIn: number;
  bytesOut: number;
  hadTexture: boolean;
}

const MAGIC = 0x46546c67, JSON_T = 0x4e4f534a, BIN_T = 0x004e4942;
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function kvB64Decode(s: string): Uint8Array {
  const clean = s.replace(/^data:[^,]*,/, '').replace(/[^A-Za-z0-9+/_-]/g, '').replace(/-/g, '+').replace(/_/g, '/');
  const out = new Uint8Array(Math.floor(clean.length * 3 / 4));
  const map = new Int16Array(128).fill(-1); for (let i = 0; i < 64; i++) map[B64.charCodeAt(i)] = i;
  let o = 0, buf = 0, bits = 0;
  for (let i = 0; i < clean.length; i++) {
    buf = (buf << 6) | map[clean.charCodeAt(i)]; bits += 6;
    if (bits >= 8) { bits -= 8; out[o++] = (buf >> bits) & 255; }
  }
  return out.subarray(0, o);
}
export function kvB64Encode(u: Uint8Array): string {
  let s = '';
  for (let i = 0; i < u.length; i += 3) {
    const a = u[i], b = u[i + 1], c = u[i + 2], n = (a << 16) | ((b || 0) << 8) | (c || 0);
    s += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + (i + 1 < u.length ? B64[(n >> 6) & 63] : '=') + (i + 2 < u.length ? B64[n & 63] : '=');
  }
  return s;
}

// ---------- GLB read ----------
function u32(b: Uint8Array, i: number) { return (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0; }
function parseGlb(b: Uint8Array): { json: any; bin: Uint8Array } {
  if (b.length < 20 || u32(b, 0) !== MAGIC) throw new Error('This is not a .glb 3D model file.');
  if (u32(b, 4) !== 2) throw new Error('Only glTF 2.0 models are supported.');
  let off = 12, json: any = null, bin = new Uint8Array(0);
  while (off + 8 <= b.length) {
    const len = u32(b, off), type = u32(b, off + 4), data = b.subarray(off + 8, off + 8 + len);
    if (type === JSON_T) { let t = ''; for (let i = 0; i < data.length; i++) t += String.fromCharCode(data[i]); json = JSON.parse(decodeURIComponent(escape(t))); }
    else if (type === BIN_T && !bin.length) bin = data;
    off += 8 + len;
  }
  if (!json) throw new Error('The model has no description chunk.');
  const bad = (json.extensionsRequired || []).filter((e: string) => e !== 'KHR_mesh_quantization' && e !== 'KHR_texture_transform');
  if (bad.length) throw new Error('This model uses ' + bad.join(', ') + '. Export it again without compression (no Draco / meshopt / Basis / WebP).');
  return { json, bin };
}
const COMPS: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };
const CSIZE: Record<number, number> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
function viewBytes(json: any, bin: Uint8Array, bv: number): Uint8Array {
  const v = json.bufferViews[bv];
  if ((v.buffer || 0) !== 0) throw new Error('The model uses outside buffers. Export it as a single .glb.');
  return bin.subarray(v.byteOffset || 0, (v.byteOffset || 0) + v.byteLength);
}
/** Read an accessor as numbers (normalized ints become 0..1). */
function readAcc(json: any, bin: Uint8Array, idx: number): { data: Float64Array; comps: number; count: number } {
  const a = json.accessors[idx];
  if (a.sparse) throw new Error('The model uses sparse data, which is not supported.');
  const comps = COMPS[a.type], count = a.count, out = new Float64Array(count * comps);
  if (a.bufferView === undefined) return { data: out, comps, count };
  const v = json.bufferViews[a.bufferView], bytes = viewBytes(json, bin, a.bufferView);
  const cs = CSIZE[a.componentType], stride = v.byteStride || cs * comps, base = a.byteOffset || 0;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = 0; i < count; i++) for (let c = 0; c < comps; c++) {
    const p = base + i * stride + c * cs; let x = 0;
    switch (a.componentType) {
      case 5126: x = dv.getFloat32(p, true); break;
      case 5125: x = dv.getUint32(p, true); break;
      case 5123: x = dv.getUint16(p, true); if (a.normalized) x /= 65535; break;
      case 5122: x = dv.getInt16(p, true); if (a.normalized) x = Math.max(x / 32767, -1); break;
      case 5121: x = dv.getUint8(p); if (a.normalized) x /= 255; break;
      case 5120: x = dv.getInt8(p); if (a.normalized) x = Math.max(x / 127, -1); break;
    }
    out[i * comps + c] = x;
  }
  return { data: out, comps, count };
}
/** Raw tightly-packed bytes of an accessor (for copying it into the new file unchanged). */
function packAcc(json: any, bin: Uint8Array, idx: number): Uint8Array {
  const a = json.accessors[idx], comps = COMPS[a.type], cs = CSIZE[a.componentType], el = comps * cs;
  const out = new Uint8Array(a.count * el);
  if (a.bufferView === undefined) return out;
  const v = json.bufferViews[a.bufferView], bytes = viewBytes(json, bin, a.bufferView), stride = v.byteStride || el, base = a.byteOffset || 0;
  for (let i = 0; i < a.count; i++) out.set(bytes.subarray(base + i * stride, base + i * stride + el), i * el);
  return out;
}

// ---------- texture decode (read once, then discarded) ----------
interface Img { w: number; h: number; px: Uint8Array } // RGBA
function decodePng(b: Uint8Array): Img {
  const pako = require('pako');
  let off = 8, w = 0, h = 0, depth = 0, ct = 0, inter = 0; const idat: Uint8Array[] = []; let pal: Uint8Array | null = null, trns: Uint8Array | null = null;
  while (off < b.length) {
    const len = ((b[off] << 24) | (b[off + 1] << 16) | (b[off + 2] << 8) | b[off + 3]) >>> 0;
    const type = String.fromCharCode(b[off + 4], b[off + 5], b[off + 6], b[off + 7]); const d = b.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') { w = ((d[0] << 24) | (d[1] << 16) | (d[2] << 8) | d[3]) >>> 0; h = ((d[4] << 24) | (d[5] << 16) | (d[6] << 8) | d[7]) >>> 0; depth = d[8]; ct = d[9]; inter = d[12]; }
    else if (type === 'PLTE') pal = d; else if (type === 'tRNS') trns = d; else if (type === 'IDAT') idat.push(d); else if (type === 'IEND') break;
    off += 12 + len;
  }
  if (depth !== 8 || inter) throw new Error('This texture format is not supported (needs 8-bit, non-interlaced PNG).');
  const ch = ({ 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 } as any)[ct]; if (!ch) throw new Error('Unknown PNG colour type.');
  let total = 0; idat.forEach(x => total += x.length); const all = new Uint8Array(total); let o = 0; idat.forEach(x => { all.set(x, o); o += x.length; });
  const raw: Uint8Array = pako.inflate(all), row = w * ch, cur = new Uint8Array(w * h * ch);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (row + 1)], src = raw.subarray(y * (row + 1) + 1, (y + 1) * (row + 1));
    for (let x = 0; x < row; x++) {
      const a = x >= ch ? cur[y * row + x - ch] : 0, up = y ? cur[(y - 1) * row + x] : 0, ul = y && x >= ch ? cur[(y - 1) * row + x - ch] : 0;
      let v = src[x];
      if (f === 1) v += a; else if (f === 2) v += up; else if (f === 3) v += (a + up) >> 1;
      else if (f === 4) { const p = a + up - ul, pa = Math.abs(p - a), pb = Math.abs(p - up), pc = Math.abs(p - ul); v += pa <= pb && pa <= pc ? a : pb <= pc ? up : ul; }
      cur[y * row + x] = v & 255;
    }
  }
  const px = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    if (ct === 6) px.set(cur.subarray(i * 4, i * 4 + 4), i * 4);
    else if (ct === 2) { px.set(cur.subarray(i * 3, i * 3 + 3), i * 4); px[i * 4 + 3] = 255; }
    else if (ct === 0) { px[i * 4] = px[i * 4 + 1] = px[i * 4 + 2] = cur[i]; px[i * 4 + 3] = 255; }
    else if (ct === 4) { px[i * 4] = px[i * 4 + 1] = px[i * 4 + 2] = cur[i * 2]; px[i * 4 + 3] = cur[i * 2 + 1]; }
    else { const k = cur[i]; px[i * 4] = pal![k * 3]; px[i * 4 + 1] = pal![k * 3 + 1]; px[i * 4 + 2] = pal![k * 3 + 2]; px[i * 4 + 3] = trns && k < trns.length ? trns[k] : 255; }
  }
  return { w, h, px };
}
function decodeImage(b: Uint8Array, mime: string): Img {
  if (b[0] === 0x89 && b[1] === 0x50) return decodePng(b);
  if (b[0] === 0xff && b[1] === 0xd8) {
    let jpeg: any; try { jpeg = require('jpeg-js'); } catch { throw new Error('JPEG textures need the jpeg-js package (npm install jpeg-js).'); }
    const r = jpeg.decode(b, { useTArray: true, formatAsRGBA: true, maxMemoryUsageInMB: 256 });
    return { w: r.width, h: r.height, px: r.data };
  }
  throw new Error('This texture type is not supported (' + (mime || 'unknown') + '). Export with PNG or JPEG textures.');
}
function getImage(json: any, bin: Uint8Array, texIdx: number): Img | null {
  const t = json.textures?.[texIdx]; if (!t || t.source === undefined) return null;
  const im = json.images?.[t.source]; if (!im) return null;
  let bytes: Uint8Array;
  if (im.bufferView !== undefined) bytes = viewBytes(json, bin, im.bufferView);
  else if (typeof im.uri === 'string' && im.uri.startsWith('data:')) bytes = kvB64Decode(im.uri);
  else throw new Error('The texture is a separate file. Export the model as a single .glb.');
  return decodeImage(bytes, im.mimeType || '');
}

// ---------- colour helpers ----------
const toLin = (c: number) => { c /= 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
const toSrgb = (l: number) => Math.round(255 * Math.min(1, Math.max(0, l <= 0.0031308 ? l * 12.92 : 1.055 * Math.pow(l, 1 / 2.4) - 0.055)));
const hex = (c: number[]) => '#' + c.map(v => Math.round(v).toString(16).padStart(2, '0')).join('');

function kmeans(cols: Float64Array, n: number, k: number): { centers: number[][]; label: Uint8Array } {
  let seed = 12345; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const centers: number[][] = [[cols[0], cols[1], cols[2]]];
  const d2 = new Float64Array(n);
  while (centers.length < k) {   // k-means++ (deterministic)
    let sum = 0;
    for (let i = 0; i < n; i++) { let m = Infinity; for (const c of centers) { const a = cols[i * 3] - c[0], b = cols[i * 3 + 1] - c[1], e = cols[i * 3 + 2] - c[2]; m = Math.min(m, a * a + b * b + e * e); } d2[i] = m; sum += m; }
    if (sum < 1e-6) break;
    let r = rnd() * sum, pick = 0; for (let i = 0; i < n; i++) { r -= d2[i]; if (r <= 0) { pick = i; break; } }
    centers.push([cols[pick * 3], cols[pick * 3 + 1], cols[pick * 3 + 2]]);
  }
  const label = new Uint8Array(n);
  for (let it = 0; it < 12; it++) {
    const acc = centers.map(() => [0, 0, 0, 0]);
    for (let i = 0; i < n; i++) {
      let best = 0, bd = Infinity;
      centers.forEach((c, j) => { const a = cols[i * 3] - c[0], b = cols[i * 3 + 1] - c[1], e = cols[i * 3 + 2] - c[2], d = a * a + b * b + e * e; if (d < bd) { bd = d; best = j; } });
      label[i] = best; const s = acc[best]; s[0] += cols[i * 3]; s[1] += cols[i * 3 + 1]; s[2] += cols[i * 3 + 2]; s[3]++;
    }
    acc.forEach((s, j) => { if (s[3]) centers[j] = [s[0] / s[3], s[1] / s[3], s[2] / s[3]]; });
  }
  return { centers, label };
}

// ---------- main ----------
export function kvCleanGlb(input: Uint8Array, opts: { maxColors?: number } = {}): KvCleanResult {
  const K = Math.max(2, Math.min(16, opts.maxColors || 12));
  const { json, bin } = parseGlb(input);
  // 1) one colour per triangle, read from the texture (or the plain material colour)
  type Tri = { mesh: number; prim: number; idx: number[] };
  const tris: Tri[] = []; const colList: number[] = []; let hadTexture = false;
  const imgCache = new Map<number, Img | null>();
  (json.meshes || []).forEach((m: any, mi: number) => (m.primitives || []).forEach((p: any, pi: number) => {
    if ((p.mode ?? 4) !== 4) return;
    const pos = readAcc(json, bin, p.attributes.POSITION);
    const ind = p.indices !== undefined ? readAcc(json, bin, p.indices).data : Float64Array.from({ length: pos.count }, (_, i) => i);
    const mat = p.material !== undefined ? json.materials?.[p.material] : null;
    const pbr = mat?.pbrMetallicRoughness || {}; const f = pbr.baseColorFactor || [1, 1, 1, 1];
    const texIdx = pbr.baseColorTexture?.index; const uvSet = pbr.baseColorTexture?.texCoord || 0;
    let img: Img | null = null;
    if (texIdx !== undefined) { if (!imgCache.has(texIdx)) imgCache.set(texIdx, getImage(json, bin, texIdx)); img = imgCache.get(texIdx) || null; }
    const uv = img && p.attributes['TEXCOORD_' + uvSet] !== undefined ? readAcc(json, bin, p.attributes['TEXCOORD_' + uvSet]).data : null;
    if (img && uv) hadTexture = true;
    const sample = (u: number, v: number) => {
      const x = Math.min(img!.w - 1, Math.floor((u - Math.floor(u)) * img!.w)), y = Math.min(img!.h - 1, Math.floor((v - Math.floor(v)) * img!.h)), o = (y * img!.w + x) * 4;
      return [toLin(img!.px[o]), toLin(img!.px[o + 1]), toLin(img!.px[o + 2])];
    };
    for (let t = 0; t + 2 < ind.length; t += 3) {
      const a = ind[t], b = ind[t + 1], c = ind[t + 2]; let lin = [f[0], f[1], f[2]];
      if (img && uv) {
        const pts = [[(uv[a * 2] + uv[b * 2] + uv[c * 2]) / 3, (uv[a * 2 + 1] + uv[b * 2 + 1] + uv[c * 2 + 1]) / 3], [uv[a * 2], uv[a * 2 + 1]], [uv[b * 2], uv[b * 2 + 1]], [uv[c * 2], uv[c * 2 + 1]]];
        const s = [0, 0, 0]; pts.forEach(([u, v], k) => { const q = sample(u, v), w = k ? 1 : 3; s[0] += q[0] * w; s[1] += q[1] * w; s[2] += q[2] * w; });
        lin = [s[0] / 6 * f[0], s[1] / 6 * f[1], s[2] / 6 * f[2]];
      }
      tris.push({ mesh: mi, prim: pi, idx: [a, b, c] });
      colList.push(toSrgb(lin[0]), toSrgb(lin[1]), toSrgb(lin[2]));
    }
  }));
  if (!tris.length) throw new Error('The model has no triangles to colour.');
  imgCache.clear(); // the picture is done with
  // 2) group into a small palette
  const { centers, label } = kmeans(Float64Array.from(colList), tris.length, K);
  const used = Array.from(new Set(Array.from(label))).sort((x, y) => x - y);
  const remap = new Map(used.map((c, i) => [c, i]));
  const palette = used.map(c => centers[c].map(v => Math.round(v)));
  // 3) rebuild: new materials, primitives split by colour, every buffer copied fresh (picture bytes left behind)
  const outAcc: any[] = [], outViews: any[] = [], chunks: Uint8Array[] = []; let binLen = 0;
  const pushBytes = (bytes: Uint8Array, target?: number) => {
    while (binLen % 4) { chunks.push(new Uint8Array(1)); binLen++; }
    const v: any = { buffer: 0, byteOffset: binLen, byteLength: bytes.length }; if (target) v.target = target;
    outViews.push(v); chunks.push(bytes); binLen += bytes.length; return outViews.length - 1;
  };
  const accMap = new Map<number, number>();
  const copyAcc = (old: number, target?: number) => {
    if (accMap.has(old)) return accMap.get(old)!;
    const a = json.accessors[old], bytes = packAcc(json, bin, old), v = pushBytes(bytes, target);
    const na: any = { bufferView: v, componentType: a.componentType, count: a.count, type: a.type };
    if (a.normalized) na.normalized = true; if (a.min) na.min = a.min; if (a.max) na.max = a.max;
    outAcc.push(na); accMap.set(old, outAcc.length - 1); return outAcc.length - 1;
  };
  const meshes = (json.meshes || []).map((m: any, mi: number) => {
    const prims: any[] = [];
    (m.primitives || []).forEach((p: any, pi: number) => {
      const attrs: any = {};
      Object.keys(p.attributes).forEach(k => { if (!/^(TEXCOORD_|COLOR_)/.test(k)) attrs[k] = copyAcc(p.attributes[k], 34962); });
      const targets = p.targets ? p.targets.map((t: any) => { const o: any = {}; Object.keys(t).forEach(k => { if (!/^(TEXCOORD_|COLOR_)/.test(k)) o[k] = copyAcc(t[k], 34962); }); return o; }) : undefined;
      if ((p.mode ?? 4) !== 4) { const np: any = { attributes: attrs, mode: p.mode, material: 0 }; if (p.indices !== undefined) np.indices = copyAcc(p.indices, 34963); if (targets) np.targets = targets; prims.push(np); return; }
      const vcount = json.accessors[p.attributes.POSITION].count, big = vcount > 65535;
      const groups: number[][] = palette.map(() => []);
      tris.forEach((t, ti) => { if (t.mesh === mi && t.prim === pi) groups[remap.get(label[ti])!].push(...t.idx); });
      groups.forEach((g, ci) => {
        if (!g.length) return;
        const arr = big ? new Uint32Array(g) : new Uint16Array(g);
        const v = pushBytes(new Uint8Array(arr.buffer), 34963);
        outAcc.push({ bufferView: v, componentType: big ? 5125 : 5123, count: g.length, type: 'SCALAR' });
        const np: any = { attributes: attrs, indices: outAcc.length - 1, material: ci, mode: 4 }; if (targets) np.targets = targets; prims.push(np);
      });
    });
    const nm: any = { primitives: prims }; if (m.name) nm.name = m.name; if (m.weights) nm.weights = m.weights; return nm;
  });
  const skins = json.skins ? json.skins.map((s: any) => { const o: any = { joints: s.joints }; if (s.skeleton !== undefined) o.skeleton = s.skeleton; if (s.name) o.name = s.name; if (s.inverseBindMatrices !== undefined) o.inverseBindMatrices = copyAcc(s.inverseBindMatrices); return o; }) : undefined;
  const animations = json.animations ? json.animations.map((an: any) => ({ name: an.name, channels: an.channels, samplers: an.samplers.map((sm: any) => ({ input: copyAcc(sm.input), output: copyAcc(sm.output), interpolation: sm.interpolation || 'LINEAR' })) })) : undefined;
  const out: any = {
    asset: { version: '2.0', generator: 'KasVillage game-safe cleaner' },
    scene: json.scene ?? 0, scenes: json.scenes, nodes: json.nodes, meshes,
    materials: palette.map((c, i) => ({ name: 'kv_part_' + (i + 1), pbrMetallicRoughness: { baseColorFactor: [toLin(c[0]), toLin(c[1]), toLin(c[2]), 1], metallicFactor: 0, roughnessFactor: 0.9 } })),
    accessors: outAcc, bufferViews: outViews, buffers: [{ byteLength: binLen }],
  };
  if (skins) out.skins = skins; if (animations) out.animations = animations; if (json.cameras) out.cameras = json.cameras;
  if ((json.extensionsRequired || []).includes('KHR_mesh_quantization')) { out.extensionsUsed = ['KHR_mesh_quantization']; out.extensionsRequired = ['KHR_mesh_quantization']; }
  (out.nodes || []).forEach((n: any) => { if (n.extensions) delete n.extensions; });
  // 4) write GLB
  let js = unescape(encodeURIComponent(JSON.stringify(out))); while (js.length % 4) js += ' ';
  while (binLen % 4) { chunks.push(new Uint8Array(1)); binLen++; }
  const total = 12 + 8 + js.length + 8 + binLen, glb = new Uint8Array(total), dv = new DataView(glb.buffer);
  dv.setUint32(0, MAGIC, true); dv.setUint32(4, 2, true); dv.setUint32(8, total, true);
  dv.setUint32(12, js.length, true); dv.setUint32(16, JSON_T, true); for (let i = 0; i < js.length; i++) glb[20 + i] = js.charCodeAt(i);
  let o = 20 + js.length; dv.setUint32(o, binLen, true); dv.setUint32(o + 4, BIN_T, true); o += 8;
  chunks.forEach(c => { glb.set(c, o); o += c.length; });
  return { glb, palette: palette.map(hex), triangles: tris.length, bytesIn: input.length, bytesOut: glb.length, hadTexture };
}
