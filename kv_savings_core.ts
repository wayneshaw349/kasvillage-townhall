// ============================================================================
// kv_savings_core.ts — KV_SAVINGS_QR pure logic (no storage, no network, no UI)
// ============================================================================
// Savings QR: a throwaway key receives a deposit from the hot wallet, pre-signs
// one transaction per coin that pays ONLY the hot wallet, the QRs are printed,
// and the key is deleted. Afterwards no key exists: each printed QR is the only
// way to move its coin, and it can only move it to the hot wallet.
//
// QR text (one coin):
//   KVSQ1|<net>|<coinXonly>|<coinTxId>|<coinIndex>|<coinSompi>|<outSompi>|<hotXonly>|<sig>
// Everything in it is public except that it is a finished, signed spend.
// The signature is checked on the phone before anything is broadcast.
//
// KVSQ2 (quantum-hardened): same 9 fields, prefix KVSQ2. Each slip has its OWN
// throwaway key, and its coin sits at a HASHED (P2SH) address: the chain shows
// only blake2b-256 of the script, never the public key, until the moment the
// slip is spent - and the spend can only pay the hot wallet. KVSQ1 slips keep
// working unchanged.
// ============================================================================

import { schnorr, secp256k1 } from '@noble/curves/secp256k1';
import { blake2b } from '@noble/hashes/blake2b';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils';
import { computeSighash, computeTxId, storageMass } from './kaspa_rest_tx';

export type SqNet = 'mainnet' | 'testnet-10' | 'testnet-11';
export const SQ_PREFIX = 'KVSQ1';
export const SQ_FEE_RATE = 300n;          // sompi/gram = 3x the Toccata floor (100) so QRs still pass years later
export const SQ_MIN_COIN = 100_000_000n;  // 1 KAS per QR minimum (keeps KIP-9 storage mass low)
// KV_SQ_SHEET: batch deposits print 20 slips per page and verify by sweeping the camera over
// the sheet. The real ceiling is Kaspa's KIP-9 storage mass (see sqStorageMass): roughly
// 10 slips per KAS of slip size, so 100 slips need ~10-KAS slips. 100 = 5 sheets (+5 backup).
export const SQ_MAX_QRS = 100;
export const SQ_MAX_MASS = 90_000n;       // stay under the 100k standard limit
const SUBNET = '0000000000000000000000000000000000000000';
const SIG_SCRIPT_LEN = 66;                // push(65) + 64-byte schnorr sig + sighash type

export interface SqCoin { txId: string; index: number; amount: bigint; }
export interface SqQr {
  v: 1 | 2 | 3;                            // 1 = KVSQ1 (P2PK), 2 = KVSQ2 (hashed/P2SH), 3 = KVSQ3 (exit pays a hidden seed home)
  net: SqNet; coinXonly: string; coinTxId: string; coinIndex: number;
  coinSompi: bigint; outSompi: bigint; hotXonly: string; sig: string;
  homeIdx?: number;                        // KVSQ3: which seed 'sexit' index the exit pays (hotXonly holds that key's x-only)
}

const isHex = (s: string, n: number) => typeof s === 'string' && s.length === n && /^[0-9a-f]+$/.test(s);
export const p2pk = (xonlyHex: string) => '20' + xonlyHex + 'ac';

// --- KVSQ2: hashed (P2SH) scripts - the chain shows a hash, never the key ------
export const SQ_PREFIX2 = 'KVSQ2';
const SIG_SCRIPT_LEN2 = 101;               // push(65) sig+type + push(34) + 34-byte revealed script
/** The hidden script: a normal pay-to-key, revealed only at spend time. */
export const sqRedeem = (xonlyHex: string) => '20' + xonlyHex + 'ac';
/** On-chain script: OpBlake2b <blake2b-256 of the hidden script> OpEqual (rusty-kaspa standard.rs). */
export const sqP2shScript = (xonlyHex: string) =>
  'aa20' + bytesToHex(blake2b(hexToBytes(sqRedeem(xonlyHex)), { dkLen: 32 })) + '87';

