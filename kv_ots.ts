// kv_ots.ts - KV_OTS: a second, independent timestamp via OpenTimestamps.
//
// The anchor proof is already on Kaspa. This adds a Bitcoin-anchored timestamp
// from the public OpenTimestamps calendars, so the date can be checked by anyone
// with the standard `ots verify` tool - no KasVillage software, no Kaspa node.
//
// Flow: stamp (seconds, free) -> calendars batch into Bitcoin (a few hours) ->
// upgrade (fetch the finished path) -> the .ots file is complete forever.
// Nothing here touches money; failures only leave the timestamp "pending".
//
// File format (python-opentimestamps): MAGIC | varuint(1) | 0x08 (sha256) |
// digest(32) | timestamp tree. Tree items: 0x00 attestation (tag8 + varbytes)
// or an op (+ varbytes arg for append/prepend); every item but the last at a
// node is preceded by 0xff.

import { sha256 } from '@noble/hashes/sha256';
import { sha1 } from '@noble/hashes/sha1';
import { ripemd160 } from '@noble/hashes/ripemd160';
import { keccak_256 } from '@noble/hashes/sha3';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils';

export const OTS_CALENDARS = [
  'https://a.pool.opentimestamps.org',
  'https://b.pool.opentimestamps.org',
  'https://a.pool.eternitywall.com',
  'https://ots.btc.catallaxy.com',
];

const MAGIC = hexToBytes('004f70656e54696d657374616d7073000050726f6f6600bf89e2e884e89294');
const TAG_PENDING = '83dfe30d2ef90c8e';
const TAG_BITCOIN = '0588960d73d71901';
const OP = { sha1: 0x02, ripemd160: 0x03, sha256: 0x08, keccak256: 0x67, append: 0xf0, prepend: 0xf1, reverse: 0xf2, hexlify: 0xf3 } as const;

export interface OtsAtt { tag: string; payload: Uint8Array }
export interface OtsOp { op: number; arg?: Uint8Array; child: OtsNode }
export interface OtsNode { msg: Uint8Array; atts: OtsAtt[]; ops: OtsOp[] }

// ---- bytes ---------------------------------------------------------------
class R {
  i = 0; constructor(public b: Uint8Array) {}
  byte(): number { if (this.i >= this.b.length) throw new Error('ots: truncated'); return this.b[this.i++]; }
  bytes(n: number): Uint8Array { if (this.i + n > this.b.length) throw new Error('ots: truncated'); const o = this.b.slice(this.i, this.i + n); this.i += n; return o; }
  varuint(): number { let v = 0, s = 0; for (;;) { const x = this.byte(); v += (x & 0x7f) * 2 ** s; if (!(x & 0x80)) return v; s += 7; if (s > 49) throw new Error('ots: varuint'); } }
  varbytes(max = 8192): Uint8Array { const n = this.varuint(); if (n > max) throw new Error('ots: varbytes too long'); return this.bytes(n); }
}
class W {
  parts: number[] = [];
  byte(x: number) { this.parts.push(x & 255); }
  bytes(b: Uint8Array) { for (const x of b) this.parts.push(x); }
  varuint(v: number) { do { let x = v % 128; v = Math.floor(v / 128); if (v) x |= 0x80; this.parts.push(x); } while (v); }
  varbytes(b: Uint8Array) { this.varuint(b.length); this.bytes(b); }
  out(): Uint8Array { return Uint8Array.from(this.parts); }
}
const cat = (a: Uint8Array, b: Uint8Array) => { const o = new Uint8Array(a.length + b.length); o.set(a); o.set(b, a.length); return o; };

export function otsApply(op: number, msg: Uint8Array, arg?: Uint8Array): Uint8Array {
  switch (op) {
    case OP.sha256: return sha256(msg);
    case OP.sha1: return sha1(msg);
    case OP.ripemd160: return ripemd160(msg);
    case OP.keccak256: return keccak_256(msg);
    case OP.append: return cat(msg, arg!);
    case OP.prepend: return cat(arg!, msg);
    case OP.reverse: return Uint8Array.from(msg).reverse();
    case OP.hexlify: return new TextEncoder().encode(bytesToHex(msg));
    default: throw new Error('ots: unknown op 0x' + op.toString(16));
  }
}
const isBinary = (op: number) => op === OP.append || op === OP.prepend;

