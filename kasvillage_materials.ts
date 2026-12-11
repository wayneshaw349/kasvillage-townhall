// ============================================================================
// kasvillage_materials.ts - KasVillage procedural materials (SDK module)
// ----------------------------------------------------------------------------
// Realistic surfaces from CODE ONLY - no image files, nothing to download, nothing
// to smuggle. A material is a small RECIPE (type + seed + a few numbers); the same
// recipe always produces the same pixels on every phone.
//
// Each material comes out as a full PBR set, like the textures studios use:
//   albedo  - the colour                      (RGBA)
//   normal  - the bumps that catch the light  (RGBA, tangent space)
//   orm     - R = ambient occlusion, G = roughness, B = metalness   (glTF layout)
//   height  - the raw relief (0..1), for parallax / displacement
// Everything tiles seamlessly, so one 512px material covers a whole street.
//
// Build the world with it: streets (cobble, asphalt, sidewalk), houses (brick,
// plaster, timber, roof tiles), castles (block stone, slate), rooms (wood floors,
// tiles, marble), nature (rock, dirt, grass, sand, bark, water).
//
//   import { kvMaterial, kvMaterialToThree, KV_MATERIAL_PRESETS } from './kasvillage_materials';
//   const mat = kvMaterialToThree(THREE, kvMaterial('castle_stone', { seed: 7 }), { repeat: 4 });
//   mesh.material = mat;
//
// Or write your own rule set:
//   kvMaterial({ type: 'bricks', palette: ['#7a3b2a', '#9a4e36'], params: { rows: 10, mortar: .06 }, wear: .5, moss: .3 })
//
// Generate once when your game loads and reuse it - every material is cached by recipe.
// ============================================================================

export type KvMatType =
  | 'bricks' | 'blocks' | 'cobble' | 'tiles' | 'planks' | 'roof_tiles' | 'slate'
  | 'plaster' | 'concrete' | 'asphalt' | 'marble' | 'rock' | 'dirt' | 'grass'
  | 'sand' | 'bark' | 'water' | 'metal'
  | 'curb' | 'gutter' | 'drain' | 'step' | 'glass' | 'shutters' | 'studded_door'
  | 'ceiling' | 'rug' | 'fabric' | 'wallpaper'
  | 'steel' | 'polished' | 'leather' | 'ceramic' | 'wood' | 'velvet' | 'wicker';

export interface KvMaterialRecipe {
  type: KvMatType;
  seed?: number;
  size?: 128 | 256 | 512 | 1024;
  palette?: string[];               // 2-4 colours, darkest -> lightest
  mortarColor?: string;             // grout / mortar / gap colour
  params?: Record<string, number>;  // pattern rules (rows, cols, mortar, offset...)
  wear?: number;                    // 0..1 chipped edges, cracks, worn faces
  grime?: number;                   // 0..1 dirt collected in the low spots
  moss?: number;                    // 0..1 moss / lichen in damp crevices
  wet?: number;                     // 0..1 rain-darkened and shiny
  normalStrength?: number;          // bump strength (default 1)
  roughness?: number;               // base roughness 0..1
  metalness?: number;               // 0..1 (metal types only)
  age?: number;                     // 0..1 one knob: sets wear, grime, moss and weeds together (new -> ancient)
  puddles?: number;                 // 0..1 rain water pooling in the low spots (use with wet)
  weeds?: number;                   // 0..1 grass and weeds growing out of the gaps
  stains?: number;                  // 0..1 dark drip streaks running down
  soot?: number;                    // 0..1 smoke blackening (torches, fires, chimneys)
}

export interface KvMaterialMaps {
  size: number;
  albedo: Uint8ClampedArray;
  normal: Uint8ClampedArray;
  orm: Uint8ClampedArray;
  height: Float32Array;
  recipe: KvMaterialRecipe;
}

// ---------------------------------------------------------------------------
// NOISE TOOLKIT (tileable: every function takes a period so edges wrap)
// ---------------------------------------------------------------------------
const imul = Math.imul;
export function kvHash2(x: number, y: number, seed: number): number {
  let n = imul(x | 0, 374761393) ^ imul(y | 0, 668265263) ^ imul(seed | 0, 1442695041);
  n = imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}
const mod = (a: number, p: number) => ((a % p) + p) % p;
const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (a: number, b: number, x: number) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };

const GX = new Float32Array(16), GY = new Float32Array(16);
for (let k = 0; k < 16; k++) { GX[k] = Math.cos(k * Math.PI / 8); GY[k] = Math.sin(k * Math.PI / 8); }
/** Tileable gradient (Perlin) noise. x,y in lattice units; period in lattice cells. Returns -1..1 (roughly). */
export function kvPerlin(x: number, y: number, period: number, seed: number): number {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const g = (ix: number, iy: number, dx: number, dy: number) => {
    const k = (kvHash2(mod(ix, period), mod(iy, period), seed) * 16) | 0;   // 16 fixed directions - no trig per pixel
    return GX[k] * dx + GY[k] * dy;
  };
  const u = fade(xf), v = fade(yf);
  return lerp(lerp(g(xi, yi, xf, yf), g(xi + 1, yi, xf - 1, yf), u), lerp(g(xi, yi + 1, xf, yf - 1), g(xi + 1, yi + 1, xf - 1, yf - 1), u), v) * 1.41;
}

/** Fractal noise, 0..1. u,v in 0..1 (one tile). base = lattice cells across the tile. */
export function kvFbm(u: number, v: number, base: number, oct: number, seed: number, gain = 0.5, ridged = false): number {
  let sum = 0, amp = 0.5, norm = 0, f = base;
  for (let o = 0; o < oct; o++) {
    let n = kvPerlin(u * f, v * f, f, seed + o * 101);
    if (ridged) n = 1 - Math.abs(n), n = n * n * 2 - 1;
    sum += n * amp; norm += amp; amp *= gain; f *= 2;
  }
  return clamp01(sum / norm * 0.5 + 0.5);
}

/** Tileable cellular (Worley) noise. Returns nearest (f1), second (f2) distances and a cell id 0..1. */
export function kvWorley(u: number, v: number, cells: number, seed: number, jitter = 1): { f1: number; f2: number; id: number; cx: number; cy: number } {
  const x = u * cells, y = v * cells, xi = Math.floor(x), yi = Math.floor(y);
  let f1 = 9, f2 = 9, id = 0, cx = 0, cy = 0;
  for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
    const gx = xi + i, gy = yi + j, wx = mod(gx, cells), wy = mod(gy, cells);
    const px = gx + 0.5 + (kvHash2(wx, wy, seed) - 0.5) * jitter, py = gy + 0.5 + (kvHash2(wx, wy, seed + 7) - 0.5) * jitter;
    const d = Math.hypot(px - x, py - y);
    if (d < f1) { f2 = f1; f1 = d; id = kvHash2(wx, wy, seed + 13); cx = px / cells; cy = py / cells; } else if (d < f2) f2 = d;
  }
  return { f1, f2, id, cx, cy };
}

/** Perlin noise with separate periods across and down (for stretched grain: wood, bark, rain streaks). */
export function kvPerlinXY(x: number, y: number, px: number, py: number, seed: number): number {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const g = (ix: number, iy: number, dx: number, dy: number) => { const k = (kvHash2(mod(ix, px), mod(iy, py), seed) * 16) | 0; return GX[k] * dx + GY[k] * dy; };
  const u = fade(xf), v = fade(yf);
  return lerp(lerp(g(xi, yi, xf, yf), g(xi + 1, yi, xf - 1, yf), u), lerp(g(xi, yi + 1, xf, yf - 1), g(xi + 1, yi + 1, xf - 1, yf - 1), u), v) * 1.41;
}
/** Stretched fractal noise 0..1: fx cells across, fy cells down (both integers so it tiles). */
export function kvFbmXY(u: number, v: number, fx: number, fy: number, oct: number, seed: number): number {
  let sum = 0, amp = 0.5, norm = 0, a = fx, b = fy;
  for (let o = 0; o < oct; o++) { sum += kvPerlinXY(u * a, v * b, a, b, seed + o * 131) * amp; norm += amp; amp *= 0.5; a *= 2; b *= 2; }
  return clamp01(sum / norm * 0.5 + 0.5);
}
/** Cellular noise with different cell counts across and down (tall bark plates, long setts). */
export function kvWorleyXY(u: number, v: number, cx: number, cy: number, seed: number, jitter = 1): { f1: number; f2: number; id: number } {
  const x = u * cx, y = v * cy, xi = Math.floor(x), yi = Math.floor(y);
  let f1 = 9, f2 = 9, id = 0;
  for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
    const gx = xi + i, gy = yi + j, wx = mod(gx, cx), wy = mod(gy, cy);
    const px = gx + 0.5 + (kvHash2(wx, wy, seed) - 0.5) * jitter, py = gy + 0.5 + (kvHash2(wx, wy, seed + 7) - 0.5) * jitter;
    const d = Math.hypot(px - x, py - y);
    if (d < f1) { f2 = f1; f1 = d; id = kvHash2(wx, wy, seed + 13); } else if (d < f2) f2 = d;
  }
  return { f1, f2, id };
}

// ---------------------------------------------------------------------------
// COLOUR
// ---------------------------------------------------------------------------
type RGB = [number, number, number];
export function kvHex(h: string): RGB {
  const s = String(h || '#808080').replace('#', '');
  const n = parseInt(s.length === 3 ? s.split('').map((c) => c + c).join('') : s, 16) || 0;
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}
const mixc = (a: RGB, b: RGB, t: number): RGB => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
/** pick along a palette (0..1), smooth between stops */
function ramp(pal: RGB[], t: number): RGB {
  t = clamp01(t) * (pal.length - 1);
  const i = Math.min(pal.length - 2, Math.floor(t));
  return mixc(pal[i], pal[i + 1], t - i);
}

// ---------------------------------------------------------------------------
// PATTERN RULES - each returns per-pixel height (0..1), a cell id, and how close
// the pixel is to a gap (0 = in the gap/mortar, 1 = face centre).
// ---------------------------------------------------------------------------
interface Px { h: number; id: number; face: number; tone: number; gap: number; metal?: number; glass?: number; paint?: number }
type Pattern = (u: number, v: number, P: Record<string, number>, seed: number, wear: number) => Px;

