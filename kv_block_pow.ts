// kv_block_pow.ts - KV_BLOCK_POW
// Recompute a Kaspa block hash from its header and check the header's
// proof-of-work, so an anchor proof no longer has to trust whoever served it.
//
// Ported from rusty-kaspa (consensus/core/src/hashing/header.rs,
// consensus/pow/src/{lib,matrix,xoshiro}.rs, crypto/hashes/src/pow_hashers.rs).
//
// Block hash = blake2b-256 keyed "BlockHash" over:
//   version u16 LE | levels u64 LE | per level: count u64 LE + 32B hashes |
//   hashMerkleRoot | acceptedIdMerkleRoot | utxoCommitment |
//   timestamp u64 | bits u32 | nonce u64 | daaScore u64 | blueScore u64 |
//   blueWork (u64 LE len + big-endian bytes, leading zeros stripped) | pruningPoint
// PoW  = kHeavyHash: pre = blockhash(nonce=0, time=0);
//   h1  = cSHAKE256("ProofOfWorkHash")(pre | time u64 | 32 zero | nonce u64)
//   m   = 64x64 4-bit matrix from xoshiro256++(pre), regenerated until rank 64
//   pow = cSHAKE256("HeavyHash")(h1 XOR matrix-product(h1)), read as LE uint256
//   valid when pow <= target(bits)
//
// IMPORTANT: the public REST API (api.kaspa.org) returns only the first parent
// level, so its header cannot reproduce the hash. The full header (all levels)
// comes from a node (the TownHall relay's /api/kaspa/block-header). That source
// needs no trust: if any field were altered the recomputed hash would not match.

import { blake2b } from '@noble/hashes/blake2b';
import { cshake256 } from '@noble/hashes/sha3-addons';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils';

export interface KvFullHeader {
  version: number;
  parentsByLevel: string[][];
  hashMerkleRoot: string;
  acceptedIdMerkleRoot: string;
  utxoCommitment: string;
  timestamp: string | number;
  bits: number;
  nonce: string | number;
  daaScore: string | number;
  blueScore: string | number;
  blueWork: string; // hex, big-endian
  pruningPoint: string;
}

const M64 = (1n << 64n) - 1n;

function le(n: bigint, w: number): Uint8Array {
  const b = new Uint8Array(w); let x = n;
  for (let i = 0; i < w; i++) { b[i] = Number(x & 255n); x >>= 8n; }
  return b;
}
function h32(x: string): Uint8Array {
  const s = String(x || '').toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(s)) throw new Error('bad 32-byte hash: ' + s.slice(0, 16));
  return hexToBytes(s);
}

/** Accept the relay shape (parentsByLevel: [[..]]), the REST shape (parents: [{parentHashes}]) or snake_case. */
export function kvNormalizeHeader(h: any): KvFullHeader {
  let levels: string[][] = [];
  if (Array.isArray(h?.parentsByLevel)) levels = h.parentsByLevel.map((l: any) => (Array.isArray(l) ? l : l?.parentHashes || []).map(String));
  else if (Array.isArray(h?.parents_by_level)) levels = h.parents_by_level.map((l: any) => (Array.isArray(l) ? l : l?.parentHashes || []).map(String));
  else if (Array.isArray(h?.parents)) levels = h.parents.map((l: any) => (Array.isArray(l) ? l : l?.parentHashes || []).map(String));
  const g = (a: string, b: string) => (h?.[a] !== undefined ? h[a] : h?.[b]);
  return {
    version: Number(g('version', 'version')),
    parentsByLevel: levels,
    hashMerkleRoot: String(g('hashMerkleRoot', 'hash_merkle_root')),
    acceptedIdMerkleRoot: String(g('acceptedIdMerkleRoot', 'accepted_id_merkle_root')),
    utxoCommitment: String(g('utxoCommitment', 'utxo_commitment')),
    timestamp: g('timestamp', 'timestamp'),
    bits: Number(g('bits', 'bits')),
    nonce: g('nonce', 'nonce'),
    daaScore: g('daaScore', 'daa_score'),
    blueScore: g('blueScore', 'blue_score'),
    blueWork: String(g('blueWork', 'blue_work') || '0'),
    pruningPoint: String(g('pruningPoint', 'pruning_point')),
  };
}

function blueWorkBytes(hex: string): Uint8Array {
  let s = String(hex || '').toLowerCase().replace(/^0x/, '');
  if (!/^[0-9a-f]*$/.test(s)) throw new Error('bad blueWork');
  if (s.length % 2) s = '0' + s;
  const b = s ? hexToBytes(s) : new Uint8Array(0);
  let i = 0; while (i < b.length && b[i] === 0) i++;
  return b.slice(i);
}

/** Block hash bytes, optionally with nonce/timestamp overridden (PoW uses 0/0). */
export function kvHeaderHashBytes(hIn: any, nonce?: bigint, timestamp?: bigint): Uint8Array {
  const h = kvNormalizeHeader(hIn);
  const parts: Uint8Array[] = [le(BigInt(h.version), 2), le(BigInt(h.parentsByLevel.length), 8)];
  for (const lvl of h.parentsByLevel) { parts.push(le(BigInt(lvl.length), 8)); for (const x of lvl) parts.push(h32(x)); }
  parts.push(h32(h.hashMerkleRoot), h32(h.acceptedIdMerkleRoot), h32(h.utxoCommitment));
  parts.push(le(timestamp !== undefined ? timestamp : BigInt(h.timestamp), 8));
  parts.push(le(BigInt(h.bits >>> 0), 4));
  parts.push(le(nonce !== undefined ? nonce : BigInt(h.nonce), 8));
  parts.push(le(BigInt(h.daaScore), 8), le(BigInt(h.blueScore), 8));
  const bw = blueWorkBytes(h.blueWork);
  parts.push(le(BigInt(bw.length), 8), bw);
  parts.push(h32(h.pruningPoint));
  let n = 0; for (const p of parts) n += p.length;
  const all = new Uint8Array(n); let at = 0; for (const p of parts) { all.set(p, at); at += p.length; }
  return blake2b(all, { dkLen: 32, key: new TextEncoder().encode('BlockHash') } as any);
}
export function kvHeaderHash(h: any): string { return bytesToHex(kvHeaderHashBytes(h)); }

