// ============================================================================
// PAYLOAD PUBLISH — write side of the Kaspa payload rail
// ============================================================================
// Ties kaspa_payload.ts (records) to the proven sender (sendKaspaViaRest,
// which already carries `payload` through mass/sighash/txid/submit — same
// path inscribeIdentityViaRest uses in production).
//
// MODEL RECAP:
//   pledge  = the amount sent to the store address; while unspent it IS the
//             trust anchor. Spending it (withdraw) = delisting.
//   store   = deterministic child keypair of the owner:
//             storePriv = sha256(ownerPriv || 'KV-STORE-V1' || nonce)
//             -> owner always controls the pledge, recoverable from seed.
//   registry= address from sha256(tag) used as x-only pubkey; no one holds
//             its key, so announce dust is burned — that's the listing cost.
// ============================================================================

import { sha256 } from '@noble/hashes/sha256';
import { schnorr } from '@noble/curves/secp256k1';
import { bytesToHex, hexToBytes, utf8ToBytes } from '@noble/hashes/utils';
import { sendKaspaViaRest } from './kaspa_rest_tx';
import { deriveAddress } from './canonical_agreement_steps';
import {
  KvKind, KvRecord, signRecord, buildPayloadHex,
  makeContentRecord, makeRegistryAnnounce, makeDelist,
  registryXOnly, getPledgeSompi,
} from './kaspa_payload';

// Announce dust: 1 KAS. Small enough to be cheap, large enough to dodge the
// storage-mass blowup tiny outputs cause (C/amount term).
export const ANNOUNCE_SOMPI = 100_000_000n;
// Keeper replays: probed on TN10 (accepted down to 0.05 KAS); 0.1 = 2x margin.
export const REPOST_SOMPI = 20_000_000n; // KV_REPOST_02: 0.2 KAS - a 0.1 KAS output alone hits the KIP-9 storage-mass limit

// KV_ID_CHAIN: stamp MY OWN records with the next one-time hash link before signing.
// The link sits inside the signed bytes - identity = signature + seed possession.
// Records signed by another key (moderator cold key) are never stamped.
async function _stamped<T extends { o: string }>(rec: T, myPubkey: string): Promise<T> {
  try { return await require('./kv_id_chain').kvChainStamp(rec, myPubkey); } catch { return rec; }
}

export interface OwnerKeys {
  privateKeyHex: string;  // owner wallet key (signs txs AND records)
  pubkeyHex: string;      // 33-byte compressed hex
  address: string;        // owner's kaspa address
  network: any;           // KaspaNetwork ('testnet-10' | 'mainnet')
}

// ---------------------------------------------------------------------------
// STORE KEY DERIVATION (deterministic child of owner key)
// ---------------------------------------------------------------------------

export function deriveStoreKeys(ownerPrivHex: string, nonce: number, network: string, p2sh: boolean = false, gen: number = 0) {
  // KV_SLOT_GEN: generation 0 is the original slot key; once a generation's key has been
  // revealed (reclaim spends it) the slot retires it and moves to gen+1 - a fresh key.
  const priv = sha256(utf8ToBytes(ownerPrivHex + 'KV-STORE-V1' + String(nonce) + (gen > 0 ? '#' + gen : '')));
  const privHex = bytesToHex(priv);
  const xonly = bytesToHex(schnorr.getPublicKey(priv)); // 32-byte x-only
  // KV_STORE_HASHED: same key, two address forms. Classic (kaspa:q..., pubkey in the open)
  // for pledges parked before this change; hashed (kaspa:p..., KIP-22 P2SH) for new money.
  const address = p2sh
    ? require('./kv_savings_core').sqP2shAddress(xonly, network)
    : deriveAddress(xonly, network as any);
  return { privateKeyHex: privHex, xonlyPubkeyHex: xonly, address, p2sh, gen };
}

/** Both address forms of one store slot's ORIGINAL key (gen 0). */
export function storeKeyForms(ownerPrivHex: string, nonce: number, network: string) {
  return { classic: deriveStoreKeys(ownerPrivHex, nonce, network), hashed: deriveStoreKeys(ownerPrivHex, nonce, network, true) };
}

