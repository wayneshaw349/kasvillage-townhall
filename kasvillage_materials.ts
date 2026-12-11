// ============================================================================
// kasvillage_materials.ts - KasVillage SDK: procedural materials (no images).
//
// Real-looking surfaces from rule sets, not pictures: every material is a small
// algorithm (tileable noise + a layout rule + wear rules) that outputs a full PBR
// set - color (albedo), bumps (normal), roughness and height - ready for Three.js
// MeshStandardMaterial. Seeded: same seed = same surface; new seed = new street.
//
//   import { kvMaterial, kvToThree, KV_MATERIALS } from './kasvillage_materials';
//   const maps = kvMaterial('sidewalk', { seed: 7, size: 512 });
//   const mat  = new THREE.MeshStandardMaterial(kvToThree(THREE, maps, { repeat: 4 }));
//
// Generate once when the game loads, then reuse - don't call it every frame.
// Everything tiles seamlessly (all noise wraps at the texture edge).
// ============================================================================

export type RGBA = Uint8ClampedArray;
export interface KvMaps { name: string; size: number; albedo: RGBA; normal: RGBA; rough: RGBA; height: Float32Array; normalStrength: number }
export interface KvMatOpts {
  size?: number;          // texture size in pixels (power of two: 256 / 512 / 1024). Default 512
  seed?: number;          // any integer - changes the layout and wear, keeps the style
  tint?: [number, number, number]; // multiply the base color (1,1,1 = unchanged)
  wear?: number;          // 0..1 cracks, stains, chips. Default per material
  wet?: number;           // 0..1 darker and shinier (rain)
  moss?: number;          // 0..1 green growth in gaps (stone / brick / castle)
  [k: string]: any;       // material-specific options (see each material)
}