const B32 = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
function conv8to5(bytes: number[]): number[] {
  let acc = 0, bits = 0; const out: number[] = [];
  for (const b of bytes) { acc = (acc << 8) | b; bits += 8; while (bits >= 5) { bits -= 5; out.push((acc >> bits) & 31); acc &= (1 << bits) - 1; } }
  if (bits > 0) out.push((acc << (5 - bits)) & 31);
  return out;
}
function polymod(values: number[]): bigint {
  let c = 1n;
  for (const v of values) {
    const c0 = c >> 35n; c = ((c & 0x07ffffffffn) << 5n) ^ BigInt(v);
    if (c0 & 1n) c ^= 0x98f2bc8e61n; if (c0 & 2n) c ^= 0x79b76d99e2n; if (c0 & 4n) c ^= 0xf33e5fb3c4n;
    if (c0 & 8n) c ^= 0xae2eabe2a8n; if (c0 & 16n) c ^= 0x1e4f43e470n;
  }
  return c;
}
/** Kaspa address of a KVSQ2 slip: version 8 (ScriptHash) + the 32-byte script hash. */
export function sqP2shAddress(xonlyHex: string, net: SqNet): string {
  const hrp = net.startsWith('testnet') ? 'kaspatest' : 'kaspa';
  const hash = sqP2shScript(xonlyHex).slice(4, 4 + 64);
  const p5 = conv8to5([8, ...Array.from(hexToBytes(hash))]);
  const cs = polymod([...Array.from(hrp).map((c) => c.charCodeAt(0) & 31), 0, ...p5, 0, 0, 0, 0, 0, 0, 0, 0]) ^ 1n;
  const csB: number[] = []; for (let i = 4; i >= 0; i--) csB.push(Number((cs >> BigInt(i * 8)) & 0xffn));
  return hrp + ':' + [...p5, ...conv8to5(csB)].map((d) => B32[d]).join('');
}

// --- mass / fee ---------------------------------------------------------------
function txBytes(nIn: number, nOut: number): bigint {
  // version 2 + in count 8 + per input (32+4+8+66+8) + out count 8 + per output (8+2+8+34)
  // + lockTime 8 + subnetwork 20 + gas 8 + payload hash 32 + payload len 8
  return BigInt(94 + nIn * (52 + SIG_SCRIPT_LEN) + nOut * 52);
}
function computeMassP2pk(nIn: number, nOut: number): bigint {
  return txBytes(nIn, nOut) + BigInt(nOut) * 36n * 10n + BigInt(nIn) * 1000n;
}
/** Fee for a P2PK tx with these input/output values (fee taken from the inputs). */
export function sqFee(inValues: bigint[], outValues: bigint[]): { fee: bigint; mass: bigint } {
  const c = computeMassP2pk(inValues.length, outValues.length);
  const s = storageMass(inValues, outValues);
  const t = 2n * txBytes(inValues.length, outValues.length);
  let mass = c; if (s > mass) mass = s; if (t > mass) mass = t;
  return { fee: mass * SQ_FEE_RATE, mass };
}
/** Fee of one exit (1 coin -> hot wallet). Depends only weakly on the amount. */
export function sqExitFee(coin: bigint): bigint {
  // iterate once: storage mass depends on the output value
  let f = sqFee([coin], [coin - 1_000_000n]).fee;
  f = sqFee([coin], [coin - f]).fee;
  return f;
}

// --- mass / fee (KVSQ2: longer signature scripts, 35-byte output scripts) -------
function txBytes2(nIn: number, nOut: number): bigint {
  return BigInt(94 + nIn * (52 + SIG_SCRIPT_LEN2) + nOut * 53);
}
function computeMass2(nIn: number, nOut: number): bigint {
  return txBytes2(nIn, nOut) + BigInt(nOut) * 360n + BigInt(nIn) * 1000n;
}
export function sqFee2(inValues: bigint[], outValues: bigint[]): { fee: bigint; mass: bigint } {
  const c = computeMass2(inValues.length, outValues.length);
  const s = storageMass(inValues, outValues);
  const t = 2n * txBytes2(inValues.length, outValues.length);
  let mass = c; if (s > mass) mass = s; if (t > mass) mass = t;
  return { fee: mass * SQ_FEE_RATE, mass };
}
export function sqExitFee2(coin: bigint): bigint {
  let f = sqFee2([coin], [coin - 1_000_000n]).fee;
  f = sqFee2([coin], [coin - f]).fee;
  return f;
}

