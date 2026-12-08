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
// Derivation is ONE-WAY from the identity private key (sha256(priv+tag+index),
// the same recipe the store slots use): a leaked lane key never reveals the
// identity key, and the same backup that restores the identity restores every
// lane address. Counters and the possibly-funded set persist in SecureStore and
// are reserved BEFORE any broadcast (a failed send leaves a prunable gap, never
// a lost coin).
// ============================================================================
import * as SecureStore from 'expo-secure-store';
import { sha256 } from '@noble/hashes/sha256';
import { schnorr } from '@noble/curves/secp256k1';
import { bytesToHex, hexToBytes, utf8ToBytes } from '@noble/hashes/utils';

export type KvLane = 'home' | 'recv';
const TAG: Record<KvLane, string> = { home: 'KV-HOME-V1', recv: 'KV-RECV-V1' };
const K_HOME = 'kv_home_counter';   // next unused home (change) index
const K_RECV = 'kv_recv_counter';   // CURRENT receive index
const K_SET = 'kv_home_set';        // JSON [{l,i,t,f?}] possibly-funded lane entries
export const KV_FLOAT_SOMPI = 200_000_000n; // change at or under 2 KAS returns to the identity float

export interface KvLaneKey { privateKeyHex: string; xonlyPubkeyHex: string; address: string; spkHex: string; lane: KvLane; index: number; }

export function deriveLaneKey(identityPrivHex: string, lane: KvLane, index: number, network: string): KvLaneKey {
  const priv = sha256(utf8ToBytes(identityPrivHex + TAG[lane] + String(index)));
  const privHex = bytesToHex(priv);
  const xonly = bytesToHex(schnorr.getPublicKey(priv));
  const SQ = require('./kv_savings_core');
  return { privateKeyHex: privHex, xonlyPubkeyHex: xonly, address: SQ.sqP2shAddress(xonly, network), spkHex: SQ.sqP2shScript(xonly), lane, index };
}

async function _int(key: string, dflt: number): Promise<number> {
  try { const v = await SecureStore.getItemAsync(key); const n = parseInt(String(v), 10); return Number.isFinite(n) && n >= 0 ? n : dflt; } catch { return dflt; }
}
async function _getSet(): Promise<Array<{ l: KvLane; i: number; t: number; f?: 1 }>> {
  try { const v = await SecureStore.getItemAsync(K_SET); const a = JSON.parse(String(v || '[]')); return Array.isArray(a) ? a : []; } catch { return []; }
}
async function _putSet(a: Array<{ l: KvLane; i: number; t: number; f?: 1 }>) {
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
  const id = await _identity();
  if (!id) return null;
  let i = await _int(K_RECV, 0);
  if (advance) {
    // AUDIT 2026-12-07: only move past an address that has actually been used. Tapping "Fresh"
    // on an unused address used to burn indices - 8+ taps opened a gap the restore scan
    // could skip, hiding later payments after a reinstall. An unused address IS fresh.
    let used = true;
    try {
      const base = network === 'mainnet' ? 'https://api.kaspa.org' : 'https://api-tn10.kaspa.org';
      const a = deriveLaneKey(id.privHex, 'recv', i, network).address;
      const r = await fetch(base + '/addresses/' + encodeURIComponent(a) + '/transactions-count');
      if (r.ok) { const j: any = await r.json(); used = Number(j && j.total) > 0; }
    } catch {}
    if (used) { i += 1; await SecureStore.setItemAsync(K_RECV, String(i)); }
  }
  const set = await _getSet();
  if (!set.some((e) => e.l === 'recv' && e.i === i)) { set.push({ l: 'recv', i, t: Date.now() }); await _putSet(set); }
  return deriveLaneKey(id.privHex, 'recv', i, network).address;
}

/**
 * AUDIT 2026-12-07: the next home (change) key WITHOUT consuming it. The sender peeks while
 * building, shows the simulation, and commits only once the user confirms - a cancelled
 * preview no longer burns an index (8+ cancels used to open a gap the restore scan skipped).
 */
export async function kvPeekChange(network: string): Promise<KvLaneKey | null> {
  const id = await _identity();
  if (!id) return null;
  return deriveLaneKey(id.privHex, 'home', await _int(K_HOME, 0), network);
}

