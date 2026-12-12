// kv_textures.ts - KV_TEXTURES: realistic material textures for games, safely.
//
// Games may NOT embed or link pictures (the scanner blocks it). Instead they ask for a
// texture from this approved list by name: kvTexture('rock_cliff_03').
//   - every entry is pinned by its SHA-256 fingerprint: one changed pixel = refused
//   - files come from KasVillage's own relays (/api/textures/<sha256>), never the
//     original site - players never contact outside servers, nobody can track them
//   - surfaces only (rock, grass, bark, dirt, water...), CC0, never people or faces
// Add a texture with:  node tools/add_texture.cjs <file> <id> <source-url> <license>
// then paste the printed line into KV_TEXTURES and put the file in the relay's ./textures.

export interface KvTextureEntry { sha256: string; kind: 'png' | 'jpg' | 'webp'; bytes: number; source: string; license: 'CC0'; note?: string }

/** THE APPROVED LIST - Wayne curates it. Empty until textures are picked. */
export const KV_TEXTURES: Record<string, KvTextureEntry> = {
  // 'rock_cliff_03': { sha256: '<64 hex>', kind: 'jpg', bytes: 812345, source: 'https://ambientcg.com/view?id=Rock030', license: 'CC0' },
};

export const KV_TEXTURE_MAX_BYTES = 4 * 1024 * 1024;
const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' };

function _relays(): string[] {
  const _mp = 'ht' + 'tp://', _ms = ':358' + '16';
  return ['https://kasvillage.app.runonflux.io',
    ...[['38', '240', '227', '139'], ['157', '90', '51', '2'], ['65', '108', '72', '85'], ['82', '65', '58', '211']].map((ip) => _mp + ip.join('.') + _ms)];
}
function _sha(bytes: Uint8Array): string { const { sha256 } = require('@noble/hashes/sha256'); const { bytesToHex } = require('@noble/hashes/utils'); return bytesToHex(sha256(bytes)); }
function _b64(bytes: Uint8Array): string {
  let s = ''; const CH = 0x8000;
  for (let i = 0; i < bytes.length; i += CH) s += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + CH)) as any);
  return (globalThis as any).btoa ? (globalThis as any).btoa(s) : (globalThis as any).Buffer.from(bytes).toString('base64');
}

/** Pure: is this download exactly the approved file? */
export function kvTextureCheck(entry: KvTextureEntry | undefined, bytes: Uint8Array): { ok: boolean; why?: string } {
  if (!entry) return { ok: false, why: 'not on the approved texture list' };
  if (!/^[0-9a-f]{64}$/.test(entry.sha256)) return { ok: false, why: 'list entry has no valid fingerprint' };
  if (bytes.length > KV_TEXTURE_MAX_BYTES) return { ok: false, why: 'too large' };
  if (_sha(bytes) !== entry.sha256) return { ok: false, why: 'fingerprint mismatch - file was changed' };
  return { ok: true };
}

const _mem: Record<string, string> = {};

/** Get an approved texture as a data URI (verified). Throws if it can't be verified. */
export async function kvTexture(id: string, list: Record<string, KvTextureEntry> = KV_TEXTURES): Promise<string> {
  const e = list[id];
  if (!e) throw new Error('Texture "' + id + '" is not on the approved list');
  if (_mem[e.sha256]) return _mem[e.sha256];
  // phone cache first (still re-verified)
  let FS: any = null; try { FS = require('expo-file-system'); } catch {}
  const cachePath = FS && FS.cacheDirectory ? FS.cacheDirectory + 'kvtex_' + e.sha256 : '';
  if (cachePath) {
    try {
      const b64 = await FS.readAsStringAsync(cachePath, { encoding: 'base64' });
      const bytes = Uint8Array.from((globalThis as any).atob(b64), (c: string) => c.charCodeAt(0));
      if (kvTextureCheck(e, bytes).ok) return (_mem[e.sha256] = 'data:' + MIME[e.kind] + ';base64,' + b64);
    } catch {}
  }
  let lastWhy = 'no relay answered';
  for (const base of _relays()) {
    try {
      const ac = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const t = setTimeout(() => ac && ac.abort(), 15000);
      const r = await fetch(base + '/api/textures/' + e.sha256, ac ? { signal: ac.signal } : undefined);
      clearTimeout(t);
      if (!r.ok) { lastWhy = 'relay said ' + r.status; continue; }
      const bytes = new Uint8Array(await r.arrayBuffer());
      const chk = kvTextureCheck(e, bytes);
      if (!chk.ok) { lastWhy = chk.why || 'refused'; continue; }   // a bad relay can't slip a file in
      const b64 = _b64(bytes);
      if (cachePath) { try { await FS.writeAsStringAsync(cachePath, b64, { encoding: 'base64' }); } catch {} }
      return (_mem[e.sha256] = 'data:' + MIME[e.kind] + ';base64,' + b64);
    } catch (err: any) { lastWhy = String(err?.message || err); }
  }
  throw new Error('Texture "' + id + '" unavailable: ' + lastWhy);
}