// --- signing ------------------------------------------------------------------
function signP2pkTx(privHex: string, inputs: SqCoin[], outputs: { amount: bigint; xonly: string }[]) {
  const priv = hexToBytes(privHex);
  const xonly = bytesToHex(secp256k1.getPublicKey(priv, true).slice(1));
  const inScript = hexToBytes(p2pk(xonly));
  const ins = inputs.map((u) => ({ txId: hexToBytes(u.txId), index: u.index, sequence: 0n, sigOpCount: 1, scriptVersion: 0, scriptPubKey: inScript, value: u.amount }));
  const outs = outputs.map((o) => ({ value: o.amount, scriptVersion: 0, script: hexToBytes(p2pk(o.xonly)) }));
  const sigs: string[] = [];
  for (let i = 0; i < ins.length; i++) {
    const h = computeSighash(0, ins, outs, i, hexToBytes(SUBNET), 0n, 0n, true, new Uint8Array(0));
    sigs.push(bytesToHex(schnorr.sign(h, priv)));
  }
  priv.fill(0);
  const tx = {
    version: 0,
    inputs: inputs.map((u, i) => ({ previousOutpoint: { transactionId: u.txId, index: u.index }, signatureScript: '41' + sigs[i] + '01', sequence: '0', sigOpCount: 1 })),
    outputs: outputs.map((o) => ({ amount: o.amount.toString(), scriptPublicKey: { version: 0, scriptPublicKey: p2pk(o.xonly) } })),
    lockTime: '0', subnetworkId: SUBNET, gas: '0', payload: '',
  };
  const txId = computeTxId({
    version: 0,
    inputs: inputs.map((u) => ({ prevTxId: u.txId, prevIndex: u.index, sequence: 0n })),
    outputs: outputs.map((o) => ({ amount: o.amount, scriptVersion: 0, scriptHex: p2pk(o.xonly) })),
    lockTime: 0n, subnetworkId: SUBNET, gas: 0n, payloadHex: '',
  });
  return { tx, txId, sigs, xonly };
}

/** KVSQ2 signer: spends coins sitting at this key's HASHED address. The signature script
 *  reveals the hidden script (sig push, then script push) - exactly rusty-kaspa standard.rs. */
function signP2shTx(privHex: string, inputs: SqCoin[], outputs: { amount: bigint; scriptHex: string }[]) {
  const priv = hexToBytes(privHex);
  const xonly = bytesToHex(secp256k1.getPublicKey(priv, true).slice(1));
  const inScript = hexToBytes(sqP2shScript(xonly));
  const ins = inputs.map((u) => ({ txId: hexToBytes(u.txId), index: u.index, sequence: 0n, sigOpCount: 1, scriptVersion: 0, scriptPubKey: inScript, value: u.amount }));
  const outs = outputs.map((o) => ({ value: o.amount, scriptVersion: 0, script: hexToBytes(o.scriptHex) }));
  const sigs: string[] = [];
  for (let i = 0; i < ins.length; i++) {
    const h = computeSighash(0, ins, outs, i, hexToBytes(SUBNET), 0n, 0n, true, new Uint8Array(0));
    sigs.push(bytesToHex(schnorr.sign(h, priv)));
  }
  priv.fill(0);
  const sigScript = (s: string) => '41' + s + '01' + '22' + sqRedeem(xonly);
  const tx = {
    version: 0,
    inputs: inputs.map((u, i) => ({ previousOutpoint: { transactionId: u.txId, index: u.index }, signatureScript: sigScript(sigs[i]), sequence: '0', sigOpCount: 1 })),
    outputs: outputs.map((o) => ({ amount: o.amount.toString(), scriptPublicKey: { version: 0, scriptPublicKey: o.scriptHex } })),
    lockTime: '0', subnetworkId: SUBNET, gas: '0', payload: '',
  };
  const txId = computeTxId({
    version: 0,
    inputs: inputs.map((u) => ({ prevTxId: u.txId, prevIndex: u.index, sequence: 0n })),
    outputs: outputs.map((o) => ({ amount: o.amount, scriptVersion: 0, scriptHex: o.scriptHex })),
    lockTime: 0n, subnetworkId: SUBNET, gas: 0n, payloadHex: '',
  });
  return { tx, txId, sigs, xonly };
}

