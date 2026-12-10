// ============================================================================
// KV_ID_COMMIT — identity anchored to the money seed by a hash commitment.
//
// Today your identity IS an exposed pubkey: a future quantum crack could forge
// your signatures and walk off with your name. This record flips the anchor:
// while the identity key is still uncrackable, it signs ONE on-chain statement
//   "the hash of my NEXT identity key is H"
// where the next key derives from the MONEY SEED (never shown anywhere). A
// thief who later cracks the old pubkey can forge old signatures - but cannot
// produce a key hashing to H. The rule every wallet can check:
//   when two claimants fight over an identity, the one who REVEALS a key
//   matching the EARLIEST committed hash wins (Kaspa's ordering is the clock).
// Limits, stated honestly: the commitment protects only if published BEFORE
// the old key is cracked (so: now), and it defends against cryptographic
// cracking, not against theft of the phone itself.
// ============================================================================
import * as SecureStore from 'expo-secure-store';
import { sha256 } from '@noble/hashes/sha256';
import { schnorr } from '@noble/curves/secp256k1';
import { bytesToHex, hexToBytes, utf8ToBytes } from '@noble/hashes/utils';

const TAG = 'KV-ID-NEXT-V1';

/** The successor identity key, derived one-way from the money seed. Requires the seed ACTIVE. */
export async function kvIdNextKey(n: number = 1): Promise<{ privateKeyHex: string; xonlyPubkeyHex: string } | null> {
  const HL = require('./kv_home_lane');
  if ((await HL.kvLaneSeedStatus()) !== 'active') return null;
  const seed = ((await SecureStore.getItemAsync('kv_lane_seed')) || '').toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(seed)) return null;
  const priv = sha256(utf8ToBytes(seed + TAG + String(n)));
  return { privateKeyHex: bytesToHex(priv), xonlyPubkeyHex: bytesToHex(schnorr.getPublicKey(priv)) };
}

/** KV_WOTS: the one-time hash-only key that will sign the retirement (seed-derived). */
export async function kvIdWotsSeed(n: number = 1): Promise<Uint8Array | null> {
  const HL = require('./kv_home_lane');
  if ((await HL.kvLaneSeedStatus()) !== 'active') return null;
  const seed = ((await SecureStore.getItemAsync('kv_lane_seed')) || '').toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(seed)) return null;
  return sha256(utf8ToBytes(seed + 'KV-WOTS-V1' + String(n)));
}
export async function kvIdWotsPk(n: number = 1): Promise<string | null> {
  const s = await kvIdWotsSeed(n); return s ? require('./kv_wots').wotsPublicKey(s) : null;
}

/** Domain-separated commitment hash of a successor key. */
export function kvIdCommitHash(successorXonlyHex: string): string {
  return bytesToHex(sha256(utf8ToBytes(TAG + '|' + successorXonlyHex.toLowerCase())));
}

/** Build + sign the commitment record (k:'identity', d.idnext) with the identity key. */
export async function kvIdCommitRecord(): Promise<{ record: any; payloadHex: string } | { error: string }> {
  const nk = await kvIdNextKey();
  if (!nk) return { error: 'Set up the money seed first (Receive -> Money seed) - the successor key derives from it.' };
  try {
    const P = require('./kaspa_payload');
    const priv = (await SecureStore.getItemAsync('kv_private_key')) || '';
    const pub = (await SecureStore.getItemAsync('kv_public_key')) || '';
    if (!/^[0-9a-f]{64}$/i.test(priv) || pub.length < 66) return { error: 'No identity key on this phone.' };
    // KV_ID_CHAIN: the anchor DECLARES the hash chain (d.chain) and is itself stamped
    // with the chain's first link - one record proves key, seed, and chain together.
    const IC = require('./kv_id_chain');
    const chain = await IC.kvChainTop();
    // KV_PROOF_LINK: a later anchor names the proof before it, so the run can't be reordered or trimmed
    let prev: string | null = null; try { prev = await require('./kv_id_spv').kvProofPrev(); } catch {}
    let wpk: string | null = null; try { wpk = await kvIdWotsPk(); } catch {} // KV_WOTS: hash-only retirement key, committed now
    const body: any = { k: 'identity', v: 1, o: pub, t: Date.now(), d: { idnext: kvIdCommitHash(nk.xonlyPubkeyHex), ...(chain ? { chain } : {}), ...(prev ? { prev } : {}), ...(wpk ? { wpk } : {}) } };
    const record = P.signRecord(await IC.kvChainStamp(body, pub), priv);
    return { record, payloadHex: P.buildPayloadHex(record) };
  } catch (e: any) { return { error: String(e?.message || e) }; }
}