/** Bricks / blocks / tiles share one running-bond rule. */
function bond(u: number, v: number, P: Record<string, number>, seed: number, wear: number, rough: number): Px {
  const rows = P.rows, cols = P.cols, mortar = P.mortar, bevel = P.bevel ?? 0.02, offset = P.offset ?? 0.5;
  const ry = v * rows, row = Math.floor(ry), fy = ry - row;
  const rx = u * cols + (row % 2) * offset + (P.rowJitter ? kvHash2(mod(row, rows), 0, seed + 3) * P.rowJitter : 0);
  const col = Math.floor(rx), fx = rx - col;
  const id = kvHash2(mod(col, cols), mod(row, rows), seed);
  // edge distance in UV units, with wobble so edges are hand-laid, not ruler-straight
  const wob = (kvFbm(u, v, 24, 2, seed + 9) - 0.5) * (0.012 + wear * 0.02);
  const ex = Math.min(fx, 1 - fx) / cols, ey = Math.min(fy, 1 - fy) / rows;
  let e = Math.min(ex, ey) + wob;
  // chipped corners and edges
  const chip = kvFbm(u, v, 40, 3, seed + 21);
  e -= Math.max(0, chip - (0.72 - wear * 0.25)) * 0.05 * (0.5 + wear);
  const gap = smooth(mortar * 0.5, mortar * 0.5 + bevel, e);
  // face: slightly domed / uneven per stone, plus surface grain
  const tilt = (kvHash2(mod(col, cols), mod(row, rows), seed + 5) - 0.5) * 0.15;
  const grain = kvFbm(u, v, 32, 5, seed + 1) * rough;
  const h = gap * (0.7 + tilt * (fx - 0.5) + grain * 0.3) + (1 - gap) * kvFbm(u, v, 64, 3, seed + 2) * 0.12;
  return { h, id, face: gap, tone: grain, gap: 1 - gap };
}