/** Compact "bits" -> 256-bit target (Bitcoin-style compact encoding). */
export function kvCompactTarget(bits: number): bigint {
  const b = bits >>> 0;
  const exp = b >>> 24;
  const mant = BigInt(b & 0x007fffff);
  if (b & 0x00800000) return 0n; // negative targets are invalid
  return exp <= 3 ? mant >> BigInt(8 * (3 - exp)) : mant << BigInt(8 * (exp - 3));
}

// ---- xoshiro256++ ---------------------------------------------------------
function rotl(x: bigint, k: bigint): bigint { return ((x << k) | (x >> (64n - k))) & M64; }
class Xoshiro {
  s: bigint[];
  constructor(seed: Uint8Array) {
    this.s = [0, 1, 2, 3].map((i) => { let v = 0n; for (let j = 7; j >= 0; j--) v = (v << 8n) | BigInt(seed[i * 8 + j]); return v; });
  }
  next(): bigint {
    const s = this.s;
    const res = (s[0] + rotl((s[0] + s[3]) & M64, 23n)) & M64;
    const t = (s[1] << 17n) & M64;
    s[2] ^= s[0]; s[3] ^= s[1]; s[1] ^= s[2]; s[0] ^= s[3];
    s[2] ^= t; s[3] = rotl(s[3], 45n);
    return res;
  }
}

function matrixRank(m: number[][]): number {
  const EPS = 1e-9;
  const a = m.map((r) => r.slice());
  let rank = 0; const sel = new Array(64).fill(false);
  for (let i = 0; i < 64; i++) {
    let j = 0;
    while (j < 64) { if (!sel[j] && Math.abs(a[j][i]) > EPS) break; j++; }
    if (j !== 64) {
      rank++; sel[j] = true;
      for (let p = i + 1; p < 64; p++) a[j][p] /= a[j][i];
      for (let k = 0; k < 64; k++) {
        if (k !== j && Math.abs(a[k][i]) > EPS) for (let p = i + 1; p < 64; p++) a[k][p] -= a[j][p] * a[k][i];
      }
    }
  }
  return rank;
}

export function kvPowMatrix(pre: Uint8Array): number[][] {
  const g = new Xoshiro(pre);
  for (;;) {
    const m: number[][] = [];
    for (let i = 0; i < 64; i++) {
      const row: number[] = []; let val = 0n;
      for (let j = 0; j < 64; j++) {
        const shift = j % 16;
        if (shift === 0) val = g.next();
        row.push(Number((val >> BigInt(4 * shift)) & 15n));
      }
      m.push(row);
    }
    if (matrixRank(m) === 64) return m;
  }
}

export function kvHeavyHash(m: number[][], hash: Uint8Array): Uint8Array {
  const v: number[] = [];
  for (let i = 0; i < 32; i++) { v.push(hash[i] >> 4, hash[i] & 15); }
  const prod = new Uint8Array(32);
  for (let i = 0; i < 32; i++) {
    let s1 = 0, s2 = 0;
    for (let j = 0; j < 64; j++) { s1 += m[2 * i][j] * v[j]; s2 += m[2 * i + 1][j] * v[j]; }
    prod[i] = ((((s1 >> 10) << 4) | (s2 >> 10)) & 255) ^ hash[i];
  }
  return cshake256(prod, { personalization: 'HeavyHash', dkLen: 32 });
}

export function kvPowHash(pre: Uint8Array, timestamp: bigint, nonce: bigint): Uint8Array {
  const buf = new Uint8Array(80);
  buf.set(pre, 0); buf.set(le(timestamp, 8), 32); buf.set(le(nonce, 8), 72);
  return cshake256(buf, { personalization: 'ProofOfWorkHash', dkLen: 32 });
}

function leToBig(b: Uint8Array): bigint { let v = 0n; for (let i = b.length - 1; i >= 0; i--) v = (v << 8n) | BigInt(b[i]); return v; }

/** Full check: { hash, powOk, pow, target }. powOk means pow <= target(bits). */
export function kvCheckHeaderPow(hIn: any): { hash: string; powOk: boolean; pow: bigint; target: bigint } {
  const h = kvNormalizeHeader(hIn);
  const hash = kvHeaderHash(h);
  const pre = kvHeaderHashBytes(h, 0n, 0n);
  const ts = BigInt(h.timestamp), nonce = BigInt(h.nonce);
  const m = kvPowMatrix(pre);
  const pow = leToBig(kvHeavyHash(m, kvPowHash(pre, ts, nonce)));
  const target = kvCompactTarget(h.bits);
  return { hash, powOk: target > 0n && pow <= target, pow, target };
}

/** How many leading-work bits the block carries (for display): 256 - bitlen(target). */
export function kvTargetWorkBits(bits: number): number {
  const t = kvCompactTarget(bits);
  return t > 0n ? 256 - t.toString(2).length : 0;
}