/** Plan the deposit: split the funded coins into n equal coins (or use the single coin as is). */
export function sqPlan(funded: SqCoin[], n: number): { error?: string; split?: { coinValues: bigint[]; fee: bigint }; coins?: bigint[] } {
  if (!Number.isInteger(n) || n < 1 || n > SQ_MAX_QRS) return { error: 'Choose 1 to ' + SQ_MAX_QRS + ' QRs.' };
  if (!funded.length) return { error: 'The deposit has not arrived yet.' };
  const total = funded.reduce((a, c) => a + c.amount, 0n);
  if (n === 1 && funded.length === 1) {
    if (total < SQ_MIN_COIN) return { error: 'Each QR must hold at least 1 KAS.' };
    return { coins: [total] };
  }
  // split: guess fee, size coins, recompute until stable
  let fee = 0n; let vals: bigint[] = [];
  for (let k = 0; k < 4; k++) {
    const each = (total - fee) / BigInt(n);
    vals = Array.from({ length: n }, (_, i) => (i === n - 1 ? total - fee - each * BigInt(n - 1) : each));
    const f = sqFee(funded.map((c) => c.amount), vals);
    if (f.mass > SQ_MAX_MASS) return { error: storageMass(funded.map((c) => c.amount), vals) > SQ_MAX_MASS
      ? 'Too many small slips for the network (KIP-9): bigger slips allow more - about 10 slips per KAS of slip size.'
      : 'Too many QRs for this amount - use fewer QRs or a larger deposit.' };
    if (f.fee <= fee) break;
    fee = f.fee;
  }
  if (vals.some((v) => v < SQ_MIN_COIN)) return { error: 'Each QR must hold at least 1 KAS - use fewer QRs or a larger deposit.' };
  return { split: { coinValues: vals, fee }, coins: vals };
}

// KIP-9 storage mass - the node-faithful implementation lives in kaspa_rest_tx (sqFee/sqFee2
// already include it, so the fee loop has always refused over-mass splits). Re-exported for
// callers and tests that reason about batch limits.
export const sqStorageMass = storageMass;

/** Largest slip count this deposit can be split into (mass + 1-KAS minimum), for the UI. */
export function sqMaxSlips(depositSompi: bigint): number {
  let best = 0;
  for (let n = 1; n <= SQ_MAX_QRS; n++) { if (sqPrecheck2(depositSompi, n) === '') best = n; else if (best > 0) break; }
  return best;
}

/** KV_SAVINGS_QR pre-check before any coin moves: plan the typed deposit as ONE funded coin
 *  (how the hot wallet pays it) + every exit must clear the same minimum sqSignAll enforces. '' = ok. */
export function sqPrecheck(depositSompi: bigint, n: number): string {
  if (depositSompi <= 0n) return 'Enter an amount.';
  const plan = sqPlan([{ txId: '0'.repeat(64), index: 0, amount: depositSompi }], n);
  if (plan.error || !plan.coins) return plan.error || 'Plan failed';
  for (const c of plan.coins) { if (c < SQ_MIN_COIN) return 'Each QR must hold at least 1 KAS.'; if (c - sqExitFee(c) < SQ_MIN_COIN / 2n) return 'Coin too small after fee.'; }
  return '';
}