/**
 * Commitment state from the CHAIN (the only view that counts):
 *  none      - no commitment published yet
 *  committed - earliest commitment at your address matches YOUR seed-derived successor
 *  foreign   - earliest commitment does NOT match (someone committed first, or a different
 *              seed made it) - do not publish over it; investigate
 * Throws on network failure - never guesses about identity.
 */
export async function kvIdCommitStatus(): Promise<{ state: 'none' | 'committed' | 'foreign'; count: number; earliestT?: number; earliestTxId?: string; earliestRecord?: any }> {
  const priv = (await SecureStore.getItemAsync('kv_private_key')) || '';
  const pub = (await SecureStore.getItemAsync('kv_public_key')) || '';
  if (!/^[0-9a-f]{64}$/i.test(priv) || pub.length < 66) throw new Error('No identity key on this phone.');
  const { kaspaAddressFromXOnly } = require('./wallet_registration_v2');
  const net = require('./kv_net').KV_NET as string;
  const addr = kaspaAddressFromXOnly(hexToBytes(pub.slice(2, 66)), net === 'mainnet' ? 'kaspa' : 'kaspatest');
  const base = net === 'mainnet' ? 'https://api.kaspa.org' : 'https://api-tn10.kaspa.org';
  const r = await fetch(base + '/addresses/' + encodeURIComponent(addr) + '/full-transactions?limit=200&resolve_previous_outpoints=no');
  if (!r.ok) throw new Error('could not read the chain (' + r.status + ') - try again');
  const txs: any[] = await r.json();
  if (!Array.isArray(txs)) throw new Error('could not read the chain - try again');
  const P = require('./kaspa_payload');
  const commits: Array<{ h: string; t: number; txId: string; rec: any }> = [];
  for (const tx of txs) {
    const rec = P.decodePayloadHex(tx && tx.payload);
    if (!rec || rec.k !== 'identity' || !rec.d || !rec.d.idnext) continue;
    if (String(rec.o).toLowerCase() !== pub.toLowerCase()) continue; // only records claiming to be this identity
    try { require('./kv_id_chain').kvChainNoteBlockTime(rec, Number(tx.block_time || 0)); } catch {} // KV_BACKDATE_FIX
    if (!P.verifyRecord(rec)) continue;                               // and actually signed by it
    commits.push({ h: String(rec.d.idnext).toLowerCase(), t: Number(tx.block_time || rec.t || 0), txId: String(tx.transaction_id || ''), rec });
  }
  if (!commits.length) return { state: 'none', count: 0 };
  commits.sort((a, b) => a.t - b.t); // earliest wins - Kaspa's ordering is the clock
  const nk = await kvIdNextKey();
  const mine = nk ? kvIdCommitHash(nk.xonlyPubkeyHex) : '';
  const st = { state: (commits[0].h === mine ? 'committed' : 'foreign') as 'committed' | 'foreign', count: commits.length, earliestT: commits[0].t, earliestTxId: commits[0].txId, earliestRecord: commits[0].rec };
  // KV_ID_CHAIN: the earliest anchor is the authoritative chain declaration - pin it.
  try { const ch = commits[0].rec && commits[0].rec.d && commits[0].rec.d.chain;
    if (ch && ch.top) { const IC = require('./kv_id_chain'); await IC.kvChainWarm();
      const pr = IC.kvChainPinFromAnchor(pub.slice(2), String(ch.top), Number(ch.n || 0), commits[0].t);
      if (pr === 'CONFLICT') (st as any).chainConflict = true; (st as any).chainTop = String(ch.top); } } catch {}
  // KV_ID_SPV: a committed identity should hold its pruning-proof bundle - capture it
  // while the tx is still fresh (best effort; the UI surfaces a merkle mismatch loudly).
  if (st.state === 'committed' && st.earliestTxId) {
    try {
      const SPV = require('./kv_id_spv');
      const stored: any = await SPV.kvStoredIdProof();
      // KV_ID_SPV v2: re-capture over any missing, pre-fix (v1) or mismatched bundle
      // while the tx is still inside the pruning window.
      if (!stored || stored.v !== 2 || !stored.merkleOkAtCapture) {
        const cap = await SPV.kvCaptureIdProof(st.earliestTxId, commits[0].rec, require('./kaspa_payload').buildPayloadHex(commits[0].rec), require('./kv_net').KV_NET);
        if (cap.merkleMismatch) (st as any).merkleMismatch = true;
        else if (cap.proof) (st as any).proofRecaptured = true;
      } else if (!stored.fullHeader && stored.blockHash) {
        // KV_BLOCK_POW: older good bundle - add the full header while nodes still hold the block
        const fh = await SPV.kvFetchFullHeader(stored.blockHash, require('./kv_net').KV_NET);
        if (fh) {
          stored.fullHeader = fh;
          await SPV.kvSaveIdProof(stored);
          (st as any).proofRecaptured = true;
        }
      }
      // KV_EVIDENCE: the other identity records get the same proof + stamp treatment
      try { await require('./kv_evidence').kvEvidenceTick(require('./kv_net').KV_NET); } catch {}
      // KV_OTS: second, independent clock - stamp once, then upgrade to Bitcoin when ready
      try { const ot = await SPV.kvProofOtsTick(); if (ot.bitcoin && ot.bitcoin.length) (st as any).bitcoinBlock = ot.bitcoin[0]; else if (ot.pending) (st as any).otsPending = true; } catch {}
    } catch {}
  }
  return st;
}