// ---------------------------------------------------------------------------
// KV_SLOT_SEED - once the money seed's card is verified, every NEW slot
// generation derives from the SEED, not the identity key. Why: identity-rooted
// slot keys (gen formula above) all fall together to one slow quantum crack of
// the public identity key; the seed is 32 random bytes that never touch the
// chain, so seed-rooted pledges are front-run-only - same tier as the lanes.
// The identity key still SIGNS the listing records (that is the public proof);
// it just no longer holds the pledge money. Restore = scan the seed card.
// ---------------------------------------------------------------------------
export function deriveStoreKeysSeed(seedHex: string, nonce: number, network: string, gen: number) {
  const priv = sha256(utf8ToBytes(seedHex.toLowerCase() + 'KV-SLOT-V2' + String(nonce) + '#' + String(gen)));
  const privHex = bytesToHex(priv);
  const xonly = bytesToHex(schnorr.getPublicKey(priv));
  // seed-rooted keys only ever exist hashed - there is no classic form to leak
  const address = require('./kv_savings_core').sqP2shAddress(xonly, network);
  return { privateKeyHex: privHex, xonlyPubkeyHex: xonly, address, p2sh: true, gen, seedRooted: true };
}

// ---------------------------------------------------------------------------
// KV_SLOT_GEN - one key per pledge life. A slot's hashed generations are walked in order:
//   transactions-count 0          -> FRESH (key never seen on chain)       -> new money goes here
//   history + balance > 0         -> LIVE  (listing standing)              -> updates/delists here
//   history + balance 0           -> RETIRED (swept by reclaim = key shown) -> skip, never reuse
// The classic gen-0 address (pre-hash listings) is checked first and kept while it holds coins.
// Every read is strict: a failed lookup throws, never guesses (balanceAtStrict lesson).
// ---------------------------------------------------------------------------
export type SlotProbe = { bal: (address: string) => Promise<bigint>; txc: (address: string) => Promise<number>; seedHex?: string | null };
const SLOT_GEN_MAX = 32;

async function _strict<T>(what: string, fn: () => Promise<T>): Promise<T> {
  let lastErr: any = null;
  for (let t = 0; t < 5; t++) {
    try {
      const v = await fn();
      if (v === null || v === undefined) throw new Error('empty response');
      return v;
    } catch (e: any) {
      lastErr = e;
      const rate = /429/.test(String(e && e.message));
      if (rate) console.log('[Slot] API says slow down (429) - waiting before retrying');
      await new Promise((r) => setTimeout(r, rate ? 8000 + t * 7000 : ((globalThis as any).__KV_TEST_FAST ? 1 : 1500)));
    }
  }
  throw new Error(/429/.test(String(lastErr && lastErr.message))
    ? 'the public API is rate-limiting this phone right now. Nothing is wrong with your coins - wait 2-3 minutes with the app idle, then try again.'
    : 'could not read the chain for ' + what + ' (check your connection): ' + String((lastErr && lastErr.message) || lastErr));
}

function _defaultProbe(network: string): SlotProbe {
  return {
    bal: (a: string) => getPledgeSompi(a, network as any),
    txc: async (a: string) => {
      const { apiBase } = require('./kaspa_payload');
      const r = await fetch(`${apiBase(network)}/addresses/${encodeURIComponent(a)}/transactions-count`);
      if (!r.ok) throw new Error('tx-count fetch failed: ' + r.status);
      const j: any = await r.json();
      const n = Number(j && j.total);
      if (!Number.isFinite(n)) throw new Error('tx-count unreadable');
      return n;
    },
  };
}

type SlotKeys = ReturnType<typeof deriveStoreKeys> & { seedRooted?: boolean };
/** KV_SLOT_SEED: the active money seed, if any. Tests may inject via probe.seedHex. */
async function _slotSeed(probe?: SlotProbe): Promise<string | null> {
  if (probe && (probe as any).seedHex !== undefined) return (probe as any).seedHex;
  try { return await require('./kv_home_lane').kvSeedHexIfActive(); } catch { return null; }
}
/** Walk a slot: classic gen 0, then per generation the identity-rooted hashed key AND
 *  (KV_SLOT_SEED) the seed-rooted key, until the first generation neither root has touched.
 *  Fresh = the seed-rooted key of that generation when the seed is active, else identity-rooted. */
