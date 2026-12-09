// ============================================================================
// KV_HOME_LANE — the hot wallet's money moves behind hashes.
//
// The identity key keeps signing records, registration and agreements, but it
// stops ACCUMULATING money: the wallet's coins live across the classic identity
// address (a small working float — its pubkey is already public from
// registration, so a float there hides nothing less) and seed-derived lane
// addresses, every one of them hashed (kaspa:p..., KIP-22 P2SH).
//
// Lanes (per the post-quantum plan):
//   home — change from the wallet's own spends (fresh index when change > float)
//   recv — what the Receive screen shows; "fresh address" advances the counter
//
// Derivation is ONE-WAY from a root secret (sha256(root+tag+index), the store-
// slot recipe): a leaked lane key never reveals the root. Two generations:
//   gen 1 (legacy): root = the identity private key - one backup restores all,
//     but a future quantum crack of the PUBLIC identity key recovers that same
//     private key and with it every gen-1 lane.
//   gen 2 (KV_LANE_SEED): root = an independent random seed that never appears
//     on chain in any form - the identity pubkey stays your ID, the money
//     derives from something unrelated. Costs one extra backup: a printed seed
//     card, which must be SCANNED BACK from paper before gen 2 activates
//     (identity backup cards alone can NOT recover gen-2 coins).
// Counters and the possibly-funded set persist in SecureStore and are reserved
// BEFORE any broadcast (a failed send leaves a prunable gap, never a lost coin).
// ============================================================================
import * as SecureStore from 'expo-secure-store';
import { sha256 } from '@noble/hashes/sha256';
import { schnorr } from '@noble/curves/secp256k1';
import { bytesToHex, hexToBytes, utf8ToBytes } from '@noble/hashes/utils';

export type KvLane = 'home' | 'recv' | 'sexit';
const TAG: Record<KvLane, string> = { home: 'KV-HOME-V1', recv: 'KV-RECV-V1', sexit: 'KV-SQEXIT-V1' };
const K_SEXIT = 'kv_sexit_counter'; // KVSQ3: next unused slip-exit index (seed-rooted, always gen 2)
const K_HOME = 'kv_home_counter';   // next unused home (change) index (gen 2 adds '2')
const K_RECV = 'kv_recv_counter';   // CURRENT receive index (gen 2 adds '2')
const K_SET = 'kv_home_set';        // JSON [{l,i,t,f?,g?}] possibly-funded lane entries (g absent = gen 1)
const K_SEED = 'kv_lane_seed';      // KV_LANE_SEED: independent random root for gen-2 lanes
const K_SEED_OK = 'kv_lane_seed_ok';// '1' once the printed seed card scanned back from paper
export const KV_FLOAT_SOMPI = 200_000_000n; // change at or under 2 KAS returns to the identity float

export type KvGen = 1 | 2;
export interface KvLaneKey { privateKeyHex: string; xonlyPubkeyHex: string; address: string; spkHex: string; lane: KvLane; index: number; gen: KvGen; }
const _ck = (base: string, g: KvGen) => (g === 2 ? base + '2' : base); // counter key per generation

export function deriveLaneKey(rootHex: string, lane: KvLane, index: number, network: string, gen: KvGen = 1): KvLaneKey {
  const priv = sha256(utf8ToBytes(rootHex + TAG[lane] + String(index)));
  const privHex = bytesToHex(priv);
  const xonly = bytesToHex(schnorr.getPublicKey(priv));
  const SQ = require('./kv_savings_core');
  return { privateKeyHex: privHex, xonlyPubkeyHex: xonly, address: SQ.sqP2shAddress(xonly, network), spkHex: SQ.sqP2shScript(xonly), lane, index, gen };
}

