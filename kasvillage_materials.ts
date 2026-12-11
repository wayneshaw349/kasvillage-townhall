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
  | 'sand' | 'bark' | 'water' | 'metal';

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
interface Px { h: number; id: number; face: number; tone: number; gap: number }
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
    const rows = P.rows ?? 6, ry = v * rows, row = Math.floor(ry), fy = ry - row;
    const len = P.length ?? 1.0;                                            // board length in tiles
    const shift = kvHash2(mod(row, rows), 0, s) * len;
    const bx = (u + shift) / (len / Math.max(1, Math.round(1 / len))), bi = Math.floor(bx * 1), fx = bx - bi;
    const id = kvHash2(mod(bi, 64), mod(row, rows), s + 1);
    const gapY = smooth(0, 0.06, Math.min(fy, 1 - fy)), gapX = smooth(0, 0.012, Math.min(fx, 1 - fx));
    const face = Math.min(gapY, gapX);
    // grain: stretched, warped stripes + knots
    const warp = kvFbm(u, v * 4, 6, 3, s + 11 + row) * 3;
    const rings = 0.5 + 0.5 * Math.sin((fy * 7 + warp + id * 9) * Math.PI * 2);
    const fine = kvFbm(u * 0.25, v * 8, 64, 3, s + 17);
    const K = kvWorley(u, v, 7, s + 19, 0.9), knot = smooth(0.18, 0, K.f1) * (K.id > 0.75 ? 1 : 0);
    const tone = clamp01(rings * 0.55 + fine * 0.45 - knot * 0.6);
    const h = face * (0.75 + tone * 0.15 - knot * 0.15) - w * kvFbm(u, v, 16, 3, s + 23) * 0.15 * face;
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
    // deep vertical furrows that split and rejoin, plates between them
    const warp = kvFbm(u * 1, v * 0.3, 4, 4, s + 1);
    const W = kvWorley(mod(u + warp * 0.15, 1), v, P.plates ?? 7, s, 0.9);
    const stretch = kvWorley(mod(u + warp * 0.1, 1), mod(v * 0.33, 1), P.plates ?? 7, s + 5, 0.9);
    const furrow = smooth(0.0, 0.22, Math.min(W.f2 - W.f1, (stretch.f2 - stretch.f1) * 1.4));
    const fibres = kvFbm(u * 0.15, v * 2, 64, 3, s + 7);
    const h = clamp01(furrow * 0.8 + fibres * 0.2 + kvFbm(u, v, 24, 3, s + 9) * 0.1);
    return { h, id: W.id, face: furrow, tone: fibres, gap: 1 - furrow };
  },
  water: (u, v, P, s, w) => {
    const a = kvFbm(u, v, 4, 5, s), b = kvFbm(mod(u + 0.37, 1), v, 9, 4, s + 3);
    return { h: clamp01(a * 0.6 + b * 0.4), id: a, face: 1, tone: b, gap: 0 };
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
  wood_floor:      { type: 'planks', palette: ['#6b4423', '#8a5a30', '#a8743f'], params: { rows: 8, length: 0.5 }, grime: 0.2, wear: 0.2, roughness: 0.55 },
  dark_wood_floor: { type: 'planks', palette: ['#2e1d12', '#47301d', '#5e4128'], params: { rows: 7, length: 0.5 }, grime: 0.15, wear: 0.25, roughness: 0.45 },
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
};

// ---------------------------------------------------------------------------
// BUILD
// ---------------------------------------------------------------------------
const CACHE: Record<string, KvMaterialMaps> = {};

/** Make a material from a preset name or a recipe. Cached - same recipe, same object. */
export function kvMaterial(recipeOrPreset: KvMaterialRecipe | string, overrides: Partial<KvMaterialRecipe> = {}): KvMaterialMaps {
  const base = typeof recipeOrPreset === 'string' ? KV_MATERIAL_PRESETS[recipeOrPreset] : recipeOrPreset;
  if (!base) throw new Error('Unknown material preset: ' + String(recipeOrPreset));
  const R: KvMaterialRecipe = { ...base, ...overrides, params: { ...(base.params || {}), ...(overrides.params || {}) } };
  const key = JSON.stringify(R);
  if (CACHE[key]) return CACHE[key];
  const pat = PATTERNS[R.type];
  if (!pat) throw new Error('Unknown material type: ' + R.type);
  const N = R.size || 512, seed = (R.seed ?? 1) | 0, wear = R.wear ?? 0.3, grime = R.grime ?? 0.3, moss = R.moss ?? 0, wet = R.wet ?? 0;
  const pal = (R.palette && R.palette.length >= 2 ? R.palette : ['#555555', '#888888', '#aaaaaa']).map(kvHex);
  const gapCol = kvHex(R.mortarColor || '#3a3631');
  const mossCol: RGB[] = [kvHex('#2e3d17'), kvHex('#4d5f25'), kvHex('#6b7a35')];
  const P = R.params || {};

  // pass 1: pattern -> height + colour inputs
  const H = new Float32Array(N * N), ID = new Float32Array(N * N), FACE = new Float32Array(N * N), TONE = new Float32Array(N * N), GAP = new Float32Array(N * N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const u = (x + 0.5) / N, v = (y + 0.5) / N, p = pat(u, v, P, seed, wear), i = y * N + x;
    H[i] = p.h; ID[i] = p.id; FACE[i] = p.face; TONE[i] = p.tone; GAP[i] = p.gap;
  }

  // cavity = how much lower a pixel is than its surroundings (wrap-around box blur)
  const blur = boxBlur(H, N, Math.max(2, N >> 6));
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
    if (wet > 0) c = [c[0] * (1 - wet * 0.35), c[1] * (1 - wet * 0.35), c[2] * (1 - wet * 0.35)];
    // ambient occlusion and roughness
    const ao = clamp01(1 - cav * 0.75 - GAP[i] * 0.25);
    let rough = clamp01(baseRough + (1 - FACE[i]) * 0.08 + g * 0.1 - (TONE[i] - 0.5) * 0.08 - (R.type === 'cobble' ? H[i] * 0.25 : 0));
    if (wet > 0) rough = clamp01(rough * (1 - wet * 0.7 * (1 - cav * 0.3)));
    if (R.type === 'metal') rough = clamp01(0.35 + GAP[i] * 0.55);
    const j = i * 4;
    albedo[j] = c[0] * 255; albedo[j + 1] = c[1] * 255; albedo[j + 2] = c[2] * 255; albedo[j + 3] = 255;
    orm[j] = ao * 255; orm[j + 1] = rough * 255; orm[j + 2] = (R.type === 'metal' ? metal * (1 - GAP[i]) : metal) * 255; orm[j + 3] = 255;
  }

  const normal = kvHeightToNormal(H, N, (R.normalStrength ?? 1) * (R.type === 'water' ? 2 : 4));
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
  Streets: ['cobble_street', 'asphalt_street', 'sidewalk', 'dirt_road'],
  Houses: ['red_brick', 'old_brick', 'plaster_wall', 'timber_wall', 'roof_clay', 'roof_slate'],
  Castles: ['castle_stone', 'castle_floor', 'roof_slate', 'iron'],
  Rooms: ['wood_floor', 'dark_wood_floor', 'tile_floor', 'marble_floor'],
  Nature: ['rock_cliff', 'granite', 'grass_field', 'forest_floor', 'sand_beach', 'oak_bark', 'pine_bark', 'pond_water'],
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