/** Sign the split (if any) and one exit per coin. Pure: returns everything to broadcast/print. */
export function sqSignAll(p: { privHex: string; net: SqNet; funded: SqCoin[]; n: number; hotXonly: string }):
  { error: string } | { splitTx: any | null; splitTxId: string | null; qrs: string[]; exits: { txId: string; outSompi: bigint; coin: SqCoin }[]; coinXonly: string } {
  if (!isHex(p.hotXonly, 64)) return { error: 'Hot wallet key is not a standard (Schnorr P2PK) address.' };
  const plan = sqPlan(p.funded, p.n);
  if (plan.error || !plan.coins) return { error: plan.error || 'Plan failed' };
  const coinXonly = bytesToHex(secp256k1.getPublicKey(hexToBytes(p.privHex), true).slice(1));
  let coins: SqCoin[]; let splitTx: any = null; let splitTxId: string | null = null;
  if (plan.split) {
    const s = signP2pkTx(p.privHex, p.funded, plan.split.coinValues.map((v) => ({ amount: v, xonly: coinXonly })));
    splitTx = s.tx; splitTxId = s.txId;
    coins = plan.split.coinValues.map((v, i) => ({ txId: s.txId, index: i, amount: v }));
  } else {
    coins = [p.funded[0]];
  }
  const qrs: string[] = []; const exits: { txId: string; outSompi: bigint; coin: SqCoin }[] = [];
  for (const c of coins) {
    const fee = sqExitFee(c.amount);
    const out = c.amount - fee;
    if (out < SQ_MIN_COIN / 2n) return { error: 'Coin too small after fee.' };
    const e = signP2pkTx(p.privHex, [c], [{ amount: out, xonly: p.hotXonly }]);
    qrs.push([SQ_PREFIX, p.net, coinXonly, c.txId, String(c.index), c.amount.toString(), out.toString(), p.hotXonly, e.sigs[0]].join('|'));
    exits.push({ txId: e.txId, outSompi: out, coin: c });
  }
  return { splitTx, splitTxId, qrs, exits, coinXonly };
}

// --- KVSQ2 plan / sign ----------------------------------------------------------
/** KVSQ2 always splits (even 1 QR): every slip coin must land at a FRESH hashed address. */
export function sqPlan2(funded: SqCoin[], n: number): { error?: string; coinValues?: bigint[]; fee?: bigint } {
  if (!Number.isInteger(n) || n < 1 || n > SQ_MAX_QRS) return { error: 'Choose 1 to ' + SQ_MAX_QRS + ' QRs.' };
  if (!funded.length) return { error: 'The deposit has not arrived yet.' };
  const total = funded.reduce((a, c) => a + c.amount, 0n);
  let fee = 0n; let vals: bigint[] = [];
  for (let k = 0; k < 4; k++) {
    const each = (total - fee) / BigInt(n);
    vals = Array.from({ length: n }, (_, i) => (i === n - 1 ? total - fee - each * BigInt(n - 1) : each));
    const f = sqFee2(funded.map((c) => c.amount), vals);
    if (f.mass > SQ_MAX_MASS) return { error: storageMass(funded.map((c) => c.amount), vals) > SQ_MAX_MASS
      ? 'Too many small slips for the network (KIP-9): bigger slips allow more - about 10 slips per KAS of slip size.'
      : 'Too many QRs for this amount - use fewer QRs or a larger deposit.' };
    if (f.fee <= fee) break;
    fee = f.fee;
  }
  if (vals.some((v) => v < SQ_MIN_COIN)) return { error: 'Each QR must hold at least 1 KAS - use fewer QRs or a larger deposit.' };
  return { coinValues: vals, fee };
}

/** KVSQ2 pre-check before any coin moves. '' = ok. */
export function sqPrecheck2(depositSompi: bigint, n: number): string {
  if (depositSompi <= 0n) return 'Enter an amount.';
  const plan = sqPlan2([{ txId: '0'.repeat(64), index: 0, amount: depositSompi }], n);
  if (plan.error || !plan.coinValues) return plan.error || 'Plan failed';
  for (const c of plan.coinValues) { if (c < SQ_MIN_COIN) return 'Each QR must hold at least 1 KAS.'; if (c - sqExitFee2(c) < SQ_MIN_COIN / 2n) return 'Coin too small after fee.'; }
  return '';
}

/** KVSQ2: split the hashed deposit into n coins, each at its OWN fresh key's hashed address,
 *  and pre-sign one exit per coin paying only the hot wallet. Pure - caller stores coinPrivs
 *  until the printed QRs are verified, then deletes them all. */