async function _scanSlot(ownerPrivHex: string, nonce: number, network: string, probe?: SlotProbe, stopAtLive = false, needFresh = true) {
  const P = probe || _defaultProbe(network);
  const seedHex = await _slotSeed(probe);
  const classic = deriveStoreKeys(ownerPrivHex, nonce, network);
  const classicBal = await _strict('this slot', () => P.bal(classic.address));
  const used: Array<{ k: SlotKeys; bal: bigint }> = [];
  if (stopAtLive && classicBal > 0n) return { classic, classicBal, classicUsed: true, used, live: classic as SlotKeys, fresh: null as SlotKeys | null };
  // hashed gen 0 shares the classic key: if the classic address was ever spent from (an old
  // listing reclaimed), that key is already public -> gen 0 can never be "fresh" again.
  const classicUsed = classicBal > 0n || (needFresh ? (await _strict('this slot', () => P.txc(classic.address))) > 0 : false);
  let live: SlotKeys | null = classicBal > 0n ? classic : null;
  for (let g = 0; g < SLOT_GEN_MAX; g++) {
    let anyUsed = false;
    // identity-rooted candidate (every pledge before the seed existed lives here)
    const k = deriveStoreKeys(ownerPrivHex, nonce, network, true, g);
    const c = await _strict('this slot', () => P.txc(k.address));
    if (c > 0) {
      anyUsed = true;
      const b = await _strict('this slot', () => P.bal(k.address));
      used.push({ k, bal: b });
      if (b > 0n && !live) { live = k; if (stopAtLive) return { classic, classicBal, classicUsed, used, live, fresh: null }; }
    }
    // seed-rooted candidate of the SAME generation (pledges made after the seed went active)
    if (seedHex) {
      const sk = deriveStoreKeysSeed(seedHex, nonce, network, g) as SlotKeys;
      const sc = await _strict('this slot', () => P.txc(sk.address));
      if (sc > 0) {
        anyUsed = true;
        const sb = await _strict('this slot', () => P.bal(sk.address));
        used.push({ k: sk, bal: sb });
        if (sb > 0n && !live) { live = sk; if (stopAtLive) return { classic, classicBal, classicUsed, used, live, fresh: null }; }
      }
    }
    if (!anyUsed) {
      // KV_SLOT_SEED: new money goes to the seed root whenever the seed is active -
      // the seed candidate is independent of the classic key, so the gen-0 skip only
      // applies to the identity root.
      const fresh: SlotKeys | null = seedHex
        ? (deriveStoreKeysSeed(seedHex, nonce, network, g) as SlotKeys)
        : (g === 0 && classicUsed ? null : k);
      if (fresh) return { classic, classicBal, classicUsed, used, live, fresh };
      // gen-0 identity key already revealed via the classic address and no seed yet -> gen 1
    }
  }
  throw new Error('this slot has used ' + SLOT_GEN_MAX + ' keys - pick a new listing slot');
}

// KV_STORE_HASHED + KV_SLOT_GEN: where should NEW money for this slot go? A standing
// listing keeps its address (classic or hashed); otherwise the first never-seen key.
export async function storeActiveKeys(ownerPrivHex: string, nonce: number, network: string, _probe?: SlotProbe) {
  const s = await _scanSlot(ownerPrivHex, nonce, network, _probe, true);
  return (s.live || s.fresh) as SlotKeys;
}

/** Where does this slot's LISTING live (delists, re-announces)? Live first, else the last used, else fresh. */
export async function storeListedKeys(ownerPrivHex: string, nonce: number, network: string, _probe?: SlotProbe) {
  const s = await _scanSlot(ownerPrivHex, nonce, network, _probe, true);
  if (s.live) return s.live;
  if (s.used.length) return s.used[s.used.length - 1].k;
  return s.classicUsed ? s.classic : (s.fresh as SlotKeys);
}

/** Every address of this slot that may hold coins, with its balance (reclaim / withdraw). */
export async function storeSlotHoldings(ownerPrivHex: string, nonce: number, network: string, _probe?: SlotProbe) {
  const s = await _scanSlot(ownerPrivHex, nonce, network, _probe, false, false); // reclaim only sums coins: no freshness reads
  const out: Array<{ keys: SlotKeys; bal: bigint }> = [{ keys: s.classic, bal: s.classicBal }];
  for (const u of s.used) out.push({ keys: u.k, bal: u.bal });
  return out;
}