/** Roots in use: gen 1 (identity) always; gen 2 (seed) once its card is verified. */
async function _roots(): Promise<null | { id: { privHex: string; xonly: string }; seed: string | null; active: KvGen }> {
  const id = await _identity();
  if (!id) return null;
  let seed: string | null = null;
  try {
    const sv = (await SecureStore.getItemAsync(K_SEED)) || '';
    if (/^[0-9a-f]{64}$/i.test(sv) && (await SecureStore.getItemAsync(K_SEED_OK)) === '1') seed = sv.toLowerCase();
  } catch {}
  return { id, seed, active: seed ? 2 : 1 };
}
const _rootOf = (R: { id: { privHex: string }; seed: string | null }, g: KvGen) => (g === 2 ? (R.seed as string) : R.id.privHex);
/** Derive a set entry with the root its generation calls for (gen-2 entry without a seed = null). */
function _entryKey(R: { id: { privHex: string }; seed: string | null }, e: { l: KvLane; i: number; g?: KvGen }, network: string): KvLaneKey | null {
  const g: KvGen = e.g === 2 ? 2 : 1;
  if (g === 2 && !R.seed) return null;
  return deriveLaneKey(_rootOf(R, g), e.l, e.i, network, g);
}

async function _int(key: string, dflt: number): Promise<number> {
  try { const v = await SecureStore.getItemAsync(key); const n = parseInt(String(v), 10); return Number.isFinite(n) && n >= 0 ? n : dflt; } catch { return dflt; }
}
async function _getSet(): Promise<Array<{ l: KvLane; i: number; t: number; f?: 1; g?: KvGen }>> {
  try { const v = await SecureStore.getItemAsync(K_SET); const a = JSON.parse(String(v || '[]')); return Array.isArray(a) ? a : []; } catch { return []; }
}
async function _putSet(a: Array<{ l: KvLane; i: number; t: number; f?: 1; g?: KvGen }>) {
  try { await SecureStore.setItemAsync(K_SET, JSON.stringify(a.slice(-60))); } catch {}
}

async function _identity(): Promise<{ privHex: string; xonly: string } | null> {
  try {
    const privHex = (await SecureStore.getItemAsync('kv_private_key')) || '';
    if (!/^[0-9a-f]{64}$/i.test(privHex)) return null;
    return { privHex, xonly: bytesToHex(schnorr.getPublicKey(hexToBytes(privHex))) };
  } catch { return null; }
}

/** The current receive address (hashed). advance=true rotates to a fresh one. */
export async function kvRecvAddress(network: string, advance: boolean = false): Promise<string | null> {
  const R = await _roots();
  if (!R) return null;
  const g = R.active; const root = _rootOf(R, g); const CK = _ck(K_RECV, g);
  let i = await _int(CK, 0);
  if (advance) {
    // AUDIT 2026-12-07: only move past an address that has actually been used. Tapping "Fresh"
    // on an unused address used to burn indices - 8+ taps opened a gap the restore scan
    // could skip, hiding later payments after a reinstall. An unused address IS fresh.
    let used = true;
    try {
      const base = network === 'mainnet' ? 'https://api.kaspa.org' : 'https://api-tn10.kaspa.org';
      const a = deriveLaneKey(root, 'recv', i, network, g).address;
      const r = await fetch(base + '/addresses/' + encodeURIComponent(a) + '/transactions-count');
      if (r.ok) { const j: any = await r.json(); used = Number(j && j.total) > 0; }
    } catch {}
    if (used) { i += 1; await SecureStore.setItemAsync(CK, String(i)); }
  }
  const set = await _getSet();
  if (!set.some((e) => e.l === 'recv' && e.i === i && (e.g === 2 ? 2 : 1) === g)) { set.push({ l: 'recv', i, t: Date.now(), ...(g === 2 ? { g: 2 as KvGen } : {}) }); await _putSet(set); }
  return deriveLaneKey(root, 'recv', i, network, g).address;
}

/**
 * AUDIT 2026-12-07: the next home (change) key WITHOUT consuming it. The sender peeks while
 * building, shows the simulation, and commits only once the user confirms - a cancelled
 * preview no longer burns an index (8+ cancels used to open a gap the restore scan skipped).
 */