/**
 * Publish the commitment: one small self-send carrying the signed record. Payload txs ride
 * KV_PUBLIC_PROOF (funded from the public address), so the record sits in the identity
 * address's own history where anyone can find and verify it. Refuses if the chain already
 * holds a commitment (earliest wins - a second one would only add noise).
 */
export async function kvIdPublishCommit(): Promise<{ error?: string; txId?: string; already?: boolean; merkleMismatch?: boolean }> {
  const st = await kvIdCommitStatus();
  if (st.state === 'committed') return { already: true };
  if (st.state === 'foreign') return { error: 'The chain already holds a DIFFERENT commitment for this identity (earliest wins). Nothing was sent - investigate before anything else.' };
  const rec = await kvIdCommitRecord();
  if ('error' in rec) return { error: rec.error };
  const priv = (await SecureStore.getItemAsync('kv_private_key')) || '';
  const pub = (await SecureStore.getItemAsync('kv_public_key')) || '';
  const { kaspaAddressFromXOnly } = require('./wallet_registration_v2');
  const net = require('./kv_net').KV_NET as string;
  const addr = kaspaAddressFromXOnly(hexToBytes(pub.slice(2, 66)), net === 'mainnet' ? 'kaspa' : 'kaspatest');
  const res = await require('./kaspa_rest_tx').sendKaspaViaRest({
    senderAddress: addr, recipientAddress: addr, amountSompi: 20_000_000n,
    privateKeyHex: priv, network: net, payload: rec.payloadHex,
  });
  if (!res.success) return { error: res.error || 'send failed' };
  // KV_ID_SPV: capture the existence bundle while the tx is seconds old (retry briefly)
  let merkleMismatch = false;
  try {
    const SPV = require('./kv_id_spv');
    for (let t = 0; t < 5; t++) {
      await new Promise((r2) => setTimeout(r2, 2500));
      const cap = await SPV.kvCaptureIdProof(String(res.txId), rec.record, rec.payloadHex, net);
      if (cap.proof) { merkleMismatch = !!cap.merkleMismatch; break; }
    }
  } catch {}
  return { txId: res.txId, ...(merkleMismatch ? { merkleMismatch: true } : {}) };
}