export function registryAddress(category: string, network: string): string {
  return deriveAddress(registryXOnly(category), network as any);
}

// ---------------------------------------------------------------------------
// PUBLISH: content -> store address, amount = pledge
// ---------------------------------------------------------------------------

/**
 * Publish/update a store, dapp, game board, academic, or service record.
 * First publish: pledgeSompi = your stake (the anchor). Updates: pledge adds
 * to the live total (sum of unspent at the store address).
 */
export async function publishContent(
  owner: OwnerKeys,
  kind: KvKind,
  data: any,
  storeNonce: number,
  pledgeSompi: bigint,
) {
  const store = await storeActiveKeys(owner.privateKeyHex, storeNonce, owner.network); // KV_STORE_HASHED: new money parks behind a hash; live classic listings keep their address
  const rec = signRecord(await _stamped(makeContentRecord(kind, owner.pubkeyHex, data), owner.pubkeyHex), owner.privateKeyHex);
  const res = await sendKaspaViaRest({
    senderAddress: owner.address,
    recipientAddress: store.address,
    amountSompi: pledgeSompi,
    privateKeyHex: owner.privateKeyHex,
    network: owner.network,
    payload: buildPayloadHex(rec),
  });
  console.log('[Publish]', kind, '-> store', store.address.slice(0, 24), 'pledge', Number(pledgeSompi) / 1e8, 'KAS', store.p2sh ? '(hashed)' : '(classic)');
  return { ...res, storeAddress: store.address };
}

/** Identity rides the owner's own address: self-send, no pledge needed. */
export async function publishIdentity(owner: OwnerKeys, data: any) {
  const rec = signRecord(await _stamped(makeContentRecord('identity', owner.pubkeyHex, data), owner.pubkeyHex), owner.privateKeyHex);
  return sendKaspaViaRest({
    senderAddress: owner.address,
    recipientAddress: owner.address,
    amountSompi: 0n, // self-send; inscription is in payload (same as inscribeIdentityViaRest)
    privateKeyHex: owner.privateKeyHex,
    network: owner.network,
    payload: buildPayloadHex(rec),
  });
}

/** KV_REPOST: replay someone else's ORIGINAL signed record to its registry.
 *  The record is untouched - its signature stays valid and its original t
 *  is preserved, so the author's newer updates and delists still win.
 *  Attribution is the tx itself: readers see the announce sender != the
 *  author's wallet and credit the keeper; tips go to that sender address. */
export async function repostRecord(keeper: OwnerKeys, record: KvRecord, kind: string = 'store') {
  const regAddr = registryAddress(String(kind), keeper.network);
  const res = await sendKaspaViaRest({
    senderAddress: keeper.address,
    recipientAddress: regAddr,
    amountSompi: REPOST_SOMPI,
    privateKeyHex: keeper.privateKeyHex,
    network: keeper.network,
    payload: buildPayloadHex(record),
  });
  console.log('[Repost]', String(((record as any).d && (record as any).d.name) || '').slice(0, 24), '-> registry', regAddr.slice(0, 24), 'by', keeper.address.slice(0, 24));
  return res;
}

/** KV_REPOST_STRIP: replay a listing's CONTENT records (store/dapp record +
 *  cfg chunks) back to its store address, signatures untouched. The 1-KAS
 *  dust per record lands at an address the AUTHOR controls - it adds to the
 *  listing's live pledge and the author can sweep it later. */
export async function repostStrip(keeper: OwnerKeys, storeAddress: string, records: KvRecord[]) {
  const out: string[] = [];
  for (const rec of records) {
    try {
      const res: any = await sendKaspaViaRest({
        senderAddress: keeper.address,
        recipientAddress: storeAddress,
        amountSompi: REPOST_SOMPI,
        privateKeyHex: keeper.privateKeyHex,
        network: keeper.network,
        payload: buildPayloadHex(rec),
      });
      if (res && res.success === false) throw new Error(String(res.error || 'send failed'));
      const _t = String((res && (res.txid || res.transactionId || res.txId)) || '');
      out.push(_t);
      console.log('[RepostStrip]', String((rec as any).k), '->', storeAddress.slice(0, 24), _t.slice(0, 16));
    } catch (e) { console.warn('[RepostStrip] record failed:', (rec as any).k, e); }
  }
  return out;
}

