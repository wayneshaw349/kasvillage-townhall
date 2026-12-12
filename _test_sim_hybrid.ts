// KV_ADDR_PROOF + hybrid-aware KV_TX_SIM.  run: npx -y tsx _test_sim_hybrid.ts
import { schnorr, secp256k1 } from '@noble/curves/secp256k1';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils';

(globalThis as any).__DEV__ = false;
const mem = new Map<string, string>();
const AS = { getItem: async (k: string) => (mem.has(k) ? mem.get(k)! : null), setItem: async (k: string, v: string) => { mem.set(k, v); }, removeItem: async (k: string) => { mem.delete(k); } };
const Module = require('module');
const _orig = Module._resolveFilename;
const _load = Module._load;
Module._load = function (request: string, ...args: any[]) {
  if (request === '@react-native-async-storage/async-storage') return { __esModule: true, default: AS, ...AS };
  return _load.call(this, request, ...args);
};
Module._resolveFilename = function (request: string, ...args: any[]) {
  if (request === 'expo-secure-store' || request === 'expo-crypto' || request === 'react-native') return _orig.call(this, './_test_stubs/' + request + '.js', ...args);
  if (/^expo-/.test(request)) return _orig.call(this, './_test_stubs/generic.js', ...args);
  return _orig.call(this, request, ...args);
};
const SS = require('expo-secure-store');
const HL = require('./kv_home_lane');
const SIM = require('./tx_preview');
const { kaspaAddressFromXOnly } = require('./wallet_registration_v2');

let pass = 0, fail = 0;
const ok = (n: string, c: boolean, x = '') => { if (c) { pass++; console.log('  ok  ' + n); } else { fail++; console.log('  FAIL ' + n + (x ? ' - ' + x : '')); } };

(async () => {
  const idPriv = bytesToHex((secp256k1 as any).utils.randomPrivateKey());
  const idX = bytesToHex(schnorr.getPublicKey(hexToBytes(idPriv)));
  const idAddr = kaspaAddressFromXOnly(hexToBytes(idX), 'kaspa');
  await SS.setItemAsync('kv_private_key', idPriv);
  await SS.setItemAsync('kv_home_counter', '1');
  await SS.setItemAsync('kv_home_set', '[]');
  const recv = await HL.kvRecvAddress('mainnet');
  const home0 = HL.deriveLaneKey(idPriv, 'home', 0, 'mainnet').address;
  (globalThis as any).fetch = async () => ({ ok: false, json: async () => ({}) }); // no network in the sim checks

  console.log('1. owner proof');
  const proof = await HL.kvSignAddrProof(recv);
  ok('proof format', /^KVHA1\|kaspa:p[a-z0-9]+\|[0-9a-f]{64}\|[0-9a-f]{128}$/.test(proof));
  const share = 'My Kaspa address: ' + recv + '\n\nKasVillage owner proof (paste this whole message into Send):\n' + proof;
  const pf = HL.kvParseAddrProof(share);
  ok('parses from the whole share message', !!pf && pf.address === recv);
  ok('resolves the OWNER\'s public address', !!pf && pf.publicAddress === idAddr);
  const other = (secp256k1 as any).utils.randomPrivateKey();
  const otherX = bytesToHex(schnorr.getPublicKey(other));
  const forged = proof.replace(idX, otherX);
  ok('swapped owner key -> rejected', HL.kvParseAddrProof(forged) === null);
  const attacker = 'kaspa:pqattackerattackerattackerattackerattackerattackerattacke';
  ok('swapped address -> rejected', HL.kvParseAddrProof(proof.replace(recv, attacker)) === null);
  const sig = proof.split('|')[3];
  ok('tampered signature -> rejected', HL.kvParseAddrProof(proof.replace(sig, sig.slice(0, -2) + (sig.endsWith('00') ? '11' : '00'))) === null);
  ok('plain text -> null', HL.kvParseAddrProof('hello kaspa:p123') === null);

  console.log('2. "is this me?" across public + hidden');
  ok('public identity is mine', await HL.kvIsMyWalletAddr(idAddr));
  ok('receive address is mine', await HL.kvIsMyWalletAddr(recv));
  ok('change home is mine', await HL.kvIsMyWalletAddr(home0));
  ok('stranger is not', !(await HL.kvIsMyWalletAddr(kaspaAddressFromXOnly(hexToBytes(otherX), 'kaspa'))));

  console.log('3. simulation lines');
  const base = { requester: 'You - Send KAS', from: idAddr, amountSompi: 500_000_000n, changeSompi: 7_500_000_000n, feeSompi: 230_000n, walletSompi: 10_000_000_000n, payloadHex: '', inputs: 3, prepareOnly: false };
  let r = await SIM.simulate({ ...base, to: recv, selfOwned: true, hiddenInputs: 1, changeHidden: true });
  ok('send to own hidden address = "yourself", no stranger warnings', r.lines.some((l: string) => /→ yourself/.test(l)) && r.amber.length === 0 && r.red.length === 0, JSON.stringify(r.amber));
  ok('shows public vs hidden coins', r.lines.some((l: string) => /2 public, 1 hidden/.test(l)));
  ok('shows change goes to a fresh hidden address', r.lines.some((l: string) => /fresh hidden address/.test(l)));
  const strangerHidden = 'kaspa:pzstrangerhiddenaddressstrangerhiddenaddressstrangerhid';
  r = await SIM.simulate({ ...base, to: strangerHidden });
  ok('unproven hidden recipient -> amber explains the blind spot', r.amber.some((a: string) => /Hidden address/.test(a)));
  await SIM.rememberAddrProof(strangerHidden, kaspaAddressFromXOnly(hexToBytes(otherX), 'kaspa'));
  r = await SIM.simulate({ ...base, to: strangerHidden });
  ok('proven hidden recipient -> owner shown, blind-spot warning gone', r.lines.some((l: string) => /Owner proven/.test(l)) && !r.amber.some((a: string) => /Hidden address/.test(a)));
  r = await SIM.simulate({ ...base, to: strangerHidden, payloadHex: '4b565031', refilledSompi: 250_000_000n });
  ok('public-proof refill is disclosed', r.lines.some((l: string) => /Paid from your public address.*2\.5 KAS moved/.test(l)));
  r = await SIM.simulate({ ...base, to: 'kaspa:pescrowescrowescrowescrowescrowescrowescrowescrowescrowe', prepareOnly: true });
  ok('escrow funding (prepared) gets no hidden-recipient nag', !r.amber.some((a: string) => /Hidden address/.test(a)));

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  if (fail) process.exit(1);
})();
