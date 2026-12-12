// node tools/add_texture.cjs <file> <id> <source-url> [license=CC0]
// Fingerprints a texture, copies it to ./textures/<sha256>.<ext> (for the relay), and
// prints the line to paste into KV_TEXTURES in kv_textures.ts.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const [file, id, source, license = 'CC0'] = process.argv.slice(2);
if (!file || !id || !source) { console.error('usage: node tools/add_texture.cjs <file> <id> <source-url> [CC0]'); process.exit(1); }
if (license !== 'CC0') { console.error('Only CC0 textures go in the library.'); process.exit(1); }
if (!/^[a-z0-9_]{2,40}$/.test(id)) { console.error('id: lowercase letters, digits, underscore'); process.exit(1); }
const buf = fs.readFileSync(file);
const magic = buf.slice(0, 12).toString('hex');
const kind = magic.startsWith('89504e47') ? 'png' : magic.startsWith('ffd8ff') ? 'jpg' : (buf.slice(0, 4).toString() === 'RIFF' && buf.slice(8, 12).toString() === 'WEBP') ? 'webp' : '';
if (!kind) { console.error('Not a PNG, JPEG or WebP file.'); process.exit(1); }
if (buf.length > 4 * 1024 * 1024) { console.error('Over 4 MB - resize it first (2048px is plenty on a phone).'); process.exit(1); }
const sha = crypto.createHash('sha256').update(buf).digest('hex');
fs.mkdirSync('textures', { recursive: true });
fs.copyFileSync(file, path.join('textures', sha + '.' + kind));
console.log('copied to textures/' + sha + '.' + kind + '  (put this folder next to the relay)');
console.log('\npaste into KV_TEXTURES:\n');
console.log("  '" + id + "': { sha256: '" + sha + "', kind: '" + kind + "', bytes: " + buf.length + ", source: '" + source.replace(/'/g, '') + "', license: 'CC0' },");