export async function kvPeekChange(network: string): Promise<KvLaneKey | null> {
  const R = await _roots();
  if (!R) return null;
  return deriveLaneKey(_rootOf(R, R.active), 'home', await _int(_ck(K_HOME, R.active), 0), network, R.active);
}

/** Consume home index `index` (persist BEFORE broadcast). Never moves the counter backwards. */
export async function kvCommitChange(index: number): Promise<void> {
  const R = await _roots(); const g: KvGen = R ? R.active : 1; const CK = _ck(K_HOME, g);
  const cur = await _int(CK, 0);
  if (index + 1 > cur) await SecureStore.setItemAsync(CK, String(index + 1));
  const set = await _getSet();
  if (!set.some((e) => e.l === 'home' && e.i === index && (e.g === 2 ? 2 : 1) === g)) { set.push({ l: 'home', i: index, t: Date.now(), ...(g === 2 ? { g: 2 as KvGen } : {}) }); await _putSet(set); }
}

/** Reserve the next home (change) index immediately (peek + commit). */
export async function kvReserveChange(network: string): Promise<KvLaneKey | null> {
  const k = await kvPeekChange(network);
  if (k) await kvCommitChange(k.index);
  return k;
}

/**
 * Wallet-mode probe for sendKaspaViaRest: non-null ONLY when the hot wallet
 * itself is spending (sender address = the identity key's classic address and
 * the signing key IS the identity key). Store slots, savings slips and vaults
 * use their own keys and stay untouched.
 */
export async function kvWalletFor(senderAddress: string, privateKeyHex: string, network: string): Promise<null | {
  laneKeys: KvLaneKey[];
  addrSet: Set<string>;
  markFunded: (address: string) => Promise<void>;
  pruneEmpty: (address: string) => Promise<void>;
}> {
  const id = await _identity();
  if (!id || id.privHex.toLowerCase() !== String(privateKeyHex).toLowerCase()) return null;
  try {
    const { kaspaAddressFromXOnly } = require('./wallet_registration_v2');
    const hrp = String(senderAddress).split(':')[0];
    if (kaspaAddressFromXOnly(hexToBytes(id.xonly), hrp) !== senderAddress) return null;
  } catch { return null; }
  // restored wallet with no lane state yet? quick rescan so its lane coins are seen
  try { if ((await SecureStore.getItemAsync(K_HOME)) === null && (await SecureStore.getItemAsync(K_SET)) === null) await kvHomeRescan(network, 40); } catch {}
  const R = (await _roots())!;
  const set = await _getSet();
  const idx = new Map<string, KvLaneKey>();
  for (const e of set) { const k = _entryKey(R, e, network); if (k) idx.set(k.address, k); }
  // the CURRENT receive address of each generation (either may be being paid right now)
  const recvG: Partial<Record<KvGen, number>> = { 1: await _int(K_RECV, 0) };
  if (R.seed) recvG[2] = await _int(_ck(K_RECV, 2), 0);
  for (const g of [1, 2] as KvGen[]) { if (recvG[g] === undefined || (g === 2 && !R.seed)) continue; const c = deriveLaneKey(_rootOf(R, g), 'recv', recvG[g]!, network, g); idx.set(c.address, c); }
  const laneKeys = Array.from(idx.values());
  return {
    laneKeys,
    addrSet: new Set(laneKeys.map((k) => k.address)),
    markFunded: async (address: string) => {
      const s = await _getSet(); const k = idx.get(address); if (!k) return;
      const e = s.find((x) => x.l === k.lane && x.i === k.index && (x.g === 2 ? 2 : 1) === k.gen); if (e && !e.f) { e.f = 1; await _putSet(s); }
    },
    pruneEmpty: async (address: string) => {
      const s = await _getSet(); const k = idx.get(address); if (!k) return;
      if (k.lane === 'recv' && k.index === recvG[k.gen]) return; // never prune the address someone may be paying right now
      const n = s.filter((x) => !(x.l === k.lane && x.i === k.index && (x.g === 2 ? 2 : 1) === k.gen && (x.f === 1 || Date.now() - x.t > 600000)));
      if (n.length !== s.length) await _putSet(n);
    },
  };
}