const PATTERNS: Record<string, Pattern> = {
  bricks: (u, v, P, s, w) => bond(u, v, { rows: 16, cols: 4, mortar: 0.012, bevel: 0.006, ...P }, s, w, 0.6),
  blocks: (u, v, P, s, w) => bond(u, v, { rows: 5, cols: 3, mortar: 0.014, bevel: 0.02, rowJitter: 0.4, ...P }, s, w, 1),
  tiles: (u, v, P, s, w) => bond(u, v, { rows: 4, cols: 4, mortar: 0.008, bevel: 0.006, offset: 0, ...P }, s, w * 0.4, 0.15),
  slate: (u, v, P, s, w) => {
    const px = bond(u, v, { rows: 8, cols: 5, mortar: 0.006, bevel: 0.004, ...P }, s, w, 0.5);
    const rows = P.rows ?? 8, fy = v * rows - Math.floor(v * rows);
    px.h = px.face * (0.35 + fy * 0.6) + kvFbm(u, v, 48, 4, s + 31) * 0.1; // overlap: each slate thicker at its bottom
    return px;
  },
  roof_tiles: (u, v, P, s, w) => {
    const rows = P.rows ?? 9, cols = P.cols ?? 8;
    const ry = v * rows, row = Math.floor(ry), fy = ry - row;
    const rx = u * cols + (row % 2) * 0.5, col = Math.floor(rx), fx = rx - col;
    const arch = Math.sqrt(Math.max(0, 1 - Math.pow((fx - 0.5) * 2, 2))); // round tile bottoms
    const bottom = 0.78 + arch * 0.22;
    const inTile = fy < bottom ? 1 : 0;
    const curve = Math.sin(fx * Math.PI);                                   // barrel shape across
    const id = kvHash2(mod(col, cols), mod(row, rows), s);
    const h = inTile * (0.25 + fy * 0.55 + curve * 0.2) + kvFbm(u, v, 40, 4, s + 4) * 0.08;
    return { h, id, face: inTile * smooth(0, 0.08, Math.min(fx, 1 - fx)), tone: curve, gap: 1 - inTile };
  },
  cobble: (u, v, P, s, w) => {
    // rounded, worn stones bedded in sand: pillow-shaped tops, narrow packed gaps, each stone its own colour
    const wu = mod(u + (kvFbm(u, v, 4, 2, s + 41) - 0.5) * 0.04, 1), wv = mod(v + (kvFbm(u, v, 4, 2, s + 43) - 0.5) * 0.04, 1);
    const W = kvWorley(wu, wv, P.cells ?? 7, s, 0.8);
    const edge = W.f2 - W.f1, g = P.gap ?? 0.035;
    // round the corners off: a stone is its cell, trimmed to a rounded blob around its centre
    const rad = 0.64 + (kvHash2((W.id * 7919) | 0, 3, s + 11) - 0.5) * 0.12;
    const round = rad - W.f1;                                                  // >0 inside the blob
    const shape = Math.min(edge * 0.9, round + edge * 0.35);
    const face = smooth(g, g + 0.05, shape);
    const pillow = Math.sqrt(smooth(g, g + 0.3, shape));                       // round shoulders, flatter worn top
    const tilt = (kvHash2((W.id * 9973) | 0, 1, s + 5) - 0.5) * 0.18 * (W.cx - u + W.cy - v) * 7;
    const pits = kvFbm(u, v, 90, 3, s + 3) * 0.08, sandH = kvFbm(u, v, 120, 2, s + 6) * 0.12;
    const h = face * (0.42 + pillow * 0.48 + tilt * 0.1 + pits) + (1 - face) * sandH - w * kvFbm(u, v, 18, 3, s + 8) * 0.08 * face;
    return { h: clamp01(h), id: W.id, face, tone: pillow * 0.6 + kvFbm(u, v, 24, 3, s + 9) * 0.4, gap: 1 - face };
  },
  planks: (u, v, P, s, w) => {
    // flat-sawn boards: cathedral arches along the length, open pores, knots that bend the grain
    const rows = P.rows ?? 6, ry = v * rows, row = Math.floor(ry), fy = ry - row;
    const segs = Math.max(1, Math.round(1 / (P.length ?? 1)));
    const shift = kvHash2(mod(row, rows), 0, s);
    const bx = mod(u + shift, 1) * segs, bi = Math.floor(bx), fx = bx - bi;
    const id = kvHash2(mod(bi, segs), mod(row, rows), s + 1);
    const ey = Math.min(fy, 1 - fy), ex = Math.min(fx, 1 - fx) / Math.max(1, rows / segs);
    const face = Math.min(smooth(0, 0.045, ey), smooth(0, 0.012, ex));
    const bevel = Math.min(smooth(0, 0.16, ey), smooth(0, 0.05, ex));
    const wobble = (kvFbmXY(u, v, 2 * segs, rows, 3, s + 11) - 0.5) * 0.5;
    const K = kvWorleyXY(u, v, 10 * segs, rows * 2, s + 19, 0.8), isKnot = K.id > 0.86 ? 1 : 0;
    const knotPull = isKnot * smooth(0.55, 0, K.f1);
    const across = Math.abs(fy - 0.5 + wobble * 0.3 + (id - 0.5) * 0.25);
    const arch = across * (5 + id * 6) - fx * (id > 0.5 ? 1.6 : -1.6) + knotPull * 3;
    const rings = Math.pow(0.5 + 0.5 * Math.sin(arch * Math.PI * 2), 2.2);           // sharp late-wood lines
    const pores = kvFbmXY(u, v, 6 * segs * 32, rows * 4, 2, s + 17);
    const knot = isKnot * smooth(0.22, 0.05, K.f1);
    const tone = clamp01(rings * 0.5 + pores * 0.25 + id * 0.35 - knot * 0.7);
    const h = face * (0.62 + bevel * 0.18 + (1 - rings) * 0.06 - pores * 0.05 - knot * 0.1) - w * kvFbm(u, v, 16, 3, s + 23) * 0.12 * face;
    return { h: clamp01(h), id, face, tone, gap: 1 - face };
  },
  plaster: (u, v, P, s, w) => {
    const big = kvFbm(u, v, 3, 4, s), fine = kvFbm(u, v, 48, 4, s + 5);
    const C = kvWorley(u, v, P.crackCells ?? 6, s + 9, 1), crack = smooth(0.035, 0, C.f2 - C.f1) * (kvFbm(u, v, 6, 3, s + 12) > 0.62 - w * 0.25 ? 1 : 0);
    const flake = smooth(0.7 - w * 0.12, 0.74 - w * 0.12, kvFbm(u, v, 5, 5, s + 15));   // plaster fallen off (rare patches)
    const h = clamp01(0.6 + (big - 0.5) * 0.25 + fine * 0.12 - crack * 0.35 - flake * 0.3);
    return { h, id: big, face: 1 - crack, tone: fine, gap: Math.max(crack, flake) };
  },
  concrete: (u, v, P, s, w) => {
    const big = kvFbm(u, v, 4, 4, s), fine = kvFbm(u, v, 96, 3, s + 2);
    const pores = kvWorley(u, v, 70, s + 3, 1), pore = smooth(0.18, 0.05, pores.f1) * (pores.id > 0.6 ? 1 : 0);
    const C = kvWorley(u, v, 5, s + 7, 1), crack = smooth(0.02, 0, C.f2 - C.f1) * (kvFbm(u, v, 5, 2, s + 8) > 0.7 - w * 0.3 ? 1 : 0);
    const h = clamp01(0.6 + (big - 0.5) * 0.12 + fine * 0.1 - pore * 0.25 - crack * 0.4);
    return { h, id: big, face: 1, tone: fine, gap: Math.max(pore, crack) };
  },
  asphalt: (u, v, P, s, w) => {
    const agg = kvWorley(u, v, P.grain ?? 140, s, 1), stone = smooth(0.45, 0.2, agg.f1);
    const fine = kvFbm(u, v, 128, 2, s + 1), patch = kvFbm(u, v, 3, 4, s + 2);
    const C = kvWorley(u, v, 4, s + 5, 1), crack = smooth(0.012, 0, C.f2 - C.f1) * (kvFbm(u, v, 4, 3, s + 6) > 0.66 - w * 0.3 ? 1 : 0);
    const h = clamp01(0.45 + stone * 0.25 * agg.id + fine * 0.1 - crack * 0.4);
    return { h, id: agg.id * stone, face: 1, tone: patch, gap: crack };
  },
  marble: (u, v, P, s, w) => {
    const warp = kvFbm(u, v, 3, 5, s) * 4 + kvFbm(u, v, 8, 3, s + 1);
    const vein = Math.pow(1 - Math.abs(Math.sin((u * 2 + v * 1 + warp) * Math.PI)), P.sharp ?? 14);
    const tiles = P.tiles ? bond(u, v, { rows: P.tiles, cols: P.tiles, mortar: 0.004, bevel: 0.003, offset: 0 }, s, 0, 0.05) : null;
    const face = tiles ? tiles.face : 1;
    return { h: 0.85 * face + kvFbm(u, v, 64, 2, s + 4) * 0.02, id: tiles ? tiles.id : 0.5, face, tone: vein, gap: 1 - face };
  },
  rock: (u, v, P, s, w) => {
    const wx = kvFbm(u, v, 3, 3, s + 1), wy = kvFbm(u, v, 3, 3, s + 2);
    const uu = mod(u + (wx - 0.5) * 0.35, 1), vv = mod(v + (wy - 0.5) * 0.35, 1);
    const ridge = kvFbm(uu, vv, 4, 6, s, 0.55, true), strata = 0.5 + 0.5 * Math.sin((vv * (P.strata ?? 7) + wx * 2) * Math.PI * 2);
    const C = kvWorley(uu, vv, 5, s + 7, 1), crack = smooth(0.03, 0, C.f2 - C.f1);
    const h = clamp01(ridge * 0.75 + strata * 0.12 + kvFbm(u, v, 64, 3, s + 9) * 0.1 - crack * 0.25);
    return { h, id: C.id, face: 1 - crack, tone: strata, gap: crack };
  },
  dirt: (u, v, P, s, w) => {
    const base = kvFbm(u, v, 6, 6, s), clumps = kvFbm(u, v, 24, 3, s + 1);
    const pb = kvWorley(u, v, P.pebbles ?? 34, s + 2, 1), peb = smooth(0.32, 0.12, pb.f1) * (pb.id > 0.55 ? 1 : 0);
    const h = clamp01(base * 0.55 + clumps * 0.25 + peb * 0.35);
    return { h, id: pb.id, face: 1, tone: clumps, gap: 1 - peb };
  },
  grass: (u, v, P, s, w) => {
    // dense blades: anisotropic noise stretched along the blade direction, many layers
    let blades = 0, a = 0.5, n = 0;
    for (let o = 0; o < 4; o++) { const f = (P.density ?? 48) * (1 << o); blades += kvPerlin(u * f, v * f * 0.18, f, s + o * 7) * a; n += a; a *= 0.6; }
    blades = clamp01(blades / n * 0.5 + 0.5);
    const tufts = kvFbm(u, v, 6, 4, s + 3), dirt = smooth(0.62, 0.72, kvFbm(u, v, 4, 4, s + 9)) * (P.bare ?? 0.6);
    const h = clamp01(blades * 0.7 + tufts * 0.3 - dirt * 0.4);
    return { h, id: tufts, face: 1 - dirt, tone: blades, gap: dirt };
  },
  sand: (u, v, P, s, w) => {
    const warp = kvFbm(u, v, 3, 3, s);
    const ripples = 0.5 + 0.5 * Math.sin((v * (P.ripples ?? 18) + warp * 3) * Math.PI * 2);
    const grain = kvFbm(u, v, 160, 2, s + 1);
    return { h: clamp01(ripples * 0.4 + grain * 0.25 + kvFbm(u, v, 5, 4, s + 2) * 0.35), id: grain, face: 1, tone: ripples, gap: 0 };
  },
  bark: (u, v, P, s, w) => {
    // tall corky plates split by deep, branching furrows; vertical fibres; plates crack across
    const plates = P.plates ?? 6, tall = Math.max(1, Math.round(plates / 3));
    const wu = mod(u + (kvFbmXY(u, v, 3, 2, 3, s + 1) - 0.5) * 0.16, 1);
    const W = kvWorleyXY(wu, v, plates, tall, s, 0.95), W2 = kvWorleyXY(wu, v, plates * 2, tall * 2, s + 3, 0.95);
    const furrow = Math.min(smooth(0.0, 0.22, W.f2 - W.f1), 0.35 + 0.65 * smooth(0.0, 0.16, W2.f2 - W2.f1));
    const fibres = kvFbmXY(u, v, 48, 6, 3, s + 7);
    const lumps = kvFbm(u, v, 12, 4, s + 9);
    const cross = Math.pow(Math.abs(Math.sin((v * tall * 9 + lumps * 2) * Math.PI)), 18) * smooth(0.3, 0.6, furrow) * 0.35;
    const h = clamp01(Math.pow(furrow, 0.75) * (0.6 + lumps * 0.25) + fibres * 0.12 - cross);
    return { h, id: W.id, face: furrow, tone: clamp01(fibres * 0.55 + lumps * 0.45), gap: 1 - furrow };
  },
  water: (u, v, P, s, w) => {
    const a = kvFbm(u, v, 4, 5, s), b = kvFbm(mod(u + 0.37, 1), v, 9, 4, s + 3);
    return { h: clamp01(a * 0.6 + b * 0.4), id: a, face: 1, tone: b, gap: 0 };
  },
  curb: (u, v, P, s, w) => {
    // long granite blocks; top edge chamfered; salt-and-pepper speckle
    const px = bond(u, v, { rows: P.rows ?? 2, cols: P.cols ?? 2, mortar: 0.008, bevel: 0.03, offset: 0.37 }, s, w, 0.4);
    const sp = kvWorley(u, v, 180, s + 5, 1), speck = sp.f1 < 0.3 ? sp.id : 0.5;
    return { ...px, tone: clamp01(px.tone * 0.4 + speck * 0.6) };
  },
  gutter: (u, v, P, s, w) => {
    const across = (v - 0.5) * 2, channel = across * across;                          // U-shaped trough down the middle
    const grain = kvFbm(u, v, 64, 3, s + 1), seams = smooth(0.004, 0, Math.abs(mod(u * (P.sections ?? 2), 1) - 0.5) - 0.496);
    const h = clamp01(0.25 + channel * 0.6 + grain * 0.08 - seams * 0.2);
    return { h, id: grain, face: 1 - seams, tone: grain, gap: seams };
  },
  drain: (u, v, P, s, w) => {
    // cast-iron grate: frame, slots, raised pattern; one cover per tile
    const slots = P.slots ?? 9, fx = mod(u * slots, 1), inX = fx > 0.18 && fx < 0.82, inY = v > 0.14 && v < 0.86;
    const frame = u < 0.06 || u > 0.94 || v < 0.06 || v > 0.94;
    const hole = inX && inY && !frame ? 1 : 0;
    const dots = smooth(0.25, 0.1, kvWorley(u, v, 30, s + 2, 0.2).f1) * (1 - hole);
    const h = hole ? 0.05 : clamp01(0.75 + dots * 0.08 + (frame ? 0.1 : 0) + kvFbm(u, v, 48, 3, s) * 0.05);
    return { h, id: 0.5, face: 1 - hole, tone: kvFbm(u, v, 20, 3, s + 4), gap: hole, metal: 1 - hole };
  },
  step: (u, v, P, s, w) => {
    // worn stone step: centuries of feet have dished the middle
    const dish = Math.exp(-Math.pow((u - 0.5) / 0.22, 2)) * Math.exp(-Math.pow((v - 0.45) / 0.3, 2)) * (0.15 + w * 0.25);
    const edge = smooth(0, 0.08, Math.min(u, 1 - u, v, 1 - v));
    const grain = kvFbm(u, v, 40, 4, s + 1);
    return { h: clamp01(edge * (0.85 - dish) + grain * 0.08), id: grain, face: edge, tone: grain * 0.6 + dish * 2, gap: 1 - edge };
  },
  glass: (u, v, P, s, w) => {
    // window: wooden frame + muntins dividing panes of slightly wavy old glass
    const cols = P.cols ?? 2, rows = P.rows ?? 3, m = P.muntin ?? 0.035;
    const fx = mod(u * cols, 1), fy = mod(v * rows, 1);
    const bar = Math.min(Math.min(fx, 1 - fx) / rows * cols, Math.min(fy, 1 - fy));
    const outer = Math.min(u, 1 - u, v, 1 - v);
    const pane = smooth(m * 0.5, m * 0.5 + 0.006, Math.min(bar, outer - m)) ;
    const wavy = kvFbm(u, v, 6, 3, s + 1);
    const h = clamp01(pane * (0.4 + wavy * 0.03) + (1 - pane) * (0.8 + kvFbm(u, v, 32, 3, s + 2) * 0.1));
    return { h, id: 0.5, face: 1 - pane, tone: kvFbmXY(u, v, 2, 24, 3, s + 3), gap: 0, glass: pane };
  },
  shutters: (u, v, P, s, w) => {
    // louvred shutter: angled slats inside a frame; painted wood, paint peeling with age
    const slats = P.slats ?? 14, fy = mod(v * slats, 1);
    const frame = Math.min(u, 1 - u) < 0.08 || Math.min(v, 1 - v) < 0.06 || Math.abs(u - 0.5) < 0.02;
    const slope = frame ? 0.8 : 0.35 + fy * 0.5 - smooth(0.9, 1, fy) * 0.5;
    const grain = kvFbmXY(u, v, 4, 64, 3, s + 1), peel = smooth(0.74 - w * 0.12, 0.77 - w * 0.12, kvFbm(u, v, 10, 5, s + 2));
    return { h: clamp01(slope + grain * 0.05 - peel * 0.05), id: 0.5, face: 1, tone: grain, gap: 0, paint: 1 - peel };
  },
  studded_door: (u, v, P, s, w) => {
    // heavy plank door: vertical boards, two iron straps, rows of round studs
    const boards = P.boards ?? 5, fx = mod(u * boards, 1), bi = Math.floor(u * boards);
    const id = kvHash2(mod(bi, boards), 3, s);
    const seam = smooth(0, 0.04, Math.min(fx, 1 - fx));
    const strap = (Math.abs(v - 0.2) < 0.05 || Math.abs(v - 0.8) < 0.05) ? 1 : 0;
    const sv = Math.abs(v - 0.2) < 0.05 ? 0.2 : 0.8, stud = strap ? smooth(0.022, 0.012, Math.hypot(mod(u * boards * 2, 1) - 0.5, (v - sv) * boards * 2)) : 0;
    const grain = kvFbmXY(u, v, boards * 3, 40, 3, s + 1);
    const h = clamp01(seam * (0.6 + grain * 0.08) + strap * 0.12 + stud * 0.15);
    return { h, id, face: seam, tone: grain, gap: 1 - seam, metal: Math.max(strap, stud) };
  },
  ceiling: (u, v, P, s, w) => {
    const trowel = kvFbm(u, v, 5, 4, s), swirl = 0.5 + 0.5 * Math.sin((u * 7 + trowel * 3) * Math.PI * 2) * Math.sin((v * 5 + trowel * 2) * Math.PI * 2);
    return { h: clamp01(0.7 + (trowel - 0.5) * 0.1 + swirl * 0.03 + kvFbm(u, v, 96, 2, s + 1) * 0.04), id: trowel, face: 1, tone: swirl * 0.3 + trowel * 0.7, gap: 0 };
  },
  rug: (u, v, P, s, w) => {
    // hand-knotted: every knot is one coloured tuft, so the design is drawn at knot resolution (slightly stepped edges)
    const K = P.knots ?? 128, ku = Math.floor(u * K), kv = Math.floor(v * K), qu = (ku + 0.5) / K, qv = (kv + 0.5) / K;
    const d = Math.min(qu, 1 - qu, qv, 1 - qv), dia = Math.abs(qu - 0.5) + Math.abs(qv - 0.5) * 1.15;
    const wav = Math.sin(Math.atan2(qv - 0.5, qu - 0.5) * 8) * 0.02;
    let band = 0.15;
    if (d < 0.045) band = 0.95; else if (d < 0.1) band = (Math.sin((qu + qv) * 60) > 0.2 ? 0.55 : 0.75); else if (d < 0.12) band = 0.95;
    else if (dia < 0.17 + wav) band = 0.75; else if (dia < 0.21 + wav) band = 0.95; else if (dia < 0.24 + wav) band = 0.55;
    else if (Math.abs(mod(qu * 6, 1) - 0.5) < 0.08 && Math.abs(mod(qv * 6, 1) - 0.5) < 0.08) band = 0.55;     // scattered field motifs
    const kx = mod(u * K, 1) - 0.5, ky = mod(v * K, 1) - 0.5, tuft = 1 - Math.min(1, (kx * kx + ky * ky) * 3.2);
    const jitter = (kvHash2(mod(ku, K), mod(kv, K), s + 1) - 0.5) * 0.12, wear2 = kvFbm(u, v, 5, 4, s + 3);
    const worn = smooth(0.62 - w * 0.2, 0.7 - w * 0.2, wear2);                                 // pile worn down to the warp
    return { h: clamp01(0.55 + tuft * 0.25 * (1 - worn) + jitter * 0.3), id: clamp01(band + jitter), face: 1, tone: clamp01(band * 0.8 + jitter + tuft * 0.1 - worn * 0.25), gap: worn * 0.4 };
  },
  fabric: (u, v, P, s, w) => {
    const n = P.threads ?? 96, tx = mod(u * n, 1), ty = mod(v * n, 1), over = ((Math.floor(u * n) + Math.floor(v * n)) & 1);
    const thread = over ? Math.sin(tx * Math.PI) : Math.sin(ty * Math.PI);
    const slub = kvFbmXY(u, v, n / 4, 4, 2, s + 1);
    return { h: clamp01(0.4 + thread * 0.4 + slub * 0.1), id: slub, face: 1, tone: clamp01(thread * 0.4 + slub * 0.6), gap: 0 };
  },
  wallpaper: (u, v, P, s, w) => {
    // printed paper: damask flowers (or stripes), paper fibre, edges yellowed and lifting with age
    const rep = P.repeat ?? 3, fx = mod(u * rep, 1) - 0.5, fy = mod(v * rep, 1) - 0.5;
    let print = 0;
    if (P.stripes) { const sx = mod(u * rep * 4, 1); print = sx < 0.42 ? 1 : (Math.abs(sx - 0.71) < 0.02 ? 1 : 0); }
    else {
      const r = Math.hypot(fx, fy * 0.8), a = Math.atan2(fy, fx);
      const petal = 0.18 + 0.1 * Math.cos(a * 6) + 0.04 * Math.cos(a * 12);
      const stem = Math.abs(fx) < 0.012 && Math.abs(fy) > 0.25 ? 1 : 0;
      const leaf = Math.hypot(Math.abs(fx) - 0.2, fy - 0.3) < 0.07 || Math.hypot(Math.abs(fx) - 0.2, fy + 0.3) < 0.07 ? 1 : 0;
      print = (r < petal && r > 0.05) || stem || leaf ? 1 : 0;
    }
    const fibre = kvFbm(u, v, 128, 2, s + 1), seam = smooth(0.003, 0, Math.abs(mod(u * (P.seams ?? 2), 1) - 0.5) - 0.497);
    const fade2 = kvFbm(u, v, 3, 3, s + 7), soft = print * (0.85 + kvFbm(u, v, 200, 1, s + 9) * 0.15);
    return { h: clamp01(0.6 + soft * 0.06 + fibre * 0.06 - seam * 0.2), id: print, face: 1 - seam, tone: clamp01(fibre * 0.6 + fade2 * 0.4), gap: seam, paint: soft * (0.75 + fade2 * 0.25) };
  },
  steel: (u, v, P, s, w) => {
    // forged steel: brushed along the length, hammer dents, optional damascus folds
    const brushed = kvFbmXY(u, v, 2, 180, 2, s), dents = kvWorley(u, v, P.dents ?? 10, s + 2, 1);
    const dent = smooth(0.5, 0, dents.f1) * 0.05 * (P.hammered ?? 1);
    const fold = P.damascus ? 0.5 + 0.5 * Math.sin((v * (P.damascus * 10) + kvFbm(u, v, 3, 4, s + 4) * 4 + kvFbm(u, v, 9, 2, s + 6)) * Math.PI * 2) : 0.5;
    const scratch = Math.pow(kvFbmXY(u, v, 1, 64, 2, s + 8), 6) * 0.4;
    return { h: clamp01(0.7 - dent + brushed * 0.03 - scratch * 0.1), id: fold, face: 1, tone: clamp01(brushed * 0.35 + fold * 0.5 + scratch), gap: 0 };
  },
  polished: (u, v, P, s, w) => {
    // brass / bronze / gold / silver / pewter: smooth with fine scratches, tarnish settles in the low spots
    const sa = Math.pow(kvFbmXY(u, v, 1, 90, 2, s), 8), sb = Math.pow(kvFbmXY(v, u, 1, 70, 2, s + 1), 8);
    const lumps = kvFbm(u, v, 4, 3, s + 2) * (P.cast ?? 0.5);
    return { h: clamp01(0.7 + lumps * 0.06 - (sa + sb) * 0.06), id: lumps, face: 1, tone: clamp01(0.5 + (sa + sb) * 0.5 - lumps * 0.3), gap: 0 };
  },
  leather: (u, v, P, s, w) => {
    // pebbled grain, creases, optional stitching along the edges and a spiral grip wrap
    const peb = kvWorley(u, v, P.grain ?? 70, s, 0.9), bump = Math.sqrt(clamp01(1 - peb.f1 * 1.3));
    const crease = 1 - kvFbm(u, v, 4, 5, s + 3, 0.5, true);
    let gap = 0, h = 0.55 + bump * 0.12 - crease * 0.12 * (0.5 + w);
    if (P.wrap) { const turns = P.wrap, band = mod(u + v * turns, 1 / 3) * 3, seamW = smooth(0.0, 0.06, Math.min(band, 1 - band)); h = h * (0.7 + 0.3 * Math.sin(band * Math.PI)) * (0.6 + 0.4 * seamW); gap = 1 - seamW; }
    if (P.stitch) { const e = Math.min(v, 1 - v), dash = mod(u * 60, 1) < 0.55 ? 1 : 0; if (Math.abs(e - 0.06) < 0.008 && dash) { h += 0.08; gap = -1; } }
    return { h: clamp01(h), id: peb.id * 0.3 + crease * 0.3, face: 1, tone: clamp01(bump * 0.4 + (1 - crease) * 0.4 + kvFbm(u, v, 8, 3, s + 5) * 0.2), gap: Math.max(0, gap), paint: gap < 0 ? 0 : undefined };
  },
  ceramic: (u, v, P, s, w) => {
    // glazed pottery / porcelain / terracotta: glaze pools, crackle lines, speckles in the clay
    const pool = kvFbm(u, v, 3, 4, s), C = kvWorley(u, v, P.crackle ? 14 : 1, s + 3, 1);
    const crack = P.crackle ? smooth(0.025, 0, C.f2 - C.f1) * P.crackle : 0;
    const sp = kvWorley(u, v, 90, s + 5, 1), speck = P.speckle ? smooth(0.12, 0.04, sp.f1) * (sp.id > 0.5 ? 1 : 0) * P.speckle : 0;
    const rim = P.rim ? (Math.abs(v - 0.12) < 0.02 || Math.abs(v - 0.88) < 0.02 ? 1 : 0) : 0;
    return { h: clamp01(0.75 + pool * 0.03 - crack * 0.05), id: pool, face: 1, tone: clamp01(pool * 0.6 + 0.2), gap: Math.max(crack, speck), paint: rim ? 0 : undefined };
  },
  wood: (u, v, P, s, w) => {
    // one solid piece (furniture, handles, bowls): long grain, rays, a knot or two; no board gaps
    const warp = kvFbmXY(u, v, 3, 1, 4, s) * 2.5 + kvFbm(u, v, 6, 2, s + 1) * 0.4;
    const rings = Math.pow(0.5 + 0.5 * Math.sin((u * (P.rings ?? 9) + warp) * Math.PI * 2), 2.4);
    const pores = kvFbmXY(u, v, 160, 6, 2, s + 2), rays = Math.pow(kvFbmXY(u, v, 40, 2, 2, s + 3), 5);
    const K = kvWorley(u, v, 3, s + 4, 0.8), knot = (K.id > 0.7 ? 1 : 0) * smooth(0.18, 0.04, K.f1);
    return { h: clamp01(0.7 + (1 - rings) * 0.03 - pores * 0.04 - knot * 0.05), id: rings, face: 1, tone: clamp01(rings * 0.5 + pores * 0.2 + rays * 0.3 - knot * 0.6), gap: 0 };
  },
  velvet: (u, v, P, s, w) => {
    // soft pile: crushed patches catch the light differently; optional tufted buttons
    const crush = kvFbm(u, v, 4, 5, s), pile = kvFbm(u, v, 200, 2, s + 1);
    let h = 0.6 + pile * 0.05, gap = 0;
    if (P.tufted) { const n = P.tufted, fx = mod(u * n + (Math.floor(v * n) % 2) * 0.5, 1) - 0.5, fy = mod(v * n, 1) - 0.5, r = Math.hypot(fx, fy);
      h = 0.35 + smooth(0.06, 0.45, r) * 0.35 + pile * 0.05; if (r < 0.05) { h = 0.3; gap = 1; } }
    return { h: clamp01(h), id: crush, face: 1, tone: clamp01(crush * 0.7 + pile * 0.3), gap, paint: gap ? 0 : undefined };
  },
  wicker: (u, v, P, s, w) => {
    // wide strands woven over-under in two directions, gaps between
    const n = P.strands ?? 10, fx = mod(u * n, 1), fy = mod(v * n, 1), over = ((Math.floor(u * n) + Math.floor(v * n)) & 1);
    const a = Math.sin(fx * Math.PI), b = Math.sin(fy * Math.PI);
    const top = over ? a : b, under = over ? b : a;
    const strand = Math.max(top, under * 0.75);
    const gap = smooth(0.25, 0.05, Math.max(a, b));
    const fib = kvFbmXY(u, v, over ? 4 : 64, over ? 64 : 4, 2, s);
    return { h: clamp01(strand * 0.7 + fib * 0.05), id: over, face: 1 - gap, tone: clamp01(strand * 0.5 + fib * 0.5), gap };
  },
  metal: (u, v, P, s, w) => {
    const brushed = kvFbm(u * 0.05, v * 4, 128, 2, s), rust = smooth(0.55 - w * 0.3, 0.7 - w * 0.3, kvFbm(u, v, 6, 6, s + 2));
    return { h: clamp01(0.7 + brushed * 0.05 - rust * 0.25 + kvFbm(u, v, 80, 3, s + 4) * rust * 0.2), id: rust, face: 1, tone: brushed, gap: rust };
  },
};