// ---- tree ----------------------------------------------------------------
function parseNode(r: R, msg: Uint8Array, depth = 0): OtsNode {
  if (depth > 256) throw new Error('ots: too deep');
  const n: OtsNode = { msg, atts: [], ops: [] };
  const item = (tag: number) => {
    if (tag === 0x00) { const t = bytesToHex(r.bytes(8)); n.atts.push({ tag: t, payload: r.varbytes() }); return; }
    const arg = isBinary(tag) ? r.varbytes(4096) : undefined;
    const res = otsApply(tag, msg, arg);
    n.ops.push({ op: tag, arg, child: parseNode(r, res, depth + 1) });
  };
  for (;;) { const t = r.byte(); if (t === 0xff) { item(r.byte()); continue; } item(t); break; }
  return n;
}
function writeNode(w: W, n: OtsNode) {
  const items: Array<() => void> = [];
  for (const a of n.atts) items.push(() => { w.byte(0x00); w.bytes(hexToBytes(a.tag)); w.varbytes(a.payload); });
  for (const o of n.ops) items.push(() => { w.byte(o.op); if (isBinary(o.op)) w.varbytes(o.arg!); writeNode(w, o.child); });
  if (!items.length) throw new Error('ots: empty node');
  items.forEach((f, i) => { if (i < items.length - 1) w.byte(0xff); f(); });
}

/** Parse a calendar response (a bare timestamp tree) for a known start message. */
export function otsParseTimestamp(bytes: Uint8Array, msg: Uint8Array): OtsNode { const r = new R(bytes); const n = parseNode(r, msg); if (r.i !== bytes.length) throw new Error('ots: trailing bytes'); return n; }

export function otsParseFile(file: Uint8Array): { digest: Uint8Array; root: OtsNode } {
  const r = new R(file);
  if (bytesToHex(r.bytes(MAGIC.length)) !== bytesToHex(MAGIC)) throw new Error('ots: not an .ots file');
  if (r.varuint() !== 1) throw new Error('ots: unsupported version');
  if (r.byte() !== OP.sha256) throw new Error('ots: only sha256 file digests supported');
  const digest = r.bytes(32);
  const root = parseNode(r, digest);
  if (r.i !== file.length) throw new Error('ots: trailing bytes');
  return { digest, root };
}
export function otsSerializeFile(digest: Uint8Array, root: OtsNode): Uint8Array {
  const w = new W(); w.bytes(MAGIC); w.varuint(1); w.byte(OP.sha256); w.bytes(digest); writeNode(w, root); return w.out();
}

/** Merge b into a (same message): union of attestations and ops. */
function merge(a: OtsNode, b: OtsNode) {
  for (const x of b.atts) if (!a.atts.some((y) => y.tag === x.tag && bytesToHex(y.payload) === bytesToHex(x.payload))) a.atts.push(x);
  for (const o of b.ops) {
    const same = a.ops.find((p) => p.op === o.op && bytesToHex(p.arg || new Uint8Array()) === bytesToHex(o.arg || new Uint8Array()));
    if (same) merge(same.child, o.child); else a.ops.push(o);
  }
}

export interface OtsAttInfo { kind: 'pending' | 'bitcoin' | 'unknown'; uri?: string; height?: number; commitment: string; tag: string }
export function otsAttestations(root: OtsNode): OtsAttInfo[] {
  const out: OtsAttInfo[] = [];
  const walk = (n: OtsNode) => {
    for (const a of n.atts) {
      const c = bytesToHex(n.msg);
      try {
        if (a.tag === TAG_PENDING) out.push({ kind: 'pending', uri: new TextDecoder().decode(new R(a.payload).varbytes(1000)), commitment: c, tag: a.tag });
        else if (a.tag === TAG_BITCOIN) out.push({ kind: 'bitcoin', height: new R(a.payload).varuint(), commitment: c, tag: a.tag });
        else out.push({ kind: 'unknown', commitment: c, tag: a.tag });
      } catch { out.push({ kind: 'unknown', commitment: c, tag: a.tag }); }
    }
    for (const o of n.ops) walk(o.child);
  };
  walk(root);
  return out;
}

// ---- network (calendar HTTP) ----------------------------------------------
function _fetch(): any {
  let base: any = (globalThis as any).fetch;
  try { const ef = require('expo/fetch'); if (ef?.fetch) base = ef.fetch; } catch {}
  // every calendar/explorer call is capped at 10s - a slow calendar never stalls the wallet
  return (url: string, opts: any = {}) => {
    const ac = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const tm = setTimeout(() => { try { ac && ac.abort(); } catch {} }, 10000);
    return Promise.resolve(base(url, ac ? { ...opts, signal: ac.signal } : opts)).finally(() => clearTimeout(tm));
  };
}
async function _bin(resp: any): Promise<Uint8Array> { return new Uint8Array(await resp.arrayBuffer()); }
const _safeUri = (u: string) => /^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(u);