/** KV_BATCH_ANNOUNCE: one registry tx announces up to 4 listings -
 *  1 KAS per batch instead of per listing. Readers verify the batch
 *  signature once and expand it into one directory entry per item. */
export async function announceBatch(owner: OwnerKeys, kind: string, items: any[]) {
  const out: any[] = [];
  const regAddr = registryAddress(String(kind), owner.network);
  for (let i = 0; i < items.length; i += 4) {
    const rec = signRecord(await _stamped({ k: 'registry', v: 1, o: owner.pubkeyHex, t: Date.now(), d: { batch: items.slice(i, i + 4) } } as any, owner.pubkeyHex), owner.privateKeyHex);
    const res: any = await sendKaspaViaRest({
      senderAddress: owner.address,
      recipientAddress: regAddr,
      amountSompi: ANNOUNCE_SOMPI,
      privateKeyHex: owner.privateKeyHex,
      network: owner.network,
      payload: buildPayloadHex(rec),
    });
    console.log('[AnnounceBatch]', Math.min(4, items.length - i), 'listing(s) ->', regAddr.slice(0, 24));
    out.push(res);
  }
  return out;
}

// ---------------------------------------------------------------------------
// ANNOUNCE: registry entry (independent search feed)
// ---------------------------------------------------------------------------

export async function announceToRegistry(
  owner: OwnerKeys,
  storeAddress: string,
  name: string,
  category: string,
  kind: string = 'store', // registry is per-KIND; category is payload metadata only
  extra?: { primaryLink?: string; configHash?: string; coords?: any; dkim?: boolean; dkimDomain?: string; age?: string }, // KV_DKIM_ANNOUNCE + KV_AGE_RATING
) {
  const rec = signRecord(await _stamped(makeRegistryAnnounce(owner.pubkeyHex, storeAddress, name, category, extra), owner.pubkeyHex), owner.privateKeyHex);
  const regAddr = registryAddress(kind, owner.network);
  const res = await sendKaspaViaRest({
    senderAddress: owner.address,
    recipientAddress: regAddr,
    amountSompi: ANNOUNCE_SOMPI,
    privateKeyHex: owner.privateKeyHex,
    network: owner.network,
    payload: buildPayloadHex(rec),
  });
  console.log('[Announce]', name, '(', category, ') -> registry', regAddr.slice(0, 24));
  return { ...res, registryAddr: regAddr };
}

// ---------------------------------------------------------------------------
// DELIST: payload flag now; pledge withdrawal (sweep) is the hard delist.
// ---------------------------------------------------------------------------
// REGISTRY DELIST (games and other announce-based lanes): a signed record on
// the registry naming the head. Readers hide the announce when the delist's
// signer matches the announce's signer. Pledge-independent by design.
// ---------------------------------------------------------------------------

// KV_MOD_EXTRA: optional { reason, evidenceHash, mod } on moderator delists
// KV_COLD_SIGNER: optional signer - record signed by the cold mod key, dust paid by the wallet
export async function delistFromRegistry(owner: OwnerKeys, head: string, kind: string = 'game', extra?: Record<string, any>, signer?: { privateKeyHex: string; pubkeyHex: string }) {
  const rec = signRecord(await _stamped({ v: 1, k: 'delist', t: Date.now(), o: (signer && signer.pubkeyHex) || owner.pubkeyHex, d: { head, ...(extra || {}) } } as any, owner.pubkeyHex), (signer && signer.privateKeyHex) || owner.privateKeyHex);
  const regAddr = registryAddress(kind, owner.network);
  const res = await sendKaspaViaRest({
    senderAddress: owner.address,
    recipientAddress: regAddr,
    amountSompi: ANNOUNCE_SOMPI,
    privateKeyHex: owner.privateKeyHex,
    network: owner.network,
    payload: buildPayloadHex(rec),
  });
  console.log('[Delist]', head.slice(0, 10), '-> registry', regAddr.slice(0, 24));
  return { ...res, registryAddr: regAddr };
}