export function sqSignAllV2(p: { privHex: string; net: SqNet; funded: SqCoin[]; n: number; hotXonly: string }):
  { error: string } | { splitTx: any; splitTxId: string; qrs: string[]; exits: { txId: string; outSompi: bigint; coin: SqCoin }[]; coinPrivs: string[]; coinXonlys: string[]; coinAddrs: string[] } {
  if (!isHex(p.hotXonly, 64)) return { error: 'Hot wallet key is not a standard (Schnorr P2PK) address.' };
  const plan = sqPlan2(p.funded, p.n);
  if (plan.error || !plan.coinValues) return { error: plan.error || 'Plan failed' };
  // one fresh throwaway key per slip: a stolen slip exposes only its own coin, and only to the hot wallet
  const coinPrivs: string[] = [], coinXonlys: string[] = [], coinAddrs: string[] = [];
  for (let i = 0; i < plan.coinValues.length; i++) {
    const b = (secp256k1 as any).utils.randomPrivateKey() as Uint8Array;
    const hx = bytesToHex(b); b.fill(0);
    coinPrivs.push(hx);
    coinXonlys.push(bytesToHex(secp256k1.getPublicKey(hexToBytes(hx), true).slice(1)));
    coinAddrs.push(sqP2shAddress(coinXonlys[i], p.net));
  }
  const s = signP2shTx(p.privHex, p.funded, plan.coinValues.map((v, i) => ({ amount: v, scriptHex: sqP2shScript(coinXonlys[i]) })));
  const coins: SqCoin[] = plan.coinValues.map((v, i) => ({ txId: s.txId, index: i, amount: v }));
  const qrs: string[] = []; const exits: { txId: string; outSompi: bigint; coin: SqCoin }[] = [];
  for (let i = 0; i < coins.length; i++) {
    const c = coins[i];
    const fee = sqExitFee2(c.amount);
    const out = c.amount - fee;
    if (out < SQ_MIN_COIN / 2n) return { error: 'Coin too small after fee.' };
    const e = signP2shTx(coinPrivs[i], [c], [{ amount: out, scriptHex: p2pk(p.hotXonly) }]);
    qrs.push([SQ_PREFIX2, p.net, coinXonlys[i], c.txId, String(c.index), c.amount.toString(), out.toString(), p.hotXonly, e.sigs[0]].join('|'));
    exits.push({ txId: e.txId, outSompi: out, coin: c });
  }
  return { splitTx: s.tx, splitTxId: s.txId, qrs, exits, coinPrivs, coinXonlys, coinAddrs };
}

/** KVSQ3: like V2, but each slip's pre-signed exit pays the HASHED address of its own
 *  seed-derived 'sexit' home key (passed in - this module stays pure). Redeemed money never
 *  touches the exposed identity address, and the QR carries its home index so a restore
 *  knows exactly which addresses to check. */
export function sqSignAllV3(p: { privHex: string; net: SqNet; funded: SqCoin[]; n: number; dests: { xonly: string; idx: number }[] }):
  { error: string } | { splitTx: any; splitTxId: string; qrs: string[]; exits: { txId: string; outSompi: bigint; coin: SqCoin }[]; coinPrivs: string[]; coinXonlys: string[]; coinAddrs: string[] } {
  if (!Array.isArray(p.dests) || p.dests.length !== p.n) return { error: 'Exit homes do not match the slip count.' };
  for (const d of p.dests) if (!isHex(d.xonly, 64) || !Number.isInteger(d.idx) || d.idx < 0) return { error: 'Bad exit home.' };
  const plan = sqPlan2(p.funded, p.n);
  if (plan.error || !plan.coinValues) return { error: plan.error || 'Plan failed' };
  const coinPrivs: string[] = [], coinXonlys: string[] = [], coinAddrs: string[] = [];
  for (let i = 0; i < plan.coinValues.length; i++) {
    const b = (secp256k1 as any).utils.randomPrivateKey() as Uint8Array;
    const hx = bytesToHex(b); b.fill(0);
    coinPrivs.push(hx);
    coinXonlys.push(bytesToHex(secp256k1.getPublicKey(hexToBytes(hx), true).slice(1)));
    coinAddrs.push(sqP2shAddress(coinXonlys[i], p.net));
  }
  const s = signP2shTx(p.privHex, p.funded, plan.coinValues.map((v, i) => ({ amount: v, scriptHex: sqP2shScript(coinXonlys[i]) })));
  const coins: SqCoin[] = plan.coinValues.map((v, i) => ({ txId: s.txId, index: i, amount: v }));
  const qrs: string[] = []; const exits: { txId: string; outSompi: bigint; coin: SqCoin }[] = [];
  for (let i = 0; i < coins.length; i++) {
    const c = coins[i];
    const fee = sqExitFee2(c.amount);
    const out = c.amount - fee;
    if (out < SQ_MIN_COIN / 2n) return { error: 'Coin too small after fee.' };
    const e = signP2shTx(coinPrivs[i], [c], [{ amount: out, scriptHex: sqP2shScript(p.dests[i].xonly) }]);
    qrs.push(['KVSQ3', p.net, coinXonlys[i], c.txId, String(c.index), c.amount.toString(), out.toString(), p.dests[i].xonly, String(p.dests[i].idx), e.sigs[0]].join('|'));
    exits.push({ txId: e.txId, outSompi: out, coin: c });
  }
  return { splitTx: s.tx, splitTxId: s.txId, qrs, exits, coinPrivs, coinXonlys, coinAddrs };
}