// ---------------------------------------------------------------------------
// seeded randomness + tileable noise
// ---------------------------------------------------------------------------
function h2(x: number, y: number, s: number): number { // integer hash -> [0,1)
  let h = (x * 374761393 + y * 668265263 + s * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
const mod = (a: number, n: number) => ((a % n) + n) % n;
const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (e0: number, e1: number, x: number) => { const t = clamp01((x - e0) / (e1 - e0)); return t * t * (3 - 2 * t); };

/** Value noise that wraps every `p` units across and `py` units down (seamless tiling). */
export function kvNoise(x: number, y: number, p: number, s: number, py = p): number {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const x0 = mod(xi, p), x1 = mod(xi + 1, p), y0 = mod(yi, py), y1 = mod(yi + 1, py);
  const u = fade(xf), v = fade(yf);
  return lerp(lerp(h2(x0, y0, s), h2(x1, y0, s), u), lerp(h2(x0, y1, s), h2(x1, y1, s), u), v);
}
/** Fractal noise: `oct` layers, each twice as fine. Input u,v in [0,1), base frequency f (integer). */
export function kvFbm(u: number, v: number, f: number, oct: number, s: number, gain = 0.5): number {
  let a = 0.5, sum = 0, norm = 0, fr = f;
  for (let i = 0; i < oct; i++) { sum += a * kvNoise(u * fr, v * fr, fr, s + i * 131); norm += a; a *= gain; fr *= 2; }
  return sum / norm;
}
/** Stretched fractal noise: different (integer) frequencies across and down - grain, streaks. */
export function kvFbmXY(u: number, v: number, fx: number, fy: number, oct: number, s: number): number {
  let a = 0.5, sum = 0, norm = 0, a1 = fx, b1 = fy;
  for (let i = 0; i < oct; i++) { sum += a * kvNoise(u * a1, v * b1, a1, s + i * 131, b1); norm += a; a *= 0.5; a1 *= 2; b1 *= 2; }
  return sum / norm;
}
/** Ridged noise (sharp creases - rock, cracks). */
export function kvRidged(u: number, v: number, f: number, oct: number, s: number): number {
  let a = 0.5, sum = 0, norm = 0, fr = f;
  for (let i = 0; i < oct; i++) { const n = 1 - Math.abs(kvNoise(u * fr, v * fr, fr, s + i * 71) * 2 - 1); sum += a * n * n; norm += a; a *= 0.5; fr *= 2; }
  return sum / norm;
}
/** Cellular (Worley) noise, n cells per side, seamless. f1/f2 = nearest distances, id = nearest cell. */
export function kvCells(u: number, v: number, n: number, s: number, jitter = 0.9): { f1: number; f2: number; id: number; cx: number; cy: number } {
  const x = u * n, y = v * n, xi = Math.floor(x), yi = Math.floor(y);
  let f1 = 9, f2 = 9, id = 0, cx = 0, cy = 0;
  for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
    const gx = xi + i, gy = yi + j, wx = mod(gx, n), wy = mod(gy, n);
    const px = gx + 0.5 + (h2(wx, wy, s) - 0.5) * jitter, py = gy + 0.5 + (h2(wx, wy, s + 9) - 0.5) * jitter;
    const d = Math.hypot(px - x, py - y);
    if (d < f1) { f2 = f1; f1 = d; id = wy * n + wx; cx = px; cy = py; } else if (d < f2) f2 = d;
  }
  return { f1, f2, id, cx, cy };
}
/** Brick / slab / plank layout. rows x cols per texture, every other row shifted by `shift`. */
export function kvBond(u: number, v: number, rows: number, cols: number, shift = 0.5, s = 0, jitterW = 0): { row: number; col: number; id: number; lx: number; ly: number; edge: number; w: number; h: number } {
  const ry = v * rows, row = Math.floor(ry), ly = ry - row;
  let off = (row % 2) * shift;
  if (jitterW) off += h2(row, 0, s + 3) * jitterW;
  const rx = mod(u * cols + off, cols), col = Math.floor(rx), lx = rx - col;
  const w = 1 / cols, h = 1 / rows;
  const ex = Math.min(lx, 1 - lx) * w * rows, ey = Math.min(ly, 1 - ly); // edge distance in row units
  return { row, col, id: mod(row, rows) * 4096 + mod(col, cols), lx, ly, edge: Math.min(ex, ey), w, h };
}

// ---------------------------------------------------------------------------
// color helpers
// ---------------------------------------------------------------------------
type C3 = [number, number, number];
const hex = (h: number): C3 => [((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255];
const mixc = (a: C3, b: C3, t: number): C3 => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
const mulc = (a: C3, k: number): C3 => [a[0] * k, a[1] * k, a[2] * k];

// One pixel of a material: color, height (0..1), roughness (0..1)
interface Px { c: C3; h: number; r: number }
type Shader = (u: number, v: number, o: Required<Pick<KvMatOpts, 'seed' | 'wear' | 'moss'>> & KvMatOpts) => Px;

// shared wear layers -------------------------------------------------------
function cracks(u: number, v: number, s: number, amount: number, scale = 3): number {
  if (amount <= 0) return 0;
  const c = kvCells(u + 0.15 * kvFbm(u, v, 4, 3, s + 5), v + 0.15 * kvFbm(u, v, 4, 3, s + 6), scale, s + 77);
  const line = 1 - smooth(0, 0.035, c.f2 - c.f1);                 // thin lines along cell borders
  const mask = smooth(0.62 - amount * 0.35, 0.72 - amount * 0.35, kvFbm(u, v, 2, 3, s + 8)); // only in some places
  return line * mask;
}
function stains(u: number, v: number, s: number, amount: number): number {
  return amount <= 0 ? 0 : smooth(0.55, 0.85, kvFbm(u, v, 3, 4, s + 21)) * amount;
}
function mossIn(gap: number, u: number, v: number, s: number, amount: number): number {
  return amount <= 0 ? 0 : clamp01(gap * smooth(0.45, 0.7, kvFbm(u, v, 5, 4, s + 33)) * amount * 1.6);
}
const MOSS: C3 = hex(0x4f6b2a);

// ---------------------------------------------------------------------------
// THE MATERIALS - each is a rule set
// ---------------------------------------------------------------------------
const MATS: Record<string, { label: string; wear: number; moss: number; nstr: number; fn: Shader; opts: string }> = {
  sidewalk: { label: 'Concrete sidewalk', wear: 0.5, moss: 0, nstr: 2.2, opts: 'slabs (2) per side',
    fn: (u, v, o) => {
      const n = o.slabs || 2, b = kvBond(u, v, n, n, 0, o.seed);
      const joint = 1 - smooth(0.012, 0.03, b.edge);                       // saw-cut joints
      const slabTint = 0.93 + h2(b.row, b.col, o.seed) * 0.12;
      const grain = kvFbm(u, v, 64, 3, o.seed + 1), agg = kvCells(u, v, 96, o.seed + 2);
      const pits = 1 - smooth(0, 0.18, agg.f1);
      const cr = cracks(u, v, o.seed, o.wear, 3), st = stains(u, v, o.seed, o.wear);
      let c = mulc(hex(0xa8a49c), slabTint * (0.9 + grain * 0.2));
      c = mixc(c, hex(0x8f8b84), pits * 0.35); c = mixc(c, hex(0x5e5a54), st * 0.5);
      c = mixc(c, hex(0x4a4743), joint * 0.6 + cr * 0.7);
      return { c, h: 0.6 + grain * 0.08 - pits * 0.05 - joint * 0.45 - cr * 0.3, r: 0.88 - st * 0.1 };
    } },
  asphalt: { label: 'Asphalt street', wear: 0.4, moss: 0, nstr: 2.5, opts: 'patches',
    fn: (u, v, o) => {
      const g = kvFbm(u, v, 96, 3, o.seed + 1), stone = kvCells(u, v, 160, o.seed + 2, 1);
      const chip = 1 - smooth(0, 0.22, stone.f1), bright = h2(stone.id, 0, o.seed) > 0.6 ? 1 : 0;
      const patch = smooth(0.62, 0.66, kvFbm(u, v, 2, 2, o.seed + 9)) * o.wear;
      const cr = cracks(u, v, o.seed, o.wear, 4), st = stains(u, v, o.seed, o.wear * 0.8);
      let c = mulc(hex(0x2d2d2f), 0.85 + g * 0.3);
      c = mixc(c, hex(0x6f6c68), chip * bright * 0.55); c = mixc(c, hex(0x1d1d1f), patch * 0.6 + st * 0.4);
      c = mixc(c, hex(0x151515), cr * 0.8);
      return { c, h: 0.5 + chip * 0.12 + g * 0.05 - cr * 0.35, r: 0.82 - chip * bright * 0.15 };
    } },
  cobblestone: { label: 'Cobblestone street', wear: 0.3, moss: 0.3, nstr: 3.2, opts: 'stones (8) per side',
    fn: (u, v, o) => {
      const n = o.stones || 8, cl = kvCells(u + 0.05 * kvFbm(u, v, 6, 2, o.seed), v, n, o.seed + 4, 0.8);
      const gap = 1 - smooth(0.05, 0.16, cl.f2 - cl.f1);                  // joints between stones
      const dome = smooth(0, 0.55, cl.f2 - cl.f1);                        // rounded tops
      const tone = h2(cl.id, 1, o.seed), rough = kvFbm(u, v, 48, 3, o.seed + 7);
      let c = mixc(hex(0x6e6a66), hex(0x8b7f72), tone); c = mixc(c, hex(0x5a5d63), h2(cl.id, 2, o.seed) * 0.5);
      c = mulc(c, 0.85 + rough * 0.25 + dome * 0.1);
      c = mixc(c, hex(0x3a332b), gap * 0.8); c = mixc(c, MOSS, mossIn(gap, u, v, o.seed, o.moss));
      return { c, h: dome * 0.8 + rough * 0.08 - gap * 0.2, r: 0.75 - dome * 0.12 + gap * 0.2 };
    } },
  brick: { label: 'Brick wall', wear: 0.35, moss: 0.1, nstr: 2.6, opts: 'rows (16), cols (4), colorful (0..1)',
    fn: (u, v, o) => {
      const b = kvBond(u, v, o.rows || 16, o.cols || 4, 0.5, o.seed);
      const mortar = 1 - smooth(0.06, 0.11, b.edge + (kvNoise(u * 128, v * 128, 128, o.seed) - 0.5) * 0.04);
      const id = b.id, t = h2(id, 3, o.seed), dark = h2(id, 4, o.seed);
      const base = mixc(hex(0x8e3b26), hex(0xa85a3a), t);
      let c = mixc(base, hex(0x5e2a1c), dark * dark * (o.colorful ?? 0.6));
      const sur = kvFbm(u, v, 64, 3, o.seed + 1); c = mulc(c, 0.85 + sur * 0.3);
      const chip = smooth(0.7, 0.85, kvFbm(u, v, 24, 3, o.seed + 5)) * o.wear * (1 - smooth(0.1, 0.25, b.edge));
      const soot = stains(u, v, o.seed, o.wear * 0.7);
      c = mixc(c, hex(0x2b221d), soot * 0.5);
      c = mixc(c, hex(0xb8b0a2), mortar); c = mixc(c, MOSS, mossIn(mortar, u, v, o.seed, o.moss));
      return { c, h: 0.75 + sur * 0.06 - chip * 0.3 - mortar * 0.5, r: 0.85 + mortar * 0.08 };
    } },
  castle_stone: { label: 'Castle stone blocks', wear: 0.45, moss: 0.45, nstr: 3.4, opts: 'rows (6)',
    fn: (u, v, o) => {
      const rows = o.rows || 6, row = Math.floor(v * rows), cols = 2 + Math.floor(h2(row, 7, o.seed) * 2);
      const b = kvBond(u, v, rows, cols, 0, o.seed, 1);
      const wob = (kvFbm(u, v, 16, 3, o.seed + 3) - 0.5) * 0.06;
      const joint = 1 - smooth(0.04, 0.09, b.edge + wob);
      const face = kvRidged(u, v, 8, 5, o.seed + b.id), fine = kvFbm(u, v, 64, 3, o.seed + 2);
      const tone = h2(b.id, 5, o.seed);
      let c = mixc(hex(0x7d7a72), hex(0x9a9283), tone); c = mixc(c, hex(0x6b6f72), h2(b.id, 6, o.seed) * 0.4);
      c = mulc(c, 0.75 + face * 0.3 + fine * 0.12);
      c = mixc(c, hex(0x2f2b26), stains(u, v, o.seed, o.wear) * 0.45);
      c = mixc(c, hex(0x4a453d), joint * 0.85); c = mixc(c, MOSS, mossIn(Math.max(joint, (1 - face) * 0.6), u, v, o.seed, o.moss));
      return { c, h: 0.55 + face * 0.35 + fine * 0.05 - joint * 0.5, r: 0.9 };
    } },
  plaster: { label: 'Plaster / stucco wall', wear: 0.35, moss: 0, nstr: 1.6, opts: 'color (hex)',
    fn: (u, v, o) => {
      const bump = kvFbm(u, v, 24, 5, o.seed + 1), blot = kvFbm(u, v, 3, 4, o.seed + 2);
      const cr = cracks(u, v, o.seed, o.wear * 0.7, 2);
      const peel = smooth(0.7, 0.74, kvFbm(u, v, 5, 4, o.seed + 6)) * o.wear;
      let c = mulc(hex(o.color || 0xe6d8b8), 0.9 + bump * 0.12 + (blot - 0.5) * 0.15);
      c = mixc(c, hex(0x9a8f7c), stains(u, v, o.seed, o.wear) * 0.35);
      c = mixc(c, hex(0x8a5a3e), peel * 0.8);                           // brick showing through
      c = mixc(c, hex(0x5c5448), cr * 0.6);
      return { c, h: 0.6 + bump * 0.15 - peel * 0.2 - cr * 0.2, r: 0.92 };
    } },
  wood_planks: { label: 'Wood planks (floor / deck)', wear: 0.3, moss: 0, nstr: 1.8, opts: 'planks (6), color (hex)',
    fn: (u, v, o) => {
      const n = o.planks || 6, b = kvBond(v, u, n, 2, 0.37, o.seed, 0.6);   // planks run along u
      const gap = 1 - smooth(0.01, 0.025, b.edge);
      const pid = b.id, sh = h2(pid, 1, o.seed);
      const warp = kvFbm(u, v, 4, 3, o.seed + pid) * 3;
      const ring = 0.5 + 0.5 * Math.sin((v * n * 10 + warp + sh * 20) * Math.PI); // even multiple = tiles
      const streak = kvFbmXY(u, v, 4, 128, 3, o.seed + 2);
      const knot = kvCells(u, v, 5, o.seed + pid); const k = 1 - smooth(0, 0.08, knot.f1);
      let c = mixc(hex(o.color || 0x9c6a3c), hex(0x6e4424), ring * 0.45 + streak * 0.3);
      c = mulc(c, 0.85 + sh * 0.25); c = mixc(c, hex(0x3b2414), k * 0.7);
      c = mixc(c, hex(0x2a1a10), gap * 0.9 + stains(u, v, o.seed, o.wear) * 0.25);
      return { c, h: 0.7 + ring * 0.04 - gap * 0.6 - k * 0.05, r: 0.65 + streak * 0.15 };
    } },
  roof_tiles: { label: 'Clay roof tiles', wear: 0.35, moss: 0.35, nstr: 3, opts: 'rows (10), cols (8)',
    fn: (u, v, o) => {
      const rows = o.rows || 10, cols = o.cols || 8, b = kvBond(u, v, rows, cols, 0.5, o.seed);
      const curve = Math.sin(b.lx * Math.PI);                             // barrel shape across each tile
      const lap = smooth(0, 1, b.ly);                                     // overlap: lower lip sits higher
      const shadow = 1 - smooth(0.0, 0.12, b.ly);
      const t = h2(b.id, 2, o.seed);
      let c = mixc(hex(0xa4452a), hex(0xc06a3a), t); c = mixc(c, hex(0x6e3020), h2(b.id, 3, o.seed) * 0.4);
      c = mulc(c, 0.75 + curve * 0.3 - shadow * 0.25 + kvFbm(u, v, 48, 3, o.seed) * 0.1);
      c = mixc(c, hex(0x3a2a22), stains(u, v, o.seed, o.wear) * 0.4);
      c = mixc(c, MOSS, mossIn(shadow, u, v, o.seed, o.moss));
      return { c, h: 0.3 + lap * 0.4 + curve * 0.25, r: 0.7 };
    } },
  floor_tiles: { label: 'Stone floor tiles (rooms)', wear: 0.15, moss: 0, nstr: 1.4, opts: 'tiles (4), marble (0..1), color (hex)',
    fn: (u, v, o) => {
      const n = o.tiles || 4, b = kvBond(u, v, n, n, 0, o.seed);
      const grout = 1 - smooth(0.02, 0.04, b.edge);
      const w = kvFbm(u, v, 3, 5, o.seed + b.id) * 6;
      const vein = Math.pow(1 - Math.abs(Math.sin((u * 4 + v * 2) * Math.PI + w)), 12) * (o.marble ?? 0.7);
      let c = mulc(hex(o.color || 0xd8d2c6), 0.93 + h2(b.id, 1, o.seed) * 0.1);
      c = mixc(c, hex(0x8a8478), vein * 0.6); c = mixc(c, hex(0x6a645a), grout * 0.8 + stains(u, v, o.seed, o.wear) * 0.2);
      return { c, h: 0.7 - grout * 0.4, r: 0.35 + grout * 0.5 + vein * 0.05 };
    } },
  rock: { label: 'Natural rock / cliff', wear: 0.3, moss: 0.3, nstr: 3.6, opts: 'layers (0..1) for strata',
    fn: (u, v, o) => {
      const wu = u + 0.12 * kvFbm(u, v, 3, 4, o.seed + 1), wv = v + 0.12 * kvFbm(u, v, 3, 4, o.seed + 2);
      const ridge = kvRidged(wu, wv, 4, 6, o.seed + 3), fine = kvFbm(u, v, 64, 3, o.seed + 4);
      const strata = (o.layers ?? 0.4) * (0.5 + 0.5 * Math.sin((wv * 14 + ridge * 2) * Math.PI));
      let c = mixc(hex(0x6c665d), hex(0x958c7e), ridge); c = mixc(c, hex(0x7f7466), strata * 0.4);
      c = mulc(c, 0.8 + fine * 0.25);
      const crev = 1 - smooth(0.2, 0.45, ridge);
      c = mixc(c, hex(0x33302b), crev * 0.5); c = mixc(c, MOSS, mossIn(crev, u, v, o.seed, o.moss));
      return { c, h: ridge * 0.85 + fine * 0.1 + strata * 0.05, r: 0.88 };
    } },
  dirt: { label: 'Dirt / packed earth', wear: 0, moss: 0, nstr: 2.4, opts: 'pebbles (0..1), color (hex)',
    fn: (u, v, o) => {
      const g = kvFbm(u, v, 8, 6, o.seed + 1), p = kvCells(u, v, 48, o.seed + 2);
      const peb = (1 - smooth(0.12, 0.3, p.f1)) * (h2(p.id, 1, o.seed) < (o.pebbles ?? 0.4) ? 1 : 0);
      let c = mulc(hex(o.color || 0x7a5c40), 0.8 + g * 0.35);
      c = mixc(c, mixc(hex(0x8a8278), hex(0x5e574e), h2(p.id, 2, o.seed)), peb * 0.85);
      return { c, h: 0.4 + g * 0.3 + peb * 0.35, r: 0.95 - peb * 0.15 };
    } },
  grass_ground: { label: 'Grass ground', wear: 0, moss: 0, nstr: 2, opts: 'dry (0..1)',
    fn: (u, v, o) => {
      const big = kvFbm(u, v, 4, 4, o.seed + 1), blades = kvFbm(u, v, 128, 2, o.seed + 2);
      const streak = kvFbmXY(u, v, 32, 256, 2, o.seed + 3);
      const dry = o.dry ?? 0.25, soil = smooth(0.7, 0.85, kvFbm(u, v, 6, 3, o.seed + 4));
      let c = mixc(hex(0x4f7a2e), hex(0x7e8f3a), big * 0.6 + dry * 0.4);
      c = mixc(c, hex(0x9a8a4a), smooth(0.6, 0.9, big) * dry);
      c = mulc(c, 0.7 + blades * 0.45 + streak * 0.15); c = mixc(c, hex(0x6a5038), soil * 0.7);
      return { c, h: 0.4 + blades * 0.45 + streak * 0.1 - soil * 0.2, r: 0.9 };
    } },
};

/** Names and short descriptions of every material (for menus / docs). */
export const KV_MATERIALS: Array<{ name: string; label: string; options: string }> =
  Object.keys(MATS).map((k) => ({ name: k, label: MATS[k].label, options: MATS[k].opts + ' · seed, size, tint, wear, wet, moss' }));

// ---------------------------------------------------------------------------
// generator: runs the rule set for every pixel, then derives the bump map
// ---------------------------------------------------------------------------
export function kvMaterial(name: string, opts: KvMatOpts = {}): KvMaps {
  const M = MATS[name];
  if (!M) throw new Error('Unknown material "' + name + '". Choose one of: ' + Object.keys(MATS).join(', '));
  const size = Math.max(16, Math.min(2048, (opts.size || 512) | 0));
  const o: any = { ...opts, seed: (opts.seed ?? 1) | 0, wear: opts.wear ?? M.wear, moss: opts.moss ?? M.moss };
  const tint = opts.tint || [1, 1, 1], wet = clamp01(opts.wet || 0);
  const albedo = new Uint8ClampedArray(size * size * 4), rough = new Uint8ClampedArray(size * size * 4);
  const height = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size, p = M.fn(u, v, o), i = y * size + x, k = i * 4;
      const dk = 1 - wet * 0.35 * (1 - clamp01(p.h));                  // water darkens low spots most
      albedo[k] = clamp01(p.c[0] * tint[0] * dk) * 255; albedo[k + 1] = clamp01(p.c[1] * tint[1] * dk) * 255; albedo[k + 2] = clamp01(p.c[2] * tint[2] * dk) * 255; albedo[k + 3] = 255;
      const r = clamp01(p.r * (1 - wet * 0.6)) * 255; rough[k] = r; rough[k + 1] = r; rough[k + 2] = r; rough[k + 3] = 255;
      height[i] = clamp01(p.h);
    }
  }
  const normal = kvHeightToNormal(height, size, M.nstr);
  return { name, size, albedo, normal, rough, height, normalStrength: M.nstr };
}

/** Bump map from a height field (wraps at the edges so it tiles). */
export function kvHeightToNormal(h: Float32Array, size: number, strength = 2): RGBA {
  const out = new Uint8ClampedArray(size * size * 4), s = strength * size / 256;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const xl = mod(x - 1, size), xr = mod(x + 1, size), yu = mod(y - 1, size), yd = mod(y + 1, size);
    const dx = (h[y * size + xr] - h[y * size + xl]) * s, dy = (h[yd * size + x] - h[yu * size + x]) * s;
    const len = Math.hypot(dx, dy, 1), k = (y * size + x) * 4;
    out[k] = (-dx / len * 0.5 + 0.5) * 255; out[k + 1] = (dy / len * 0.5 + 0.5) * 255; out[k + 2] = (1 / len * 0.5 + 0.5) * 255; out[k + 3] = 255;
  }
  return out;
}