// KV_FLAGS_SEND: community flag (counted by readers if the signer is a listed publisher)
export async function flagListing(owner: OwnerKeys, head: string, reason: string, kind: string = 'store') {
  const rec = signRecord(await _stamped({ v: 1, k: 'flag', t: Date.now(), o: owner.pubkeyHex, d: { head, reason } } as any, owner.pubkeyHex), owner.privateKeyHex);
  const regAddr = registryAddress(kind, owner.network);
  const res = await sendKaspaViaRest({
    senderAddress: owner.address,
    recipientAddress: regAddr,
    amountSompi: REPOST_SOMPI, // KV_FLAG_DUST: 0.2 KAS (REPOST_SOMPI) - cheap to report
    privateKeyHex: owner.privateKeyHex,
    network: owner.network,
    payload: buildPayloadHex(rec),
  });
  console.log('[Flag]', head.slice(0, 24), reason, '-> registry', regAddr.slice(0, 24));
  return { ...res, registryAddr: regAddr };
}

// Mod clear: flags older than this record stop counting (readers honor the mod key only)
export async function clearFlags(owner: OwnerKeys, head: string, kind: string = 'store') {
  const rec = signRecord(await _stamped({ v: 1, k: 'flagclear', t: Date.now(), o: owner.pubkeyHex, d: { head } } as any, owner.pubkeyHex), owner.privateKeyHex);
  const regAddr = registryAddress(kind, owner.network);
  const res = await sendKaspaViaRest({
    senderAddress: owner.address,
    recipientAddress: regAddr,
    amountSompi: ANNOUNCE_SOMPI,
    privateKeyHex: owner.privateKeyHex,
    network: owner.network,
    payload: buildPayloadHex(rec),
  });
  console.log('[FlagClear]', head.slice(0, 24), '-> registry', regAddr.slice(0, 24));
  return { ...res, registryAddr: regAddr };
}

// ---------------------------------------------------------------------------

export async function publishDelist(owner: OwnerKeys, kind: KvKind, storeNonce: number) {
  const store = await storeListedKeys(owner.privateKeyHex, storeNonce, owner.network); // KV_STORE_HASHED + KV_SLOT_GEN: the delist must land where the listing lives
  const rec = signRecord(await _stamped(makeDelist(kind, owner.pubkeyHex), owner.pubkeyHex), owner.privateKeyHex);
  return sendKaspaViaRest({
    senderAddress: owner.address,
    recipientAddress: store.address,
    amountSompi: 20_000_000n, // KV_DELIST_DUST: 0n meant "send everything" in sendKaspaViaRest
    privateKeyHex: owner.privateKeyHex,
    network: owner.network,
    payload: buildPayloadHex(rec),
  });
}

/**
 * HARD DELIST / withdraw pledge: sweep the store address back to the owner.
 * Directory readers drop the store when getPledgeSompi() hits 0.
 */
export async function withdrawPledge(owner: OwnerKeys, storeNonce: number) {
  // KV_STORE_HASHED + KV_SLOT_GEN: a slot may hold coins at its classic address and at any
  // hashed generation. Sweep one batch from the first holding coins; the caller's batch loop
  // (kv_reclaim) keeps calling until all read 0. The sweep reveals that key -> next pledge
  // on this slot automatically moves to a fresh generation.
  const holdings = await storeSlotHoldings(owner.privateKeyHex, storeNonce, owner.network);
  for (const h of holdings) {
    if (h.bal === 0n) continue;
    const store = h.keys;
    // KV_WITHDRAW_FEE / [KV_SWEEP_ALL]: sweep EVERY store coin to the owner, fee taken from the
    // swept total, so the pledge really reaches 0 (no residue -> store delists; no negative 2nd withdraw).
    return sendKaspaViaRest({
      senderAddress: store.address,
      recipientAddress: owner.address,
      amountSompi: 0n,
      sweepAll: true,
      privateKeyHex: store.privateKeyHex,
      network: owner.network,
    });
  }
  console.log('[Withdraw] pledge already 0 (every key of this slot)');
  return null;
}

// ---------------------------------------------------------------------------
// PROBE: establish the real payload byte budget on testnet-10 (run once)
// ---------------------------------------------------------------------------