/** Every lane address this wallet may hold coins at (public data only: address + script). */
export async function kvLaneKeysForDisplay(network: string): Promise<Array<{ address: string; spkHex: string; lane: KvLane; index: number }>> {
  const R = await _roots();
  if (!R) return [];
  const out = new Map<string, { address: string; spkHex: string; lane: KvLane; index: number }>();
  for (const e of await _getSet()) { const k = _entryKey(R, e, network); if (k) out.set(k.address, { address: k.address, spkHex: k.spkHex, lane: k.lane, index: k.index }); }
  const c = deriveLaneKey(_rootOf(R, R.active), 'recv', await _int(_ck(K_RECV, R.active), 0), network, R.active);
  out.set(c.address, { address: c.address, spkHex: c.spkHex, lane: c.lane, index: c.index });
  return Array.from(out.values());
}

/** KV_ID_RETIRE readiness: coins at hidden addresses derived from the IDENTITY key
 *  (gen-1, from before the money seed). Those would be stranded by a key switch. */
export async function kvLaneGen1Sompi(network: string): Promise<{ sompi: bigint; addresses: number; failed: boolean }> {
  const R = await _roots();
  if (!R) return { sompi: 0n, addresses: 0, failed: false };
  const addrs = new Set<string>();
  for (const e of await _getSet()) { if (e.g === 2) continue; const k = _entryKey(R, e, network); if (k) addrs.add(k.address); }
  const base = network === 'mainnet' ? 'https://api.kaspa.org' : 'https://api-tn10.kaspa.org';
  let sum = 0n, failed = false, n = 0;
  for (const a of addrs) {
    try { const r = await fetch(base + '/addresses/' + a + '/balance'); if (r.ok) { const j: any = await r.json(); const b = BigInt(j.balance || '0'); if (b > 0n) { sum += b; n++; } } else failed = true; } catch { failed = true; }
  }
  return { sompi: sum, addresses: n, failed };
}

/** Sum of the lane addresses' balances (adds to the identity balance for display). */
export async function kvLaneExtraSompi(network: string): Promise<bigint> {
  const R = await _roots();
  if (!R) return 0n;
  const addrs = new Set<string>();
  for (const e of await _getSet()) { const k = _entryKey(R, e, network); if (k) addrs.add(k.address); }
  addrs.add(deriveLaneKey(_rootOf(R, R.active), 'recv', await _int(_ck(K_RECV, R.active), 0), network, R.active).address);
  const base = network === 'mainnet' ? 'https://api.kaspa.org' : 'https://api-tn10.kaspa.org';
  let sum = 0n;
  for (const a of addrs) {
    try { const r = await fetch(base + '/addresses/' + a + '/balance'); if (r.ok) { const j: any = await r.json(); sum += BigInt(j.balance || '0'); } } catch {}
  }
  return sum;
}

/**
 * Forward scan both lanes (restore path): rebuilds the possibly-funded set and
 * pushes the counters past everything found. Failed reads stop the scan early
 * (never mark an unread index "unused" — balanceAtStrict lesson).
 */
