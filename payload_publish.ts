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

export interface OwnerKeys {
  privateKeyHex: string;  // owner wallet key (signs txs AND records)
  pubkeyHex: string;      // 33-byte compressed hex
  address: string;        // owner's kaspa address
  network: any;           // KaspaNetwork ('testnet-10' | 'mainnet')
}

// ---------------------------------------------------------------------------
// STORE KEY DERIVATION (deterministic child of owner key)
// ---------------------------------------------------------------------------

export function deriveStoreKeys(ownerPrivHex: string, nonce: number, network: string, p2sh: boolean = false) {
  const priv = sha256(utf8ToBytes(ownerPrivHex + 'KV-STORE-V1' + String(nonce)));
  const privHex = bytesToHex(priv);
  const xonly = bytesToHex(schnorr.getPublicKey(priv)); // 32-byte x-only
  // KV_STORE_HASHED: same key, two address forms. Classic (kaspa:q..., pubkey in the open)
  // for pledges parked before this change; hashed (kaspa:p..., KIP-22 P2SH) for new money.
  const address = p2sh
    ? require('./kv_savings_core').sqP2shAddress(xonly, network)
    : deriveAddress(xonly, network as any);
  return { privateKeyHex: privHex, xonlyPubkeyHex: xonly, address, p2sh };
}

/** Both address forms of one store slot (same key). */
export function storeKeyForms(ownerPrivHex: string, nonce: number, network: string) {
  return { classic: deriveStoreKeys(ownerPrivHex, nonce, network), hashed: deriveStoreKeys(ownerPrivHex, nonce, network, true) };
}

// KV_STORE_HASHED: where does this slot's money LIVE? While an old pledge still stands at the
// classic address, updates and delists must keep landing there (the announce pinned that
// address; readers fetch records and tally the pledge at it). Once the classic address is
// empty — new listing, or reclaimed and republished — everything moves behind the hash.
// Strict read: with money at stake a failed lookup must never silently pick a form.
export async function storeActiveKeys(
  ownerPrivHex: string, nonce: number, network: string,
  _probe?: (address: string) => Promise<bigint>, // injectable for tests
) {
  const { classic, hashed } = storeKeyForms(ownerPrivHex, nonce, network);
  const probe = _probe || ((a: string) => getPledgeSompi(a, network as any));
  let lastErr: any = null;
  for (let t = 0; t < 4; t++) {
    try {
      const live = await probe(classic.address);
      if (live === null || live === undefined) throw new Error('empty response');
      return BigInt(live) > 0n ? classic : hashed;
    } catch (e: any) {
      lastErr = e;
      await new Promise((r) => setTimeout(r, /429/.test(String(e && e.message)) ? 8000 + t * 7000 : 1500));
    }
  }
  throw new Error('could not read the chain to pick this listing\'s address (check your connection): ' + String((lastErr && lastErr.message) || lastErr));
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
  const rec = signRecord(makeContentRecord(kind, owner.pubkeyHex, data), owner.privateKeyHex);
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
  const rec = signRecord(makeContentRecord('identity', owner.pubkeyHex, data), owner.privateKeyHex);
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
    const rec = signRecord({ k: 'registry', v: 1, o: owner.pubkeyHex, t: Date.now(), d: { batch: items.slice(i, i + 4) } } as any, owner.privateKeyHex);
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
  const rec = signRecord(makeRegistryAnnounce(owner.pubkeyHex, storeAddress, name, category, extra), owner.privateKeyHex);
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
  const rec = signRecord({ v: 1, k: 'delist', t: Date.now(), o: (signer && signer.pubkeyHex) || owner.pubkeyHex, d: { head, ...(extra || {}) } } as any, (signer && signer.privateKeyHex) || owner.privateKeyHex);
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
  const rec = signRecord({ v: 1, k: 'flag', t: Date.now(), o: owner.pubkeyHex, d: { head, reason } } as any, owner.privateKeyHex);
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
  const rec = signRecord({ v: 1, k: 'flagclear', t: Date.now(), o: owner.pubkeyHex, d: { head } } as any, owner.privateKeyHex);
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
  const store = await storeActiveKeys(owner.privateKeyHex, storeNonce, owner.network); // KV_STORE_HASHED: the delist must land where the listing lives
  const rec = signRecord(makeDelist(kind, owner.pubkeyHex), owner.privateKeyHex);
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
  // KV_STORE_HASHED: a slot may hold coins at BOTH forms (old classic pledge + new hashed
  // top-ups). Sweep one batch from whichever form holds coins, classic first; the caller's
  // batch loop (kv_reclaim) keeps calling until both read 0.
  const { classic, hashed } = storeKeyForms(owner.privateKeyHex, storeNonce, owner.network);
  for (const store of [classic, hashed]) {
    const live = await getPledgeSompi(store.address, owner.network);
    if (live === 0n) continue;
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
  console.log('[Withdraw] pledge already 0 (both forms)');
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
  const rec = signRecord({ v: 1, k: 'grant', t: Date.now(), o: dev.pubkeyHex, d: { game, item, to: toPub, txid } } as any, dev.privateKeyHex);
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
  const rec = signRecord({ v: 1, k: 'grant', t: Date.now(), o: dev.pubkeyHex, d: { game, item, to: toPub, quad, txid: proof } } as any, dev.privateKeyHex);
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
