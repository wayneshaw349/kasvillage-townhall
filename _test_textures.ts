const T = require('./kv_textures'); const crypto = require('crypto');
let pass = 0, fail = 0; const ok = (c: any, m: string) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };
const bytes = new Uint8Array(Buffer.from('89504e470d0a1a0a' + 'ab'.repeat(500), 'hex'));
const sha = crypto.createHash('sha256').update(bytes).digest('hex');
const e = { sha256: sha, kind: 'png', bytes: bytes.length, source: 'x', license: 'CC0' };
ok(T.kvTextureCheck(e, bytes).ok, 'exact file accepted');
const bad = bytes.slice(); bad[20] ^= 1;
ok(!T.kvTextureCheck(e, bad).ok, 'one changed byte refused');
ok(!T.kvTextureCheck(undefined, bytes).ok, 'unknown texture refused');
ok(!T.kvTextureCheck({ ...e, sha256: 'nope' }, bytes).ok, 'entry without fingerprint refused');
ok(!T.kvTextureCheck(e, new Uint8Array(T.KV_TEXTURE_MAX_BYTES + 1)).ok, 'oversize refused');
(async () => {
  let threw = ''; try { await T.kvTexture('not_listed', {}); } catch (x: any) { threw = String(x.message); }
  ok(/not on the approved list/.test(threw), 'kvTexture refuses unlisted id');
  (globalThis as any).fetch = async () => ({ ok: true, arrayBuffer: async () => bad.buffer });
  threw = ''; try { await T.kvTexture('t', { t: e }); } catch (x: any) { threw = String(x.message); }
  ok(/fingerprint mismatch/.test(threw), 'tampered relay file refused end to end');
  (globalThis as any).fetch = async () => ({ ok: true, arrayBuffer: async () => bytes.slice().buffer });
  const uri = await T.kvTexture('t', { t: e });
  ok(uri.startsWith('data:image/png;base64,'), 'good file returns data URI');
  console.log(`textures: ${pass} passed, ${fail} failed`); if (fail) process.exit(1);
})();
