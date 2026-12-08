// KV_KEY_CARDS unit test - QR backup cards that carry the wallet key itself.
// Born from Wayne's W2 wallet: its stored 12 words derive OTHER addresses
// (recipe drift), so word-based cards were decoys. run: npx -y tsx _test_key_cards.ts
import { secp256k1 } from '@noble/curves/secp256k1';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils';

(globalThis as any).__DEV__ = false;
const mem = new Map<string, string>();
const AS = { getItem: async (k: string) => (mem.has(k) ? mem.get(k)! : null), setItem: async (k: string, v: string) => { mem.set(k, v); }, removeItem: async (k: string) => { mem.delete(k); } };
const Module = require('module');
const _load = Module._load;
Module._load = function (request: string, ...args: any[]) {
  if (request === '@react-native-async-storage/async-storage') return { __esModule: true, default: AS, ...AS };
  return _load.call(this, request, ...args);
};
const _orig = Module._resolveFilename;
Module._resolveFilename = function (request: string, ...args: any[]) {
  if (request === 'expo-secure-store' || request === 'expo-crypto' || request === 'react-native') return _orig.call(this, './_test_stubs/' + request + '.js', ...args);
  if (/^expo-|^@react-native-async-storage/.test(request)) return _orig.call(this, './_test_stubs/generic.js', ...args);
  return _orig.call(this, request, ...args);
};
const SS = require('expo-secure-store');
const VG = require('./vault_generator');

let pass = 0, fail = 0;
const ok = (n: string, c: boolean, x = '') => { if (c) { pass++; console.log('  ok  ' + n); } else { fail++; console.log('  FAIL ' + n + (x ? ' - ' + x : '')); } };

(async () => {
  const priv = bytesToHex((secp256k1 as any).utils.randomPrivateKey());
  const pub = bytesToHex(secp256k1.getPublicKey(hexToBytes(priv), true));

  console.log('1. key-bound cards: split + recover round trip');
  const b = VG.createKeyBoundBackup(priv, pub, 4);
  ok('4 wires, 2-of-4, binding tag present', b.wires.length === 4 && b.threshold === 2 && /^[0-9a-f]{16}$/.test(b.bindingHex));
  const r2 = await VG.recoverAndVerify([b.wires[1], b.wires[3]], 'mainnet');
  ok('any 2 cards recover the KEY payload', r2.mnemonic === 'KVPK1|' + priv && r2.privateKeyHex === priv && r2.publicKeyHex === pub);
  ok('address derived from the key (kaspa:q...)', r2.kaspaAddress.startsWith('kaspa:q') && require('./kaspa_rest_tx').kvAddressValid(r2.kaspaAddress));
  const r3 = await VG.recoverAndVerify([b.wires[0], b.wires[2]], 'mainnet');
  ok('a different pair recovers the same wallet', r3.kaspaAddress === r2.kaspaAddress);

  console.log('2. refusals');
  let threw = '';
  try { VG.createKeyBoundBackup(priv, '02' + 'ab'.repeat(32), 4); } catch (e: any) { threw = String(e.message); }
  ok('key not matching the claimed pubkey refused at split', /does not match/.test(threw));
  threw = '';
  try { VG.createKeyBoundBackup('zz'.repeat(32), pub, 4); } catch (e: any) { threw = String(e.message); }
  ok('non-hex key refused', threw.length > 0);
  threw = '';
  try { await VG.recoverAndVerify([b.wires[0]], 'mainnet'); } catch (e: any) { threw = String(e.message); }
  ok('one card alone cannot recover', threw.length > 0);

  console.log('3. mnemonic cards unchanged beside key cards');
  const mn = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
  const w = await VG.deriveWallet(mn, 'mainnet');
  const mb = VG.createIdentityBoundBackup(mn, w.publicKeyHex, 4);
  const mr = await VG.recoverAndVerify([mb.wires[0], mb.wires[1]], 'mainnet');
  ok('word cards still recover by derivation', mr.mnemonic === mn && mr.kaspaAddress === w.kaspaAddress);
  ok('a mnemonic can never be mistaken for a key payload', !mn.startsWith('KVPK1|'));

  console.log('4. savings gate: key cards count as a real backup');
  const SQ = require('./kv_savings_qr');
  await SS.setItemAsync('kv_private_key', priv);
  await SS.setItemAsync('kv_kaspa_address', r2.kaspaAddress);
  await SS.setItemAsync('kaspa_address', r2.kaspaAddress);
  await SS.setItemAsync('kaspa_network', 'mainnet');
  const before = await SQ.sqHotBackupCheck();
  ok('no backup at all -> gate blocks with card guidance', /QR Backup Cards/.test(before));
  await SS.setItemAsync('kv_mnemonic', mn); // WRONG words for this wallet (the W2 situation)
  const wrongWords = await SQ.sqHotBackupCheck();
  ok('decoy words -> gate still blocks, points at key cards', /does not restore/.test(wrongWords) && /key itself/.test(wrongWords));
  await SS.setItemAsync('kv_key_cards_addr', r2.kaspaAddress);
  ok('key cards made for this wallet -> gate opens', (await SQ.sqHotBackupCheck()) === '');
  await SS.setItemAsync('kv_key_cards_addr', 'kaspa:qqqother');
  ok('key cards for a DIFFERENT wallet never open the gate', (await SQ.sqHotBackupCheck()) !== '');

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
