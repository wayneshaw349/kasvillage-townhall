// ============================================================================
// KV_DEAL_KEYS — one-time escrow keys per agreement.
//
// Why: the 2-of-2 escrow aggregate used to be built from both parties' STATIC
// identity pubkeys, so one slow quantum crack of either public key exposed
// every escrow that party ever funds. Now each deal uses a FRESH pair:
//   dealPriv = sha256(seed + 'KV-DEAL-KEY-V1' + agrId)
// derived from the money seed (never on chain), born for one agreement, dead
// after it. A cracked identity key finds nothing to derive - the escrow drops
// to the front-run-only tier like everything else.
//
// Authorization: a one-time key means nothing by itself, so each party sends a
// TOKEN welding their deal key to their identity:
//   KVDK1|agrId|dealPub|idXonly|ci|cl|cn|sig
// where sig is the identity key's schnorr signature over the whole statement
// and (ci,cl,cn) is a KV_ID_CHAIN link - the token proves key AND seed, and a
// reused link with different content trips the chain alarm. Tokens are cached
// per agreement so one deal consumes exactly one link per side.
//
// Compat: no token (old app, or no seed) = static keys, exactly today's flow.
// Restore: the deal priv re-derives from seed + agrId - a restored phone needs
// its seed card scanned before it can sign a deal-key ceremony.
// ============================================================================
import * as SecureStore from 'expo-secure-store';
import { sha256 } from '@noble/hashes/sha256';
import { schnorr, secp256k1 } from '@noble/curves/secp256k1';
import { bytesToHex, hexToBytes, utf8ToBytes } from '@noble/hashes/utils';

const TAG = 'KV-DEAL-KEY-V1';

/** This phone's one-time key for an agreement. Null until the seed card is verified. */
export async function kvDealKey(agrId: string): Promise<{ privateKeyHex: string; pubkeyHex: string; xonlyPubkeyHex: string } | null> {
  const id = String(agrId || '').trim();
  if (!id) return null;
  const seed = await require('./kv_home_lane').kvSeedHexIfActive();
  if (!seed) return null;
  const priv = sha256(utf8ToBytes(seed + TAG + id));
  return {
    privateKeyHex: bytesToHex(priv),
    pubkeyHex: bytesToHex(secp256k1.getPublicKey(priv, true)),
    xonlyPubkeyHex: bytesToHex(schnorr.getPublicKey(priv)),
  };
}

const _msg = (agrId: string, dealPub: string, idX: string, ci: number, cl: string, cn: number) =>
  sha256(utf8ToBytes('KVDK1|' + agrId + '|' + dealPub.toLowerCase() + '|' + idX.toLowerCase() + '|' + ci + '|' + cl.toLowerCase() + '|' + cn));

/** Mint (or re-fetch) my authorization token for this agreement. One chain link per
 *  deal: the token is cached, so re-copying a proposal never burns another link. */
export async function kvDealToken(agrId: string): Promise<string | null> {
  const id = String(agrId || '').trim();
  if (!id) return null;
  try { const c = await SecureStore.getItemAsync('kv_dealtok_' + id); if (c && c.startsWith('KVDK1|')) return c; } catch {}
  const dk = await kvDealKey(id);
  if (!dk) return null;
  const idPriv = (await SecureStore.getItemAsync('kv_private_key')) || '';
  if (!/^[0-9a-f]{64}$/i.test(idPriv)) return null;
  const idX = bytesToHex(schnorr.getPublicKey(hexToBytes(idPriv)));
  const IC = require('./kv_id_chain');
  const r = await IC.kvChainReveal(); // persists the counter BEFORE the link leaves
  if (!r) return null;
  const sig = bytesToHex(schnorr.sign(_msg(id, dk.pubkeyHex, idX, r.ci, r.cl, r.cn), hexToBytes(idPriv)));
  const tok = ['KVDK1', id, dk.pubkeyHex, idX, r.ci, r.cl, r.cn, sig].join('|');
  try { await SecureStore.setItemAsync('kv_dealtok_' + id, tok); } catch {}
  return tok;
}

/** Verify a counterparty's token: right agreement, right identity, identity-signed,
 *  and the chain link checks against their pinned chain (TOFU-pins on first contact).
 *  Returns their one-time deal pubkey (33-byte compressed hex) or null. */
export function kvDealTokenVerify(token: string, expectIdPubkey: string, expectAgrId: string): { dealPub: string } | null {
  try {
    const p = String(token || '').trim().split('|');
    if (p.length !== 8 || p[0] !== 'KVDK1') return null;
    const [, agrId, dealPub, idX, ciS, cl, cnS, sig] = p;
    if (agrId !== String(expectAgrId || '').trim()) return null;
    if (!/^0[23][0-9a-f]{64}$/i.test(dealPub) || !/^[0-9a-f]{64}$/i.test(idX) || !/^[0-9a-f]{128}$/i.test(sig)) return null;
    const want = (String(expectIdPubkey || '').length === 66 ? String(expectIdPubkey).slice(2) : String(expectIdPubkey || '')).toLowerCase();
    if (idX.toLowerCase() !== want) return null;                       // token must be from THE party I'm dealing with
    const ci = parseInt(ciS, 10), cn = parseInt(cnS, 10);
    if (!Number.isInteger(ci) || !Number.isInteger(cn)) return null;
    if (!schnorr.verify(hexToBytes(sig), _msg(agrId, dealPub, idX, ci, cl, cn), hexToBytes(idX.toLowerCase()))) return null;
    // KV_ID_CHAIN gate: proves the SEED, and alarms if this link was ever used for anything else
    const IC = require('./kv_id_chain');
    const g = IC.kvChainGateSync({ o: idX.toLowerCase(), t: Date.now(), ci, cl: cl.toLowerCase(), cn, sig });
    if (!g.ok) { console.warn('[DealKeys] token chain-link refused:', g.why); return null; }
    return { dealPub: dealPub.toLowerCase() };
  } catch { return null; }
}