// ---------------------------------------------------------------------------
// PRESETS - ready-made recipes for a whole village. Devs can copy and tweak them.
// ---------------------------------------------------------------------------
export const KV_MATERIAL_PRESETS: Record<string, KvMaterialRecipe> = {
  // streets
  cobble_street:   { type: 'cobble', palette: ['#3d3934', '#58534b', '#77705f', '#8f8676'], mortarColor: '#4a4033', params: { cells: 7 }, grime: 0.55, wear: 0.4, roughness: 0.72 },
  asphalt_street:  { type: 'asphalt', palette: ['#232325', '#38383b', '#4c4b4c'], grime: 0.3, wear: 0.4, roughness: 0.92 },
  sidewalk:        { type: 'tiles', palette: ['#8d8a83', '#a7a39a'], mortarColor: '#5f5b54', params: { rows: 3, cols: 3 }, grime: 0.5, wear: 0.3 },
  dirt_road:       { type: 'dirt', palette: ['#5a4632', '#7a6146', '#9a805e'], grime: 0.2 },
  // houses
  red_brick:       { type: 'bricks', palette: ['#6e2f22', '#8f4630', '#a85a3c'], mortarColor: '#b9ae9c', grime: 0.4, wear: 0.3 },
  old_brick:       { type: 'bricks', palette: ['#5a3328', '#7d4a37', '#97644a'], mortarColor: '#8e8676', grime: 0.7, wear: 0.7, moss: 0.25 },
  plaster_wall:    { type: 'plaster', palette: ['#c9bea8', '#ddd3bf', '#ece5d6'], mortarColor: '#9c8b76', grime: 0.45, wear: 0.35 },
  timber_wall:     { type: 'planks', palette: ['#4a3522', '#6b4d31', '#86633f'], params: { rows: 10, length: 1 }, grime: 0.35, wear: 0.4 },
  roof_clay:       { type: 'roof_tiles', palette: ['#7a2e1c', '#a1452a', '#bc5a36'], mortarColor: '#2a1a12', grime: 0.5, moss: 0.2 },
  roof_slate:      { type: 'slate', palette: ['#2c3036', '#3d434a', '#535a62'], mortarColor: '#16181b', grime: 0.3, wear: 0.3 },
  // castles
  castle_stone:    { type: 'blocks', palette: ['#5e5a52', '#7b766b', '#968f82'], mortarColor: '#3e3a34', grime: 0.7, wear: 0.65, moss: 0.35 },
  castle_floor:    { type: 'blocks', palette: ['#555049', '#6c665c', '#857e71'], mortarColor: '#35312c', params: { rows: 4, cols: 4, offset: 0.5 }, grime: 0.6, wear: 0.5 },
  // rooms
  wood_floor:      { type: 'planks', palette: ['#5a3a20', '#7a5230', '#94683f'], params: { rows: 6, length: 1 }, grime: 0.2, wear: 0.2, roughness: 0.55 },
  dark_wood_floor: { type: 'planks', palette: ['#2e1d12', '#47301d', '#5e4128'], params: { rows: 6, length: 1 }, grime: 0.15, wear: 0.25, roughness: 0.45 },
  tile_floor:      { type: 'tiles', palette: ['#b9b1a1', '#cfc8b8'], mortarColor: '#6e675c', params: { rows: 6, cols: 6 }, grime: 0.35, roughness: 0.35 },
  marble_floor:    { type: 'marble', palette: ['#d9d6cf', '#eeebe4', '#8c8a86'], params: { tiles: 2 }, roughness: 0.18 },
  // nature
  rock_cliff:      { type: 'rock', palette: ['#4c4842', '#6e675d', '#8f877a'], grime: 0.4, moss: 0.2 },
  granite:         { type: 'rock', palette: ['#5a5654', '#7a7471', '#a29b95'], params: { strata: 2 }, grime: 0.2 },
  grass_field:     { type: 'grass', palette: ['#2f4a1c', '#4b6b28', '#6f8f38'], mortarColor: '#5a4632', params: { bare: 0.35 } },
  forest_floor:    { type: 'dirt', palette: ['#3a2c1e', '#54402a', '#6e5638'], moss: 0.4, grime: 0.3 },
  sand_beach:      { type: 'sand', palette: ['#b59a6e', '#cdb388', '#e2cfa6'], roughness: 0.95 },
  oak_bark:        { type: 'bark', palette: ['#2e241b', '#4a3b2c', '#655242'], moss: 0.2, grime: 0.3 },
  pine_bark:       { type: 'bark', palette: ['#3a2418', '#5e3a24', '#7d5236'], params: { plates: 5 }, grime: 0.3 },
  pond_water:      { type: 'water', palette: ['#1e3a40', '#2d5560', '#3f6f76'], roughness: 0.08, normalStrength: 0.6 },
  iron:            { type: 'metal', palette: ['#4a4c50', '#6a6d72', '#8a8d92'], wear: 0.5, metalness: 1 },
  // street edges
  curb_stone:      { type: 'curb', palette: ['#55575a', '#7a7c7e', '#a3a3a1'], mortarColor: '#3a3a38', grime: 0.5, wear: 0.3 },
  gutter:          { type: 'gutter', palette: ['#5e5b55', '#76726a'], grime: 0.8, wet: 0.3, puddles: 0.4 },
  drain_cover:     { type: 'drain', palette: ['#2b2c2e', '#3d3e41', '#56575a'], mortarColor: '#050505', wear: 0.4, metalness: 1, roughness: 0.6 },
  door_step:       { type: 'step', palette: ['#6f6a60', '#8d877b', '#aaa396'], wear: 0.6, grime: 0.3 },
  puddled_cobble:  { type: 'cobble', palette: ['#3d3934', '#58534b', '#77705f', '#8f8676'], mortarColor: '#4a4033', params: { cells: 7 }, grime: 0.55, wear: 0.4, roughness: 0.72, wet: 0.8, puddles: 0.55 },
  // windows and doors
  window_glass:    { type: 'glass', palette: ['#4a3826', '#6b5236'], mortarColor: '#16202a', grime: 0.4, params: { cols: 2, rows: 3 } },
  wood_shutters:   { type: 'shutters', palette: ['#2f4a3a', '#3e5e4a', '#56775f'], mortarColor: '#6b5236', wear: 0.4, grime: 0.3 },
  castle_door:     { type: 'studded_door', palette: ['#2e2016', '#463220', '#5c432c'], wear: 0.5, grime: 0.4 },
  // rooms
  plaster_ceiling: { type: 'ceiling', palette: ['#d8d2c4', '#e8e3d8', '#f3efe7'], grime: 0.15, roughness: 0.9 },
  woven_rug:       { type: 'rug', palette: ['#5a1a1a', '#8a2b22', '#c7a46a', '#1f2a44'], grime: 0.1, roughness: 0.98 },
  linen:           { type: 'fabric', palette: ['#b9ac93', '#cfc3aa', '#ddd3bd'], grime: 0.1, roughness: 0.95 },
  wallpaper_damask:{ type: 'wallpaper', palette: ['#3d4a3a', '#56664f'], mortarColor: '#2a2a22', grime: 0.3, wear: 0.3 },
  wallpaper_stripes:{ type: 'wallpaper', palette: ['#6e2a2a', '#d8c9a6'], mortarColor: '#3a2a20', params: { stripes: 1 }, grime: 0.25, wear: 0.25 },
  // weapons
  forged_steel:    { type: 'steel', palette: ['#5d6268', '#8b9198', '#c4c9ce'], metalness: 1, roughness: 0.32, wear: 0.3, grime: 0.1 },
  damascus_steel:  { type: 'steel', palette: ['#3a3e43', '#7c838b', '#c9ced3'], params: { damascus: 2, hammered: 0.3 }, metalness: 1, roughness: 0.28, grime: 0.05 },
  bronze:          { type: 'polished', palette: ['#5a3a1c', '#8c5e2c', '#b98a4a'], metalness: 1, roughness: 0.35, grime: 0.5 },
  gold:            { type: 'polished', palette: ['#b8862a', '#e0b048', '#fbe08a'], metalness: 1, roughness: 0.18, grime: 0.05 },
  silver:          { type: 'polished', palette: ['#7d8187', '#b7bbc0', '#e4e6e9'], metalness: 1, roughness: 0.2, grime: 0.35 },
  pewter:          { type: 'polished', palette: ['#5d6064', '#83878c', '#a2a6aa'], params: { cast: 1 }, metalness: 1, roughness: 0.45, grime: 0.3 },
  leather_grip:    { type: 'leather', palette: ['#2a1a10', '#4a2e1a', '#6b4528'], params: { wrap: 6, grain: 90 }, wear: 0.5, roughness: 0.6 },
  // plates and utensils
  glazed_ceramic:  { type: 'ceramic', palette: ['#2f5a73', '#3f7290', '#5a8eaa'], params: { crackle: 0.6 }, mortarColor: '#e6dcc4', roughness: 0.12, grime: 0.05 },
  porcelain:       { type: 'ceramic', palette: ['#e8e6e0', '#f3f1ec', '#fbfaf7'], params: {}, mortarColor: '#2a4d8a', roughness: 0.08, grime: 0.02 },
  terracotta:      { type: 'ceramic', palette: ['#8a3e22', '#a8522e', '#c0683e'], params: { speckle: 0.8 }, mortarColor: '#3a1a10', roughness: 0.85, grime: 0.2 },
  wooden_bowl:     { type: 'wood', palette: ['#5a3a1e', '#7a522c', '#9a6c3c'], params: { rings: 12 }, roughness: 0.45, grime: 0.1 },
  // furniture
  oak_furniture:   { type: 'wood', palette: ['#6a4a2a', '#8a6438', '#a88050'], params: { rings: 8 }, roughness: 0.4, grime: 0.1 },
  walnut_furniture:{ type: 'wood', palette: ['#2e1c10', '#4a2e1a', '#6a4428'], params: { rings: 10 }, roughness: 0.3, grime: 0.08 },
  painted_wood:    { type: 'shutters', palette: ['#6e2a2a', '#8a3a34', '#a24c42'], mortarColor: '#6b5236', params: { slats: 1 }, wear: 0.5, grime: 0.25 },
  velvet:          { type: 'velvet', palette: ['#3a0e1a', '#5a1a2a', '#7a2a3a'], roughness: 0.95, grime: 0.05 },
  tufted_velvet:   { type: 'velvet', palette: ['#14243a', '#22385a', '#34507a'], mortarColor: '#0a0f18', params: { tufted: 6 }, roughness: 0.95, grime: 0.05 },
  leather_chair:   { type: 'leather', palette: ['#3a1c10', '#5a2e1a', '#7a4428'], params: { stitch: 1, grain: 60 }, mortarColor: '#d8c8a0', wear: 0.4, roughness: 0.5 },
  wicker:          { type: 'wicker', palette: ['#7a5a32', '#a07a46', '#c49c62'], mortarColor: '#2a1e12', grime: 0.2 },
  // castle extras
  castle_wall_aged:{ type: 'blocks', palette: ['#5e5a52', '#7b766b', '#968f82'], mortarColor: '#3e3a34', age: 0.9, stains: 0.9, soot: 0.6 },
};

