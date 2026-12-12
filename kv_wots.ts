// kv_wots.ts - KV_WOTS: Winternitz one-time signatures (hash-only, quantum-safe).
//
// Used for exactly one thing: a quantum-safe signature over the identity
// retirement. The public key's hash is committed in advance (anchor d.wpk);
// the signature later proves the retirement came from the seed holder using
// nothing but SHA-256 - no elliptic curve anywhere.
//
// Parameters: n = 32 bytes (SHA-256), w = 256 (one byte per chain digit).
//   L1 = 32 message digits, L2 = 2 checksum digits (max 32*255 = 8160 < 65536)
//   signature = 34 * 32 = 1088 bytes.  Keygen/sign/verify <= 34*255 hashes.
// Chain step F(i, j, x) = sha256('KVW' | i | j | x): every step of every
// chain uses a distinct input prefix (no multi-target shortcuts).
//
// ONE-TIME: a key that signs two different messages leaks enough to forge.
// The caller (kv_id_retire) persists the message it signs BEFORE releasing the
// signature, and refuses any other message forever after.

import { sha256 } from '@noble/hashes/sha256';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils';

export const WOTS_N = 32;
export const WOTS_LEN = 34;
const W1 = 255;

function F(i: number, j: number, x: Uint8Array): Uint8Array {
  const b = new Uint8Array(5 + x.length);
  b[0] = 0x4b; b[1] = 0x56; b[2] = 0x57; b[3] = i & 255; b[4] = j & 255; b.set(x, 5);
  return sha256(b);
}
function chain(i: number, x: Uint8Array, start: number, steps: number): Uint8Array {
  let v = x; for (let j = start; j < start + steps; j++) v = F(i, j, v); return v;
}
function digits(msg: Uint8Array): number[] {
  const m = sha256(msg);
  const d: number[] = Array.from(m);
  let c = 0; for (const x of d) c += W1 - x;
  d.push((c >> 8) & 255, c & 255);
  return d;
}
function sk(seed: Uint8Array, i: number): Uint8Array {
  const b = new Uint8Array(seed.length + 3); b.set(seed); b[seed.length] = 0x73; b[seed.length + 1] = 0x6b; b[seed.length + 2] = i;
  return sha256(b);
}
function pkFromParts(parts: Uint8Array[]): string {
  const all = new Uint8Array(6 + WOTS_LEN * WOTS_N);
  all.set(new TextEncoder().encode('KVWPK1'));
  parts.forEach((p, i) => all.set(p, 6 + i * WOTS_N));
  return bytesToHex(sha256(all));
}

/** Public key (a single 32-byte hash) for a 32-byte secret seed. */
export function wotsPublicKey(seed: Uint8Array): string {
  const parts: Uint8Array[] = [];
  for (let i = 0; i < WOTS_LEN; i++) parts.push(chain(i, sk(seed, i), 0, W1));
  return pkFromParts(parts);
}

/** Sign once. Returns 1088 bytes. */
export function wotsSign(seed: Uint8Array, msg: Uint8Array): Uint8Array {
  const d = digits(msg);
  const out = new Uint8Array(WOTS_LEN * WOTS_N);
  for (let i = 0; i < WOTS_LEN; i++) out.set(chain(i, sk(seed, i), 0, d[i]), i * WOTS_N);
  return out;
}

/** Verify against the committed public key hash. */
export function wotsVerify(pkHex: string, msg: Uint8Array, sig: Uint8Array): boolean {
  try {
    if (!/^[0-9a-f]{64}$/i.test(String(pkHex)) || !(sig instanceof Uint8Array) || sig.length !== WOTS_LEN * WOTS_N) return false;
    const d = digits(msg);
    const parts: Uint8Array[] = [];
    for (let i = 0; i < WOTS_LEN; i++) parts.push(chain(i, sig.slice(i * WOTS_N, (i + 1) * WOTS_N), d[i], W1 - d[i]));
    return pkFromParts(parts) === String(pkHex).toLowerCase();
  } catch { return false; }
}

// base64 without Buffer (React Native)
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
export function wotsToB64(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i += 3) {
    const n = (b[i] << 16) | ((b[i + 1] ?? 0) << 8) | (b[i + 2] ?? 0);
    s += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + (i + 1 < b.length ? B64[(n >> 6) & 63] : '=') + (i + 2 < b.length ? B64[n & 63] : '=');
  }
  return s;
}
export function wotsFromB64(s: string): Uint8Array | null {
  try {
    const t = String(s || '').replace(/=+$/, '');
    if (!/^[A-Za-z0-9+/]*$/.test(t)) return null;
    const out: number[] = []; let buf = 0, bits = 0;
    for (const ch of t) { buf = (buf << 6) | B64.indexOf(ch); bits += 6; if (bits >= 8) { bits -= 8; out.push((buf >> bits) & 255); } }
    return Uint8Array.from(out);
  } catch { return null; }
}
export { bytesToHex, hexToBytes };