/** Consume home index `index` (persist BEFORE broadcast). Never moves the counter backwards. */
export async function kvCommitChange(index: number): Promise<void> {
  const cur = await _int(K_HOME, 0);
  if (index + 1 > cur) await SecureStore.setItemAsync(K_HOME, String(index + 1));
  const set = await _getSet();
  if (!set.some((e) => e.l === 'home' && e.i === index)) { set.push({ l: 'home', i: index, t: Date.now() }); await _putSet(set); }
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
  const set = await _getSet();
  const recvI = await _int(K_RECV, 0);
  const idx = new Map<string, KvLaneKey>();
  for (const e of set) { const k = deriveLaneKey(id.privHex, e.l, e.i, network); idx.set(k.address, k); }
  const cur = deriveLaneKey(id.privHex, 'recv', recvI, network); idx.set(cur.address, cur);
  const laneKeys = Array.from(idx.values());
  return {
    laneKeys,
    addrSet: new Set(laneKeys.map((k) => k.address)),
    markFunded: async (address: string) => {
      const s = await _getSet(); const k = idx.get(address); if (!k) return;
      const e = s.find((x) => x.l === k.lane && x.i === k.index); if (e && !e.f) { e.f = 1; await _putSet(s); }
    },
    pruneEmpty: async (address: string) => {
      const s = await _getSet(); const k = idx.get(address); if (!k) return;
      if (k.lane === 'recv' && k.index === recvI) return; // never prune the address someone may be paying right now
      const n = s.filter((x) => !(x.l === k.lane && x.i === k.index && (x.f === 1 || Date.now() - x.t > 600000)));
      if (n.length !== s.length) await _putSet(n);
    },
  };
}

/** Every lane address this wallet may hold coins at (public data only: address + script). */
export async function kvLaneKeysForDisplay(network: string): Promise<Array<{ address: string; spkHex: string; lane: KvLane; index: number }>> {
  const id = await _identity();
  if (!id) return [];
  const set = await _getSet();
  const recvI = await _int(K_RECV, 0);
  const out = new Map<string, { address: string; spkHex: string; lane: KvLane; index: number }>();
  for (const e of set) { const k = deriveLaneKey(id.privHex, e.l, e.i, network); out.set(k.address, { address: k.address, spkHex: k.spkHex, lane: k.lane, index: k.index }); }
  const c = deriveLaneKey(id.privHex, 'recv', recvI, network); out.set(c.address, { address: c.address, spkHex: c.spkHex, lane: c.lane, index: c.index });
  return Array.from(out.values());
}

/** Sum of the lane addresses' balances (adds to the identity balance for display). */
export async function kvLaneExtraSompi(network: string): Promise<bigint> {
  const id = await _identity();
  if (!id) return 0n;
  const set = await _getSet();
  const recvI = await _int(K_RECV, 0);
  const addrs = new Set<string>();
  for (const e of set) addrs.add(deriveLaneKey(id.privHex, e.l, e.i, network).address);
  addrs.add(deriveLaneKey(id.privHex, 'recv', recvI, network).address);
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
  const id = await _identity();
  if (!id) return null;
  const base = network === 'mainnet' ? 'https://api.kaspa.org' : 'https://api-tn10.kaspa.org';
  const set = await _getSet();
  let found = 0;
  for (const lane of ['home', 'recv'] as KvLane[]) {
    let gap = 0;
    for (let i = 0; i < depth && gap < KV_SCAN_GAP; i++) { // AUDIT 2026-12-07: gap 8 -> 20
      const a = deriveLaneKey(id.privHex, lane, i, network).address;
      let bal = -1n;
      for (let t = 0; t < 3 && bal < 0n; t++) {
        try { const r = await fetch(base + '/addresses/' + a + '/balance'); if (r.ok) { const j: any = await r.json(); bal = BigInt(j.balance || '0'); } } catch {}
        if (bal < 0n) await new Promise((res) => setTimeout(res, 1200));
      }
      if (bal < 0n) break; // can't read -> stop, never guess
      if (bal > 0n) {
        found++;
        gap = 0;
        if (!set.some((e) => e.l === lane && e.i === i)) set.push({ l: lane, i, t: Date.now(), f: 1 });
        const key = lane === 'home' ? K_HOME : K_RECV;
        const cur = await _int(key, 0);
        const want = lane === 'home' ? i + 1 : i;
        if (want > cur) await SecureStore.setItemAsync(key, String(want));
      } else gap++;
      await new Promise((res) => setTimeout(res, 150));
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
  const id = await _identity();
  if (!id) return [];
  const homeN = await _int(K_HOME, 0);
  const recvI = await _int(K_RECV, 0);
  const out = new Set<string>();
  for (let i = homeN - 1; i >= Math.max(0, homeN - maxHome); i--) out.add(deriveLaneKey(id.privHex, 'home', i, network).address);
  for (let i = recvI; i >= Math.max(0, recvI - maxRecv + 1); i--) out.add(deriveLaneKey(id.privHex, 'recv', i, network).address);
  for (const e of await _getSet()) out.add(deriveLaneKey(id.privHex, e.l, e.i, network).address);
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
