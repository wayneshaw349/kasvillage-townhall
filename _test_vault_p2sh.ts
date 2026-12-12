// FROST vault P2SH unit test - full two-nonce MuSig2 round against the hashed escrow.
// run: npx -y tsx _test_vault_p2sh.ts
import { secp256k1 } from '@noble/curves/secp256k1';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils';

(globalThis as any).__DEV__ = false;
const Module = require('module');
const _orig = Module._resolveFilename;
Module._resolveFilename = function (request: string, ...args: any[]) {
  if (request === 'expo-secure-store' || request === 'expo-crypto' || request === 'react-native') return _orig.call(this, './_test_stubs/' + request + '.js', ...args);
  if (/^expo-|^@react-native-async-storage/.test(request)) return _orig.call(this, './_test_stubs/generic.js', ...args);
  return _orig.call(this, request, ...args);
};
const F = require('./frost_qr_signer');
const { p2pkScript, p2shOfP2pk } = require('./canonical_agreement_steps');
const { sqP2shAddress, sqP2shScript } = require('./kv_savings_core');
const { kvAddressValid } = require('./kaspa_rest_tx');

let pass = 0, fail = 0;
const ok = (n: string, c: boolean, x = '') => { if (c) { pass++; console.log('  ok  ' + n); } else { fail++; console.log('  FAIL ' + n + (x ? ' - ' + x : '')); } };

const phonePriv = bytesToHex((secp256k1 as any).utils.randomPrivateKey());
const phonePub = bytesToHex(secp256k1.getPublicKey(hexToBytes(phonePriv), true));
const paperPriv = bytesToHex((secp256k1 as any).utils.randomPrivateKey());
const paperPub = bytesToHex(secp256k1.getPublicKey(hexToBytes(paperPriv), true));
const vid = 'VLT_test_0001';

console.log('1. derivation');
const v2 = F.deriveVault({ vaultId: vid, myPubkey: phonePub, cosignerPubkey: paperPub, network: 'mainnet', p2sh: true });
const v1 = F.deriveVault({ vaultId: vid, myPubkey: phonePub, cosignerPubkey: paperPub, network: 'mainnet' });
ok('same aggregate key both forms', v1.aggXOnly === v2.aggXOnly);
ok('v2 escrow is the hashed script', v2.p2sh === true && v2.escrowScript === sqP2shScript(v2.aggXOnly) && v2.escrowScript === p2shOfP2pk(v2.aggXOnly));
ok('v2 address is the hashed address + valid', v2.address === sqP2shAddress(v2.aggXOnly, 'mainnet') && kvAddressValid(v2.address));
ok('v1 unchanged (pure P2PK)', !v1.p2sh && v1.escrowScript === p2pkScript(v1.aggXOnly) && v1.address !== v2.address);

console.log('2. setup QR versioning');
const q2 = F.makeVaultSetupQR({ pubkey: phonePub, vaultId: vid, network: 'mainnet' });
const q1 = F.makeVaultSetupQR({ pubkey: phonePub, vaultId: vid, network: 'mainnet', legacy: true });
ok('new QR is kvv_setup2 / pv 2', (F.parseVaultSetupQR(q2) || {}).pv === 2);
ok('legacy QR is kvv_setup / pv 1', (F.parseVaultSetupQR(q1) || {}).pv === 1 && JSON.parse(q1).type === 'kvv_setup');
ok('old-format payload still parses as pv 1', (F.parseVaultSetupQR(JSON.stringify({ type: 'kvv_setup', pubkey: phonePub, vaultId: vid, network: 'mainnet' })) || {}).pv === 1);

console.log('3. paper key QR versioning');
const pk2 = F.makePaperCosignKey(vid, 'mainnet', true);
ok('hashed-vault paper key is KVCK2', pk2.qr.startsWith('KVCK2|'));
const pub2 = F.paperQrPublic(pk2.qr);
ok('paperQrPublic reports p2sh', !('error' in pub2) && pub2.p2sh === true && pub2.pubkey === pk2.pubkey);
const rest = F.restorePaperVault(pk2.qr, phonePub);
ok('restore re-derives the hashed vault', !('error' in rest) && rest.vault.p2sh === true && rest.vault.escrowScript.startsWith('aa20'));
ok('old KVCK1 restores un-hashed', (() => { const o = F.restorePaperVault('KVCK1|' + vid + '|mainnet|' + paperPriv, phonePub); return !('error' in o) && !o.vault.p2sh; })());

console.log('4. full two-nonce spend round against the hashed escrow');
function round(vault: any, label: string, expectSigLen: number) {
  const KAS = 100_000_000n;
  const utxos = [{ txId: 'ab'.repeat(32), index: 0, amount: (5n * KAS).toString(), scriptPubKey: vault.escrowScript }];
  const recip = p2pkScript(bytesToHex(secp256k1.getPublicKey(hexToBytes(bytesToHex((secp256k1 as any).utils.randomPrivateKey())), true).slice(1)));
  const b = F.vaultBuildSpendTemplate({ vault, privateKeyHex: phonePriv, utxos, recipientScript: recip, amountSompi: 2n * KAS });
  if ('error' in b) { ok(label + ': build', false, b.error); return; }
  ok(label + ': change returns to the vault escrow', b.template.o.length === 2 && b.template.o[1].s === vault.escrowScript);
  const cosignerView = { ...vault, myPubkey: vault.cosignerPubkey, cosignerPubkey: vault.myPubkey };
  const ver = F.vaultVerifySpendTemplate(b.template, cosignerView);
  ok(label + ': cosigner verify passes', ver.valid === true, ver.error);
  const co = F.paperCosignTemplate(vault, paperPriv, b.template);
  if ('error' in co) { ok(label + ': cosign', false, co.error); return; }
  const agg = F.vaultAggregate({ nonces: b.nonces, vault, template: b.template, cosignerResponse: co.response });
  if ('error' in agg) { ok(label + ': aggregate+BIP340', false, agg.error); return; }
  ok(label + ': aggregate + BIP340 verified', Array.isArray(agg.signatures) && agg.signatures.length === 1);
  const sigScript = (agg.txBody as any).transaction.inputs[0].signatureScript as string;
  ok(label + ': signature script form', sigScript.length === expectSigLen && sigScript.startsWith('41') , 'len=' + sigScript.length);
  if (vault.p2sh) ok(label + ': reveals the aggregate-key script', sigScript.endsWith('22' + p2pkScript(vault.aggXOnly)));
}
round(v2, 'hashed (v2)', 202);
round(v1, 'plain (v1)', 132);

console.log('5. tampered template refused');
{
  const KAS = 100_000_000n;
  const utxos = [{ txId: 'cd'.repeat(32), index: 0, amount: (5n * KAS).toString(), scriptPubKey: v2.escrowScript }];
  const recip = p2pkScript('11'.repeat(32));
  const b = F.vaultBuildSpendTemplate({ vault: v2, privateKeyHex: phonePriv, utxos, recipientScript: recip, amountSompi: 2n * KAS });
  if (!('error' in b)) {
    const evil = JSON.parse(JSON.stringify(b.template));
    evil.o[1].s = 'aa20' + 'ee'.repeat(32) + '87'; // change redirected to a FOREIGN hashed script
    const ver = F.vaultVerifySpendTemplate(evil, { ...v2, myPubkey: v2.cosignerPubkey, cosignerPubkey: v2.myPubkey });
    ok('foreign hashed change output refused', ver.valid === false);
  } else ok('build for tamper test', false, (b as any).error);
}

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