/** Wrap the maps for Three.js MeshStandardMaterial: new THREE.MeshStandardMaterial(kvToThree(THREE, maps)). */
export function kvToThree(THREE: any, m: KvMaps, o: { repeat?: number; displacement?: number } = {}): any {
  const tex = (data: RGBA, srgb: boolean) => {
    const t = new THREE.DataTexture(data, m.size, m.size, THREE.RGBAFormat);
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(o.repeat || 1, o.repeat || 1);
    t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 4;
    if (srgb) { if ('colorSpace' in t) t.colorSpace = THREE.SRGBColorSpace; else if (THREE.sRGBEncoding) t.encoding = THREE.sRGBEncoding; }
    t.needsUpdate = true; return t;
  };
  const res: any = { map: tex(m.albedo, true), normalMap: tex(m.normal, false), roughnessMap: tex(m.rough, false), roughness: 1, metalness: 0 };
  if (o.displacement) {
    const hb = new Uint8ClampedArray(m.size * m.size * 4);
    for (let i = 0; i < m.height.length; i++) { const v = m.height[i] * 255; hb[i * 4] = v; hb[i * 4 + 1] = v; hb[i * 4 + 2] = v; hb[i * 4 + 3] = 255; }
    res.displacementMap = tex(hb, false); res.displacementScale = o.displacement;
  }
  return res;
}