export async function probePayloadLimit(owner: OwnerKeys, sizes: number[] = [500, 1000, 2000, 5000]) {
  const results: Array<{ size: number; ok: boolean; txid?: string; error?: string }> = [];
  for (const size of sizes) {
    const filler = 'A'.repeat(size);
    const rec = signRecord(makeContentRecord('store', owner.pubkeyHex, { probe: filler }), owner.privateKeyHex);
    let hex = '';
    try { hex = bytesToHex(utf8ToBytes('KVP1' + JSON.stringify(rec))); } catch (e: any) {
      results.push({ size, ok: false, error: 'encode: ' + e.message }); continue;
    }
    try {
      const r: any = await sendKaspaViaRest({
        senderAddress: owner.address,
        recipientAddress: owner.address,
        amountSompi: 0n,
        privateKeyHex: owner.privateKeyHex,
        network: owner.network,
        payload: hex,
      });
      results.push({ size, ok: !!(r && (r.txId || r.txid || r.success)), txid: r?.txId || r?.txid, error: r?.error ? String(r.error) : undefined });
    } catch (e: any) {
      results.push({ size, ok: false, error: String(e?.message || e) });
    }
    const _last = results[results.length - 1];
    console.log('[Probe]', size, 'B ->', _last.ok ? 'ACCEPTED' : 'REJECTED', _last.error ? '| err: ' + _last.error : '', _last.txid ? '| tx: ' + _last.txid : '');
    await new Promise(r => setTimeout(r, 5000)); // let the UTXO set settle before the next size
  }
  console.log('[Probe] summary:', JSON.stringify(results.map(r => ({ size: r.size, ok: r.ok }))));
  return results;
}

// KV_GRANT_SEND: board/item grant, signed by the game's publisher key (0.2 KAS)
export async function grantAccess(dev: OwnerKeys, toPub: string, game: string, item: string, txid: string) {
  const rec = signRecord(await _stamped({ v: 1, k: 'grant', t: Date.now(), o: dev.pubkeyHex, d: { game, item, to: toPub, txid } } as any, dev.pubkeyHex), dev.privateKeyHex);
  const regAddr = registryAddress('game', dev.network);
  const res = await sendKaspaViaRest({
    senderAddress: dev.address,
    recipientAddress: regAddr,
    amountSompi: REPOST_SOMPI,
    privateKeyHex: dev.privateKeyHex,
    network: dev.network,
    payload: buildPayloadHex(rec),
  });
  console.log('[Grant]', game, item, '->', toPub.slice(0, 12), 'txid', String(txid).slice(0, 10));
  return { ...res, registryAddr: regAddr };
}

// KV_SEND_BOARD: deliver a board privately - rebate dust to the buyer's address + render instructions
export async function sendBoard(dev: OwnerKeys, toPub: string, game: string, item: string, quad: any, proof: string = '') {
  const { deriveAddress } = require('./canonical_agreement_steps');
  const xo = String(toPub || '').replace(/^0[23]/, '').toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(xo)) throw new Error('bad buyer pubkey');
  const toAddr = deriveAddress(xo, dev.network as any);
  const rec = signRecord(await _stamped({ v: 1, k: 'grant', t: Date.now(), o: dev.pubkeyHex, d: { game, item, to: toPub, quad, txid: proof } } as any, dev.pubkeyHex), dev.privateKeyHex);
  const res: any = await sendKaspaViaRest({
    senderAddress: dev.address,
    recipientAddress: toAddr,
    amountSompi: REPOST_SOMPI,
    privateKeyHex: dev.privateKeyHex,
    network: dev.network,
    payload: buildPayloadHex(rec),
  });
  console.log('[SendBoard]', game, item, '->', toAddr.slice(0, 24));
  return { ...res, toAddr };
}

// KV_MOD_LIFT: generic mod record (undelist) signed by the cold key; dust paid by the wallet
export async function postModRecord(owner: OwnerKeys, k: string, head: string, kind: string, signer: { privateKeyHex: string; pubkeyHex: string }, extra?: Record<string, any>) {
  const rec = signRecord({ v: 1, k, t: Date.now(), o: signer.pubkeyHex, d: { head, ...(extra || {}) } } as any, signer.privateKeyHex);
  const regAddr = registryAddress(kind, owner.network);
  const res = await sendKaspaViaRest({
    senderAddress: owner.address, recipientAddress: regAddr, amountSompi: ANNOUNCE_SOMPI,
    privateKeyHex: owner.privateKeyHex, network: owner.network, payload: buildPayloadHex(rec),
  });
  console.log('[ModRecord]', k, head.slice(0, 24), '-> registry', regAddr.slice(0, 24));
  return { ...res, registryAddr: regAddr };
}