export const KV_SCAN_GAP = 20;
export async function kvHomeRescan(network: string, depth: number = 60): Promise<{ found: number } | null> {
  const R = await _roots();
  if (!R) return null;
  const base = network === 'mainnet' ? 'https://api.kaspa.org' : 'https://api-tn10.kaspa.org';
  const set = await _getSet();
  let found = 0;
  for (const g of [1, 2] as KvGen[]) {
    if (g === 2 && !R.seed) continue;
    const root = _rootOf(R, g);
    for (const lane of ['home', 'recv'] as KvLane[]) {
      let gap = 0;
      for (let i = 0; i < depth && gap < KV_SCAN_GAP; i++) { // AUDIT 2026-12-07: gap 8 -> 20
        const a = deriveLaneKey(root, lane, i, network, g).address;
        let bal = -1n;
        for (let t = 0; t < 3 && bal < 0n; t++) {
          try { const r = await fetch(base + '/addresses/' + a + '/balance'); if (r.ok) { const j: any = await r.json(); bal = BigInt(j.balance || '0'); } } catch {}
          if (bal < 0n) await new Promise((res) => setTimeout(res, 1200));
        }
        if (bal < 0n) break; // can't read -> stop, never guess
        if (bal > 0n) {
          found++;
          gap = 0;
          if (!set.some((e) => e.l === lane && e.i === i && (e.g === 2 ? 2 : 1) === g)) set.push({ l: lane, i, t: Date.now(), f: 1, ...(g === 2 ? { g: 2 as KvGen } : {}) });
          const key = _ck(lane === 'home' ? K_HOME : K_RECV, g);
          const cur = await _int(key, 0);
          const want = lane === 'home' ? i + 1 : i;
          if (want > cur) await SecureStore.setItemAsync(key, String(want));
        } else gap++;
        await new Promise((res) => setTimeout(res, 150));
      }
    }
  }
  await _putSet(set);
  if ((await SecureStore.getItemAsync(K_HOME)) === null) await SecureStore.setItemAsync(K_HOME, '0');
  return { found };
}

// ----------------------------------------------------------------------------
// KV_LANE_HISTORY: history / money audit / stats read the WHOLE wallet - the public
// address plus every hidden lane address that may have seen activity - merged and
// de-duplicated, so a move between your own addresses shows as a self transfer.
// ----------------------------------------------------------------------------
/** Lane addresses that may have history: recent reserved homes + shown receive addresses. */
export async function kvWalletHistoryAddrs(network: string, maxHome: number = 20, maxRecv: number = 10): Promise<string[]> {
  const R = await _roots();
  if (!R) return [];
  const out = new Set<string>();
  for (const g of [1, 2] as KvGen[]) {
    if (g === 2 && !R.seed) continue;
    const root = _rootOf(R, g);
    const homeN = await _int(_ck(K_HOME, g), 0);
    const recvI = await _int(_ck(K_RECV, g), 0);
    for (let i = homeN - 1; i >= Math.max(0, homeN - maxHome); i--) out.add(deriveLaneKey(root, 'home', i, network, g).address);
    for (let i = recvI; i >= Math.max(0, recvI - maxRecv + 1); i--) out.add(deriveLaneKey(root, 'recv', i, network, g).address);
  }
  for (const e of await _getSet()) { const k = _entryKey(R, e, network); if (k) out.add(k.address); }
  return Array.from(out);
}

/** Is `addr` this phone's own public identity address? (only then do lanes belong to it) */
async function _isIdentityAddr(addr: string): Promise<boolean> {
  const id = await _identity();
  if (!id) return false;
  try {
    const { kaspaAddressFromXOnly } = require('./wallet_registration_v2');
    return kaspaAddressFromXOnly(hexToBytes(id.xonly), String(addr).split(':')[0]) === addr;
  } catch { return false; }
}

/**
 * Full-transactions for the wallet: the public address (a failed read throws - same as
 * before) plus each lane address (best effort). Returns the merged list, newest first,
 * and `mine` = every address of this wallet for in/out classification.
 */