// ---------------------------------------------------------------------------
// BUILD
// ---------------------------------------------------------------------------
const CACHE: Record<string, KvMaterialMaps> = {};

/** Make a material from a preset name or a recipe. Cached - same recipe, same object. */
export function kvMaterial(recipeOrPreset: KvMaterialRecipe | string, overrides: Partial<KvMaterialRecipe> = {}): KvMaterialMaps {
  if (typeof recipeOrPreset === 'string' && KV_MIX_PRESETS[recipeOrPreset]) return kvMix(recipeOrPreset, overrides);
  const base = typeof recipeOrPreset === 'string' ? KV_MATERIAL_PRESETS[recipeOrPreset] : recipeOrPreset;
  if (!base) throw new Error('Unknown material preset: ' + String(recipeOrPreset));
  const R: KvMaterialRecipe = { ...base, ...overrides, params: { ...(base.params || {}), ...(overrides.params || {}) } };
  const key = JSON.stringify(R);
  if (CACHE[key]) return CACHE[key];
  const pat = PATTERNS[R.type];
  if (!pat) throw new Error('Unknown material type: ' + R.type);
  // AGE: one knob for new -> ancient (fills in wear/grime/moss/weeds unless given separately in overrides)
  if (R.age != null) {
    const a = clamp01(R.age), o: any = overrides;
    if (o.wear == null) R.wear = a * 0.9;
    if (o.grime == null) R.grime = 0.08 + a * 0.8;
    if (o.moss == null) R.moss = Math.max(0, a - 0.45) * 1.3;
    if (o.weeds == null) R.weeds = Math.max(0, a - 0.6) * 2;
  }
  const N = R.size || 512, seed = (R.seed ?? 1) | 0, wear = R.wear ?? 0.3, grime = R.grime ?? 0.3, moss = R.moss ?? 0, wet = R.wet ?? 0;
  const puddles = R.puddles ?? 0, weeds = R.weeds ?? 0, stains = R.stains ?? 0, soot = R.soot ?? 0;
  const pal = (R.palette && R.palette.length >= 2 ? R.palette : ['#555555', '#888888', '#aaaaaa']).map(kvHex);
  const gapCol = kvHex(R.mortarColor || '#3a3631');
  const mossCol: RGB[] = [kvHex('#2e3d17'), kvHex('#4d5f25'), kvHex('#6b7a35')];
  const P = R.params || {};

  // pass 1: pattern -> height + colour inputs
  const H = new Float32Array(N * N), ID = new Float32Array(N * N), FACE = new Float32Array(N * N), TONE = new Float32Array(N * N), GAP = new Float32Array(N * N);
  const MET = new Float32Array(N * N), GLS = new Float32Array(N * N), PNT = new Float32Array(N * N).fill(-1);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const u = (x + 0.5) / N, v = (y + 0.5) / N, p = pat(u, v, P, seed, wear), i = y * N + x;
    H[i] = p.h; ID[i] = p.id; FACE[i] = p.face; TONE[i] = p.tone; GAP[i] = p.gap; MET[i] = p.metal || 0; GLS[i] = p.glass || 0; if (p.paint != null) PNT[i] = p.paint;
  }

  // cavity = how much lower a pixel is than its surroundings (wrap-around box blur)
  const blur = boxBlur(H, N, Math.max(2, N >> 6));
  // PUDDLES: water settles where the ground is low at a large scale; it fills to a flat level
  const PUD = new Float32Array(N * N);
  if (puddles > 0 && wet > 0) {
    const wide = boxBlur(H, N, Math.max(4, N >> 4)), LOW = new Float32Array(N * N);
    let lo = 9, hi = -9;
    for (let i = 0; i < N * N; i++) {
      const u = ((i % N) + 0.5) / N, v = (Math.floor(i / N) + 0.5) / N;
      LOW[i] = (1 - wide[i]) * 0.55 + (1 - kvFbm(u, v, 3, 4, seed + 55)) * 0.75;
      if (LOW[i] < lo) lo = LOW[i]; if (LOW[i] > hi) hi = LOW[i];
    }
    const t = 1 - puddles * 0.4;                                              // puddles .5 -> lowest ~20% of the ground
    for (let i = 0; i < N * N; i++) {
      const low = (LOW[i] - lo) / Math.max(1e-6, hi - lo);
      const m = smooth(t, t + 0.04, low) * clamp01(wet * 1.5);
      PUD[i] = m;
      if (m > 0) H[i] = lerp(H[i], Math.max(H[i], wide[i] * 0.98), m);
    }
  }
  const albedo = new Uint8ClampedArray(N * N * 4), orm = new Uint8ClampedArray(N * N * 4);
  const baseRough = R.roughness ?? 0.85, metal = R.metalness ?? 0;
  for (let i = 0; i < N * N; i++) {
    const u = ((i % N) + 0.5) / N, v = (Math.floor(i / N) + 0.5) / N;
    const cav = clamp01((blur[i] - H[i]) * 6);                         // 0 flat/high .. 1 deep crevice
    // base colour: per-stone tint + surface tone, gaps get mortar colour
    let c = ramp(pal, clamp01(ID[i] * 0.55 + TONE[i] * 0.45));
    if (R.type === 'marble') c = mixc(ramp(pal.slice(0, 2), ID[i] * 0.3 + 0.5), pal[pal.length - 1], TONE[i] * 0.85);
    if (R.type === 'grass') c = mixc(ramp(pal, TONE[i] * 0.8 + ID[i] * 0.2), gapCol, GAP[i]);
    else if (GAP[i] > 0 && R.type !== 'water' && R.type !== 'sand') c = mixc(c, gapCol, clamp01(GAP[i]));
    // large-scale colour variation so tiles never look stamped
    const big = kvFbm(u, v, 3, 3, seed + 77);
    c = mixc(c, [c[0] * 0.82, c[1] * 0.82, c[2] * 0.82], big * 0.6);
    // grime collects in low spots; moss grows where it is low AND damp
    const dirtNoise = kvFbm(u, v, 8, 4, seed + 88);
    const g = clamp01(grime * (cav * 0.9 + dirtNoise * 0.35));
    c = mixc(c, [0.12, 0.1, 0.08], g * 0.7);
    if (moss > 0) {
      const m = clamp01((cav * 0.8 + kvFbm(u, v, 10, 4, seed + 99) - 1.05 + moss) * 2.2) * clamp01(moss * 2);
      c = mixc(c, ramp(mossCol, kvFbm(u, v, 40, 3, seed + 101)), m);
    }
    if (R.type === 'metal') c = mixc(c, [0.38, 0.17, 0.08], clamp01(GAP[i] * 1.2));
    // painted parts (shutters, wallpaper print): paint colour = last palette stop / first stop, bare = gap colour
    if (PNT[i] >= 0) c = R.type === 'wallpaper' ? mixc(mixc(pal[pal.length - 1], pal[0], PNT[i]), [0.62, 0.55, 0.38], clamp01(wear * 0.4 + cav)) : mixc(gapCol, c, PNT[i]);
    if (MET[i] > 0) c = mixc(c, mixc([0.16, 0.16, 0.17], [0.36, 0.18, 0.09], clamp01(wear * kvFbm(u, v, 12, 4, seed + 61) * 1.6)), MET[i]);
    if (GLS[i] > 0) c = mixc(c, mixc(gapCol, [0.55, 0.62, 0.66], TONE[i] * 0.15), GLS[i]);
    // CASTLE EXTRAS: drip stains, soot, weeds in the gaps
    if (stains > 0) { const st = kvFbmXY(u, v, 24, 2, 3, seed + 71); c = mixc(c, [0.08, 0.07, 0.06], clamp01((st - 0.5) * 3.5) * stains * 0.8); }
    if (soot > 0) { const sm = kvFbmXY(u, v, 3, 1, 4, seed + 73); c = mixc(c, [0.04, 0.035, 0.03], clamp01((sm - 0.4) * 2.8) * soot); }
    if (weeds > 0 && GAP[i] > 0.4) { const wd = kvFbm(u, v, 30, 3, seed + 79); if (wd > 0.62 - weeds * 0.15) { c = ramp([kvHex('#2c4a18'), kvHex('#4f7a26'), kvHex('#7a9a3a')], kvFbm(u, v, 90, 2, seed + 83)); H[i] = clamp01(H[i] + 0.15 * weeds); } }
    if (wet > 0) c = [c[0] * (1 - wet * 0.35), c[1] * (1 - wet * 0.35), c[2] * (1 - wet * 0.35)];
    if (PUD[i] > 0) c = mixc(c, [c[0] * 0.45 + 0.03, c[1] * 0.45 + 0.04, c[2] * 0.45 + 0.05], PUD[i]);
    // ambient occlusion and roughness
    const ao = clamp01(1 - cav * 0.75 - GAP[i] * 0.25);
    let rough = clamp01(baseRough + (1 - FACE[i]) * 0.08 + g * 0.1 - (TONE[i] - 0.5) * 0.08 - (R.type === 'cobble' ? H[i] * 0.25 : 0));
    if (wet > 0) rough = clamp01(rough * (1 - wet * 0.7 * (1 - cav * 0.3)));
    if (R.type === 'metal') rough = clamp01(0.35 + GAP[i] * 0.55);
    if (MET[i] > 0) rough = lerp(rough, 0.5, MET[i]);
    if (GLS[i] > 0) rough = lerp(rough, 0.04 + g * 0.3, GLS[i]);
    if (PUD[i] > 0) rough = lerp(rough, 0.02, PUD[i]);
    const j = i * 4;
    albedo[j] = c[0] * 255; albedo[j + 1] = c[1] * 255; albedo[j + 2] = c[2] * 255; albedo[j + 3] = 255;
    orm[j] = ao * 255; orm[j + 1] = rough * 255; orm[j + 2] = Math.max(R.type === 'metal' ? metal * (1 - GAP[i]) : metal * (R.type === 'drain' ? 0 : 1), MET[i]) * 255; orm[j + 3] = 255;
  }

  const normal = kvHeightToNormal(H, N, (R.normalStrength ?? 1) * (R.type === 'water' ? 2 : R.type === 'glass' ? 1.5 : 4));
  if (puddles > 0) for (let i = 0; i < N * N; i++) if (PUD[i] > 0) { const j = i * 4; normal[j] = lerp(normal[j], 128, PUD[i]); normal[j + 1] = lerp(normal[j + 1], 128, PUD[i]); normal[j + 2] = lerp(normal[j + 2], 255, PUD[i]); }
  const out: KvMaterialMaps = { size: N, albedo, normal, orm, height: H, recipe: R };
  CACHE[key] = out;
  return out;
}

