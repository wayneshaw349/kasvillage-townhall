// _test_ots.ts - KV_OTS: OpenTimestamps encode/parse/stamp/upgrade.
// Real vectors: opentimestamps-client/examples (hello-world.txt.ots is the
// canonical Bitcoin block 358391 stamp).
const Module = require('module');
const _load = Module._load;
Module._load = function (request: string, ...args: any[]) { if (request === 'expo/fetch') return {}; return _load.call(this, request, ...args); };
const fs = require('fs');
const O = require('./kv_ots');
const { sha256 } = require('@noble/hashes/sha256');
const { bytesToHex, hexToBytes } = require('@noble/hashes/utils');
const V = JSON.parse(fs.readFileSync(require('path').resolve('_vec_ots.json'), 'utf8'));
let pass = 0, fail = 0;
const ok = (n: string, c: boolean, x = '') => { if (c) { pass++; console.log('  ok  ' + n); } else { fail++; console.log('  FAIL ' + n + (x ? ' - ' + x : '')); } };

(async () => {
  console.log('1. real .ots files');
  for (const [f, v] of Object.entries<any>(V)) {
    const { digest, root } = O.otsParseFile(hexToBytes(v.ots));
    ok(f + ' round-trips byte-exact', bytesToHex(O.otsSerializeFile(digest, root)) === v.ots);
    ok(f + ' covers its file', O.kvOtsInfo(v.ots, hexToBytes(v.msg)).coversMessage === true);
  }
  const hw = O.kvOtsInfo(V['hello-world.txt'].ots);
  ok('hello-world is Bitcoin block 358391', JSON.stringify(hw.bitcoin) === '[358391]' && hw.pending.length === 0);
  ok('two-calendars is pending at two calendars', O.kvOtsInfo(V['two-calendars.txt'].ots).pending.length === 2);
  ok('wrong message is not covered', O.kvOtsInfo(V['hello-world.txt'].ots, new TextEncoder().encode('nope')).coversMessage === false);
  ok('garbage is refused, not thrown', O.kvOtsInfo('00112233').error !== undefined);

  console.log('2. stamp against mocked calendars (one down)');
  const W = (parts: number[][]) => Uint8Array.from(parts.flat());
  const vb = (b: Uint8Array) => [b.length, ...b];
  const pendingAtt = (uri: string) => { const u = new TextEncoder().encode(uri); return [0x00, ...hexToBytes('83dfe30d2ef90c8e'), ...vb(Uint8Array.from([u.length, ...u]))]; };
  const calResp = (uri: string, nonce: number) => W([[0xf1], vb(new Uint8Array(16).fill(nonce)), [0x08], [0xf0], vb(new Uint8Array(8).fill(nonce + 1)), [0x08], pendingAtt(uri)]);
  const calls: string[] = [];
  (globalThis as any).fetch = async (url: string, opts: any) => {
    calls.push(url);
    if (url.includes('b.pool')) return { ok: false, status: 503 } as any;
    if (url.endsWith('/digest')) { const n = url.includes('a.pool.open') ? 1 : url.includes('eternity') ? 3 : 5; return { ok: true, arrayBuffer: async () => calResp(url.replace('/digest', ''), n).buffer } as any; }
    return { ok: false, status: 404 } as any;
  };
  const msg = new TextEncoder().encode('KVPF1|aa|bb|cc');
  const st = await O.kvOtsStamp(msg);
  ok('3 of 4 calendars answered', st.calendars === 3 && !!st.otsHex, JSON.stringify(st));
  const inf = O.kvOtsInfo(st.otsHex, msg);
  ok('file covers the message, 3 pending, no bitcoin yet', inf.coversMessage === true && inf.pending.length === 3 && inf.bitcoin.length === 0);
  ok('stamp posts the sha256 digest', calls.filter((c) => c.endsWith('/digest')).length === 4);
  const { digest: d2, root: r2 } = O.otsParseFile(hexToBytes(st.otsHex));
  ok('merged file round-trips', bytesToHex(O.otsSerializeFile(d2, r2)) === st.otsHex);

  console.log('3. upgrade: a calendar returns the Bitcoin path');
  const atts = O.otsAttestations(r2).filter((a: any) => a.kind === 'pending');
  const target = atts.find((a: any) => a.uri.includes('a.pool.open'));
  const btcAtt = (h: number) => [0x00, ...hexToBytes('0588960d73d71901'), ...vb(Uint8Array.from([(h & 0x7f) | 0x80, h >> 7]))];
  const upResp = W([[0xf0], vb(new Uint8Array(32).fill(9)), [0x08], btcAtt(12345)]);
  (globalThis as any).fetch = async (url: string) => {
    if (url === target.uri + '/timestamp/' + target.commitment) return { ok: true, arrayBuffer: async () => upResp.buffer } as any;
    return { ok: false, status: 404 } as any;
  };
  const up = await O.kvOtsUpgrade(st.otsHex);
  ok('bitcoin attestation spliced in', up.changed === true && JSON.stringify(up.bitcoin) === '[12345]', JSON.stringify(up));
  ok('pending markers dropped once confirmed', up.pending === 0);
  ok('upgraded file still covers the message', O.kvOtsInfo(up.otsHex, msg).coversMessage === true);
  ok('upgrade does not touch the input file', O.kvOtsInfo(st.otsHex, msg).pending.length === 3);
  (globalThis as any).fetch = async () => ({ ok: false, status: 404 });
  const still = await O.kvOtsUpgrade(st.otsHex);
  ok('calendar not ready -> unchanged, still pending', still.changed === false && still.pending === 3);

  console.log('4. Bitcoin check against an explorer');
  const hwAtt = O.otsAttestations(O.otsParseFile(hexToBytes(V['hello-world.txt'].ots)).root).find((a: any) => a.kind === 'bitcoin');
  const rootDisp = hwAtt.commitment.match(/../g).reverse().join('');
  (globalThis as any).fetch = async (url: string) => {
    if (url.endsWith('/block-height/358391')) return { ok: true, text: async () => 'ab'.repeat(32) } as any;
    if (url.includes('/block/')) return { ok: true, json: async () => ({ merkle_root: rootDisp, timestamp: 1432827678 }) } as any;
    return { ok: false } as any;
  };
  const cb = await O.kvOtsCheckBitcoin(V['hello-world.txt'].ots);
  ok('hello-world matches the explorer merkle root', cb.length === 1 && cb[0].ok === true && cb[0].source === 'mempool.space');
  (globalThis as any).fetch = async (url: string) => {
    if (url.includes('/block-height/')) return { ok: true, text: async () => 'ab'.repeat(32) } as any;
    if (url.includes('/block/')) return { ok: true, json: async () => ({ merkle_root: '00'.repeat(32) }) } as any;
    return { ok: false } as any;
  };
  ok('a mismatching root is reported false', (await O.kvOtsCheckBitcoin(V['hello-world.txt'].ots))[0].ok === false);
  (globalThis as any).fetch = async () => { throw new Error('offline'); };
  ok('offline -> unknown (null), not false', (await O.kvOtsCheckBitcoin(V['hello-world.txt'].ots))[0].ok === null);

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  if (fail) process.exit(1);
})();