export async function kvFetchWalletTxs(identityAddr: string, network: string, limit: number = 50): Promise<{ txs: any[]; mine: Set<string>; partial: boolean }> {
  const base = network === 'mainnet' ? 'https://api.kaspa.org' : 'https://api-tn10.kaspa.org';
  const q = '/full-transactions?limit=' + limit + '&resolve_previous_outpoints=light';
  const r = await fetch(base + '/addresses/' + encodeURIComponent(identityAddr) + q);
  if (!r.ok) throw new Error('API error: ' + r.status);
  const first: any[] = await r.json();
  if (!Array.isArray(first)) throw new Error('could not read the chain - try again');
  const mine = new Set<string>([identityAddr]);
  let partial = first.length >= limit;
  const byId = new Map<string, any>();
  for (const t of first) if (t && t.transaction_id) byId.set(t.transaction_id, t);
  if (await _isIdentityAddr(identityAddr)) {
    const lanes = await kvWalletHistoryAddrs(network);
    for (const a of lanes) mine.add(a);
    for (const a of lanes) {
      try {
        const lr = await fetch(base + '/addresses/' + encodeURIComponent(a) + q);
        if (!lr.ok) continue;
        const lt: any[] = await lr.json();
        if (!Array.isArray(lt)) continue;
        if (lt.length >= limit) partial = true;
        for (const t of lt) if (t && t.transaction_id && !byId.has(t.transaction_id)) byId.set(t.transaction_id, t);
      } catch {}
      await new Promise((res) => setTimeout(res, 120)); // KV_API_GENTLE
    }
  }
  const txs = Array.from(byId.values()).sort((a, b) => Number(b.block_time || 0) - Number(a.block_time || 0));
  return { txs, mine, partial };
}

// ----------------------------------------------------------------------------
// KV_ADDR_PROOF: a hidden address can't be traced back to its owner (that's the point), so
// the owner PROVES it: "KVHA1|<hidden address>|<identity x-only pubkey>|<schnorr sig>".
// The sender's phone verifies the signature, then runs flag + escrow-history checks on the
// owner's PUBLIC address (derived from the pubkey) instead of the blank hidden address.
// ----------------------------------------------------------------------------
const _proofMsg = (addr: string, xonly: string) => sha256(utf8ToBytes('KVHA1|' + addr + '|' + xonly.toLowerCase()));

/** Sign "this hidden address is mine" with the identity key. */
export async function kvSignAddrProof(addr: string): Promise<string | null> {
  const id = await _identity();
  if (!id) return null;
  const sig = bytesToHex(schnorr.sign(_proofMsg(addr, id.xonly), hexToBytes(id.privHex)));
  return 'KVHA1|' + addr + '|' + id.xonly + '|' + sig;
}

/** Find + verify a proof anywhere in pasted text. Returns the proven address and owner. */
export function kvParseAddrProof(text: string): { address: string; xonly: string; publicAddress: string } | null {
  const m = String(text || '').match(/KVHA1\|(kaspa(?:test)?:[a-z0-9]+)\|([0-9a-f]{64})\|([0-9a-f]{128})/i);
  if (!m) return null;
  const [, address, xonlyRaw, sig] = m;
  const xonly = xonlyRaw.toLowerCase();
  try {
    if (!schnorr.verify(hexToBytes(sig), _proofMsg(address, xonly), hexToBytes(xonly))) return null;
    const { kaspaAddressFromXOnly } = require('./wallet_registration_v2');
    const publicAddress = kaspaAddressFromXOnly(hexToBytes(xonly), address.split(':')[0]);
    return { address, xonly, publicAddress };
  } catch { return null; }
}

/** Is `addr` one of THIS wallet's addresses (public identity or any hidden lane)? */
export async function kvIsMyWalletAddr(addr: string): Promise<boolean> {
  if (!addr) return false;
  if (await _isIdentityAddr(addr)) return true;
  const net = String(addr).startsWith('kaspatest:') ? 'testnet-10' : 'mainnet';
  try { return (await kvWalletHistoryAddrs(net, 64, 64)).includes(addr); } catch { return false; }
}

// ----------------------------------------------------------------------------
// KV_LANE_SEED: identity shows WHO you are; the seed decides WHERE the money is.
// A quantum crack of the public identity key could rebuild gen-1 lanes (they
// derive from that same private key). Gen 2 derives from this independent random
// seed - never on chain, never in any record - so a cracked identity key can
// impersonate you but cannot find or take a single gen-2 coin.
// House rule: the seed activates ONLY after its printed card scans back from
// paper, because identity backup cards alone can NOT recover gen-2 coins.
// ----------------------------------------------------------------------------
const _seedCheck = (hex: string) => bytesToHex(sha256(utf8ToBytes('KVLS1|' + hex.toLowerCase()))).slice(0, 8);