function boxBlur(src: Float32Array, N: number, r: number): Float32Array {
  const tmp = new Float32Array(N * N), out = new Float32Array(N * N), w = 2 * r + 1;
  for (let y = 0; y < N; y++) { let s = 0; for (let k = -r; k <= r; k++) s += src[y * N + mod(k, N)];
    for (let x = 0; x < N; x++) { tmp[y * N + x] = s / w; s += src[y * N + mod(x + r + 1, N)] - src[y * N + mod(x - r, N)]; } }
  for (let x = 0; x < N; x++) { let s = 0; for (let k = -r; k <= r; k++) s += tmp[mod(k, N) * N + x];
    for (let y = 0; y < N; y++) { out[y * N + x] = s / w; s += tmp[mod(y + r + 1, N) * N + x] - tmp[mod(y - r, N) * N + x]; } }
  return out;
}

/** Height map -> tangent-space normal map (Sobel, wraps at the edges so it tiles). */
export function kvHeightToNormal(H: Float32Array, N: number, strength = 4): Uint8ClampedArray {
  const out = new Uint8ClampedArray(N * N * 4), at = (x: number, y: number) => H[mod(y, N) * N + mod(x, N)];
  const k = strength * (N / 256);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const dx = (at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1)) - (at(x - 1, y - 1) + 2 * at(x - 1, y) + at(x - 1, y + 1));
    const dy = (at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1)) - (at(x - 1, y - 1) + 2 * at(x, y - 1) + at(x + 1, y - 1));
    let nx = -dx * k / 8, ny = dy * k / 8, nz = 1;
    const l = Math.hypot(nx, ny, nz); nx /= l; ny /= l; nz /= l;
    const j = (y * N + x) * 4;
    out[j] = (nx * 0.5 + 0.5) * 255; out[j + 1] = (ny * 0.5 + 0.5) * 255; out[j + 2] = (nz * 0.5 + 0.5) * 255; out[j + 3] = 255;
  }
  return out;
}