/** Parse + verify a Savings QR's signature (no network). */
export function sqParse(raw: string): { error: string } | { qr: SqQr; tx: any; txId: string } {
  const parts = String(raw || '').trim().split('|');
  // KVSQ3 ('KVSQ3|...|homeIdx|sig', 10 fields): the exit pays the HASHED address of a seed-derived
  // 'sexit' home key - redeemed money lands hidden, never on the exposed identity address.
  const v: 1 | 2 | 3 = parts[0] === 'KVSQ3' ? 3 : parts[0] === SQ_PREFIX2 ? 2 : 1;
  if (v === 3 ? parts.length !== 10 : (parts.length !== 9 || (parts[0] !== SQ_PREFIX && parts[0] !== SQ_PREFIX2))) return { error: 'Not a KasVillage Savings QR.' };
  const [, net, coinXonly, coinTxId, idxS, coinS, outS, hotXonly] = parts;
  const sig = parts[v === 3 ? 9 : 8];
  const homeIdxS = v === 3 ? parts[8] : '';
  if (!['mainnet', 'testnet-10', 'testnet-11'].includes(net)) return { error: 'Unknown network in QR.' };
  if (!isHex(coinXonly, 64) || !isHex(coinTxId, 64) || !isHex(hotXonly, 64) || !isHex(sig, 128)) return { error: 'Damaged QR (bad field).' };
  if (!/^\d{1,4}$/.test(idxS) || !/^\d{1,19}$/.test(coinS) || !/^\d{1,19}$/.test(outS) || (v === 3 && !/^\d{1,6}$/.test(homeIdxS))) return { error: 'Damaged QR (bad number).' };
  const coinSompi = BigInt(coinS), outSompi = BigInt(outS), coinIndex = Number(idxS);
  if (outSompi <= 0n || outSompi >= coinSompi) return { error: 'Damaged QR (amounts).' };
  // v1 coins sit at the key itself; v2/v3 coins sit at the HASH of the hidden script
  const coinScript = v >= 2 ? sqP2shScript(coinXonly) : p2pk(coinXonly);
  const ins = [{ txId: hexToBytes(coinTxId), index: coinIndex, sequence: 0n, sigOpCount: 1, scriptVersion: 0, scriptPubKey: hexToBytes(coinScript), value: coinSompi }];
  const destScript = v === 3 ? sqP2shScript(hotXonly) : p2pk(hotXonly); // v3: pays the hidden home, not the exposed key
  const outs = [{ value: outSompi, scriptVersion: 0, script: hexToBytes(destScript) }];
  const h = computeSighash(0, ins, outs, 0, hexToBytes(SUBNET), 0n, 0n, true, new Uint8Array(0));
  let ok = false; try { ok = schnorr.verify(hexToBytes(sig), h, hexToBytes(coinXonly)); } catch { ok = false; }
  if (!ok) return { error: 'This QR\'s signature does not check out - it may be damaged or not genuine.' };
  const sigScript = v >= 2 ? '41' + sig + '01' + '22' + sqRedeem(coinXonly) : '41' + sig + '01';
  const tx = {
    version: 0,
    inputs: [{ previousOutpoint: { transactionId: coinTxId, index: coinIndex }, signatureScript: sigScript, sequence: '0', sigOpCount: 1 }],
    outputs: [{ amount: outSompi.toString(), scriptPublicKey: { version: 0, scriptPublicKey: destScript } }],
    lockTime: '0', subnetworkId: SUBNET, gas: '0', payload: '',
  };
  const txId = computeTxId({ version: 0, inputs: [{ prevTxId: coinTxId, prevIndex: coinIndex, sequence: 0n }], outputs: [{ amount: outSompi, scriptVersion: 0, scriptHex: destScript }], lockTime: 0n, subnetworkId: SUBNET, gas: 0n, payloadHex: '' });
  return { qr: { v, net: net as SqNet, coinXonly, coinTxId, coinIndex, coinSompi, outSompi, hotXonly, sig, ...(v === 3 ? { homeIdx: Number(homeIdxS) } : {}) }, tx, txId };
}