/** The money seed itself, only once its card is verified (gen-2 active). Other modules
 *  (pledge slots - KV_SLOT_SEED) derive their own key families from it with their own tags. */
export async function kvSeedHexIfActive(): Promise<string | null> {
  try {
    const sv = (await SecureStore.getItemAsync(K_SEED)) || '';
    if (/^[0-9a-f]{64}$/i.test(sv) && (await SecureStore.getItemAsync(K_SEED_OK)) === '1') return sv.toLowerCase();
  } catch {}
  return null;
}

export async function kvLaneSeedStatus(): Promise<'none' | 'unverified' | 'active'> {
  try {
    const sv = (await SecureStore.getItemAsync(K_SEED)) || '';
    if (!/^[0-9a-f]{64}$/i.test(sv)) return 'none';
    return (await SecureStore.getItemAsync(K_SEED_OK)) === '1' ? 'active' : 'unverified';
  } catch { return 'none'; }
}

/** Create (or re-fetch) the seed and return its card QR. Never overwrites an existing seed. */
export async function kvLaneSeedCreate(): Promise<{ qr: string } | { error: string }> {
  try {
    let sv = (await SecureStore.getItemAsync(K_SEED)) || '';
    if (!/^[0-9a-f]{64}$/i.test(sv)) {
      const b = (require('@noble/curves/secp256k1').secp256k1 as any).utils.randomPrivateKey() as Uint8Array;
      sv = bytesToHex(b); b.fill(0);
      await SecureStore.setItemAsync(K_SEED, sv);
    }
    sv = sv.toLowerCase();
    return { qr: 'KVLS1|' + sv + '|' + _seedCheck(sv) };
  } catch (e: any) { return { error: String(e?.message || e) }; }
}

/**
 * Scan result of a printed seed card. Activates a pending seed (print proven readable),
 * or IMPORTS a seed on a restored phone (then rescans so its coins appear).
 * Never overwrites a different stored seed.
 */
export async function kvLaneSeedScan(data: string, network: string): Promise<{ error?: string; activated?: boolean; imported?: boolean; already?: boolean }> {
  const m = String(data || '').trim().match(/^KVLS1\|([0-9a-f]{64})\|([0-9a-f]{8})$/i);
  if (!m) return { error: 'That is not a seed card.' };
  const hex = m[1].toLowerCase();
  if (_seedCheck(hex) !== m[2].toLowerCase()) return { error: 'This seed card is damaged (checksum failed). Print a fresh one before trusting it.' };
  const stored = ((await SecureStore.getItemAsync(K_SEED)) || '').toLowerCase();
  if (stored && /^[0-9a-f]{64}$/.test(stored) && stored !== hex) {
    return { error: 'This is a DIFFERENT seed than the one on this phone. Nothing was changed - coins could be lost by switching seeds.' };
  }
  const wasActive = (await SecureStore.getItemAsync(K_SEED_OK)) === '1';
  if (stored === hex && wasActive) return { already: true };
  await SecureStore.setItemAsync(K_SEED, hex);
  await SecureStore.setItemAsync(K_SEED_OK, '1');
  if (!stored) {
    try { await kvHomeRescan(network, 40); } catch {}
    try { await require('./kv_savings_qr').sqRestoreSexitSet(); } catch {} // redeemed KVSQ3 slips rejoin the balance
    try { await require('./kv_id_chain').kvChainRestoreSkip(); } catch {} // KV_ID_CHAIN: used-count unknowable on a new phone - burn a margin, never reuse a link
    return { imported: true };
  }
  try { await require('./kv_savings_qr').sqRestoreSexitSet(); } catch {}
  return { activated: true };
}