// ---------------------------------------------------------------------------
// THREE.JS - turn the maps into a ready material (works with three r128+)
// ---------------------------------------------------------------------------
export function kvMaterialToThree(THREE: any, m: KvMaterialMaps, opts: { repeat?: number | [number, number]; parallax?: boolean } = {}): any {
  const rep = Array.isArray(opts.repeat) ? opts.repeat : [opts.repeat || 1, opts.repeat || 1];
  const tex = (data: Uint8ClampedArray, srgb: boolean) => {
    const t = new THREE.DataTexture(new Uint8Array(data.buffer.slice(0)), m.size, m.size, THREE.RGBAFormat);
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rep[0], rep[1]);
    t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true;
    t.anisotropy = 4; if (srgb && THREE.sRGBEncoding) t.encoding = THREE.sRGBEncoding;
    t.needsUpdate = true; return t;
  };
  const orm = tex(m.orm, false);
  const mat = new THREE.MeshStandardMaterial({
    map: tex(m.albedo, true), normalMap: tex(m.normal, false), roughnessMap: orm, aoMap: orm, metalnessMap: orm,
    roughness: 1, metalness: 1, aoMapIntensity: 1,
  });
  if (m.recipe.type === 'water') { mat.transparent = true; mat.opacity = 0.9; }
  return mat; // note: aoMap needs a second UV set on older three: geometry.setAttribute('uv2', geometry.attributes.uv)
}

/** All preset names, grouped, for menus. */
export const KV_MATERIAL_GROUPS: Record<string, string[]> = {
  Streets: ['cobble_street', 'puddled_cobble', 'asphalt_street', 'sidewalk', 'curb_stone', 'gutter', 'drain_cover', 'dirt_road'],
  Houses: ['red_brick', 'old_brick', 'plaster_wall', 'timber_wall', 'roof_clay', 'roof_slate', 'window_glass', 'wood_shutters', 'door_step'],
  Castles: ['castle_stone', 'castle_wall_aged', 'castle_floor', 'castle_door', 'iron'],
  Rooms: ['wood_floor', 'dark_wood_floor', 'tile_floor', 'marble_floor', 'plaster_ceiling', 'woven_rug', 'linen', 'wallpaper_damask', 'wallpaper_stripes'],
  Nature: ['rock_cliff', 'granite', 'grass_field', 'forest_floor', 'sand_beach', 'oak_bark', 'pine_bark', 'pond_water'],
  Weapons: ['forged_steel', 'damascus_steel', 'bronze', 'gold', 'silver', 'leather_grip', 'iron'],
  Tableware: ['glazed_ceramic', 'porcelain', 'terracotta', 'pewter', 'wooden_bowl', 'silver'],
  Furniture: ['oak_furniture', 'walnut_furniture', 'painted_wood', 'velvet', 'tufted_velvet', 'leather_chair', 'wicker', 'linen'],
};

// ---------------------------------------------------------------------------
// COMPATIBILITY with the first version of this module (same names still work)
// ---------------------------------------------------------------------------
const OLD_NAMES: Record<string, string> = {
  sidewalk: 'sidewalk', asphalt: 'asphalt_street', cobblestone: 'cobble_street', brick: 'red_brick',
  castle_stone: 'castle_stone', plaster: 'plaster_wall', wood_planks: 'wood_floor', roof_tiles: 'roof_clay',
  floor_tiles: 'tile_floor', rock: 'rock_cliff', dirt: 'dirt_road', grass_ground: 'grass_field',
};
for (const [o, n] of Object.entries(OLD_NAMES)) if (!KV_MATERIAL_PRESETS[o]) KV_MATERIAL_PRESETS[o] = KV_MATERIAL_PRESETS[n];

/** Every preset with a readable label - for menus and docs. */
export const KV_MATERIALS: Array<{ name: string; group: string }> =
  Object.entries(KV_MATERIAL_GROUPS).flatMap(([group, names]) => names.map((name) => ({ name, group })));

/** First-version helper: returns MeshStandardMaterial PARAMETERS (pass to new THREE.MeshStandardMaterial(...)). */
export function kvToThree(THREE: any, m: KvMaterialMaps, o: { repeat?: number } = {}): any {
  const mat = kvMaterialToThree(THREE, m, { repeat: o.repeat });
  return { map: mat.map, normalMap: mat.normalMap, roughnessMap: mat.roughnessMap, aoMap: mat.aoMap, metalnessMap: mat.metalnessMap, roughness: 1, metalness: 1 };
}


// ---------------------------------------------------------------------------
// GROUND MIXING - blend two materials with a natural, height-aware edge:
// grass gives way to dirt, dirt to cobbles; the higher surface wins near the line,
// so cobbles poke up through dirt instead of fading like a cross-dissolve.
// ---------------------------------------------------------------------------
export function kvMaterialMix(a: KvMaterialMaps, b: KvMaterialMaps, opts: { amount?: number; scale?: number; sharp?: number; seed?: number; along?: boolean } = {}): KvMaterialMaps {
  if (a.size !== b.size) throw new Error('kvMaterialMix: both materials must be the same size');
  const N = a.size, amt = opts.amount ?? 0.5, sc = opts.scale ?? 3, sh = opts.sharp ?? 0.06, seed = opts.seed ?? 5;
  const albedo = new Uint8ClampedArray(N * N * 4), normal = new Uint8ClampedArray(N * N * 4), orm = new Uint8ClampedArray(N * N * 4), height = new Float32Array(N * N);
  for (let i = 0; i < N * N; i++) {
    const u = ((i % N) + 0.5) / N, v = (Math.floor(i / N) + 0.5) / N;
    // the boundary: big wandering noise (or a band across the tile when along=true, for path edges)
    const field = opts.along ? 0.5 + 0.5 * Math.cos(v * Math.PI * 2) * 0.8 + (kvFbm(u, v, sc, 4, seed) - 0.5) * 0.5 : kvFbm(u, v, sc, 5, seed);
    const m = smooth(amt - sh, amt + sh, field + (b.height[i] - a.height[i]) * 0.35);   // 0 = a, 1 = b
    height[i] = lerp(a.height[i], b.height[i], m);
    const j = i * 4;
    for (let k = 0; k < 3; k++) { albedo[j + k] = lerp(a.albedo[j + k], b.albedo[j + k], m); orm[j + k] = lerp(a.orm[j + k], b.orm[j + k], m); }
    let nx = lerp(a.normal[j], b.normal[j], m) / 127.5 - 1, ny = lerp(a.normal[j + 1], b.normal[j + 1], m) / 127.5 - 1, nz = lerp(a.normal[j + 2], b.normal[j + 2], m) / 127.5 - 1;
    const l = Math.hypot(nx, ny, nz) || 1; normal[j] = (nx / l * 0.5 + 0.5) * 255; normal[j + 1] = (ny / l * 0.5 + 0.5) * 255; normal[j + 2] = (nz / l * 0.5 + 0.5) * 255;
    albedo[j + 3] = normal[j + 3] = orm[j + 3] = 255;
  }
  return { size: N, albedo, normal, orm, height, recipe: { ...a.recipe, type: a.recipe.type } };
}

/** Ready-made ground blends. */
export const KV_MIX_PRESETS: Record<string, { a: string; b: string; amount?: number; scale?: number; sharp?: number; along?: boolean }> = {
  grass_to_dirt:   { a: 'grass_field', b: 'dirt_road', amount: 0.55, scale: 2, sharp: 0.09 },
  dirt_to_cobble:  { a: 'dirt_road', b: 'cobble_street', amount: 0.48, scale: 3, sharp: 0.05 },
  grass_to_cobble: { a: 'grass_field', b: 'cobble_street', amount: 0.55, scale: 4, sharp: 0.04 },
  forest_path:     { a: 'forest_floor', b: 'dirt_road', amount: 0.55, along: true, sharp: 0.08 },
  mossy_rock:      { a: 'rock_cliff', b: 'forest_floor', amount: 0.62, scale: 3, sharp: 0.05 },
};
const MIX_CACHE: Record<string, KvMaterialMaps> = {};
export function kvMix(name: string, overrides: Partial<KvMaterialRecipe> = {}): KvMaterialMaps {
  const M = KV_MIX_PRESETS[name]; if (!M) throw new Error('Unknown mix: ' + name);
  const key = name + JSON.stringify(overrides);
  if (MIX_CACHE[key]) return MIX_CACHE[key];
  return (MIX_CACHE[key] = kvMaterialMix(kvMaterial(M.a, overrides), kvMaterial(M.b, overrides), { amount: M.amount, scale: M.scale, sharp: M.sharp, along: M.along, seed: (overrides.seed ?? 1) + 5 }));
}
KV_MATERIAL_GROUPS.Ground = Object.keys(KV_MIX_PRESETS);