/** Sweep everything at the throwaway address back to the hot wallet (used to cancel before the key is forgotten). */
export function sqSignSweepBack(privHex: string, funded: SqCoin[], hotXonly: string, p2sh = false): { error: string } | { tx: any; txId: string } {
  if (!isHex(hotXonly, 64)) return { error: 'Destination is not a standard (Schnorr P2PK) address.' }; // KV_SAVINGS_QR: never sign to a bad script
  if (!funded.length) return { error: 'Nothing to return.' };
  const total = funded.reduce((a, c) => a + c.amount, 0n);
  const feeOf = p2sh ? sqFee2 : sqFee;
  let f = feeOf(funded.map((c) => c.amount), [total - 1_000_000n]);
  f = feeOf(funded.map((c) => c.amount), [total - f.fee]);
  const fee = f.fee;
  if (f.mass > SQ_MAX_MASS) return { error: 'Too many coins to move in one transaction.' };
  if (total - fee <= 0n) return { error: 'Too small to return.' };
  const s = p2sh ? signP2shTx(privHex, funded, [{ amount: total - fee, scriptHex: p2pk(hotXonly) }]) : signP2pkTx(privHex, funded, [{ amount: total - fee, xonly: hotXonly }]);
  return { tx: s.tx, txId: s.txId };
}

/** Kaspa P2PK address payload (x-only key) from an address string, or '' if not P2PK. */
export function sqXonlyFromAddress(address: string): string {
  const CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
  const i = String(address || '').indexOf(':'); if (i < 0) return '';
  const d: number[] = []; for (const ch of address.slice(i + 1)) { const v = CHARSET.indexOf(ch); if (v < 0) return ''; d.push(v); }
  const p5 = d.slice(0, d.length - 8);
  let bits = 0, acc = 0; const p8: number[] = [];
  for (const v of p5) { acc = (acc << 5) | v; bits += 5; while (bits >= 8) { bits -= 8; p8.push((acc >> bits) & 0xff); acc &= (1 << bits) - 1; } }
  if (p8.length !== 33 || p8[0] !== 0x00) return '';
  return bytesToHex(new Uint8Array(p8.slice(1)));
}

// --- KV_SAVINGS_QR verify helpers (pure) ----------------------------------------
/** Track which printed ORIGINALS were scanned back. Backup copies are the same string, so any copy counts for its QR. */
export function sqScanProgress(qrs: string[], scanned: number[] | undefined, raw: string): { error?: string; scanned: number[]; have: number; total: number; added: boolean } {
  const set = Array.from(new Set((scanned || []).filter((i) => Number.isInteger(i) && i >= 0 && i < qrs.length)));
  const idx = qrs.indexOf(String(raw || '').trim());
  if (idx < 0) return { error: 'That QR is not from this deposit. Scan the sheets you just printed.', scanned: set, have: set.length, total: qrs.length, added: false };
  const added = !set.includes(idx); if (added) set.push(idx);
  set.sort((a, b) => a - b);
  return { scanned: set, have: set.length, total: qrs.length, added };
}
/** Coins on chain at the throwaway address vs the coins the QRs cover: missing = not confirmed yet, extra = not covered. */
export function sqCoverage(on: SqCoin[], covered: { txId: string; index: number; amount: string }[]): { missing: number; extra: SqCoin[] } {
  const hit = (u: SqCoin, c: { txId: string; index: number; amount: string }) => u.txId === c.txId && u.index === c.index && u.amount.toString() === c.amount;
  return { missing: covered.filter((c) => !on.some((u) => hit(u, c))).length, extra: on.filter((u) => !covered.some((c) => hit(u, c))) };
}
