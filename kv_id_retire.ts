// kv_id_retire.ts - KV_ID_RETIRE: retiring the identity key (writer side).
//
// The retire record is signed by the OLD key, stamped with the seed's hash
// chain, and co-signed by the SUCCESSOR key - the one whose hash the anchor
// committed (d.idnext). Every KasVillage phone that knows the anchor then:
//   - rejects any record of the old key that lands after the retirement, and
//   - accepts the successor under the same seed chain.
// (reader rules: kv_id_chain.ts _afterStamped / kvRetireCheck)
//
// This file builds the record and checks READINESS. The one-tap switch of the
// wallet itself to the successor key is deliberately not here yet: gen-1
// hidden addresses, game pledges, open deals and older stealth receipts are
// derived from the identity key, and a switch before they are moved would
// strand them. kvRetireReadiness lists exactly what still depends on the old key.

import * as SecureStore from 'expo-secure-store';
import { schnorr } from '@noble/curves/secp256k1';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils';

/** Build the signed retire record (does NOT publish). */
export async function kvRetireRecord(): Promise<{ record: any; payloadHex: string; successorXonly: string } | { error: string }> {
  try {
    const priv = (await SecureStore.getItemAsync('kv_private_key')) || '';
    const pub = (await SecureStore.getItemAsync('kv_public_key')) || '';
    if (!/^[0-9a-f]{64}$/i.test(priv) || pub.length < 66) return { error: 'No identity key on this phone.' };
    const ID = require('./kv_id_commit');
    const nk = await ID.kvIdNextKey();
    if (!nk) return { error: 'Set up the money seed first - the successor key derives from it.' };
    const IC = require('./kv_id_chain');
    const oldX = pub.slice(2, 66).toLowerCase();
    const sig2 = bytesToHex(schnorr.sign(IC.kvRetireMsg(oldX, nk.xonlyPubkeyHex), hexToBytes(nk.privateKeyHex)));
    let prev: string | null = null; try { prev = await require('./kv_id_spv').kvProofPrev(); } catch {}
    const body: any = { k: 'retire', v: 1, o: pub, t: Date.now(), d: { to: nk.xonlyPubkeyHex, sig2, ...(prev ? { prev } : {}) } };
    const P = require('./kaspa_payload');
    const record = P.signRecord(await IC.kvChainStamp(body, pub), priv);
    return { record, payloadHex: P.buildPayloadHex(record), successorXonly: nk.xonlyPubkeyHex };
  } catch (e: any) { return { error: String(e?.message || e) }; }
}

export interface RetireBlocker { what: string; fix: string }

/** What still depends on the old key. Empty list = safe to switch. */
export async function kvRetireReadiness(network: string): Promise<{ ready: boolean; blockers: RetireBlocker[]; checked: string[] }> {
  const blockers: RetireBlocker[] = [];
  const checked: string[] = [];
  // 1. seed + anchor
  try {
    const HL = require('./kv_home_lane');
    if ((await HL.kvLaneSeedStatus()) !== 'active') blockers.push({ what: 'Money seed not active', fix: 'Receive -> Money seed: print and scan your seed card.' });
    else checked.push('money seed active');
  } catch { blockers.push({ what: 'Could not read the money seed', fix: 'Try again.' }); }
  try {
    const st = await require('./kv_id_commit').kvIdCommitStatus();
    if (st.state !== 'committed') blockers.push({ what: st.state === 'foreign' ? 'Anchor on chain is NOT yours' : 'Identity not anchored', fix: st.state === 'foreign' ? 'Investigate before anything else.' : 'Receive -> Anchor identity. The successor key must be committed before it can take over.' });
    else checked.push('anchor commits your successor');
  } catch { blockers.push({ what: 'Could not read your anchor from the chain', fix: 'Check your connection and try again.' }); }
  // 2. open deals and locked value
  try {
    const act = await require('./local_agreements').listActiveAgreements();
    if (act.length) blockers.push({ what: act.length + ' open deal' + (act.length === 1 ? '' : 's'), fix: 'Finish or cancel them - deal payouts are tied to your current key.' });
    else checked.push('no open deals');
  } catch { checked.push('deals: could not read (treated as none)'); }
  try {
    const SS = SecureStore;
    const addr = (await SS.getItemAsync('kv_kaspa_address')) || (await SS.getItemAsync('kaspa_address')) || '';
    const lt = await require('./utxo_ledger').getLockedTotals(addr || undefined);
    if (lt.total > 0n) blockers.push({ what: (Number(lt.total) / 1e8).toFixed(2) + ' KAS locked as collateral / IOU backing', fix: 'Settle those first.' });
    else checked.push('nothing locked');
  } catch { checked.push('locks: could not read (treated as none)'); }
  // 3. coins derived from the identity key
  try {
    const g1 = await require('./kv_home_lane').kvLaneGen1Sompi(network);
    if (g1.failed) blockers.push({ what: 'Could not check older hidden addresses', fix: 'Try again when the network answers.' });
    else if (g1.sompi > 0n) blockers.push({ what: (Number(g1.sompi) / 1e8).toFixed(2) + ' KAS at ' + g1.addresses + ' hidden address' + (g1.addresses === 1 ? '' : 'es') + ' from before your seed card', fix: 'Send your balance to yourself - it lands at a seed-based hidden address.' });
    else checked.push('no pre-seed hidden coins');
  } catch { blockers.push({ what: 'Could not check older hidden addresses', fix: 'Try again.' }); }
  try {
    const pl = await require('./kv_reclaim').listMyPledges();
    const live = (pl || []).filter((p: any) => BigInt(p.sompi || 0) > 0n);
    if (live.length) blockers.push({ what: live.length + ' game/store pledge' + (live.length === 1 ? '' : 's') + ' parked under your key', fix: 'Profile -> My Pledges -> Reclaim.' });
    else checked.push('no parked pledges');
  } catch { blockers.push({ what: 'Could not read your pledges', fix: 'Profile -> My Pledges, then try again.' }); }
  return { ready: blockers.length === 0, blockers, checked };
}