// ---------------------------------------------------------------------------
// REFLECTIONS - wet stone, puddles, glass and metal need something to reflect.
// One call makes a soft sky environment from code (no HDRI photo) for the whole scene.
// ---------------------------------------------------------------------------
export function kvSkyEnvironment(THREE: any, _renderer?: any, colors: { top?: string; horizon?: string; ground?: string } = {}): any {
  // six small gradient faces drawn in code -> a cube map the whole scene reflects (set scene.environment = it)
  const doc: any = (globalThis as any).document; if (!doc) return null;
  const top = colors.top || '#8fb2d4', hor = colors.horizon || '#d9dfe2', gnd = colors.ground || '#6a6258';
  const face = (a: string, b: string) => { const c = doc.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d'); const gr = g.createLinearGradient(0, 0, 0, 64); gr.addColorStop(0, a); gr.addColorStop(1, b); g.fillStyle = gr; g.fillRect(0, 0, 64, 64); return c; };
  const side = face(top, hor), low = face(hor, gnd);
  const cube = new THREE.CubeTexture([side, side, face(top, top), face(gnd, gnd), side, side].map((c, i) => (i === 3 ? c : i === 2 ? c : side)));
  if (THREE.sRGBEncoding) cube.encoding = THREE.sRGBEncoding;
  cube.needsUpdate = true;
  return cube;
}

// ---------------------------------------------------------------------------
// LOADING SCREENS - make a set of materials without freezing the game.
// Yields to the screen between materials and reports progress (for a loading bar).
//   const mats = await kvMaterialsAsync(['cobble_street', 'red_brick', 'roof_clay'], { size: 256, onProgress: (done, total, name) => bar(done / total) });
// ---------------------------------------------------------------------------
export async function kvMaterialsAsync(names: Array<string | KvMaterialRecipe>, opts: { size?: 128 | 256 | 512 | 1024; seed?: number; onProgress?: (done: number, total: number, name: string) => void } = {}): Promise<Record<string, KvMaterialMaps>> {
  const out: Record<string, KvMaterialMaps> = {};
  for (let i = 0; i < names.length; i++) {
    const n = names[i], label = typeof n === 'string' ? n : n.type + '_' + i;
    opts.onProgress && opts.onProgress(i, names.length, label);
    await new Promise((r) => setTimeout(r, 0));
    const over: Partial<KvMaterialRecipe> = {}; if (opts.size) over.size = opts.size; if (opts.seed != null) over.seed = opts.seed;
    out[label] = kvMaterial(n as any, over);
  }
  opts.onProgress && opts.onProgress(names.length, names.length, '');
  return out;
}

/** Pick a texture size that suits the device: small phones 256, others 512. */
export function kvMaterialSizeFor(screenWidthPx: number, devicePixelRatio = 1): 256 | 512 {
  return screenWidthPx * devicePixelRatio >= 1600 ? 512 : 256;
}

// ---------------------------------------------------------------------------
// OBJECTS WITHOUT GOOD UVs (procedural rocks, sculpted shapes, merged meshes)
// Box projection: every triangle takes its texture from the side it faces most
// (top, front or side), so stone wraps a lumpy rock without stretching.
//   kvBoxProjectUV(THREE, rockGeometry, 0.5)   // 0.5 = one texture repeat per 2 world units
// ---------------------------------------------------------------------------
export function kvBoxProjectUV(THREE: any, geometry: any, scale = 1): any {
  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  g.computeVertexNormals();
  const pos = g.attributes.position, n = pos.count, uv = new Float32Array(n * 2);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), e1 = new THREE.Vector3(), e2 = new THREE.Vector3();
  for (let i = 0; i < n; i += 3) {
    a.fromBufferAttribute(pos, i); b.fromBufferAttribute(pos, i + 1); c.fromBufferAttribute(pos, i + 2);
    const fn = e1.subVectors(b, a).cross(e2.subVectors(c, a));             // face normal
    const ax = Math.abs(fn.x), ay = Math.abs(fn.y), az = Math.abs(fn.z);
    for (let k = 0; k < 3; k++) {
      const p = k === 0 ? a : k === 1 ? b : c;
      let s: number, t: number;
      if (ay >= ax && ay >= az) { s = p.x; t = p.z; } else if (ax >= az) { s = p.z; t = p.y; } else { s = p.x; t = p.y; }
      uv[(i + k) * 2] = s * scale; uv[(i + k) * 2 + 1] = t * scale;
    }
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setAttribute('uv2', new THREE.BufferAttribute(uv, 2));               // shadowing map uses the same layout
  return g;
}

// ---------------------------------------------------------------------------
// THINGS THAT MOVE
// Flowing water / lava / drifting fog: slide the texture every frame.
//   const flow = kvFlow(waterMaterial, { speed: [0.02, 0.05] });   ...   flow(dt) in your render loop
// Torch, candle, fireplace glow: a living flicker, never a regular pulse.
//   const flicker = kvFlicker(torchLight, { base: 1.6, amount: 0.35 });   ...   flicker(dt)
// ---------------------------------------------------------------------------
export function kvFlow(material: any, opts: { speed?: [number, number]; detail?: boolean } = {}): (dt: number) => void {
  const sp = opts.speed || [0, 0.04];
  const maps = ['map', 'normalMap', 'roughnessMap', 'aoMap', 'metalnessMap'].map((k) => material[k]).filter(Boolean);
  const uniq = Array.from(new Set(maps));
  let t = 0;
  return (dt: number) => {
    t += dt;
    for (const m of uniq) { m.offset.x = (sp[0] * t) % 1; m.offset.y = (sp[1] * t) % 1; }
    // second, slower ripple on the normal map so water never looks like a sliding picture
    if (opts.detail !== false && material.normalMap) material.normalScale && material.normalScale.set(1 + Math.sin(t * 0.7) * 0.15, 1 + Math.cos(t * 0.9) * 0.15);
  };
}

export function kvFlicker(light: any, opts: { base?: number; amount?: number; speed?: number; seed?: number; material?: any; color?: [number, number] } = {}): (dt: number) => void {
  const base = opts.base ?? (light ? light.intensity : 1), amt = opts.amount ?? 0.3, spd = opts.speed ?? 1, seed = opts.seed ?? 3;
  let t = Math.random() * 100;
  const n1 = (x: number) => kvPerlin(x, 0.5, 4096, seed) * 0.5 + 0.5;
  return (dt: number) => {
    t += dt * spd;
    const f = n1(t * 4) * 0.6 + n1(t * 11) * 0.3 + n1(t * 23) * 0.1;           // slow sway + quick licks + tiny crackle
    const k = 1 - amt + f * amt * 2;
    if (light) { light.intensity = base * k; if (light.color && opts.color) light.color.setHSL(opts.color[0] + (f - 0.5) * 0.02, opts.color[1], 0.5); }
    if (opts.material && opts.material.emissiveIntensity != null) opts.material.emissiveIntensity = k;
  };
}

// ---------------------------------------------------------------------------
// SAVE AS AN IMAGE FILE - for other engines (Unity, Godot, Blender) or to look at.
// Pure code PNG writer: works in the browser, in React Native and in Node.
//   const png = kvMaterialPNG(kvMaterial('red_brick'), 'albedo');   // Uint8Array of a .png file
//   const url = kvMaterialPNGDataURL(kvMaterial('red_brick'), 'normal');
// ---------------------------------------------------------------------------
const CRC_T = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(b: Uint8Array, s = 0, e = b.length): number { let c = 0xffffffff; for (let i = s; i < e; i++) c = CRC_T[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
export function kvPNG(rgba: Uint8ClampedArray | Uint8Array, w: number, h: number): Uint8Array {
  // raw scanlines (filter byte 0) wrapped in zlib "stored" blocks - no compression library needed
  const raw = new Uint8Array((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; raw.set(rgba.subarray(y * w * 4, (y + 1) * w * 4) as any, y * (w * 4 + 1) + 1); }
  const blocks = Math.ceil(raw.length / 65535) || 1, z = new Uint8Array(2 + raw.length + blocks * 5 + 4);
  let o = 0; z[o++] = 0x78; z[o++] = 0x01;
  for (let i = 0; i < blocks; i++) {
    const s = i * 65535, len = Math.min(65535, raw.length - s);
    z[o++] = i === blocks - 1 ? 1 : 0; z[o++] = len & 255; z[o++] = len >>> 8; z[o++] = ~len & 255; z[o++] = (~len >>> 8) & 255;
    z.set(raw.subarray(s, s + len), o); o += len;
  }
  let a1 = 1, a2 = 0; for (let i = 0; i < raw.length; i++) { a1 = (a1 + raw[i]) % 65521; a2 = (a2 + a1) % 65521; }
  z[o++] = a2 >>> 8; z[o++] = a2 & 255; z[o++] = a1 >>> 8; z[o++] = a1 & 255;
  const chunk = (type: string, data: Uint8Array) => {
    const c = new Uint8Array(12 + data.length), dv = new DataView(c.buffer);
    dv.setUint32(0, data.length); for (let i = 0; i < 4; i++) c[4 + i] = type.charCodeAt(i);
    c.set(data, 8); dv.setUint32(8 + data.length, crc32(c, 4, 8 + data.length)); return c;
  };
  const ihdr = new Uint8Array(13), dv = new DataView(ihdr.buffer);
  dv.setUint32(0, w); dv.setUint32(4, h); ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', z.subarray(0, o)), chunk('IEND', new Uint8Array(0))];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let q = 0; for (const p of parts) { out.set(p, q); q += p.length; }
  return out;
}
export function kvMaterialPNG(m: KvMaterialMaps, which: 'albedo' | 'normal' | 'orm' | 'height' = 'albedo'): Uint8Array {
  if (which === 'height') { const px = new Uint8ClampedArray(m.size * m.size * 4); for (let i = 0; i < m.height.length; i++) { const v = m.height[i] * 255; px[i * 4] = px[i * 4 + 1] = px[i * 4 + 2] = v; px[i * 4 + 3] = 255; } return kvPNG(px, m.size, m.size); }
  return kvPNG(m[which], m.size, m.size);
}
export function kvMaterialPNGDataURL(m: KvMaterialMaps, which: 'albedo' | 'normal' | 'orm' | 'height' = 'albedo'): string {
  const b = kvMaterialPNG(m, which); let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, Array.from(b.subarray(i, i + 0x8000)) as any);
  const g: any = globalThis as any, b64 = g.btoa ? g.btoa(s) : g.Buffer.from(b).toString('base64');
  return 'data:image/png;' + 'base64,' + b64;
}