/** Print HTML for the seed card (QR + hex fallback + the warnings that matter). */
export async function kvLaneSeedCardHtml(): Promise<string | null> {
  const c = await kvLaneSeedCreate();
  if ('error' in c) return null;
  const QR = require('qrcode');
  const q = QR.create(c.qr, { errorCorrectionLevel: 'Q' }); const n = q.modules.size; const d = q.modules.data; const mg = 2;
  let path = ''; for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (d[y * n + x]) path += 'M' + (x + mg) + ' ' + (y + mg) + 'h1v1h-1z';
  const hex = c.qr.split('|')[1];
  const grp = (hex.match(/.{1,8}/g) || []).join(' ');
  const date = new Date().toISOString().slice(0, 10);
  const card = '<div class="card"><h2>KasVillage money seed</h2>' +
    '<svg viewBox="0 0 ' + (n + 2 * mg) + ' ' + (n + 2 * mg) + '" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#fff"/><path d="' + path + '" fill="#000"/></svg>' +
    '<p class="hex">' + grp + '</p>' +
    '<p>Printed ' + date + '. This card is the root of your hidden money addresses.</p>' +
    '<ul><li><b>Your identity backup cards do NOT cover this.</b> Without this card, coins at seed addresses cannot be recovered on a new phone.</li>' +
    '<li>Whoever holds this card AND your identity backup can take those coins. Store them in different places.</li>' +
    '<li>To restore: open Receive on the new phone and scan this card.</li></ul></div>';
  return '<html><head><meta name="viewport" content="width=device-width"/><style>body{margin:0.4in;font-family:Helvetica,Arial,sans-serif}' +
    '.card{border:2px solid #000;border-radius:10px;padding:0.3in;max-width:5in;margin:0 auto;page-break-inside:avoid}' +
    'h2{margin:0 0 0.2in;font-size:14pt}.card svg{width:2.4in;height:2.4in;display:block;margin:0 auto}' +
    '.hex{font-family:monospace;font-size:8.5pt;text-align:center;word-break:break-all;letter-spacing:0.5px}' +
    'p,li{font-size:9pt;color:#222;line-height:1.5}ul{padding-left:0.2in}</style></head><body>' + card + card + '</body></html>';
}


// ----------------------------------------------------------------------------
// KVSQ3 slip exits: each printed savings slip pre-pays the HASHED address of its
// own seed-derived 'sexit' home key, and the QR carries the index. Redeemed
// money lands hidden; a restore checks exactly the indices the tracker lists
// (per the post-quantum plan: slip count, not a gap limit). Indices are
// reserved and persisted BEFORE the deposit broadcasts; watched (added to the
// possibly-funded set) only once a slip is actually redeemed.
// ----------------------------------------------------------------------------
/** Reserve n slip-exit homes (persisted BEFORE return). null until the seed card is proven. */
export async function kvReserveSlipExits(n: number, network: string): Promise<{ keys: KvLaneKey[] } | null> {
  const R = await _roots();
  if (!R || !R.seed || !Number.isInteger(n) || n < 1) return null;
  const i0 = await _int(K_SEXIT, 0);
  await SecureStore.setItemAsync(K_SEXIT, String(i0 + n));
  const keys: KvLaneKey[] = [];
  for (let i = 0; i < n; i++) keys.push(deriveLaneKey(R.seed, 'sexit', i0 + i, network, 2));
  return { keys };
}

/** The x-only key a slip-exit index pays. null until the seed is active (restored phones: scan the seed card first). */
export async function kvSlipExitXonly(index: number, network: string): Promise<string | null> {
  const R = await _roots();
  if (!R || !R.seed || !Number.isInteger(index) || index < 0) return null;
  return deriveLaneKey(R.seed, 'sexit', index, network, 2).xonlyPubkeyHex;
}

/** A slip was redeemed: watch its exit home (joins balance, history and wallet spends). */
export async function kvMarkSlipExitFunded(index: number): Promise<void> {
  if (!Number.isInteger(index) || index < 0) return;
  const set = await _getSet();
  if (!set.some((e) => e.l === 'sexit' && e.i === index)) { set.push({ l: 'sexit', i: index, t: Date.now(), f: 1, g: 2 }); await _putSet(set); }
  const cur = await _int(K_SEXIT, 0);
  if (index + 1 > cur) await SecureStore.setItemAsync(K_SEXIT, String(index + 1)); // restore path: counter follows the tracker
}
