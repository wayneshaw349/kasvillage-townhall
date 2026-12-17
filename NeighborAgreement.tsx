import { validateContentText } from './content_validator';
// ============================================================================
// KASVILLAGE EXPO - MARKETPLACE & NEIGHBOR AGREEMENT
// ============================================================================
// UI Component for Neighbor Agreements (2-of-2 FROST multisig)
// FROST crypto/P2P logic imported from frost_complete.ts
// ============================================================================

import IOUBalanceSheetModal from './IOUBalanceSheetShare';
import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  Dimensions,
  PixelRatio,
  TextInput,
  Modal,
  Alert,
  ActivityIndicator,
  Linking,
  Keyboard,
} from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { useKasPrice } from './kas_price_feed'; // KV_USD_DEAL
import * as Crypto from 'expo-crypto';
import {
  X,
  ShoppingBag,
  Store,
  Lock,
  Unlock,
  CheckCircle,
  AlertTriangle,
  Users,
  Handshake,
  Clock,
  ChevronRight,
  Shield,
  RefreshCw,
  Hourglass,
  Coins,
  Bluetooth,
  Wifi,
  QrCode,
  Globe,
  Server,
} from 'lucide-react-native';

// Kaspa unified module
import {
  sendSompi,
  getBalance,
  getSpendableBalance,
  estimateSendFee,
  setNetwork,
  getExplorerUrl,
} from './kaspa_unified';

// Neighbor relay for partial TX exchange
import {
  postPartialTx,
  fetchPartialTx,
  pollForPartialTx,
  clearPartialTx,
  checkRelayStatus,
  PartialTxPayload,
  RelayMethod,
} from './neighbor_relay';


// FROST 2-of-2 complete module (all crypto + P2P methods)
import {// Types
  KaspaNetwork,
  FrostAddress,
  FrostPartialSig,
  ExchangeMethod,
  PeerInfo,
  ExchangeProgress,
  // Local derivation
  deriveFrostAddressLocal,
  generateVerificationCode,
  verifyFrostAddress,
  // Signatures
  aggregatePartialSigs,
  // L1 Inscriptions
  inscribeFrostEvent,
  // Exchange methods
  generatePubkeyQR,
  parsePubkeyQR,
  scanForBlePeers,
  advertiseBleForFrost,
  exchangePubkeyViaBle,
  startWifiP2PServer,
  connectToWifiPeer,
  getLocalIP,
  getTailscaleIP,
  isTailscaleFunnelAvailable,
  startTailscaleFunnel,
  openTailscaleApp,
  exchangeViaTownhall,
  // High-level
  exchangePubkeys,
  createFrostAgreement,
  cleanup as cleanupFrost, aggregateToAddress, kvIsHashedAddr} from './frost_complete';
import { buildRecord as srBuild, signRecord as srSign, verifyRecordSig as srVerify, appendRecord as srAppend, descHash as srDescHash } from './stat_records';
import { validateEscrowDestination } from './frost_complete';
import { sendPushToCounterparty } from './push_notifications';

// REST API for real L1 transactions
import { sendKaspaViaRest, broadcastPreparedTx, computeTxId } from './kaspa_rest_tx';
import { canonicalVerify, canonicalToContract, canonicalSendAmount, canonicalSendsFirst, normalizeAgreement, canonicalCanCreatePartialSig, canonicalCanCosign, canonicalDetermineRole } from './canonical_agreement';
import { isPureP2PK, canonicalCommit, verifyCommitment, releaseExpiredCommitments, releaseCommitment, markLocked, isAlreadyCommitted, syncLedger, reservePreparedInputs, releasePreparedInputs } from './utxo_ledger';
import { generateProposal, parseProposal, verifyProposalForMe, parseReleaseKey } from './kv_proposal';
import { loadMainWallet } from './kasvillage_cold_wallet';
import { uploadPerTxProof } from './wallet_merkle_archive';
import { uploadToIrys } from './arweave_upload';
import { encryptPartialSig, decryptPartialSig } from './frost_encrypted_relay';
import { computeSighash, buildCanonicalFrostTx, canonicalSighash } from './kaspa_rest_tx';
import KvQuote from './kv_quotes'; // KV_QUOTES
import { hexToBytes as h2b, bytesToHex as b2h } from '@noble/hashes/utils';
import * as _secpNA from '@noble/secp256k1';
function secpPub(privHex: string): Uint8Array { return (_secpNA as any).getPublicKey(h2b(privHex), true); }
import { blake2b as blk } from '@noble/hashes/blake2b';
import { secp256k1 as secpCurve } from '@noble/curves/secp256k1';
import { proposeAgreement, acceptAgreement, confirmAgreement, getAgreementStatus, recordCollateral, listMyAgreements, queryAgreementsFromArweave, queryCounterpartyAgreed, inscribeAgreementToArweave, postFrostR, getFrostR, listProposedAgreements, submitPartialSig } from './townhall_client';
import { getUserStats } from './wallet_registration_v2';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { upsertAgreement as laUpsert, advanceStep as laStep, abortAgreement as laAbort, recordArweaveTx as laArTx, listActiveAgreements, derivePhase, routeForPhase, recordPayload } from './local_agreements';
import * as _KvRealClipboard from 'expo-clipboard';
const Clipboard = require('./kv_deal_share').kvDealClipboard(_KvRealClipboard); // KV_DEAL_SHARE: copies as before, then offers link / QR
import { kvDropTitle, kvTitled, DealTracker, PlainReceipt, kvReceiptText, KvPasteBtn, KvSwipeCard, KvBusyOverlay } from './kv_deal_ui'; // KV_DEAL_UI (display only)

import {
  STEPS,
  K_DESTROY_STEPS,
  buyerBuildTemplate,
  sellerSignTemplate,
  buyerAggregate,
  parseTemplate,
  parseResponse,
  encodeTemplate,
  generateNonce,
  encodeResponse,
  verifyTemplate,
  deriveAggregateKey,
  deriveAddress,
  // [REMOVED] verificationCode alias - use generateVerificationCode from frost_complete
  computeAgrId,
  buildTxBody,
  buildSellerRefund,
  buildKillTx,
  cosignRefundTemplate,
  verifyRefundTemplate,
  cosignKillTemplate,
  verifyKillTemplate,
  p2pkScript,
  escrowScriptForAddress,
  buildReleaseTemplate as buildReleaseTemplateFn,
  computeReleaseOutputs,
  ReleaseMode,
  MIN_FEE_SOMPI,
  SUBNETWORK_NATIVE,
  classifyTemplateOutputs,
  canTransition,
} from './canonical_agreement_steps';

declare var global: any;
const AGR_SESSION_KEY = 'kv_agreement_session';

interface AgreementSession {
  step: number;
  role: 'buyer' | 'seller' | null;
  agreementType: 'simple' | 'trade' | 'join' | null;
  contract: any;
  buyerLocked: boolean;
  sellerLocked: boolean;
  counterpartyAddress: string | null;
  counterpartyKaspaAddr: string;
  savedAt: number;
}

async function saveAgreementSession(session: AgreementSession): Promise<void> {
  try {
    const serializable = { ...session, contract: { ...session.contract, frostData: session.contract.frostData ? { address: session.contract.frostData.address, aggregatedPubkey: session.contract.frostData.aggregatedPubkey, network: session.contract.frostData.network, pubkeyA: session.contract.frostData.pubkeyA, pubkeyB: session.contract.frostData.pubkeyB, sessionId: session.contract.frostData.sessionId || session.contract.agreementId, verificationCode: session.contract.frostData.verificationCode || '', createdAt: session.contract.frostData.createdAt || 0 } : undefined } };
    await AsyncStorage.setItem(AGR_SESSION_KEY, JSON.stringify(serializable));
  } catch {}
}


async function archiveAgreementSession(reason: string): Promise<void> {
  try {
    const session = await loadAgreementSession();
    if (!session) return;
    const archiveKey = 'kv_agreement_archive';
    const existing = JSON.parse(await AsyncStorage.getItem(archiveKey) || '[]');
    existing.push({ ...session, archivedAt: Date.now(), archiveReason: reason });
    if (existing.length > 20) existing.shift();
    await AsyncStorage.setItem(archiveKey, JSON.stringify(existing));
  } catch {}
}

async function loadAgreementSession(): Promise<AgreementSession | null> {
  try {
    const json = await AsyncStorage.getItem(AGR_SESSION_KEY);

    if (!json) return null;
    const session: AgreementSession = JSON.parse(json);
    // Expire after 24h
    if (Date.now() - session.savedAt > 24 * 60 * 60 * 1000) {
      await AsyncStorage.removeItem(AGR_SESSION_KEY);
      return null;
    }
    return session;
  } catch { return null; }
}

async function clearAgreementSession(): Promise<void> {
  try { await AsyncStorage.removeItem(AGR_SESSION_KEY); } catch {}
}

// Kaspa targets 10 blocks/sec, so DAA advances ~10 per second — NOT 1.
// Every timeout is expressed in DAA, so minutes must convert at 600, not 60.
const DAA_PER_MIN = 600;
// The kill tx spends the seller funding output A and pays it straight back to
// escrow. So once it lands, the escrow sole UTXO is the kill own output - an id
// we can compute rather than take on the seller word. That turns "is the refund
// dead?" into an L1 question with three answers instead of two:
//   escrow === predictedTxId     -> A is live, refund can fire, do NOT fund
//   escrow === computeTxId(kill) -> A is spent, refund is dead, safe to fund
//   neither                      -> this kill tx has nothing to do with this
//                                   escrow. A seller-supplied predictedTxId is
//                                   not evidence of anything.
// Returns '' on any malformed input, which makes every caller refuse to fund.
function killTxIdOf(txBody: any): string {
  try {
    const _t = txBody && txBody.transaction;
    if (!_t || !Array.isArray(_t.inputs) || !Array.isArray(_t.outputs)) return '';
    if (_t.inputs.length === 0 || _t.outputs.length === 0) return '';
    return computeTxId({
      version: Number(_t.version || 0),
      inputs: _t.inputs.map((i: any) => ({
        prevTxId: String((i && i.previousOutpoint && i.previousOutpoint.transactionId) || ''),
        prevIndex: Number((i && i.previousOutpoint && i.previousOutpoint.index) || 0),
        sequence: BigInt((i && i.sequence) || '0'),
      })),
      outputs: _t.outputs.map((o: any) => ({
        amount: BigInt((o && o.amount) || '0'),
        scriptVersion: Number((o && o.scriptPublicKey && o.scriptPublicKey.version) || 0),
        scriptHex: String((o && o.scriptPublicKey && o.scriptPublicKey.scriptPublicKey) || ''),
      })),
      lockTime: BigInt(_t.lockTime || '0'),
      subnetworkId: String(_t.subnetworkId || '0000000000000000000000000000000000000000'),
      gas: BigInt(_t.gas || '0'),
      payloadHex: String(_t.payload || ''),
    });
  } catch (e) { console.warn('[Kill-Gate] killTxIdOf failed:', e); return ''; }
}
// In-flight guard for the buyer's auto-send. Module scope on purpose: it must survive
// the 10s poll re-firing, but NOT an app restart — after a restart the escrow's utxo
// count is the honest answer, and a durable flag could only lie.
const _sendInFlight = { current: new Set() };
const FROST_ACTIVE_KEY = 'kv_frost_active_list';

interface FrostActiveEntry {
  agrId: string;
  frostAddr: string;
  role: 'buyer' | 'seller';
  step: number;
  buyerAmount: number;
  sellerAmount: number;
  buyerPubkey: string;
  sellerPubkey: string;
  description: string;
  createdAt: number;
  timeoutN?: number;
}

async function addToFrostList(entry: FrostActiveEntry): Promise<void> {
  try {
    const list = await getFrostList();
    const existing = list.findIndex(e => e.agrId === entry.agrId);
    if (existing >= 0) list[existing] = entry; else list.push(entry);
    await AsyncStorage.setItem(FROST_ACTIVE_KEY, JSON.stringify(list));
  } catch {}
}

async function getFrostList(): Promise<FrostActiveEntry[]> {
  try {
    const json = await AsyncStorage.getItem(FROST_ACTIVE_KEY);
    return json ? JSON.parse(json) : [];
  } catch { return []; }
}

async function updateFrostEntry(agrId: string, updates: Partial<FrostActiveEntry>): Promise<void> {
  try {
    const list = await getFrostList();
    const idx = list.findIndex(e => e.agrId === agrId);
    if (idx >= 0) { list[idx] = { ...list[idx], ...updates }; await AsyncStorage.setItem(FROST_ACTIVE_KEY, JSON.stringify(list)); }
  } catch {}
}

async function removeFrostEntry(agrId: string): Promise<void> {
  try {
    const list = await getFrostList();
    await AsyncStorage.setItem(FROST_ACTIVE_KEY, JSON.stringify(list.filter(e => e.agrId !== agrId)));
  } catch {}
}


// Re-export types for external use
export type { KaspaNetwork, FrostAddress, ExchangeMethod };

// ============================================================================
// RESPONSIVE SCALER
// ============================================================================
const { width: SCREEN_WIDTH } = Dimensions.get('window');
const BASE_WIDTH = 393;
const scale = Math.min(SCREEN_WIDTH / BASE_WIDTH, 1.2);

const rs = {
  s: (size: number) => Math.round(size * scale),
  font: (size: number) => Math.round(size * scale * (PixelRatio.getFontScale() > 1 ? 0.9 : 1)),
};

// ============================================================================
// COLORS
// ============================================================================
const COLORS = {
  cardBg: '#FFF8F0',
  white: '#FFFFFF',
  black: '#000000',
  
  stone50: '#fafaf9',
  stone100: '#f5f5f4',
  stone200: '#e7e5e4',
  stone300: '#d6d3d1',
  stone400: '#a8a29e',
  stone500: '#78716c',
  stone600: '#57534e',
  stone700: '#44403c',
  stone800: '#292524',
  stone900: '#1c1917',
  
  amber50: '#fffbeb',
  amber100: '#fef3c7',
  amber200: '#fde68a',
  amber300: '#fcd34d',
  amber400: '#fbbf24',
  amber500: '#f59e0b',
  amber600: '#d97706',
  amber700: '#b45309',
  amber800: '#92400e',
  amber900: '#78350f',
  
  indigo50: '#eef2ff',
  indigo100: '#e0e7ff',
  indigo200: '#c7d2fe',
  indigo300: '#a5b4fc',
  indigo500: '#6366f1',
  indigo600: '#4f46e5',
  indigo700: '#4338ca',
  indigo800: '#3730a3',
  indigo900: '#312e81',
  
  green50: '#f0fdf4',
  green100: '#dcfce7',
  green200: '#bbf7d0',
  green300: '#86efac',
  green500: '#22c55e',
  green600: '#16a34a',
  green700: '#15803d',
  green800: '#166534',
  
  blue50: '#eff6ff',
  blue100: '#dbeafe',
  blue200: '#bfdbfe',
  blue300: '#93c5fd',
  blue500: '#3b82f6',
  blue600: '#2563eb',
  blue700: '#1d4ed8',
  blue800: '#1e40af',
  
  red50: '#fef2f2',
  red100: '#fee2e2',
  red200: '#fecaca',
  red300: '#fca5a5',
  red500: '#ef4444',
  red600: '#dc2626',
  red700: '#b91c1c',
  red800: '#991b1b',
  
  purple600: '#9333ea',
};

// ============================================================================
// CONSTANTS
// ============================================================================
const DEFAULT_STARTING_XP = 150;
const SNAIL_THRESHOLD = 150;
const XP_THRESHOLD_IOU_ACCESS = 150;

const API_BASE = 'https://api.kasvillage.dev';

// ============================================================================
// TYPES
// ============================================================================
interface Contract {
  itemPriceKas: number;
  sellerCommitmentKas: number;
  timeoutMinutes?: number;
  timeoutN?: number;
  stipulations: string;
  itemDescription: string;
  expiryHours: number;
  multisigAddress?: string;
  frostData?: FrostAddress;
  agreementId?: string;
  buyerPubkey?: string;
  sellerPubkey?: string;
  counterpartyPubkey?: string;
  buyerLockTxId?: string;
  sellerLockTxId?: string;
  partialReleaseTx?: string;
  shippingCenter?: string;
  releaseRecipient?: string;
  releaseTxId?: string;
  releaseExplorerUrl?: string;
  arweaveTxId?: string;
  buyerDealPub?: string;   // KV_DEAL_KEYS: one-time ceremony keys (compressed hex) when the deal runs on them
  sellerDealPub?: string;
  // New FROST fields
  verificationCode?: string;
  exchangeMethod?: ExchangeMethod;
  inscriptionTxId?: string;
}

// KV_STAT_V2_FIELDS: values bound into v2 stat records. Both phones must derive them
// identically from the shared proposal: timeoutN is the proposal's N (buyer: floor(min*600),
// seller: parsed N); description is the proposal's description text (buyer appends the
// ' - Ship to:' suffix exactly as the proposal did; the seller's itemDescription already holds
// the full proposal text). A resumed seller whose description fell back to the agrId binds ''.
// KV_DEAL_KEYS: the ceremony keys for an agreement. Null = static mode (today's flow).
// In deal mode my own one-time priv re-derives from seed + agrId, so a restored phone
// must scan its seed card before it can sign - we THROW with that message rather than
// silently falling back to static keys (which would derive the wrong escrow).
async function kvCeremony(agrId: string, c: Contract): Promise<null | { buyerPub: string; sellerPub: string; myPriv: string }> {
  let b = String((c as any).buyerDealPub || ''), sp = String((c as any).sellerDealPub || '');
  if (!b || !sp) { try { const j = JSON.parse((await SecureStore.getItemAsync('kv_dealpubs_' + agrId)) || 'null'); if (j && j.b && j.s) { b = String(j.b); sp = String(j.s); } } catch {} }
  if (!b || !sp) return null;
  const DK = require('./kv_deal_keys');
  const mine = await DK.kvDealKey(agrId);
  if (!mine) throw new Error('This agreement runs on one-time keys derived from your money seed, but the seed is not active on this phone. Scan your seed card (Receive -> Money seed), then try again. Nothing was signed.');
  const mx = String(mine.pubkeyHex).toLowerCase();
  if (mx !== b.toLowerCase() && mx !== sp.toLowerCase()) throw new Error('Your seed does not produce either of this agreement\'s one-time keys - wrong seed card for this deal. Nothing was signed.');
  return { buyerPub: b, sellerPub: sp, myPriv: mine.privateKeyHex };
}

function kvStatTimeoutN(c: Contract): number {
  const n = Number(c.timeoutN || 0);
  return n > 0 ? Math.floor(n) : Math.floor((c.timeoutMinutes || 5) * DAA_PER_MIN);
}
function kvStatDescription(c: Contract): string {
  const d = (c.itemDescription || '') + (c.shippingCenter ? ' - Ship to: ' + c.shippingCenter : '');
  const id = c.agreementId || '';
  return (id && (d === id || d === id.slice(0, 12))) ? '' : d;
}
// KV_FUND_CHAIN_CHECK: local kv_funded_ is only a hint (it is deleted on any broadcast error,
// and a lost response leaves it unset even though the funding tx landed). Before anything
// that could build a SECOND funding tx, ask the chain: the predicted funding txid, the escrow
// UTXOs, and (optionally) whether the frozen funding tx's wallet inputs are still unspent.
//   'funded'   - predicted tx is known to the indexer or its outpoint sits in the escrow.
//   'unfunded' - definitively absent: no tx, escrow empty, inputs (if checked) still unspent.
//   'unknown'  - network error or an ambiguous state; callers must NOT rebuild on this.
async function kvCheckEscrowFunded(o: { network: string; frostAddr: string; predictedTxId: string; preparedTx?: any; walletAddr?: string }): Promise<'funded' | 'unfunded' | 'unknown'> {
  const api = String(o.network || 'testnet-10').includes('testnet') ? 'https://api-tn10.kaspa.org' : 'https://api.kaspa.org';
  let unknown = false;
  try {
    if (o.predictedTxId) {
      const r = await fetch(api + '/transactions/' + o.predictedTxId + '?resolve_previous_outpoints=no');
      if (r.ok) { const j: any = await r.json().catch(() => null); if (j && (j.transaction_id || j.transactionId)) return 'funded'; }
      else if (r.status !== 404) unknown = true;
    }
    if (!o.frostAddr || o.frostAddr.length < 20) return 'unknown';
    const ur = await fetch(api + '/addresses/' + o.frostAddr + '/utxos');
    if (!ur.ok) return 'unknown';
    const uu: any = await ur.json();
    if (Array.isArray(uu) && uu.length > 0) {
      if (o.predictedTxId && uu.some((u: any) => u?.outpoint?.transactionId === o.predictedTxId)) return 'funded';
      return 'unknown'; // escrow holds something we cannot attribute - never rebuild over it
    }
    const ins: any[] = Array.isArray(o.preparedTx?.inputs) ? o.preparedTx.inputs : [];
    if (o.walletAddr && ins.length) {
      const wr = await fetch(api + '/addresses/' + o.walletAddr + '/utxos');
      if (!wr.ok) return 'unknown';
      const wu: any = await wr.json();
      const have = new Set((Array.isArray(wu) ? wu : []).map((u: any) => String(u?.outpoint?.transactionId) + ':' + Number(u?.outpoint?.index)));
      if (ins.some((i: any) => !have.has(String(i?.previousOutpoint?.transactionId) + ':' + Number(i?.previousOutpoint?.index)))) return 'unknown'; // inputs spent: funding may be landing
    }
  } catch { return 'unknown'; }
  return unknown ? 'unknown' : 'unfunded';
}
function kvStatEscrowTxId(templateB64: string): string {
  try { const u0 = (JSON.parse(atob(templateB64)) as any)?.u?.[0]; return String((u0 && (u0.t || u0.txId)) || ''); } catch { return ''; }
}

interface UserStats {
  xp: number;
  successes: number;
  deadlocks: number;
}

// ============================================================================
// EXCHANGE METHOD SELECTOR COMPONENT
// ============================================================================
interface ExchangeMethodSelectorProps {
  selected: ExchangeMethod | null;
  onSelect: (method: ExchangeMethod) => void;
  tailscaleAvailable: boolean;
}

const ExchangeMethodSelector: React.FC<ExchangeMethodSelectorProps> = ({
  selected,
  onSelect,
  tailscaleAvailable,
}) => {
  const methods: { id: ExchangeMethod; label: string; icon: any; desc: string; security: string }[] = [
    { id: 'qr', label: 'QR Code', icon: QrCode, desc: 'Scan in person', security: 'Best' },
    { id: 'ble', label: 'Bluetooth', icon: Bluetooth, desc: 'Nearby device', security: 'Good' },
    { id: 'wifi', label: 'WiFi P2P', icon: Wifi, desc: 'Same network', security: 'Good' },
    { id: 'tailscale', label: 'Tailscale', icon: Globe, desc: 'Remote + verify', security: 'Good' },
    { id: 'townhall', label: 'TownHall', icon: Server, desc: 'Easy fallback', security: 'OK' },
  ];

  return (
    <View style={exchangeStyles.container}>
      <Text style={exchangeStyles.title}>Choose Exchange Method</Text>
      <Text style={exchangeStyles.subtitle}>How will you exchange pubkeys with counterparty?</Text>
      
      {methods.map((m) => {
        const Icon = m.icon;
        const isSelected = selected === m.id;
        const isDisabled = m.id === 'tailscale' && !tailscaleAvailable;
        
        return (
          <TouchableOpacity
            key={m.id}
            style={[
              exchangeStyles.option,
              isSelected && exchangeStyles.optionSelected,
              isDisabled && exchangeStyles.optionDisabled,
            ]}
            onPress={() => !isDisabled && onSelect(m.id)}
            disabled={isDisabled}
          >
            <View style={exchangeStyles.optionIcon}>
              <Icon size={24} color={isSelected ? COLORS.indigo600 : COLORS.stone500} />
            </View>
            <View style={exchangeStyles.optionContent}>
              <Text style={[exchangeStyles.optionLabel, isSelected && exchangeStyles.optionLabelSelected]}>
                {m.label}
              </Text>
              <Text style={exchangeStyles.optionDesc}>{m.desc}</Text>
            </View>
            <View style={[
              exchangeStyles.securityBadge,
              { backgroundColor: m.security === 'Best' ? COLORS.green100 : m.security === 'Good' ? COLORS.blue100 : COLORS.amber100 }
            ]}>
              <Text style={[
                exchangeStyles.securityText,
                { color: m.security === 'Best' ? COLORS.green700 : m.security === 'Good' ? COLORS.blue700 : COLORS.amber700 }
              ]}>
                {m.security}
              </Text>
            </View>
          </TouchableOpacity>
        );
      })}
      
      {!tailscaleAvailable && (
        <TouchableOpacity style={exchangeStyles.installTailscale} onPress={openTailscaleApp}>
          <Text style={exchangeStyles.installText}>Install Tailscale for remote P2P →</Text>
        </TouchableOpacity>
      )}
    </View>
  );
};

const exchangeStyles = StyleSheet.create({
  container: {
    marginBottom: 16,
  },
  title: {
    fontSize: 16,
    fontWeight: 'bold',
    color: '#1c1917',
    marginBottom: 4,
  },
  subtitle: {
    fontSize: 12,
    color: '#78716c',
    marginBottom: 12,
  },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#fafaf9',
    borderRadius: 12,
    borderWidth: 2,
    borderColor: '#e7e5e4',
    padding: 12,
    marginBottom: 8,
  },
  optionSelected: {
    borderColor: '#4f46e5',
    backgroundColor: '#eef2ff',
  },
  optionDisabled: {
    opacity: 0.5,
  },
  optionIcon: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#fff',
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 12,
  },
  optionContent: {
    flex: 1,
  },
  optionLabel: {
    fontSize: 14,
    fontWeight: '600',
    color: '#44403c',
  },
  optionLabelSelected: {
    color: '#4f46e5',
  },
  optionDesc: {
    fontSize: 11,
    color: '#78716c',
    marginTop: 2,
  },
  securityBadge: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
  },
  securityText: {
    fontSize: 10,
    fontWeight: 'bold',
  },
  installTailscale: {
    alignItems: 'center',
    paddingVertical: 8,
  },
  installText: {
    fontSize: 12,
    color: '#4f46e5',
    textDecorationLine: 'underline',
  },
});

// ============================================================================
// VERIFICATION CODE DISPLAY
// ============================================================================
interface VerificationCodeProps {
  code: string;
  onConfirmed: () => void;
}

const VerificationCodeDisplay: React.FC<VerificationCodeProps> = ({ code, onConfirmed }) => (
  <View style={verifyStyles.container}>
    <Text style={verifyStyles.title}>🔐 Verification Code</Text>
    <Text style={verifyStyles.instruction}>
      Read this code to your counterparty via voice/video call.{'\n'}
      Both must see the SAME code to proceed safely.
    </Text>
    
    <View style={verifyStyles.codeBox}>
      <Text style={verifyStyles.code}>{(code || '').replace(/(.{4})(?=.)/g, '$1-')}</Text>
    </View>
    
    <View style={verifyStyles.checkList}>
      <Text style={verifyStyles.checkItem}>✓ Call counterparty (phone, FaceTime, etc.)</Text>
      <Text style={verifyStyles.checkItem}>✓ Read your code aloud</Text>
      <Text style={verifyStyles.checkItem}>✓ Confirm they see the same code</Text>
    </View>
    
    <TouchableOpacity style={verifyStyles.confirmBtn} onPress={onConfirmed}>
      <Text style={verifyStyles.confirmBtnText}>✓ Codes Match - Continue</Text>
    </TouchableOpacity>
    
    <Text style={verifyStyles.warning}>
      ⚠️ If codes DON't match, STOP! Someone may be intercepting.
    </Text>
  </View>
);

const verifyStyles = StyleSheet.create({
  container: {
    backgroundColor: '#eef2ff',
    borderRadius: 16,
    borderWidth: 2,
    borderColor: '#a5b4fc',
    padding: 16,
    marginBottom: 16,
  },
  title: {
    fontSize: 16,
    fontWeight: 'bold',
    color: '#3730a3',
    marginBottom: 8,
  },
  instruction: {
    fontSize: 12,
    color: '#4338ca',
    lineHeight: 18,
    marginBottom: 16,
  },
  codeBox: {
    backgroundColor: '#fff',
    borderRadius: 12,
    padding: 20,
    alignItems: 'center',
    marginBottom: 16,
  },
  code: {
    fontSize: 48,
    fontWeight: '900',
    fontFamily: 'monospace',
    color: '#312e81',
    letterSpacing: 8,
  },
  checkList: {
    marginBottom: 16,
  },
  checkItem: {
    fontSize: 12,
    color: '#4338ca',
    marginBottom: 4,
  },
  confirmBtn: {
    backgroundColor: '#16a34a',
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    marginBottom: 12,
  },
  confirmBtnText: {
    fontSize: 14,
    fontWeight: 'bold',
    color: '#fff',
  },
  warning: {
    fontSize: 11,
    color: '#b91c1c',
    textAlign: 'center',
    fontWeight: '600',
  },
});

// ============================================================================
// PROGRESS STEP INDICATOR
// ============================================================================
interface ProgressStepsProps {
  currentStep: number;
  steps: string[];
}

const ProgressSteps: React.FC<ProgressStepsProps> = ({ currentStep, steps }) => (
  <View style={progressStyles.container}>
    {steps.map((label, i) => (
      <View key={i} style={progressStyles.stepWrapper}>
        <View style={[
          progressStyles.circle,
          currentStep > i + 1 && progressStyles.circleComplete,
          currentStep === i + 1 && progressStyles.circleCurrent,
        ]}>
          {currentStep > i + 1 ? (
            <Text style={progressStyles.checkmark}>✓</Text>
          ) : (
            <Text style={[
              progressStyles.stepNumber,
              currentStep === i + 1 && progressStyles.stepNumberCurrent,
            ]}>
              {i + 1}
            </Text>
          )}
        </View>
        <Text style={progressStyles.label}>{label}</Text>
      </View>
    ))}
  </View>
);

const progressStyles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: rs.s(16),
    marginBottom: rs.s(24),
  },
  stepWrapper: {
    alignItems: 'center',
  },
  circle: {
    width: rs.s(32),
    height: rs.s(32),
    borderRadius: rs.s(16),
    backgroundColor: COLORS.stone200,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: rs.s(4),
  },
  circleComplete: {
    backgroundColor: COLORS.green500,
  },
  circleCurrent: {
    backgroundColor: COLORS.indigo600,
  },
  stepNumber: {
    fontSize: rs.font(12),
    fontWeight: 'bold',
    color: COLORS.stone500,
  },
  stepNumberCurrent: {
    color: COLORS.white,
  },
  checkmark: {
    fontSize: rs.font(14),
    fontWeight: 'bold',
    color: COLORS.white,
  },
  label: {
    fontSize: rs.font(10),
    color: COLORS.stone500,
  },
});

// ============================================================================
// INFO BOX COMPONENT
// ============================================================================
interface InfoBoxProps {
  title: string;
  children: React.ReactNode;
  variant?: 'info' | 'warning' | 'success' | 'error';
  icon?: React.ReactNode;
}

const InfoBox: React.FC<InfoBoxProps> = ({ title, children, variant = 'info', icon }) => {
  const colors = {
    info: { bg: COLORS.blue50, border: COLORS.blue200, title: COLORS.blue800, text: COLORS.blue700 },
    warning: { bg: COLORS.amber50, border: COLORS.amber200, title: COLORS.amber800, text: COLORS.amber700 },
    success: { bg: COLORS.green50, border: COLORS.green200, title: COLORS.green800, text: COLORS.green700 },
    error: { bg: COLORS.red50, border: COLORS.red200, title: COLORS.red800, text: COLORS.red700 },
  };
  const c = colors[variant];
  
  return (
    <View style={[infoStyles.container, { backgroundColor: c.bg, borderColor: c.border }]}>
      <View style={infoStyles.header}>
        {icon}
        <Text style={[infoStyles.title, { color: c.title }]}>{title}</Text>
      </View>
      <View style={infoStyles.content}>
        {typeof children === 'string' ? (
          <Text style={[infoStyles.text, { color: c.text }]}>{children}</Text>
        ) : children}
      </View>
    </View>
  );
};

const infoStyles = StyleSheet.create({
  container: {
    borderRadius: rs.s(12),
    borderWidth: 1,
    padding: rs.s(12),
    marginBottom: rs.s(12),
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: rs.s(8),
    marginBottom: rs.s(8),
  },
  title: {
    fontSize: rs.font(13),
    fontWeight: 'bold',
  },
  content: {},
  text: {
    fontSize: rs.font(12),
    lineHeight: rs.font(18),
  },
});

// ============================================================================
// COLLATERAL BREAKDOWN
// ============================================================================
interface CollateralBreakdownProps {
  buyerAmount: number;
  sellerAmount: number;
  role: 'buyer' | 'seller' | null;
}

const CollateralBreakdown: React.FC<CollateralBreakdownProps> = ({ buyerAmount, sellerAmount, role }) => (
  <View style={collateralStyles.container}>
    <Text style={collateralStyles.title}>💰 Collateral Breakdown</Text>
    <View style={collateralStyles.grid}>
      <View style={[
        collateralStyles.box,
        { backgroundColor: COLORS.green50, borderColor: role === 'buyer' ? COLORS.green500 : COLORS.green200 },
        role === 'buyer' && { borderWidth: 2 }
      ]}>
        <Text style={collateralStyles.boxLabel}>BUYER LOCKS</Text>
        <Text style={collateralStyles.boxValue}>{buyerAmount} KASPA</Text>
        <Text style={collateralStyles.boxNote}>
          → {buyerAmount} KASPA to seller on success{'\n'}
          → Returns to buyer if cancelled
        </Text>
      </View>
      <View style={[
        collateralStyles.box,
        { backgroundColor: COLORS.blue50, borderColor: role === 'seller' ? COLORS.blue500 : COLORS.blue200 },
        role === 'seller' && { borderWidth: 2 }
      ]}>
        <Text style={[collateralStyles.boxLabel, { color: COLORS.blue600 }]}>SELLER LOCKS</Text>
        <Text style={[collateralStyles.boxValue, { color: COLORS.blue800 }]}>{sellerAmount} KASPA</Text>
        <Text style={[collateralStyles.boxNote, { color: COLORS.blue600 }]}>
          → Returns to seller on success{'\n'}
          → Returns to seller if cancelled
        </Text>
      </View>
    </View>
    <View style={collateralStyles.keyPoint}>
      <Text style={collateralStyles.keyPointText}>
        <Text style={{ fontWeight: 'bold' }}>🔑 Key:</Text> Collateral is insurance only. 
        <Text style={{ fontWeight: 'bold' }}> Buyer's {buyerAmount} KASPA</Text> pays the seller. 
        <Text style={{ fontWeight: 'bold' }}> Seller's {sellerAmount} KASPA</Text> returns after completion.
      </Text>
    </View>
  </View>
);

const collateralStyles = StyleSheet.create({
  container: {
    backgroundColor: COLORS.stone50,
    borderRadius: rs.s(12),
    padding: rs.s(16),
    marginBottom: rs.s(12),
  },
  title: {
    fontSize: rs.font(14),
    fontWeight: 'bold',
    color: COLORS.stone700,
    marginBottom: rs.s(12),
  },
  grid: {
    flexDirection: 'row',
    gap: rs.s(12),
    marginBottom: rs.s(12),
  },
  box: {
    flex: 1,
    borderRadius: rs.s(12),
    borderWidth: 1,
    padding: rs.s(12),
  },
  boxLabel: {
    fontSize: rs.font(9),
    fontWeight: 'bold',
    color: COLORS.green600,
    textTransform: 'uppercase',
    marginBottom: rs.s(4),
  },
  boxValue: {
    fontSize: rs.font(20),
    fontWeight: '900',
    color: COLORS.green800,
    marginBottom: rs.s(8),
  },
  boxNote: {
    fontSize: rs.font(9),
    color: COLORS.green600,
    lineHeight: rs.font(14),
  },
  keyPoint: {
    backgroundColor: COLORS.amber50,
    borderRadius: rs.s(8),
    padding: rs.s(10),
    borderWidth: 1,
    borderColor: COLORS.amber200,
  },
  keyPointText: {
    fontSize: rs.font(11),
    color: COLORS.amber800,
    lineHeight: rs.font(16),
  },
});

// ============================================================================
// RELEASE STATUS
// ============================================================================
interface ReleaseStatusProps {
  buyerRequested: boolean;
  sellerRequested: boolean;
}

const ReleaseStatus: React.FC<ReleaseStatusProps> = ({ buyerRequested, sellerRequested }) => (
  <View style={releaseStyles.container}>
    <Text style={releaseStyles.title}>Release Request Status</Text>
    <View style={releaseStyles.row}>
      <View style={releaseStyles.party}>
        <ShoppingBag size={rs.s(16)} color={COLORS.green600} />
        <Text style={releaseStyles.partyLabel}>Buyer</Text>
      </View>
      <View style={[
        releaseStyles.status,
        { backgroundColor: buyerRequested ? COLORS.green100 : COLORS.stone100 }
      ]}>
        <Text style={[
          releaseStyles.statusText,
          { color: buyerRequested ? COLORS.green700 : COLORS.stone500 }
        ]}>
          {buyerRequested ? '✓ Wants to cancel' : 'No request yet'}
        </Text>
      </View>
    </View>
    <View style={releaseStyles.row}>
      <View style={releaseStyles.party}>
        <Store size={rs.s(16)} color={COLORS.blue600} />
        <Text style={releaseStyles.partyLabel}>Seller</Text>
      </View>
      <View style={[
        releaseStyles.status,
        { backgroundColor: sellerRequested ? COLORS.green100 : COLORS.stone100 }
      ]}>
        <Text style={[
          releaseStyles.statusText,
          { color: sellerRequested ? COLORS.green700 : COLORS.stone500 }
        ]}>
          {sellerRequested ? '✓ Wants to cancel' : 'No request yet'}
        </Text>
      </View>
    </View>
    {buyerRequested && sellerRequested && (
      <View style={releaseStyles.bothAgreed}>
        <Text style={releaseStyles.bothAgreedText}>Both agreed! Releasing funds...</Text>
      </View>
    )}
  </View>
);

const releaseStyles = StyleSheet.create({
  container: {
    backgroundColor: COLORS.stone50,
    borderRadius: rs.s(12),
    padding: rs.s(16),
    marginBottom: rs.s(12),
  },
  title: {
    fontSize: rs.font(13),
    fontWeight: 'bold',
    color: COLORS.stone700,
    marginBottom: rs.s(12),
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: COLORS.cardBg,
    borderRadius: rs.s(8),
    padding: rs.s(10),
    marginBottom: rs.s(8),
  },
  party: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: rs.s(8),
  },
  partyLabel: {
    fontSize: rs.font(13),
    color: COLORS.stone700,
  },
  status: {
    paddingHorizontal: rs.s(10),
    paddingVertical: rs.s(4),
    borderRadius: rs.s(6),
  },
  statusText: {
    fontSize: rs.font(11),
    fontWeight: 'bold',
  },
  bothAgreed: {
    backgroundColor: COLORS.green100,
    borderRadius: rs.s(8),
    padding: rs.s(10),
    alignItems: 'center',
    marginTop: rs.s(4),
  },
  bothAgreedText: {
    fontSize: rs.font(13),
    fontWeight: 'bold',
    color: COLORS.green700,
  },
});

// ============================================================================
// MAIN NEIGHBOR AGREEMENT COMPONENT
// ============================================================================
export interface NeighborAgreementProps {
  visible: boolean;
  onClose: () => void;
  initialCoupon?: any;
  userPubkey?: string;
}

export const NeighborAgreement: React.FC<NeighborAgreementProps> = ({
  visible,
  onClose,
  initialCoupon,
  userPubkey,
}) => {
  // AUTO_FLUSH: versioned migration for L hash fix (v2)
  React.useEffect(() => { (async () => { try {
    const ver = await AsyncStorage.getItem('kv_frost_v'); if (ver !== 'v7') {
      await AsyncStorage.removeItem('kv_agreement_session');
      await AsyncStorage.removeItem('kv_frost_active_list');
      const keys = await AsyncStorage.getAllKeys();
      const kv = keys.filter((k: string) => k.startsWith('kv_frost_') || k.startsWith('kv_agreed_') || k.startsWith('kv_manual_') || k.startsWith('frost_') || k.startsWith('FROST_'));
      if (kv.length > 0) await AsyncStorage.multiRemove(kv);
      await AsyncStorage.setItem('kv_frost_v', 'v7');
      console.log('[FLUSH-V2] One-time migration done, cleared', kv.length, 'keys');
    }
  } catch(e) { console.warn('[FLUSH]', e); } })(); }, []);
  const [showBalanceSheet, setShowBalanceSheet] = useState(false);
  const IOUSheet = showBalanceSheet ? require('./IOUBalanceSheetShare').IOUBalanceSheetShare : null;
  const [step, setStep] = useState(1);
  const [role, setRole] = useState<'buyer' | 'seller' | null>(null);
  const [agreementType, setAgreementType] = useState<'simple' | 'trade' | 'join' | null>(null);
  const [, setKvNaTick] = useState(0); // KV_SNAIL_NEW_AGREEMENT
  const [inboxAgreements, setInboxAgreements] = useState<any[]>([]);
  const [inboxLoading, setInboxLoading] = useState(false);
  const [inboxSort, setInboxSort] = useState<'recent'|'buyerHigh'|'sellerLow'|'name'>('recent');
  const [activeTab, setActiveTab] = useState<'active'|'buyer'|'seller'>('active');
  const [localList, setLocalList] = useState<any[]>([]);
  const [localLoading, setLocalLoading] = useState(false);
  const [stagedCosign, setStagedCosign] = useState('');
  const [stagedKill, setStagedKill] = useState('');
  const [stagedSig, setStagedSig] = useState('');
  const [dossierAgrId, setDossierAgrId] = useState<string | null>(null);
  const [dossierData, setDossierData] = useState<any>(null);
  const [dossierExplain, setDossierExplain] = useState<string | null>(null); // which slot's explanation is expanded
  const [shipAgrId, setShipAgrId] = useState<string | null>(null);
  const [shipCarrier, setShipCarrier] = useState<'UPS'|'USPS'|'FedEx'|'DHL'>('UPS');
  const [shipPickup, setShipPickup] = useState('');   // carrier pickup point (recommended, not a home address)
  const [shipWeight, setShipWeight] = useState('');   // declared weight/dims
  const [shipTracking, setShipTracking] = useState(''); // tracking number after buying label externally
  const [acceptingId, setAcceptingId] = useState<string | null>(null);
  const [manualAgrId, setManualAgrId] = useState('');
  const [resumeAsCollateral, setResumeAsCollateral] = useState(false);
  const collateralRef = React.useRef(false);
  const kvPsrLockRef = React.useRef(false); /* KV_INFLIGHT_LOCK: processSellerResponse */
  const kvSignFundLockRef = React.useRef(false); /* KV_INFLIGHT_LOCK: seller Sign & Fund */
  const pastedTypeRef = React.useRef<'simple' | 'trade' | null>(null); /* TYPE-FIELD: explicit type from the last parsed KV proposal */
  const [manualLookupResult, setManualLookupResult] = useState<any>(null);
  const [manualVerCode, setManualVerCode] = useState('');
  const [frostActiveList, setFrostActiveList] = useState<FrostActiveEntry[]>([]);

  // Inline canonicalVerify REMOVED ? using module import from canonical_agreement.ts


// ============================================================================
// UNIVERSAL CLIPBOARD PARSER
// Accepts any paste format and extracts all fields
// ============================================================================
function stripKvHeader(raw: string): string {
  const t = kvDropTitle(raw || '').trim(); // KV_DEAL_UI: a human title line never reaches the parser
  if (t.startsWith('KV-STEP-')) {
    const nl = t.indexOf('\n');
    return nl >= 0 ? t.slice(nl + 1).trim() : '';
  }
  return t;
}

// CEREMONY-TRACKER: phase+role -> step number (1..7), whose turn, and the action label.
// The 7-paste alternation: 1 seller-accept, 2 buyer-cosign, 3 seller-fund(sig paste),
// 4 buyer-kill-paste, 5 (auto buyer fund), 6 seller-sign-template, 7 buyer-aggregate-release.
function ceremonyStatus(phase: string, role: 'buyer' | 'seller' | null): { stepNum: number; total: number; mine: boolean; label: string } {
  const seller = role === 'seller';
  const T = 7;
  switch (phase) {
    case 'proposed': return seller ? { stepNum: 1, total: T, mine: true, label: 'Accept the proposal' } : { stepNum: 1, total: T, mine: false, label: 'Waiting for seller to accept' };
    case 'agreed':
    case 'templates_ready': return seller ? { stepNum: 2, total: T, mine: false, label: 'Waiting for the buyer to approve the 🟧 safety net' } : { stepNum: 2, total: T, mine: true, label: 'Approve the 🟧 safety net (AMBER box)' };
    case 'cosigned': return seller ? { stepNum: 3, total: T, mine: true, label: "Paste the buyer's 🟩 approval to lock your deposit (GREEN box)" } : { stepNum: 3, total: T, mine: false, label: 'Waiting for seller to fund' };
    case 'seller_funded': return seller ? { stepNum: 4, total: T, mine: true, label: 'Send the 🟪 cancel ticket to the buyer' } : { stepNum: 4, total: T, mine: true, label: 'Paste the 🟪 cancel ticket (PURPLE box)' };
    case 'kill_dead': return { stepNum: 5, total: T, mine: !seller, label: seller ? 'Waiting for buyer payment (automatic)' : 'Your payment sends automatically' };
    case 'fully_funded': return seller ? { stepNum: 6, total: T, mine: false, label: 'Waiting for buyer template — then sign it' } : { stepNum: 6, total: T, mine: true, label: 'Build the TX template, send to seller' };
    case 'complete': return { stepNum: 7, total: T, mine: false, label: 'Complete' };
    default: return { stepNum: 1, total: T, mine: false, label: 'In progress' };
  }
}

const SHIP_CARRIER_URL: Record<string, string> = {
  UPS: 'https://www.ups.com/ship',
  USPS: 'https://cns.usps.com',
  FedEx: 'https://www.fedex.com/en-us/online/rating.html',
  DHL: 'https://mydhl.express.dhl',
};

const DOSSIER_EXPLAIN: Record<string, string> = {
  proposal: 'AN OFFER TO TRADE. Lists who is buying, who is selling, the amounts, and is signed by the proposer. Pasting it lets you review and accept. Accepting means you agree to lock your collateral. You are NOT sending money by pasting - only by funding later.',
  templates: 'THE SELLER\'S REFUND + KILL TEMPLATES. The refund lets the seller reclaim their own collateral if the trade times out. The kill neutralises that refund once you fund. Co-signing these does NOT send your money - it lets the seller fund first. These transactions can only pay the funder or return money to agreement; they cannot pay a stranger, and the refund cannot fire before the agreed timeout.',
  cosig: 'YOUR CO-SIGNATURES on the refund and kill. Sending these back lets the seller fund the agreement. You are NOT sending money at this step.',
  response: 'THE SELLER\'S SIGNATURE on the release. Combined with yours it completes the payout to the seller. This is the final signing step before funds move.',
  kill: 'A TRANSACTION THAT ONLY MOVES AGREEMENT MONEY BACK INTO THE AGREEMENT - it pays no one. It exists so the seller\'s refund is cancelled once you fund. Safe to hold; broadcasting it costs nothing and cannot take anyone\'s money.',
};
// Note: these explain what each payload TYPE does. The app\'s guards (signature check,
// template verification, kill-gate) verify the actual contents when you act.

const TurnBanner: React.FC<{ phase: string; role: 'buyer' | 'seller' | null; onPaste?: () => void }> = ({ phase, role, onPaste }) => {
  const st = ceremonyStatus(phase, role);
  if (phase === 'complete' || phase === 'aborted' || !role) return null;
  return (
    <View style={{ backgroundColor: st.mine ? '#dcfce7' : '#f1f5f9', borderRadius: 12, borderWidth: 2, borderColor: st.mine ? '#16a34a' : '#cbd5e1', padding: 10, marginBottom: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Text style={{ fontSize: rs.font(12), fontWeight: '900', color: st.mine ? '#166534' : '#64748b' }}>{st.mine ? 'YOUR TURN' : 'WAITING ON THEM'}</Text>
        <Text style={{ fontSize: rs.font(10), fontWeight: 'bold', color: st.mine ? '#15803d' : '#94a3b8' }}>Step {st.stepNum} of {st.total}</Text>
      </View>
      <Text style={{ fontSize: rs.font(11), color: st.mine ? '#15803d' : '#64748b', marginTop: 3 }}>{st.label}</Text>
      <DealTracker stepNum={st.stepNum} mine={st.mine} label={st.label} />{/* KV_DEAL_UI: the whole 7-step timeline, on tap */}
      {onPaste ? (<TouchableOpacity onPress={onPaste} style={{ marginTop: 6, backgroundColor: '#4f46e5', borderRadius: 8, paddingVertical: 8, alignItems: 'center' }}><Text style={{ color: '#fff', fontSize: rs.font(11), fontWeight: 'bold' }}>Paste from Clipboard</Text></TouchableOpacity>) : null}
    </View>
  );
};

function parseClipboard(raw: string): {
  agrId?: string;
  buyerR?: string;
  sig?: string;
  template?: string;
  kvProposal?: string;
  isEncrypted: boolean;
} {
  const v = raw.trim();
  const result: any = { isEncrypted: false };
  
  // KV proposal format: KV|AGR_...|addr|addr|...
  const kvIdx = v.indexOf('KV|'); if (kvIdx >= 0) {
    const kvLine = v.substring(kvIdx).split('\n')[0].replace(/\s*Sent from my iPhone.*$/i, '').trim(); result.kvProposal = kvLine;
    const parts = kvLine.split('|');
    if (parts[1]) result.agrId = parts[1];
    if (parts[7]) result.buyerR = parts[7];
    return result;
  }
  
  // Multi-line format: AGR: ... R: ... SIG: ...
  const agrMatch = v.match(/AGR:\s*(AGR_[0-9a-f]+)/i);
  const rMatch = v.match(/R:\s*([0-9a-f]{60,130})/i);
  const sigMatch = v.match(/SIG:\s*(.+)/is);
  
  if (agrMatch) result.agrId = agrMatch[1].trim();
  if (rMatch) result.buyerR = rMatch[1].trim();
  if (sigMatch) {
    let sigRaw = sigMatch[1].trim();
    // Remove trailing "Seller: press..." text
    sigRaw = sigRaw.replace(/\nSeller:.*/is, '').trim();
    // Split template from sig
    const pipeIdx = sigRaw.indexOf('|');
    if (pipeIdx > 0) {
      result.sig = sigRaw.slice(0, pipeIdx);
      result.template = sigRaw.slice(pipeIdx + 1);
    } else {
      result.sig = sigRaw;
    }
    // Detect if encrypted (raw hex is all hex chars, 128-256 len)
    result.isEncrypted = !/^[0-9a-f]+$/i.test(result.sig) || result.sig.length > 256;
  }
  
  // Single value: could be AGR ID, raw sig, or encrypted sig
  if (!agrMatch && !rMatch && !sigMatch) {
    if (v.startsWith('AGR_')) result.agrId = v;
    else {
      const pipeIdx = v.indexOf('|');
      if (pipeIdx > 0) {
        result.sig = v.slice(0, pipeIdx);
        result.template = v.slice(pipeIdx + 1);
      } else {
        result.sig = v;
      }
      result.isEncrypted = !/^[0-9a-f]+$/i.test(result.sig || '') || (result.sig || '').length > 256;
    }
  }
  
  return result;
}

  const [contract, setContract] = useState<Contract>({
    itemPriceKas: initialCoupon?.discountedKaspa || 0,
    sellerCommitmentKas: 0,
    timeoutMinutes: 5,
    stipulations: '',
    itemDescription: initialCoupon?.description || '',
    expiryHours: 24,
  });
  
  const [buyerLocked, setBuyerLocked] = useState(false);
  const [sellerLocked, setSellerLocked] = useState(false);
  const [paymentSent, setPaymentSent] = useState(false);
  const [buyerRequestedRelease, setBuyerRequestedRelease] = useState(false);
  const [sellerRequestedRelease, setSellerRequestedRelease] = useState(false);
  const [proposedSplit, setProposedSplit] = useState({ buyerGets: 0, sellerGets: 0 });
  const [isLoading, setIsLoading] = useState(false);
  const kvBusyMsg = React.useRef(''); // KV_BUSY: what the wait card says
  const [kvPasteNote, setKvPasteNote] = React.useState(''); // KV_PASTE_NOTE: instant feedback under the paste box
  const [sellerResponseB64, setSellerResponseB64] = useState('');
  const [sellerTrackingNum, setSellerTrackingNum] = useState('');
  const [templateBuilt, setTemplateBuilt] = useState(false);
  const [releaseMode, setReleaseMode] = useState<'release' | 'cancel' | 'split'>('release');
  // KV_USD_DEAL: USD-priced item agreements (item deals only - never collateral/simple)
  const [usdMode, setUsdMode] = useState(false);
  const [usdPriceStr, setUsdPriceStr] = useState('');
  const [usdBuf, setUsdBuf] = useState<number | null>(null);
  const _kasPxLive = useKasPrice(); // re-renders when the live price arrives
  const _usdLive = _kasPxLive && !_kasPxLive.isStale ? Number(_kasPxLive.usdPerKas) : 0;
  const _usdBufEff = usdBuf ?? require('./kv_usd_deal').suggestBufferPct(contract.timeoutMinutes ?? 5);
  const _usdNum = parseFloat(usdPriceStr) || 0;
  const _usdLockKas = (usdMode && _usdNum > 0 && _usdLive > 0) ? require('./kv_usd_deal').kasToLock(_usdNum, _usdLive, _usdBufEff) : 0;

  // Collateral agreements always use cancel mode (both parties get deposit back)
  useEffect(() => { if (agreementType === 'simple') setReleaseMode('cancel'); }, [agreementType]);
  // KV_DEAL_UI: the first screen lists deals in progress, so the list loads as soon as it shows (read-only)
  useEffect(() => { if (step === 1 && !agreementType) { try { loadLocalList(); } catch {} } }, [step, agreementType]);
  const [collateralFailed, setCollateralFailed] = useState(false);
  const [counterpartyAddress, setCounterpartyAddress] = useState<string | null>(null);
  const [counterpartyKaspaAddr, setCounterpartyKaspaAddr] = useState<string>('');
 
  const [myAddress, setMyAddress] = useState<string | null>(null);
  const [iouModalVisible, setIouModalVisible] = useState(false);
  const [userStats, setUserStats] = useState<UserStats>({
    xp: DEFAULT_STARTING_XP,
    successes: 0,
    deadlocks: 0,
  });
  
  // Private key retrieval handled by loadMainWallet()
  
  useEffect(() => {
    const loadStats = async () => {
      try {
        const addrWallet = await loadMainWallet();
        if (addrWallet) setMyAddress(addrWallet.address);
        const realStats = await getUserStats();
        if (realStats && realStats.xp > 0) {
          setUserStats({ xp: realStats.xp, successes: realStats.successes || 0, deadlocks: realStats.deadlocks || 0 });
        }
      } catch (e) {
        console.error('Failed to load user stats:', e);
      }
    };
    loadStats();
  }, []);
  
  // Restore session if app was closed mid-agreement
  useEffect(() => {
    (async () => {
      const _v = await AsyncStorage.getItem('kv_frost_v').catch(() => null);
      if (!_v) { console.log('[Restore] Skip - FLUSH-V2 pending'); return; }
      
      // ARWEAVE-BASED RESTORE: inbox is the source of truth
      try {
        const wallet = await loadMainWallet();
        if (!wallet) return;
        const CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
        const dataPart = wallet.address.split(':')[1];
        const data5bit = Array.from(dataPart).map((c: string) => CHARSET.indexOf(c));
        const result: number[] = [];
        let buff = 0, bits = 0;
        for (const d of data5bit) { buff = (buff << 5) | d; bits += 5; while (bits >= 8) { bits -= 8; result.push((buff >> bits) & 0xff); } }
        let myPubkey = '';
        if (result[0] === 0x00 && result.length >= 33) {
          const xOnly = result.slice(1, 33);
          myPubkey = (await SecureStore.getItemAsync('kv_public_key')) || b2h(secpPub(wallet.privKeyHex)); // [PUBKEY-PREFIX-FIX] real compressed prefix
        }
        if (!myPubkey) return;

        // Query Arweave for my active agreements
        const arAll = await queryAgreementsFromArweave({ network: require('./kv_net').KV_NET });
        const myActive = arAll.filter((a: any) => {
          const pk = a.pubkey || a.partyA?.pubkey || '';
          const cp = a.counterpartyPubkey || a.KVCounterparty || '';
          const status = (a.status || '').toLowerCase();
          return (pk.startsWith(myPubkey.slice(0, 16)) || cp.startsWith(myPubkey.slice(0, 16))) &&
                 (status === 'proposed' || status === 'accepted' || status === 'agreed' || status === 'agreed-send');
        });

        if (myActive.length === 0) {
          console.log('[Arweave-Restore] No active agreements found');
          return;
        }

        // Find most recent by checking L1 FROST balance
        const apiBase = wallet.network?.includes('testnet') ? 'https://api-tn10.kaspa.org' : 'https://api.kaspa.org';
        let bestMatch: any = null;
        let bestStep = 0;

        for (const agr of myActive.slice(0, 5)) {
          const frostAddr = agr.frostAddress || '';
          if (!frostAddr || frostAddr.length < 20) continue;

          try {
            const balResp = await fetch(apiBase + '/addresses/' + frostAddr + '/balance');
            if (!balResp.ok) continue;
            const balData = await balResp.json();
            const bal = Number(balData.balance || '0') / 1e8;
            const buyerAmt = (agr.buyerAmountSompi || 0) / 1e8;
            const sellerAmt = (agr.sellerAmountSompi || 0) / 1e8;
            const expectedTotal = buyerAmt + sellerAmt;

            let derivedStep = 3; // default: waiting for funding
            if (bal >= expectedTotal && expectedTotal > 0) derivedStep = 4; // fully funded

            if (derivedStep > bestStep || (derivedStep === bestStep && !bestMatch)) {
              bestMatch = agr;
              bestStep = derivedStep;
            }
            console.log('[Arweave-Restore] ', agr.agreementId?.slice(0, 12), ':', bal, 'KAS, step:', derivedStep);
          } catch {}
        }

        if (false && bestMatch && bestStep >= 4) {
          // Only auto-restore if funds are locked (step 4+)
          const agrId = bestMatch.agreementId || bestMatch.agreement_id || '';
          const proposerPk = bestMatch.pubkey || bestMatch.partyA?.pubkey || '';
          const iAmProposer = proposerPk.startsWith(myPubkey.slice(0, 16));
          const myRole = iAmProposer ? 'buyer' : 'seller';
          const buyerPk = iAmProposer ? myPubkey : proposerPk;
          const sellerPk = iAmProposer ? (bestMatch.counterpartyPubkey || '') : myPubkey;

          console.log('[Arweave-Restore] Auto-restoring funded agreement:', agrId.slice(0, 12), 'step:', bestStep, 'role:', myRole);

          setRole(myRole as any);
          setAgreementType('trade');
          setStep(bestStep);
          setContract((prev: any) => ({
            ...prev,
            agreementId: agrId,
            buyerPubkey: buyerPk,
            sellerPubkey: sellerPk,
            itemPriceKas: (bestMatch.buyerAmountSompi || 0) / 1e8,
            sellerCommitmentKas: (bestMatch.sellerAmountSompi || 0) / 1e8,
            itemDescription: bestMatch.description || agrId.slice(0, 12),
            multisigAddress: bestMatch.frostAddress || '',
            frostData: bestMatch.frostAddress ? { address: bestMatch.frostAddress, network: require('./kv_net').KV_NET } : undefined,
          }));
          setBuyerLocked(true);
          setSellerLocked(true);
        } else {
          
        // Populate Active Agreements list from Arweave scan (no auto-restore)
        const arweaveEntries = [];
        for (const agr of myActive) {
          const agrId = agr.agreementId || agr.agreement_id || '';
          const frostAddr = agr.frostAddress || '';
          const proposerPk = agr.pubkey || agr.partyA?.pubkey || '';
          const iAmProposer = proposerPk.startsWith(myPubkey.slice(0, 16));
          const buyerAmt = (agr.buyerAmountSompi || 0) / 1e8;
          const sellerAmt = (agr.sellerAmountSompi || 0) / 1e8;
          
          // Check L1 balance to determine step
          let derivedStep = 3;
          let bal = 0;
          if (frostAddr && frostAddr.length > 20) {
            try {
              const bResp = await fetch(apiBase + '/addresses/' + frostAddr + '/balance');
              if (bResp.ok) {
                bal = Number((await bResp.json()).balance || '0') / 1e8;
                if (bal >= (buyerAmt + sellerAmt) && (buyerAmt + sellerAmt) > 0) derivedStep = 4;
              }
            } catch {}
          }
          
          arweaveEntries.push({
            agrId,
            frostAddr,
            role: iAmProposer ? 'buyer' : 'seller',
            step: derivedStep,
            buyerAmount: buyerAmt,
            sellerAmount: sellerAmt,
            buyerPubkey: iAmProposer ? myPubkey : proposerPk,
            sellerPubkey: iAmProposer ? (agr.counterpartyPubkey || '') : myPubkey,
            description: agr.description || agrId.slice(0, 12),
            createdAt: Date.now(),
          });
        }
        if (arweaveEntries.length > 0) {
          console.log('[Arweave-List] Populating', arweaveEntries.length, 'active agreements');
          if(false) setFrostActiveList(arweaveEntries); /* KV active-list off */
        }

        console.log('[Arweave-Restore] No funded agreements — start fresh, use inbox');
        }
      } catch (e) {
        console.warn('[Arweave-Restore] Failed:', e);
      }
    })();
  }, []);

  const pComplete = (1 + userStats.successes) / (2 + userStats.successes + userStats.deadlocks);
  const isNewUser = (userStats.successes + userStats.deadlocks) < 3;
  const snailModeActive = !isNewUser && pComplete < 0.5; // KV_SNAIL_RULE: same rule as snail_rule.ts
  const creationDelayMs = 0 && snailModeActive // agreements (money) are never delayed
    ? Math.min(60000 + (userStats.deadlocks * 60000), 600000) 
    : 0;
  
  // Exchange method state
  const [exchangeMethod, setExchangeMethod] = useState<ExchangeMethod | null>(null);
  const [exchangeProgress, setExchangeProgress] = useState<ExchangeProgress | null>(null);
  const [tailscaleAvailable, setTailscaleAvailable] = useState(false);
  const [verificationConfirmed, setVerificationConfirmed] = useState(false);
  const [blePeers, setBlePeers] = useState<PeerInfo[]>([]);
  const [wifiServerInfo, setWifiServerInfo] = useState<{ ip: string; port: number } | null>(null);
  
  // Auto-save agreement session on state changes
  useEffect(() => {
    if (step > 1 && role) {
      saveAgreementSession({ step, role, agreementType, contract, buyerLocked, sellerLocked, counterpartyAddress, counterpartyKaspaAddr, savedAt: Date.now() });
    }
  }, [step, role, agreementType, contract, buyerLocked, sellerLocked]);

  // Check Tailscale on mount
  // Background: check saved session for pending FROST funding on mount
  useEffect(() => {
    const checkPendingFrost = async () => {
      if ((global as any).__frostRestored) return;
      (global as any).__frostRestored = true;
      try {
        const session = await loadAgreementSession();
        if (!session || session.step < 3 || !session.contract?.multisigAddress) return;
        if (session.contract?.buyerPubkey === session.contract?.sellerPubkey) return;
        const frostAddr = session.contract.multisigAddress;
        const apiBase = String(frostAddr || '').startsWith('kaspatest:') ? 'https://api-tn10.kaspa.org' : 'https://api.kaspa.org'; // AUDIT: from the address, not a stale setting
        const resp = await fetch(apiBase + '/addresses/' + frostAddr + '/balance');
        if (!resp.ok) return;
        const data = await resp.json();
        const bal = BigInt(data.balance || '0');
        console.log('[Background-FROST] Session:', session.contract.agreementId?.slice(0,12), 'FROST:', frostAddr.slice(0,20), 'Balance:', Number(bal)/1e8, 'Step:', session.step);
        // Also poll all active FROST entries
        let allActive = await getFrostList();
        // If empty, try recovering from Arweave
        if (true) { // [RECOVERY-MERGE] always scan - a non-empty list must not mask a missing agrId
          try {
            const wallet = await loadMainWallet();
            if (wallet) {
              const myPk = (await SecureStore.getItemAsync('kv_public_key')) || b2h(secpPub(wallet.privKeyHex)); // [PUBKEY-PREFIX-FIX] real compressed prefix
              // Query Arweave for my agreements
              const arAll = await queryAgreementsFromArweave({ network: require('./kv_net').KV_NET });
              const mine = arAll.filter((a: any) => (a.pubkey || '').startsWith(myPk.slice(0,16)) || (a.counterpartyPubkey || '').startsWith(myPk.slice(0,16)));
              for (const a of mine.slice(0, 5)) {
                const agrId = a.agreementId || a.agreement_id || ''; if (agrId && allActive.some(e => e.agrId === agrId)) continue; // [RECOVERY-MERGE] local entry wins
                if (!agrId) continue;
                allActive.push({ agrId, frostAddr: a.frostAddress || '', role: a.pubkey?.startsWith(myPk.slice(0,16)) ? 'buyer' : 'seller', step: 3, buyerAmount: (a.buyerAmountSompi || 0) / 1e8, sellerAmount: (a.sellerAmountSompi || 0) / 1e8, buyerPubkey: a.pubkey || '', sellerPubkey: a.counterpartyPubkey || '', description: a.description || agrId.slice(0,12), createdAt: Date.now() });
              }
              console.log('[Recovery] Arweave scan complete - list now', allActive.length, 'entries');
            }
          } catch (e) { console.warn('[Recovery] Arweave scan failed:', e); }
        }
        const updatedList: FrostActiveEntry[] = [];
        for (const entry of allActive) {
          try {
            const eResp = await fetch(apiBase + '/addresses/' + entry.frostAddr + '/balance');
            if (eResp.ok) {
              const eData = await eResp.json();
              const eBal = Number(eData.balance || '0') / 1e8;
              console.log('[Background-FROST] Polling', entry.agrId.slice(0,12), ':', eBal, 'KAS', 'role:', entry.role, 'want:', entry.buyerAmount, '+', entry.sellerAmount);
              const _eTotal = entry.buyerAmount + entry.sellerAmount;
              const _eStep = (_eTotal > 0 && eBal >= _eTotal * 0.95) ? 4 : entry.step;
              if (_eTotal <= 0) console.warn('[Background-FROST] ' + entry.agrId.slice(0,12) + ' has no amounts (buyer=' + entry.buyerAmount + ' seller=' + entry.sellerAmount + ') - cannot fund, step left at ' + entry.step);
              updatedList.push({ ...entry, step: _eStep });
            } else { updatedList.push(entry); }
          } catch { updatedList.push(entry); }
        }
        
        // === CRASH RECOVERY: auto-send if seller funded but buyer hasn't ===
        for (const entry of updatedList) {
          if (entry.step >= 4) { console.log('[Crash-Recovery] skip', entry.agrId.slice(0,12), '- step', entry.step, '(already funded)'); continue; }
          if (entry.role !== 'buyer') { console.log('[Crash-Recovery] skip', entry.agrId.slice(0,12), '- role is', entry.role, '(only buyer auto-sends)'); continue; }
          const expectedBuyer = Math.floor(entry.buyerAmount * 1e8);
          const expectedSeller = Math.floor(entry.sellerAmount * 1e8);
          if (expectedBuyer <= 0 || expectedSeller <= 0) { console.warn('[Crash-Recovery] skip', entry.agrId.slice(0,12), '- amounts unknown: buyer=', expectedBuyer, 'seller=', expectedSeller); continue; }
          try {
            const eUtxoResp = await fetch(apiBase + '/addresses/' + entry.frostAddr + '/utxos');
            if (!eUtxoResp.ok) continue;
            const eUtxos = await eUtxoResp.json();
            if (!Array.isArray(eUtxos) || eUtxos.length !== 1) continue; // exactly 1 UTXO = seller sent, buyer hasn't
            const sellerBal = Number(eUtxos[0]?.utxoEntry?.amount || '0');
            if (sellerBal < expectedSeller * 0.95) continue;
            // 5e PRE-FUND GUARD: refuse if seller's reclaim window has passed
            try {
              // L1 truth: escrow UTXO != seller funding output => refund input spent => refund dead.
              const _crKj = await SecureStore.getItemAsync('kv_kill_' + entry.agrId);
              const _crK = _crKj ? JSON.parse(_crKj) : null;
              const _crEsc = eUtxos[0]?.outpoint?.transactionId || '';
              // Dead means the escrow UTXO IS the kill output, not merely "not A".
              const _crKillId = _crK && _crK.txBody ? killTxIdOf(_crK.txBody) : '';
              const _crDead = !!(_crEsc && _crKillId && _crEsc === _crKillId);
              if (_crDead) console.log('[5e-Guard] Crash-recovery: refund input spent — refund dead, window moot', entry.agrId.slice(0,12));
              const _N = _crDead ? 0n : BigInt(entry.timeoutN || 0);
              const _fundDAA = BigInt(eUtxos[0]?.utxoEntry?.blockDaaScore || 0);
              if (_N > 0n && _fundDAA > 0n) {
                const _dagR = await fetch(apiBase + '/info/blockdag');
                const _dag = _dagR.ok ? await _dagR.json() : null;
                const _now = BigInt(_dag?.virtualDaaScore || 0);
                if (_now > 0n && _now >= _fundDAA + _N) {
                  console.warn('[5e-Guard] Crash-recovery BLOCKED', entry.agrId.slice(0,12), 'now=', String(_now), 'fund=', String(_fundDAA), 'N=', String(_N));
                  continue;
                }
                console.log('[5e-Guard] Crash-recovery OK', entry.agrId.slice(0,12), 'remaining DAA=', String(_fundDAA + _N - _now));
              }
            } catch (e) { console.warn('[5e-Guard] Crash-recovery check failed — NOT funding:', e); continue; }
            // KILL-TX GATE (crash-recovery) — same rule: no kill tx, no funding.
            try {
              const _kj = await SecureStore.getItemAsync('kv_kill_' + entry.agrId);
              if (!_kj) { console.warn('[Kill-Gate] Crash-recovery: no kill tx — NOT funding', entry.agrId.slice(0, 12)); continue; }
              const _k = JSON.parse(_kj);
              const _eTxId = eUtxos[0]?.outpoint?.transactionId || '';
              const _kKillId = killTxIdOf(_k.txBody);
              if (_eTxId !== _k.predictedTxId && _eTxId !== _kKillId) {
                console.warn('[Kill-Gate] Crash-recovery: escrow is neither the kill input nor the kill output. This kill tx is not for this escrow. NOT funding.', entry.agrId.slice(0, 12));
                continue;
              }
              if (_eTxId === _k.predictedTxId) {
                const _kr = await fetch(apiBase + '/transactions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(_k.txBody) });
                if (!_kr.ok) { console.warn('[Kill-Gate] Crash-recovery: kill broadcast failed — NOT funding'); continue; }
                console.log('[Kill-Gate] Crash-recovery: kill broadcast — will fund next cycle');
                continue;
              }
            } catch (e) { console.warn('[Kill-Gate] Crash-recovery check failed — NOT funding:', e); continue; } // seller's amount ·5%
            // Check we haven't already sent (idempotent guard)
            const sentKey = 'kv_frost_poll_sent_' + entry.agrId;
            const alreadySent = await AsyncStorage.getItem(sentKey);
            if (alreadySent) { console.log('[Crash-Recovery] Already sent for', entry.agrId.slice(0,12)); continue; }
            // AUDIT 2026-10-31: share the poll's in-flight guard so the two paths can't both fund.
            if (_sendInFlight.current.has(entry.agrId)) continue;
            _sendInFlight.current.add(entry.agrId); // claim BEFORE any await (closes the has()/add() race with the poll)
            // Auto-send buyer collateral
            const rWallet = await loadMainWallet();
            if (!rWallet?.privKeyHex) { _sendInFlight.current.delete(entry.agrId); continue; }
            console.log('[Crash-Recovery] Seller funded', entry.agrId.slice(0,12), '- auto-sending', expectedBuyer / 1e8, 'KAS');
            const { sendKaspaViaRest: sendRecover } = require('./kaspa_rest_tx');
            const rResult = await sendRecover({
              senderAddress: rWallet.address,
              recipientAddress: entry.frostAddr,
              amountSompi: BigInt(expectedBuyer),
              privateKeyHex: rWallet.privKeyHex,
              network: rWallet.network || 'testnet-10',
              fundingAgrId: entry.agrId, /* OWN-AGR-SPEND */
            });
            if (rResult.success) {
              await AsyncStorage.setItem(sentKey, rResult.txId || String(Date.now()));
              console.log('[Crash-Recovery] Buyer collateral TX:', rResult.txId);
              entry.step = 4; // mark as fully funded
            } else {
              // keep the claim only if the tx may still land; otherwise let the poll retry
              if (!/may still land/.test(String(rResult.error || ''))) _sendInFlight.current.delete(entry.agrId);
              console.warn('[Crash-Recovery] Send failed:', rResult.error);
            }
          } catch (e) { _sendInFlight.current.delete(entry.agrId); console.warn('[Crash-Recovery] Error for', entry.agrId.slice(0,12), ':', e); }
        }

        setFrostActiveList(updatedList);
        // DISABLED: inbox handles session restore from Arweave
        // if (bal > 0n || session.step >= 3) { ... }
      } catch (e) { console.warn('[Background-FROST] Check failed:', e); }
    };
    checkPendingFrost();
  }, []);

  useEffect(() => {
    isTailscaleFunnelAvailable().then(setTailscaleAvailable);
    return () => cleanupFrost();
  }, []);

  // Poll for counterparty's Agreed-Send on Arweave
  // DEBUG: log guard values — triggers auto-send
  useEffect(() => {
    // Poll FROST address balance — auto-advance to step 4 when both confirmed
    if (step !== 3 || !contract.multisigAddress || !contract.agreementId) return;
    if (!contract.buyerPubkey || !contract.sellerPubkey) return;

    let cancelled = false;
    const expectedBuyer = Math.floor(contract.itemPriceKas * 1e8);
    const expectedSeller = Math.floor(contract.sellerCommitmentKas * 1e8);
    const expectedTotal = expectedBuyer + expectedSeller;
    console.log('[FROST-Poll] Expected: buyer=', expectedBuyer / 1e8, 'seller=', expectedSeller / 1e8, 'total=', expectedTotal / 1e8);

    const pollBalance = async () => {
      if (cancelled) return;
      try {
        const networkStr = contract.frostData?.network || 'testnet-10';
        const apiBase = networkStr.includes('testnet') ? 'https://api-tn10.kaspa.org' : 'https://api.kaspa.org';
        
        // Check FROST UTXOs (not balance — blocks stale-fund false positive)
        const utxoResp = await fetch(apiBase + '/addresses/' + contract.multisigAddress + '/utxos');
        if (!utxoResp.ok || cancelled) return;
        const frostUtxos = await utxoResp.json();
        if (!Array.isArray(frostUtxos)) return;
        const balance = frostUtxos.reduce((sum, u) => sum + Number(u.utxoEntry?.amount || '0'), 0);
        const utxoCount = frostUtxos.length;

        if (balance >= expectedTotal * 0.95 && expectedTotal > 0) {
          // GUARD: exactly 2 UTXOs (buyer + seller collateral)
          if (utxoCount !== 2) {
            console.log('[FROST-Poll] Balance:', balance / 1e8, 'but', utxoCount, 'UTXOs (need 2) — stale funds, skipping');
            return;
          }
          // GUARD: amounts must match expected buyer/seller ±5%
          const sortedA = frostUtxos.map(u => Number(u.utxoEntry?.amount || '0')).sort((a, b) => a - b);
          const sortedE = [expectedBuyer, expectedSeller].sort((a, b) => a - b);
          if (Math.abs(sortedA[0] - sortedE[0]) > sortedE[0] * 0.05 || Math.abs(sortedA[1] - sortedE[1]) > sortedE[1] * 0.05) {
            console.log('[FROST-Poll] UTXOs', sortedA.map(a => a / 1e8), '!= expected', sortedE.map(a => a / 1e8), '— mismatch, skipping');
            return;
          }
          console.log('[FROST-Poll] Balance:', balance / 1e8, 'UTXOs:', utxoCount, '✓ amounts match — advancing to step 4');
          if (!cancelled) {
            setBuyerLocked(true);
            setSellerLocked(true);
            setStep(4);
            updateFrostEntry(contract.agreementId || '', { step: 4 });
          }
          return;
        }

        // Partial balance: one party sent, auto-send ours if needed
        if (balance > 0 && balance < expectedTotal && utxoCount >= 1) {
          console.log('[FROST-Poll] Partial balance:', balance / 1e8, 'UTXOs:', utxoCount);
          
          // Check if WE need to send
          const myExpected = role === 'buyer' ? expectedBuyer : expectedSeller;
          const otherExpected = role === 'buyer' ? expectedSeller : expectedBuyer;
          
          // If other party sent their part, auto-send ours
          // Only BUYER auto-sends from poll. Seller already sent from handleAcceptFromInbox.
          if (role === 'buyer' && balance >= otherExpected * 0.95 && myExpected > 0) {
            // PARTIAL-GATE: require exactly the seller UTXO (count===1, amount within 5%) — blocks residue false-trigger
            const _amts = frostUtxos.map((u: any) => Number(u.utxoEntry?.amount || '0'));
            const _okOne = _amts.length === 1 && Math.abs(_amts[0] - otherExpected) <= otherExpected * 0.05;
            if (!_okOne) {
              console.log('[FROST-Poll] Buyer send BLOCKED — expected 1 seller UTXO ~', otherExpected/1e8, 'but saw', _amts.map(a=>a/1e8), '(residue?) — not sending');
              return;
            }
            // 5e PRE-FUND GUARD: refuse if seller's reclaim window has passed
            try {
              // L1 truth: escrow UTXO != seller funding output => refund input spent => refund dead.
              const _fpKj = await SecureStore.getItemAsync('kv_kill_' + contract.agreementId);
              const _fpK = _fpKj ? JSON.parse(_fpKj) : null;
              const _fpEsc = frostUtxos[0]?.outpoint?.transactionId || '';
              // Dead means the escrow UTXO IS the kill output, not merely "not A".
              const _fpKillId = _fpK && _fpK.txBody ? killTxIdOf(_fpK.txBody) : '';
              const _fpDead = !!(_fpEsc && _fpKillId && _fpEsc === _fpKillId);
              if (_fpDead) console.log('[5e-Guard] FROST-Poll: refund input spent — refund dead, window moot');
              const _N = _fpDead ? 0n : BigInt(Math.floor((contract.timeoutMinutes || 5) * DAA_PER_MIN));
              const _fundDAA = BigInt(frostUtxos[0]?.utxoEntry?.blockDaaScore || 0);
              if (_N > 0n && _fundDAA > 0n) {
                const _dagR = await fetch(apiBase + '/info/blockdag');
                const _dag = _dagR.ok ? await _dagR.json() : null;
                const _now = BigInt(_dag?.virtualDaaScore || 0);
                if (_now > 0n && _now >= _fundDAA + _N) {
                  console.warn('[5e-Guard] FROST-Poll BLOCKED — timeout passed. now=', String(_now), 'fund=', String(_fundDAA), 'N=', String(_N));
                  if (!cancelled) Alert.alert('Timeout passed', 'The seller can now reclaim their collateral. Not sending — start a new agreement.');
                  return;
                }
                console.log('[5e-Guard] FROST-Poll OK — remaining DAA=', String(_fundDAA + _N - _now));
              }
            } catch (e) { console.warn('[5e-Guard] FROST-Poll check failed — NOT funding:', e); return; }
            // KILL-TX GATE — the buyer never funds while the seller's refund can still fire.
            // This is the enforcement; the 5d UI check is only a courtesy.
            try {
              const _kj = await SecureStore.getItemAsync('kv_kill_' + contract.agreementId);
              if (!_kj) { console.warn('[Kill-Gate] No kill tx stored — NOT funding. Ask the seller to send it.'); return; }
              const _k = JSON.parse(_kj);
              const _escrowTxId = frostUtxos[0]?.outpoint?.transactionId || '';
              const _kKillId = killTxIdOf(_k.txBody);
              if (_escrowTxId !== _k.predictedTxId && _escrowTxId !== _kKillId) {
                console.warn('[Kill-Gate] Escrow is neither the kill input nor the kill output. This kill tx is not for this escrow. NOT funding.');
                if (!cancelled) Alert.alert('Cancel Ticket Mismatch', 'The cancel ticket the seller sent does not correspond to the collateral sitting in the agreement, so it cannot cancel their refund. Your payment has NOT been sent. Ask the seller to re-send it, and do not fund until this clears.');
                return;
              }
              if (_escrowTxId === _k.predictedTxId) {
                console.log('[Kill-Gate] Escrow still holds the seller-funded UTXO — broadcasting kill tx first');
                const _kr = await fetch(apiBase + '/transactions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(_k.txBody) });
                if (!_kr.ok) { const _t = await _kr.text(); /* KV_KILL_QUIET: a duplicate means the kill is already in - wait for the explorer */
                  try { const _kid = killTxIdOf(_k.txBody); const _q = _kid ? await fetch(apiBase + '/transactions/' + _kid) : null; const _qj: any = _q && _q.ok ? await _q.json() : null;
                    if ((_qj && _qj.is_accepted) || /already|orphan|double spend|spent/i.test(_t)) { console.log('[Kill-Gate] Kill already sent' + (_qj && _qj.is_accepted ? ' and accepted' : '') + ' - waiting for the explorer to show it, then funding'); return; } } catch {}
                  console.warn('[Kill-Gate] Kill broadcast failed — NOT funding:', _t.slice(0, 200)); return; }
                const _kres = await _kr.json();
                console.log('[Kill-Gate] Kill broadcast:', _kres.transactionId, '— refund is now dead. Funding on the next poll.');
      laUpsert({ agrId: contract.agreementId || '', killTxId: _kres.transactionId }).then(() => laStep(contract.agreementId || '', 'kill_broadcast')).catch(() => {});
                return;
              }
              console.log('[Kill-Gate] Seller UTXO already consumed — refund dead, safe to fund');
            } catch (e) { console.warn('[Kill-Gate] Check failed — NOT funding:', e); return; }
            const sentKey = 'kv_frost_poll_sent_' + contract.agreementId;
            const alreadySent = await AsyncStorage.getItem(sentKey);
            // AUDIT 2026-10-31: the persisted marker survives a remount; the in-memory set does not.
            if (alreadySent) { console.log('[FROST-Poll] already funded (persisted marker) - not sending again'); return; }
            if (!_sendInFlight.current.has(contract.agreementId || '') && !cancelled) {
              _sendInFlight.current.add(contract.agreementId || ''); // claim BEFORE any await
              try {
                const wallet = await loadMainWallet();
                if (!wallet || cancelled) { _sendInFlight.current.delete(contract.agreementId || ''); return; }
                console.log('[FROST-Poll] Counterparty sent! Auto-sending', myExpected / 1e8, 'KASPA');
                const sendResult = await sendKaspaViaRest({
                  senderAddress: wallet.address,
                  recipientAddress: contract.multisigAddress || '',
                  amountSompi: BigInt(myExpected),
                  privateKeyHex: wallet.privKeyHex,
                  network: wallet.network || 'testnet-10',
                  fundingAgrId: contract.agreementId || '', /* OWN-AGR-SPEND */
                });
                if (sendResult.success) {
                  await AsyncStorage.setItem(sentKey, sendResult.txId || String(Date.now()));
                  console.log('[FROST-Poll] Auto-sent! TX:', sendResult.txId);
                  if (role === 'buyer') { setBuyerLocked(true); setContract(prev => ({ ...prev, buyerLockTxId: sendResult.txId })); }
                  else { setSellerLocked(true); setContract(prev => ({ ...prev, sellerLockTxId: sendResult.txId })); }
                  // Record on TownHall
                  recordCollateral({ agreementId: contract.agreementId || '', pubkey: wallet.address, txId: sendResult.txId || '', frostAddress: contract.multisigAddress || '' }).catch(() => {});
                  // Merkle proof
                  uploadPerTxProof({ txId: sendResult.txId || '', txIndex: 0, amountSompi: BigInt(myExpected), scriptPubKey: '', daaScore: 0, txType: 'collateral', balanceAfter: 0, agreementId: contract.agreementId, uploadFn: async (data, tags) => { const r = await uploadToIrys(data, tags); return r.txId || ''; }, network: 'testnet' }).catch(() => {});
                } else {
                  if (!/may still land/.test(String(sendResult.error || ''))) _sendInFlight.current.delete(contract.agreementId || ''); console.warn('[FROST-Poll] Auto-send failed:', sendResult.error);
                }
              } catch (e) { _sendInFlight.current.delete(contract.agreementId || ''); console.warn('[FROST-Poll] Auto-send error:', e); }
            }
          }
        } else {
          console.log('[FROST-Poll] Balance:', balance / 1e8, 'KASPA, expected:', expectedTotal / 1e8);
        }
      } catch (e) { console.warn('[FROST-Poll] Error:', e); }
    };

    pollBalance();
    const interval = setInterval(pollBalance, 10000);
    return () => { cancelled = true; clearInterval(interval); };
  }, [step, contract.agreementId, contract.multisigAddress, role, contract.buyerPubkey, contract.sellerPubkey, contract.itemPriceKas, contract.sellerCommitmentKas])

  // Poll FROST address balance · auto-advance to step 4 when both confirmed
  useEffect(() => {
    // DISABLED: PartialSig-Poll — old auto-cosign path
    // Seller now signs via canonical sellerSignTemplate at step 5 (clipboard)
    if (step === 4 && role === 'seller') {
      console.log('[PartialSig-Poll] DISABLED — use canonical template flow at step 5');
    }
  }, [step, contract.agreementId, role, contract.buyerPubkey]);

  // Poll Arweave for counterparty's partial sig on step 4
  useEffect(() => {
    if (step !== 4 || !contract.agreementId) return;
    // Only seller needs to poll (buyer is the one who confirms delivery)
    if (role === 'buyer') return;
    
    let cancelled = false;
    const pollPartialSig = async () => {
      if (cancelled) return;
      try {
        // Check Arweave for PartialSig from counterparty
        // queryAgreementsFromArweave imported statically
        const results = await queryAgreementsFromArweave({
          status: 'PartialSig',
        });
        const match = results.find((r: any) => (r.agreementId || r.agreement_id || r.KVAgreementId) === contract.agreementId);
        if (match && match.signature && !cancelled) {
          console.log('[PartialSig-Poll] Found buyer partial sig on Arweave!');
          // Auto-complete: co-sign and broadcast
          try {
            const wallet = await loadMainWallet();
            if (!wallet || !contract.frostData) return;
            const totalAmount = BigInt(Math.floor((contract.itemPriceKas + contract.sellerCommitmentKas) * 1e8)) - 10000n;
            // 2-round FROST co-sign
            // completeFrost2Round imported statically from frost_complete
            // getFrostR imported statically
            // AsyncStorage imported statically
            // Split template from encrypted sig before decrypt
            let encSig = match.signature || '';
            let txTemplateB64 = '';
            const pipePos = encSig.indexOf('|');
            if (pipePos > 0) { txTemplateB64 = encSig.slice(pipePos + 1); encSig = encSig.slice(0, pipePos); }
            const decrypted = (() => { try { const d = decryptPartialSig({ encrypted: encSig, myPrivKeyHex: wallet.privKeyHex, counterpartyPubKeyHex: role === 'seller' ? (contract.buyerPubkey || '') : (contract.sellerPubkey || ''), ctx: { agreementId: contract.agreementId || '', buyerPubkey: contract.buyerPubkey || '', sellerPubkey: contract.sellerPubkey || '', multisigAddress: contract.multisigAddress || '', aggregatedPubkey: contract.frostData?.aggregatedPubkey || '', network: contract.frostData?.network || 'testnet-10', itemPriceKas: contract.itemPriceKas, sellerCommitmentKas: contract.sellerCommitmentKas, R_hex: '' }, nonce: match.nonce || '' }); console.log('[FROST] Decrypted counterparty partial sig'); return d; } catch (e) { console.warn('[FROST] Decrypt failed (MAC/context mismatch) - rejected, no raw fallback:', e); return ''; } })(); /* KV_RELAY_NO_RAW_FALLBACK */
            if (!decrypted) throw new Error('Unauthenticated/undecryptable relay sig ignored'); // caught below; TownHall paths still run
            let buyerR = '';
            // R comes from clipboard, not TownHall
            console.log('[FROST-R] R is clipboard-only, checking AsyncStorage');
            if (!buyerR) { try { const gql = '{ transactions(first: 10, tags: [{ name: "KV-AgreementId", values: ["' + contract.agreementId + '"] }]) { edges { node { tags { name value } } } } }'; const resp = await fetch('https://arweave.net/graphql', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: gql }) }); const json = await resp.json(); for (const edge2 of (json?.data?.transactions?.edges || [])) { const t2 = edge2?.node?.tags || []; const m2: Record<string, string> = {}; /* BASELINE-TYPES */ t2.forEach((t: any) => { m2[t.name] = t.value; }); const p2 = m2['KV-Pubkey'] || ''; if (p2 !== (role === 'seller' ? (contract.sellerPubkey || '') : (contract.buyerPubkey || '')) && m2['KV-FrostR']) { buyerR = m2['KV-FrostR']; console.log('[FROST-2R] Found counterparty R from Arweave:', buyerR.slice(0,20)); break; } } } catch {} }
            const sigStr = typeof decrypted === 'string' ? decrypted : '';
            // Parse all s values: R_agg_x (64) + s_0 (64) + s_1 (64) + ...
            const cpAllS: string[] = []; for (let si = 64; si < sigStr.length; si += 64) { cpAllS.push(sigStr.slice(si, si + 64)); }
            console.log('[FROST-2R] Buyer sent', cpAllS.length, 'partial s values');
            const buyerSig = cpAllS.length > 0 ? { R_agg_x_hex: sigStr.slice(0, 64), s_hex: cpAllS.join('') + (txTemplateB64 ? '|' + txTemplateB64 : '') } : undefined;
            const myNonceJson = await SecureStore.getItemAsync('kv_frost_nonce_' + (contract.agreementId || ''));
            if (!myNonceJson || !buyerR) { console.warn('[PartialSig-Poll] Missing nonce or buyer R, skipping'); return; }
            const result: { success: boolean; txId: string | null; explorerUrl?: string; error?: string } = { success: false, txId: null }; // DISABLED: completeFrost2Round({ frostAddress: contract.frostData, myPrivateKeyHex: wallet.privKeyHex, recipientAddress: wallet.address, amountSompi: totalAmount, myNonceJson, counterpartyR_hex: buyerR, counterpartySig: buyerSig, buyerAmountSompi: BigInt(Math.floor((contract.itemPriceKas || 0) * 1e8)), sellerAmountSompi: BigInt(Math.floor((contract.sellerCommitmentKas || 0) * 1e8)), buyerAddress: (() => { const bpk = contract.buyerPubkey || ''; const bx = bpk.length === 66 ? bpk.slice(2) : bpk; return aggregateToAddress('02' + bx, contract.frostData?.network || 'testnet-10'); })(), sellerAddress: wallet.address });
            if (result.success && result.txId) {
              console.log('[PartialSig-Poll] Release TX broadcast:', result.txId);
              try { const cpk = contract.buyerPubkey || ''; if (cpk) sendPushToCounterparty({ counterpartyPubkey: cpk, event: 'release_available', agreementId: contract.agreementId }); } catch {}
              setContract(prev => ({ ...prev, releaseTxId: result.txId || '', releaseExplorerUrl: result.explorerUrl || '' }));
              await SecureStore.deleteItemAsync('kv_frost_nonce_' + (contract.agreementId || '')).catch(() => {}); console.log('[FROST-R] Destroyed nonce for', contract.agreementId); setStep(7);
              
        // VERIFY k destruction
        const _kCheck = await SecureStore.getItemAsync('kv_frost_nonce_' + contract.agreementId);
        const _tCheck = await SecureStore.getItemAsync('kv_frost_template_' + contract.agreementId);
        console.log('[K-DESTROY] nonce:', _kCheck ? 'STILL EXISTS' : 'DESTROYED');
        console.log('[K-DESTROY] template:', _tCheck ? 'STILL EXISTS' : 'DESTROYED');
Alert.alert('Funds Released!', 'TX: ' + (result.txId || '').slice(0, 16) + '...\nFunds returned to your wallet.');
            } else {
              console.warn('[PartialSig-Poll] Broadcast failed:', result.error);
            }
          } catch (e) { console.warn('[PartialSig-Poll] Co-sign error:', e); }
        }
        // Try TownHall agreement status for partial sig (fastest)
        if (!cancelled) {
          try {
            const agrStatus = await getAgreementStatus(contract.agreementId || '');
            if (agrStatus) {
              const partialSig = role === 'seller' ? agrStatus.partial_sig_a : agrStatus.partial_sig_b;
              if (partialSig) {
                console.log('[PartialSig-Poll] Found on TownHall agreement status!');
                // Auto-complete
                try {
                  const w2 = await loadMainWallet();
                  if (w2 && contract.frostData && !cancelled) {
                    const total2 = BigInt(Math.floor((contract.itemPriceKas + contract.sellerCommitmentKas) * 1e8)) - 10000n;
                    const res2 = { success: false } as any; // DISABLED: completeFrostAndBroadcast (dead single-round path)
                    if (false /* disabled: old single-round */ && res2.success && res2.txId) {
                      console.log('[PartialSig-Poll] Release TX:', res2.txId);
                      setContract(prev => ({ ...prev, releaseTxId: res2.txId, releaseExplorerUrl: res2.explorerUrl }));
                      await SecureStore.deleteItemAsync('kv_frost_nonce_' + (contract.agreementId || '')).catch(() => {}); console.log('[FROST-R] Destroyed nonce for', contract.agreementId); setStep(7);
                      Alert.alert('Funds Released!', 'TX: ' + (res2.txId || '').slice(0, 16) + '...\nFunds returned to your wallet.');
                    }
                  }
                } catch (e3) { console.warn('[PartialSig-Poll] TownHall auto-complete failed:', e3); }
              }
            }
          } catch (e4) { console.warn('[PartialSig-Poll] TownHall status check failed:', e4); }
        }
        // Also try TownHall relay as fast path
        if (!cancelled) {
          // fetchPartialTx imported statically
          const relayPayload = await fetchPartialTx(contract.agreementId || '');
          if (relayPayload?.partialTx) {
            console.log('[PartialSig-Poll] Found on TownHall relay! Auto-completing...');
            setContract(prev => ({ ...prev, partialReleaseTx: relayPayload.partialTx }));
            // Auto-complete: co-sign and broadcast
            try {
              const w = await loadMainWallet();
              if (w && contract.frostData && !cancelled) {
                const total = BigInt(Math.floor((contract.itemPriceKas + contract.sellerCommitmentKas) * 1e8)) - 10000n; // subtract fee
                console.log('[PartialSig-Poll] Relay path skipped - using 2-round via Arweave poll'); const res = { success: false } as any;
                if (res.success && res.txId) {
                  console.log('[PartialSig-Poll] Release TX:', res.txId);
                  setContract(prev => ({ ...prev, releaseTxId: res.txId, releaseExplorerUrl: res.explorerUrl }));
                  await SecureStore.deleteItemAsync('kv_frost_nonce_' + (contract.agreementId || '')).catch(() => {}); console.log('[FROST-R] Destroyed nonce for', contract.agreementId); setStep(7);
                  Alert.alert('Funds Released!', 'TX: ' + (res.txId || '').slice(0, 16) + '...\nFunds returned to your wallet.');
                }
              }
            } catch (e) { console.warn('[PartialSig-Poll] TownHall auto-complete failed:', e); }
          }
        }
      } catch (e) { console.warn('[PartialSig-Poll] Error:', e); }
    };

    pollPartialSig();
    const interval = setInterval(pollPartialSig, 30000);
    return () => { cancelled = true; clearInterval(interval); };
  }, [step, contract.agreementId, role, contract.buyerPubkey]);

  // Background inbox poll every 30 seconds when on Join screen
  useEffect(() => {
    if (step !== 1 || agreementType !== 'join') return;
    let cancelled = false;
    const pollInbox = async () => {
      if (cancelled) return;
      try {
        const wallet = await loadMainWallet();
        if (!wallet || cancelled) return;
        const CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
        const dataPart = wallet.address.split(':')[1];
        const data5bit = Array.from(dataPart).map((c: string) => CHARSET.indexOf(c));
        const result: number[] = [];
        let buff = 0, bits = 0;
        for (const d of data5bit) { buff = (buff << 5) | d; bits += 5; while (bits >= 8) { bits -= 8; result.push((buff >> bits) & 0xff); } }
        let myPubkey = '';
        if (result[0] === 0x00 && result.length >= 33) {
          const xOnly = result.slice(1, 33);
          myPubkey = (await SecureStore.getItemAsync('kv_public_key')) || b2h(secpPub(wallet.privKeyHex));
        }
        if (!myPubkey || cancelled) return;
        // Layer 1: TownHall (instant)
        const allProposed = await listProposedAgreements();
        const thPending = allProposed.filter((a: any) => (a.party_a?.pubkey || a.pubkey || '') !== myPubkey && (a.status || '').toLowerCase() === 'proposed');
        if (thPending.length > 0 && !cancelled) {
          console.log('[Inbox-Poll] TownHall:', thPending.length, 'proposals');
          setInboxAgreements(prev => {
            const ids = new Set(prev.map(p => p.agreementId || p.agreement_id));
            const newOnes = thPending.filter((a: any) => !ids.has(a.agreementId || a.agreement_id));
            return prev; /* KV inbox off */
          });
        }
        // Layer 2: arweave.net (0.3s)
        try {
          const gql = '{ transactions(first: 50, tags: [{ name: "KV-Counterparty", values: ["' + myPubkey + '"] }, { name: "KV-Status", values: ["Proposed"] }], sort: HEIGHT_DESC) { edges { node { id, tags { name, value } } } } }';
          let arResp = await fetch('https://arweave.net/graphql', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: gql }) }).catch(() => null);
          if (!arResp?.ok) arResp = await fetch('https://arweave.net/graphql', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: gql }) });
          const arJson = await arResp.json();
          const arEdges = arJson?.data?.transactions?.edges || [];
          if (arEdges.length > 0 && !cancelled) {
            const arProposals = arEdges.map((edge: any) => {
              const tags = edge?.node?.tags || [];
              const tm: any = {};
              tags.forEach((t: any) => { tm[t.name] = t.value; });
              return { agreementId: tm['KV-AgreementId'] || '', pubkey: tm['KV-Pubkey'] || '', counterpartyPubkey: tm['KV-Counterparty'] || '', amount_sompi: parseInt(tm['KV-Amount'] || '0'), buyerAmountSompi: parseInt(tm['KV-BuyerAmount'] || '0'), sellerAmountSompi: parseInt(tm['KV-SellerAmount'] || '0'), description: tm['KV-Description'] || '', network: tm['KV-Network'] || 'testnet-10', status: 'Proposed', arweave_tx_id: edge.node.id, frostAddress: tm['KV-FrostAddress'] || '', partyA: { pubkey: tm['KV-Pubkey'] || '', amount_sompi: parseInt(tm['KV-Amount'] || '0') } };
            }).filter((a: any) => a.agreementId && a.pubkey !== myPubkey);
            if (arProposals.length > 0) {
              console.log('[Inbox-Poll] Arweave:', arProposals.length, 'proposals');
              setInboxAgreements(prev => {
                const ids = new Set(prev.map(p => p.agreementId || p.agreement_id));
                const newOnes = arProposals.filter((a: any) => !ids.has(a.agreementId));
                return prev; /* KV inbox off */
              });
            }
          }
        } catch (e) { /* Arweave poll failed, non-fatal */ }
      } catch (e) { console.warn('[Inbox-Poll] Error:', e); }
    };
    const interval = setInterval(pollInbox, 30000);
    return () => { cancelled = true; clearInterval(interval); };
  }, [step, agreementType]);



  
  // Generate FROST address when both pubkeys available
  useEffect(() => {
    const generateFrostAddress = async () => {
      if (step === 3 && !contract.multisigAddress && contract.buyerPubkey && contract.sellerPubkey) {
        let currentDaa = 0;
        try {
          // KV_ACTIVE_NET: the escrow lives on the network the wallet is in (Real = mainnet,
          // Tutorial = testnet). A stale saved 'testnet-10' must never put a mainnet trade in a testnet escrow.
          const network: KaspaNetwork = require('./kv_vault_active').kvActiveNet();
          
          // Deterministic agreement ID from proposal variables
          const { sha256: sha256Agr } = require('@noble/hashes/sha256');
          // Get UTXO tag for unique AGR ID
          const propWalletForTag = await loadMainWallet();
          let utxoTag = 'no-utxo';
          if (propWalletForTag) {
            try {
              await releaseExpiredCommitments();
            const ledgerResult = await syncLedger(propWalletForTag.address);
              const firstFree = ledgerResult.utxos.find((u: any) => u.status === 'free');
              if (firstFree) { utxoTag = firstFree.utxoKey; console.log('[AGR-ID] UTXO tag:', utxoTag); }
            } catch (e) { console.warn('[AGR-ID] Ledger sync failed:', e); }
          }
          const agrInput = new TextEncoder().encode(
            (contract.buyerPubkey || '') + 
            (contract.sellerPubkey || '') + 
            Math.floor(contract.itemPriceKas * 1e8).toString() +
            Math.floor(contract.sellerCommitmentKas * 1e8).toString() +
            network +
            utxoTag +
            (contract.itemDescription || '') +
            String(Date.now())


          );
          const agrHash = sha256Agr(agrInput);
          const agreementId = 'AGR_' + Array.from(agrHash.slice(0, 6)).map(b => b.toString(16).padStart(2, '0')).join('');
          try { await require('./kv_usd_deal').loadUsdTerms(agreementId, contract.itemDescription); } catch {} // KV_USD_DEAL: keep this phone's copy of the terms
          
          // Derive locally with verification code
          // L1 check: find first clean FROST address (counter 0,1,2...)
          let frostData: any = null;
          const _frostApi = network.includes('testnet') ? 'https://api-tn10.kaspa.org' : 'https://api.kaspa.org';
          for (let _n = 0; _n < 1; _n++) { // PASTE-ONLY: pin buyer to counter-0 (qppw56), no scan-away
            const _candidate = deriveFrostAddressLocal({ pubkeyA: contract.buyerPubkey, pubkeyB: contract.sellerPubkey, network, agreementId, frostCounter: _n, p2sh: true }); // KV_ESCROW_P2SH: new escrows are hashed
            try {
              const _br = await fetch(_frostApi + '/addresses/' + _candidate.address + '/balance');
              if (_br.ok) {
                const _bd = await _br.json();
                if (BigInt(_bd.balance || '0') === 0n) { frostData = _candidate; console.log('[FROST-L1] Clean at nonce', _n, _candidate.address.slice(0,30)); break; }
                else { console.log('[FROST-L1] Nonce', _n, 'has', Number(BigInt(_bd.balance || '0'))/1e8, 'KAS, skipping'); }
              } else { frostData = _candidate; break; }
            } catch { frostData = _candidate; break; }
          }
          if (!frostData) frostData = deriveFrostAddressLocal({ pubkeyA: contract.buyerPubkey, pubkeyB: contract.sellerPubkey, network, agreementId, frostCounter: 0, p2sh: true }); // KV_ESCROW_P2SH
          
          const verificationCode = generateVerificationCode(
            contract.buyerPubkey, 
            contract.sellerPubkey
          );
          
          // Covenant safety check on FROST address
        const aggPk = (contract.frostData?.aggregatedPubkey || '').replace(/^02|^03/, '');
        const frostScriptCheck = aggPk.length === 64 ? '20' + aggPk + 'ac' : '';
        if (frostScriptCheck && !isPureP2PK(frostScriptCheck)) { console.error('[COVENANT] ⚠️ FROST address has non-standard script!'); await new Promise((resolve) => Alert.alert('⚠️ Covenant Detected', 'FROST address contains a non-standard script. This may be a programmed UTXO that could claw back funds.\n\nProceed at your own risk.', [{ text: 'Stop (Recommended)', style: 'cancel', onPress: () => resolve(false) }, { text: 'I understand, continue', style: 'destructive', onPress: () => resolve(true) }])).then(ok => { if (!ok) return; }); }
        console.log('[Neighbor] Derived FROST address:', frostData.address);
            laUpsert({ agrId: agreementId, frostAddress: frostData.address, frostCounter: frostData.frostCounter }).catch(() => {}); /* FILL-FROSTADDR */
          console.log('[Neighbor] Verification code:', verificationCode);
          
          setContract(prev => ({
            ...prev,
            multisigAddress: frostData.address,
            frostData,
            agreementId,
            verificationCode,
          }));
          
          // Propose agreement on TownHall relay
          try {
            const propWallet = await loadMainWallet();
            const myPubkey = role === 'buyer' ? contract.buyerPubkey : contract.sellerPubkey;
            const counterPubkey = role === 'buyer' ? contract.sellerPubkey : contract.buyerPubkey;
            const myAmount = role === 'buyer' ? Math.floor(contract.itemPriceKas * 1e8) : Math.floor(contract.sellerCommitmentKas * 1e8);
            // Fetch current L1 DAA score for deterministic ordering
            try {
              // AUDIT 2026-10-31: 'kaspa_network' is stale on mainnet (read testnet, ~2M behind).
              const nw = String(frostData?.network || require('./kv_vault_active').kvActiveNet());
              const daaBase = nw.includes('testnet') ? 'https://api-tn10.kaspa.org' : 'https://api.kaspa.org';
              const daaResp = await fetch(daaBase + '/info/virtual-chain-blue-score');
              if (daaResp.ok) { const daaData = await daaResp.json(); currentDaa = daaData.blueScore || 0; }
            } catch (e) { console.warn('[Neighbor] DAA fetch failed:', e); }
            // Check duplicate proposal guard
            const dupGuard = await isAlreadyCommitted(agreementId);
            if (dupGuard.committed) {
              console.log('[UTXO-Guard] Already committed to', agreementId, '- skipping re-propose');
              Alert.alert('Already Proposed', 'Agreement ' + agreementId.slice(0,12) + ' already exists. Reset to create a new one.');
              setIsLoading(false);
              return;
            }
            // Also check TownHall for existing agreement
            try {
              const thCheck = await getAgreementStatus(agreementId);
              if (thCheck && !thCheck.error) {
                console.log('[TH-Guard] Agreement already exists on TownHall:', agreementId, 'status:', thCheck.status);
                setIsLoading(false);
                return;
              }
            } catch(thErr) { console.log('[TH-Guard] TownHall check failed (proceeding):', thErr); }
            // [FROSTLIST-HOIST] persist BEFORE any network call - a TownHall throw or success:false
            // must not leave the agreement invisible to the background poller (loop B).
            await addToFrostList({
              agrId: agreementId, frostAddr: frostData.address, role: role === 'seller' ? 'seller' : 'buyer', step: 3,
              buyerAmount: contract.itemPriceKas, sellerAmount: contract.sellerCommitmentKas,
              buyerPubkey: contract.buyerPubkey || '', sellerPubkey: contract.sellerPubkey || '',
              description: (contract.itemDescription || '') + (contract.shippingCenter ? ' - Ship to: ' + contract.shippingCenter : ''), createdAt: Date.now(),
              timeoutN: Math.floor((contract.timeoutMinutes || 5) * DAA_PER_MIN),
            });
            console.log('[Neighbor] Proposing to TownHall:', agreementId, 'frost:', frostData.address, 'blue score:', currentDaa);
            const proposeResult = await proposeAgreement({
              agreementId: agreementId,
              pubkey: myPubkey || '',
              amount_sompi: Math.floor(contract.itemPriceKas * 1e8) + Math.floor(contract.sellerCommitmentKas * 1e8),
              signature: 'frost_create_' + Date.now(),
              description: (contract.itemDescription || '') + (contract.shippingCenter ? ' - Ship to: ' + contract.shippingCenter : ''),
              network,
              counterpartyPubkey: counterPubkey || undefined,
              frostAddress: frostData.address,
              daaScore: currentDaa,
              buyerAmountSompi: Math.floor(contract.itemPriceKas * 1e8),
              sellerAmountSompi: Math.floor(contract.sellerCommitmentKas * 1e8),
              timeoutN: Math.floor((contract.timeoutMinutes || 5) * DAA_PER_MIN),
            } as any);
            // Reduce spendable for proposer (input cap)
            console.log('[Neighbor] Proposal sent ? waiting for counterparty to accept');
            // Push notify counterparty
            try { const cpk = (contract as any)?.counterpartyPubkey || (contract as any)?.sellerPubkey || ''; if (cpk) sendPushToCounterparty({ counterpartyPubkey: cpk, event: 'agreement_proposed', agreementId: contract.agreementId }); } catch {}
            if (!proposeResult?.success) {
              console.warn('[Neighbor] TownHall propose failed:', JSON.stringify(proposeResult));
              Alert.alert('Proposal Failed', 'Could not post to TownHall. Please try again.');
            } else {
              console.log('[Neighbor] Agreement proposed on TownHall:', agreementId);
      laUpsert({ agrId: agreementId, role: 'buyer', origin: 'mine' }).catch(() => {});
              // Tag UTXOs only after successful proposal
              try {
                const proposeAmount = role === 'buyer' ? BigInt(Math.floor(contract.itemPriceKas * 1e8)) : BigInt(Math.floor(contract.sellerCommitmentKas * 1e8));
                if (proposeAmount > 0n) {
                  console.log("[UTXO-Debug] propWallet address:", propWallet?.address?.slice(0,30), "amount:", proposeAmount.toString());
                  const debugResult = await syncLedger(propWallet?.address || ""); console.log("[UTXO-Debug] syncLedger:", debugResult.utxos.length, "free,", debugResult.allEntries.length, "total, spendable:", Number(debugResult.spendableBalance)/1e8, "committed:", Number(debugResult.committedBalance)/1e8);
                  const tagResult = await canonicalCommit(propWallet?.address || '', proposeAmount, agreementId, 'buyer', myPubkey || '');
                  console.log('[UTXO-Tag] Buyer proposal tagged:', tagResult.success, 'hashes:', tagResult.commitHashes?.length);
                }
              } catch (e) { console.warn('[Neighbor] Proposer ledger commit skipped:', e); }
              // R nonce is now generated at signing time (step 5), not proposal time
              // This keeps k alive for seconds instead of days
              addToFrostList({
                agrId: agreementId, frostAddr: frostData.address, role: role === 'seller' ? 'seller' : 'buyer', step: 3,
                buyerAmount: contract.itemPriceKas, sellerAmount: contract.sellerCommitmentKas,
                buyerPubkey: contract.buyerPubkey || '', sellerPubkey: contract.sellerPubkey || '',
                description: (contract.itemDescription || '') + (contract.shippingCenter ? ' - Ship to: ' + contract.shippingCenter : ''), createdAt: Date.now(),
                timeoutN: Math.floor((contract.timeoutMinutes || 5) * DAA_PER_MIN),
              });
              if (proposeResult?.arweaveTxId) {
                console.log('[Neighbor] Arweave TX ID:', proposeResult.arweaveTxId);
                setContract(prev => ({ ...prev, arweaveTxId: proposeResult.arweaveTxId }));
              }
            }
          } catch (e) { console.warn('[Neighbor] TownHall propose failed:', e); }
          // L1 inscription disabled · Arweave inscription is the permanent record
          // wRPC sendWithInscription not available from React Native/Hermes
          console.log('[Neighbor] Skipping wRPC inscription (Arweave is source of truth)');
        } catch (e) {
          console.error('[Neighbor] FROST derivation failed:', e);
          Alert.alert('Error', 'Failed to derive FROST address');
        }
      }
    };
    generateFrostAddress();
  }, [step, contract.buyerPubkey, contract.sellerPubkey]);
  
  useEffect(() => {
    const loadMyPubkey = async () => {
      try {
        const wallet = await loadMainWallet();
        if (!wallet) return;
        const CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
        const dataPart = wallet.address.split(':')[1];
        const data5bit = Array.from(dataPart).map((c: string) => CHARSET.indexOf(c));
        const result: number[] = [];
        let buff = 0, bits = 0;
        for (const d of data5bit) { buff = (buff << 5) | d; bits += 5; while (bits >= 8) { bits -= 8; result.push((buff >> bits) & 0xff); } }
        if (result[0] === 0x00 && result.length >= 33) {
          const xOnly = result.slice(1, 33);
          const pubkey = (await SecureStore.getItemAsync('kv_public_key')) || b2h(secpPub(wallet.privKeyHex));
          console.log('[Neighbor] My pubkey:', pubkey);
          // Only set pubkey if FROST hasn't been derived yet
          if (!contract.multisigAddress) {
            if (role === 'buyer') {
              setContract(prev => ({ ...prev, buyerPubkey: pubkey }));
            } else {
              setContract(prev => ({ ...prev, sellerPubkey: pubkey }));
            }
          } else {
            console.log('[Neighbor] Pubkey frozen ? FROST already derived');
          }
        }
      } catch (e) {
        console.error('[Neighbor] Failed to load pubkey:', e);
      }
    };
    if (role) loadMyPubkey();
  }, [role]);
  
  const handleSetCounterparty = (addr: string) => {
    setCounterpartyKaspaAddr(addr);
    // OPTION-B: counterparty pubkey pasted directly (66 hex, real 02/03 parity) — no address guessing
    const _pk = (addr || '').trim().toLowerCase();
    if (/^0[23][0-9a-f]{64}$/.test(_pk)) {
      try {
        const _net = (contract.frostData?.network || require('./kv_vault_active').kvActiveNet()); // AUDIT: was 'testnet-10'
        const _xonly = _pk.slice(2);
        let _derivedAddr = '';
        try { _derivedAddr = deriveAddress(_xonly, _net as any); } catch (e) { console.warn('[OptionB] deriveAddress failed:', e); }
        console.log('[Neighbor][OptionB] Counterparty pubkey used directly:', _pk.slice(0,16), 'addr:', (_derivedAddr||'').slice(0,30));
        (async () => {
          let _mine = '';
          try { _mine = ((await SecureStore.getItemAsync('kv_public_key')) || '').trim().toLowerCase(); } catch {}
          if (_mine && _mine === _pk) {
            console.warn('[OptionB] SELF-COUNTERPARTY BLOCKED:', _pk.slice(0, 16));
            setCounterpartyKaspaAddr('');
            setCounterpartyAddress(null);
            setContract(prev => ({ ...prev, sellerPubkey: role === 'buyer' ? '' : prev.sellerPubkey, buyerPubkey: role === 'buyer' ? prev.buyerPubkey : '', counterpartyPubkey: '' }));
            Alert.alert('That Is Your Own Key', 'You pasted your own public key as the counterparty. An agreement needs two different parties - paste the other party key.');
            return;
          }
          if (role === 'buyer') {
            setContract(prev => ({ ...prev, sellerPubkey: _pk, counterpartyPubkey: _pk }));
          } else {
            setContract(prev => ({ ...prev, buyerPubkey: _pk, counterpartyPubkey: _pk }));
          }
        })();
        if (_derivedAddr) { setCounterpartyKaspaAddr(_derivedAddr); setCounterpartyAddress(_derivedAddr); }
      } catch (e) { console.warn('[OptionB] pubkey branch failed:', e); }
      return;
    }
    if (addr.length > 40 && (addr.startsWith('kaspa:') || addr.startsWith('kaspatest:'))) {
      try {
        const CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
        const dataPart = addr.split(':')[1];
        const data5bit = Array.from(dataPart).map(c => CHARSET.indexOf(c));
        const result: number[] = [];
        let buff = 0, bits = 0;
        for (const d of data5bit) { buff = (buff << 5) | d; bits += 5; while (bits >= 8) { bits -= 8; result.push((buff >> bits) & 0xff); } }
        if (result[0] === 0x00 && result.length >= 33) {
          const xOnly = result.slice(1, 33);
          const pubkeyHex = '02' + xOnly.map(b => b.toString(16).padStart(2, '0')).join(''); // Counterparty: prefix unknown from address, proposal overrides
          console.log('[Neighbor] Counterparty pubkey from address:', pubkeyHex);
          if (role === 'buyer') {
            setContract(prev => ({ ...prev, sellerPubkey: pubkeyHex, counterpartyPubkey: pubkeyHex }));
          } else {
            setContract(prev => ({ ...prev, buyerPubkey: pubkeyHex, counterpartyPubkey: pubkeyHex }));
          }
          setCounterpartyAddress(addr);
        }
      } catch (e) {
        console.warn('[Neighbor] Failed to parse address:', e);
      }
    }
  };


  // === PARTY B INBOX: Load pending agreements from TownHall ===
  const loadInbox = async () => {
    try { await releaseExpiredCommitments(); } catch (e) { console.warn('[UTXO-Expiry] Check failed:', e); }
    setInboxLoading(true);
    try {
      const wallet = await loadMainWallet();
      if (!wallet) { setInboxLoading(false); return; }
      // Derive pubkey from address
      const CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
      const dataPart = wallet.address.split(':')[1];
      const data5bit = Array.from(dataPart).map((c: string) => CHARSET.indexOf(c));
      const result: number[] = [];
      let buff = 0, bits = 0;
      for (const d of data5bit) { buff = (buff << 5) | d; bits += 5; while (bits >= 8) { bits -= 8; result.push((buff >> bits) & 0xff); } }
      let myPubkey = '';
      if (result[0] === 0x00 && result.length >= 33) {
        const xOnly = result.slice(1, 33);
        myPubkey = (await SecureStore.getItemAsync('kv_public_key')) || b2h(secpPub(wallet.privKeyHex));
      }
      if (!myPubkey) { setInboxLoading(false); return; }
      const agreements = await listMyAgreements(myPubkey);
      // Also fetch all proposed agreements (for Party B inbox)
      // listProposedAgreements imported statically
      const allProposed = await listProposedAgreements();
      // Arweave fallback — query permanent storage if TownHall cache is empty
      let arweaveProposals: any[] = [];
      // Always query Arweave · TownHall is stateless and may have stale data
      try {
        arweaveProposals = await queryAgreementsFromArweave({ status: 'Proposed', network: require('./kv_net').KV_NET });
        console.log('[Neighbor] Arweave found', arweaveProposals.length, 'proposals');
      } catch (e) { console.warn('[Neighbor] Arweave query failed:', e); }
      // Show proposed agreements where I'm NOT party A (i.e., I can accept)
      const allAgreements = [...agreements, ...allProposed, ...arweaveProposals];
      const seen = new Set<string>();
      // Deduplicate by agreementId, sort by DAA (deterministic)
      const byId = new Map();
      for (const a of allAgreements) {
        const id = a.agreementId || a.agreement_id || '';
        if (!id) continue;
        const daa = Number(a.daaScore || a.daa_score || 0);
        const ts = Number(a.unix_time || a.created_at || a.createdAt || a.timestamp || 0);
        const score = daa > 0 ? daa : ts;
        const existing = byId.get(id);
        if (!existing || score > (existing._score || 0)) byId.set(id, { ...a, _score: score });
      }
      const pending = Array.from(byId.values())
        .filter((a) => {
          if ((a.status || '').toLowerCase() !== 'proposed') return false;
          return (a.partyA?.pubkey || a.party_a?.pubkey || a.pubkey || '') !== myPubkey;
        })
        .sort((a, b) => (b._score || 0) - (a._score || 0))
        .slice(0, 10);
      // Remove fake/test proposals with invalid pubkeys
      const validPending = pending.filter((a) => {
        const pk = a.partyA?.pubkey || a.party_a?.pubkey || a.pubkey || '';
        const amt = Number(a.partyA?.amount_sompi || a.party_a?.amount_sompi || a.amount_sompi || 0);
        return pk.length >= 60 && (pk.startsWith('02') || pk.startsWith('03')) && amt >= 0;
      });
      // Enrich: if entry has amount but no buyer/seller split, get from Arweave
      const enrichedPending = validPending.map((a: any) => {
        if (!a.buyerAmountSompi && a.amount_sompi > 0) {
          const arMatch = arweaveProposals?.find((ar: any) => (ar.agreementId || ar.agreement_id) === (a.agreementId || a.agreement_id));
          if (arMatch?.buyerAmountSompi) {
            a.buyerAmountSompi = arMatch.buyerAmountSompi;
            a.sellerAmountSompi = arMatch.sellerAmountSompi;
          }
        }
        return a;
      });
      // Phase 3: Direct Goldsky query for proposals addressed to MY pubkey
      try {
        const myGql = '{ transactions(first: 50, tags: [{ name: "KV-Counterparty", values: ["' + myPubkey + '"] }, { name: "KV-Status", values: ["Proposed"] }], sort: HEIGHT_DESC) { edges { node { id, tags { name, value } } } } }';
        let myResp = await fetch('https://arweave.net/graphql', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: myGql }) }).catch(() => null);
        if (!myResp?.ok) myResp = await fetch('https://arweave.net/graphql', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: myGql }) });
        const myJson = await myResp.json();
        const myEdges = myJson?.data?.transactions?.edges || [];
        console.log('[Neighbor] Direct inbox query found', myEdges.length, 'proposals for me');
        for (const edge of myEdges) {
          const tags = edge?.node?.tags || [];
          const tm: any = {};
          tags.forEach((t: any) => { tm[t.name] = t.value; });
          const agrId = tm['KV-AgreementId'] || '';
          if (!agrId || enrichedPending.find((a: any) => (a.agreementId || a.agreement_id) === agrId)) continue;
          enrichedPending.push({
            agreementId: agrId,
            pubkey: tm['KV-Pubkey'] || '',
            counterpartyPubkey: tm['KV-Counterparty'] || '',
            amount_sompi: parseInt(tm['KV-Amount'] || '0'),
            buyerAmountSompi: parseInt(tm['KV-BuyerAmount'] || '0'),
            sellerAmountSompi: parseInt(tm['KV-SellerAmount'] || '0'),
            description: tm['KV-Description'] || '',
            network: tm['KV-Network'] || 'testnet-10',
            status: 'Proposed',
            arweave_tx_id: edge.node.id,
            frostAddress: tm['KV-FrostAddress'] || '',
            frostCounter: tm['KV-FrostCounter'] !== undefined ? parseInt(tm['KV-FrostCounter']) : undefined,
            partyA: { pubkey: tm['KV-Pubkey'] || '', amount_sompi: parseInt(tm['KV-Amount'] || '0') },
          });
        }
      } catch (e) { console.warn('[Neighbor] Direct inbox query failed:', e); }
      console.log('[Neighbor] Inbox:', enrichedPending.length, 'valid proposals (filtered', pending.length - enrichedPending.length, 'invalid)');
      setInboxAgreements(prev => {
        const ids = new Set(enrichedPending.map(p => p.agreementId || p.agreement_id));
        const kept = prev.filter(p => !ids.has(p.agreementId || p.agreement_id));
        return [...enrichedPending, ...kept];
      }); /* original merge - superseded below by LOCAL-FIRST-INBOX */
      let _localItems: any[] = [];
      try {
        const _local = await listActiveAgreements();
        _localItems = _local.filter((l) => l.step === 'proposed' && (l.buyerPubkey || l.sellerPubkey)).map((l) => {
          const _b = Number(l.buyerAmountSompi || 0); const _se = Number(l.sellerAmountSompi || 0);
          let _verified = true; try { if (l.proposalBody) { const _vp = parseProposal(l.proposalBody); _verified = !!_vp && _vp.valid !== false; } } catch { _verified = false; }
          return { agreementId: l.agrId, agreement_id: l.agrId, pubkey: l.buyerPubkey || '', counterpartyPubkey: l.sellerPubkey || '', amount_sompi: _b + _se, buyerAmountSompi: _b, sellerAmountSompi: _se, description: l.description || '', network: l.network || 'testnet-10', status: 'Proposed', frostCounter: l.frostCounter, timeoutN: Number(l.timeoutN || 0), frostAddress: l.frostAddress || '', partyA: { pubkey: l.buyerPubkey || '', amount_sompi: _b + _se }, _score: l.updatedAt || l.createdAt || 0, _local: true, _verified };
        });
      } catch (e) { console.warn('[LocalAgr] inbox map failed:', e); }
      const _localIds = new Set(_localItems.map(i => i.agreementId));
      const _remoteOnly = enrichedPending.filter(p => !_localIds.has(p.agreementId || p.agreement_id));
      console.log('[Neighbor] Inbox local-first:', _localItems.length, 'local +', _remoteOnly.length, 'remote-only');
      setInboxAgreements(prev => {
        const ids = new Set([..._localIds, ..._remoteOnly.map(p => p.agreementId || p.agreement_id)]);
        const kept = prev.filter(p => !ids.has(p.agreementId || p.agreement_id));
        return [..._localItems, ..._remoteOnly, ...kept];
      });
    } catch (e) {
      console.error('[Neighbor] Inbox load error:', e);
    }
    setInboxLoading(false);
  };

  
  // === LOCAL AGREEMENTS (source of truth for the visible list) ===
  const loadLocalList = async () => {
    setLocalLoading(true);
    try {
      const _mod = await import('./local_agreements');
      const _all = await _mod.listActiveAgreements();
      const _rows: any[] = [];
      for (const _a of _all) {
        if (!_a || !_a.agrId) continue;
        if (_a.step === 'aborted') continue;
        let _phase = '', _bal = 0, _route = '', _b = 0, _se = 0, _frost = '', _l1 = false, _uc = -1, _nf = false;
        try {
          const _ph = await _mod.derivePhase(_a.agrId);
          _phase = _ph.phase; _bal = _ph.balanceKas; _b = _ph.buyerKas; _se = _ph.sellerKas; _frost = _ph.frostAddress;
          _route = _mod.routeForPhase(_ph.phase); _l1 = !!_ph.l1Ok; _uc = Number((_ph as any).utxoCount ?? -1); _nf = !!(_ph as any).neverFunded;
          if (_ph.phase === 'aborted') { try { await _mod.abortAgreement(_a.agrId, 'cancel ticket sent, agreement empty'); } catch {} continue; } // KV_KILL_DONE: cancelled and empty - off the list
          // KV_DEAL_SWIPE: a finished deal falls off the list for good
          if (_ph.phase === 'complete') { try { if (_a.step !== 'complete') await _mod.advanceStep(_a.agrId, 'complete'); } catch {} continue; }
        } catch (e) { console.warn('[LocalList] derivePhase failed', _a.agrId, e); _b = Number(_a.buyerAmountSompi || 0) / 1e8; _se = Number(_a.sellerAmountSompi || 0) / 1e8; }
        const _role = _a.role || (_a.origin === 'mine' ? 'buyer' : 'seller'); /* ROLE-LABEL-FIX: stored role wins; origin fallback only */
        _rows.push({ agrId: _a.agrId, role: _role, phase: _phase || _a.step || 'proposed', route: _route, utxoCount: _uc, neverFunded: _nf, balanceKas: _bal, buyerKas: _b, sellerKas: _se, frostAddress: _frost, network: _a.network || 'testnet-10', frostCounter: _a.frostCounter, buyerPubkey: _a.buyerPubkey || '', sellerPubkey: _a.sellerPubkey || '', description: _a.description || _a.agrId /* RESUME-PUBKEY-FIX */, l1Ok: _l1, updatedAt: _a.updatedAt || _a.createdAt || 0 });
      }
      _rows.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      setLocalList(_rows);
      console.log('[LocalList] Loaded', _rows.length, 'local agreements');
    } catch (e) { console.warn('[LocalList] load failed:', e); }
    setLocalLoading(false);
  };

  // KV_PASTE_GUARD: a pasted KV-STEP header may only move the step along the state machine
  // (canTransition, or at most one step forward / back to an earlier step) and may never
  // contradict a role that is already set.
  const kvPasteGuard = async (kind: string): Promise<boolean> => {
    const _target = kind === 'TEMPLATES' || kind === 'COSIG' ? 3 : kind === 'RESPONSE' || kind === 'TEMPLATE' ? 5 : -1;
    const _impliedRole = kind === 'TEMPLATES' || kind === 'RESPONSE' ? 'buyer' : kind === 'COSIG' || kind === 'TEMPLATE' ? 'seller' : null;
    if (_target < 0 || !_impliedRole) return true; // unknown kinds are handled by the caller
    if (role && role !== _impliedRole) {
      Alert.alert('Wrong Side', 'This ' + kind + ' payload is for the ' + _impliedRole + ', but you are the ' + role + ' in this agreement. Nothing was changed.');
      return false;
    }
    let _ok = _target <= step + 1;
    if (!_ok) { try { _ok = canTransition(step as any, _target as any, null).ok; } catch { _ok = false; } }
    // KV_PASTE_GUARD_FUNDED: a seller stuck at step 3 (funding poll amount mismatch) must still be
    // able to paste the buyer's release TEMPLATE once their escrow is verifiably funded.
    if (!_ok && kind === 'TEMPLATE' && step === 3 && _impliedRole === 'seller') {
      const _ga = contract.agreementId || '';
      try {
        if (_ga && (await SecureStore.getItemAsync('kv_funded_' + _ga))) _ok = true;
        else if (_ga) {
          let _gp = ''; try { const _gr = await SecureStore.getItemAsync('kv_refund_' + _ga); _gp = _gr ? String(JSON.parse(_gr).predictedTxId || '') : ''; } catch {}
          const _gfa = contract.multisigAddress || contract.frostData?.address || '';
          if (_gp && _gfa) _ok = (await kvCheckEscrowFunded({ network: String(contract.frostData?.network || 'testnet-10'), frostAddr: _gfa, predictedTxId: _gp })) === 'funded';
        }
      } catch { _ok = false; }
      if (_ok) console.log('[KV_PASTE_GUARD] seller 3->5 allowed: escrow verifiably funded');
    }
    if (!_ok) {
      Alert.alert('Out of Order', 'This ' + kind + ' payload belongs to step ' + _target + ', but this agreement is at step ' + step + '. Resume the agreement to the right step first, then paste again. Nothing was changed.');
      return false;
    }
    return true;
  };

  const handleBannerPaste = async () => { /* BANNER-PASTE: one-tap clipboard routing for ceremony payloads */
    try {
      const txt = kvDropTitle((await Clipboard.getStringAsync()) || '');
      const _rt = txt.trim();
      if (!_rt) { Alert.alert('Clipboard Empty', 'Copy the payload from your DM first.'); return; }
      if (_rt.startsWith('KV-STEP-')) {
        const _rnl = _rt.indexOf('\n');
        const _rhdr = _rnl >= 0 ? _rt.slice(0, _rnl) : _rt;
        const _rbody = _rnl >= 0 ? _rt.slice(_rnl + 1).trim() : '';
        const _rm = _rhdr.match(/^KV-STEP-(\d+)-([A-Z]+)\|(.+)$/);
        if (_rm && _rbody) {
          const _rkind = _rm[2]; const _rhAgr = _rm[3].trim();
          const _rcur = contract.agreementId || '';
          if (_rhAgr && _rcur && _rhAgr !== _rcur) { Alert.alert('Different Agreement', 'This payload is for ' + _rhAgr + ' but ' + _rcur + ' is open. Switch via the Active tab first.'); return; }
          if (!(await kvPasteGuard(_rkind))) return; // KV_PASTE_GUARD
          if (_rkind === 'TEMPLATES') { recordPayload((_rhAgr || contract.agreementId || ''), 'templates', _rbody, 'in').catch(()=>{}); setStagedCosign(_rbody); if (!role) setRole('buyer'); setStep(3); Alert.alert('Routed', 'Seller\'s safety net is in the AMBER box. Review it and approve below.'); return; }
          if (_rkind === 'COSIG') { recordPayload((_rhAgr || contract.agreementId || ''), 'cosig', _rbody, 'in').catch(()=>{}); setStagedSig(_rbody); if (!role) setRole('seller'); setStep(3); Alert.alert('Routed', 'Buyer\'s approval is in the GREEN box.'); return; }
          if (_rkind === 'RESPONSE') { recordPayload((_rhAgr || contract.agreementId || ''), 'response', _rbody, 'in').catch(()=>{}); setSellerResponseB64(_rbody); if (!role) setRole('buyer'); setStep(5); Alert.alert('Routed', 'Seller response staged.'); return; }
          if (_rkind === 'TEMPLATE') { if (!role) setRole('seller'); setStep(5); Alert.alert('Routed', 'Template payload staged - continue at release.'); return; }
        }
        Alert.alert('Unrecognized Payload', 'KV-STEP header found but could not be parsed. Re-copy the full message.');
        return;
      }
      if (_rt.indexOf('KV|') >= 0) { /* BANNER-PROPOSAL-ROUTE: send to the reviewed accept path, never auto-accept */
        setStep(3);
        Alert.alert('Proposal Detected', 'This looks like a buyer proposal. It is on your clipboard - paste it into the blue "Paste Buyer Proposal" box below to review the signature and accept. (Proposals are reviewed and accepted deliberately, not routed automatically.)');
        return;
      }
      Alert.alert('Not a Ceremony Payload', 'Clipboard does not start with KV-STEP-. For a proposal (KV|...), use the blue Paste Buyer Proposal box.');
    } catch (e) { Alert.alert('Paste Failed', e instanceof Error ? e.message : String(e)); }
  };

  const buildShipMessage = (): string => {
    const lines = [];
    lines.push('KasVillage shipping plan (recommended practice - not verified by the app):');
    lines.push('');
    lines.push('Carrier: ' + shipCarrier);
    lines.push('Deliver to PICKUP POINT (not a home): ' + (shipPickup || '[buyer to fill in a ' + shipCarrier + ' pickup location near the buyer]'));
    if (shipWeight) lines.push('Declared weight/size: ' + shipWeight);
    if (shipTracking) lines.push('Tracking #: ' + shipTracking);
    lines.push('');
    lines.push('Steps: buyer buys the label to the pickup point above and sends it here; seller ships the item at a ' + shipCarrier + ' location using that label; buyer collects at the pickup point with ID.');
    lines.push('Optional: seller records one continuous video (item -> box -> label -> sealed -> handoff) and DMs it to the buyer. The app never stores video.');
    lines.push('');
    lines.push('Note: these are steps you carry out yourselves. The app does not verify shipping. Your enforced protection is the collateral + reputation system.');
    return lines.join('\n');
  };

  const loadDossier = async (agrId: string) => {
    try {
      const _m = await import('./local_agreements');
      const _rec = await _m.getAgreement(agrId);
      const _pp = (_rec && _rec.pastedPayloads) ? _rec.pastedPayloads : {};
      const slots: any[] = [];
      if (_rec && _rec.proposalBody) slots.push({ kind: 'proposal', text: _rec.proposalBody, dir: _rec.origin === 'mine' ? 'out' : 'in', at: _rec.createdAt });
      (['templates','cosig','response','kill'] as const).forEach(k => {
        const e = (_pp as any)[k];
        if (e && e.text) slots.push({ kind: k, text: e.text, dir: e.dir, at: e.at });
      });
      setDossierData({ agrId, description: _rec?.description || agrId.slice(0, 12), slots });
      setDossierExplain(null);
      setDossierAgrId(agrId);
    } catch (e) { Alert.alert('Dossier', 'Could not load payloads: ' + (e instanceof Error ? e.message : String(e))); }
  };

  // KV_DEAL_UI: starting a new deal while one is half done is the easiest way to strand
  // it - offer to continue first (the new deal is still allowed).
  const kvInProgress = () => localList.filter((r: any) => r && r.route !== 'done' && r.phase !== 'complete' && r.phase !== 'aborted');
  // KV_DEAL_UI: "Continue" uses the reliable route - the original signed proposal goes
  // into the Resume Agreement box (which rebuilds role, escrow and step from it and the
  // chain). Only when this phone never saved the proposal is the quick resume offered.
  const kvContinueDeal = async (r: any) => {
    const _d = String((r && (r.description || r.agrId)) || '').slice(0, 40);
    try {
      const _rec: any = await require('./local_agreements').getAgreement(r.agrId);
      const _body = _rec && typeof _rec.proposalBody === 'string' && _rec.proposalBody.indexOf('KV|') >= 0 ? _rec.proposalBody : '';
      if (_body) {
        setAgreementType(null); // the Resume Agreement box lives on the first screen
        setManualAgrId(_body);
        Alert.alert('Ready to continue', 'The original proposal for "' + _d + '" is filled in the Resume Agreement box below.\n\nTap "Resume from Proposal" - it works out your role, the agreement and your step from the proposal and the chain.');
        return;
      }
      Alert.alert('Paste the proposal to continue', 'This phone did not keep the original proposal for "' + _d + '". Copy it from your DM with the other person (or from 📄 Payloads) and paste it in the Resume Agreement box, then tap "Resume from Proposal".');
    } catch { setAgreementType(null); Alert.alert('Paste the proposal to continue', 'Copy the original proposal from your DM (or 📄 Payloads) into the Resume Agreement box, then tap "Resume from Proposal".'); }
  };
  // KV_DEAL_SWIPE: drop a deal from this phone - only when no money has moved
  const kvCancelDeal = async (r: any) => {
    const _d = String((r && (r.description || r.agrId)) || '').slice(0, 40);
    let _rec: any = null; try { _rec = await require('./local_agreements').getAgreement(r.agrId); } catch {}
    const _why = require('./kv_deal_ui').kvCancelBlock(r, _rec);
    if (_why) { Alert.alert("Can't cancel here", _why); return; }
    Alert.alert('Cancel "' + _d + '"?', 'No money has moved, so nothing is lost. This removes the deal from your list.\n\nThe other person is NOT told - send them a message in your DM.', [
      { text: 'Keep it', style: 'cancel' },
      { text: 'Cancel deal', style: 'destructive', onPress: async () => { try { await require('./local_agreements').abortAgreement(r.agrId, 'cancelled before funding'); } catch {} try { await loadLocalList(); } catch {} } },
    ]);
  };
  const kvGuardNew = (go: () => void) => {
    const _ip = kvInProgress();
    if (!_ip.length) { go(); return; }
    const _d = String(_ip[0].description || _ip[0].agrId || '').slice(0, 40);
    Alert.alert(
      _ip.length === 1 ? 'You have a deal in progress' : 'You have ' + _ip.length + ' deals in progress',
      'Starting a new deal does not continue ' + (_ip.length === 1 ? 'it' : 'them') + '. To pick up where you left off, continue instead.',
      [
        { text: 'Continue "' + _d + '"', onPress: () => { kvContinueDeal(_ip[0]); } },
        { text: 'Start a new deal', onPress: go },
        { text: 'Cancel', style: 'cancel' },
      ]);
  };

  const resumeLocal = async (row: any) => {
    try {
      // [RESUME-ROLE-GUARD] If the stored role is not a real buyer/seller, the record is
      // ambiguous. Branch on escrow balance: funded => NEVER restart (would strand funds),
      // recover from the original proposal paste. Empty => safe to start over.
      if (row.role !== 'buyer' && row.role !== 'seller') {
        const _rb = Number(row.balanceKas || 0);
        if (_rb > 0) {
          console.warn('[RESUME-ROLE-GUARD] role unresolved but escrow FUNDED', _rb, '- blocking restart, must recover');
          Alert.alert(
            'Do Not Start Over - Agreement Is Funded',
            'This agreement holds ' + _rb.toFixed(2) + ' KAS in the agreement, but your role could not be determined from the stored record. Do NOT create a new agreement - that would risk the funds. Recover by pasting the ORIGINAL proposal from your DM, which restores buyer/seller identity. If you cannot find it, ask the other party to resend it.',
            [{ text: 'OK' }]
          );
          return;
        }
        console.warn('[RESUME-ROLE-GUARD] role unresolved, escrow empty - safe to restart');
        Alert.alert(
          'Could Not Determine Your Role',
          'This agreement could not be read as buyer or seller, and nothing is funded in the agreement. It is safe to start over - re-paste the original proposal from your DM, or ask the other party to resend it.',
          [{ text: 'OK' }]
        );
        return;
      }
      if (row.route === 'release') {
        setContract({ agreementId: row.agrId, multisigAddress: row.frostAddress, frostData: { address: row.frostAddress, network: row.network, frostCounter: row.frostCounter }, itemPriceKas: row.buyerKas, sellerCommitmentKas: row.sellerKas, buyerPubkey: row.buyerPubkey || '', sellerPubkey: row.sellerPubkey || '' } as any);
        setRole(row.role); setStep(5);
        Alert.alert('Resumed at Release', 'Agreement holds ' + (row.balanceKas || 0).toFixed(2) + ' KAS.');
        return;
      }
      if (row.route === 'done') { Alert.alert('Already Complete', 'This agreement is finished (agreement ' + (row.balanceKas || 0).toFixed(2) + ' KAS).'); return; }
      setContract({ agreementId: row.agrId, multisigAddress: row.frostAddress, frostData: { address: row.frostAddress, network: row.network, frostCounter: row.frostCounter }, itemPriceKas: row.buyerKas, sellerCommitmentKas: row.sellerKas, buyerPubkey: row.buyerPubkey || '', sellerPubkey: row.sellerPubkey || '' } as any);
      setRole(row.role); setStep(row.route === 'poll' || row.route === 'inbox' ? 3 : 4); /* INBOX-ROUTE-FIX: paste/ceremony phases resume at step 3, never release */
      Alert.alert('Resuming — ' + String(row.phase).replace('_', ' '), 'Agreement at ' + (row.balanceKas || 0).toFixed(2) + ' KAS. Funding continues automatically.');
    } catch (e) { console.warn('[LocalList] resume failed:', e); Alert.alert('Error', e instanceof Error ? e.message : 'Resume failed'); }
  };

  // === TX TEMPLATE + DELAYED R FLOW ===
  const buildReleaseTemplate = async () => {
    kvBusyMsg.current = 'Building the release template…'; setIsLoading(true);
    try {
      const wallet = await loadMainWallet();
      if (!wallet?.privKeyHex || !contract.frostData || !contract.agreementId) {
        Alert.alert('Error', 'Missing wallet or FROST data'); setIsLoading(false); return;
      }
      const network = wallet.network || 'testnet-10';
      // KV_PAYOUT_HOME: route payouts to hidden seed homes where declared.
      // Seller's declaration arrived with their step-2 templates (verified then);
      // my own is minted fresh here when my money seed is active (cancel/USD change).
      let _pbDecl: string | undefined; let _paDecl: string | undefined;
      try { _pbDecl = (await SecureStore.getItemAsync('kv_payout_cp_' + (contract.agreementId || ''))) || undefined; } catch {}
      try {
        const _HL = require('./kv_home_lane');
        if ((await _HL.kvLaneSeedStatus()) === 'active') {
          const _ra = await _HL.kvRecvAddress(network);
          const _d = _ra ? await _HL.kvSignAddrProof(_ra) : null;
          if (_d) _paDecl = _d;
        }
      } catch {}
      // KV_DEAL_KEYS: one-time ceremony keys when this deal was set up with them
      let _ck: null | { buyerPub: string; sellerPub: string; myPriv: string } = null;
      try { _ck = await kvCeremony(contract.agreementId || '', contract); }
      catch (_ce: any) { Alert.alert('Seed Needed', String(_ce?.message || _ce)); setIsLoading(false); return; }
      const apiBase = network.includes('testnet') ? 'https://api-tn10.kaspa.org' : 'https://api.kaspa.org';
      const utxoResp = await fetch(apiBase + '/addresses/' + contract.frostData.address + '/utxos');
      const utxos = await utxoResp.json();
      if (!utxos?.length) { Alert.alert('Error', 'No UTXOs at FROST address'); setIsLoading(false); return; }

      // k born HERE — canonical function
      // KV_USD_DEAL: a USD-priced item deal settles at the live price - seller gets the dollar
      // amount's worth + their deposit, the buyer gets the rest back (2-output split).
      let _usdT: any = null, _usdPx = 0, _usdOwed = 0n;
      if (releaseMode === 'release') {
        try { _usdT = await require('./kv_usd_deal').loadUsdTerms(contract.agreementId || '', contract.itemDescription); } catch {}
        if (_usdT) {
          try { _usdPx = await require('./kv_usd_deal').liveUsdPerKas(); }
          catch (_pe: any) { Alert.alert('USD Release Needs a Price', String(_pe?.message || _pe)); setIsLoading(false); return; }
          _usdOwed = require('./kv_usd_deal').usdToSompi(_usdT.usd, _usdPx) + BigInt(Math.round((contract.sellerCommitmentKas || 0) * 1e8));
          console.log('[USD-Deal] buyer price check: $' + _usdT.usd.toFixed(2) + ' agreed, KAS now $' + _usdPx.toFixed(6) + ' (start $' + _usdT.rate + ', buffer ' + _usdT.buf + '%) -> seller owed ' + (Number(_usdOwed) / 1e8).toFixed(4) + ' KAS incl. deposit');
          const _go = await new Promise<boolean>((res) => Alert.alert('USD-priced release',
            'Agreed price: $' + _usdT.usd.toFixed(2) + '\nKAS price now: $' + _usdPx.toFixed(6) + '\n\nSeller receives $' + _usdT.usd.toFixed(2) + ' worth (' + (Number(_usdOwed) / 1e8).toFixed(4) + ' KAS incl. their deposit). Whatever is left in the agreement comes back to you.\n\nIf KAS fell further than the buffer, the seller receives the whole agreement amount.',
            [{ text: 'Cancel', style: 'cancel', onPress: () => res(false) }, { text: 'Build release', onPress: () => res(true) }], { cancelable: false }));
          if (!_go) { setIsLoading(false); return; }
        }
      }
      if (releaseMode === 'cancel' || releaseMode === 'split' || _usdT) {
        if (!(contract.buyerPubkey || '').trim() || !(contract.sellerPubkey || '').trim()) { Alert.alert('Missing Party Keys', 'This resumed agreement lacks the party pubkeys, so a release template cannot be built safely. Re-paste the ORIGINAL proposal from your DM to restore them - the agreement is untouched.'); setIsLoading(false); return; }
      const _bx = (contract.buyerPubkey || '').length === 66 ? (contract.buyerPubkey || '').slice(2) : (contract.buyerPubkey || '');
        const _sx = (contract.sellerPubkey || '').length === 66 ? (contract.sellerPubkey || '').slice(2) : (contract.sellerPubkey || '');
// nonces are generated inside buildReleaseTemplate, after the UTXO sort.
const { template: _cTmpl, description: _cDesc, nonces: _cNonces } = buildReleaseTemplateFn({
          utxos: utxos.map((u) => ({ txId: u.outpoint.transactionId, index: u.outpoint.index, amount: u.utxoEntry.amount, scriptPubKey: u.utxoEntry.scriptPublicKey.scriptPublicKey })),
          partyA_xOnly: _bx, partyB_xOnly: _sx,
          partyA_depositSompi: BigInt(Math.round(contract.itemPriceKas * 1e8)),
          partyB_depositSompi: BigInt(Math.round(contract.sellerCommitmentKas * 1e8)),
          mode: (_usdT ? 'usd' : releaseMode) as any,
          ...(_usdT ? { usdSellerOwedSompi: _usdOwed, usdPrice: _usdPx } : {}),
          payoutA: _paDecl, payoutB: _pbDecl, // KV_PAYOUT_HOME
privateKeyHex: _ck ? _ck.myPriv : wallet.privKeyHex, // KV_DEAL_KEYS: sign with the one-time key
buyerPubkey: _ck ? _ck.buyerPub : (contract.buyerPubkey || ''),
sellerPubkey: _ck ? _ck.sellerPub : (contract.sellerPubkey || ''),
counter: contract.frostData?.frostCounter || 0,
agrId: contract.agreementId || '',
        });
// v2: one k per input, array order == template u[] order.
await SecureStore.setItemAsync('kv_frost_nonce_' + contract.agreementId, JSON.stringify({ v: 2, nonces: _cNonces.map((n: any) => ({ k: n.k.toString(16), d_tweaked: n.d_tweaked.toString(16), R_hex: n.R_hex, ...(n.k2 !== undefined ? { k2: n.k2.toString(16), R2_hex: n.R2_hex } : {}) })), createdAt: Date.now() }));
        await SecureStore.setItemAsync('kv_frost_template_' + contract.agreementId, JSON.stringify(_cTmpl));
        const _b64 = encodeTemplate(_cTmpl);
        let _ssigC = ''; try { const _srecC = await srBuild({ agrId: contract.agreementId || '', frostAddr: contract.multisigAddress || '', escrowTxId: kvStatEscrowTxId(_b64), escrowDaaScore: 0, myPubkey: contract.buyerPubkey || '', cpPubkey: contract.sellerPubkey || '', buyerAmountSompi: String(Math.floor(contract.itemPriceKas * 1e8)), sellerAmountSompi: String(Math.floor(contract.sellerCommitmentKas * 1e8)), network: contract.frostData?.network || 'testnet-10', agreementType: (require('./kv_usd_deal').kvTmplIsComplete(JSON.parse(atob(_b64))) ? 'trade' : 'simple'), timeoutN: kvStatTimeoutN(contract), descriptionHash: srDescHash(kvStatDescription(contract)), outcome: (require('./kv_usd_deal').kvTmplIsComplete(JSON.parse(atob(_b64))) ? 'complete' : 'cancel') as any, frostCounter: Number(contract.frostData?.frostCounter || 0), anchor: null }); _ssigC = srSign(_srecC, wallet.privKeyHex); await SecureStore.setItemAsync('kv_statrec_my_' + (contract.agreementId || ''), JSON.stringify({ rec: _srecC, mySig: _ssigC })); } catch (_se) { console.warn('[StatSig] build/sign failed:', _se); }
        try { await Clipboard.setStringAsync(kvTitled('template', contract.agreementId || '', 'KV-STEP-6-TEMPLATE|' + (contract.agreementId || '') + (_ssigC ? '|STATSIG:' + _ssigC : '') + '\n' + _b64)); } catch {}
        setTemplateBuilt(true);
        console.log('[Ceremony] ' + releaseMode + ' template built:', _b64.length, 'chars,', _cDesc);
        Alert.alert('Template Copied (' + releaseMode + ')', _cDesc + '\nOutputs: ' + _cTmpl.o.length + '\n\nSend to counterparty.');
        setIsLoading(false);
        return;
      }
      const result = buyerBuildTemplate({
        privateKeyHex: _ck ? _ck.myPriv : wallet.privKeyHex, // KV_DEAL_KEYS
        buyerPubkey: _ck ? _ck.buyerPub : (contract.buyerPubkey || ''),
        sellerPubkey: _ck ? _ck.sellerPub : (contract.sellerPubkey || ''),
        outA: contract.buyerPubkey || '', outB: contract.sellerPubkey || '', // outputs pay IDENTITY keys (or declared homes)
        counter: contract.frostData?.frostCounter || 0,
        utxos: utxos.map((u: any) => ({ txId: u.outpoint.transactionId, index: u.outpoint.index, amount: u.utxoEntry.amount, scriptPubKey: u.utxoEntry.scriptPublicKey.scriptPublicKey })),
        buyerAmountSompi: BigInt(Math.round(contract.itemPriceKas * 1e8)),
        sellerAmountSompi: BigInt(Math.round(contract.sellerCommitmentKas * 1e8)),
        releaseMode: releaseMode,
        agrId: contract.agreementId,
        payoutA: _paDecl, payoutB: _pbDecl, // KV_PAYOUT_HOME
      });

      // v2: one k per input, array order == template u[] order.
      await SecureStore.setItemAsync('kv_frost_nonce_' + contract.agreementId, JSON.stringify({ v: 2, nonces: result.nonces.map((n: any) => ({ k: n.k.toString(16), d_tweaked: n.d_tweaked.toString(16), R_hex: n.R_hex, ...(n.k2 !== undefined ? { k2: n.k2.toString(16), R2_hex: n.R2_hex } : {}) })), createdAt: Date.now() }));
      await SecureStore.setItemAsync('kv_frost_template_' + contract.agreementId, JSON.stringify(result.template));
      let _ssig = ''; try { const _srec = await srBuild({ agrId: contract.agreementId || '', frostAddr: contract.multisigAddress || '', escrowTxId: kvStatEscrowTxId(result.templateB64), escrowDaaScore: 0, myPubkey: contract.buyerPubkey || '', cpPubkey: contract.sellerPubkey || '', buyerAmountSompi: String(Math.floor(contract.itemPriceKas * 1e8)), sellerAmountSompi: String(Math.floor(contract.sellerCommitmentKas * 1e8)), network: contract.frostData?.network || 'testnet-10', agreementType: (require('./kv_usd_deal').kvTmplIsComplete(JSON.parse(atob(result.templateB64))) ? 'trade' : 'simple'), timeoutN: kvStatTimeoutN(contract), descriptionHash: srDescHash(kvStatDescription(contract)), outcome: (require('./kv_usd_deal').kvTmplIsComplete(JSON.parse(atob(result.templateB64))) ? 'complete' : 'cancel') as any, frostCounter: Number(contract.frostData?.frostCounter || 0), anchor: null }); _ssig = srSign(_srec, wallet.privKeyHex); await SecureStore.setItemAsync('kv_statrec_my_' + (contract.agreementId || ''), JSON.stringify({ rec: _srec, mySig: _ssig })); } catch (_se) { console.warn('[StatSig] build/sign failed:', _se); }
      try { await Clipboard.setStringAsync(kvTitled('template', contract.agreementId || '', 'KV-STEP-6-TEMPLATE|' + (contract.agreementId || '') + (_ssig ? '|STATSIG:' + _ssig : '') + '\n' + result.templateB64)); } catch {}

      console.log('[Ceremony] Template built:', result.templateB64.length, 'chars');
      setTemplateBuilt(true);
      Alert.alert('TX Template Copied', 'Send clipboard to seller.\n' + (result.template.o.length === 1 ? 'Seller receives: ' + (Number(BigInt(result.template.o[0].v)) / 1e8).toFixed(4) + ' KAS' : 'Buyer: ' + (Number(BigInt(result.template.o[0].v)) / 1e8).toFixed(4) + ' KAS\nSeller: ' + (Number(BigInt(result.template.o[1].v)) / 1e8).toFixed(4) + ' KAS'));
    } catch (e: any) { console.error('[Ceremony]', e); Alert.alert('Error', e.message || 'Template build failed'); }
    finally { setIsLoading(false); }
  };

  // === PROCESS SELLER RESPONSE ===
  const processSellerResponse = async () => {
    if (kvPsrLockRef.current) { console.log('[KV_INFLIGHT_LOCK] processSellerResponse already running - ignored'); return; }
    kvPsrLockRef.current = true;
    kvBusyMsg.current = 'Reading what you pasted, checking it against the chain and finishing your part…'; setIsLoading(true); // KV_BUSY: paste wait card
    try { await _processSellerResponseInner(); } finally { kvPsrLockRef.current = false; setIsLoading(false); }
  };
  const _processSellerResponseInner = async () => {
    try {
      let pastedText = sellerResponseB64 || '';
      if (!pastedText) { try { const CB = await import('expo-clipboard'); pastedText = kvDropTitle(await CB.getStringAsync() || ''); } catch {} }
      if (!pastedText) { Alert.alert('Error', 'Nothing in clipboard'); return; }

      const resp = parseResponse(stripKvHeader(pastedText));
      try {
        console.log('[StatSig-Recv]', (pastedText.split('\n')[0] || '').slice(0, 90)); let _cpSig = ((pastedText.match(/STATSIG:([0-9a-fA-F]{100,})/) || [])[1]) || '';
        if (!_cpSig) { try { const _ro = JSON.parse(atob(stripKvHeader(pastedText))); if (_ro && typeof _ro.ss === 'string' && _ro.ss.length >= 100) { _cpSig = _ro.ss; console.log('[StatSig] sig recovered from response body (ss)'); } } catch {} }
        if (_cpSig) {
          const _mj = await SecureStore.getItemAsync('kv_statrec_my_' + (contract.agreementId || ''));
          if (_mj) { const _m = JSON.parse(_mj); const _r = await srAppend(_m.rec, _m.mySig, _cpSig, (await loadMainWallet())?.privKeyHex || undefined); console.log('[StatSig] seller attestation ' + (_r.ok ? 'CHAINED' : 'REJECTED: ' + _r.error)); }
        } else { console.log('[StatSig] no seller sig in response header (older sender)'); }
      } catch (_se) { console.warn('[StatSig] buyer append failed:', _se); }
      if (!resp || !resp.R || !resp.s || !Array.isArray(resp.s)) {
        Alert.alert('Error', 'Invalid seller response — expected base64 with R + partial sigs');
        return;
      }

      console.log('[Ceremony-Buyer] Seller R:', resp.R.slice(0,20), 'partials:', resp.s.length);

      const nonceJson = await SecureStore.getItemAsync('kv_frost_nonce_' + contract.agreementId);
      if (!nonceJson) { Alert.alert('Error', 'Buyer nonce not found — did you build the template first?'); return; }
      try { await SecureStore.setItemAsync('kv_paste_resp_' + (contract.agreementId || ''), sellerResponseB64 || ''); } catch {} // CAPTURE seller response
      const savedNonce = JSON.parse(nonceJson);
      const tmplJson = await SecureStore.getItemAsync('kv_frost_template_' + contract.agreementId);
      if (!tmplJson) { Alert.alert('Error', 'Original template not found — rebuild template first'); return; }
      const template = JSON.parse(tmplJson);

      // KV_NONCE_ONCE: a k may back AT MOST ONE partial signature. Once aggregation has
      // produced signatures the k is wiped from SecureStore and only the finished txBody
      // is kept, bound to the exact seller response it was made with. Re-pasting the SAME
      // response re-broadcasts that stored txBody (no signing). A DIFFERENT response would
      // mean a second partial under the same k (key leak) - refused; a fresh template
      // (fresh k) must be exchanged instead.
      let aggResult: any;
      if (savedNonce?.used) {
        if (savedNonce.usedResp !== JSON.stringify(resp) || !savedNonce.txBody) {
          Alert.alert('Re-Exchange Required', 'Your signing nonce for this template was already used with a different seller response. Signing again would expose your private key, so it was refused.\n\nTap Build TX Template again (fresh nonce) and send the NEW template to the seller, then paste their new response.');
          setTemplateBuilt(false); // KV_NONCE_ONCE: re-enable Build TX Template
          return;
        }
        console.log('[KV_NONCE_ONCE] Same seller response as the consumed nonce - re-using stored signed txBody, no new signature.');
        aggResult = { txBody: savedNonce.txBody, signatures: savedNonce.signatures || [] };
      } else {
// A v1 blob holds ONE k. Reconstituting it would sign every input with the same
// k and publish the wallet key by division. There is no migration - one k cannot
// become N. Refuse and make them rebuild.
if (!Array.isArray(savedNonce?.nonces)) { Alert.alert('Rebuild the Template', 'The stored nonce is from the old single-k format and cannot be used safely. Tap Build TX Template again.'); return; }
const nonces = savedNonce.nonces.map((n: any) => ({ k: BigInt('0x' + n.k), d_tweaked: BigInt('0x' + n.d_tweaked), R_hex: n.R_hex, ...(n.k2 ? { k2: BigInt('0x' + n.k2), R2_hex: n.R2_hex } : {}) }));

      // KV_DEAL_KEYS: aggregate under the same one-time keys the template was built with
      let _ckA: null | { buyerPub: string; sellerPub: string; myPriv: string } = null;
      try { _ckA = await kvCeremony(contract.agreementId || '', contract); }
      catch (_ce: any) { Alert.alert('Seed Needed', String(_ce?.message || _ce)); return; }
      aggResult = buyerAggregate({
        nonces,
        buyerPubkey: _ckA ? _ckA.buyerPub : (contract.buyerPubkey || ''),
        sellerPubkey: _ckA ? _ckA.sellerPub : (contract.sellerPubkey || ''),
        counter: contract.frostData?.frostCounter || 0,
        template,
        sellerResponse: resp,
      });

      if ('error' in aggResult) { Alert.alert('Aggregation Failed', aggResult.error); return; }
        // KV_NONCE_ONCE: signatures exist -> consume the k NOW, before any broadcast.
        try {
          await SecureStore.setItemAsync('kv_frost_nonce_' + contract.agreementId, JSON.stringify({ v: 2, nonces: [], used: true, usedResp: JSON.stringify(resp), txBody: aggResult.txBody, signatures: aggResult.signatures, usedAt: Date.now() }));
          const _chk = JSON.parse((await SecureStore.getItemAsync('kv_frost_nonce_' + contract.agreementId)) || '{}');
          if (!_chk.used) throw new Error('read-back mismatch');
          console.log('[KV_NONCE_ONCE] Buyer nonces consumed for', contract.agreementId);
        } catch (_ne) {
          console.warn('[KV_NONCE_ONCE] Could not persist nonce consumption:', _ne);
          await SecureStore.deleteItemAsync('kv_frost_nonce_' + contract.agreementId).catch(() => {});
          Alert.alert('Storage Failed', 'Could not record that your signing nonce was used, so it was deleted and nothing was broadcast. Tap Build TX Template again and re-exchange with the seller.');
          setTemplateBuilt(false);
          return;
        }
      }
      // [FROST-DEBUG-AGG] Granular ceremony logging (testnet only)
      console.log('[FROST-DEBUG-AGG] Inputs:', aggResult.txBody?.transaction?.inputs?.length);
      console.log('[FROST-DEBUG-AGG] Outputs:', aggResult.txBody?.transaction?.outputs?.length);
      for (let di = 0; di < (aggResult.signatures || []).length; di++) {
        const sig = aggResult.signatures[di];
        console.log('[FROST-DEBUG-AGG] Sig[' + di + ']:', sig?.slice(0, 40) + '...');
      }
      // Log each input's script and sig
      const txInputs = aggResult.txBody?.transaction?.inputs || [];
      for (let di = 0; di < txInputs.length; di++) {
        const inp = txInputs[di];
        console.log('[FROST-DEBUG-AGG] Input[' + di + '] prevTx:', inp?.previousOutpoint?.transactionId?.slice(0, 16));
        console.log('[FROST-DEBUG-AGG] Input[' + di + '] sigScript:', inp?.signatureScript?.slice(0, 40));
        console.log('[FROST-DEBUG-AGG] Input[' + di + '] sigLen:', (inp?.signatureScript || '').length / 2, 'bytes');
      }
      const txOutputs = aggResult.txBody?.transaction?.outputs || [];
      for (let di = 0; di < txOutputs.length; di++) {
        const out = txOutputs[di];
        console.log('[FROST-DEBUG-AGG] Output[' + di + '] amount:', out?.amount, 'script:', out?.scriptPublicKey?.scriptPublicKey?.slice(0, 20));
      }
      console.log('[FROST-DEBUG-AGG] Template R:', template?.R?.slice(0, 40));
      console.log('[FROST-DEBUG-AGG] Seller R:', resp?.R?.slice(0, 40));
      console.log('[FROST-DEBUG-AGG] Buyer pubkey:', contract.buyerPubkey?.slice(0, 20));
      console.log('[FROST-DEBUG-AGG] Seller pubkey:', contract.sellerPubkey?.slice(0, 20));
      console.log('[FROST-DEBUG-AGG] FROST addr:', contract.frostData?.address?.slice(0, 30));


      console.log('[Ceremony-Buyer] Aggregated', aggResult.signatures.length, 'sigs. Broadcasting...');
      const wallet = await loadMainWallet();
      const submitBase = (wallet?.network || 'testnet-10').includes('testnet') ? 'https://api-tn10.kaspa.org' : 'https://api.kaspa.org';
      const submitResp = await fetch(submitBase + '/transactions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(aggResult.txBody) });

      if (submitResp.ok) {
        const txId = (await submitResp.json()).transactionId || '';
        console.log('[Ceremony-Buyer] Release TX:', txId);
        try { const _cj = (await AsyncStorage.getItem('kv_stat_chain_v1')) || '[]'; const _ca = JSON.parse(_cj); const _cr = _ca.find((c: any) => c.agrId === (contract.agreementId || '')); if (_cr) { _cr.anchor = { releaseTxId: txId, releaseDaaScore: 0, blockHash: '', acceptingBlockHash: '', blockTime: 0, utxoCommitment: '' }; await AsyncStorage.setItem('kv_stat_chain_v1', JSON.stringify(_ca)); console.log('[StatSig] anchor stamped:', txId.slice(0, 16)); } } catch (_ae) { console.warn('[StatSig] anchor stamp failed:', _ae); }
        // Inscribe buyer confirmation to Arweave (dispute evidence)
        if (sellerTrackingNum.trim()) {
          try {
            const _bPk = (await SecureStore.getItemAsync('kv_public_key')) || '';
            await inscribeAgreementToArweave({
              agreementId: contract.agreementId || '',
              pubkey: _bPk,
              amount_sompi: Math.floor((contract.itemPriceKas + contract.sellerCommitmentKas) * 1e8),
              description: 'Buyer confirmed: ' + sellerTrackingNum.trim(),
              network: require('./kv_net').KV_NET,
              status: 'Confirmed',
              frostAddress: contract.multisigAddress || '',
              signature: 'buyer_confirmed_' + Date.now(),
              counterpartyPubkey: contract.sellerPubkey || '',
              buyerAmountSompi: Math.floor(contract.itemPriceKas * 1e8),
              sellerAmountSompi: Math.floor(contract.sellerCommitmentKas * 1e8),
              trackingNumber: sellerTrackingNum.trim(),
            });
            console.log('[Ceremony-Buyer] Confirmation inscribed to Arweave:', sellerTrackingNum.trim());
          } catch (e) { console.warn('[Ceremony-Buyer] Arweave inscription failed:', e); }
        }

        await SecureStore.deleteItemAsync('kv_frost_nonce_' + contract.agreementId).catch(() => {});
        await SecureStore.deleteItemAsync('kv_frost_template_' + contract.agreementId).catch(() => {});
        
        // === RELEASE INSCRIPTION + FULL MERKLE PROOF (same as direct TX) ===
        try {
          const _rWallet = await loadMainWallet();
          if (_rWallet) {
            const _rCharset = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
            const _rDp = _rWallet.address.split(':')[1];
            const _rD5 = Array.from(_rDp).map((c) => _rCharset.indexOf(c));
            const _rRb = []; let _rBf = 0, _rBi = 0;
            for (const d of _rD5) { _rBf = (_rBf << 5) | d; _rBi += 5; while (_rBi >= 8) { _rBi -= 8; _rRb.push((_rBf >> _rBi) & 0xff); } }
            const _rMyPk = _rRb[0] === 0x00 && _rRb.length >= 33 ? ((await SecureStore.getItemAsync('kv_public_key')) || ('02' + _rRb.slice(1, 33).map((b) => b.toString(16).padStart(2, '0')).join(''))) : '';
            const _rApiBase = (_rWallet.network || 'testnet-10').includes('testnet') ? 'https://api-tn10.kaspa.org' : 'https://api.kaspa.org';
            // Fetch actual TX from L1 for full proof data
            let _rDaaScore = 0;
            let _rScriptPubKey = '';
            let _rBalanceAfter = 0;
            try {
              // Get DAA score
              const _rDaaResp = await fetch(_rApiBase + '/info/virtual-chain-blue-score');
              if (_rDaaResp.ok) { const _rDaaData = await _rDaaResp.json(); _rDaaScore = _rDaaData.blueScore || 0; }
              // Get output scriptPubKeys from the release TX
              await new Promise(r => setTimeout(r, 2000)); // wait for L1 propagation
              const _rTxResp = await fetch(_rApiBase + '/transactions/' + txId);
              if (_rTxResp.ok) {
                const _rTxData = await _rTxResp.json();
                const _rOutputs = _rTxData.outputs || [];
                _rScriptPubKey = _rOutputs[0]?.scriptPublicKey?.scriptPublicKey || '';
                console.log('[KV-Release] TX fetched:', _rOutputs.length, 'outputs, daa:', _rDaaScore);
              }
              // Get buyer balance after release
              const _rBalResp = await fetch(_rApiBase + '/addresses/' + _rWallet.address + '/balance');
              if (_rBalResp.ok) { _rBalanceAfter = Number((await _rBalResp.json()).balance || '0'); }
            } catch (e) { console.warn('[KV-Release] L1 fetch failed (non-fatal):', e); }
            // Arweave inscription with full lifecycle
            await inscribeAgreementToArweave({
              agreementId: contract.agreementId || '',
              pubkey: _rMyPk,
              amount_sompi: Math.floor((contract.itemPriceKas + contract.sellerCommitmentKas) * 1e8),
              description: contract.itemDescription || '',
              network: _rWallet.network || 'testnet-10',
              status: 'Released',
              frostAddress: contract.multisigAddress || '',
              signature: 'release_' + txId,
              counterpartyPubkey: contract.sellerPubkey || '',
              buyerAmountSompi: Math.floor(contract.itemPriceKas * 1e8),
              sellerAmountSompi: Math.floor(contract.sellerCommitmentKas * 1e8),
            });
            console.log('[KV-Release] inscribed to Arweave');
            // Full merkle proof with L1 data (same as direct TX)
            await uploadPerTxProof({
              txId: txId,
              txIndex: 0,
              amountSompi: BigInt(Math.floor((contract.itemPriceKas + contract.sellerCommitmentKas) * 1e8)),
              scriptPubKey: _rScriptPubKey,
              daaScore: _rDaaScore,
              txType: 'release',
              balanceAfter: _rBalanceAfter,
              agreementId: contract.agreementId,
              uploadFn: async (data, tags) => { const r = await uploadToIrys(data, tags); return r.txId || ''; },
              network: 'testnet',
            });
            console.log('[KV-Release] Merkle proof with L1 data uploaded');
          }
        } catch (e) { console.warn('[KV-Release] Inscription failed (non-fatal):', e); }
        
        // === RELEASE INSCRIPTION + FULL MERKLE PROOF (same as direct TX) ===
        try {
          const _rWallet = await loadMainWallet();
          if (_rWallet) {
            const _rCharset = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
            const _rDp = _rWallet.address.split(':')[1];
            const _rD5 = Array.from(_rDp).map((c) => _rCharset.indexOf(c));
            const _rRb = []; let _rBf = 0, _rBi = 0;
            for (const d of _rD5) { _rBf = (_rBf << 5) | d; _rBi += 5; while (_rBi >= 8) { _rBi -= 8; _rRb.push((_rBf >> _rBi) & 0xff); } }
            const _rMyPk = _rRb[0] === 0x00 && _rRb.length >= 33 ? ((await SecureStore.getItemAsync('kv_public_key')) || ('02' + _rRb.slice(1, 33).map((b) => b.toString(16).padStart(2, '0')).join(''))) : '';
            const _rApiBase = (_rWallet.network || 'testnet-10').includes('testnet') ? 'https://api-tn10.kaspa.org' : 'https://api.kaspa.org';
            // Fetch actual TX from L1 for full proof data
            let _rDaaScore = 0;
            let _rScriptPubKey = '';
            let _rBalanceAfter = 0;
            try {
              // Get DAA score
              const _rDaaResp = await fetch(_rApiBase + '/info/virtual-chain-blue-score');
              if (_rDaaResp.ok) { const _rDaaData = await _rDaaResp.json(); _rDaaScore = _rDaaData.blueScore || 0; }
              // Get output scriptPubKeys from the release TX
              await new Promise(r => setTimeout(r, 2000)); // wait for L1 propagation
              const _rTxResp = await fetch(_rApiBase + '/transactions/' + txId);
              if (_rTxResp.ok) {
                const _rTxData = await _rTxResp.json();
                const _rOutputs = _rTxData.outputs || [];
                _rScriptPubKey = _rOutputs[0]?.scriptPublicKey?.scriptPublicKey || '';
                console.log('[KV-Release] TX fetched:', _rOutputs.length, 'outputs, daa:', _rDaaScore);
              }
              // Get buyer balance after release
              const _rBalResp = await fetch(_rApiBase + '/addresses/' + _rWallet.address + '/balance');
              if (_rBalResp.ok) { _rBalanceAfter = Number((await _rBalResp.json()).balance || '0'); }
            } catch (e) { console.warn('[KV-Release] L1 fetch failed (non-fatal):', e); }
            // Arweave inscription with full lifecycle
            await inscribeAgreementToArweave({
              agreementId: contract.agreementId || '',
              pubkey: _rMyPk,
              amount_sompi: Math.floor((contract.itemPriceKas + contract.sellerCommitmentKas) * 1e8),
              description: contract.itemDescription || '',
              network: _rWallet.network || 'testnet-10',
              status: 'Released',
              frostAddress: contract.multisigAddress || '',
              signature: 'release_' + txId,
              counterpartyPubkey: contract.sellerPubkey || '',
              buyerAmountSompi: Math.floor(contract.itemPriceKas * 1e8),
              sellerAmountSompi: Math.floor(contract.sellerCommitmentKas * 1e8),
            });
            console.log('[KV-Release] inscribed to Arweave');
            // Full merkle proof with L1 data (same as direct TX)
            await uploadPerTxProof({
              txId: txId,
              txIndex: 0,
              amountSompi: BigInt(Math.floor((contract.itemPriceKas + contract.sellerCommitmentKas) * 1e8)),
              scriptPubKey: _rScriptPubKey,
              daaScore: _rDaaScore,
              txType: 'release',
              balanceAfter: _rBalanceAfter,
              agreementId: contract.agreementId,
              uploadFn: async (data, tags) => { const r = await uploadToIrys(data, tags); return r.txId || ''; },
              network: 'testnet',
            });
            console.log('[KV-Release] Merkle proof with L1 data uploaded');
          }
        } catch (e) { console.warn('[KV-Release] Inscription failed (non-fatal):', e); }
        setContract(prev => ({ ...prev, releaseTxId: txId }));
        setStep(7);
        Alert.alert('Funds Released!', 'TX: ' + txId.slice(0, 16) + '...');
      } else {
        const l1Error = await submitResp.text(); console.log('[FROST-L1-REJECT]', l1Error.slice(0, 500));
        // KV_L1_PERMANENT_REJECT: the stored signed txBody can never be re-signed (KV_NONCE_ONCE), so a
        // PERMANENT rejection would leave the buyer stuck. Transient failures (5xx/429/network/orphan,
        // mempool duplicates) keep the record so the same tx can be re-broadcast.
        const _l1Transient = submitResp.status >= 500 || submitResp.status === 429 || /timeout|timed out|unavailable|network|ECONN|rate limit|too many|orphan|already in the mempool|already accepted|duplicate/i.test(l1Error);
        if (_l1Transient) {
          Alert.alert('L1 Failed', l1Error.slice(0, 300) + '\n\nLooks temporary - paste the SAME seller response again to re-broadcast the same signed tx.');
        } else {
          await SecureStore.deleteItemAsync('kv_frost_nonce_' + contract.agreementId).catch(() => {});
          setTemplateBuilt(false);
          Alert.alert('L1 Rejected - Re-Exchange Required', l1Error.slice(0, 300) + '\n\nThe network permanently rejected this release. Its signing nonce is used up and cannot sign again. Tap Build TX Template (fresh nonce), send the NEW template to the seller, and paste their NEW response.');
        }
      }
    } catch (e: any) {
      console.error('[Ceremony-Buyer] Error:', e);
      Alert.alert('Error', e.message || String(e));
    }
  };

const nextActionMsg = (ph: string, rl: string): string => {
      const seller = rl === 'seller';
      switch (ph) {
        case 'proposed': return seller ? 'Review the proposal and tap Accept to begin.' : 'Waiting for the seller to accept your proposal.';
        case 'agreed': return seller ? 'Next: your refund + kill templates. Tap the agreement to build and copy them, then DM to the buyer (they paste in their AMBER box).' : 'Next: the seller sends you two templates. Paste them into your AMBER box, co-sign, and send your signature back (it goes in their PURPLE box).';
        case 'templates_ready': return seller ? 'Your templates are with the buyer. When their co-signature comes back, paste it into your PURPLE box - your collateral funds right after.' : 'Paste the seller templates into your AMBER box, co-sign, and send the signature back (their PURPLE box).';
        case 'cosigned': return seller ? 'Co-signature received - your collateral is funding now.' : 'Waiting for the seller to lock their deposit. Their cancel ticket arrives next - paste it in your PURPLE box.';
        case 'seller_funded': return seller ? 'Your deposit is locked. Send the cancel ticket to the buyer (their PURPLE box) so they can pay.' : 'Seller locked their deposit. Paste their cancel ticket into your PURPLE box - your payment sends automatically after.';
        case 'kill_dead': return seller ? 'Refund is dead - waiting for the buyer to fund.' : 'Refund is dead - your payment sends on the next poll automatically.';
        case 'fully_funded': return 'Agreement is fully funded. Proceed to Release.';
        default: return 'Continuing where the agreement is.';
      }
    };
    const handleAcceptFromInbox = async (agreement: any) => {
      if (!(await require('./kv_backup_gate').kvBackupGate('accept this deal'))) return; // KV_BACKUP_GATE
    const _agrId = agreement.agreementId || agreement.agreement_id || '';
    if (acceptingId) { console.log('[Neighbor] Already accepting', acceptingId); return; }
    try { if (_agrId) await require('./kv_usd_deal').loadUsdTerms(_agrId, agreement.description); } catch {} // KV_USD_DEAL: seller keeps its own copy of the terms it accepted
    console.log('[Neighbor] Agree tapped:', _agrId);
    if (!(agreement as any)._kvScanned) {
      const _cpk = String(agreement.pubkey || agreement.partyA?.pubkey || agreement.party_a?.pubkey || agreement.buyerPubkey || '');
      let _line = '';
      try {
        if (!_cpk) { _line = 'Counterparty key unavailable - cannot look up history.'; }
        else {
          const _sc = await (await import('./counterparty_scan')).scanCounterparty(_cpk, String(agreement.network || 'testnet-10'), 15);
          const _snl = require('./snail_rule').trustFromStats({ successes: (_sc as any).effSettled ?? _sc.settled, deadlocks: _sc.deadlocked }); // KV_SNAIL_BADGE + KV_TRUST_WEIGHT
          _line = _sc.total > 0
            ? (_snl.snail ? '🐌 SLOW LANE - only ' + Math.round(_snl.pComplete * 100) + '% of their deals finished. Be careful.\n\n' : '') + _sc.settled + ' settled with ' + _sc.distinctCounterparties + ' different ' + (_sc.distinctCounterparties === 1 ? 'person' : 'people') + ((_sc.total >= 4 && _sc.distinctCounterparties <= 1) ? ' - all with the same person, this trust may be faked' : '') + '\n' + (_sc.deadlocked + _sc.open) + ' unresolved\n' + _sc.total + (_sc.truncated ? '+' : '') + ' escrows total\n\nTraded with ' + _sc.distinctCounterparties + ' distinct part' + (_sc.distinctCounterparties === 1 ? 'y' : 'ies') + '\n\nRead from Kaspa consensus. Unresolved means the trade did not settle - it does not say who walked away.'
            : 'No agreement history found on-chain for this key.';
          try { const _m = await require('./kv_met').kvMetWith(_cpk); if (_m) _line = '🤝 You met this person in person (' + new Date(_m.t).toLocaleDateString() + ').\n\n' + _line; } catch {} // KV_MET
        }
      } catch (_qe) { console.warn('[Scan] accept-gate lookup failed:', _qe); _line = 'On-chain history unavailable right now.'; }
      // KV_DEAL_UI: what accepting means, in plain words, above the history
      let _rcpt = '';
      try {
        const _t = String((agreement as any).agreementType || (agreement as any).type || '').toLowerCase();
        let _usd: any = null; try { _usd = require('./kv_usd_deal').parseUsdTerms(String(agreement.description || '')); } catch {}
        _rcpt = kvReceiptText({ role: 'seller', type: _t === 'simple' ? 'simple' : _t === 'trade' ? 'trade' : null,
          priceKas: Number(agreement.buyerAmountSompi || agreement.partyA?.amount_sompi || 0) / 1e8,
          depositKas: Number(agreement.sellerAmountSompi || 0) / 1e8,
          timeoutMinutes: Number(agreement.timeoutN || 0) > 0 ? Number(agreement.timeoutN) / DAA_PER_MIN : undefined,
          usd: _usd ? { usd: Number(_usd.usd) } : null }) + '\n\n';
      } catch {}
      Alert.alert('Before you accept', _rcpt + 'Counterparty history:\n' + _line, [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Accept', onPress: () => { handleAcceptFromInbox({ ...agreement, _kvScanned: true }); } },
      ]);
      return;
    }
    { /* ACCEPT-RESUME-GUARD: a held agreement past proposed NEVER re-enters the ceremony - it resumes at its true phase. */
      try {
        const _laMod = await import('./local_agreements');
        const _exRec = await _laMod.getAgreement(_agrId);
        if (_exRec && _exRec.step && _exRec.step !== 'proposed' && _exRec.step !== 'aborted') {
          const _exPh = await _laMod.derivePhase(_agrId);
          const _exRoute = _laMod.routeForPhase(_exPh.phase);
          console.log('[Accept-Resume] held agreement', _agrId, 'step:', _exRec.step, 'phase:', _exPh.phase, 'route:', _exRoute);
          // [RESUME-ROLE-GUARD] stored role must be real; branch on escrow balance.
          {
            const _arRole = (_exRec.origin === 'mine' ? 'buyer' : (_exRec.role || ''));
            if (_arRole !== 'buyer' && _arRole !== 'seller') {
              const _arb = Number(_exPh.balanceKas || 0);
              if (_arb > 0) {
                console.warn('[RESUME-ROLE-GUARD] accept-resume: role unresolved but FUNDED', _arb, '- blocking restart');
                Alert.alert('Do Not Start Over - Agreement Is Funded', 'This agreement holds ' + _arb.toFixed(2) + ' KAS in the agreement, but your role could not be determined. Do NOT create a new agreement. Recover by pasting the ORIGINAL proposal from your DM. If you cannot find it, ask the other party to resend it.', [{ text: 'OK' }]);
                return;
              }
              console.warn('[RESUME-ROLE-GUARD] accept-resume: role unresolved, escrow empty - safe to restart');
              Alert.alert('Could Not Determine Your Role', 'This agreement could not be read as buyer or seller, and nothing is funded. It is safe to start over - re-paste the original proposal from your DM.', [{ text: 'OK' }]);
              return;
            }
          }
          if (_exRoute === 'release') { setContract({ agreementId: _agrId, multisigAddress: _exPh.frostAddress, frostData: { address: _exPh.frostAddress, network: _exRec.network || 'testnet-10', frostCounter: _exRec.frostCounter }, itemPriceKas: _exPh.buyerKas, sellerCommitmentKas: _exPh.sellerKas } as any); setStep(5); Alert.alert('Resumed at Release', 'Agreement holds ' + _exPh.balanceKas.toFixed(2) + ' KAS.'); return; }
          if (_exRoute === 'done') { Alert.alert('Already Complete', 'This agreement is finished.'); return; }
          setStep(_exRoute === 'inbox' || _exRoute === 'poll' ? 3 : 4); /* INBOX-ROUTE-FIX */ Alert.alert('Resuming - ' + _exPh.phase.replace('_',' '), nextActionMsg(_exPh.phase, (_exRec.origin === 'mine' ? 'buyer' : (_exRec.role || 'seller'))) /* ROLE-BY-PUBKEY: origin 'mine'=I authored=buyer; else stored role */); return;
        }
      } catch (_rgE) { console.warn('[Accept-Resume] guard failed, continuing to accept:', _rgE); }
    }
      laStep(_agrId, 'agreed').catch(() => {});
    setAcceptingId(_agrId);
    kvBusyMsg.current = 'Accepting the deal and setting up the shared agreement…'; setIsLoading(true);
    try {
      const isFromArweave = !!agreement.arweave_tx_id;
      const wallet = await loadMainWallet();
      if (!wallet) return;
      const CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
      const dataPart = wallet.address.split(':')[1];
      const data5bit = Array.from(dataPart).map((c: string) => CHARSET.indexOf(c));
      const result: number[] = [];
      let buff = 0, bits = 0;
      for (const d of data5bit) { buff = (buff << 5) | d; bits += 5; while (bits >= 8) { bits -= 8; result.push((buff >> bits) & 0xff); } }
      let myPubkey = '';
      if (result[0] === 0x00 && result.length >= 33) {
        const xOnly = result.slice(1, 33);
        myPubkey = (await SecureStore.getItemAsync('kv_public_key')) || b2h(secpPub(wallet.privKeyHex));
      }
      // Step 1: Inscribe "Agreed" to Arweave (with dedup)
      const agrId = agreement.agreementId || agreement.agreement_id || '';
      const agrSessionKey = 'kv_agreed_' + agrId;
      const alreadyAgreed = await AsyncStorage.getItem(agrSessionKey);
      if (alreadyAgreed) {
        console.log('[Neighbor] Already agreed to', agrId, '- skipping duplicate inscription');
      }
      const agreementPubkey = agreement.partyA?.pubkey || agreement.party_a?.pubkey || agreement.pubkey || '';
      if (agreementPubkey === myPubkey) {
        console.warn('[Canonical] BLOCKED: cannot accept own proposal');
        Alert.alert('Cannot Accept', 'This is your own proposal.');
        setIsLoading(false); setAcceptingId(null); return;
      }
      const agreementCounterparty = agreement.counterpartyPubkey || agreement.counterparty || agreement.KVCounterparty || '';
      // Determine: am I the proposer or the acceptor?
      const iAmProposer = agreementPubkey === myPubkey;
      const canonRole = canonicalDetermineRole(agreementPubkey, myPubkey);
      console.log('[Canonical] Role determined:', canonRole, 'proposer:', agreementPubkey.slice(0,16), 'me:', myPubkey.slice(0,16));
      const proposerPubkey = iAmProposer ? (agreementCounterparty || '') : agreementPubkey;
      console.log('[Neighbor] Role detection:', iAmProposer ? 'I am proposer' : 'I am acceptor', 'proposer:', proposerPubkey.slice(0,16), 'me:', myPubkey.slice(0,16));
      const agrAmount = agreement.partyA?.amount_sompi || agreement.party_a?.amount_sompi || agreement.amount_sompi || 0;
      if (!alreadyAgreed) {
        try {
          await inscribeAgreementToArweave({
            agreementId: agrId,
            pubkey: myPubkey,
            amount_sompi: typeof agrAmount === 'number' ? agrAmount : Number(agrAmount),
            description: agreement.description || '',
            network: wallet.network || 'testnet-10',
            status: 'Agreed',
            frostAddress: contract.frostData?.address || contract.multisigAddress || '',
            signature: 'agree_' + Date.now(),
            counterpartyPubkey: proposerPubkey,
              buyerAmountSompi: Math.floor((contract.itemPriceKas || 0) * 1e8),
              sellerAmountSompi: Math.floor((contract.sellerCommitmentKas || 0) * 1e8),
          });
          await AsyncStorage.setItem(agrSessionKey, String(Date.now()));
          console.log('[Neighbor] Agreed inscribed to Arweave');
        } catch (e) { console.warn('[Neighbor] Agree inscription failed:', e); }
      }

      // Step 1b: Tell TownHall we accepted
      try {
        await acceptAgreement({
          agreementId: agrId,
          pubkey: myPubkey,
          amount_sompi: typeof agrAmount === 'number' ? agrAmount : Number(agrAmount),
          signature: 'accept_th_' + Date.now(),
        });
        console.log('[Neighbor] TownHall accept registered');
      } catch (e) { console.warn('[Neighbor] TownHall accept failed:', e); }

      // Step 2: Buyer accepted — derive FROST + wait for mutual Agreed-Send poll to trigger auto-send
      console.log('[Neighbor] Buyer accepted — deriving FROST, auto-send via poll');
      setInboxAgreements(prev => prev.filter(a => (a.agreementId || a.agreement_id) !== agrId));

      // Proceed to FROST derivation · derive FROST + auto-send
      // Run canonical verification
      // Normalize raw agreement data
      const normalized = normalizeAgreement(agreement);
      // Enrich: if counterparty missing, use the proposer pubkey (we know we're the acceptor)
      if (!normalized.counterpartyPubkey) {
        normalized.counterpartyPubkey = (normalized.pubkey && normalized.pubkey !== myPubkey) ? normalized.pubkey : ''; /* CP-SELF-FIX: counterparty = proposer, never self */
        // Swap: normalized.pubkey is the proposer (buyer), we are the acceptor (seller)
      }
      // Enrich: fetch buyer/seller split from Goldsky if missing
      if (normalized.buyerAmountSompi === 0 && normalized.agreementId) {
        try {
          const gql = '{ transactions(first: 1, tags: [{ name: "KV-AgreementId", values: ["' + normalized.agreementId + '"] }, { name: "KV-Status", values: ["Proposed"] }]) { edges { node { tags { name, value } } } } }';
          const gResp = await fetch('https://arweave.net/graphql', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: gql }) });
          const gJson = await gResp.json();
          const gTags = gJson?.data?.transactions?.edges?.[0]?.node?.tags;
          if (gTags) {
            const gMap: any = {};
            gTags.forEach((t: any) => { gMap[t.name] = t.value; });
            normalized.buyerAmountSompi = parseInt(gMap['KV-BuyerAmount'] || '0', 10);
            normalized.sellerAmountSompi = parseInt(gMap['KV-SellerAmount'] || '0', 10);
            if (!normalized.counterpartyPubkey || normalized.counterpartyPubkey === myPubkey) {
              // We are acceptor, so counterparty = KV-Counterparty from Arweave
              normalized.counterpartyPubkey = gMap['KV-Counterparty'] || ((normalized.pubkey && normalized.pubkey !== myPubkey) ? normalized.pubkey : ''); /* CP-SELF-FIX */
              normalized.pubkey = gMap['KV-Pubkey'] || normalized.pubkey;
            }
            console.log('[Canonical-Enrich] Goldsky: buyer=', normalized.buyerAmountSompi, 'seller=', normalized.sellerAmountSompi, 'pub=', normalized.pubkey?.slice(0,16), 'cp=', normalized.counterpartyPubkey?.slice(0,16));
          }
        } catch (e) { console.warn('[Canonical-Enrich] Goldsky fetch failed:', e); }
      }
      console.log('[Canonical-DEBUG] normalized:', JSON.stringify({ agr: normalized.agreementId, pub: normalized.pubkey?.slice(0,16), cp: normalized.counterpartyPubkey?.slice(0,16), amt: normalized.amount_sompi, buyer: normalized.buyerAmountSompi, seller: normalized.sellerAmountSompi }));
      const canon = canonicalVerify(normalized, myPubkey || ''); // sync — no await needed

      // FIX: canonicalVerify returns negative seller when total=0; override from Arweave tags
      if (canon.sellerAmountSompi <= 0 && normalized.sellerAmountSompi > 0) {
        canon.sellerAmountSompi = normalized.sellerAmountSompi;
        canon.buyerAmountSompi = normalized.buyerAmountSompi;
        canon.totalAmountSompi = normalized.buyerAmountSompi + normalized.sellerAmountSompi;
        console.log('[Canonical-Fix] Overrode negative amounts from Arweave tags: buyer=' + canon.buyerAmountSompi + ' seller=' + canon.sellerAmountSompi);
      }
      console.log('[Canonical] Module result:', JSON.stringify({ role: canon.role, buyer: canon.buyerAmountSompi / 1e8, seller: canon.sellerAmountSompi / 1e8, total: canon.totalAmountSompi / 1e8, frost: canon.frostAddress?.slice(0,25) }));
      // Override role from canonical
      if (role && canon.role && role !== canon.role) { Alert.alert('Role Mismatch', 'You selected ' + String(role).toUpperCase() + ', but this agreement lists your wallet as the ' + String(canon.role).toUpperCase() + '. Check that you opened the right agreement.'); setIsLoading(false); setAcceptingId(null); return; } /* ROLE-MATCH-GUARD */
      setRole(canon.role as any);
      // [ROLE-GUARD] Canonical must resolve a real role before we derive FROST + auto-send.
      // A missing/unknown role means the proposal could not be read as buyer-or-seller
      // (e.g. counterparty pubkey empty or == self). Proceeding would derive an escrow
      // and stall at sendsFirst=false/mySendAmount=0. FROST is not derived yet here, so
      // escrow is empty by definition => safe to stop and re-paste. No funds at risk.
      if (canon.role !== 'buyer' && canon.role !== 'seller') {
        console.warn('[ROLE-GUARD] canonical role unresolved:', canon.role, '- blocking derivation (escrow empty, safe to restart)');
        Alert.alert(
          'Could Not Determine Your Role',
          'This proposal could not be read as buyer or seller - the counterparty identity is missing or ambiguous. Nothing has been funded, so it is safe to start over. Re-paste the original proposal from the DM, or ask the other party to resend it.',
          [{ text: 'OK' }]
        );
        setIsLoading(false);
        return;
      }
      console.log('[Neighbor] BOTH AGREED · deriving FROST and auto-sending collateral');
      if (true) {
        // Party A = seller (proposer), Party B = buyer (acceptor)
        const rawAmount = (typeof agrAmount === 'number' ? agrAmount : Number(agrAmount)) / 1e8;
          // Read buyer/seller split from Arweave tags if available
          let buyerAmtTag = agreement.buyerAmountSompi || agreement.KVBuyerAmount || 0;
          let sellerAmtTagTemp = agreement.sellerAmountSompi || agreement.KVSellerAmount || 0;
          // If amounts missing, fetch from Arweave tags directly
          if (buyerAmtTag === 0 && agrId) {
            try {
              const gql = '{ transactions(first: 1, tags: [{ name: "KV-AgreementId", values: ["' + agrId + '"] }, { name: "KV-Status", values: ["Proposed"] }]) { edges { node { tags { name, value } } } } }';
              const resp = await fetch('https://arweave.net/graphql', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: gql }) });
              const json = await resp.json();
              const tags = json?.data?.transactions?.edges?.[0]?.node?.tags;
              if (tags) {
                const tagMap: any = {};
                tags.forEach((t: any) => { tagMap[t.name] = t.value; });
                buyerAmtTag = parseInt(tagMap['KV-BuyerAmount'] || '0', 10);
                sellerAmtTagTemp = parseInt(tagMap['KV-SellerAmount'] || '0', 10);
                console.log('[Neighbor] Direct Goldsky amounts: buyer=', buyerAmtTag, 'seller=', sellerAmtTagTemp);
              }
            } catch (e) { console.warn('[Neighbor] Arweave amount fetch failed:', e); }
          }
          // TownHall fallback for amounts (instant, no Goldsky indexing needed)
          if (buyerAmtTag === 0) {
            try {
              const thAgr = await getAgreementStatus(agrId);
              if (thAgr?.partyA?.buyerAmountSompi) {
                buyerAmtTag = thAgr.partyA.buyerAmountSompi;
                sellerAmtTagTemp = thAgr.partyA.sellerAmountSompi || 0;
                console.log('[Neighbor] TownHall amounts: buyer=', buyerAmtTag, 'seller=', sellerAmtTagTemp);
              }
            } catch(e) { console.warn('[Neighbor] TownHall amount lookup failed:', e); }
          }
          const sellerAmtTag = sellerAmtTagTemp || agreement.sellerAmountSompi || agreement.KVSellerAmount || 0;
          const buyerKas = buyerAmtTag > 0 ? Number(buyerAmtTag) / 1e8 : 0;
          if (buyerKas === 0 && rawAmount > 0) {
            Alert.alert('Amount Unknown', 'Cannot determine buyer/seller split.\n\nUse the Agreement ID in manual lookup to get the full breakdown from Arweave.', [{ text: 'OK' }]);
            setAcceptingId(null);
            return;
          }
          // Canonical math: seller = total - buyer (wallet derives independently)
          const sellerKasFromMath = rawAmount - buyerKas;
          const sellerKasFromTag = sellerAmtTag > 0 ? Number(sellerAmtTag) / 1e8 : 0;
          if (sellerKasFromTag > 0 && Math.abs(sellerKasFromMath - sellerKasFromTag) > 0.001) {
            console.warn('[Neighbor] AMOUNT MISMATCH: math=', sellerKasFromMath, 'tag=', sellerKasFromTag);
          }
          const sellerKas = sellerKasFromMath > 0 ? sellerKasFromMath : (sellerKasFromTag > 0 ? sellerKasFromTag : rawAmount);
          console.log('[Neighbor] Amount split: buyer=', buyerKas, 'seller=', sellerKas, 'raw=', rawAmount);
          const sellerAmount = rawAmount;
        // KV_DEAL_KEYS: when the buyer's proposal carries a one-time-key token AND this
        // phone's seed is active, the whole ceremony (escrow aggregate, refund, kill,
        // release) runs on fresh per-deal keys - a future crack of either party's static
        // identity key can no longer derive the escrow. No token or no seed = static keys.
        let _cerMy = myPubkey, _cerCp = proposerPubkey, _cerPriv = wallet.privKeyHex, _dealMode = false, _sDealTok = '';
        try {
          const _bTok = String((agreement as any)?.dealKey || '');
          if (_bTok.startsWith('KVDK1|')) {
            const DKM = require('./kv_deal_keys');
            try { await require('./kv_id_chain').kvChainWarm(); } catch {}
            const _bv = DKM.kvDealTokenVerify(_bTok, proposerPubkey, agrId);
            if (!_bv) console.warn('[DealKeys] buyer token failed verification - using static keys');
            else {
              const _myDk = await DKM.kvDealKey(agrId);
              if (!_myDk) console.log('[DealKeys] buyer offered one-time keys but no active seed here - using static keys');
              else {
                _cerMy = _myDk.pubkeyHex; _cerCp = _bv.dealPub; _cerPriv = _myDk.privateKeyHex; _dealMode = true;
                _sDealTok = (await DKM.kvDealToken(agrId)) || '';
                try { await SecureStore.setItemAsync('kv_dealpubs_' + agrId, JSON.stringify({ b: _bv.dealPub, s: _myDk.pubkeyHex })); } catch {}
                console.log('[DealKeys] ONE-TIME ceremony keys active for', agrId, '- escrow not derivable from identity keys');
              }
            }
          }
        } catch (_dke) { console.warn('[DealKeys] setup failed - using static keys:', _dke); }
        // Derive FROST address immediately with both pubkeys
        try {
          const frostNetwork = wallet.network || 'testnet-10';
          if (myPubkey && proposerPubkey && String(myPubkey).toLowerCase() === String(proposerPubkey).toLowerCase()) {
            console.error('[FROST-GUARD] ABORT: counterparty pubkey equals my own -', String(myPubkey).slice(0, 16));
            Alert.alert('Cannot Derive Agreement', 'The counterparty key is identical to yours. A 2-of-2 agreement needs two distinct keys - re-check the pasted proposal or the saved contact.');
            return;
          }
          console.log('[FROST-DEBUG] pubkeyA:', myPubkey?.slice(0,16), 'pubkeyB:', proposerPubkey?.slice(0,16), 'network:', frostNetwork, 'agrId:', agrId);
          // Seller L1 loop: same algorithm as buyer, no relay dependency
          let frostData: any = canon.frostData || null; /* PASTE-ONLY: use canon address, skip L1 scan */
          const _sApi = frostNetwork.includes('testnet') ? 'https://api-tn10.kaspa.org' : 'https://api.kaspa.org';
          // FROST REUSE: if Arweave/TownHall has frostAddress with funds, find matching counter
          let agrFrostAddr = agreement.frostAddress || '';
          if (!agrFrostAddr || agrFrostAddr.length < 20) {
            try {
              const _fGql = '{ transactions(first: 1, tags: [{ name: "KV-AgreementId", values: ["' + agrId + '"] }, { name: "KV-Status", values: ["Proposed"] }]) { edges { node { tags { name value } } } } }';
              const _fResp = await fetch('https://arweave.net/graphql', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: _fGql }) });
              const _fJson = await _fResp.json();
              const _fTags = _fJson?.data?.transactions?.edges?.[0]?.node?.tags;
              if (_fTags) { const _fm: any = {}; _fTags.forEach((t: any) => { _fm[t.name] = t.value; }); if (_fm['KV-FrostAddress']) { agrFrostAddr = _fm['KV-FrostAddress']; console.log('[Seller-Reuse] Got frostAddress from Arweave proposal:', agrFrostAddr.slice(0, 30)); } }
            } catch (e) { console.warn('[Seller-Reuse] Arweave frost query failed:', e); }
          }
          if (!frostData && agrFrostAddr && agrFrostAddr.length > 20) {
            try {
              const _reuseResp = await fetch(_sApi + '/addresses/' + agrFrostAddr + '/utxos');
              if (_reuseResp.ok) {
                const _reuseUtxos = await _reuseResp.json();
                if (Array.isArray(_reuseUtxos) && _reuseUtxos.length >= 1) {
                  // Find which counter produces this address
                  for (let _rc = 0; _rc < 25; _rc++) {
                    const _rcFrost = deriveFrostAddressLocal({ pubkeyA: _cerMy, pubkeyB: _cerCp, network: frostNetwork, agreementId: agrId, frostCounter: _rc, p2sh: kvIsHashedAddr(agrFrostAddr) }); // KV_ESCROW_P2SH: match the claimed form
                    if (_rcFrost.address === agrFrostAddr) {
                      frostData = _rcFrost;
                      console.log('[Seller-Reuse] FROST reused from Arweave, counter:', _rc, agrFrostAddr.slice(0,30), 'UTXOs:', _reuseUtxos.length);
                      break;
                    }
                  }
                }
              }
            } catch (e) { console.warn('[Seller-Reuse] Check failed:', e); }
          }
          // Use buyer's counter if provided in proposal (avoids counter divergence)
          const buyerCounter = (agreement as any)?.frostCounter ?? (agreement as any)?.KVFrostCounter ?? (agreement as any)?.['KV-FrostCounter'];
          console.log('[Seller-Counter-DEBUG] buyerCounter=', buyerCounter, 'agrKeys=', Object.keys(agreement || {}).join(','));
          if (buyerCounter !== undefined && buyerCounter !== null) {
            const directFrost = deriveFrostAddressLocal({ pubkeyA: _cerMy, pubkeyB: _cerCp, network: frostNetwork, agreementId: agrId, frostCounter: buyerCounter, p2sh: (((agreement as any)?.escrowForm === 'p2sh') || kvIsHashedAddr(String((agreement as any)?.frostAddress || ''))) }); // KV_ESCROW_P2SH
            frostData = directFrost;
            console.log('[Seller-Counter] Using buyer counter (priority):', buyerCounter, directFrost.address.slice(0,30));
          } else if (frostData) {
            console.log('[Seller-Reuse] Skipping L1 scan (already have FROST)');
          } else {
          for (let _sc = 0; _sc < 25; _sc++) {
            const _sCand = deriveFrostAddressLocal({ pubkeyA: _cerMy, pubkeyB: _cerCp, network: frostNetwork, agreementId: agrId, frostCounter: _sc, p2sh: (((agreement as any)?.escrowForm === 'p2sh') || kvIsHashedAddr(String((agreement as any)?.frostAddress || ''))) }); // KV_ESCROW_P2SH
            try {
              const _sbr = await fetch(_sApi + '/addresses/' + _sCand.address + '/balance');
              if (_sbr.ok) {
                const _sbd = await _sbr.json();
                if (BigInt(_sbd.balance || '0') === 0n) { frostData = _sCand; console.log('[Seller-L1] Clean at counter', _sc, _sCand.address.slice(0,30)); break; }
                else { console.log('[Seller-L1] Counter', _sc, 'has', Number(BigInt(_sbd.balance||'0'))/1e8, 'KAS, skip'); }
              } else { frostData = _sCand; break; }
            } catch { frostData = _sCand; break; }
          }
          if (!frostData) frostData = deriveFrostAddressLocal({ pubkeyA: _cerMy, pubkeyB: _cerCp, network: frostNetwork, agreementId: agrId, frostCounter: 0, p2sh: (((agreement as any)?.escrowForm === 'p2sh') || kvIsHashedAddr(String((agreement as any)?.frostAddress || ''))) }); // KV_ESCROW_P2SH
          }
          console.log('[Neighbor] Inbox FROST address:', frostData.address);
          laUpsert({ agrId, frostAddress: frostData.address, frostCounter: frostData.frostCounter }).catch(() => {}); /* FILL-FROSTADDR */
          // === HARD GATE: seller-derived FROST must match buyer's declared address ===
          const _claimedFrost = _dealMode ? '' : ((agreement as any)?.frostAddress || ''); // KV_DEAL_KEYS: one-time keys derive a different escrow than the static preview by design
          if (_claimedFrost && frostData?.address && _claimedFrost !== frostData.address) {
            console.error('[FROST-GATE] MISMATCH! derived:', frostData.address, 'claimed:', _claimedFrost);
            Alert.alert('FROST Address Mismatch', 'The FROST address you derived does not match the buyer\'s proposal. Collateral will NOT be sent. Do not proceed with this trade.');
            return;
          }
          if (_claimedFrost) console.log('[FROST-GATE] Address match confirmed:', frostData.address.slice(0,30));
          // === CANONICAL AUTO-SEND: each party finds their pubkey + amount ===
          // Proposer pubkey = KV-Pubkey, Acceptor pubkey = KV-Counterparty
          // Proposer = buyer (sets terms), Acceptor = seller (accepts terms)
          const agrProposerPubkey = agreement.pubkey || agreement.partyA?.pubkey || '';
          const sendsFirst = canonicalSendsFirst(canon);
          const mySendAmount = sendsFirst ? canonicalSendAmount(canon) : 0;
          console.log('[Neighbor] Auto-send check: sendsFirst=', sendsFirst, 'mySendAmount=', mySendAmount / 1e8, 'role:', canon.role, 'myPubkey=', myPubkey?.slice(0,16), 'proposer=', agrProposerPubkey?.slice(0,16));
          const immediateSendAmount = mySendAmount;
          // Skip auto-send if FROST already has funds (re-accept scenario)
          let _skipSend = false;
          if (frostData?.address) {
            try {
              const _chkResp = await fetch(_sApi + '/addresses/' + frostData.address + '/balance');
              if (_chkResp.ok) {
                const _chkBal = Number((await _chkResp.json()).balance || '0');
                if (_chkBal >= immediateSendAmount) {
                  console.log('[Seller-Reuse] FROST already has', _chkBal / 1e8, 'KAS >= my', immediateSendAmount / 1e8, '— skip send');
                  _skipSend = true;
                }
              }
            } catch {}
          }
          // 2b GATE: refund is mandatory — never fund without a co-signed reclaim path
          /* LOCAL-TIMEOUT-FILL: device record is authoritative - TownHall snake_case records drop timeoutN. */
          if (!(Number(canon.timeoutN) > 0)) { try { const _laT = await (await import('./local_agreements')).getAgreement(agrId); if (_laT && Number(_laT.timeoutN) > 0) { (canon as any).timeoutN = Number(_laT.timeoutN); console.log('[Refund] timeoutN filled from device record:', _laT.timeoutN); } } catch {} }
          if (immediateSendAmount > 0 && !(Number(canon.timeoutN) > 0)) {
            console.warn('[Refund] BLOCKED — proposal carries no timeout N. Not funding.');
            Alert.alert('Cannot Accept', 'This proposal has no refund timeout, so your collateral would have no reclaim path. Ask the buyer for a fresh proposal.');
            setIsLoading(false); setAcceptingId(null); return;
          }
          if (immediateSendAmount > 0 && wallet.privKeyHex && !_skipSend) {
            const frostSentKey = 'kv_frost_sent_' + agrId;
            const alreadyFrostSent = await AsyncStorage.getItem(frostSentKey);
            // L1 IDEMPOTENT GUARD: check actual FROST balance instead of stale AsyncStorage flag
        const _frostAddr = contract.multisigAddress || contract.frostData?.address || '';
        if (_frostAddr && _frostAddr.length > 20) {
          try {
            const _apiBase = (contract.frostData?.network || 'testnet-10').includes('testnet') ? 'https://api-tn10.kaspa.org' : 'https://api.kaspa.org';
            const _balResp = await fetch(_apiBase + '/addresses/' + _frostAddr + '/balance');
            if (_balResp.ok) {
              const _balData = await _balResp.json();
              const _frostBal = Number(_balData.balance || '0') / 1e8;
              const _myAmt = role === 'seller' ? contract.sellerCommitmentKas : contract.itemPriceKas;
              if (_frostBal >= _myAmt) {
                console.log('[L1-Guard] FROST already has', _frostBal, 'KAS >= my', _myAmt, '— skip send');
                // Don't return — let polling continue to detect full funding
              } else {
                console.log('[L1-Guard] FROST has', _frostBal, 'KAS < my', _myAmt, '— will send');
              }
            }
          } catch (e) { console.warn('[L1-Guard] Balance check failed, proceeding:', e); }
        }
        try {
              { /* REUSE-GUARD: never rebuild a frozen template - a rebuild invalidates the buyer cosign */
        const _rgP = await SecureStore.getItemAsync('kv_refund_pending_' + agrId);
        const _rgB = await SecureStore.getItemAsync('kv_refund_b64_' + agrId);
        // KV_NONCE_ONCE: frozen templates whose nonces were already consumed by a signature
        // can never be co-signed again. If nothing was funded, drop them so fresh templates
        // (fresh nonces) are built below for the buyer to co-sign.
        let _rgUsed = false; try { _rgUsed = !!(_rgP && JSON.parse(_rgP).noncesUsed); } catch {}
        if (_rgUsed && !(await SecureStore.getItemAsync('kv_funded_' + agrId))) {
          // KV_FUND_CHAIN_CHECK: kv_funded_ may be missing although the funding tx landed (lost
          // response / error-path delete). Rebuilding now would freeze a SECOND funding tx -> double
          // fund, wrong kv_refund_, kill never sent. Ask the chain first.
          let _rgPp: any = {}; try { _rgPp = JSON.parse(_rgP || '{}'); } catch {}
          const _rgFs = await kvCheckEscrowFunded({ network: String(_rgPp.network || wallet.network || 'testnet-10'), frostAddr: String(_rgPp.frostAddr || frostData?.address || ''), predictedTxId: String(_rgPp.predictedTxId || ''), preparedTx: _rgPp.preparedTx, walletAddr: wallet.address });
          console.log('[KV_FUND_CHAIN_CHECK] used-nonce templates, local kv_funded_ missing -> chain says:', _rgFs);
          if (_rgFs === 'funded') {
            await SecureStore.setItemAsync('kv_funded_' + agrId, String(_rgPp.predictedTxId || '')).catch(() => {});
            if (!(await SecureStore.getItemAsync('kv_refund_' + agrId)) && _rgPp.signedRefundTxBody) {
              await SecureStore.setItemAsync('kv_refund_' + agrId, JSON.stringify({ txBody: _rgPp.signedRefundTxBody, lockTime: String(BigInt(_rgPp.currentDAA || 0) + BigInt(_rgPp.N || 0)), predictedTxId: _rgPp.predictedTxId, amountSompi: _rgPp.amountSompi, frostAddr: _rgPp.frostAddr, network: _rgPp.network, agrId, createdAt: Date.now() })).catch(() => {});
            }
            let _rgKill: any = null; try { const _kj = await SecureStore.getItemAsync('kv_killsend_' + agrId); _rgKill = _kj ? JSON.parse(_kj).txBody : null; } catch {}
            if (!_rgKill && _rgPp.signedKillTxBody) { _rgKill = _rgPp.signedKillTxBody; await SecureStore.setItemAsync('kv_killsend_' + agrId, JSON.stringify({ txBody: _rgKill, predictedTxId: _rgPp.predictedTxId, createdAt: Date.now() })).catch(() => {}); }
            laUpsert({ agrId, escrowTxId: String(_rgPp.predictedTxId || '') }).then(() => laStep(agrId, 'seller_funded')).catch(() => {});
            setSellerLocked(true);
            setContract(prev => ({ ...prev, sellerLockTxId: String(_rgPp.predictedTxId || '') }));
            if (_rgKill) { try { await Clipboard.setStringAsync(kvTitled('kill', agrId, JSON.stringify(_rgKill))); } catch {} }
            Alert.alert('Already Funded', 'Your collateral is already in the agreement on-chain (the earlier funding went through). Nothing was rebuilt or re-sent.' + (_rgKill ? '\n\nThe cancel ticket is on your clipboard again - send it to the buyer (their PURPLE box).' : ''));
            setIsLoading(false); setAcceptingId(null); return;
          }
          if (_rgFs === 'unknown') {
            Alert.alert('Cannot Verify Funding', 'Could not confirm on-chain whether your earlier funding landed, so nothing was rebuilt (a rebuild could fund twice). Wait a minute and tap Accept again. If the agreement stays empty, use Abort Pending Agreement.');
            setIsLoading(false); setAcceptingId(null); return;
          }
          console.log('[KV_NONCE_ONCE] Frozen templates have consumed nonces - rebuilding with fresh nonces.');
          await SecureStore.deleteItemAsync('kv_refund_pending_' + agrId).catch(() => {});
          await SecureStore.deleteItemAsync('kv_refund_b64_' + agrId).catch(() => {});
          await releasePreparedInputs('fund:' + agrId).catch(() => {}); // AUDIT 2026-11-01: old frozen tx is dropped - free its inputs before re-preparing
        } else
        if (_rgP && _rgB) {
          try { await Clipboard.setStringAsync(kvTitled('templates', agrId, _rgB)); } catch {}
          console.log('[Refund] REUSE-GUARD - frozen template exists, re-copied same templates, not re-preparing');
          setStep(4); Alert.alert('Templates Re-Copied — paste in the AMBER box', 'Your existing frozen templates were copied again (unchanged). Send it to the buyer — they paste it into the AMBER safety-net box on their screen. When they send back their approval, paste it in your GREEN box below. Nothing was re-built.');
          setIsLoading(false); setAcceptingId(null); return;
        }
      }
      console.log('[Neighbor] Seller preparing (freeze, no broadcast)', immediateSendAmount / 1e8, 'KASPA to FROST');
              // sendKaspaViaRest is already imported/available in this scope
              await releasePreparedInputs('fund:' + agrId).catch(() => {}); // AUDIT 2026-11-01: no live frozen template here (REUSE-GUARD) - drop any stale reservation of ours
              const txResult = await sendKaspaViaRest({ preview: 'You - accept & fund agreement', /* KV_TX_SIM */
                senderAddress: wallet.address,
                recipientAddress: frostData.address,
                amountSompi: BigInt(immediateSendAmount),
                privateKeyHex: wallet.privKeyHex,
                network: wallet.network || 'testnet-10',
                fundingAgrId: agrId, /* OWN-AGR-SPEND */
                prepareOnly: true,
                // [NONCE-STRIP] dead nonce generator removed from this path.
                // Its k was derived from {frost, aggPubkey, to, amount} with no sighash,
                // so two spends of the same escrow with different outputs would share k
                // and leak the key by subtraction. Nothing signed with it — the closure
                // always returned '' anyway. Use generateNonce() from the canonical
                // steps module (random k per call) for any signing.
                payload: '',
              });
              if (!txResult.success || !txResult.predictedTxId || !txResult.preparedTx) {
                console.warn('[Refund] Prepare failed:', txResult.error);
                Alert.alert('Prepare Failed', txResult.error || 'Could not freeze the funding transaction. Nothing was sent.');
                setIsLoading(false); setAcceptingId(null); return;
              }
              console.log('[Refund] Funding tx FROZEN. predicted txid:', txResult.predictedTxId, '| escrow =', txResult.predictedTxId + ':0');
              // AUDIT 2026-11-01: reserve the frozen tx's inputs so no other send spends them before broadcast
              try { const _ri: any[] = Array.isArray(txResult.preparedTx.inputs) ? txResult.preparedTx.inputs : []; await reservePreparedInputs('fund:' + agrId, _ri.map((i: any) => String(i.previousOutpoint?.transactionId || '') + ':' + Number(i.previousOutpoint?.index ?? 0))); } catch (e) { console.warn('[Refund] input reservation failed (non-fatal):', e); }
              // lockTime = now + N. The funding tx is not broadcast yet, so no fundDAA exists.
              const _rDag = await fetch(_sApi + '/info/blockdag');
              const _rNow = BigInt((_rDag.ok ? await _rDag.json() : {})?.virtualDaaScore || 0);
              if (_rNow === 0n) { Alert.alert('Error', 'Could not read the current DAA score. Nothing was sent.'); setIsLoading(false); setAcceptingId(null); return; }
              const _escrowScript = escrowScriptForAddress((frostData.aggregatedPubkey || '').slice(2), frostData.address); // KV_ESCROW_P2SH: form follows the address
              const _refund = buildSellerRefund({
                sellerPrivKeyHex: _cerPriv,
                sellerPubkey: _cerMy,
                buyerPubkey: _cerCp,
                refundTo: myPubkey, // KV_DEAL_KEYS: refund lands on the watched identity address
                counter: frostData.frostCounter || 0,
                predictedEscrowUtxo: { txId: txResult.predictedTxId, index: 0, amount: String(immediateSendAmount), scriptPubKey: _escrowScript },
                fundDAA: _rNow,
                N: BigInt(canon.timeoutN || 0),
                agrId,
              });
              // The kill tx: spends the SAME predicted UTXO A, pays it back to the escrow.
              // Handing this to the buyer is what makes the refund safe to hold — the moment
              // they fund, they broadcast this, A is consumed, and the refund dies. Without
              // it the refund would stay live even after the buyer paid, letting a seller
              // ship bricks, wait N, and walk with their collateral.
              const _kill = buildKillTx({
                sellerPrivKeyHex: _cerPriv,
                sellerPubkey: _cerMy,
                buyerPubkey: _cerCp,
                counter: frostData.frostCounter || 0,
                predictedEscrowUtxo: { txId: txResult.predictedTxId, index: 0, amount: String(immediateSendAmount), scriptPubKey: _escrowScript },
                agrId,
              });
              // DURABLE FIRST — this must survive app death; never React state.
              await SecureStore.setItemAsync('kv_refund_pending_' + agrId, JSON.stringify({
                preparedTx: txResult.preparedTx,
                predictedTxId: txResult.predictedTxId,
                template: _refund.template,
nonces: _refund.nonces.map((n: any) => ({ k: n.k.toString(16), d_tweaked: n.d_tweaked.toString(16), R_hex: n.R_hex, ...(n.k2 !== undefined ? { k2: n.k2.toString(16), R2_hex: n.R2_hex } : {}) })),
                killTemplate: _kill.template,
killNonces: _kill.nonces.map((n: any) => ({ k: n.k.toString(16), d_tweaked: n.d_tweaked.toString(16), R_hex: n.R_hex, ...(n.k2 !== undefined ? { k2: n.k2.toString(16), R2_hex: n.R2_hex } : {}) })),
                currentDAA: _rNow.toString(),
                N: String(canon.timeoutN || 0),
                amountSompi: String(immediateSendAmount),
                escrowScript: _escrowScript,
                counter: frostData.frostCounter || 0,
                buyerPubkey: _cerCp,
                sellerPubkey: _cerMy,
                frostAddr: frostData.address,
                network: wallet.network || 'testnet-10',
                createdAt: Date.now(),
              }));
              // KV_PAYOUT_HOME: with an active money seed, declare a hidden home for my payout.
              // The buyer builds the release to this address; my identity signature proves it is
              // mine without revealing which key controls it. Base64 keeps the '|' format intact.
              let _pdSeg = '';
              try {
                const _HL = require('./kv_home_lane');
                if ((await _HL.kvLaneSeedStatus()) === 'active') {
                  const _ra = await _HL.kvRecvAddress(wallet.network || 'testnet-10');
                  const _d = _ra ? await _HL.kvSignAddrProof(_ra) : null;
                  if (_d) { _pdSeg = '|PD:' + btoa(_d); await SecureStore.setItemAsync('kv_payout_decl_' + agrId, _d); console.log('[PayoutHome] declared', String(_ra).slice(0, 24)); }
                }
              } catch (_pde) { console.warn('[PayoutHome] declaration skipped:', _pde); }
              const _dkSeg = _sDealTok ? '|DK:' + btoa(_sDealTok) : ''; // KV_DEAL_KEYS: my one-time-key token rides to the buyer
              try { await Clipboard.setStringAsync(kvTitled('templates', agrId, '') + 'KV-STEP-2-TEMPLATES|' + agrId + '\nKasVillage safety net (refund + cancel templates). In Agreements, paste ALL of this into the AMBER box, approve it, and send your approval back.\n\n' + _refund.templateB64 + '|' + _kill.templateB64 + _pdSeg + _dkSeg); } catch {}
              recordPayload(agrId, 'templates', _refund.templateB64 + '|' + _kill.templateB64 + _pdSeg + _dkSeg, 'out').catch(()=>{});
      await SecureStore.setItemAsync('kv_refund_b64_' + agrId, _refund.templateB64 + '|' + _kill.templateB64 + _pdSeg + _dkSeg).catch(() => {}); // REUSE-GUARD store
              console.log('[Refund] Template built + persisted. lockTime =', String(_rNow + BigInt(canon.timeoutN || 0)), '— awaiting buyer co-signature.');
      laUpsert({ agrId, predictedFundingTxId: txResult.predictedTxId }).then(() => laStep(agrId, 'templates_built')).catch(() => {});
              Alert.alert('Templates Copied', 'Send it to the buyer to approve.\n\nYour ' + (immediateSendAmount / 1e8) + ' KAS has NOT been sent. It goes out only after they return their signatures.');
            } catch (e) { console.warn('[Refund] Prepare/build failed — nothing sent:', e); Alert.alert('Error', 'Refund prepare failed. Nothing was sent.'); }
          }

          try { const { scanText } = require('./content_filter'); const _cpg = scanText(String(canon.description || '')); if (!_cpg.ok) { Alert.alert('Import Blocked', 'Counterparty description failed content check.'); return; } } catch {}
          setContract(prev => ({
            ...prev,
            agreementId: agrId,
            description: agreement.description || '',
            buyerPubkey: iAmProposer ? myPubkey : proposerPubkey,
            sellerPubkey: iAmProposer ? proposerPubkey : myPubkey,
            counterpartyPubkey: proposerPubkey,
            ...canonicalToContract(canon),
            // canonical overrides all contract fields
            multisigAddress: frostData.address,
            frostData,
            ...(_dealMode ? { buyerDealPub: iAmProposer ? _cerMy : _cerCp, sellerDealPub: iAmProposer ? _cerCp : _cerMy } : {}), // KV_DEAL_KEYS: proposer = buyer
          }));
          
          // [FROSTLIST-HOIST-ACCEPT] persist before Arweave, not after.
          await addToFrostList({
            agrId: agrId, frostAddr: frostData.address,
            role: canon?.role as any || 'seller', step: 3,
            buyerAmount: buyerKas, sellerAmount: sellerKas,
            buyerPubkey: iAmProposer ? myPubkey : proposerPubkey,
            sellerPubkey: iAmProposer ? proposerPubkey : myPubkey,
            description: agreement.description || '', createdAt: Date.now(),
            timeoutN: Number(canon?.timeoutN || 0),
          });
          // Inscribe acceptance to Arweave
          try {
            // inscribeAgreementToArweave imported statically
            await inscribeAgreementToArweave({
              agreementId: agrId,
              pubkey: myPubkey,
              amount_sompi: Math.floor(sellerAmount * 1e8),
              description: agreement.description || '',
              network: frostNetwork,
              status: 'Accepted',
            frostAddress: frostData.address,
              signature: 'accept_' + Date.now(),
              counterpartyPubkey: proposerPubkey,
              buyerAmountSompi: Math.floor(buyerKas * 1e8),
              sellerAmountSompi: Math.floor(sellerKas * 1e8),
              frostR: await (async () => { try { const saved = await SecureStore.getItemAsync('kv_frost_nonce_' + agrId); if (saved) { const n = JSON.parse(saved); console.log('[FROST-R] Including R in Accepted inscription:', n.R_hex?.slice(0,20)); return n.R_hex; } } catch {} return ''; })(),
            });
            console.log('[Neighbor] Acceptance inscribed to Arweave');
            // postFrostR REMOVED. R already travels two ways that the flow
            // actually uses: embedded in the Accepted inscription (frostR field
            // a few lines up) and via the clipboard exchange. This standalone
            // TownHall post was a third copy that nothing ever read back -
            // getFrostR has zero call sites anywhere in the app. An unread
            // write on every accept was pure latency in a working signing flow.
            // Add to active FROST list
            addToFrostList({
              agrId: agrId,
              frostAddr: frostData.address,
              role: canon?.role as any || 'seller', timeoutN: Number(canon?.timeoutN || 0),
              step: 3,
              buyerAmount: buyerKas,
              sellerAmount: sellerKas,
              buyerPubkey: iAmProposer ? myPubkey : proposerPubkey,
              sellerPubkey: iAmProposer ? proposerPubkey : myPubkey,
              description: agreement.description || '',
              createdAt: Date.now(),
            });
          } catch (e) { console.warn('[Neighbor] Arweave accept inscription failed:', e); }

          // Reduce spendable (input cap) — Agreed-Send poll handles auto-send
          const myLockAmount = BigInt(Math.floor(((canon?.role === 'buyer' ? buyerKas : sellerKas) || 0) * 1e8)); /* LOCK-OWN-SHARE: acceptor locks only their side, never the total */
          if (myLockAmount > 0n) {
            try {
              // commitForCollateral from utxo_ledger (canonicalCommit imported statically)
              const sellerTagResult = await canonicalCommit(wallet.address, myLockAmount, agrId, canon?.role || 'seller', myPubkey || '');
          console.log('[UTXO-Tag] Seller accept tagged:', sellerTagResult.success, 'role:', canon?.role, 'hashes:', sellerTagResult.commitHashes?.length);
              console.log('[Neighbor] Spendable reduced by', Number(myLockAmount) / 1e8, 'KASPA for', agrId);
            } catch (e) { console.warn('[Neighbor] Ledger commit skipped:', e); }
          }
          // Set state and go to step 3 — poll handles the rest
          // Role already set by canonical module above
          // setRole(iAmProposer ? 'seller' : 'buyer');
          { const _t = pastedTypeRef.current || 'trade'; setAgreementType(_t); if (_t === 'simple') console.log('[Type-Field] Collateral agreement accepted — releaseMode will be cancel (return-both)'); } /* TYPE-FIELD: explicit type from signed proposal; effect at agreementType==='simple' flips releaseMode to cancel */
          setStep(3);
          // AUTO-CONFIRM on TownHall — breaks the Arweave polling deadlock
          try {
            // confirmAgreement imported statically
            await confirmAgreement({
              agreementId: agrId,
              pubkey: myPubkey,
              signature: 'confirm_' + Date.now(),
            });
            console.log('[Neighbor] TownHall confirm sent — waiting for counterparty confirm');
          } catch (e) { console.warn('[Neighbor] TownHall confirm failed:', e); }
          Alert.alert('Agreement Accepted!', 'Polling for counterparty.\nAuto-send triggers when both confirm.\nYou can close the app safely.');
          setIsLoading(false);
          return;
        } catch (e) {
          console.error('[Neighbor] FROST derivation failed:', e);
          Alert.alert('Error', 'FROST derivation failed: ' + (e instanceof Error ? e.message : String(e)));
          setIsLoading(false);
          return;
        }
      }
    } catch (e) {
      console.error('[Neighbor] Accept error:', e);
      Alert.alert('Error', e instanceof Error ? e.message : 'Accept failed');
    } finally {
      setIsLoading(false);
      setAcceptingId(null);
    }
  };

  const handleLock = async () => {
    kvBusyMsg.current = 'Locking your deposit into the agreement…'; setIsLoading(true);
    try {
      const wallet = await loadMainWallet();
      if (!wallet) { Alert.alert('Error', 'Wallet not initialized'); setIsLoading(false); return; }
      if (!contract.multisigAddress) { Alert.alert('Error', 'FROST address not ready'); setIsLoading(false); return; }

      // Safety: check if counterparty has sent to FROST before allowing manual lock
      try {
        const aBase = String(contract.multisigAddress || '').startsWith('kaspatest:') ? 'https://api-tn10.kaspa.org' : 'https://api.kaspa.org'; // AUDIT: from the address
        const fResp = await fetch(aBase + '/addresses/' + contract.multisigAddress + '/balance');
        if (fResp.ok) {
          const fBal = await fResp.json();
          if (BigInt(fBal.balance || '0') === 0n) {
            Alert.alert('Waiting for Counterparty', 'Counterparty has not sent collateral yet.\nPolling every 30 seconds — auto-send will trigger when they do.');
            setIsLoading(false);
            return;
          }
        }
      } catch {}

      const myLockAmount = role === 'buyer'
        ? BigInt(Math.floor(contract.itemPriceKas * 1e8))
        : BigInt(Math.floor(contract.sellerCommitmentKas * 1e8));

      if (myLockAmount <= 0n) {
        // Zero collateral — just mark as done
        if (role === 'buyer') setBuyerLocked(true); else setSellerLocked(true);
        setStep(4);
        setIsLoading(false);
        return;
      }

      console.log('[Neighbor] Sending', Number(myLockAmount) / 1e8, 'KASPA to FROST:', contract.multisigAddress);
      const result = await sendKaspaViaRest({ preview: 'You - fund agreement', /* KV_TX_SIM */
        senderAddress: wallet.address,
        recipientAddress: contract.multisigAddress,
        amountSompi: myLockAmount,
        privateKeyHex: wallet.privKeyHex,
        network: wallet.network,
        fundingAgrId: contract.agreementId || '', /* OWN-AGR-SPEND */
      });

      if (!result.success) {
        setCollateralFailed(true);
        Alert.alert('Collateral Failed', result.error || 'Transaction failed. Tap Retry to try again.');
        setIsLoading(false);
        return;
      }

      console.log('[Neighbor] Collateral TX:', result.txId);
      try { await markLocked(contract.agreementId || 'AGR_manual'); } catch {}
      // Merkle archive: per-TX proof for collateral (fire-and-forget, ~0.6 KB, free)
      uploadPerTxProof({
        txId: result.txId || '',
        txIndex: 0,
        amountSompi: myLockAmount,
        scriptPubKey: '',
        daaScore: 0,
        txType: 'collateral',
        balanceAfter: 0, // will be refreshed on next UTXO fetch
        agreementId: contract.agreementId,
        uploadFn: async (data, tags) => {
          const r = await uploadToIrys(data, tags);
          return r.txId || '';
        },
        network: 'testnet',
      }).catch(e => console.warn('[Neighbor] Merkle proof upload failed (non-fatal):', e));
      // Record collateral on TownHall relay
      try {
        const collatResult = await recordCollateral({
          agreementId: contract.agreementId || 'AGR_' + Date.now(),
          pubkey: wallet.address,
          txId: result.txId || '',
          frostAddress: contract.multisigAddress || undefined,
        });
        console.log('[Neighbor] TownHall collateral recorded:', JSON.stringify(collatResult));
      } catch (e) { console.warn('[Neighbor] TownHall record failed:', e); }
      if (role === 'buyer') {
        setBuyerLocked(true);
        setContract(prev => ({ ...prev, buyerLockTxId: result.txId }));
      } else {
        setSellerLocked(true);
        setContract(prev => ({ ...prev, sellerLockTxId: result.txId }));
      }

      Alert.alert('Collateral Sent', 'TX: ' + (result.txId || '').slice(0, 16) + '...\nWaiting for counterparty to lock...');
      // Stay on step 3 · don't advance until both confirmed via L1 poll
    } catch (e) {
      console.error('[Neighbor] Lock error:', e);
      Alert.alert('Error', e instanceof Error ? e.message : 'Lock failed');
    } finally {
      setIsLoading(false);
    }
  };
  
  const handleConfirmDelivery = async () => {
    // CANONICAL: just advance to step 5 signing ceremony
    // No partial sig creation, no relay posting, no encryption
    // Step 5 has buildReleaseTemplate (buyer) and sellerSignTemplate (seller)
    Alert.alert(
      'Start Signing Ceremony',
      'Exchange TX template with seller via clipboard.\nYour signing key (k) lives only during this process.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Start', onPress: () => setStep(5) },
      ]
    );
  };
  
  const handleRequestRelease = async () => {
    Alert.alert(
      'Cancel Agreement',
      'Both parties must sign to cancel.\nEach receives their original collateral back (minus proportional fee).\n\nParty A gets: ~' + contract.itemPriceKas + ' KAS\nParty B gets: ~' + contract.sellerCommitmentKas + ' KAS',
      [
        { text: 'Keep Agreement', style: 'cancel' },
        { text: 'Start Cancellation', onPress: () => {
          setReleaseMode('cancel');
          setTemplateBuilt(false);
          setStep(5);
        }},
      ]
    );
  };


  const handleEnterDispute = async () => {
    const newStats = {
      ...userStats,
      deadlocks: userStats.deadlocks + 1,
      xp: Math.max(0, userStats.xp - 50),
    };
    setUserStats(newStats);
    SecureStore.setItemAsync('kv_user_stats', JSON.stringify(newStats));
    // Inscribe Deadlocked status to Arweave (permanent record)
    try {
      const wallet = await loadMainWallet();
      if (wallet) {
        const CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
        const dp = wallet.address.split(':')[1];
        const d5 = Array.from(dp).map(c => CHARSET.indexOf(c));
        const rb = []; let bf = 0, bi = 0;
        for (const d of d5) { bf = (bf << 5) | d; bi += 5; while (bi >= 8) { bi -= 8; rb.push((bf >> bi) & 0xff); } }
        const myPk = rb[0] === 0x00 && rb.length >= 33 ? ((await SecureStore.getItemAsync('kv_public_key')) || ('02' + rb.slice(1, 33).map(b => b.toString(16).padStart(2, '0')).join(''))) : '';
        await inscribeAgreementToArweave({
          agreementId: contract.agreementId || '',
          pubkey: myPk,
          amount_sompi: Math.floor((contract.itemPriceKas + contract.sellerCommitmentKas) * 1e8),
          description: contract.itemDescription || '',
          network: wallet.network || 'testnet-10',
          status: 'Deadlocked',
          frostAddress: contract.multisigAddress || '',
          signature: 'deadlock_' + Date.now(),
          counterpartyPubkey: role === 'buyer' ? (contract.sellerPubkey || '') : (contract.buyerPubkey || ''),
          buyerAmountSompi: Math.floor(contract.itemPriceKas * 1e8),
          sellerAmountSompi: Math.floor(contract.sellerCommitmentKas * 1e8),
        });
        console.log('[Deadlock] Inscribed to Arweave');
      }
    } catch (e) { console.warn('[Deadlock] Arweave inscription failed:', e); }
    setStep(8);
  };
  
  const handleProposeSplit = () => {
    Alert.alert('Proposal Sent', 'Your split proposal has been sent to the other party.');
  };
  
  // Contract text renders to the counterparty during release, when their
  // guard is lowest. Gate it before the agreement can advance.
  const _contentScan = (() => {
    try {
      const { scanText } = require('./content_filter');
      const a = scanText(contract.itemDescription || '');
      if (!a.ok) return a;
      return scanText((contract as any).stipulations || '');
    } catch { return { ok: true } as any; }
  })();
  const canProceedFromCreate = (contract.itemDescription || '').length > 0 && contract.itemPriceKas > 0 && _contentScan.ok;
  
    const handleCancelAgreement = async () => {
    Alert.alert(
      'Cancel Agreement?',
      'This will abandon the agreement. Any locked funds remain in the FROST address until both parties sign a release.',
      [
        { text: 'Keep Going', style: 'cancel' },
        { text: 'Cancel Agreement', style: 'destructive', onPress: async () => {
            try { await releaseCommitment(contract.agreementId || ''); console.log('[Cancel] Released UTXO tags for', contract.agreementId); } catch(e) { console.warn('[Cancel] Release failed:', e); }
      laAbort(contract.agreementId || '', 'cancel').catch(() => {});
          await archiveAgreementSession('cancelled');
          await clearAgreementSession();
          setStep(0);
          setContract({} as any);
          setRole(null);
          if (onClose) onClose();
        }},
      ]
    );
  };

  return (
    <Modal visible={visible} animationType="slide" transparent>
      <View style={styles.overlay}>
        <View style={styles.modal}>
          <KvBusyOverlay visible={isLoading} msg={kvBusyMsg.current} />{/* KV_BUSY */}
          {(() => { const { KvCopiedBar } = require('./kv_deal_share'); return <KvCopiedBar />; })()}{/* KV_DEAL_SHARE */}
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingHorizontal: 12, paddingTop: 10, paddingBottom: 6 }}>
            <View style={{ flexDirection: "row", alignItems: "center", flex: 1 }}>
              <Text style={{ fontSize: 20, marginRight: 8 }}>🏠</Text>
              <Text style={{ fontSize: 18, fontWeight: "bold", color: "#1c1917" }}>Neighbor Agreement</Text>
            </View>
            <TouchableOpacity onPress={onClose} style={{ padding: 4 }}><Text style={{ fontSize: 20, color: "#78716c" }}>×</Text></TouchableOpacity>
          </View>
          <View style={{ flexDirection: "row", justifyContent: "center", alignItems: "center", paddingVertical: 4, gap: 6 }}>
            <TouchableOpacity onPress={() => { if (step > 1) { setStep(1); } else { onClose(); } }} style={{ paddingHorizontal: 8, paddingVertical: 4 }}><Text style={{ color: "#2563eb", fontSize: 12, fontWeight: "bold" }}>{"< Back"}</Text></TouchableOpacity>
            <TouchableOpacity onPress={async () => { await clearAgreementSession(); await AsyncStorage.removeItem("kv_frost_active_list"); setStep(1); setRole(null); setAgreementType(null); setTemplateBuilt(false); setTemplateBuilt(false); setContract({ itemPriceKas: 0, sellerCommitmentKas: 0, itemDescription: "", stipulations: "", buyerPubkey: "", sellerPubkey: "", frostData: undefined, agreementId: "", partialReleaseTx: "", expiryHours: 24 }); Alert.alert("Cleared", "Session reset"); }} style={{ padding: 8, backgroundColor: "#fee2e2", borderRadius: 8, marginRight: 6 }}><Text style={{ color: "#dc2626", fontSize: 10, fontWeight: "bold" }}>Reset</Text></TouchableOpacity>
            {false && (<TouchableOpacity onPress={async () => { const keys = await AsyncStorage.getAllKeys(); const kvKeys = keys.filter((k) => k.startsWith("kv_") || k.startsWith("frost_") || k.startsWith("FROST_")); await AsyncStorage.multiRemove(kvKeys); await AsyncStorage.removeItem("kv_agreement_session"); await AsyncStorage.removeItem("kv_frost_active_list"); setStep(1); setContract({ itemPriceKas: 0, sellerCommitmentKas: 0, description: "", buyerPubkey: "", sellerPubkey: "", frostData: undefined, agreementId: "", partialReleaseTx: "" }); Alert.alert("Cleared", "All FROST state cleared (" + kvKeys.length + " keys)"); }} style={{ padding: 8, backgroundColor: "#fef3c7", borderRadius: 8, marginRight: 6 }}><Text style={{ color: "#92400e", fontSize: 10, fontWeight: "bold" }}>Clear All</Text></TouchableOpacity>)}{/* KV_DEAL_UI: Clear All hidden */}<TouchableOpacity onPress={async () => { try { const _cj = (await AsyncStorage.getItem("kv_stat_chain_v1")) || "[]"; const _ca = JSON.parse(_cj); await Clipboard.setStringAsync(JSON.stringify({ kind: "KVSTAT-BUNDLE", v: 3, records: _ca })); Alert.alert("Rep Exported", _ca.length + " records copied to clipboard"); } catch (_e) { Alert.alert("Export failed", String(_e)); } }} style={{ padding: 8, backgroundColor: "#dcfce7", borderRadius: 8, marginRight: 6 }}><Text style={{ color: "#166534", fontSize: 10, fontWeight: "bold" }}>Export Rep</Text></TouchableOpacity>
            <TouchableOpacity onPress={() => { setShowBalanceSheet(!showBalanceSheet); }} style={{ paddingHorizontal: 8, paddingVertical: 4 }}><Text style={{ color: "#1d4ed8", fontSize: 12, fontWeight: "bold" }}>View Village Tab</Text></TouchableOpacity>
          </View>
          <Text style={{ fontSize: 10, color: "#78716c", textAlign: "center", paddingVertical: 4 }}>(Two-Party Collateral / Good Faith Deposit)</Text>
          <KvQuote size={9} />
          {require('./kv_tutorial').kvIsTutorial() ? (
            <View style={{ backgroundColor: '#fef9e7', borderWidth: 1, borderColor: '#D4AF37', borderRadius: 8, padding: 8, marginHorizontal: 10, marginBottom: 6 }}>
              <Text style={{ color: '#92400e', fontSize: 11, fontWeight: 'bold', textAlign: 'center' }}>🎓 TUTORIAL — practice agreement. Funding, settle and refund are simulated; no coins move and this cannot bind a real neighbor. Go Real on the Dashboard to trade.</Text>
            </View>
          ) : null}
          <ScrollView style={styles.content} contentContainerStyle={styles.contentContainer} keyboardShouldPersistTaps="handled" onScrollBeginDrag={Keyboard.dismiss}>
            {snailModeActive && (
              <View style={styles.snailWarning}>
                <Text style={styles.snailEmoji}>🐌</Text>
                <View style={styles.snailContent}>
                  <Text style={styles.snailTitle}>Slow lane</Text>
                  <Text style={styles.snailText}>
                    {(pComplete * 100).toFixed(0)}% of your recent deals finished. Apps and games open slower for now - agreements and payments work normally.
                  </Text>
                  <Text style={styles.snailNote}>
                    Complete transactions successfully to improve your score.
                  </Text>
                </View>
              </View>
            )}
            
            {isNewUser && !snailModeActive && (
              <InfoBox title="👋 New to agreements?" variant="info">
                <Text style={{ fontSize: rs.font(11), color: COLORS.blue700 }}>
                  You start with benefit of doubt. Complete 3+ transactions to build your trust score. Unresolved deals hurt your score.
                </Text>
              </InfoBox>
            )}
            
            <ProgressSteps 
              currentStep={step} 
              steps={['Create', 'Role', 'Lock', 'Pay', 'Done']} 
            />
            
            {/* Step 1: Create */}
            {step === 1 && !agreementType && (
              <View>
                {/* KV_PRACTICE_SCENES: walk a whole deal alone */}
                {(() => { try { return require('./kv_tutorial').kvIsTutorial(); } catch { return false; } })() ? (
                  <TouchableOpacity onPress={() => require('./kv_practice_scenes').kvPracticeDeal()} style={{ backgroundColor: '#fef3c7', borderWidth: 2, borderColor: '#D4AF37', borderRadius: 12, padding: 12, marginBottom: 12 }}>
                    <Text style={{ fontSize: rs.font(14), fontWeight: 'bold', color: '#78350f' }}>🎓 Practice a deal: buy Kofi's bike</Text>
                    <Text style={{ fontSize: rs.font(12), color: '#92400e', marginTop: 4 }}>Walk all 7 steps with a pretend seller - what each message is and which box it goes in. Pretend coins only.</Text>
                  </TouchableOpacity>
                ) : null}
                {/* KV_DEAL_UI: deals in progress come FIRST - tap to continue exactly where it left off */}
                {(() => {
                  const _ip = kvInProgress();
                  if (!_ip.length) return null;
                  return (
                    <View style={{ marginBottom: 14 }}>
                      <Text style={{ fontSize: rs.font(14), fontWeight: 'bold', color: COLORS.indigo900, marginBottom: 8 }}>{'Continue a deal (' + _ip.length + ' in progress)'}</Text>
                      {_ip.map((r: any, i: number) => {
                        const _st = ceremonyStatus(String(r.phase || ''), r.role === 'buyer' || r.role === 'seller' ? r.role : null);
                        return (
                          <KvSwipeCard key={r.agrId + i} onCancel={() => kvCancelDeal(r)}>
                          <TouchableOpacity onPress={() => require('./kv_guide').kvExplainThen('deal-continue', () => kvContinueDeal(r), { once: true })} onLongPress={() => kvCancelDeal(r)} delayLongPress={450} style={{ backgroundColor: _st.mine ? '#f0fdf4' : '#fff', borderWidth: 2, borderColor: _st.mine ? '#16a34a' : '#c7d2fe', borderRadius: 12, padding: 12 }}>
                            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                              <Text style={{ fontSize: rs.font(13), fontWeight: 'bold', color: '#1e293b', flex: 1 }} numberOfLines={1}>{r.description || r.agrId}</Text>
                              <Text style={{ fontSize: rs.font(9), fontWeight: 'bold', color: r.role === 'buyer' ? '#166534' : '#1e40af', marginLeft: 6 }}>{String(r.role || '').toUpperCase()}</Text>
                            </View>
                            <Text style={{ fontSize: rs.font(11), color: _st.mine ? '#15803d' : '#64748b', marginTop: 4, fontWeight: _st.mine ? 'bold' : 'normal' }}>{'Step ' + _st.stepNum + ' of ' + _st.total + ' · ' + (_st.mine ? 'YOUR TURN: ' : 'Waiting on them: ') + _st.label}</Text>
                            <Text style={{ fontSize: rs.font(10), color: '#78716c', marginTop: 2 }}>{(r.balanceKas || 0).toFixed(2) + ' KAS in the agreement · tap to continue' + (!(r.balanceKas > 0) ? ' · swipe left to cancel' : '')}</Text>
                          </TouchableOpacity>
                          </KvSwipeCard>
                        );
                      })}
                    </View>
                  );
                })()}
                {/* RESUME AGREEMENT — paste the signed proposal; role, FROST address and step are derived */}
                <View style={{ marginBottom: 12, backgroundColor: '#f0f9ff', borderRadius: 12, padding: 14, borderWidth: 1, borderColor: '#93c5fd' }}>
                  <Text style={{ fontSize: 14, fontWeight: 'bold', color: '#1e40af', marginBottom: 4 }}>Resume Agreement</Text>
                  <Text style={{ fontSize: 10, color: '#4338ca', marginBottom: 8 }}>Paste the original proposal. Your role, the FROST address, the timeout and the current step all come from it — nothing to choose.</Text>
                  <TextInput
                    style={{ backgroundColor: '#fff', borderWidth: 1, borderColor: '#93c5fd', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 10, fontSize: 11, fontFamily: 'monospace', color: '#1c1917', marginBottom: 10, minHeight: 60 }}
                    placeholder="Paste KV|AGR_...|... proposal here"
                    placeholderTextColor="#a8a29e"
                    value={manualAgrId}
                    onChangeText={(t) => setManualAgrId(kvDropTitle(t))}
                    multiline
                    autoCapitalize="none"
                    autoCorrect={false}
                  />
                  <TouchableOpacity onPress={() => { collateralRef.current = !collateralRef.current; setResumeAsCollateral(!resumeAsCollateral); }} style={{ marginBottom: 8, padding: 8, borderRadius: 8, backgroundColor: resumeAsCollateral ? '#ecfdf5' : '#f3f4f6', borderWidth: 2, borderColor: resumeAsCollateral ? '#059669' : '#d1d5db' }}>
                    <Text style={{ fontSize: 12, textAlign: 'center', fontWeight: 'bold', color: resumeAsCollateral ? '#059669' : '#888' }}>{resumeAsCollateral ? '\u2705 Collateral Agreement' : 'Tap for Collateral Mode'}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={{ backgroundColor: (isLoading || !manualAgrId || manualAgrId.indexOf('KV|') < 0) ? '#9ca3af' : '#2563eb', borderRadius: 8, padding: 12, alignItems: 'center' }}
                    disabled={isLoading || !manualAgrId || manualAgrId.indexOf('KV|') < 0}
                    onPress={async () => {
                      const _raw = (manualAgrId || '').trim();
                      const _kvStart = _raw.indexOf('KV|');
                      if (_kvStart < 0) { Alert.alert('Invalid', 'Paste the full KV proposal, not just the AGR ID.'); return; }
                      kvBusyMsg.current = 'Reading the proposal and checking the chain…'; setIsLoading(true);
                      try {
                        const _wallet = await loadMainWallet();
                        if (!_wallet?.privKeyHex) { Alert.alert('Error', 'Wallet not ready'); setIsLoading(false); return; }
                        const _myPk = (await SecureStore.getItemAsync('kv_public_key')) || b2h(secpPub(_wallet.privKeyHex));
                        const _kvClean = _raw.substring(_kvStart).split('\n')[0].replace(/\s*Sent from my iPhone.*$/i, '').trim();
                        const _p = parseProposal(_kvClean);
                        pastedTypeRef.current = (_p as any)?.agreementType === 'simple' ? 'simple' : ((_p as any)?.agreementType === 'trade' ? 'trade' : null); if (pastedTypeRef.current) console.log('[Type-Field] resume pasted agreementType:', pastedTypeRef.current);
                        if (!_p) { Alert.alert('Invalid', 'Could not parse that proposal.'); setIsLoading(false); return; }
                        // Same gate as accept: the buyer's signature over the body is the only integrity check.
                        if (_p.valid === false) { Alert.alert('Proposal Rejected', _p.error || 'Signature invalid — do not proceed.'); setIsLoading(false); return; }
                        const _bPk = _p.buyerPubkey || '';
                        const _sPk = _p.sellerPubkey || '';
                        // Role is DERIVED from the paste — never chosen.
                        let _role: 'buyer' | 'seller';
                        if (_myPk === _bPk) _role = 'buyer';
                        else if (_myPk === _sPk) _role = 'seller';
                        else { Alert.alert('Not Your Agreement', 'Neither party in this proposal matches your wallet.'); setIsLoading(false); return; }
                        const _net = _p.network || 'testnet-10';
                        // Counter comes from the paste — no 0..25 scan, no Arweave lookup.
                        const _fd = deriveFrostAddressLocal({ pubkeyA: _bPk, pubkeyB: _sPk, network: _net as any, agreementId: _p.agrId, frostCounter: _p.frostCounter, p2sh: (((_p as any).escrowForm === 'p2sh') || kvIsHashedAddr(String((_p as any).frostAddress || (_p as any).frost_address || ''))) }); // KV_ESCROW_P2SH
                        const _api = _net.includes('testnet') ? 'https://api-tn10.kaspa.org' : 'https://api.kaspa.org';
                        const _bAmt = Number(_p.buyerAmountSompi || 0);
                        const _sAmt = Number(_p.sellerAmountSompi || 0);
                        // Step is DERIVED from the escrow UTXO set.
                        let _step = 3;
                        try {
                          const _ur = await fetch(_api + '/addresses/' + _fd.address + '/utxos');
                          const _u = _ur.ok ? await _ur.json() : [];
                          const _amts: number[] = Array.isArray(_u) ? _u.map((x: any) => Number(x.utxoEntry?.amount || '0')) : [];
                          const _near = (a: number, b: number) => b > 0 && Math.abs(a - b) <= b * 0.05;
                          if (_amts.length === 0) {
                            // Empty escrow is AMBIGUOUS: never-funded (step 3) OR already released/reclaimed (step 7).
                            // Defaulting to step 3 here is the resume-detects-completed bug - it invites re-funding a
                            // finished agreement. Ask Arweave for a terminal inscription before deciding.
                            let _term = false, _termStatus = '', _termTx = '';
                            try {
                              const _tq = '{ transactions(first: 1, tags: [{ name: "KV-AgreementId", values: ["' + _p.agrId + '"] }, { name: "KV-Status", values: ["Released","Refund","Reclaimed"] }], sort: HEIGHT_DESC) { edges { node { id tags { name value } } } } }';
                              const _tr = await fetch('https://arweave.net/graphql', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: _tq }) });
                              const _tj = _tr.ok ? await _tr.json() : null;
                              const _tn = _tj && _tj.data && _tj.data.transactions && _tj.data.transactions.edges && _tj.data.transactions.edges[0] ? _tj.data.transactions.edges[0].node : null;
                              if (_tn) { _term = true; _termTx = _tn.id || ''; const _tm = {}; (_tn.tags || []).forEach((t) => { _tm[t.name] = t.value; }); _termStatus = _tm['KV-Status'] || ''; }
                            } catch (e) { console.warn('[Resume] Terminal-status check failed, treating empty escrow as step 3:', e); }
                            if (_term) { _step = 7; console.log('[Resume] Escrow empty but Arweave shows', _termStatus, '- agreement COMPLETE, step 7. tx:', _termTx.slice(0, 16)); }
                            else { _step = 3; console.log('[Resume] Escrow empty, no terminal inscription - step 3 (never funded)'); }
                          }
                          else if (_amts.length === 1 && _near(_amts[0], _sAmt)) { _step = 3; console.log('[Resume] Seller funded, buyer has not — step 3'); }
                          else if (_amts.length === 2) {
                            const _sorted = [..._amts].sort((a, b) => a - b);
                            const _exp = [_bAmt, _sAmt].sort((a, b) => a - b);
                            if (_near(_sorted[0], _exp[0]) && _near(_sorted[1], _exp[1])) { _step = 4; console.log('[Resume] Both funded — step 4'); }
                            else { console.warn('[Resume] 2 UTXOs but amounts do not match:', _amts, 'expected', _exp); }
                          } else { console.warn('[Resume] Unexpected escrow UTXO set:', _amts); }
                        } catch (e) { console.warn('[Resume] UTXO query failed — assuming step 3:', e); }
                        if (role && role !== _role) { Alert.alert('Role Mismatch', 'You selected ' + String(role).toUpperCase() + ', but this proposal lists your wallet as the ' + String(_role).toUpperCase() + '. Check that you pasted the right agreement.'); setIsLoading(false); return; }
                        setRole(_role);
                        /* TYPE-FIELD: explicit type from signed proposal is authoritative; toggle is manual override for pre-type records. Amount heuristic REMOVED — trades with seller collateral also dual-commit. */
                        const _explicitType = (_p as any)?.agreementType as string | undefined;
                        const _isColl = _explicitType === 'simple' ? true : (_explicitType === 'trade' ? collateralRef.current : (collateralRef.current || pastedTypeRef.current === 'simple'));
                        setAgreementType(_isColl ? 'simple' : 'trade');
                        if (_isColl) { setReleaseMode('cancel'); console.log('[Resume] Collateral detected (' + (collateralRef.current ? 'toggle' : 'dual-commitment') + ') - mode: cancel (2 outputs)'); }
                        collateralRef.current = false;
                        setResumeAsCollateral(false);
                        try { const { scanText } = require('./content_filter'); const _cpg = scanText(String(_p.description || '')); if (!_cpg.ok) { Alert.alert('Resume Blocked', 'Pasted description failed content check.'); return; } } catch {}
                        setContract({
                          agreementId: _p.agrId,
                          multisigAddress: _fd.address,
                          frostData: _fd,
                          itemPriceKas: _bAmt / 1e8,
                          sellerCommitmentKas: _sAmt / 1e8,
                          buyerPubkey: _bPk,
                          sellerPubkey: _sPk,
                          counterpartyPubkey: _role === 'buyer' ? _sPk : _bPk,
                          itemDescription: _p.description || _p.agrId,
                          stipulations: '',
                          expiryHours: 24,
                          verificationCode: _p.verificationCode || '',
                          // N from the paste — without this the 5e guard would silently default to 5.
                          timeoutMinutes: Math.max(1, Math.round(Number(_p.timeoutN || 3000) / DAA_PER_MIN)),
                          timeoutN: Number(_p.timeoutN || 0),
                        });
                        if (_step >= 4) { setBuyerLocked(true); setSellerLocked(true); }
                        setStep(_step);
                        console.log('[Resume] role:', _role, 'step:', _step, 'frost:', _fd.address.slice(0, 25), 'counter:', _fd.frostCounter, 'N:', _p.timeoutN);
                        addToFrostList({
                          agrId: _p.agrId, frostAddr: _fd.address, role: _role, step: _step,
                          buyerAmount: _bAmt / 1e8, sellerAmount: _sAmt / 1e8,
                          buyerPubkey: _bPk, sellerPubkey: _sPk,
                          description: _p.description || '', createdAt: Date.now(),
                          timeoutN: Number(_p.timeoutN || 0),
                        });
                      } catch (e) {
                        console.error('[Resume] Failed:', e);
                        Alert.alert('Error', e instanceof Error ? e.message : String(e));
                      } finally { setIsLoading(false); }
                    }}
                  >
                    {isLoading ? <ActivityIndicator color="#fff" size="small" /> : <Text style={{ color: '#fff', fontWeight: 'bold', fontSize: 13 }}>Resume from Proposal</Text>}
                  </TouchableOpacity>
                </View>
                <Text style={{ fontSize: rs.font(16), fontWeight: 'bold', color: COLORS.indigo900, marginBottom: 12, textAlign: 'center' }}>What type of agreement?</Text>
                <TouchableOpacity
                  onPress={() => require('./kv_guide').kvExplainThen('deal-collateral', () => kvGuardNew(() => { setAgreementType('simple'); setRole('buyer'); }), { once: true })}
                  style={{ backgroundColor: COLORS.green50, borderWidth: 2, borderColor: COLORS.green500, borderRadius: 12, padding: 16, marginBottom: 12 }}
                >
                  <Text style={{ fontSize: rs.font(14), fontWeight: 'bold', color: COLORS.green800 }}>Collateral Agreement</Text>
                  <Text style={{ fontSize: rs.font(11), color: COLORS.green600, marginTop: 4 }}>Both parties lock equal collateral as good faith deposit. For any agreement — services, loans, rentals, freelance work, or any mutual commitment.</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => require('./kv_guide').kvExplainThen('deal-trade', () => kvGuardNew(() => setAgreementType('trade')), { once: true })}
                  style={{ backgroundColor: COLORS.blue50, borderWidth: 2, borderColor: COLORS.blue500, borderRadius: 12, padding: 16, marginBottom: 12 }}
                >
                  <Text style={{ fontSize: rs.font(14), fontWeight: 'bold', color: COLORS.blue800 }}>Trade Agreement (Buy / Sell)</Text>
                  <Text style={{ fontSize: rs.font(11), color: COLORS.blue600, marginTop: 4 }}>Buyer locks agreed amount, seller locks commitment deposit. For purchasing goods or services.</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => { setAgreementType('join'); loadInbox(); loadLocalList(); }}
                  style={{ backgroundColor: '#FFF7ED', borderWidth: 2, borderColor: '#F97316', borderRadius: 12, padding: 16, marginBottom: 12 }}
                >
                  <Text style={{ fontSize: rs.font(14), fontWeight: 'bold', color: '#9A3412' }}>Join Existing Agreement</Text>
                  <Text style={{ fontSize: rs.font(11), color: '#C2410C', marginTop: 4 }}>Accept an agreement proposed by your counterparty. Check your inbox for pending proposals.</Text>
                </TouchableOpacity>
              </View>
            )}

            {step === 1 && agreementType === 'join' && (
              <View>
                <TouchableOpacity onPress={() => setAgreementType(null)} style={{ marginBottom: 8 }}>
                  <Text style={{ color: '#78716C', fontSize: rs.font(11) }}>{'< Back to agreement types'}</Text>
                </TouchableOpacity>
                <Text style={{ fontSize: rs.font(16), fontWeight: 'bold', color: '#1E1B4B', marginBottom: 12, textAlign: 'center' }}>Pending Proposals</Text>
                
                {/* Manual Agreement Lookup - KV_DEAL_UI: hidden; Resume Agreement covers getting back into a deal. Code kept, not deleted. */}
                {false && (<>
                <View style={{ backgroundColor: '#eef2ff', borderRadius: 12, padding: 14, marginBottom: 12, borderWidth: 1, borderColor: '#a5b4fc' }}>
                  <Text style={{ fontSize: rs.font(13), fontWeight: 'bold', color: '#3730a3', marginBottom: 8 }}>Enter Agreement ID</Text>
                  <Text style={{ fontSize: rs.font(10), color: '#4338ca', marginBottom: 8 }}>Paste the AGR_ ID or Arweave TX ID shared by your counterparty</Text>
                  <TextInput
                    style={{ backgroundColor: '#fff', borderWidth: 1, borderColor: '#a5b4fc', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 10, fontSize: rs.font(12), fontFamily: 'monospace', color: '#1c1917', marginBottom: 8 }}
                    placeholder="AGR_1779..."
                    placeholderTextColor="#a8a29e"
                    value={manualAgrId}
                    onChangeText={(t) => setManualAgrId(kvDropTitle(t))}
                    autoCapitalize="none"
                    autoCorrect={false}
                  />
                  {manualLookupResult && manualLookupResult._terminal && (
                    <View style={{ backgroundColor: '#f0fdf4', borderRadius: 8, padding: 12, marginBottom: 8, borderWidth: 1, borderColor: '#86efac' }}>
                      <Text style={{ fontSize: rs.font(13), fontWeight: 'bold', color: '#166534' }}>Receipt — {manualLookupResult._status}</Text>
                      <Text style={{ fontSize: rs.font(11), color: '#15803d', marginTop: 4 }}>{manualLookupResult.description || manualLookupResult.agreementId}</Text>
                      <Text style={{ fontSize: rs.font(10), color: '#166534', marginTop: 4 }}>Total: {((manualLookupResult.amount_sompi || ((manualLookupResult.buyerAmountSompi || 0) + (manualLookupResult.sellerAmountSompi || 0))) || 0) / 1e8} KAS</Text>
                      <Text style={{ fontSize: rs.font(10), color: '#166534' }}>  Buyer: {(manualLookupResult.buyerAmountSompi || 0) / 1e8} KAS</Text>
                      <Text style={{ fontSize: rs.font(10), color: '#166534' }}>  Seller: {(manualLookupResult.sellerAmountSompi || 0) / 1e8} KAS</Text>
                      <Text style={{ fontSize: rs.font(10), color: '#15803d', marginTop: 4 }}>FROST: {(manualLookupResult.frostAddress || '').slice(0, 30)}...</Text>
                      <Text selectable style={{ fontSize: rs.font(9), fontFamily: 'monospace', color: '#15803d', marginTop: 4 }}>Arweave: {manualLookupResult._receiptTx}</Text>
                      <Text style={{ fontSize: rs.font(9), color: '#78716c', marginTop: 6 }}>Complete. Read-only — nothing to sign.</Text>
                      <TouchableOpacity onPress={() => { setManualLookupResult(null); setManualAgrId(''); }} style={{ backgroundColor: '#e5e7eb', borderRadius: 8, padding: 8, marginTop: 8, alignItems: 'center' }}>
                        <Text style={{ fontSize: rs.font(11), color: '#374151', fontWeight: '600' }}>Clear</Text>
                      </TouchableOpacity>
                    </View>
                  )}
                  {manualLookupResult && !manualLookupResult._terminal && (
                    <View style={{ backgroundColor: '#f0fdf4', borderRadius: 8, padding: 10, marginBottom: 8, borderWidth: 1, borderColor: '#86efac' }}>
                      <Text style={{ fontSize: rs.font(11), color: '#166534', fontWeight: 'bold' }}>Found: {manualLookupResult.description || manualLookupResult.agreementId}</Text>
                      <Text style={{ fontSize: rs.font(10), color: '#15803d', marginTop: 2 }}>From: {(manualLookupResult.pubkey || '').slice(0, 16)}...</Text>
                      <Text style={{ fontSize: rs.font(10), color: '#15803d', fontWeight: 'bold' }}>Total Locked: {(manualLookupResult.amount_sompi || 0) / 1e8} KASPA</Text>
                      <Text style={{ fontSize: rs.font(10), color: '#166534' }}>  Buyer: {(manualLookupResult.buyerAmountSompi || 0) / 1e8} KASPA</Text>
                      <Text style={{ fontSize: rs.font(10), color: '#166534' }}>  Seller: {((manualLookupResult.amount_sompi || 0) - (manualLookupResult.buyerAmountSompi || 0)) / 1e8} KASPA (good faith)</Text>
                      <Text style={{ fontSize: rs.font(10), color: '#15803d' }}>Network: {manualLookupResult.network || 'testnet-10'}</Text>
                      <Text style={{ fontSize: rs.font(10), color: '#15803d' }}>FROST: {(manualLookupResult.frostAddress || 'pending').slice(0, 30)}...</Text>
                      <Text style={{ fontSize: rs.font(10), color: '#166534', marginTop: 6 }}>Counterparty Address: {(() => {
                        try {
                          const pk = manualLookupResult.pubkey || manualLookupResult.partyA?.pubkey || manualLookupResult.party_a?.pubkey || '';
                          return pk ? 'Verified secp256k1 ✓' : 'Unknown';
                        } catch { return 'Unknown'; }
                      })()}</Text>
                      <View style={{ marginTop: 8 }}>
                        <Text style={{ fontSize: rs.font(11), color: '#92400e', fontWeight: 'bold' }}>Enter Verification Code</Text>
                        <Text style={{ fontSize: rs.font(9), color: '#b45309', marginBottom: 4 }}>Get this from your counterparty via call/DM</Text>
                        <TextInput
                          style={{ backgroundColor: '#fff', borderWidth: 2, borderColor: manualVerCode.length === 12 ? '#16a34a' : '#fbbf24', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 10, fontSize: rs.font(18), fontFamily: 'monospace', textAlign: 'center', letterSpacing: 8, color: '#1c1917' }}
                          placeholder="665969B73196"
                          placeholderTextColor="#d6d3d1"
                          value={manualVerCode}
                          onChangeText={(t) => setManualVerCode(t.toUpperCase().slice(0, 12))}
                          autoCapitalize="characters"
                          maxLength={12}
                        />
                      </View>
                      <TouchableOpacity
                        onPress={() => {
                          // Verify code matches before accepting
                          const wallet_pk = role === 'buyer' ? contract.buyerPubkey : contract.sellerPubkey;
                          const counter_pk = manualLookupResult.pubkey || manualLookupResult.partyA?.pubkey || manualLookupResult.party_a?.pubkey || '';
                          let myPk = '';
                          try {
                            const CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
                            // Will be set after loadMainWallet in handleAcceptFromInbox
                          } catch {}
                          if (manualVerCode.length !== 12) { Alert.alert('Verification', 'Enter the 12-character verification code'); return; }
                          { (async () => { const _mr: any = manualLookupResult; const _aid = _mr.agreementId || _mr.agreement_id; try { await laUpsert({ agrId: _aid, origin: 'given', buyerPubkey: _mr.buyerPubkey || _mr.pubkey, sellerPubkey: _mr.sellerPubkey || _mr.counterpartyPubkey, buyerAmountSompi: String(_mr.buyerAmountSompi ?? ''), sellerAmountSompi: String(_mr.sellerAmountSompi ?? ''), frostAddress: _mr.frostAddress || _mr.frost_address, frostCounter: _mr.frostCounter, network: _mr.network || 'testnet-10', description: _mr.description }); const _ph = await derivePhase(_aid); const _route = routeForPhase(_ph.phase); console.log('[Lookup] phase:', _ph.phase, 'route:', _route, 'bal:', _ph.balanceKas, 'utxo:', _ph.utxoCount); if (_route === 'release') { setContract({ agreementId: _aid, multisigAddress: _ph.frostAddress, frostData: { address: _ph.frostAddress, network: _mr.network || 'testnet-10', frostCounter: _mr.frostCounter }, itemPriceKas: _ph.buyerKas, sellerCommitmentKas: _ph.sellerKas } as any); setStep(5); Alert.alert('Resumed at Release', 'Escrow holds ' + _ph.balanceKas.toFixed(2) + ' KAS. You are at the release step.'); return; } if (_route === 'done') { Alert.alert('Already Complete', 'This agreement is finished (escrow ' + _ph.balanceKas.toFixed(2) + ' KAS).'); return; } if (_route === 'poll') { Alert.alert('In Progress', 'Escrow at ' + _ph.balanceKas.toFixed(2) + ' KAS. Funding resumes automatically.'); return; } } catch (e) { console.warn('[Lookup] derivePhase failed, falling back:', e); } handleAcceptFromInbox({ ...manualLookupResult, _verificationCode: manualVerCode }); })(); }
                        }}
                        disabled={!!acceptingId || manualVerCode.length !== 12}
                        style={{ backgroundColor: (acceptingId || manualVerCode.length !== 12) ? '#888' : '#059669', borderRadius: 8, padding: 12, marginTop: 10, alignItems: 'center' }}
                      >
                        <Text style={{ color: '#FFF', fontSize: rs.font(13), fontWeight: 'bold' }}>
                          {manualVerCode.length !== 12 ? 'Enter Code to Unlock' : 'Accept This Agreement'}
                        </Text>
                      </TouchableOpacity>
                    </View>
                  )}
                  <TouchableOpacity
                    onPress={async () => {
                      if (!manualAgrId || manualAgrId.length < 8) { Alert.alert('Invalid', 'Enter a valid AGR_ ID or Arweave TX ID'); return; }
                      setInboxLoading(true);
                      try {
                        // queryAgreementsFromArweave imported statically
                        const all = await queryAgreementsFromArweave({ status: 'Proposed', network: require('./kv_net').KV_NET });
                        const match = all.find((a: any) => (a.agreementId || a.agreement_id) === manualAgrId);
                        if (match) {
                          console.log('[Neighbor] Manual lookup found:', manualAgrId);
                          setManualLookupResult(match);
                        } else {
                          // Try direct Arweave fetch if ID looks like a TX ID (43 chars, no AGR_ prefix)
                          if (!manualAgrId.startsWith('AGR_') && manualAgrId.length > 30) {
                            try {
                              const resp = await fetch('https://arweave.net/' + manualAgrId);
                              const data = await resp.json();
                              if (data && data.agreementId) {
                                console.log('[Neighbor] Direct Arweave fetch found:', data.agreementId);
                                setManualLookupResult(data);
                                setInboxLoading(false);
                                return;
                              }
                            } catch {}
                          }
                          // RECEIPT-LOOKUP: not an open proposal — check for a terminal inscription (completed trade)
                          try {
                            const _tq = '{ transactions(first: 1, tags: [{ name: "KV-AgreementId", values: ["' + manualAgrId + '"] }, { name: "KV-Status", values: ["Released","Refund","Reclaimed","Deadlocked"] }], sort: HEIGHT_DESC) { edges { node { id tags { name value } } } } }';
                            const _tr = await fetch('https://arweave.net/graphql', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: _tq }) });
                            const _tj = _tr.ok ? await _tr.json() : null;
                            const _tn = _tj?.data?.transactions?.edges?.[0]?.node || null;
                            if (_tn) {
                              const _tm = {}; (_tn.tags || []).forEach((t) => { _tm[t.name] = t.value; });
                              setManualLookupResult({ agreementId: manualAgrId, _terminal: true, _status: _tm['KV-Status'] || 'Complete', _receiptTx: _tn.id, pubkey: _tm['KV-Pubkey'] || '', counterpartyPubkey: _tm['KV-Counterparty'] || '', description: _tm['KV-Description'] || '', frostAddress: _tm['KV-FrostAddress'] || '', network: _tm['KV-Network'] || 'testnet-10', buyerAmountSompi: parseInt(_tm['KV-BuyerAmount'] || '0'), sellerAmountSompi: parseInt(_tm['KV-SellerAmount'] || '0'), amount_sompi: parseInt(_tm['KV-Amount'] || '0') });
                              console.log('[Receipt] Terminal inscription:', _tm['KV-Status'], (_tn.id || '').slice(0, 16));
                              setInboxLoading(false); return;
                            }
                          } catch (e) { console.warn('[Receipt] Terminal lookup failed:', e); }
                          Alert.alert('Not Found', 'No open proposal or completed record for that ID on Arweave. It may still be indexing — try again in 1-2 minutes.');
                        }
                      } catch (e) { Alert.alert('Error', String(e)); }
                      setInboxLoading(false);
                    }}
                    disabled={inboxLoading || !manualAgrId}
                    style={{ backgroundColor: inboxLoading ? '#ccc' : '#4f46e5', borderRadius: 8, padding: 10, alignItems: 'center' }}
                  >
                    <Text style={{ color: '#FFF', fontSize: rs.font(12), fontWeight: '600' }}>
                      {inboxLoading ? 'Searching Arweave...' : 'Look Up Agreement'}
                    </Text>
                  </TouchableOpacity>
                </View>
                <Text style={{ fontSize: rs.font(10), color: '#78716c', textAlign: 'center', marginBottom: 8 }}>— or browse inbox below —</Text>
                <TouchableOpacity
                  onPress={loadInbox}
                  style={{ backgroundColor: '#F5F3FF', borderRadius: 8, padding: 10, marginBottom: 12, alignItems: 'center' }}
                >
                  <Text style={{ color: '#6D28D9', fontSize: rs.font(12), fontWeight: '600' }}>
                    {inboxLoading ? 'Loading...' : 'Refresh Inbox'}
                  </Text>
                </TouchableOpacity>
                </>)}

                {false && inboxAgreements.length > 0 && (
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
                    {[{k:'recent',l:'Recent'},{k:'buyerHigh',l:'Buyer ↑'},{k:'sellerLow',l:'Seller ↓'},{k:'name',l:'Name'}].map(s => (
                      <TouchableOpacity key={s.k} onPress={() => setInboxSort(s.k as any)} style={{ backgroundColor: inboxSort === s.k ? '#4f46e5' : '#e5e7eb', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 5 }}>
                        <Text style={{ fontSize: 10, color: inboxSort === s.k ? '#fff' : '#374151', fontWeight: inboxSort === s.k ? 'bold' : 'normal' }}>{s.l}</Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                )}

                {/* INBOX-NOTICE: honest discovery-only framing */}
                <View style={{ backgroundColor: '#f8fafc', borderColor: '#e2e8f0', borderWidth: 1, borderRadius: 8, padding: 10, marginBottom: 10 }}>
                  <Text style={{ fontSize: rs.font(10), color: '#64748b', lineHeight: rs.font(14) }}>
                    Discovery view. The list below is this device's own record of your agreements. To act on one, tap it to resume, or paste its original proposal. The pasted proposal is the source of truth - the list is for finding and reopening, not for driving the deal.
                  </Text>
                </View>
                {/* LOCAL-TABS: source of truth is local_agreements. Arweave inbox still runs in background. */}
                <View style={{ flexDirection: 'row', gap: 6, marginBottom: 8, alignItems: 'center' }}>
                  {[{k:'active',l:'Active'},{k:'buyer',l:'Buyer'},{k:'seller',l:'Seller'}].map(t => (
                    <TouchableOpacity key={t.k} onPress={() => setActiveTab(t.k as any)} style={{ backgroundColor: activeTab === t.k ? '#4f46e5' : '#e5e7eb', borderRadius: 8, paddingHorizontal: 14, paddingVertical: 6 }}>
                      <Text style={{ fontSize: 11, color: activeTab === t.k ? '#fff' : '#374151', fontWeight: activeTab === t.k ? 'bold' : 'normal' }}>{t.l}</Text>
                    </TouchableOpacity>
                  ))}
                  <TouchableOpacity onPress={loadLocalList} style={{ marginLeft: 'auto', paddingHorizontal: 8, paddingVertical: 6 }}>
                    <Text style={{ fontSize: 11, color: '#4f46e5', fontWeight: '600' }}>{localLoading ? '...' : 'Refresh'}</Text>
                  </TouchableOpacity>
                </View>
                {(() => {
                  const _f = localList.filter(r => activeTab === 'active' ? true : r.role === activeTab);
                  if (_f.length === 0) return (<View style={{ backgroundColor: '#f5f5f4', borderRadius: 8, padding: 16, alignItems: 'center', marginBottom: 8 }}><Text style={{ color: '#78716c', fontSize: rs.font(11) }}>{localLoading ? 'Loading...' : 'No ' + (activeTab === 'active' ? 'active' : activeTab) + ' agreements'}</Text></View>);
                  return _f.map((r: any, i: number) => (
                    <View key={r.agrId + i} style={{ marginBottom: 8 }}>
                    <TouchableOpacity onPress={() => kvContinueDeal(r)} style={{ backgroundColor: '#fff', borderWidth: 1, borderColor: '#c7d2fe', borderRadius: 12, padding: 12 }}>{/* KV_DEAL_UI: reliable route */}
                      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                        <Text style={{ fontSize: rs.font(12), fontWeight: 'bold', color: '#3730a3', flex: 1 }} numberOfLines={1}>{r.description}</Text>
                        <View style={{ backgroundColor: r.role === 'buyer' ? '#dcfce7' : '#dbeafe', borderRadius: 8, paddingHorizontal: 8, paddingVertical: 2, marginLeft: 6 }}>
                          <Text style={{ fontSize: rs.font(9), fontWeight: 'bold', color: r.role === 'buyer' ? '#166534' : '#1e40af' }}>{r.role.toUpperCase()}</Text>
                        </View>
                      </View>
                      <Text style={{ fontSize: rs.font(10), color: '#6366f1', marginTop: 4 }}>{String(r.phase).replace(/_/g, ' ')} - {(r.balanceKas || 0).toFixed(2)} KAS in the agreement</Text>
                      <Text style={{ fontSize: rs.font(9), color: '#78716c', marginTop: 2 }}>{r.agrId}  -  buyer {r.buyerKas} / seller {r.sellerKas} KAS</Text>
                    </TouchableOpacity>
                      <TouchableOpacity onPress={() => loadDossier(r.agrId)} style={{ marginTop: 4, backgroundColor: '#f1f5f9', borderRadius: 8, paddingVertical: 6, alignItems: 'center' }}>
                        <Text style={{ fontSize: rs.font(10), color: '#4f46e5', fontWeight: 'bold' }}>📄 Payloads</Text>
                      </TouchableOpacity>
                      <TouchableOpacity onPress={() => setShipAgrId(r.agrId)} style={{ marginTop: 4, backgroundColor: '#f0f9ff', borderRadius: 8, paddingVertical: 6, alignItems: 'center' }}>
                        <Text style={{ fontSize: rs.font(10), color: '#0369a1', fontWeight: 'bold' }}>📦 Shipping</Text>
                      </TouchableOpacity>
                    </View>
                  ));
                })()}
                {/* PASTE BUYER PROPOSAL */}
                <View style={{ backgroundColor: "#f0f9ff", borderRadius: 8, padding: 12, marginBottom: 10, borderWidth: 1, borderColor: "#93c5fd" }}>
                  <Text style={{ fontSize: 12, fontWeight: "bold", color: "#1e40af", marginBottom: 6 }}>Paste Buyer Proposal</Text>
                  <TextInput
                    style={{ backgroundColor: "#fff", borderWidth: 1, borderColor: "#93c5fd", borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, fontSize: 11, fontFamily: "monospace", color: "#1c1917", minHeight: 40 }}
                    placeholder="Paste KV|AGR_...|buyerAddr|... or AGR_ID here"
                    placeholderTextColor="#a8a29e"
                    multiline
                    onChangeText={async (txt) => {
                      const v = kvDropTitle(txt).trim();
                      setKvPasteNote(v.length > 20 ? '⏳ Got it - reading what you pasted…' : '');
                      // Check if KV proposal format
                      // Universal: detect what was pasted
                      // KV-STEP ROUTER: headered ceremony payloads route themselves. Stage-only.
                          const _rt = (v || '').trim();
                          if (_rt.startsWith('KV-STEP-')) {
                            const _rnl = _rt.indexOf('\n');
                            const _rhdr = _rnl >= 0 ? _rt.slice(0, _rnl) : _rt;
                            const _rbody = _rnl >= 0 ? _rt.slice(_rnl + 1).trim() : '';
                            const _rm = _rhdr.match(/^KV-STEP-(\d+)-([A-Z]+)\|(.+)$/);
                            if (_rm && _rbody) {
                              const _rkind = _rm[2]; const _rhAgr = _rm[3].trim();
                              const _rcur = contract.agreementId || '';
                              if (!_rcur) { Alert.alert('No Agreement Open', 'This payload belongs to ' + _rhAgr + '. Open that agreement first (Active tab or Resume), then paste again.'); return; }
                              if (_rhAgr && _rhAgr !== _rcur) { Alert.alert('Different Agreement', 'This payload is for ' + _rhAgr + ' but ' + _rcur + ' is open. Switch via the Active tab, then paste again.'); return; }
                              if (!(await kvPasteGuard(_rkind))) return; // KV_PASTE_GUARD
                              if (_rkind === 'TEMPLATES') { recordPayload((_rhAgr || contract.agreementId || ''), 'templates', _rbody, 'in').catch(()=>{}); setStagedCosign(_rbody); if (!role) setRole('buyer'); setStep(3); Alert.alert('Routed', 'Seller\'s safety net is in the AMBER box. Review it and tap Approve when ready.'); return; }
                              if (_rkind === 'COSIG') { recordPayload((_rhAgr || contract.agreementId || ''), 'cosig', _rbody, 'in').catch(()=>{}); setStagedSig(_rbody); if (!role) setRole('seller'); setStep(3); Alert.alert('Routed', 'Buyer\'s approval is in the GREEN box. Review and tap Sign & Fund when ready.'); return; }
                              if (_rkind === 'TEMPLATE') { if (!role) setRole('seller'); setStep(5); try { await Clipboard.setStringAsync(_rbody); } catch {} Alert.alert('Routed', 'Buyer template is on your clipboard. Paste it into the template box to sign.'); return; }
                              if (_rkind === 'RESPONSE') { recordPayload((_rhAgr || contract.agreementId || ''), 'response', _rbody, 'in').catch(()=>{}); setSellerResponseB64(_rbody); if (!role) setRole('buyer'); setStep(5); Alert.alert('Routed', 'Seller response staged. Tap Process Seller Response when ready.'); return; }
                              console.warn('[Router] Unknown KV-STEP kind:', _rkind, '- falling through');
                            }
                          }
                          const clipData = parseClipboard(v);
                      if (clipData.sig && clipData.sig.length >= 128) {
                        // This is a release key, not a proposal
                        if (clipData.buyerR && clipData.buyerR.length >= 60) { await AsyncStorage.setItem("kv_manual_counterparty_r_" + (contract.agreementId || ""), clipData.buyerR); }
                        const sigWithTmpl = (clipData.sig || "") + (clipData.template ? "|" + clipData.template : "");
                        setContract(prev => ({ ...prev, partialReleaseTx: sigWithTmpl }));
                        Alert.alert("Release Key Detected", "Buyer release info saved. Go to Release Funds to complete.");
                        return;
                      }
                      if (v.indexOf("KV|") < 0) setKvPasteNote(''); // not a proposal - the other routes show their own pop-ups
                      const kvStart = v.indexOf("KV|"); if (kvStart >= 0) {
                        kvBusyMsg.current = 'Reading the proposal, checking both people on the Kaspa chain and setting up the agreement…'; setIsLoading(true); // KV_BUSY: buyer-proposal paste wait card
                        try {
                          const { parseProposal } = require("./kv_proposal");
                          const kvClean = v.substring(kvStart).split("\n")[0].replace(/\s*Sent from my iPhone.*$/i, "").trim(); const parsed = parseProposal(kvClean);
                          if (parsed && parsed.valid === false) {
                            console.warn("[Seller-Paste] REJECTED:", parsed.error);
                            Alert.alert("Proposal Rejected", parsed.error || "Signature invalid \u2014 do not proceed.");
                          } else if (parsed) {
                            console.log("[Seller-Paste] Parsed KV proposal:", parsed.agrId, parsed.description);
                            { /* PASTE-RESUME-GUARD: an agrId already held on this device NEVER re-enters the accept ceremony - it resumes at its true phase. */
                              const _laMod = await import("./local_agreements");
                              const _exRec = await _laMod.getAgreement(parsed.agrId);
                              if (_exRec && _exRec.step && _exRec.step !== "proposed") {
                                const _exPh = await _laMod.derivePhase(parsed.agrId);
                                const _exRoute = _laMod.routeForPhase(_exPh.phase);
                                console.log("[Paste-Resume] existing agreement", parsed.agrId, "step:", _exRec.step, "phase:", _exPh.phase, "route:", _exRoute);
                                if (_exRoute === "release") { setContract({ agreementId: parsed.agrId, multisigAddress: _exPh.frostAddress, frostData: { address: _exPh.frostAddress, network: parsed.network || "testnet-10", frostCounter: parsed.frostCounter }, itemPriceKas: _exPh.buyerKas, sellerCommitmentKas: _exPh.sellerKas } as any); setStep(5); Alert.alert("Resumed at Release", "You already hold this agreement. Agreement: " + _exPh.balanceKas.toFixed(2) + " KAS."); return; }
                                if (_exRoute === "done") { Alert.alert("Already Complete", "This agreement is finished."); return; }
                                setStep(_exRoute === 'inbox' || _exRoute === 'poll' ? 3 : 4); /* INBOX-ROUTE-FIX */ Alert.alert('Resuming - ' + _exPh.phase.replace('_',' '), nextActionMsg(_exPh.phase, (_exRec.origin === 'mine' ? 'buyer' : (_exRec.role || 'seller'))) /* ROLE-BY-PUBKEY: origin 'mine'=I authored=buyer; else stored role */); return;
                              }
                            }
      const _pkMine = ((await SecureStore.getItemAsync('kv_public_key')) || '').replace(/^0[23]/, ''); const _pkBuyer = String(parsed.buyerPubkey || '').replace(/^0[23]/, ''); const _rolePaste = (_pkMine && _pkBuyer === _pkMine) ? 'buyer' : 'seller'; console.log('[Paste-Role] derived:', _rolePaste);
      laUpsert({ agrId: parsed.agrId, role: _rolePaste as any, origin: _rolePaste === 'buyer' ? 'mine' : 'given', buyerPubkey: parsed.buyerPubkey, sellerPubkey: parsed.sellerPubkey, buyerAmountSompi: String(parsed.buyerAmountSompi ?? ''), sellerAmountSompi: String(parsed.sellerAmountSompi ?? ''), frostCounter: parsed.frostCounter, timeoutN: parsed.timeoutN, network: parsed.network, description: parsed.description, verificationCode: parsed.verificationCode, buyerR: parsed.buyerR, proposalBody: kvClean /* KV_DEAL_UI: seller keeps the proposal too, so Continue can use the reliable resume */ }).catch(() => {});
                            console.log("[Seller-Paste-DEBUG] parsed.frostCounter:", parsed.frostCounter, "parsed keys:", Object.keys(parsed).join(","));
                          pastedTypeRef.current = (parsed as any).agreementType === "simple" ? "simple" : ((parsed as any).agreementType === "trade" ? "trade" : null); console.log("[Type-Field] pasted agreementType:", pastedTypeRef.current);
                            let _kvScanLine = '';
                            try {
                              const _cpPk = String((_rolePaste === 'buyer' ? parsed.sellerPubkey : parsed.buyerPubkey) || '');
                              if (_cpPk) {
                                const _sc = await (await import('./counterparty_scan')).scanCounterparty(_cpPk, String(parsed.network || 'testnet-10'), 15);
                                const _snl = require('./snail_rule').trustFromStats({ successes: (_sc as any).effSettled ?? _sc.settled, deadlocks: _sc.deadlocked }); // KV_SNAIL_BADGE + KV_TRUST_WEIGHT
                                _kvScanLine = _sc.total > 0
                                  ? (_snl.snail ? '\n\n🐌 SLOW LANE - only ' + Math.round(_snl.pComplete * 100) + '% of their deals finished. Be careful.' : '') + '\n\nOn-chain history\n' + _sc.settled + ' settled, ' + (_sc.deadlocked + _sc.open) + ' unresolved of ' + _sc.total + (_sc.truncated ? '+' : '') + '\nTraded with ' + _sc.distinctCounterparties + ' distinct part' + (_sc.distinctCounterparties === 1 ? 'y' : 'ies')
                                  : '\n\nOn-chain history: none found';
                              }
                            } catch (_qe) { console.warn('[Scan] pre-trade lookup failed:', _qe); _kvScanLine = '\n\nOn-chain history: unavailable'; }
                            Alert.alert("Proposal Found", require("./kv_scam_check").kvScamWarningText(String(parsed.description || "")) + "Item: " + (parsed.description || "N/A") + "\nAmount: " + (Number(parsed.buyerAmountSompi || 0)/1e8) + " KAS\nCode: " + (parsed.verificationCode || "") + _kvScanLine, [
                              { text: "Cancel", style: "cancel" },
                              { text: "Accept", onPress: () => {
                                // Find matching agreement in inbox or create from parsed data
                                const match = inboxAgreements.find(a => (a.agreementId || a.agreement_id) === parsed.agrId);
                                if (match) { handleAcceptFromInbox(match); }
                                else {
                                  // Direct accept from clipboard data
                                  const fakeAgr = { agreementId: parsed.agrId, agreement_id: parsed.agrId, pubkey: parsed.buyerPubkey || "", counterpartyPubkey: parsed.sellerPubkey || "", amount_sompi: Number(parsed.buyerAmountSompi || 0) + Number(parsed.sellerAmountSompi || 0), buyerAmountSompi: Number(parsed.buyerAmountSompi || 0), sellerAmountSompi: Number(parsed.sellerAmountSompi || 0), description: parsed.description || "", network: parsed.network || "testnet-10", status: "Proposed", partyA: { pubkey: parsed.buyerPubkey || "", amount_sompi: Number(parsed.buyerAmountSompi || 0) + Number(parsed.sellerAmountSompi || 0) } , frostCounter: parsed.frostCounter, timeoutN: Number(parsed.timeoutN || 0), escrowForm: parsed.escrowForm, dealKey: (parsed as any).dealKey || '' };
                                  handleAcceptFromInbox(fakeAgr);
                                }
                              }}
                            ]);
                          }
                        } catch(e) { console.warn("[Seller-Paste] Parse failed:", e); setKvPasteNote('⚠ Could not read that. Copy the whole proposal from the buyer (it starts with KV|) and paste again.'); } finally { setIsLoading(false); setKvPasteNote((n) => (n.startsWith('⏳') ? '✓ Done - check the pop-up above to accept or decline.' : n)); }
                      } else if (v.startsWith("AGR_") && v.length >= 10) {
                        // Direct AGR ID entry (existing flow)
                        console.log("[Seller-Paste] AGR ID entered:", v);
                      }
                    }}
                    autoCapitalize="none"
                    autoCorrect={false}
                  />
                  {kvPasteNote ? (
                    <View style={{ marginTop: 8, backgroundColor: kvPasteNote.startsWith('⚠') ? '#fef2f2' : kvPasteNote.startsWith('✓') ? '#f0fdf4' : '#eef2ff', borderRadius: 10, padding: 10, flexDirection: 'row', alignItems: 'center' }}>
                      {kvPasteNote.startsWith('⏳') ? <ActivityIndicator size="small" color="#4f46e5" style={{ marginRight: 8 }} /> : null}
                      <Text style={{ flex: 1, fontSize: 13, color: kvPasteNote.startsWith('⚠') ? '#991b1b' : kvPasteNote.startsWith('✓') ? '#166534' : '#3730a3' }}>{kvPasteNote}</Text>
                    </View>
                  ) : null}
                </View>
                {false && inboxAgreements.length === 0 && !inboxLoading && ( /* KV_DEAL_UI: inbox list is off, so its empty message is too */
                  <View style={{ backgroundColor: '#F5F5F4', borderRadius: 8, padding: 20, alignItems: 'center' }}>
                    <Text style={{ color: '#78716C', fontSize: rs.font(12) }}>No pending proposals</Text>
                    <Text style={{ color: '#A8A29E', fontSize: rs.font(10), marginTop: 4 }}>Ask your counterparty to create an agreement first</Text>
                  </View>
                )}

                {false && [...inboxAgreements].sort((a, b) => {
                  const aBA = Number(a.buyerAmountSompi || a.partyA?.amount_sompi || a.amount_sompi || 0);
                  const bBA = Number(b.buyerAmountSompi || b.partyA?.amount_sompi || b.amount_sompi || 0);
                  const aSA = Number(a.sellerAmountSompi || 0);
                  const bSA = Number(b.sellerAmountSompi || 0);
                  if (inboxSort === 'buyerHigh') return bBA - aBA;
                  if (inboxSort === 'sellerLow') return aSA - bSA;
                  if (inboxSort === 'name') return (a.description || '').localeCompare(b.description || '');
                  return (b._score || b.created_at || 0) - (a._score || a.created_at || 0);
                }).map((agr: any, idx: number) => (
                  <View key={idx} style={{ backgroundColor: '#FFFBEB', borderWidth: 1, borderColor: '#F59E0B', borderRadius: 12, padding: 14, marginBottom: 10 }}>
                    {agr._local && agr._verified === false && (<Text style={{ fontSize: rs.font(10), fontWeight: 'bold', color: '#DC2626', marginBottom: 4 }}>⚠ Unverified — stored proposal signature did not check out. Do not accept; ask for a fresh proposal.</Text>)}
                    <Text style={{ fontSize: rs.font(13), fontWeight: 'bold', color: '#92400E' }}>
                      {agr.description || 'Agreement ' + (agr.agreementId || agr.agreement_id || '').slice(0, 8)}
                    </Text>
                    <Text style={{ fontSize: rs.font(11), color: '#B45309', marginTop: 4 }}>
                      From: {(agr.partyA?.pubkey || agr.party_a?.pubkey || '').slice(0, 16)}...
                    </Text>
                    <Text style={{ fontSize: rs.font(11), color: '#B45309', marginTop: 2 }}>
                      Amount: {((agr.partyA?.amount_sompi || agr.party_a?.amount_sompi || 0) / 1e8).toFixed(2)} KASPA
                    </Text>
                    <Text style={{ fontSize: rs.font(10), color: '#D97706', marginTop: 2 }}>
                      Status: {agr.status} • Network: {agr.network || 'testnet-10'}
                    </Text>
                    <TouchableOpacity
                      onPress={() => handleAcceptFromInbox(agr)}
                      disabled={!!acceptingId}
                      style={{ backgroundColor: acceptingId === (agr.agreementId || agr.agreement_id) ? '#888' : !!acceptingId ? '#ccc' : '#059669', borderRadius: 8, padding: 10, marginTop: 10, alignItems: 'center' }}
                    >
                      {acceptingId === (agr.agreementId || agr.agreement_id) ? (
                        <ActivityIndicator color='#FFF' size='small' />
                      ) : (
                        <Text style={{ color: '#FFF', fontSize: rs.font(12), fontWeight: 'bold' }}>Accept Agreement</Text>
                      )}
                    </TouchableOpacity>
                    <TouchableOpacity
                      onPress={() => { setInboxAgreements(prev => prev.filter(a => (a.agreementId || a.agreement_id) !== (agr.agreementId || agr.agreement_id))); }}
                      style={{ backgroundColor: '#DC2626', borderRadius: 8, padding: 8, marginTop: 6, alignItems: 'center' }}
                    >
                      <Text style={{ color: '#fff', fontSize: 11 }}>Dismiss</Text>
                    </TouchableOpacity>
                  </View>
                ))}
              </View>
            )}

            {/* KV_SNAIL_NEW_AGREEMENT: only STARTING a new agreement waits in the slow lane.
                Resume, settle, release, refund, cancel and sends are never delayed. */}
            {step === 1 && agreementType && agreementType !== 'join' && (() => {
              const _sr = require('./snail_rule'); const _w = _sr.snailGateRemaining('agreement_new');
              if (_w <= 0) return null;
              const { SnailModeScreen } = require('./SnailModeScreen'); const _t = _sr.getTrust();
              return <SnailModeScreen key="snail-agreement-new" reason={_t.reason} delayMs={_w} xp={_t.xp} pComplete={_t.pComplete} deadlocks={_t.deadlocks}
                onDelayComplete={() => { _sr.snailMarkPassed('agreement_new'); setKvNaTick((n: number) => n + 1); }}
                onBack={() => setAgreementType(null)} />;
            })()}
            {step === 1 && agreementType && agreementType !== 'join' && require('./snail_rule').snailGateRemaining('agreement_new') <= 0 && (
              <View>
                <TouchableOpacity onPress={() => setAgreementType(null)} style={{ marginBottom: 8 }}>
                  <Text style={{ color: COLORS.stone400, fontSize: rs.font(11) }}>{'< Change agreement type'}</Text>
                </TouchableOpacity>
                {agreementType === 'simple' && (
                  <View style={{ backgroundColor: COLORS.green50, borderRadius: 8, padding: 12, marginBottom: 12 }}>
                    <Text style={{ fontSize: rs.font(12), fontWeight: 'bold', color: COLORS.green800 }}>Collateral Agreement</Text>
                    <Text style={{ fontSize: rs.font(10), color: COLORS.green600 }}>Both parties lock equal amount. Released when both agree terms are met.</Text>
                  </View>
                )}
                <InfoBox title="How FROST 2-of-2 Works" variant="info" icon={<Shield size={rs.s(16)} color={COLORS.indigo600} />}>
                  <View style={styles.stepList}>
                    <View style={styles.stepItem}>
                      <View style={styles.stepCircle}>
                        <Text style={styles.stepCircleText}>1</Text>
                      </View>
                      <View style={styles.stepInfo}>
                        <Text style={styles.stepItemTitle}>Both Lock Funds</Text>
                        <Text style={styles.stepItemDesc}>Buyer locks agreed amount • Seller locks commitment</Text>
                        <Text style={styles.stepItemNote}>Funds go to FROST 2-of-2 address - requires both signatures</Text>
                      </View>
                    </View>
                    <View style={styles.stepItem}>
                      <View style={styles.stepCircle}>
                        <Text style={styles.stepCircleText}>2</Text>
                      </View>
                      <View style={styles.stepInfo}>
                        <Text style={styles.stepItemTitle}>Exchange Happens</Text>
                        <Text style={styles.stepItemDesc}>Seller delivers item • Buyer inspects</Text>
                      </View>
                    </View>
                    <View style={styles.stepItem}>
                      <View style={[styles.stepCircle, { backgroundColor: COLORS.green600 }]}>
                        <Text style={styles.stepCircleText}>3</Text>
                      </View>
                      <View style={styles.stepInfo}>
                        <Text style={[styles.stepItemTitle, { color: COLORS.green800 }]}>Buyer Confirms Delivery</Text>
                        <Text style={[styles.stepItemDesc, { color: COLORS.green600 }]}>Both sign release • Payment transfers to seller</Text>
                      </View>
                    </View>
                  </View>
                </InfoBox>
                
                <InfoBox title="⚠️ If There's a Problem" variant="warning">
                  <View style={styles.outcomeList}>
                    <View style={styles.outcomeItem}>
                      <Text style={styles.outcomeCheck}>✓</Text>
                      <Text style={styles.outcomeText}>
                        <Text style={{ fontWeight: 'bold' }}>Both agree to cancel:</Text> Both sign refund → No payment
                      </Text>
                    </View>
                    <View style={styles.outcomeItem}>
                      <Text style={styles.outcomeWait}>⏳</Text>
                      <Text style={styles.outcomeText}>
                        <Text style={{ fontWeight: 'bold' }}>Disagreement:</Text> Funds stay locked until both agree
                      </Text>
                    </View>
                  </View>
                  <Text style={styles.outcomeNote}>No arbitration — FROST 2-of-2 requires mutual agreement.</Text>
                </InfoBox>
                
                <View style={styles.formSection}>
                  <Text style={styles.formTitle}>Create Contract</Text>
                  
                  <View style={styles.inputGroup}>
                    <Text style={styles.inputLabel}>{agreementType === 'simple' ? 'Agreement Description' : 'Item Description'}</Text>
                    <TextInput
                      style={styles.input}
                      value={contract.itemDescription}
                      onChangeText={(text) => { const err = validateContentText(text); if (err) { Alert.alert("Blocked", err); return; } setContract(p => ({ ...p, itemDescription: text })); }}
                      placeholder="e.g., Vintage Watch, iPhone 15, etc."
                      placeholderTextColor={COLORS.stone400}
                    />
                  </View>
                  
                  <View style={styles.inputRow}>
                    <View style={[styles.inputGroup, { flex: 1 }]}>
                      <Text style={styles.inputLabel}>{agreementType === 'simple' ? 'Party A Collateral (KASPA)' : 'Agreed Amount (KASPA)'}</Text>
                      <TextInput
                        style={[styles.input, { borderColor: COLORS.green200 }]}
                        value={(usdMode && agreementType !== 'simple') ? String(_usdLockKas || 0) : contract.itemPriceKas.toString()}
                        editable={!(usdMode && agreementType !== 'simple')}
                        onChangeText={(text) => setContract(p => ({ ...p, itemPriceKas: parseInt(text) || 0 }))}
                        keyboardType="numeric"
                        placeholder="0"
                      />
                      <Text style={styles.inputNote}>Buyer locks this</Text>
                    </View>
                    <View style={[styles.inputGroup, { flex: 1 }]}>
                      <Text style={styles.inputLabel}>{agreementType === 'simple' ? 'Party B Collateral (KASPA)' : 'Seller Commitment (KASPA)'}</Text>
                      <TextInput
                        style={[styles.input, { borderColor: COLORS.blue200 }]}
                        value={contract.sellerCommitmentKas.toString()}
                        onChangeText={(text) => setContract(p => ({ ...p, sellerCommitmentKas: parseInt(text) || 0 }))}
                        keyboardType="numeric"
                        placeholder="0"
                      />
                      <Text style={styles.inputNote}>Good faith deposit</Text>
                    </View>
                    <View style={[styles.inputGroup, { flex: 1 }]}>
                      <Text style={styles.inputLabel}>Refund Timeout (min)</Text>
                      <TextInput
                        style={[styles.input, { borderColor: COLORS.blue200 }]}
                        value={(contract.timeoutMinutes ?? 5).toString()}
                        onChangeText={(text) => setContract(p => ({ ...p, timeoutMinutes: parseInt(text) || 0 }))}
                        keyboardType="numeric"
                        placeholder="5"
                      />
                      <Text style={styles.inputNote}>Seller reclaim window</Text>
                    </View>
                  </View>
                  
                  {agreementType !== 'simple' ? (
                    <View style={[styles.inputGroup, { borderWidth: 1, borderColor: COLORS.green200, borderRadius: 10, padding: 10 }]}>
                      <TouchableOpacity onPress={() => setUsdMode(!usdMode)} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                        <Text style={styles.inputLabel}>{'\uD83D\uDCB5 Price in USD (paid in KAS)'}</Text>
                        <Text style={{ fontWeight: 'bold', color: usdMode ? COLORS.green800 : COLORS.stone400 }}>{usdMode ? 'ON' : 'OFF'}</Text>
                      </TouchableOpacity>
                      {usdMode ? (
                        <View style={{ marginTop: 8 }}>
                          <TextInput style={[styles.input, { borderColor: COLORS.green200 }]} value={usdPriceStr}
                            onChangeText={(t) => setUsdPriceStr(t.replace(/[^0-9.]/g, ''))} keyboardType="decimal-pad" placeholder="Item price in USD, e.g. 100" placeholderTextColor={COLORS.stone400} />
                          <View style={{ flexDirection: 'row', gap: 6, marginTop: 8 }}>
                            {[10, 20, 25, 30].map((b) => (
                              <TouchableOpacity key={b} onPress={() => setUsdBuf(b)} style={{ flex: 1, paddingVertical: 6, borderRadius: 8, alignItems: 'center', borderWidth: 1, borderColor: _usdBufEff === b ? COLORS.green800 : COLORS.stone400, backgroundColor: _usdBufEff === b ? COLORS.green100 : 'transparent' }}>
                                <Text style={{ fontSize: 12, fontWeight: 'bold', color: _usdBufEff === b ? COLORS.green800 : COLORS.stone400 }}>{'+' + b + '%'}</Text>
                              </TouchableOpacity>
                            ))}
                          </View>
                          <Text style={styles.inputNote}>
                            {_usdLive > 0
                              ? 'KAS now $' + _usdLive.toFixed(6) + ' \u00b7 buffer ' + _usdBufEff + '% (suggested for this timeout) \u00b7 you lock ' + (_usdLockKas || '\u2014') + ' KAS'
                              : 'Waiting for a live KAS price\u2026'}
                          </Text>
                          <Text style={[styles.inputNote, { marginTop: 4 }]}>At release the seller gets exactly this dollar amount in KAS, and the rest of the buffer comes back to you. If KAS drops more than the buffer, the seller gets the whole agreement amount. Max timeout 14 days.</Text>
                        </View>
                      ) : null}
                    </View>
                  ) : null}

                  <View style={styles.inputGroup}>
                    <Text style={styles.inputLabel}>Terms & Conditions</Text>
                    <TextInput
                      style={[styles.input, styles.textArea]}
                      value={contract.stipulations}
                      onChangeText={(text) => setContract(p => ({ ...p, stipulations: text }))}
                      placeholder="Shipping method, condition requirements, timeline..."
                      placeholderTextColor={COLORS.stone400}
                      multiline
                    />
                  </View>
                </View>
                
                <View style={styles.summaryBox}>
                  <Text style={styles.summaryTitle}>Summary</Text>
                  <View style={styles.summaryGrid}>
                    <View style={[styles.summaryItem, { backgroundColor: COLORS.green100 }]}>
                      <Text style={styles.summaryItemLabel}>Buyer Locks:</Text>
                      <Text style={[styles.summaryItemValue, { color: COLORS.green800 }]}>
                        {contract.itemPriceKas} KASPA
                      </Text>
                    </View>
                    <View style={[styles.summaryItem, { backgroundColor: COLORS.blue100 }]}>
                      <Text style={[styles.summaryItemLabel, { color: COLORS.blue600 }]}>Seller Locks:</Text>
                      <Text style={[styles.summaryItemValue, { color: COLORS.blue800 }]}>
                        {contract.sellerCommitmentKas} KASPA
                      </Text>
                    </View>
                  </View>
                </View>
                
                {/* KV_DEAL_UI: the deal in plain words, before anything is signed */}
                {((usdMode && agreementType !== 'simple' ? _usdLockKas : contract.itemPriceKas) > 0) && (
                  <PlainReceipt role={'buyer'} type={agreementType === 'simple' ? 'simple' : 'trade'}
                    priceKas={usdMode && agreementType !== 'simple' ? _usdLockKas : contract.itemPriceKas}
                    depositKas={contract.sellerCommitmentKas || 0} timeoutMinutes={contract.timeoutMinutes ?? 5}
                    usd={usdMode && agreementType !== 'simple' && _usdNum > 0 ? { usd: _usdNum } : null} />
                )}
                <TouchableOpacity
                  style={[styles.primaryBtn, !canProceedFromCreate && styles.primaryBtnDisabled]}
                  onPress={() => {
                    if (!(usdMode && agreementType !== 'simple')) { setRole('buyer'); setStep(3); return; }
                    const U = require('./kv_usd_deal');
                    const base = U.stripUsdTag(contract.itemDescription || '').trim();
                    if (!base) { Alert.alert('Describe the Item', 'A USD-priced deal must name the item being sold.'); return; }
                    if (!(_usdNum > 0)) { Alert.alert('Enter the USD Price', 'Type the item price in dollars.'); return; }
                    if (!(_usdLive > 0)) { Alert.alert('No KAS Price', 'Waiting for a live KAS price - check your connection and try again.'); return; }
                    if ((contract.timeoutMinutes ?? 5) > U.USD_MAX_TIMEOUT_MIN) { Alert.alert('Timeout Too Long', 'USD-priced deals can run at most 14 days (20160 minutes). Shorten the refund timeout or price the deal in KAS.'); return; }
                    const terms = { usd: Math.round(_usdNum * 100) / 100, rate: _usdLive, buf: _usdBufEff };
                    const lock = U.kasToLock(terms.usd, terms.rate, terms.buf);
                    Alert.alert('USD-priced deal',
                      'Item: ' + base + '\nPrice: $' + terms.usd.toFixed(2) + '\nYou lock: ' + lock + ' KAS (price + ' + terms.buf + '% buffer at $' + terms.rate.toFixed(6) + ')\n\nAt release the seller receives $' + terms.usd.toFixed(2) + ' worth of KAS and the rest comes back to you.\n\nIf KAS falls more than ' + terms.buf + '% before release, the seller receives the whole agreement amount - which may be worth less than $' + terms.usd.toFixed(2) + '.\n\nThis is a payment term for this item only.',
                      [{ text: 'Cancel', style: 'cancel' }, { text: 'Continue', onPress: () => {
                        setContract(p => ({ ...p, itemDescription: base + ' ' + U.formatUsdTag(terms), itemPriceKas: lock }));
                        setRole('buyer'); setStep(3);
                      } }]);
                  }}
                  disabled={!canProceedFromCreate && !(usdMode && _usdLockKas > 0 && (contract.itemDescription || '').trim().length > 0)}
                >
                  <Text style={styles.primaryBtnText}>Continue</Text>
                </TouchableOpacity>
              </View>
            )}
            
            {/* Step 2: Role Selection */}
            {step === 2 && (
              <View>
                <View style={styles.contractSummary}>
                  <View style={styles.contractRow}>
                    <Text style={styles.contractLabel}>Item:</Text>
                    <Text style={styles.contractValue}>{contract.itemDescription}</Text>
                  </View>
                  <View style={styles.contractRow}>
                    <Text style={styles.contractLabel}>Agreed Amount:</Text>
                    <Text style={[styles.contractValue, { color: COLORS.green700 }]}>
                      {contract.itemPriceKas} KASPA
                    </Text>
                  </View>
                  <View style={styles.contractRow}>
                    <Text style={styles.contractLabel}>Seller Commitment:</Text>
                    <Text style={[styles.contractValue, { color: COLORS.blue700 }]}>
                      {contract.sellerCommitmentKas} KASPA
                    </Text>
                  </View>
                </View>
                
                <View style={styles.roleGrid}>
                  <TouchableOpacity
                    style={[styles.roleCard, { backgroundColor: COLORS.green50, borderColor: COLORS.green300 }]}
                    onPress={() => { setRole('buyer'); setStep(3); }}
                  >
                    <ShoppingBag size={rs.s(32)} color={COLORS.green600} />
                    <Text style={[styles.roleTitle, { color: COLORS.green800 }]}>I'm Buyer</Text>
                    <Text style={[styles.roleDesc, { color: COLORS.green600 }]}>
                      Lock {contract.itemPriceKas} KASPA
                    </Text>
                  </TouchableOpacity>
                  
                  <TouchableOpacity
                    style={[styles.roleCard, { backgroundColor: COLORS.blue50, borderColor: COLORS.blue300 }]}
                    onPress={() => { setRole('seller'); Alert.alert('Seller Mode', 'As a seller, you accept buyer proposals.\n\nBuyers set the terms — sellers show good faith by locking collateral first.\n\nUse "Join Existing Agreement" below to accept a buyer\'s proposal.', [{ text: 'Browse Proposals', onPress: () => { setStep(1); /* go to inbox/join */ } }, { text: 'OK' }]); }}
                  >
                    <Store size={rs.s(32)} color={COLORS.blue600} />
                    <Text style={[styles.roleTitle, { color: COLORS.blue800 }]}>I'm Seller</Text>
                    <Text style={[styles.roleDesc, { color: COLORS.blue600 }]}>
                      Lock {contract.sellerCommitmentKas} KASPA
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
            )}
            
            {/* Step 3: Lock Funds */}
            {step === 3 && (
              <View>
                {/* DOSSIER-ACCESS: reach this agreement's payloads from inside the ceremony */}
                {contract.agreementId ? (
                  <TouchableOpacity onPress={() => loadDossier(contract.agreementId || '')} style={{ alignSelf: 'flex-end', backgroundColor: '#f1f5f9', borderRadius: 8, paddingVertical: 5, paddingHorizontal: 10, marginBottom: 6 }}>
                    <Text style={{ fontSize: rs.font(10), color: '#4f46e5', fontWeight: 'bold' }}>📄 Payloads</Text>
                  </TouchableOpacity>
                ) : null}
                <PlainReceipt collapsible role={role} type={agreementType === 'simple' ? 'simple' : agreementType === 'trade' ? 'trade' : null}
                  priceKas={contract.itemPriceKas || 0} depositKas={contract.sellerCommitmentKas || 0} timeoutMinutes={contract.timeoutMinutes}
                  usd={(() => { try { const _u = require('./kv_usd_deal').parseUsdTerms(String(contract.itemDescription || '')); return _u ? { usd: Number(_u.usd) } : null; } catch { return null; } })()} />
                {(() => { const { KvDealScanButton } = require('./kv_deal_share'); return <KvDealScanButton onText={async (t: string) => { try { await _KvRealClipboard.setStringAsync(t); } catch {} handleBannerPaste(); }} />; })()}
                <TurnBanner onPaste={handleBannerPaste} phase={sellerLocked && buyerLocked ? 'fully_funded' : sellerLocked ? 'seller_funded' : (role === 'seller' ? 'cosigned' : 'templates_ready')} role={role} />
                <Text style={styles.stepTitle}>Step 1: Lock Collateral (FROST 2-of-2)</Text>
                
                {/* Counterparty Address Input */}
                {!contract.multisigAddress && (
                  <View style={{ marginBottom: 16 }}>
                    {/* SHARE_MY_PUBKEY_BTN */}
                    <TouchableOpacity
                      onPress={async () => {
                        try {
                          let myPub = '';
                          try {
                            const _w = await loadMainWallet();
                            myPub = (await SecureStore.getItemAsync('kv_public_key')) || b2h(secpPub(_w.privKeyHex));
                          } catch (_e) {
                            myPub = (await SecureStore.getItemAsync('kv_public_key')) || (await SecureStore.getItemAsync('kaspa_pubkey')) || '';
                          }
                          if (myPub) {
                            await Clipboard.setStringAsync(myPub);
                            Alert.alert('Copied', 'Your pubkey is copied. Send it to your counterparty so they can build the FROST address.');
                          } else {
                            Alert.alert('Not found', 'Your pubkey is not available yet.');
                          }
                        } catch (e) { console.warn('[SharePubkey] failed:', e); }
                      }}
                      style={{ backgroundColor: COLORS.indigo50, borderWidth: 1, borderColor: COLORS.indigo200, borderRadius: 12, paddingVertical: 10, marginBottom: 10, alignItems: 'center' }}
                    >
                      <Text style={{ fontSize: rs.font(12), fontWeight: 'bold', color: COLORS.indigo600 }}>Share my pubkey</Text>
                    </TouchableOpacity>
                    <Text style={{ fontSize: rs.font(12), fontWeight: 'bold', color: COLORS.stone600, marginBottom: 4 }}>Seller's Response (pubkey)</Text>
                    <TextInput
                      style={{ backgroundColor: COLORS.white, borderWidth: 1, borderColor: COLORS.indigo200, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, fontSize: rs.font(12), color: COLORS.stone800, fontFamily: 'monospace' }}
                      value={counterpartyKaspaAddr}
                      onChangeText={handleSetCounterparty}
                      placeholder="Paste seller's pubkey: 03..."
                      placeholderTextColor={COLORS.stone400}
                      autoCapitalize="none"
                      autoCorrect={false}
                    />
                    <Text style={{ fontSize: rs.font(10), color: COLORS.stone400, marginTop: 4 }}>
                      {counterpartyKaspaAddr.length > 40 ? 'Deriving FROST address...' : "Paste the seller's pubkey (03...), from their response"}
                    </Text>
                  </View>
                )}

                
                {/* Verification Code - MUST confirm before proceeding */}
                {contract.verificationCode && !verificationConfirmed && (
                  <VerificationCodeDisplay
                    code={contract.verificationCode}
                    onConfirmed={() => setVerificationConfirmed(true)}
                  />
                )}
                
                {/* Only show rest after verification confirmed */}
                {(!contract.verificationCode || verificationConfirmed) && (
                  <>
                    {/* Agreement ID + Verification Code — share with counterparty */}
                    {contract.agreementId && (
                      <View style={{ backgroundColor: '#fffbeb', borderRadius: 12, borderWidth: 2, borderColor: '#f59e0b', padding: 16, marginBottom: 16 }}>
                        <Text style={{ fontSize: rs.font(13), fontWeight: 'bold', color: '#92400e', marginBottom: 8 }}>📋 Share with Counterparty</Text>
                        <Text style={{ fontSize: rs.font(10), color: '#b45309', marginBottom: 8 }}>Send these via DM (Instagram, Signal, etc.)</Text>
                        <View style={{ backgroundColor: '#fff', borderRadius: 8, padding: 12, marginBottom: 8 }}>
                          <Text style={{ fontSize: rs.font(10), color: '#78716c', marginBottom: 2 }}>Agreement ID:</Text>
                          <Text selectable style={{ fontSize: rs.font(14), fontFamily: 'monospace', fontWeight: 'bold', color: '#1c1917' }}>{contract.agreementId}</Text>
                          {contract.arweaveTxId ? (
                            <View style={{ marginTop: 6, backgroundColor: '#f0fdf4', borderRadius: 8, padding: 8 }}>
                              <Text style={{ fontSize: rs.font(9), color: '#166534', fontWeight: '600' }}>Arweave TX (fastest lookup):</Text>
                              <Text selectable style={{ fontSize: rs.font(10), fontFamily: 'monospace', color: '#15803d', marginTop: 2 }}>{contract.arweaveTxId}</Text>
                            </View>
                          ) : (
                            <Text style={{ fontSize: rs.font(9), color: '#a8a29e', marginTop: 4 }}>Arweave TX ID loading...</Text>
                          )}
                        </View>
                        {contract.verificationCode && (
                          <View style={{ backgroundColor: '#fff', borderRadius: 8, padding: 12 }}>
                            <Text style={{ fontSize: rs.font(10), color: '#78716c', marginBottom: 2 }}>Verification Code:</Text>
                            <Text selectable style={{ fontSize: rs.font(24), fontFamily: 'monospace', fontWeight: '900', color: '#312e81', letterSpacing: 4, textAlign: 'center' }}>{(contract.verificationCode || '').replace(/(.{4})(?=.)/g, '$1-')}</Text>
                          </View>
                        )}
                        <TouchableOpacity onPress={async () => { 
                          // Generate KV proposal clipboard format
                          const _wallet = await loadMainWallet();
                          const buyerR_saved = await (async () => { try { const s = await SecureStore.getItemAsync('kv_frost_nonce_' + (contract.agreementId || '')); return s ? JSON.parse(s).R_hex || '' : ''; } catch { return ''; } })();
                          /* BODY-IMMUTABLE: a proposal body is generated ONCE. Re-copying must reuse the stored body verbatim - regeneration with a fresh R/counter forks the ceremony under the same agrId. */
                          const _storedRec = await (await import('./local_agreements')).getAgreement(contract.agreementId || '');
                          if (_storedRec && _storedRec.proposalBody && _storedRec.proposalBody.startsWith('KV|')) {
                            Clipboard.setStringAsync(kvTitled('proposal', contract.agreementId || '', '') + 'KasVillage agreement proposal. Open Neighbor Agreement and paste ALL of this into the box titled "Paste Buyer Proposal" (blue). /* PASTE-INSTRUCTIONS */\n\n' + _storedRec.proposalBody);
                            Alert.alert('Copied (unchanged)', 'The ORIGINAL signed proposal was re-copied - identical to what your counterparty already has. Send it via DM; they paste it in the BLUE box.');
                            return;
                          }
                          if (role !== 'buyer') { /* SELLER-RECOPY-GUARD: only the buyer can (re)generate their own signed proposal. A seller-side rebuild fabricates buyer=self / seller=empty and poisons the stored proposalBody. */
                            Alert.alert('Original Proposal Not on This Device', 'Only the buyer can generate the signed proposal. Ask the buyer to re-copy it (their Payloads dossier has it) and DM it to you, then paste it here. Rebuilding it on this device would break the signature.');
                            return;
                          }
                          /* KV_DEAL_KEYS: offer one-time ceremony keys when the seed is active. Token is
                             cached per agreement, so re-copying never burns another chain link. */
                          if (!(await require('./kv_backup_gate').kvBackupGate('send your first proposal'))) return; // KV_BACKUP_GATE
                          let _dkTok = '';
                          try { _dkTok = (await require('./kv_deal_keys').kvDealToken(contract.agreementId || '')) || ''; } catch {}
                          const shareText = generateProposal({
                            dealKey: _dkTok || undefined,
                            agrId: contract.agreementId || '',
                            buyerAddress: myAddress || '',
                            sellerAddress: counterpartyKaspaAddr || '',
                            buyerAmountSompi: Math.floor(contract.itemPriceKas * 1e8),
                            sellerAmountSompi: Math.floor(contract.sellerCommitmentKas * 1e8),
                            network: contract.frostData?.network || 'testnet-10',
                            buyerR: buyerR_saved,
                            verificationCode: contract.verificationCode || '',
                            buyerPubkey: contract.buyerPubkey || '',
                            sellerPubkey: contract.sellerPubkey || '',
                            timeoutN: Math.floor((contract.timeoutMinutes || 5) * DAA_PER_MIN),
                            buyerPrivKeyHex: _wallet?.privKeyHex || '', frostCounter: (contract.frostData ? contract.frostData.frostCounter : undefined) ?? 0,
                            agreementType: (agreementType === 'simple' ? 'simple' : 'trade'), /* TYPE-FIELD: collateral vs trade travels in the signed proposal */
                            escrowForm: (kvIsHashedAddr(contract.multisigAddress || contract.frostData?.address || '') ? 'p2sh' : 'p2pk') as any, /* KV_ESCROW_P2SH */
                            description: (contract.itemDescription || '') + (contract.shippingCenter ? ' - Ship to: ' + contract.shippingCenter : ''),
                          });
                          Clipboard.setStringAsync(kvTitled('proposal', contract.agreementId || '', shareText));
                          laUpsert({ agrId: contract.agreementId || '', role: 'buyer', origin: 'mine', proposalBody: shareText, buyerPubkey: contract.buyerPubkey || '', sellerPubkey: contract.sellerPubkey || '', buyerAmountSompi: String(Math.floor(contract.itemPriceKas * 1e8)), sellerAmountSompi: String(Math.floor(contract.sellerCommitmentKas * 1e8)), timeoutN: Math.floor((contract.timeoutMinutes || 5) * DAA_PER_MIN), network: contract.frostData?.network || 'testnet-10', description: (contract.itemDescription || ''), verificationCode: contract.verificationCode || '', buyerR: buyerR_saved }).catch(() => {}); { const _dp = { title: (contract.itemDescription || contract.agreementId || 'Agreement'), rows: [
  { label: 'Agreement', value: contract.agreementId || '', detail: '' },
  { label: 'Buyer locks', value: contract.itemPriceKas + ' KAS', detail: 'Pays the seller on release' },
  { label: 'Seller locks', value: contract.sellerCommitmentKas + ' KAS', detail: 'Good-faith deposit, returned on completion' },
  { label: 'Refund timeout', value: (contract.timeoutMinutes ?? 5) + ' min', detail: 'Seller reclaim window if buyer never funds' },
  { label: 'Code', value: contract.verificationCode || '', detail: 'Confirm this matches on both phones' },
  { label: 'Network', value: contract.frostData?.network || 'testnet-10', detail: '' },
] }; Alert.alert('Copied — ' + _dp.title, _dp.rows.filter(r => r.value).map(r => r.label + ': ' + r.value + (r.detail ? '\n  ' + r.detail : '')).join('\n\n')); }
                        }} style={{ backgroundColor: '#4f46e5', borderRadius: 8, padding: 10, marginTop: 8, alignItems: 'center' }}>
                          <Text style={{ color: '#fff', fontSize: rs.font(11), fontWeight: '600' }}>Copy All to Clipboard</Text>
                        </TouchableOpacity>
                        <View style={{ backgroundColor: '#fef3c7', borderRadius: 8, padding: 10, marginTop: 10, borderWidth: 1, borderColor: '#f59e0b' }}>
                          <Text style={{ fontSize: rs.font(11), fontWeight: 'bold', color: '#92400e' }}>Shipping Info (if physical)</Text>
                          <Text style={{ fontSize: rs.font(9), color: '#b45309', marginTop: 4 }}>Carrier: FedEx, UPS, DHL, USPS, or other</Text>
                          <Text style={{ fontSize: rs.font(9), color: '#dc2626', fontWeight: 'bold', marginTop: 4 }}>⚠️ NEVER share your home address. Ship to a UPS Store, FedEx Office, USPS Post Office, Amazon Locker, or any carrier service center near you.\n\nBuyer creates a prepaid shipping label (via carrier app/website) and DMs it to seller. Seller prints label and drops off package. No shipping cost in the agreement.</Text>
                        </View>
                        <Text style={{ fontSize: rs.font(9), color: '#d97706', marginTop: 8, textAlign: 'center' }}>Share AGR ID + TX + Code via DM (Instagram, Signal, etc.)</Text>
                      </View>
                    )}
                    <View style={styles.multisigBox}>
                      <Text style={styles.multisigLabel}>🔐 FROST 2-of-2 Address (Kaspa L1)</Text>
                      <View style={styles.multisigAddress}>
                        <Text style={styles.multisigAddressText} numberOfLines={2}>
                          {contract.multisigAddress || 'kaspa:pq...generating...'}
                        </Text>
                      </View>
                      <Text style={styles.multisigNote}>
                        Both parties must sign to release. No third party controls these funds.
                      </Text>
                      {contract.inscriptionTxId && (
                        <Text style={styles.inscriptionNote}>
                          📝 Inscribed: {contract.inscriptionTxId.slice(0, 12)}...
                        </Text>
                      )}
                    </View>
                    
                    {/* 2c: BUYER CO-SIGNS SELLER REFUND */}
                    {role === 'buyer' && contract.multisigAddress && (
                      <View style={{ backgroundColor: '#fffbeb', borderRadius: 12, borderWidth: 2, borderColor: '#f59e0b', padding: 14, marginBottom: 16 }}>
                        <Text style={{ fontSize: rs.font(13), fontWeight: 'bold', color: '#92400e', marginBottom: 4 }}>🟧 BUYER STEP 1 — Approve the Seller's Safety Net</Text>
                        <Text style={{ fontSize: rs.font(10), color: '#b45309', marginBottom: 8 }}>The seller has frozen their collateral but has NOT sent it yet. Paste their safety net to approve it. This only lets them reclaim their own deposit if you never fund, after {contract.timeoutMinutes ?? 5} min. It cannot touch your money.</Text>
                        <KvPasteBtn color={'#d97706'} onText={(t) => setStagedCosign(stripKvHeader(t))} />{/* KV_DEAL_UI */}
                        <TextInput
                          style={{ backgroundColor: '#fff', borderWidth: 1, borderColor: '#f59e0b', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, fontSize: rs.font(11), fontFamily: 'monospace', color: '#1c1917', minHeight: 60 }}
                          placeholder="Paste the seller's safety net here..."
                          placeholderTextColor="#a8a29e"
                          multiline
                          autoCapitalize="none"
                          autoCorrect={false}
                          value={stagedCosign} /* AUTOFILL-VALUE */ onChangeText={(txt) => { const _sv = stripKvHeader(txt); setStagedCosign(_sv); }}
                        />
                        {stagedCosign.length >= 20 && (
                          <TouchableOpacity onPress={async () => { const v = stagedCosign; setStagedCosign('');
                            try {
                              kvBusyMsg.current = 'Checking and signing the approval…'; setIsLoading(true);
                              const _w = await loadMainWallet();
                              if (!_w?.privKeyHex) { Alert.alert('Error', 'Wallet not ready'); setIsLoading(false); return; }
                              const _ppLines = v.trim().split(/\r?\n/).filter(x => x.trim()); const _ppPayload = _ppLines.length ? _ppLines[_ppLines.length - 1] : v; /* PASTE-SANITIZE: instruction headers ride above the payload */ const _pp = _ppPayload.split('|');
                              if (_pp.length < 2 || _pp.length > 4) { Alert.alert('Error', 'Expected two templates (refund|kill). Ask the seller to re-copy.'); setIsLoading(false); return; }
                              // Tagged extras after the two templates:
                              //   PD:<b64 KVHA1>  - KV_PAYOUT_HOME: seller's payout declaration
                              //   DK:<b64 KVDK1>  - KV_DEAL_KEYS: seller's one-time-key token
                              let _dkCer: null | { myPriv: string; myPub: string; cpPub: string } = null;
                              for (const _segRaw of _pp.slice(2)) {
                                const _seg = String(_segRaw || '');
                                if (_seg.startsWith('PD:') || /^[A-Za-z0-9+/=]+$/.test(_seg) && !_seg.startsWith('DK:')) {
                                  try {
                                    const _decl = atob(_seg.startsWith('PD:') ? _seg.slice(3) : _seg);
                                    const _sxp = (contract.sellerPubkey || '').replace(/^0[23]/, '');
                                    const _okD = require('./canonical_agreement_steps').kvPayoutScript(_decl, _sxp);
                                    if (_okD) { await SecureStore.setItemAsync('kv_payout_cp_' + (contract.agreementId || ''), _decl); console.log('[PayoutHome] seller payout accepted:', _okD.address.slice(0, 24)); }
                                    else console.warn('[PayoutHome] seller payout declaration did not verify - ignored (release will pay their classic address)');
                                  } catch (_pe) { console.warn('[PayoutHome] payout segment unreadable - ignored:', _pe); }
                                } else if (_seg.startsWith('DK:')) {
                                  // KV_DEAL_KEYS: the seller answered my one-time key with theirs. Verify it is
                                  // signed by THEIR identity + a valid chain link, then rebuild the escrow from
                                  // the two one-time keys. If anything fails, refuse - never guess about escrow.
                                  try {
                                    const DKM = require('./kv_deal_keys');
                                    try { await require('./kv_id_chain').kvChainWarm(); } catch {}
                                    const _tok = atob(_seg.slice(3));
                                    const _sv = DKM.kvDealTokenVerify(_tok, contract.sellerPubkey || '', contract.agreementId || '');
                                    if (!_sv) { Alert.alert('Deal Key Rejected', "The seller's one-time-key token did not verify against their identity. Do not proceed - ask them to re-copy the templates."); setIsLoading(false); return; }
                                    const _myDk = await DKM.kvDealKey(contract.agreementId || '');
                                    if (!_myDk) { Alert.alert('Seed Needed', 'This deal runs on one-time keys derived from your money seed, but the seed is not active on this phone. Scan your seed card (Receive -> Money seed), then paste again. Nothing was signed.'); setIsLoading(false); return; }
                                    _dkCer = { myPriv: _myDk.privateKeyHex, myPub: _myDk.pubkeyHex, cpPub: _sv.dealPub };
                                    await SecureStore.setItemAsync('kv_dealpubs_' + (contract.agreementId || ''), JSON.stringify({ b: _myDk.pubkeyHex, s: _sv.dealPub }));
                                  } catch (_de) { Alert.alert('Deal Key Error', String((_de as any)?.message || _de) + '\n\nNothing was signed.'); setIsLoading(false); return; }
                                }
                              }
                              const _tmpl = parseTemplate(_pp[0]);
                              const _killT = parseTemplate(_pp[1]);
                              if (!_tmpl || !_killT) { Alert.alert('Error', 'Invalid template format'); setIsLoading(false); return; }
                              // Both must spend the SAME utxo, or the kill would not kill this refund.
                              if (_tmpl.u[0]?.t !== _killT.u[0]?.t) { Alert.alert('Rejected', 'The refund and kill templates spend different UTXOs. Do not proceed.'); setIsLoading(false); return; }
                              const _net = contract.frostData?.network || 'testnet-10';
                              const _api = _net.includes('testnet') ? 'https://api-tn10.kaspa.org' : 'https://api.kaspa.org';
                              const _dag = await fetch(_api + '/info/blockdag');
                              const _now = BigInt((_dag.ok ? await _dag.json() : {})?.virtualDaaScore || 0);
                              if (_now === 0n) { Alert.alert('Error', 'Could not read the current DAA score — cannot check the timeout.'); setIsLoading(false); return; }
                              const _esc = await (async () => { const _pkA = contract.frostData?.aggregatedPubkey || ''; if (_pkA) return escrowScriptForAddress(_pkA.length === 66 ? _pkA.slice(2) : _pkA, contract.multisigAddress || ''); try { const _net = String(contract.frostData?.network || 'testnet-10'); const _base = _net === 'mainnet' ? 'https://api.kaspa.org' : 'https://api-tn10.kaspa.org'; const _uj = await (await fetch(_base + '/addresses/' + (contract.multisigAddress || '') + '/utxos')).json(); const _s0 = Array.isArray(_uj) && _uj[0]?.utxoEntry?.scriptPublicKey?.scriptPublicKey; if (_s0) { console.log('[Esc-Validate] escrow script from chain (resume fallback)'); return String(_s0); } } catch (_fe) { console.warn('[Esc-Validate] chain fallback failed:', _fe); } return p2pkScript(''); })();
                              let _escrow = _esc;
                              if (_dkCer) {
                                // KV_DEAL_KEYS: the real escrow is built from the two ONE-TIME keys. Recompute it
                                // here and adopt it; cosignRefundTemplate still hard-gates the template against it.
                                const _fdDeal = deriveFrostAddressLocal({ pubkeyA: _dkCer.myPub, pubkeyB: _dkCer.cpPub, network: _net as any, agreementId: contract.agreementId || '', frostCounter: contract.frostData?.frostCounter || 0, p2sh: true });
                                _escrow = escrowScriptForAddress((_fdDeal.aggregatedPubkey || '').slice(2), _fdDeal.address);
                                setContract(prev => ({ ...prev, frostData: _fdDeal, multisigAddress: _fdDeal.address, buyerDealPub: _dkCer!.myPub, sellerDealPub: _dkCer!.cpPub } as any));
                                console.log('[DealKeys] escrow rebuilt from one-time keys:', _fdDeal.address.slice(0, 30));
                              }
                              const _N = BigInt(Math.floor((contract.timeoutMinutes || 5) * DAA_PER_MIN));
                              // predictedTxId is the seller's own prediction — the buyer cannot recompute it
                              // (they don't know the seller's UTXO selection). Lying there only breaks the
                              // seller's own reclaim. Everything that protects the BUYER is checked below:
                              // escrow script, sole output to the seller, and lockTime >= now + N.
                              const _res = cosignRefundTemplate({
                                privateKeyHex: _dkCer ? _dkCer.myPriv : _w.privKeyHex,
                                myPubkey: _dkCer ? _dkCer.myPub : (contract.buyerPubkey || ''),
                                funderPubkey: _dkCer ? _dkCer.cpPub : (contract.sellerPubkey || ''),
                                counter: contract.frostData?.frostCounter || 0,
                                template: _tmpl,
                                expected: { predictedTxId: _tmpl.u[0]?.t || '', escrowScript: _escrow, N: _N, currentDAA: _now },
                                funderOutXOnly: contract.sellerPubkey || '', // the refund must pay the seller's IDENTITY, never a throwaway key
                              });
                              if ('error' in _res) {
                                console.warn('[Refund-Cosign] REJECTED:', _res.error);
                                Alert.alert('Refund Rejected', _res.error + '\n\nDo not proceed with this trade.');
                                setIsLoading(false); return;
                              }
                              // The kill tx can only move A from escrow back to escrow, so signing
                              // it costs the buyer nothing — and without it the refund would outlive
                              // their payment.
                              const _killRes = cosignKillTemplate({
                                privateKeyHex: _dkCer ? _dkCer.myPriv : _w.privKeyHex,
                                myPubkey: _dkCer ? _dkCer.myPub : (contract.buyerPubkey || ''),
                                funderPubkey: _dkCer ? _dkCer.cpPub : (contract.sellerPubkey || ''),
                                counter: contract.frostData?.frostCounter || 0,
                                template: _killT,
                                expected: { predictedTxId: _killT.u[0]?.t || '', escrowScript: _escrow },
                              });
                              if ('error' in _killRes) {
                                console.warn('[Kill-Cosign] REJECTED:', _killRes.error);
                                Alert.alert('Cancel Ticket Rejected', _killRes.error + '\n\nDo not proceed with this trade.');
                                setIsLoading(false); return;
                              }
                              try { await Clipboard.setStringAsync(kvTitled('cosig', contract.agreementId || '', 'KV-STEP-3-COSIG|' + (contract.agreementId || '') + '\n' + _res.responseB64 + '|' + _killRes.responseB64)); } catch {}
                              recordPayload((contract.agreementId || ''), 'cosig', _res.responseB64 + '|' + _killRes.responseB64, 'out').catch(()=>{});
                              try { await SecureStore.setItemAsync('kv_paste_cosign_' + (contract.agreementId || ''), v); } catch {} // CAPTURE seller templates
                              console.log('[Refund-Cosign] Signed. lockTime =', _tmpl.lt, 'now =', String(_now), 'N =', String(_N));
                              console.log('[Kill-Cosign] Signed. kills utxo', (_killT.u[0]?.t || '').slice(0, 16) + ':0');
                              Alert.alert('Both Approved', 'Signatures copied. Send them back to the seller — they will fund the agreement, then send you the cancel ticket.');
                            } catch (e) {
                              console.error('[Refund-Cosign] Error:', e);
                              Alert.alert('Error', e instanceof Error ? e.message : 'Approval failed');
                            } finally { setIsLoading(false); }
                          }} style={{ backgroundColor: '#d97706', borderRadius: 8, padding: 12, marginTop: 8, alignItems: 'center' }}>
                            <Text style={{ color: '#fff', fontWeight: 'bold', fontSize: rs.font(13) }}>Looks right — Approve the Safety Net</Text>
                          </TouchableOpacity>
                        )}
                      </View>
                    )}

                    {/* PASTE 4: BUYER STORES THE KILL TX */}
                    {role === 'buyer' && contract.multisigAddress && (
                      <View style={{ backgroundColor: '#eef2ff', borderRadius: 12, borderWidth: 2, borderColor: '#6366f1', padding: 14, marginBottom: 16 }}>
                        <Text style={{ fontSize: rs.font(13), fontWeight: 'bold', color: '#3730a3', marginBottom: 4 }}>🟪 BUYER STEP 2 — Paste the Seller's Cancel Ticket</Text>
                        <Text style={{ fontSize: rs.font(10), color: '#4338ca', marginBottom: 8 }}>Required before your payment goes out. This tx cancels the seller's reclaim the moment you fund — without it they could take their collateral back after {contract.timeoutMinutes ?? 5} min and leave you with nothing.</Text>
                        <KvPasteBtn color={'#6366f1'} onText={(t) => { const _sv = t.trim(); if (_sv.length >= 20 && _sv.indexOf('transaction') >= 0) setStagedKill(_sv); else Alert.alert('Not a cancel ticket', 'That is not the seller\'s cancel ticket. Copy the message titled "cancel ticket" from your DM.'); }} />{/* KV_DEAL_UI */}
                        <TextInput
                          style={{ backgroundColor: '#fff', borderWidth: 1, borderColor: '#a5b4fc', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, fontSize: rs.font(11), fontFamily: 'monospace', color: '#1c1917', minHeight: 60 }}
                          placeholder="Paste the seller's cancel ticket here..."
                          placeholderTextColor="#a8a29e"
                          multiline
                          autoCapitalize="none"
                          autoCorrect={false}
                          onChangeText={(txt) => { const _sv = kvDropTitle(txt || '').trim(); if (_sv.length >= 20 && _sv.indexOf('transaction') >= 0) setStagedKill(_sv); }}
                        />
                        {stagedKill.length >= 20 && (
                          <TouchableOpacity onPress={async () => { const v = stagedKill; setStagedKill('');
                            try {
                              const _kt = JSON.parse(v);
                              const _in = _kt?.transaction?.inputs?.[0];
                              const _out = _kt?.transaction?.outputs?.[0];
                              const _pred = _in?.previousOutpoint?.transactionId || '';
                              if (!_pred || _in?.previousOutpoint?.index !== 0) { Alert.alert('Invalid', 'Cancel ticket does not spend an agreement output at index 0.'); return; }
                              if ((_kt.transaction.inputs || []).length !== 1 || (_kt.transaction.outputs || []).length !== 1) { Alert.alert('Invalid', 'Cancel ticket must have exactly 1 input and 1 output.'); return; }
                              // It must pay back into the escrow, never to a person.
                              const _esc = await (async () => { const _pkA = contract.frostData?.aggregatedPubkey || ''; if (_pkA) return escrowScriptForAddress(_pkA.length === 66 ? _pkA.slice(2) : _pkA, contract.multisigAddress || ''); try { const _net = String(contract.frostData?.network || 'testnet-10'); const _base = _net === 'mainnet' ? 'https://api.kaspa.org' : 'https://api-tn10.kaspa.org'; const _uj = await (await fetch(_base + '/addresses/' + (contract.multisigAddress || '') + '/utxos')).json(); const _s0 = Array.isArray(_uj) && _uj[0]?.utxoEntry?.scriptPublicKey?.scriptPublicKey; if (_s0) { console.log('[Esc-Validate] escrow script from chain (resume fallback)'); return String(_s0); } } catch (_fe) { console.warn('[Esc-Validate] chain fallback failed:', _fe); } return p2pkScript(''); })();
                              const _outScript = _out?.scriptPublicKey?.scriptPublicKey || _out?.scriptPublicKey || '';
                              if (String(_outScript) !== _esc) { Alert.alert('Rejected', 'The cancel ticket does not return the collateral to the agreement. Do not fund.'); return; }
                              if (Number(_kt.transaction.lockTime || 0) !== 0) { Alert.alert('Rejected', 'The cancel ticket has a lockTime — it must be broadcastable immediately.'); return; }
                              await SecureStore.setItemAsync('kv_kill_' + (contract.agreementId || ''), JSON.stringify({ txBody: _kt, predictedTxId: _pred, createdAt: Date.now() }));
                              console.log('[Kill] Stored. Kills utxo', _pred.slice(0, 16) + ':0');
                              recordPayload(contract.agreementId || '', 'kill', v, 'in').catch(() => {});
                              Alert.alert('Cancel Ticket Stored', 'Your payment can now go out. It will be broadcast automatically just before you fund.');
                            } catch (e) {
                              console.warn('[Kill] Store failed:', e);
                              Alert.alert('Error', 'Could not read that cancel ticket.');
                            }
                          }} style={{ backgroundColor: '#4f46e5', borderRadius: 8, padding: 12, marginTop: 8, alignItems: 'center' }}>
                            <Text style={{ color: '#fff', fontWeight: 'bold', fontSize: rs.font(13) }}>Review OK — Store Cancel Ticket</Text>
                          </TouchableOpacity>
                        )}
                      </View>
                    )}

                    {/* 2d: SELLER AGGREGATES REFUND THEN FUNDS */}
                    {role === 'seller' && contract.multisigAddress && (
                      <View style={{ backgroundColor: '#f0fdf4', borderRadius: 12, borderWidth: 2, borderColor: '#22c55e', padding: 14, marginBottom: 16 }}>
                        {/* TEMPLATE-RESEND: stored refund+kill templates re-copyable after resume */}
                  {/* KILL-RESEND: signed kill tx re-copyable after resume */}
                  <TouchableOpacity onPress={async () => { try { const _agr = contract.agreementId || ''; const _kj = await SecureStore.getItemAsync('kv_killsend_' + _agr); if (!_kj) { Alert.alert('No Cancel Ticket Stored', 'The signed kill was never aggregated on this device for this agreement. It is created when you Sign & Fund.'); return; } const _k = JSON.parse(_kj); await Clipboard.setStringAsync(kvTitled('kill', _agr, JSON.stringify(_k.txBody))); recordPayload(_agr, 'kill', JSON.stringify(_k.txBody), 'out').catch(() => {}); Alert.alert('Cancel Ticket Copied', 'Send it to the buyer. They cannot fund without it.'); } catch (e: any) { Alert.alert('Error', e.message); } }} style={{ backgroundColor: '#dc2626', borderRadius: 8, padding: 10, alignItems: 'center', marginBottom: 8 }}>
                    <Text style={{ color: '#fff', fontWeight: 'bold', fontSize: 13 }}>🟪 Copy Cancel Ticket (resend)</Text>
                  </TouchableOpacity>
                  <TouchableOpacity onPress={async () => { try { const _agr = contract.agreementId || ''; const _b64 = await SecureStore.getItemAsync('kv_refund_b64_' + _agr); if (!_b64) { Alert.alert('No Templates Stored', 'Refund/kill templates were never generated on this device for this agreement. They are created when you (seller) accept and freeze collateral.'); return; } const _hdr = 'KV-STEP-2-TEMPLATES|' + _agr + '\nKasVillage safety net (refund + cancel templates). In Agreements, paste ALL of this into the AMBER box, approve it, and send your approval back.\n\n' + _b64; await Clipboard.setStringAsync(kvTitled('templates', _agr, _hdr)); recordPayload(_agr, 'templates', _b64, 'out').catch(() => {}); Alert.alert('Templates Copied', 'Re-copied the stored refund+kill templates. Send to the buyer to co-sign.'); } catch (e: any) { Alert.alert('Error', e.message); } }} style={{ backgroundColor: '#f59e0b', borderRadius: 8, padding: 10, alignItems: 'center', marginBottom: 8 }}>
                    <Text style={{ color: '#fff', fontWeight: 'bold', fontSize: 13 }}>🟧 Copy Safety Net (resend)</Text>
                  </TouchableOpacity>
                  <Text style={{ fontSize: rs.font(13), fontWeight: 'bold', color: '#166534', marginBottom: 4 }}>🟩 SELLER STEP 2 — Paste the Buyer's Approval</Text>
                        <Text style={{ fontSize: rs.font(10), color: '#15803d', marginBottom: 8 }}>Your collateral is frozen but NOT sent. Paste the buyer's approval — your reclaim is stored first, then the collateral goes out.</Text>
                        <KvPasteBtn color={'#16a34a'} onText={(t) => setStagedSig(stripKvHeader(t))} />{/* KV_DEAL_UI */}
                        <TextInput
                          style={{ backgroundColor: '#fff', borderWidth: 1, borderColor: '#86efac', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, fontSize: rs.font(11), fontFamily: 'monospace', color: '#1c1917', minHeight: 60 }}
                          placeholder="Paste the buyer's approval here..."
                          placeholderTextColor="#a8a29e"
                          multiline
                          autoCapitalize="none"
                          autoCorrect={false}
                          value={stagedSig} /* AUTOFILL-VALUE */ onChangeText={(txt) => { const _sv = stripKvHeader(txt); setStagedSig(_sv); }}
                        />
                        {stagedSig.length >= 20 && (
                          <TouchableOpacity onPress={async () => { if (kvSignFundLockRef.current) { console.log('[KV_INFLIGHT_LOCK] Sign & Fund already running - ignored'); return; } kvSignFundLockRef.current = true; const v = stagedSig; setStagedSig('');
                            const _agrId = contract.agreementId || '';
                            try {
                              kvBusyMsg.current = 'Signing and funding the agreement…'; setIsLoading(true);
                              const _pj = await SecureStore.getItemAsync('kv_refund_pending_' + _agrId);
                              if (!_pj) { Alert.alert('No Pending Refund', 'Nothing is frozen for this agreement. Re-accept it to start over.'); setIsLoading(false); return; }
                              const _p = JSON.parse(_pj);
                              const _rpLines = v.trim().split(/\r?\n/).filter(x => x.trim()); const _rpPayload = _rpLines.length ? _rpLines[_rpLines.length - 1] : v; const _rp = _rpPayload.split('|');
                              if (_rp.length !== 2) { Alert.alert('Error', 'Expected two signatures (refund|kill). Ask the buyer to re-copy.'); setIsLoading(false); return; }
                              const _resp = parseResponse(_rp[0]);
                              const _killResp = parseResponse(_rp[1]);
                              try { await SecureStore.setItemAsync('kv_paste_sig_' + _agrId, v); } catch {} // CAPTURE buyer cosig
                              if (!_resp || !_killResp) { Alert.alert('Error', 'Invalid signature format'); setIsLoading(false); return; }
                              // KV_NONCE_ONCE: once the refund/kill nonces have produced signatures they are
                              // wiped from the pending blob and only the signed txBodies remain, bound to the
                              // exact co-signature they were made with. Same co-signature -> reuse the stored
                              // signed txs (no new partial). Different co-signature -> a second partial under
                              // the same k would hand the buyer your private key -> refused.
                              let _agg: any; let _killAgg: any;
                              const _cosigKey = JSON.stringify([_resp, _killResp]);
                              if (_p.noncesUsed) {
                                if (_p.usedCosig !== _cosigKey || !_p.signedRefundTxBody || !_p.signedKillTxBody) {
                                  Alert.alert('Re-Exchange Required', 'Your signing nonces for these templates were already used with a different buyer approval. Signing again would expose your private key, so it was refused. Nothing was sent.\n\nTap Accept again to build FRESH refund+kill templates (new nonces), send them to the buyer, and paste their NEW co-signature.');
                                  setIsLoading(false); return;
                                }
                                console.log('[KV_NONCE_ONCE] Same co-signature as consumed nonces - re-using stored signed refund+kill, no new signature.');
                                _agg = { txBody: _p.signedRefundTxBody, signatures: [] };
                                _killAgg = { txBody: _p.signedKillTxBody, signatures: [] };
                              } else {
// v1 pending blob: single k for refund AND kill. Cannot be signed safely, and
// nothing has moved yet, so refusing costs only a re-accept.
if (!Array.isArray(_p.nonces) || !Array.isArray(_p.killNonces)) { Alert.alert('Re-accept Required', 'This pending refund was frozen under the old single-k format and cannot be signed safely. Your collateral was NOT sent - re-accept the agreement to start over.'); setIsLoading(false); return; }
const _nonces = _p.nonces.map((n: any) => ({ k: BigInt('0x' + n.k), d_tweaked: BigInt('0x' + n.d_tweaked), R_hex: n.R_hex, ...(n.k2 ? { k2: BigInt('0x' + n.k2), R2_hex: n.R2_hex } : {}) }));
                              // Party mapping mirrors buildSellerRefund: funder (me) in the buyerPubkey slot.
                              _agg = buyerAggregate({
nonces: _nonces,
                                buyerPubkey: _p.sellerPubkey,
                                sellerPubkey: _p.buyerPubkey,
                                counter: _p.counter,
                                template: _p.template,
                                sellerResponse: _resp,
                              });
                              if ('error' in _agg) {
                                console.warn('[Refund-Agg] FAILED:', _agg.error);
                                Alert.alert('Aggregation Failed', _agg.error + '\n\nNothing was sent.');
                                setIsLoading(false); return;
                              }
                              // Aggregate the kill tx BEFORE funding: if the buyer's kill partial is
                              // bad, the seller must not fund at all — a live refund with no kill is
                              // exactly the setup that lets a seller strand the buyer's payment.
const _killNonces = _p.killNonces.map((n: any) => ({ k: BigInt('0x' + n.k), d_tweaked: BigInt('0x' + n.d_tweaked), R_hex: n.R_hex, ...(n.k2 ? { k2: BigInt('0x' + n.k2), R2_hex: n.R2_hex } : {}) }));
                              _killAgg = buyerAggregate({
nonces: _killNonces,
                                buyerPubkey: _p.sellerPubkey,
                                sellerPubkey: _p.buyerPubkey,
                                counter: _p.counter,
                                template: _p.killTemplate,
                                sellerResponse: _killResp,
                              });
                              // KV_NONCE_ONCE: the refund signature now exists -> consume BOTH nonce sets
                              // before anything is stored, uploaded or broadcast.
                              const _killOk = !('error' in _killAgg);
                              try {
                                await SecureStore.setItemAsync('kv_refund_pending_' + _agrId, JSON.stringify({ ..._p, nonces: [], killNonces: [], noncesUsed: true, usedCosig: _cosigKey, signedRefundTxBody: _agg.txBody, signedKillTxBody: _killOk ? _killAgg.txBody : null, noncesUsedAt: Date.now() }));
                                const _nchk = JSON.parse((await SecureStore.getItemAsync('kv_refund_pending_' + _agrId)) || '{}');
                                if (!_nchk.noncesUsed) throw new Error('read-back mismatch');
                                console.log('[KV_NONCE_ONCE] Refund+kill nonces consumed for', _agrId);
                              } catch (_ne) {
                                console.warn('[KV_NONCE_ONCE] Could not persist nonce consumption:', _ne);
                                // match the buyer path: drop the nonces outright so they can never sign again
                                try { await SecureStore.deleteItemAsync('kv_refund_pending_' + _agrId); } catch {}
                                Alert.alert('Storage Failed', 'Could not record that your signing nonces were used. Nothing was sent. Tap Abort Pending Agreement, then accept again to build fresh templates.');
                                setIsLoading(false); return;
                              }
                              if (!_killOk) {
                                console.warn('[Kill-Agg] FAILED:', _killAgg.error);
                                Alert.alert('Cancel Ticket Failed', _killAgg.error + '\n\nNothing was sent. Your nonces for these templates are now used up - tap Accept again to build a fresh safety net templates and have the buyer co-sign the NEW ones.');
                                setIsLoading(false); return;
                              }
                              }
                              const _lockTime = String(BigInt(_p.currentDAA) + BigInt(_p.N));
                              // 5c: the signed refund MUST be durable BEFORE the collateral moves.
                              await SecureStore.setItemAsync('kv_refund_' + _agrId, JSON.stringify({
                                txBody: _agg.txBody,
                                lockTime: _lockTime,
                                predictedTxId: _p.predictedTxId,
                                amountSompi: _p.amountSompi,
                                frostAddr: _p.frostAddr,
                                network: _p.network,
                                agrId: _agrId,
                                createdAt: Date.now(),
                              }));
                              // Read back — never fund on the strength of a write we did not confirm.
                              const _verify = await SecureStore.getItemAsync('kv_refund_' + _agrId);
                              if (!_verify) { Alert.alert('Storage Failed', 'Could not save the signed refund. Nothing was sent.'); setIsLoading(false); return; }
                              // REFUND DURABILITY (post-Arweave): the signed refund is persisted + verified in
                              // SecureStore above and recorded in the exportable agreement dossier below.
                              try {
                                const _arBody = JSON.stringify({
                                  txBody: _agg.txBody,
                                  lockTime: _lockTime,
                                  predictedTxId: _p.predictedTxId,
                                  amountSompi: _p.amountSompi,
                                  frostAddr: _p.frostAddr,
                                  network: _p.network,
                                  agrId: _agrId,
                                  createdAt: Date.now(),
                                });
                                if (await SecureStore.getItemAsync('kv_funded_' + _agrId)) { console.log('[Refund] FUND-SENTINEL - already funded, skipping re-inscribe + re-fund');
                                  /* KV_KILL_RESURFACE: a crash after funding can leave the kill undelivered - persist + copy it again. */
                                  try { let _skj = await SecureStore.getItemAsync('kv_killsend_' + _agrId); if (!_skj && _killAgg?.txBody) { _skj = JSON.stringify({ txBody: _killAgg.txBody, predictedTxId: _p.predictedTxId, createdAt: Date.now() }); await SecureStore.setItemAsync('kv_killsend_' + _agrId, _skj); console.log('[Kill] FUND-SENTINEL: kill persisted (kv_killsend_)'); }
                                    const _skb = _skj ? JSON.parse(_skj).txBody : null; if (_skb) { try { await Clipboard.setStringAsync(kvTitled('kill', contract.agreementId || '', JSON.stringify(_skb))); } catch {} Alert.alert('Already Funded - Cancel Ticket Copied', 'Your collateral was already sent. The signed cancel ticket is on your clipboard again - send it to the buyer (their GREEN box) if they do not have it yet.'); } } catch (_ske) { console.warn('[Kill] FUND-SENTINEL resurface failed:', _ske); }
                                  setIsLoading(false); return; }
      /* KV_ARWEAVE_RETIRED: the signed refund used to be inscribed to Arweave and funding was
         BLOCKED until that worked. Arweave is retired (uploads fail fast by design), which blocked
         every deal at this step. The signed refund is already persisted + read-back-verified in
         SecureStore above; it is now ALSO written to this agreement's payload dossier (public
         data - a co-signed tx only broadcastable after lockTime; no keys), which Export Rep can
         carry off the phone. Funding is no longer hostage to a retired service. */
      try { await recordPayload(_agrId, 'refund', _arBody, 'out'); console.log('[Refund] signed refund recorded in the agreement dossier (exportable)'); }
      catch (_rpE) { console.warn('[Refund] dossier record failed (refund still in SecureStore):', _rpE); }
                              } catch (_arE) { console.warn('[Refund] refund dossier step threw (non-blocking):', _arE); }
                              console.log('[Refund] Signed refund STORED. lockTime =', _lockTime, '— now funding.');
                              const _sentK = 'kv_funded_' + _agrId;
      await SecureStore.setItemAsync(_sentK, _p.predictedTxId);
      let _br: any = await broadcastPreparedTx(_p.preparedTx, _p.network);
      if (!_br.success && /already in the mempool/i.test(String(_br.error || ''))) { console.log('[Refund] FUND-SENTINEL: already-in-mempool -> success'); _br = { success: true, txId: _p.predictedTxId }; }
      if (!_br.success) { /* KV_FUND_CHAIN_CHECK: the error may hide a landed tx (lost response, already spent/accepted, orphan). Ask the chain before declaring failure. */
        let _bfs: 'funded' | 'unfunded' | 'unknown' = 'unknown';
        for (let _bi = 0; _bi < 2 && _bfs !== 'funded'; _bi++) { if (_bi) await new Promise(r => setTimeout(r, 2500)); _bfs = await kvCheckEscrowFunded({ network: String(_p.network || 'testnet-10'), frostAddr: String(_p.frostAddr || ''), predictedTxId: String(_p.predictedTxId || '') }); }
        console.log('[KV_FUND_CHAIN_CHECK] broadcast error "' + String(_br.error || '').slice(0, 80) + '" -> chain says:', _bfs);
        if (_bfs === 'funded') { _br = { success: true, txId: _p.predictedTxId }; }
        else { await SecureStore.deleteItemAsync(_sentK).catch(() => {}); }
      }
                              if (!_br.success) {
                                console.warn('[Refund] Funding broadcast failed:', _br.error);
                                Alert.alert('Funding Failed', (_br.error || 'Broadcast failed') + '\n\nYour collateral was NOT sent.');
                                setIsLoading(false); return;
                              }
                              const _match = _br.txId === _p.predictedTxId;
                              console.log('[Refund] Funding broadcast:', _br.txId, '| predicted:', _p.predictedTxId, _match ? 'MATCH ✓' : 'MISMATCH ✗');
      laUpsert({ agrId: _agrId, escrowTxId: _br.txId }).then(() => laStep(_agrId, 'seller_funded')).catch(() => {});
      releasePreparedInputs('fund:' + _agrId).catch(() => {}); // AUDIT 2026-11-01: broadcast done - inputs are spent on chain
                              if (!_match) {
                                Alert.alert('WARNING — txid mismatch', 'Collateral was sent, but the broadcast txid differs from the prediction, so the stored refund will not spend it. Do not rely on the reclaim for this agreement.');
                              }
                              // KV_KILL_DURABLE: the signed kill lives only in the pending record until here.
                              // Persist it BEFORE deleting that record, so a crash in between cannot lose it.
                              let _killSaved = false;
                              try { await SecureStore.setItemAsync('kv_killsend_' + _agrId, JSON.stringify({ txBody: _killAgg.txBody, predictedTxId: _p.predictedTxId, createdAt: Date.now() })); _killSaved = !!(await SecureStore.getItemAsync('kv_killsend_' + _agrId)); console.log('[Kill] Signed kill persisted (kv_killsend_)'); } catch (_ke) { console.warn('[Kill] killsend persist failed:', _ke); }
                              if (_killSaved) { await SecureStore.deleteItemAsync('kv_refund_pending_' + _agrId).catch(() => {}); }
                              else { console.warn('[Kill] kv_killsend_ not confirmed - KEEPING kv_refund_pending_ (holds signedKillTxBody)'); }
                              setSellerLocked(true);
                              setContract(prev => ({ ...prev, sellerLockTxId: _br.txId }));
                              updateFrostEntry(_agrId, { timeoutN: Number(_p.N) });
                              // Paste 4: the buyer needs this to fund. Safe to hand over — it can only
                              // move the collateral from escrow back to escrow, never to a person.
                              recordPayload(_agrId, 'kill', JSON.stringify(_killAgg.txBody), 'out').catch(() => {});
                              try { await Clipboard.setStringAsync(kvTitled('kill', contract.agreementId || '', JSON.stringify(_killAgg.txBody))); } catch {}
                              Alert.alert('Collateral Sent — Send Cancel Ticket', 'Reclaim secured, then funded.\nTX: ' + (_br.txId || '').slice(0, 16) + '...\n\nThe cancel ticket is now on your clipboard. Send it to the buyer — they cannot fund without it.\n\nIf they never fund, reclaim after ' + (Number(_p.N) / DAA_PER_MIN) + ' min.');
                            } catch (e) {
                              console.error('[Refund-Agg] Error:', e);
                              Alert.alert('Error', e instanceof Error ? e.message : 'Aggregate failed');
                            } finally { setIsLoading(false); kvSignFundLockRef.current = false; }
                          }} style={{ backgroundColor: '#16a34a', borderRadius: 8, padding: 12, marginTop: 8, alignItems: 'center' }}>
                            <Text style={{ color: '#fff', fontWeight: 'bold', fontSize: rs.font(13) }}>{'Review OK — Sign & Fund ' + contract.sellerCommitmentKas + ' KAS'}</Text>
                          </TouchableOpacity>
                        )}
                      </View>
                    )}

                    {/* 5d: RECLAIM COLLATERAL */}
                    {role === 'seller' && contract.agreementId && (
                      <TouchableOpacity
                        onPress={async () => {
                          const _agrId = contract.agreementId || '';
                          try {
                            let _rj = await SecureStore.getItemAsync('kv_refund_' + _agrId);
                            if (!_rj) {
                              // Not on this phone. Paste + seed should be enough, so ask Arweave.
                              try {
                                const _q = '{ transactions(first: 1, tags: [{ name: "KV-AgreementId", values: ["' + _agrId + '"] }, { name: "KV-Type", values: ["refund"] }], sort: HEIGHT_DESC) { edges { node { id } } } }';
                                const _qr = await fetch('https://arweave.net/graphql', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: _q }) });
                                const _qj = _qr.ok ? await _qr.json() : null;
                                const _arId = _qj && _qj.data && _qj.data.transactions && _qj.data.transactions.edges && _qj.data.transactions.edges[0] ? _qj.data.transactions.edges[0].node.id : '';
                                if (_arId) {
                                  const _dr = await fetch('https://arweave.net/' + _arId);
                                  if (_dr.ok) {
                                    _rj = await _dr.text();
                                    console.log('[Reclaim] Refund recovered from Arweave:', _arId);
                                    try { await SecureStore.setItemAsync('kv_refund_' + _agrId, _rj); } catch {}
                                  }
                                }
                              } catch (_arQe) { console.warn('[Reclaim] Arweave refund lookup failed:', _arQe); }
                            }
                            if (!_rj) { Alert.alert('No Reclaim Stored', 'There is no approved refund for this agreement on this phone. Your collateral can only be released by mutual signature.'); return; }
                            const _r = JSON.parse(_rj);
                            const _api = String(_r.network || 'testnet-10').includes('testnet') ? 'https://api-tn10.kaspa.org' : 'https://api.kaspa.org';
                            const _dag = await fetch(_api + '/info/blockdag');
                            const _now = BigInt((_dag.ok ? await _dag.json() : {})?.virtualDaaScore || 0);
                            if (_now === 0n) { Alert.alert('Error', 'Could not read the current DAA score.'); return; }
                            const _lt = BigInt(_r.lockTime || '0');
                            if (_lt === 0n) { Alert.alert('Error', 'Stored refund has no lockTime.'); return; }
                            if (_now < _lt) {
                              const _rem = Number(_lt - _now);
                              Alert.alert('Not Yet', 'The reclaim window opens in about ' + Math.ceil(_rem / DAA_PER_MIN) + ' min (' + _rem + ' DAA).\n\nBroadcasting early is rejected by consensus — the lockTime is inside the signature and cannot be altered.');
                              return;
                            }
                            // Do not strand the buyer: if they funded too, this is a normal trade.
                            const _uResp = await fetch(_api + '/addresses/' + _r.frostAddr + '/utxos');
                            const _u = _uResp.ok ? await _uResp.json() : [];
                            if (Array.isArray(_u) && _u.length > 1) {
                              Alert.alert('Buyer Has Funded', 'The buyer also funded the agreement, so this is a live trade. Reclaiming now would strand their deposit. Use release or mutual cancel instead.');
                              return;
                            }
                            if (Array.isArray(_u) && _u.length === 0) {
                              Alert.alert('Nothing to Reclaim', 'The agreement is empty — the collateral has already moved.');
                              return;
                            }
                            Alert.alert('Reclaim Collateral?', 'Broadcast the timelocked refund for ' + (Number(_r.amountSompi) / 1e8) + ' KAS back to your wallet?', [
                              { text: 'Cancel', style: 'cancel' },
                              { text: 'Reclaim', onPress: async () => {
                                try {
                                  kvBusyMsg.current = 'Reclaiming your deposit…'; setIsLoading(true);
                                  const _resp = await fetch(_api + '/transactions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(_r.txBody) });
                                  if (!_resp.ok) {
                                    const _t = await _resp.text();
                                    console.warn('[Reclaim] L1 rejected:', _t.slice(0, 400));
                                    Alert.alert('Rejected by L1', _t.slice(0, 300));
                                    setIsLoading(false); return;
                                  }
                                  const _j = await _resp.json();
                                  const _txId = _j.transactionId || '';
                                  console.log('[Reclaim] Refund broadcast:', _txId);
                                  await SecureStore.deleteItemAsync('kv_refund_' + _agrId).catch(() => {});
                                  try { await releaseCommitment(_agrId); } catch {}
                                  Alert.alert('Collateral Reclaimed', 'TX: ' + _txId.slice(0, 16) + '...\n\nYour deposit is on its way back.');
                                } catch (e) {
                                  console.error('[Reclaim] Error:', e);
                                  Alert.alert('Error', e instanceof Error ? e.message : 'Reclaim failed');
                                } finally { setIsLoading(false); }
                              }},
                            ]);
                          } catch (e) {
                            console.error('[Reclaim] Check failed:', e);
                            Alert.alert('Error', e instanceof Error ? e.message : 'Reclaim check failed');
                          }
                        }}
                        style={{ backgroundColor: '#fef3c7', borderWidth: 2, borderColor: '#d97706', borderRadius: 12, paddingVertical: 12, alignItems: 'center', marginBottom: 16 }}
                      >
                        <Text style={{ fontSize: rs.font(13), fontWeight: 'bold', color: '#92400e' }}>Reclaim Collateral</Text>
                        <Text style={{ fontSize: rs.font(9), color: '#b45309', marginTop: 2 }}>Only if the buyer never funds, after {contract.timeoutMinutes ?? 5} min</Text>
                      </TouchableOpacity>
                    )}
                    {/* 5f: ABORT PENDING AGREEMENT - buyer never returned the co-signature. */}
                    {role === 'seller' && contract.agreementId && (
                      <TouchableOpacity
                        onPress={async () => {
                          const _agrId = contract.agreementId || '';
                          try {
                            const _pj = await SecureStore.getItemAsync('kv_refund_pending_' + _agrId);
                            if (!_pj) { Alert.alert('Nothing Pending', 'No frozen collateral is waiting on a buyer approval for this agreement.'); return; }
                            const _pp = JSON.parse(_pj);
                            // SAFETY GATE: abort is only legal while NOTHING is on-chain. If the escrow
                            // has any UTXO, the funding tx was broadcast - this is a live agreement and
                            // the ledger tag must NOT be released; use Reclaim (after timeout) or Release.
                            const _net = String(_pp.network || 'testnet-10');
                            const _api = _net.includes('testnet') ? 'https://api-tn10.kaspa.org' : 'https://api.kaspa.org';
                            const _fr = _pp.frostAddr || contract.multisigAddress || '';
                            if (!_fr || _fr.length < 20) { Alert.alert('Error', 'Pending record has no agreement address - cannot verify safety. Not touching anything.'); return; }
                            const _ur = await fetch(_api + '/addresses/' + _fr + '/utxos');
                            if (!_ur.ok) { Alert.alert('Error', 'Could not check the agreement on L1. Not touching anything - try again.'); return; }
                            const _uu = await _ur.json();
                            if (Array.isArray(_uu) && _uu.length > 0) {
                              Alert.alert('Cannot Abort', 'The agreement already holds funds on-chain, so this is a live agreement. Aborting now would strand real collateral. Use Reclaim (after the timeout) or a mutual release instead.');
                              return;
                            }
                            Alert.alert('Abort Pending Agreement?', 'The buyer never returned their approval and nothing was sent on-chain. This frees your reserved ' + (Number(_pp.amountSompi || 0) / 1e8) + ' KAS and deletes the frozen (unsigned) refund. The agreement cannot be resumed after this.', [
                              { text: 'Keep Waiting', style: 'cancel' },
                              { text: 'Abort & Free Funds', style: 'destructive', onPress: async () => {
                                try {
                                  kvBusyMsg.current = 'Freeing your funds…'; setIsLoading(true);
                                  try { await releaseCommitment(_agrId); console.log('[Abort] Released UTXO tags for', _agrId); } catch (e) { console.warn('[Abort] releaseCommitment failed:', e); }
      laAbort(_agrId, 'abort').catch(() => {});
                                  await SecureStore.deleteItemAsync('kv_refund_pending_' + _agrId).catch(() => {});
                                  await releasePreparedInputs('fund:' + _agrId).catch(() => {}); // AUDIT 2026-11-01
                                  await removeFrostEntry(_agrId).catch(() => {});
                                  await archiveAgreementSession('aborted-pending').catch(() => {});
                                  await clearAgreementSession().catch(() => {});
                                  Alert.alert('Aborted', 'Reservation released. Your funds are spendable again. Nothing was ever sent on-chain.');
                                  setStep(1); setRole(null); setAgreementType(null);
                                } catch (e) {
                                  console.error('[Abort] Error:', e);
                                  Alert.alert('Error', e instanceof Error ? e.message : 'Abort failed');
                                } finally { setIsLoading(false); }
                              }},
                            ]);
                          } catch (e) {
                            console.error('[Abort] Check failed:', e);
                            Alert.alert('Error', e instanceof Error ? e.message : 'Abort check failed');
                          }
                        }}
                        style={{ backgroundColor: '#fef2f2', borderWidth: 2, borderColor: '#dc2626', borderRadius: 12, paddingVertical: 12, alignItems: 'center', marginBottom: 16 }}
                      >
                        <Text style={{ fontSize: rs.font(13), fontWeight: 'bold', color: '#991b1b' }}>Abort Pending Agreement</Text>
                        <Text style={{ fontSize: rs.font(9), color: '#b91c1c', marginTop: 2 }}>Only if the buyer never approved and nothing was sent</Text>
                      </TouchableOpacity>
                    )}

                    <CollateralBreakdown
                      buyerAmount={contract.itemPriceKas}
                      sellerAmount={contract.sellerCommitmentKas}
                      role={role}
                    />
                    
                    <View style={styles.lockStatus}>
                      <View style={styles.lockStatusRow}>
                        <View style={[styles.lockDot, buyerLocked && styles.lockDotActive]} />
                        <Text style={styles.lockStatusText}>
                          Buyer Lock ({contract.itemPriceKas} KASPA): {buyerLocked ? 'Locked ✓' : 'Pending...'}
                        </Text>
                      </View>
                      <View style={styles.lockStatusRow}>
                        <View style={[styles.lockDot, sellerLocked && styles.lockDotActive]} />
                        <Text style={styles.lockStatusText}>
                          Seller Lock ({contract.sellerCommitmentKas} KASPA): {sellerLocked ? 'Locked ✓' : 'Pending...'}
                        </Text>
                      </View>
                    </View>
                    
                    <View style={{ backgroundColor: '#eef2ff', borderRadius: 12, padding: 16, alignItems: 'center', borderWidth: 1, borderColor: '#a5b4fc' }}>
                      <ActivityIndicator color='#4f46e5' style={{ marginBottom: 8 }} />
                      <Text style={{ fontSize: 14, fontWeight: 'bold', color: '#3730a3' }}>Waiting for mutual Agreed-Send</Text>
                      <Text style={{ fontSize: 11, color: '#4338ca', marginTop: 4, textAlign: 'center' }}>
                        Polling Arweave every 30 seconds. Auto-sends to FROST when counterparty confirms. You can close the app safely.
                      </Text>
                      <Text style={{ fontSize: 10, color: '#6366f1', marginTop: 8 }}>
                        Your {role === 'buyer' ? contract.itemPriceKas : contract.sellerCommitmentKas} KASPA reserved (spendable reduced)
                      </Text>
                    </View>
                    {collateralFailed && (
                      <TouchableOpacity
                        style={{ backgroundColor: '#d97706', borderRadius: 12, paddingVertical: 14, alignItems: 'center', marginTop: 12 }}
                        onPress={() => { setCollateralFailed(false); handleLock(); }}
                      >
                        <Text style={{ fontSize: 14, fontWeight: 'bold', color: '#fff' }}>Retry Collateral</Text>
                      </TouchableOpacity>
                    )}
                    {collateralFailed && (
                      <TouchableOpacity
                        style={{ backgroundColor: '#d97706', borderRadius: 12, paddingVertical: 14, alignItems: 'center', marginTop: 12 }}
                        onPress={() => { setCollateralFailed(false); handleLock(); }}
                      >
                        <Text style={{ fontSize: 14, fontWeight: 'bold', color: '#fff' }}>Retry Collateral</Text>
                      </TouchableOpacity>
                    )}
                  </>
                )}
              </View>
            )}
            
            {/* Step 4: Pay / Confirm & Release */}
            {step === 4 && (
              <View>
                <TurnBanner phase={'fully_funded'} role={role} />
                <Text style={styles.stepTitle}>Step 2: {releaseMode === 'cancel' ? 'Return Collateral' : 'Confirm & Release'}</Text>
                
                <View style={styles.flowBox}>
                  <Text style={styles.flowTitle}>On Successful Delivery:</Text>
                  <View style={[styles.flowRow, { backgroundColor: COLORS.green100 }]}>
                    <Text style={styles.flowLabel}>Buyer's {contract.itemPriceKas} KASPA</Text>
                    <Text style={styles.flowArrow}>→</Text>
                    <Text style={styles.flowValue}>To Seller</Text>
                  </View>
                  <View style={[styles.flowRow, { backgroundColor: COLORS.blue100 }]}>
                    <Text style={[styles.flowLabel, { color: COLORS.blue700 }]}>
                      Seller's {contract.sellerCommitmentKas} KASPA
                    </Text>
                    <Text style={styles.flowArrow}>→</Text>
                    <Text style={[styles.flowValue, { color: COLORS.blue800 }]}>Back to Seller</Text>
                  </View>
                </View>
                
                {role === 'buyer' ? (
                  <View>
                    <View style={styles.releasePreview}>
                      <Text style={styles.releasePreviewLabel}>{releaseMode === 'cancel' ? 'Return to Party A + Return to Party B:' : 'Releasing to seller:'}</Text>
                      <Text style={styles.releasePreviewAmount}>{contract.itemPriceKas} KASPA</Text>
                      <Text style={styles.releasePreviewNote}>
                        Seller's {contract.sellerCommitmentKas} KASPA returns to them
                      </Text>
                    </View>
                    
                    {/* REMOVED: old R nonce exchange — canonical embeds R in template */}
                    <TouchableOpacity
                      style={[styles.successBtn, isLoading && styles.primaryBtnDisabled]}
                      onPress={handleConfirmDelivery}
                      disabled={isLoading}
                    >
                      {isLoading ? (
                        <ActivityIndicator color={COLORS.white} />
                      ) : (
                        <Text style={styles.successBtnText}>✓ {releaseMode === 'cancel' ? '\u21A9 Return Collateral to Both Parties' : '\u2713 Confirm & Release KASPA to Seller'}</Text>
                      )}
                    </TouchableOpacity>
                    
                    

                    {userStats.xp >= XP_THRESHOLD_IOU_ACCESS ? (
                      <TouchableOpacity
                        style={styles.iouBtn}
                        onPress={() => setIouModalVisible(true)}
                      >
                        <Coins size={rs.s(18)} color={COLORS.purple600} />
                        <Text style={styles.iouBtnText}>💰 Village Tab</Text>
                      </TouchableOpacity>
                    ) : (
                      <View style={styles.iouBtnDisabled}>
                        <Coins size={rs.s(18)} color={COLORS.stone400} />
                        <Text style={styles.iouBtnTextDisabled}>💰 IOU (Need {XP_THRESHOLD_IOU_ACCESS} XP)</Text>
                      </View>
                    )}
                    
                    <TouchableOpacity
                      style={styles.problemLink}
                      onPress={() => setStep(6)}
                    >
                      <Text style={styles.problemLinkText}>Problem? Request Mutual Release</Text>
                    </TouchableOpacity>
                  </View>
                ) : (
                  <View>
                    <View style={styles.waitingBox}>
                      <Hourglass size={rs.s(32)} color={COLORS.blue600} />
                      <Text style={styles.waitingText}>Waiting for buyer to confirm & release...</Text>
                      <Text style={styles.waitingNote}>
                        You'll receive {contract.itemPriceKas} KASPA + your {contract.sellerCommitmentKas} KASPA back
                      </Text>
                    </View>
                    <TouchableOpacity
                      onPress={() => setStep(5)}
                      style={{ backgroundColor: '#4f46e5', borderRadius: 12, paddingVertical: 14, alignItems: 'center', marginTop: 12 }}
                    >
                      <Text style={{ color: '#fff', fontWeight: 'bold', fontSize: 14 }}>Go to Signing Ceremony (Step 5)</Text>
                    </TouchableOpacity>
                    {/* REMOVED: old seller R share — canonical embeds R in template */}
                    
                    {userStats.xp >= XP_THRESHOLD_IOU_ACCESS ? (
                      <TouchableOpacity
                        style={styles.iouBtn}
                        onPress={() => setIouModalVisible(true)}
                      >
                        <Coins size={rs.s(18)} color={COLORS.purple600} />
                        <Text style={styles.iouBtnText}>💰 Village Tab</Text>
                      </TouchableOpacity>
                    ) : (
                      <View style={styles.iouBtnDisabled}>
                        <Coins size={rs.s(18)} color={COLORS.stone400} />
                        <Text style={styles.iouBtnTextDisabled}>💰 IOU (Need {XP_THRESHOLD_IOU_ACCESS} XP)</Text>
                      </View>
                    )}
                    
                    <TouchableOpacity
                      style={styles.problemLink}
                      onPress={() => setStep(6)}
                    >
                      <Text style={styles.problemLinkText}>Problem? Request Mutual Release</Text>
                    </TouchableOpacity>
                  </View>
                )}
              </View>
            )}
            
            {/* Seller Release Bar */}
            { /* Old R input bars removed · canonical template flow handles R internally */ }

            {/* Step 5: Complete */}
            
  

            {step === 5 && (
            
<>
                <TurnBanner phase={'fully_funded'} role={role} />
                <View style={{ marginBottom: 16, gap: 8 }}>
                  {role === 'buyer' ? (
                    <>
                      {/* Release mode banner */}
                      <View style={{ backgroundColor: releaseMode === 'cancel' ? '#fef3c7' : '#f0fdf4', borderRadius: 8, padding: 10, marginBottom: 8, borderWidth: 1, borderColor: releaseMode === 'cancel' ? '#f59e0b' : '#86efac' }}>
                        <Text style={{ fontSize: 12, fontWeight: 'bold', color: releaseMode === 'cancel' ? '#92400e' : '#166534' }}>
                          {releaseMode === 'cancel' ? '↩ Cancellation — each party receives their collateral back' : releaseMode === 'split' ? '⚖ Settlement — custom split' : '✓ Release — payment transfers to seller'}
                        </Text>
                      </View>
                      {/* MODE-SELECTOR: release/cancel/split always switchable before building */}
                      <View style={{ flexDirection: 'row', gap: 6, marginBottom: 8 }}>
                        {(['release','cancel'] /* SPLIT-DISABLED: no engine case in computeReleaseOutputs — re-enable only with custom-amounts flow */ as const).map((m) => (
                          <TouchableOpacity key={m} disabled={templateBuilt} onPress={() => setReleaseMode(m)} style={{ flex: 1, padding: 8, borderRadius: 8, alignItems: 'center', borderWidth: 1, borderColor: releaseMode === m ? '#059669' : '#d6d3d1', backgroundColor: releaseMode === m ? '#d1fae5' : '#fafaf9', opacity: templateBuilt ? 0.5 : 1 }}>
                            <Text style={{ fontSize: 11, fontWeight: 'bold', color: releaseMode === m ? '#065f46' : '#78716c' }}>{m === 'release' ? 'Release' : m === 'cancel' ? 'Return Both' : 'Split'}</Text>
                          </TouchableOpacity>
                        ))}
                      </View>
                      <View style={{ marginBottom: 10 }}>
                        <Text style={{ fontSize: 12, fontWeight: '600', color: '#1e40af', marginBottom: 2 }}>Confirmation / Receipt # (optional)</Text>
                        <Text style={{ fontSize: 10, color: '#4338ca', marginBottom: 4 }}>{"Saved to Arweave as proof you received the item.\nShare separately in DM · do NOT mix with signed response."}</Text>
                        <TextInput
                          style={{ backgroundColor: '#fff', borderWidth: 1, borderColor: '#93c5fd', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, fontSize: 13, color: '#1c1917' }}
                          placeholder="e.g. delivery confirmed, receipt #, etc."
                          placeholderTextColor="#a8a29e"
                          value={sellerTrackingNum}
                          onChangeText={setSellerTrackingNum}
                          autoCapitalize="characters"
                          autoCorrect={false}
                        />
                      </View>
                      <TouchableOpacity onPress={buildReleaseTemplate} disabled={templateBuilt} style={{ backgroundColor: templateBuilt ? '#9ca3af' : '#059669', borderRadius: 8, padding: 14, alignItems: 'center' }}>
                        <Text style={{ color: '#fff', fontWeight: 'bold', fontSize: 14 }}>{templateBuilt ? 'Template Built ✓ (paste response below)' : 'Build TX Template (generates k + R)'}</Text>
                      </TouchableOpacity>
                      <Text style={{ fontSize: 14, fontWeight: 'bold', color: '#4f46e5', marginTop: 4, marginBottom: 4 }}>🟦 Paste Seller Response</Text>

                      <KvPasteBtn onText={(t) => { const v = stripKvHeader(t); if (v.length > 20) setSellerResponseB64(v); }} />{/* KV_DEAL_UI */}
                      <TextInput

                        style={{ backgroundColor: '#fff', borderWidth: 1, borderColor: '#a5b4fc', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, fontSize: 11, fontFamily: 'monospace', color: '#1c1917', minHeight: 60, marginBottom: 8 }}

                        placeholder="Paste the seller's release signature here..."

                        placeholderTextColor="#a8a29e"

                        multiline

                        onChangeText={(txt) => { const v = stripKvHeader(txt); if (v.length > 20) setSellerResponseB64(v); }}

                        autoCapitalize="none"

                        autoCorrect={false}

                      />

                      <TouchableOpacity onPress={async () => { if (sellerResponseB64 && sellerResponseB64.length > 20) { try { await Clipboard.setStringAsync(sellerResponseB64); } catch {} } processSellerResponse(); }} style={{ backgroundColor: '#4f46e5', borderRadius: 8, padding: 14, alignItems: 'center' }}>

                        <Text style={{ color: '#fff', fontWeight: 'bold', fontSize: 14 }}>{'Process Seller Response'}</Text>

                      </TouchableOpacity>
                      <Text style={{ color: '#94a3b8', fontSize: 11, textAlign: 'center' }}>{'k lives only during this signing ceremony (~seconds)'}</Text>
                    </>
                  ) : (
                    <>
                      <View style={{ marginBottom: 10 }}>
                        <Text style={{ fontSize: 12, fontWeight: '600', color: '#059669', marginBottom: 2 }}>Tracking Number (optional)</Text>
                        <Text style={{ fontSize: 10, color: '#15803d', marginBottom: 4 }}>{"Saved permanently to Arweave as proof of shipment.\nDo NOT paste with your signed response."}</Text>
                        <TextInput
                          style={{ backgroundColor: '#fff', borderWidth: 1, borderColor: '#86efac', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, fontSize: 13, color: '#1c1917' }}
                          placeholder="e.g. 1Z999AA10123456784"
                          placeholderTextColor="#a8a29e"
                          value={sellerTrackingNum}
                          onChangeText={setSellerTrackingNum}
                          autoCapitalize="characters"
                          autoCorrect={false}
                        />
                      </View>
                      <Text style={{ fontSize: 14, fontWeight: 'bold', color: '#1e40af', marginBottom: 4 }}>🟦 Paste Buyer Template</Text>
                      <Text style={{ fontSize: 11, color: '#4338ca', marginBottom: 8 }}>The buyer sends a release template. Paste it below to sign it.</Text>
                      <TextInput
                        style={{ backgroundColor: '#fff', borderWidth: 1, borderColor: '#a5b4fc', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, fontSize: 11, fontFamily: 'monospace', color: '#1c1917', minHeight: 60, marginBottom: 8 }}
                        placeholder="Paste the buyer's release template here..."
                        placeholderTextColor="#a8a29e"
                        multiline
                        onChangeText={async (txt) => {
                          const v = kvDropTitle(txt).trim();
                          if (v.length < 20) return;
                          try {
                            kvBusyMsg.current = 'Signing the release…'; setIsLoading(true);
                            const wallet = await loadMainWallet();
                            if (!wallet) { Alert.alert('Error', 'Wallet not ready'); setIsLoading(false); return; }
                            const tmpl = parseTemplate(stripKvHeader(v));
                            if (!tmpl) { Alert.alert('Error', 'Invalid template format'); setIsLoading(false); return; }
                            try { await SecureStore.setItemAsync('kv_paste_tmpl_' + (contract.agreementId || ''), v); } catch {} // CAPTURE buyer template
                            // [SIGN-PREVIEW] Show exactly what this signature releases before signing.
                            // KV_PAYOUT_HOME: resolve declared hidden payout addresses BEFORE the preview.
                            // My declaration must verify against MY identity key AND be an address THIS
                            // wallet actually derives - otherwise it is treated as unknown (refuse-friendly).
                            const _sxP = (contract.sellerPubkey || '').replace(/^0[23]/, '');
                            const _bxP = (contract.buyerPubkey || '').replace(/^0[23]/, '');
                            const { kvPayoutScript: _kvps } = require('./canonical_agreement_steps');
                            let _pdMine: any = _kvps((tmpl as any).pdb, _sxP) || _kvps((tmpl as any).pda, _sxP);
                            if (_pdMine) {
                              let _knownHere = false; try { _knownHere = await require('./kv_home_lane').kvIsMyWalletAddr(_pdMine.address); } catch {}
                              if (!_knownHere) {
                                Alert.alert('Payout Address Not On This Phone', 'The template pays you at a hidden address your identity key declared, but THIS phone cannot derive it. If you restored recently, scan your money seed card first (Receive → Money seed), then paste the template again. Nothing was signed.');
                                setIsLoading(false); return;
                              }
                            }
                            const _pdBuyer: any = _bxP ? (_kvps((tmpl as any).pda, _bxP) || _kvps((tmpl as any).pdb, _bxP)) : null;
                            const _previewOk = await new Promise((res) => {
                              try {
                                const _sx = _sxP;
                                const _bx = _bxP;
                                const _outs = (tmpl as any).o || [];
                                let _unknown = false;
                                const _lines = _outs.map((out: any) => {
                                  const scr = String(out.s || out.script || '');
                                  const who = (_sx && scr.includes(_sx)) ? 'YOU (seller)'
                                    : (_bx && scr.includes(_bx)) ? 'Buyer'
                                    : (_pdMine && scr === _pdMine.scriptHex) ? 'YOU (seller) \u2014 your hidden home'
                                    : (_pdBuyer && scr === _pdBuyer.scriptHex) ? 'Buyer \u2014 their hidden home'
                                    : (_unknown = true, 'UNKNOWN ADDRESS');
                                  return (Number(out.v || out.amount || 0) / 1e8).toFixed(4) + ' KAS \u2192 ' + who;
                                });
                                // KV_TMPL_AMOUNTS: label by the ACTUAL outputs, and show escrow total + real fee.
                                const _cls = classifyTemplateOutputs(tmpl, _sx, _bx || undefined);
                                const _kind = _cls === 'release' ? 'RELEASE \u2014 all to you (seller)' : (_cls === 'cancel' && (tmpl as any).ux === '1') ? 'USD RELEASE \u2014 agreed dollar amount to you, rest back to buyer' + ((tmpl as any).px ? ' (their price $' + Number((tmpl as any).px).toFixed(6) + ')' : '') : _cls === 'cancel' ? 'CANCEL \u2014 split between buyer and you' : 'UNRECOGNISED \u2014 do not sign';
                                const _inTot: bigint = ((tmpl as any).u || []).reduce((s: bigint, u: any) => s + BigInt(u.a || 0), 0n);
                                const _outTot: bigint = _outs.reduce((s: bigint, o: any) => s + BigInt(o.v || 0), 0n);
                                const _realFee: bigint = _inTot - _outTot;
                                const _feeLine = '\n\nEscrow total: ' + (Number(_inTot) / 1e8).toFixed(4) + ' KAS\nNetwork fee: ' + (Number(_realFee) / 1e8).toFixed(6) + ' KAS' + (_realFee !== BigInt((tmpl as any).f || 0) ? ' (\u26a0 stated fee ' + (Number(BigInt((tmpl as any).f || 0)) / 1e8).toFixed(6) + ')' : '');
                                const _warn = _unknown ? '\n\n\u26a0 An output pays an address that is neither party. Refuse unless you expect this.' : '';
                                Alert.alert('Sign: ' + _kind, _lines.join('\n') + _feeLine + _warn + '\n\nYour signature is final. Sign only if this matches what you agreed.', [
                                  { text: 'Refuse', style: 'cancel', onPress: () => res(false) },
                                  { text: 'Sign', onPress: () => res(true) },
                                ], { cancelable: false });
                              } catch (_pe) {
                                Alert.alert('Cannot Decode Template', 'The outputs could not be decoded for preview. Signing blind is not recommended.', [
                                  { text: 'Refuse', style: 'cancel', onPress: () => res(false) },
                                  { text: 'Sign Anyway', onPress: () => res(true) },
                                ], { cancelable: false });
                              }
                            });
                            if (!_previewOk) { setIsLoading(false); return; }
                            // KV_USD_DEAL: work out the least this phone accepts, from its own price (2% tolerance).
                            let _usdMin: bigint | undefined = undefined;
                            if ((tmpl as any).ux === '1') {
                              try {
                                const _U = require('./kv_usd_deal');
                                const _st = await _U.loadUsdTerms(contract.agreementId || '', contract.itemDescription);
                                if (_st) {
                                  const _myPx = await _U.liveUsdPerKas();
                                  _usdMin = _U.usdToSompi(_st.usd, _myPx * (1 + _U.USD_PRICE_TOL)) + BigInt(Math.round((contract.sellerCommitmentKas || 0) * 1e8));
                                  console.log('[USD-Deal] seller price check: $' + _st.usd.toFixed(2) + ' agreed, my KAS price $' + _myPx.toFixed(6) + ', buyer used $' + String((tmpl as any).px || '?') + ' -> I need at least ' + (Number(_usdMin) / 1e8).toFixed(4) + ' KAS incl. deposit');
                                }
                              } catch (_ue: any) { Alert.alert('Cannot Check USD Amount', String(_ue?.message || _ue) + '\n\nNothing was signed.'); setIsLoading(false); return; }
                            }
                            // KV_DEAL_KEYS: sign with the one-time key when this deal runs on them
                            let _ckS: null | { buyerPub: string; sellerPub: string; myPriv: string } = null;
                            try { _ckS = await kvCeremony(contract.agreementId || '', contract); }
                            catch (_ce: any) { Alert.alert('Seed Needed', String(_ce?.message || _ce)); setIsLoading(false); return; }
                            const result = sellerSignTemplate({
                              privateKeyHex: _ckS ? _ckS.myPriv : wallet.privKeyHex,
                              sellerPubkey: _ckS ? _ckS.sellerPub : (contract.sellerPubkey || ''),
                              buyerPubkey: _ckS ? _ckS.buyerPub : (contract.buyerPubkey || ''),
                              myOutXOnly: contract.sellerPubkey || '',   // KV_DEAL_KEYS: outputs pay identities
                              buyerOutXOnly: contract.buyerPubkey || '',
                              counter: contract.frostData?.frostCounter || 0,
                              template: tmpl,
                              expectedBuyerAmountSompi: BigInt(Math.round((contract.itemPriceKas || 0) * 1e8)), // KV_TMPL_AMOUNTS
                              expectedSellerAmountSompi: BigInt(Math.round((contract.sellerCommitmentKas || 0) * 1e8)),
                              usdMinSellerSompi: _usdMin, // KV_USD_DEAL
                            });
                            if ('error' in result) { Alert.alert('Verification Failed', result.error); setIsLoading(false); return; }
                            let _mySSig = ''; try {
                              const _inSig = ((v.match(/STATSIG:([0-9a-fA-F]{100,})/) || [])[1]) || '';
                              const _sRec = await srBuild({ agrId: contract.agreementId || '', frostAddr: contract.multisigAddress || '', escrowTxId: kvStatEscrowTxId(stripKvHeader(v)), escrowDaaScore: 0, myPubkey: contract.sellerPubkey || '', cpPubkey: contract.buyerPubkey || '', buyerAmountSompi: String(Math.floor(contract.itemPriceKas * 1e8)), sellerAmountSompi: String(Math.floor(contract.sellerCommitmentKas * 1e8)), network: contract.frostData?.network || 'testnet-10', agreementType: (require('./kv_usd_deal').kvTmplIsComplete(JSON.parse(atob(stripKvHeader(v)))) ? 'trade' : 'simple'), timeoutN: kvStatTimeoutN(contract), descriptionHash: srDescHash(kvStatDescription(contract)), outcome: (require('./kv_usd_deal').kvTmplIsComplete(JSON.parse(atob(stripKvHeader(v)))) ? 'complete' : 'cancel') as any, frostCounter: Number(contract.frostData?.frostCounter || 0), anchor: null });
                              if (_inSig) { const _r = await srAppend(_sRec, '', _inSig); console.log('[StatSig] buyer attestation ' + (_r.ok ? 'CHAINED' : 'REJECTED: ' + _r.error)); } else { console.log('[StatSig] no buyer sig in template header (older sender)'); }
                              _mySSig = srSign(_sRec, wallet.privKeyHex);
                              const _pr = await (await import('./stat_records')).loadChain(); const _mine = _pr.find((c: any) => c.agrId === (contract.agreementId || '')); if (_mine) { _mine.mySignature = (_mine.v === 2) ? _mySSig : srSign(_mine, wallet.privKeyHex); /* KV_STAT_V1_RESIGN: stored as v1 -> sign v1 bytes */ await (await import('@react-native-async-storage/async-storage')).default.setItem('kv_stat_chain_v1', JSON.stringify(_pr)); }
                            } catch (_se) { console.warn('[StatSig] seller side failed:', _se); }
                            try { const _hdr = 'KV-STEP-6-RESPONSE|' + (contract.agreementId || '') + (_mySSig ? '|STATSIG:' + _mySSig : ''); if (_mySSig) { try { const _ro: any = JSON.parse(atob(result.responseB64)); _ro.ss = _mySSig; (result as any).responseB64 = btoa(JSON.stringify(_ro)); console.log('[StatSig] ss embedded in response body'); } catch (_ee) { console.warn('[StatSig] ss embed failed:', _ee); } } console.log('[StatSig-Emit]', _hdr.slice(0, 90)); await Clipboard.setStringAsync(kvTitled('response', contract.agreementId || '', _hdr + '\n' + result.responseB64)); } catch {}
                            recordPayload((contract.agreementId || ''), 'response', result.responseB64, 'out').catch(()=>{});
                            console.log('[Ceremony-Seller] Signed! Response:', result.responseB64.length, 'chars');
                            // Inscribe signed + tracking to Arweave (dispute evidence)
                            try {
                              const _sWallet = await loadMainWallet();
                              if (_sWallet) {
                                const _sPk = (await SecureStore.getItemAsync('kv_public_key')) || '';
                                await inscribeAgreementToArweave({
                                  agreementId: contract.agreementId || '',
                                  pubkey: _sPk,
                                  amount_sompi: Math.floor((contract.itemPriceKas + contract.sellerCommitmentKas) * 1e8),
                                  description: (contract.itemDescription || '') + (sellerTrackingNum.trim() ? ' | Tracking: ' + sellerTrackingNum.trim() : ''),
                                  network: _sWallet.network || 'testnet-10',
                                  status: 'Signed',
                                  frostAddress: contract.multisigAddress || '',
                                  signature: 'seller_signed_' + Date.now(),
                                  counterpartyPubkey: contract.buyerPubkey || '',
                                  buyerAmountSompi: Math.floor(contract.itemPriceKas * 1e8),
                                  sellerAmountSompi: Math.floor(contract.sellerCommitmentKas * 1e8),
                                  trackingNumber: sellerTrackingNum.trim() || undefined,
                                });
                                console.log('[Ceremony-Seller] Inscribed to Arweave' + (sellerTrackingNum.trim() ? ' with tracking: ' + sellerTrackingNum.trim() : ''));
                              }
                            } catch (e) { console.warn('[Ceremony-Seller] Arweave inscription failed (non-fatal):', e); }

                            Alert.alert('Signed! Response Copied', 'Send clipboard back to buyer.\nYour share: ' + (Number(result.verification.myAmount) / 1e8).toFixed(4) + ' KAS');
                          } catch (e) {
                            console.error('[Ceremony-Seller] Error:', e);
                            Alert.alert('Error', e instanceof Error ? e.message : 'Sign failed');
                          } finally { setIsLoading(false); }
                        }}
                        autoCapitalize="none"
                        autoCorrect={false}
                      />
                      {isLoading && <ActivityIndicator color="#4f46e5" />}
                      <Text style={{ color: '#94a3b8', fontSize: 11, textAlign: 'center' }}>{'Seller k is born and destroyed within the sign call (~ms)'}</Text>
                    </>
                  )}
                </View>
                      {sellerResponseB64 ? (
                        <TouchableOpacity
                          onPress={async () => { try { let _ss = ''; try { const _cj = (await AsyncStorage.getItem('kv_stat_chain_v1')) || '[]'; const _cr = JSON.parse(_cj).find((c: any) => c.agrId === (contract.agreementId || '')); _ss = (_cr && _cr.mySignature) || ''; } catch {} await Clipboard.setStringAsync(kvTitled('response', contract.agreementId || '', 'KV-STEP-6-RESPONSE|' + (contract.agreementId || '') + (_ss ? '|STATSIG:' + _ss : '') + '\n' + sellerResponseB64)); Alert.alert('Copied!', 'Send this to the buyer.'); } catch {} }}
                          style={{ backgroundColor: '#059669', borderRadius: 8, padding: 14, alignItems: 'center', marginTop: 8 }}
                        >
                          <Text style={{ color: '#fff', fontWeight: 'bold', fontSize: 14 }}>Copy Response & Send to Buyer</Text>
                        </TouchableOpacity>
                      ) : null}
            <View style={{ backgroundColor: '#f0fdf4', padding: 12, borderRadius: 8, marginBottom: 12, borderWidth: 1, borderColor: '#86efac' }}>
              <Text style={{ fontSize: 14, fontWeight: 'bold', color: '#166534', marginBottom: 6 }}>✓ Delivery Confirmed → Send to Seller</Text>
              <Text style={{ fontSize: 11, color: '#15803d' }}>AGR ID: {contract.agreementId}</Text>
              <Text style={{ fontSize: 11, color: '#15803d', marginTop: 2 }}>Arweave TX: {contract.partialReleaseTx || contract.arweaveTxId || 'pending...'}</Text>
              <TouchableOpacity 
                style={{ backgroundColor: '#22c55e', paddingVertical: 8, borderRadius: 8, marginTop: 8, alignItems: 'center' }}
                onPress={async () => {
                  try {
                    // Clipboard imported statically
                    const myR = await (async () => { try { const s = await SecureStore.getItemAsync('kv_frost_nonce_' + (contract.agreementId || '')); if (s) return JSON.parse(s).R_hex || ''; } catch {} return ''; })(); await Clipboard.setStringAsync(kvTitled('releasekey', contract.agreementId || '', 'AGR: ' + (contract.agreementId || '') + '\nR: ' + myR + '\nSIG: ' + (contract.partialReleaseTx || '') + '\nSeller: press Check for Release'));
                    Alert.alert('Copied', 'Send this to the seller so they can release funds');
                  } catch {}
                }}>
                <Text style={{ color: '#fff', fontWeight: 'bold', fontSize: 13 }}>📋 Copy Delivery Confirmation</Text>
              </TouchableOpacity>
            </View>
              <View style={styles.completeContainer}>
                <View style={styles.completeIcon}>
                  <CheckCircle size={rs.s(40)} color={COLORS.green600} />
                </View>
                <Text style={styles.completeTitle}>Transaction Complete!</Text>
                
                <View style={styles.completeSummary}>
                  <View style={styles.completeRow}>
                    <Text style={styles.completeLabel}>Item:</Text>
                    <Text style={styles.completeValue}>{contract.itemDescription}</Text>
                  </View>
                  <View style={styles.completeRow}>
                    <Text style={styles.completeLabel}>Payment transferred:</Text>
                    <Text style={[styles.completeValue, { color: COLORS.green700 }]}>
                      {contract.itemPriceKas} KASPA → Seller
                    </Text>
                  </View>
                  <View style={styles.completeDivider} />
                  <View style={styles.completeRow}>
                    <Text style={styles.completeSmallLabel}>Buyer commitment:</Text>
                    <Text style={styles.completeSmallValue}>Unlocked ✓</Text>
                  </View>
                  <View style={styles.completeRow}>
                    <Text style={styles.completeSmallLabel}>Seller commitment:</Text>
                    <Text style={styles.completeSmallValue}>Unlocked ✓</Text>
                  </View>
                </View>
                
                <TouchableOpacity style={styles.primaryBtn} onPress={onClose}>
                  <Text style={styles.primaryBtnText}>Close</Text>
                </TouchableOpacity>
              </View>
            </>)}
            
            {/* Step 6: Mutual Release */}
            {step === 6 && (
              <View>
                <View style={styles.stepHeader}>
                  <AlertTriangle size={rs.s(20)} color={COLORS.red700} />
                  <Text style={styles.stepTitle}>Problem? Let's Resolve It</Text>
                </View>
                
                <InfoBox title="How Mutual Release Works" variant="warning">
                  <Text style={{ fontSize: rs.font(11), color: COLORS.amber700 }}>
                    Since there's no third party holding funds, <Text style={{ fontWeight: 'bold' }}>both parties must agree</Text> to cancel and unlock funds.
                  </Text>
                </InfoBox>
                
                <ReleaseStatus
                  buyerRequested={buyerRequestedRelease}
                  sellerRequested={sellerRequestedRelease}
                />
                
                <View style={styles.warningBox}>
                  <Text style={styles.warningText}>
                    ⚠️ If you request release and the other party refuses, you'll be stuck until they agree (deadlock).
                  </Text>
                </View>
                
                <TouchableOpacity
                  style={[
                    styles.warningBtn,
                    ((role === 'buyer' && buyerRequestedRelease) || (role === 'seller' && sellerRequestedRelease)) && styles.primaryBtnDisabled
                  ]}
                  onPress={handleRequestRelease}
                  disabled={isLoading || (role === 'buyer' && buyerRequestedRelease) || (role === 'seller' && sellerRequestedRelease)}
                >
                  {isLoading ? (
                    <ActivityIndicator color={COLORS.white} />
                  ) : (
                    <Text style={styles.warningBtnText}>
                      {(role === 'buyer' && buyerRequestedRelease) || (role === 'seller' && sellerRequestedRelease)
                        ? '⏳ Waiting for other party...'
                        : 'Request Mutual Release (Cancel Transaction)'}
                    </Text>
                  )}
                </TouchableOpacity>
                
                {((role === 'buyer' && sellerRequestedRelease && !buyerRequestedRelease) ||
                  (role === 'seller' && buyerRequestedRelease && !sellerRequestedRelease)) && (
                  <View style={styles.otherRequestedBox}>
                    <Text style={styles.otherRequestedTitle}>Other party wants to cancel</Text>
                    <Text style={styles.otherRequestedText}>
                      You can agree to cancel (funds return to each owner) or enter dispute to negotiate a different split.
                    </Text>
                    <View style={styles.otherRequestedButtons}>
                      <TouchableOpacity
                        style={[styles.smallBtn, { backgroundColor: COLORS.green600 }]}
                        onPress={handleRequestRelease}
                      >
                        <Text style={styles.smallBtnText}>✓ Agree to Cancel</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={[styles.smallBtn, { backgroundColor: COLORS.amber600 }]}
                        onPress={handleEnterDispute}
                      >
                        <Text style={styles.smallBtnText}>🐌 Enter Dispute</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                )}
                
                <TouchableOpacity
                  style={styles.backLink}
                  onPress={() => setStep(4)}
                >
                  <Text style={styles.backLinkText}>← Go back and complete transaction instead</Text>
                </TouchableOpacity>
              </View>
            )}
            
            {/* Step 7: Mutual Release Complete */}
            {step === 7 && (
              <View style={styles.completeContainer}>
                <View style={[styles.completeIcon, { backgroundColor: COLORS.green100 }]}>
                  <CheckCircle size={rs.s(40)} color={COLORS.green600} />
                </View>
                <Text style={[styles.completeTitle, { color: COLORS.green700 }]}>
                  {contract.releaseTxId ? 'Release Complete!' : 'Mutually Released'}
                </Text>
                
                <View style={styles.completeSummary}>
                  <View style={styles.completeRow}>
                    <Text style={styles.completeLabel}>Item:</Text>
                    <Text style={styles.completeValue}>{contract.itemDescription}</Text>
                  </View>
                  <View style={styles.completeRow}>
                    <Text style={styles.completeLabel}>Payment:</Text>
                    <Text style={[styles.completeValue, { color: COLORS.green700 }]}>
                      {contract.releaseTxId 
                        ? `${contract.itemPriceKas + contract.sellerCommitmentKas} KASPA released`
                        : 'No transfer (cancelled)'
                      }
                    </Text>
                  </View>
                  {contract.releaseTxId && (
                    <View style={styles.completeRow}>
                      <Text style={styles.completeLabel}>TX ID:</Text>
                      <Text style={[styles.completeValue, { fontFamily: 'monospace', fontSize: rs.font(10) }]}>
                        {contract.releaseTxId.slice(0, 16)}...
                      </Text>
                    </View>
                  )}
                </View>
                
                {contract.releaseExplorerUrl && (
                  <TouchableOpacity
                    style={[styles.secondaryBtn, { marginBottom: rs.s(12) }]}
                    onPress={() => Linking.openURL(contract.releaseExplorerUrl!)}
                  >
                    <Text style={styles.secondaryBtnText}>View on Explorer →</Text>
                  </TouchableOpacity>
                )}
                
                <TouchableOpacity
                  style={[styles.primaryBtn, { backgroundColor: contract.releaseTxId ? COLORS.green600 : COLORS.amber600 }]}
                  onPress={onClose}
                >
                  <Text style={styles.primaryBtnText}>Close</Text>
                </TouchableOpacity>
              </View>
            )}
            
            {/* Step 8: Dispute / Snail Poison */}
            {step === 8 && (
              <View>
                <View style={styles.disputeHeader}>
                  <View style={styles.snailIcon}>
                    <Text style={styles.snailIconEmoji}>🐌</Text>
                  </View>
                  <View>
                    <Text style={styles.disputeTitle}>Dispute - Snail Poison</Text>
                    <Text style={styles.disputeSubtitle}>Both parties must agree on fund split</Text>
                  </View>
                </View>
                
                <InfoBox title="🐌 Snail Poison Active" variant="warning">
                  <Text style={{ fontSize: rs.font(10), color: COLORS.amber700 }}>
                    • Reputation drains -5/day for both parties{'\n'}
                    • Platform actions are rate-limited{'\n'}
                    • Cannot create new agreements when rep &lt; 20{'\n'}
                    • Only resolved when both sign agreeing on split
                  </Text>
                </InfoBox>
                
                <View style={styles.disputeFundsBox}>
                  <Text style={styles.disputeFundsTitle}>💰 Funds in FROST Address</Text>
                  <View style={[styles.disputeFundsRow, { backgroundColor: COLORS.green100 }]}>
                    <Text style={styles.disputeFundsLabel}>Buyer posted:</Text>
                    <Text style={styles.disputeFundsValue}>{contract.itemPriceKas} KASPA</Text>
                  </View>
                  <View style={[styles.disputeFundsRow, { backgroundColor: COLORS.blue100 }]}>
                    <Text style={[styles.disputeFundsLabel, { color: COLORS.blue700 }]}>Seller posted:</Text>
                    <Text style={[styles.disputeFundsValue, { color: COLORS.blue800 }]}>{contract.sellerCommitmentKas} KASPA</Text>
                  </View>
                  <View style={[styles.disputeFundsRow, { backgroundColor: COLORS.indigo100, borderWidth: 2, borderColor: COLORS.indigo300 }]}>
                    <Text style={[styles.disputeFundsLabel, { color: COLORS.indigo700, fontWeight: 'bold' }]}>Total:</Text>
                    <Text style={[styles.disputeFundsValue, { color: COLORS.indigo800 }]}>
                      {contract.itemPriceKas + contract.sellerCommitmentKas} KASPA
                    </Text>
                  </View>
                  <Text style={styles.disputeFundsNote}>
                    Funds are NOT frozen. Both signatures can release anytime.
                  </Text>
                </View>
                
                <View style={styles.proposeSplitBox}>
                  <Text style={styles.proposeSplitTitle}>Propose Split</Text>
                  <View style={styles.proposeSplitInputs}>
                    <View style={styles.proposeSplitInput}>
                      <Text style={styles.proposeSplitLabel}>Buyer Gets (KAS)</Text>
                      <TextInput
                        style={[styles.input, { borderColor: COLORS.green200 }]}
                        value={proposedSplit.buyerGets.toString()}
                        onChangeText={(text) => {
                          const val = parseInt(text) || 0;
                          setProposedSplit({
                            buyerGets: val,
                            sellerGets: (contract.itemPriceKas + contract.sellerCommitmentKas) - val,
                          });
                        }}
                        keyboardType="numeric"
                      />
                    </View>
                    <View style={styles.proposeSplitInput}>
                      <Text style={styles.proposeSplitLabel}>Seller Gets (KAS)</Text>
                      <TextInput
                        style={[styles.input, { borderColor: COLORS.blue200 }]}
                        value={proposedSplit.sellerGets.toString()}
                        onChangeText={(text) => {
                          const val = parseInt(text) || 0;
                          setProposedSplit({
                            sellerGets: val,
                            buyerGets: (contract.itemPriceKas + contract.sellerCommitmentKas) - val,
                          });
                        }}
                        keyboardType="numeric"
                      />
                    </View>
                  </View>
                  
                  <View style={styles.quickSplitRow}>
                    <TouchableOpacity
                      style={styles.quickSplitBtn}
                      onPress={() => setProposedSplit({
                        buyerGets: contract.itemPriceKas,
                        sellerGets: contract.sellerCommitmentKas,
                      })}
                    >
                      <Text style={styles.quickSplitBtnText}>Each gets own</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.quickSplitBtn}
                      onPress={() => {
                        const total = contract.itemPriceKas + contract.sellerCommitmentKas;
                        setProposedSplit({
                          buyerGets: Math.floor(total / 2),
                          sellerGets: Math.ceil(total / 2),
                        });
                      }}
                    >
                      <Text style={styles.quickSplitBtnText}>50/50 split</Text>
                    </TouchableOpacity>
                  </View>
                  
                  <TouchableOpacity style={styles.primaryBtn} onPress={handleProposeSplit}>
                    <Text style={styles.primaryBtnText}>Propose This Split</Text>
                  </TouchableOpacity>
                </View>
                
                <TouchableOpacity
                  style={styles.backLink}
                  onPress={() => setStep(6)}
                >
                  <Text style={styles.backLinkText}>← Back to release options</Text>
                </TouchableOpacity>
            {showBalanceSheet && <IOUBalanceSheetModal visible={showBalanceSheet} onClose={() => setShowBalanceSheet(false)} />}
              </View>
            )}
          </ScrollView>
        </View>
      </View>
      
      {/* IOU Balance Sheet Modal */}
      <IOUBalanceSheetModal
        visible={iouModalVisible}
        frostAgreementId={`frost_${contract.multisigAddress?.slice(0, 12) || 'pending'}`}
        frostTxId={contract.buyerLockTxId || contract.sellerLockTxId || ''}
        frostAddress={contract.multisigAddress || ''}
        myPubkey={userPubkey || ''}
        myAddress={myAddress || ''}
        myCollateralSompi={BigInt(Math.round((role === 'buyer' ? contract.itemPriceKas : contract.sellerCommitmentKas) * 1e8))}
        counterpartyPubkey={contract.counterpartyPubkey || ''}
        counterpartyAddress={counterpartyAddress || ''}
        counterpartyCollateralSompi={BigInt(Math.round((role === 'buyer' ? contract.sellerCommitmentKas : contract.itemPriceKas) * 1e8))}
        counterpartyAlias={role === 'buyer' ? 'Seller' : 'Buyer'}
        onClose={() => setIouModalVisible(false)}
      />
    {/* DOSSIER PANEL: on-device record of every payload for one agreement. Copy = clipboard only (low automation). Explain = layman text. */}
    <Modal visible={!!dossierAgrId} animationType="slide" transparent onRequestClose={() => setDossierAgrId(null)}>
      <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'flex-end' }}>
        <View style={{ backgroundColor: '#fff', borderTopLeftRadius: 16, borderTopRightRadius: 16, padding: 16, maxHeight: '82%' }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
            <Text style={{ fontSize: rs.font(14), fontWeight: '900', color: '#1e293b', flex: 1 }} numberOfLines={1}>Payloads — {dossierData?.description || ''}</Text>
            <TouchableOpacity onPress={() => setDossierAgrId(null)} style={{ paddingHorizontal: 10, paddingVertical: 4 }}><Text style={{ fontSize: rs.font(16), color: '#64748b', fontWeight: 'bold' }}>✕</Text></TouchableOpacity>
          </View>
          <Text style={{ fontSize: rs.font(10), color: '#94a3b8', marginBottom: 10 }}>Everything pasted or created for this agreement, kept on this device. Copy any item and paste it where needed. Tap Explain for a plain-language description.</Text>
          <ScrollView style={{ maxHeight: 460 }}>
            {(!dossierData || !dossierData.slots || dossierData.slots.length === 0) ? (
              <Text style={{ fontSize: rs.font(12), color: '#78716c', textAlign: 'center', paddingVertical: 24 }}>No payloads captured yet for this agreement.</Text>
            ) : dossierData.slots.map((slot: any, idx: number) => {
              const LABELS: Record<string,string> = { proposal: 'Proposal (offer to trade)', templates: '🟧 Safety Net (refund + cancel)', cosig: '🟩 Approvals (co-signatures)', response: 'Seller Response', kill: '🟪 Cancel Ticket (kill tx)' };
              const label = LABELS[slot.kind] || slot.kind;
              const isExplained = dossierExplain === slot.kind;
              return (
                <View key={slot.kind + idx} style={{ borderWidth: 1, borderColor: '#e2e8f0', borderRadius: 12, padding: 10, marginBottom: 8 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                    <Text style={{ fontSize: rs.font(12), fontWeight: 'bold', color: '#334155', flex: 1 }}>{label}</Text>
                    <View style={{ backgroundColor: slot.dir === 'in' ? '#dbeafe' : '#dcfce7', borderRadius: 8, paddingHorizontal: 6, paddingVertical: 1, marginLeft: 6 }}>
                      <Text style={{ fontSize: rs.font(8), fontWeight: 'bold', color: slot.dir === 'in' ? '#1e40af' : '#166534' }}>{slot.dir === 'in' ? 'RECEIVED' : 'CREATED'}</Text>
                    </View>
                  </View>
                  <Text style={{ fontSize: rs.font(8), color: '#94a3b8', marginTop: 2 }}>{slot.at ? new Date(slot.at).toLocaleString() : ''}</Text>
                  <View style={{ flexDirection: 'row', marginTop: 8 }}>
                    <TouchableOpacity onPress={async () => { try { await Clipboard.setStringAsync(kvTitled(((({ proposal: 'proposal', templates: 'templates', cosig: 'cosig', response: 'response', kill: 'kill' } as any)[slot.kind]) || 'payload') as any, (dossierData && dossierData.agrId) || '', slot.text, label)); Alert.alert('Copied', label + ' is on your clipboard. Paste it where needed (or tap the banner Paste button).'); } catch {} }} style={{ backgroundColor: '#4f46e5', borderRadius: 8, paddingVertical: 8, paddingHorizontal: 14, marginRight: 8 }}>
                      <Text style={{ color: '#fff', fontSize: rs.font(11), fontWeight: 'bold' }}>Copy</Text>
                    </TouchableOpacity>
                    <TouchableOpacity onPress={() => setDossierExplain(isExplained ? null : slot.kind)} style={{ backgroundColor: isExplained ? '#e0e7ff' : '#f1f5f9', borderRadius: 8, paddingVertical: 8, paddingHorizontal: 14 }}>
                      <Text style={{ color: '#4f46e5', fontSize: rs.font(11), fontWeight: 'bold' }}>{isExplained ? 'Hide' : 'Explain'}</Text>
                    </TouchableOpacity>
                  </View>
                  {isExplained ? (<Text style={{ fontSize: rs.font(10), color: '#475569', marginTop: 8, lineHeight: rs.font(14) }}>{DOSSIER_EXPLAIN[slot.kind] || 'No description available.'}</Text>) : null}
                </View>
              );
            })}
          </ScrollView>
        </View>
      </View>
    </Modal>
    {/* SHIP-HELPER PANEL: guided, recommended-practice shipping. App does NOT verify or buy labels. */}
    <Modal visible={!!shipAgrId} animationType="slide" transparent onRequestClose={() => setShipAgrId(null)}>
      <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'flex-end' }}>
        <View style={{ backgroundColor: '#fff', borderTopLeftRadius: 16, borderTopRightRadius: 16, padding: 16, maxHeight: '88%' }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
            <Text style={{ fontSize: rs.font(14), fontWeight: '900', color: '#1e293b' }}>Shipping Helper</Text>
            <TouchableOpacity onPress={() => setShipAgrId(null)} style={{ paddingHorizontal: 10, paddingVertical: 4 }}><Text style={{ fontSize: rs.font(16), color: '#64748b', fontWeight: 'bold' }}>✕</Text></TouchableOpacity>
          </View>
          <Text style={{ fontSize: rs.font(10), color: '#b45309', backgroundColor: '#fffbeb', borderColor: '#fde68a', borderWidth: 1, borderRadius: 8, padding: 8, marginBottom: 10, lineHeight: rs.font(14) }}>Recommended practice, not verified by the app. Ship to a carrier PICKUP POINT (not a home address) to protect privacy and reduce fraud. Your enforced protection is the collateral + reputation system.</Text>
          <ScrollView style={{ maxHeight: 500 }}>
            <Text style={{ fontSize: rs.font(11), fontWeight: 'bold', color: '#334155', marginBottom: 4 }}>Carrier</Text>
            <View style={{ flexDirection: 'row', marginBottom: 10 }}>
              {(['UPS','USPS','FedEx','DHL'] as const).map(c => (
                <TouchableOpacity key={c} onPress={() => setShipCarrier(c)} style={{ flex: 1, backgroundColor: shipCarrier === c ? '#4f46e5' : '#f1f5f9', borderRadius: 8, paddingVertical: 8, marginRight: 4, alignItems: 'center' }}>
                  <Text style={{ fontSize: rs.font(10), fontWeight: 'bold', color: shipCarrier === c ? '#fff' : '#475569' }}>{c}</Text>
                </TouchableOpacity>
              ))}
            </View>
            <Text style={{ fontSize: rs.font(11), fontWeight: 'bold', color: '#334155', marginBottom: 4 }}>Pickup point (near the buyer - not a home address)</Text>
            <TextInput value={shipPickup} onChangeText={setShipPickup} placeholder={'e.g. ' + shipCarrier + ' Access Point, 123 Main St, City'} multiline style={{ borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 8, padding: 8, fontSize: rs.font(11), minHeight: 44, marginBottom: 10 }} />
            <Text style={{ fontSize: rs.font(11), fontWeight: 'bold', color: '#334155', marginBottom: 4 }}>Declared weight / size (optional)</Text>
            <TextInput value={shipWeight} onChangeText={setShipWeight} placeholder='e.g. 1.5 lb, 10x8x4 in' style={{ borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 8, padding: 8, fontSize: rs.font(11), marginBottom: 10 }} />
            <Text style={{ fontSize: rs.font(11), fontWeight: 'bold', color: '#334155', marginBottom: 4 }}>Tracking # (after buying the label)</Text>
            <TextInput value={shipTracking} onChangeText={setShipTracking} placeholder='paste tracking number here' autoCapitalize='characters' style={{ borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 8, padding: 8, fontSize: rs.font(11), marginBottom: 12 }} />
            <TouchableOpacity onPress={() => { try { Linking.openURL(SHIP_CARRIER_URL[shipCarrier]); } catch {} }} style={{ backgroundColor: '#0ea5e9', borderRadius: 8, paddingVertical: 10, alignItems: 'center', marginBottom: 8 }}>
              <Text style={{ color: '#fff', fontSize: rs.font(11), fontWeight: 'bold' }}>Open {shipCarrier} to buy the label</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={async () => { try { await Clipboard.setStringAsync(buildShipMessage()); Alert.alert('Copied', 'Shipping message copied. DM it to your counterparty.'); } catch {} }} style={{ backgroundColor: '#4f46e5', borderRadius: 8, paddingVertical: 10, alignItems: 'center', marginBottom: 4 }}>
              <Text style={{ color: '#fff', fontSize: rs.font(11), fontWeight: 'bold' }}>Copy shipping message for DM</Text>
            </TouchableOpacity>
            <Text style={{ fontSize: rs.font(9), color: '#94a3b8', textAlign: 'center', marginTop: 6, marginBottom: 4 }}>The app does not buy labels or verify shipping. Buy the label on the carrier site; keep any video peer-to-peer.</Text>
          </ScrollView>
        </View>
      </View>
    </Modal>
    </Modal>
  );
};

// ============================================================================
// STYLES
// ============================================================================
const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.7)',
    justifyContent: 'flex-end',
  },
  modal: {
    backgroundColor: COLORS.cardBg,
    borderTopLeftRadius: rs.s(24),
    borderTopRightRadius: rs.s(24),
    width: '100%',
    maxHeight: '92%',
    minHeight: '80%',
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: rs.s(20),
    borderBottomWidth: 1,
    borderBottomColor: COLORS.stone200,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: rs.s(10),
  },
  headerTitle: {
    fontSize: rs.font(18),
    fontWeight: '900',
    color: COLORS.indigo900,
  },
  closeBtn: {
    padding: rs.s(4),
  },
  content: {
    flex: 1,
  },
  contentContainer: {
    padding: rs.s(20),
    paddingBottom: rs.s(40),
  },
  
  snailWarning: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: rs.s(12),
    backgroundColor: COLORS.amber100,
    borderRadius: rs.s(12),
    borderWidth: 2,
    borderColor: COLORS.amber400,
    padding: rs.s(12),
    marginBottom: rs.s(16),
  },
  snailEmoji: {
    fontSize: rs.font(24),
  },
  snailContent: {
    flex: 1,
  },
  snailTitle: {
    fontSize: rs.font(13),
    fontWeight: 'bold',
    color: COLORS.amber800,
    marginBottom: rs.s(4),
  },
  snailText: {
    fontSize: rs.font(11),
    color: COLORS.amber700,
    lineHeight: rs.font(16),
  },
  snailNote: {
    fontSize: rs.font(10),
    color: COLORS.amber600,
    marginTop: rs.s(4),
  },
  
  stepList: {
    gap: rs.s(12),
  },
  stepItem: {
    flexDirection: 'row',
    gap: rs.s(12),
  },
  stepCircle: {
    width: rs.s(24),
    height: rs.s(24),
    borderRadius: rs.s(12),
    backgroundColor: COLORS.indigo600,
    justifyContent: 'center',
    alignItems: 'center',
  },
  stepCircleText: {
    fontSize: rs.font(11),
    fontWeight: 'bold',
    color: COLORS.white,
  },
  stepInfo: {
    flex: 1,
  },
  stepItemTitle: {
    fontSize: rs.font(13),
    fontWeight: 'bold',
    color: COLORS.indigo800,
  },
  stepItemDesc: {
    fontSize: rs.font(11),
    color: COLORS.indigo600,
    marginTop: rs.s(2),
  },
  stepItemNote: {
    fontSize: rs.font(10),
    color: COLORS.indigo500,
    marginTop: rs.s(2),
  },
  
  outcomeList: {
    gap: rs.s(8),
  },
  outcomeItem: {
    flexDirection: 'row',
    gap: rs.s(8),
  },
  outcomeCheck: {
    fontSize: rs.font(12),
    color: COLORS.green600,
    fontWeight: 'bold',
  },
  outcomeWait: {
    fontSize: rs.font(12),
  },
  outcomeText: {
    flex: 1,
    fontSize: rs.font(11),
    color: COLORS.amber700,
  },
  outcomeNote: {
    fontSize: rs.font(10),
    color: COLORS.amber600,
    fontStyle: 'italic',
    marginTop: rs.s(8),
  },
  
  formSection: {
    borderTopWidth: 1,
    borderTopColor: COLORS.stone200,
    paddingTop: rs.s(16),
    marginTop: rs.s(16),
  },
  formTitle: {
    fontSize: rs.font(14),
    fontWeight: 'bold',
    color: COLORS.stone700,
    marginBottom: rs.s(12),
  },
  inputGroup: {
    marginBottom: rs.s(12),
  },
  inputRow: {
    flexDirection: 'row',
    gap: rs.s(12),
  },
  inputLabel: {
    fontSize: rs.font(12),
    fontWeight: 'bold',
    color: COLORS.stone600,
    marginBottom: rs.s(4),
  },
  input: {
    backgroundColor: COLORS.white,
    borderWidth: 1,
    borderColor: COLORS.indigo200,
    borderRadius: rs.s(12),
    paddingHorizontal: rs.s(14),
    paddingVertical: rs.s(12),
    fontSize: rs.font(14),
    color: COLORS.stone800,
  },
  textArea: {
    minHeight: rs.s(64),
    textAlignVertical: 'top',
  },
  inputNote: {
    fontSize: rs.font(10),
    color: COLORS.stone400,
    marginTop: rs.s(4),
  },
  
  summaryBox: {
    backgroundColor: COLORS.stone100,
    borderRadius: rs.s(12),
    padding: rs.s(16),
    marginBottom: rs.s(16),
  },
  summaryTitle: {
    fontSize: rs.font(13),
    fontWeight: 'bold',
    color: COLORS.stone700,
    marginBottom: rs.s(12),
  },
  summaryGrid: {
    flexDirection: 'row',
    gap: rs.s(8),
    marginBottom: rs.s(12),
  },
  summaryItem: {
    flex: 1,
    borderRadius: rs.s(8),
    padding: rs.s(10),
  },
  summaryItemLabel: {
    fontSize: rs.font(10),
    color: COLORS.green600,
  },
  summaryItemValue: {
    fontSize: rs.font(18),
    fontWeight: '900',
    marginTop: rs.s(4),
  },
  
  primaryBtn: {
    backgroundColor: COLORS.indigo600,
    borderRadius: rs.s(12),
    paddingVertical: rs.s(16),
    alignItems: 'center',
  },
  primaryBtnDisabled: {
    backgroundColor: COLORS.stone300,
  },
  primaryBtnText: {
    fontSize: rs.font(14),
    fontWeight: 'bold',
    color: COLORS.white,
  },
  secondaryBtn: {
    backgroundColor: COLORS.stone100,
    borderWidth: 1,
    borderColor: COLORS.stone300,
    borderRadius: rs.s(12),
    paddingVertical: rs.s(14),
    alignItems: 'center',
  },
  secondaryBtnText: {
    fontSize: rs.font(14),
    fontWeight: '600',
    color: COLORS.stone700,
  },
  successBtn: {
    backgroundColor: COLORS.green600,
    borderRadius: rs.s(12),
    paddingVertical: rs.s(18),
    alignItems: 'center',
  },
  successBtnText: {
    fontSize: rs.font(16),
    fontWeight: 'bold',
    color: COLORS.white,
  },
  warningBtn: {
    backgroundColor: COLORS.amber600,
    borderRadius: rs.s(12),
    paddingVertical: rs.s(14),
    alignItems: 'center',
    marginBottom: rs.s(12),
  },
  warningBtnText: {
    fontSize: rs.font(14),
    fontWeight: 'bold',
    color: COLORS.white,
  },
  smallBtn: {
    flex: 1,
    borderRadius: rs.s(8),
    paddingVertical: rs.s(10),
    alignItems: 'center',
  },
  smallBtnText: {
    fontSize: rs.font(12),
    fontWeight: 'bold',
    color: COLORS.white,
  },
  
  contractSummary: {
    backgroundColor: COLORS.stone50,
    borderRadius: rs.s(12),
    padding: rs.s(16),
    marginBottom: rs.s(20),
  },
  contractRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: rs.s(8),
  },
  contractLabel: {
    fontSize: rs.font(13),
    color: COLORS.stone600,
  },
  contractValue: {
    fontSize: rs.font(13),
    fontWeight: 'bold',
    color: COLORS.stone800,
  },
  
  roleGrid: {
    flexDirection: 'row',
    gap: rs.s(16),
  },
  roleCard: {
    flex: 1,
    padding: rs.s(24),
    borderRadius: rs.s(16),
    borderWidth: 2,
    alignItems: 'center',
  },
  roleTitle: {
    fontSize: rs.font(14),
    fontWeight: 'bold',
    marginTop: rs.s(8),
  },
  roleDesc: {
    fontSize: rs.font(11),
    marginTop: rs.s(4),
  },
  
  stepTitle: {
    fontSize: rs.font(16),
    fontWeight: 'bold',
    color: COLORS.indigo800,
    marginBottom: rs.s(16),
  },
  stepHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: rs.s(8),
    marginBottom: rs.s(16),
  },
  
  multisigBox: {
    backgroundColor: COLORS.indigo100,
    borderRadius: rs.s(12),
    borderWidth: 2,
    borderColor: COLORS.indigo300,
    padding: rs.s(16),
    marginBottom: rs.s(16),
  },
  multisigLabel: {
    fontSize: rs.font(11),
    fontWeight: 'bold',
    color: COLORS.indigo600,
    textTransform: 'uppercase',
    marginBottom: rs.s(8),
  },
  multisigAddress: {
    backgroundColor: COLORS.white,
    borderRadius: rs.s(8),
    padding: rs.s(12),
    marginBottom: rs.s(8),
  },
  multisigAddressText: {
    fontSize: rs.font(11),
    fontFamily: 'monospace',
    color: COLORS.indigo900,
  },
  multisigNote: {
    fontSize: rs.font(10),
    color: COLORS.indigo500,
  },
  inscriptionNote: {
    fontSize: rs.font(10),
    color: COLORS.green600,
    marginTop: rs.s(6),
    fontFamily: 'monospace',
  },
  
  lockStatus: {
    backgroundColor: COLORS.stone50,
    borderRadius: rs.s(12),
    padding: rs.s(16),
    marginBottom: rs.s(16),
  },
  lockStatusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: rs.s(8),
    marginBottom: rs.s(8),
  },
  lockDot: {
    width: rs.s(16),
    height: rs.s(16),
    borderRadius: rs.s(8),
    backgroundColor: COLORS.amber400,
  },
  lockDotActive: {
    backgroundColor: COLORS.green500,
  },
  lockStatusText: {
    fontSize: rs.font(13),
    color: COLORS.stone700,
  },
  
  flowBox: {
    backgroundColor: COLORS.stone50,
    borderRadius: rs.s(12),
    padding: rs.s(16),
    marginBottom: rs.s(16),
  },
  flowTitle: {
    fontSize: rs.font(13),
    fontWeight: 'bold',
    color: COLORS.stone700,
    marginBottom: rs.s(12),
  },
  flowRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderRadius: rs.s(8),
    padding: rs.s(10),
    marginBottom: rs.s(8),
  },
  flowLabel: {
    fontSize: rs.font(12),
    color: COLORS.green700,
  },
  flowArrow: {
    fontSize: rs.font(14),
    color: COLORS.stone400,
  },
  flowValue: {
    fontSize: rs.font(12),
    fontWeight: 'bold',
    color: COLORS.green800,
  },
  
  releasePreview: {
    backgroundColor: COLORS.stone50,
    borderRadius: rs.s(16),
    padding: rs.s(24),
    alignItems: 'center',
    marginBottom: rs.s(16),
  },
  releasePreviewLabel: {
    fontSize: rs.font(12),
    color: COLORS.stone500,
    marginBottom: rs.s(4),
  },
  releasePreviewAmount: {
    fontSize: rs.font(36),
    fontWeight: '900',
    color: COLORS.amber900,
  },
  releasePreviewNote: {
    fontSize: rs.font(11),
    color: COLORS.stone400,
    marginTop: rs.s(8),
  },
  
  waitingBox: {
    backgroundColor: COLORS.blue50,
    borderRadius: rs.s(16),
    padding: rs.s(24),
    alignItems: 'center',
    marginBottom: rs.s(16),
  },
  waitingText: {
    fontSize: rs.font(13),
    color: COLORS.blue700,
    marginTop: rs.s(8),
  },
  waitingNote: {
    fontSize: rs.font(11),
    color: COLORS.blue500,
    marginTop: rs.s(8),
    textAlign: 'center',
  },
  
  iouBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#f3e8ff',
    borderWidth: 1,
    borderColor: '#c084fc',
    borderRadius: rs.s(12),
    paddingVertical: rs.s(14),
    paddingHorizontal: rs.s(20),
    marginTop: rs.s(12),
    gap: rs.s(8),
  },
  iouBtnText: {
    fontSize: rs.font(14),
    fontWeight: '600',
    color: '#7c3aed',
  },
  iouBtnDisabled: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#f5f5f4',
    borderWidth: 1,
    borderColor: '#d6d3d1',
    borderRadius: rs.s(12),
    paddingVertical: rs.s(14),
    paddingHorizontal: rs.s(20),
    marginTop: rs.s(12),
    gap: rs.s(8),
    opacity: 0.6,
  },
  iouBtnTextDisabled: {
    fontSize: rs.font(14),
    fontWeight: '600',
    color: '#78716c',
  },
  
  problemLink: {
    alignItems: 'center',
    paddingVertical: rs.s(12),
  },
  problemLinkText: {
    fontSize: rs.font(13),
    color: COLORS.red600,
    textDecorationLine: 'underline',
  },
  backLink: {
    alignItems: 'center',
    paddingVertical: rs.s(12),
  },
  backLinkText: {
    fontSize: rs.font(13),
    color: COLORS.indigo600,
    textDecorationLine: 'underline',
  },
  
  completeContainer: {
    alignItems: 'center',
  },
  completeIcon: {
    width: rs.s(80),
    height: rs.s(80),
    backgroundColor: COLORS.green100,
    borderRadius: rs.s(40),
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: rs.s(16),
  },
  completeTitle: {
    fontSize: rs.font(22),
    fontWeight: '900',
    color: COLORS.green700,
    marginBottom: rs.s(20),
  },
  completeSummary: {
    backgroundColor: COLORS.stone50,
    borderRadius: rs.s(12),
    padding: rs.s(16),
    width: '100%',
    marginBottom: rs.s(20),
  },
  completeRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: rs.s(8),
  },
  completeLabel: {
    fontSize: rs.font(13),
    color: COLORS.stone500,
  },
  completeValue: {
    fontSize: rs.font(13),
    fontWeight: 'bold',
    color: COLORS.stone800,
  },
  completeDivider: {
    height: 1,
    backgroundColor: COLORS.stone200,
    marginVertical: rs.s(8),
  },
  completeSmallLabel: {
    fontSize: rs.font(11),
    color: COLORS.stone400,
  },
  completeSmallValue: {
    fontSize: rs.font(11),
    color: COLORS.green600,
  },
  
  warningBox: {
    backgroundColor: COLORS.red100,
    borderWidth: 1,
    borderColor: COLORS.red300,
    borderRadius: rs.s(12),
    padding: rs.s(12),
    marginBottom: rs.s(16),
  },
  warningText: {
    fontSize: rs.font(11),
    color: COLORS.red800,
    textAlign: 'center',
    fontWeight: 'bold',
  },
  
  otherRequestedBox: {
    backgroundColor: COLORS.amber100,
    borderRadius: rs.s(12),
    borderWidth: 2,
    borderColor: COLORS.amber300,
    padding: rs.s(16),
    marginBottom: rs.s(12),
  },
  otherRequestedTitle: {
    fontSize: rs.font(13),
    fontWeight: 'bold',
    color: COLORS.amber800,
    marginBottom: rs.s(4),
  },
  otherRequestedText: {
    fontSize: rs.font(11),
    color: COLORS.amber700,
    marginBottom: rs.s(12),
  },
  otherRequestedButtons: {
    flexDirection: 'row',
    gap: rs.s(8),
  },
  
  disputeHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: rs.s(12),
    marginBottom: rs.s(16),
  },
  snailIcon: {
    width: rs.s(48),
    height: rs.s(48),
    backgroundColor: COLORS.amber100,
    borderRadius: rs.s(24),
    justifyContent: 'center',
    alignItems: 'center',
  },
  snailIconEmoji: {
    fontSize: rs.font(24),
  },
  disputeTitle: {
    fontSize: rs.font(18),
    fontWeight: '900',
    color: COLORS.amber700,
  },
  disputeSubtitle: {
    fontSize: rs.font(11),
    color: COLORS.amber600,
  },
  disputeFundsBox: {
    backgroundColor: COLORS.stone50,
    borderRadius: rs.s(12),
    padding: rs.s(16),
    marginBottom: rs.s(16),
  },
  disputeFundsTitle: {
    fontSize: rs.font(13),
    fontWeight: 'bold',
    color: COLORS.stone700,
    marginBottom: rs.s(12),
  },
  disputeFundsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    borderRadius: rs.s(8),
    padding: rs.s(10),
    marginBottom: rs.s(8),
  },
  disputeFundsLabel: {
    fontSize: rs.font(12),
    color: COLORS.green700,
  },
  disputeFundsValue: {
    fontSize: rs.font(14),
    fontWeight: 'bold',
    color: COLORS.green800,
  },
  disputeFundsNote: {
    fontSize: rs.font(10),
    color: COLORS.stone500,
    textAlign: 'center',
    marginTop: rs.s(4),
  },
  proposeSplitBox: {
    backgroundColor: COLORS.white,
    borderRadius: rs.s(12),
    borderWidth: 1,
    borderColor: COLORS.indigo200,
    padding: rs.s(16),
    marginBottom: rs.s(16),
  },
  proposeSplitTitle: {
    fontSize: rs.font(14),
    fontWeight: 'bold',
    color: COLORS.indigo800,
    marginBottom: rs.s(12),
  },
  proposeSplitInputs: {
    flexDirection: 'row',
    gap: rs.s(12),
    marginBottom: rs.s(12),
  },
  proposeSplitInput: {
    flex: 1,
  },
  proposeSplitLabel: {
    fontSize: rs.font(10),
    color: COLORS.stone500,
    marginBottom: rs.s(4),
  },
  quickSplitRow: {
    flexDirection: 'row',
    gap: rs.s(8),
    marginBottom: rs.s(12),
  },
  quickSplitBtn: {
    flex: 1,
    backgroundColor: COLORS.stone100,
    borderRadius: rs.s(8),
    padding: rs.s(10),
    alignItems: 'center',
  },
  quickSplitBtnText: {
    fontSize: rs.font(11),
    color: COLORS.stone700,
  },
});

export default NeighborAgreement;