/** Stamp a message: returns the .ots file (hex) and how many calendars answered. */
export async function kvOtsStamp(message: Uint8Array, calendars = OTS_CALENDARS): Promise<{ otsHex?: string; calendars: number; error?: string }> {
  const digest = sha256(message);
  const f = _fetch();
  const answers = await Promise.all(calendars.map(async (c) => {
    try {
      const r = await f(c + '/digest', { method: 'POST', headers: { Accept: 'application/vnd.opentimestamps.v1', 'Content-Type': 'application/x-www-form-urlencoded' }, body: digest });
      if (!r.ok) return null;
      return otsParseTimestamp(await _bin(r), digest);
    } catch { return null; }
  }));
  const got = answers.filter(Boolean) as OtsNode[];
  if (!got.length) return { calendars: 0, error: 'no timestamp calendar answered' };
  const root: OtsNode = { msg: digest, atts: [], ops: [] };
  for (const g of got) merge(root, g);
  return { otsHex: bytesToHex(otsSerializeFile(digest, root)), calendars: got.length };
}

/** Ask each pending calendar for the finished Bitcoin path; splice it in. */
export async function kvOtsUpgrade(otsHex: string): Promise<{ otsHex: string; bitcoin: number[]; pending: number; changed: boolean }> {
  const { digest, root } = otsParseFile(hexToBytes(otsHex));
  const f = _fetch();
  let changed = false;
  const visit = async (n: OtsNode) => {
    for (const a of [...n.atts]) {
      if (a.tag !== TAG_PENDING) continue;
      let uri = ''; try { uri = new TextDecoder().decode(new R(a.payload).varbytes(1000)); } catch { continue; }
      if (!_safeUri(uri)) continue;
      try {
        const r = await f(uri + '/timestamp/' + bytesToHex(n.msg), { headers: { Accept: 'application/vnd.opentimestamps.v1' } });
        if (!r.ok) continue;
        const sub = otsParseTimestamp(await _bin(r), n.msg);
        if (!otsAttestations(sub).some((x) => x.kind === 'bitcoin')) continue;
        merge(n, sub); changed = true;
      } catch {}
    }
    for (const o of n.ops) await visit(o.child);
  };
  await visit(root);
  const atts = otsAttestations(root);
  // once Bitcoin-confirmed, drop the now-redundant pending markers (as `ots upgrade` does)
  if (atts.some((x) => x.kind === 'bitcoin')) {
    const prune = (n: OtsNode) => { n.atts = n.atts.filter((a) => a.tag !== TAG_PENDING); n.ops = n.ops.filter((o) => { prune(o.child); return o.child.atts.length || o.child.ops.length; }); };
    prune(root);
  }
  const fin = otsAttestations(root);
  return { otsHex: bytesToHex(otsSerializeFile(digest, root)), bitcoin: fin.filter((x) => x.kind === 'bitcoin').map((x) => x.height!), pending: fin.filter((x) => x.kind === 'pending').length, changed };
}

/** Summary for the UI / verifier: does this .ots cover this message, and where is it anchored? */
export function kvOtsInfo(otsHex: string, message?: Uint8Array): { coversMessage: boolean | null; bitcoin: number[]; pending: string[]; error?: string } {
  try {
    const { digest, root } = otsParseFile(hexToBytes(otsHex));
    const atts = otsAttestations(root);
    return {
      coversMessage: message ? bytesToHex(sha256(message)) === bytesToHex(digest) : null,
      bitcoin: atts.filter((x) => x.kind === 'bitcoin').map((x) => x.height!),
      pending: atts.filter((x) => x.kind === 'pending').map((x) => x.uri || ''),
    };
  } catch (e: any) { return { coversMessage: false, bitcoin: [], pending: [], error: String(e?.message || e) }; }
}

/** Online: confirm each Bitcoin attestation against a public block explorer's
 *  merkle root (commitment is the root in internal byte order). Two explorers;
 *  either agreeing is enough, a disagreement is reported. */
export async function kvOtsCheckBitcoin(otsHex: string): Promise<Array<{ height: number; ok: boolean | null; time?: number; source?: string }>> {
  const { root } = otsParseFile(hexToBytes(otsHex));
  const atts = otsAttestations(root).filter((a) => a.kind === 'bitcoin');
  const f = _fetch();
  const out: Array<{ height: number; ok: boolean | null; time?: number; source?: string }> = [];
  for (const a of atts) {
    const want = a.commitment.match(/../g)!.reverse().join('');
    let res: { height: number; ok: boolean | null; time?: number; source?: string } = { height: a.height!, ok: null };
    for (const base of ['https://mempool.space/api', 'https://blockstream.info/api']) {
      try {
        const hr = await f(base + '/block-height/' + a.height); if (!hr.ok) continue;
        const hash = String(await hr.text()).trim(); if (!/^[0-9a-f]{64}$/.test(hash)) continue;
        const br = await f(base + '/block/' + hash); if (!br.ok) continue;
        const b: any = await br.json();
        res = { height: a.height!, ok: String(b.merkle_root || '').toLowerCase() === want, time: Number(b.timestamp || 0) * 1000, source: base.split('/')[2] };
        break;
      } catch {}
    }
    out.push(res);
  }
  return out;
}
