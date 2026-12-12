// ============================================================================
// KASVILLAGE EXPO - TOWN HALL SCREEN
// ============================================================================
// Town Hall features:
// - Verification search (check any APT/address/DApp/user stats)
// - SEND: Submit codebase/content for verification → Town Hall generates SNARK proof
// - RECEIVE: Your proofs (on-phone; verifiable at /api/verify/*-check)
// - User Stats verification (prove stats are real)
// - DApp/Store rule compliance verification
// - APT conflict resolution (same number → prompt change)
// - All verification events stored
// ============================================================================

import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  TextInput,
  StyleSheet,
  Dimensions,
  PixelRatio,
  ScrollView,
  Alert,
  ActivityIndicator,
  StatusBar,
  Modal,
  Linking,
} from 'react-native';
import Svg, {
  Rect,
  Circle,
  Path,
  G,
  Polygon,
  Ellipse,
  Line,
} from 'react-native-svg';
import * as Clipboard from 'expo-clipboard';
import * as FileSystem from 'expo-file-system';
import * as SecureStore from 'expo-secure-store';
import {
  Search,
  Shield,
  CheckCircle,
  XCircle,
  Copy,
  Download,
  Upload,
  Clock,
  AlertTriangle,
  ChevronRight,
  Building2,
  User,
  Package,
  GraduationCap,
  Wrench,
  Gamepad2,
  ExternalLink,
  FileCode,
  BarChart3,
  History,
  AlertCircle,
} from 'lucide-react-native';
import { deriveApt, deriveAptWithCheck, resolveAptToPubkey, verifyApt } from './apt_derivation';
import { lookupByAddress, lookupByApt, lookupCounterparty } from './counterparty_lookup';
import { LedgerService } from './LedgerService';

const TOWNHALL_BASE = 'https://kasvillage.app.runonflux.io';

// KV_NO_ARWEAVE: Arweave/Turbo is dead (402). Proofs live on the phone and are checked against
// the live verifier (POST /api/verify/{kind}-check) the moment they arrive - anyone can repeat
// that check with the copied proof. Nothing waits on an upload, so nothing sits "pending".
const KV_TH_PROOFS = 'kv_th_proofs_v2';
type KvProofKind = 'stats' | 'dapp' | 'academic';
async function kvCheckProof(kind: KvProofKind, proof: any): Promise<boolean> {
  try {
    const r = await fetch(TOWNHALL_BASE + '/api/verify/' + kind + '-check', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ proof }),
    });
    const j = await r.json();
    return !!(j && j.valid);
  } catch { return false; }
}
async function kvSaveProof(id: string, kind: KvProofKind, proof: any): Promise<void> {
  try {
    const AS = require('@react-native-async-storage/async-storage').default;
    const all = JSON.parse((await AS.getItem(KV_TH_PROOFS)) || '{}');
    all[id] = { kind, proof, savedAt: Date.now() };
    const ids = Object.keys(all).sort((a, b) => (all[b].savedAt || 0) - (all[a].savedAt || 0));
    for (const old of ids.slice(30)) delete all[old];   // keep the newest 30
    await AS.setItem(KV_TH_PROOFS, JSON.stringify(all));
  } catch (e) { console.warn('[TownHall] proof save failed:', e); }
}
async function kvLoadProof(id: string): Promise<{ kind: KvProofKind; proof: any } | null> {
  try {
    const AS = require('@react-native-async-storage/async-storage').default;
    return JSON.parse((await AS.getItem(KV_TH_PROOFS)) || '{}')[id] || null;
  } catch { return null; }
}

// ============================================================================
// RESPONSIVE SCALER
// ============================================================================
const { width: SCREEN_WIDTH, height: SCREEN_HEIGHT } = Dimensions.get('window');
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
  // Sky
  skyBlue: '#87CEEB',
  skyLight: '#B0E0E6',
  
  // Building
  brickRed: '#B85450',
  brickDark: '#8B3A3A',
  roofNavy: '#2C3E50',
  roofDark: '#1A252F',
  columnGray: '#D3D3D3',
  columnLight: '#E8E8E8',
  windowBeige: '#F5F5DC',
  windowFrame: '#D2B48C',
  doorNavy: '#2C3E50',
  
  // Grass
  grassGreen: '#5D8A4A',
  grassLight: '#6B9B59',
  
  // Trees
  treeGreen: '#4A7C3F',
  treeDark: '#3A6830',
  trunk: '#8B4513',
  
  // Clouds
  cloudWhite: '#FFFFFF',
  cloudGray: '#F0F0F0',
  
  // UI
  background: '#0a0a0a',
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
  
  amber100: '#fef3c7',
  amber500: '#f59e0b',
  amber600: '#d97706',
  amber700: '#b45309',
  amber800: '#92400e',
  
  green500: '#22c55e',
  green600: '#16a34a',
  green700: '#15803d',
  
  red500: '#ef4444',
  red600: '#dc2626',
  
  indigo500: '#6366f1',
  indigo600: '#4f46e5',
};

// ============================================================================
// TYPES
// ============================================================================
interface TownHallScreenProps {
  onClose?: () => void;
  onNavigateNodeRegister?: () => void;
}

interface VerificationResult {
  found: boolean;
  type?: 'apt' | 'address' | 'dapp' | 'store' | 'academic' | 'service' | 'stats';
  verified?: boolean;
  aptNumber?: string;
  address?: string;
  name?: string;
  traits?: number;
  arweaveTx?: string;
  isOwner?: boolean;
  error?: string;
  // Stats verification
  xp?: number;
  pComplete?: number;
  successes?: number;
  deadlocks?: number;
  statsProofTx?: string;
  // Rule compliance
  rulesFollowed?: boolean;
  violations?: string[];
}

interface VerificationEvent {
  id: string;
  type: 'dapp' | 'store' | 'academic' | 'service' | 'stats' | 'identity';
  name: string;
  status: 'pending' | 'verified' | 'rejected' | 'expired';
  arweaveTx?: string;        // legacy (Arweave era); unused
  proofId?: string;          // key into the on-phone proof store (KV_TH_PROOFS)
  proofType?: string;
  timestamp: number;
}

interface SendVerificationRequest {
  type: 'dapp' | 'store' | 'academic' | 'service' | 'stats';
  name: string;
  codebaseUrl?: string;
  contentHash?: string;
  description?: string;
}

// APT conflict resolution
interface AptConflict {
  requestedApt: string;
  existingOwner: string;
  suggestedAlternatives: string[];
}

type AccessLevel = 'GUEST' | 'RESIDENT' | 'PASSPORT_ELIGIBLE' | 'VERIFIED_PASSPORT';

interface UserStats {
  xp: number;
  successes: number;
  deadlocks: number;
  totalTransactions: number;
}

// ============================================================================
// STATS LOOKUP COMPONENT (stub)
// ============================================================================
interface StatsResult {
  pubkey: string;
  apt: string;
  xp: number;
  pComplete: number;
  successes: number;
  deadlocks: number;
  platform?: string;
  lastAttested?: number;
  deviceHashPrefix?: string;
  attestationFound: boolean;
  proofTxId?: string;
  proofType?: string;
  l1EventsRoot?: string;
  proofVerified?: boolean;
  error?: string;
}

// KV_LINK_CHECK: paste any link -> TownHall's canary fetches it (following redirects, checking
// every hop) and scores it for phishing signs: look-alike domains, seed/key prompts, clipboard hijacks,
// wallet-drainer scripts. Advisory - the verdict signing key is retired, so it is unsigned.
const LinkCheck: React.FC = () => {
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<any>(null);
  const run = async () => {
    let u = url.trim();
    if (!u) return;
    if (!/^https?:\/\//i.test(u)) u = 'https://' + u.replace(/^\/+/, '');
    setBusy(true); setRes(null);
    try {
      const r: any = await require('./canary_verify').scanUrl(u);
      setRes(r && r.verdict ? { v: r.verdict, checked: u } : { err: String((r && r.error) || 'TownHall unreachable - try again') });
    } catch (e: any) { setRes({ err: String(e?.message || e) }); }
    finally { setBusy(false); }
  };
  const col = (v: string) => v === 'dangerous' ? '#dc2626' : v === 'suspicious' ? '#d97706' : '#059669';
  return (
    <View>
      <View style={{ flexDirection: 'row', gap: rs.s(8), marginTop: rs.s(8) }}>
        <TextInput value={url} onChangeText={setUrl} placeholder="Paste a link (store site, DM link, airdrop...)" placeholderTextColor="#9ca3af"
          autoCapitalize="none" autoCorrect={false} keyboardType="url"
          style={{ flex: 1, borderWidth: 1, borderColor: '#d6d3d1', borderRadius: rs.s(8), paddingHorizontal: rs.s(10), paddingVertical: rs.s(8), fontSize: rs.font(12), color: '#1c1917', backgroundColor: '#fff' }} />
        <TouchableOpacity onPress={run} disabled={busy || !url.trim()}
          style={{ backgroundColor: busy ? '#a8a29e' : '#1c1917', borderRadius: rs.s(8), paddingHorizontal: rs.s(14), justifyContent: 'center' }}>
          {busy ? <ActivityIndicator color="#fff" /> : <Text style={{ color: '#fff', fontWeight: '700', fontSize: rs.font(12) }}>Check</Text>}
        </TouchableOpacity>
      </View>
      {res && res.err ? <Text style={{ marginTop: rs.s(8), fontSize: rs.font(11), color: '#991b1b' }}>{res.err}</Text> : null}
      {res && res.v ? (
        <View style={{ marginTop: rs.s(8), borderLeftWidth: 4, borderLeftColor: col(res.v.verdict), paddingLeft: rs.s(8) }}>
          <Text style={{ fontWeight: '800', fontSize: rs.font(13), color: col(res.v.verdict) }}>
            {res.v.verdict === 'dangerous' ? '⛔ Dangerous' : res.v.verdict === 'suspicious' ? '⚠ Suspicious' : '✓ No scam signs found'}  ·  score {res.v.score}
          </Text>
          <Text style={{ fontSize: rs.font(10), color: '#57534e', marginTop: 2 }} numberOfLines={2}>{String(res.v.host || '')} — {String(res.v.url || '')}</Text>
          {(res.v.findings || []).slice(0, 6).map((f: any, i: number) => (
            <Text key={i} style={{ fontSize: rs.font(11), color: '#44403c', marginTop: 2 }}>• {String(f.detail || f.code)}</Text>
          ))}
          <Text style={{ fontSize: rs.font(9), color: '#78716c', marginTop: rs.s(6) }}>
            Advisory only - not 100% proof that a link is safe. A clean result means no known scam signs were found, nothing more. Always proceed with caution, and never type your seed words or keys into any website.
          </Text>
          {/* KV_LINK_OPEN: clean -> open in the phone's own browser (never inside KasVillage) after a confirm;
              suspicious/dangerous -> copy only. Opens exactly the link that was checked. */}
          <View style={{ flexDirection: 'row', gap: rs.s(8), marginTop: rs.s(8) }}>
            {res.v.verdict === 'clean' && /^https:\/\//i.test(String(res.checked || '')) ? ( /* AUDIT 2026-11-01: Open only for https; http is copy-only */
              <TouchableOpacity
                onPress={() => Alert.alert('Open in your browser?',
                  'Advisory only - not proof it is safe. This opens in your phone\'s browser, outside KasVillage. Never type your seed words or keys into a website.\n\n' + String(res.checked),
                  [{ text: 'Cancel', style: 'cancel' },
                   { text: 'Open', onPress: () => { Linking.openURL(String(res.checked)).catch(() => Alert.alert('Could not open', 'No browser accepted this link.')); } }])}
                style={{ backgroundColor: '#059669', borderRadius: rs.s(8), paddingHorizontal: rs.s(14), paddingVertical: rs.s(7) }}>
                <Text style={{ color: '#fff', fontWeight: '700', fontSize: rs.font(12) }}>Open in browser</Text>
              </TouchableOpacity>
            ) : null}
            <TouchableOpacity
              onPress={async () => { try { await Clipboard.setStringAsync(String(res.checked || res.v.url || '')); Alert.alert('Copied', 'Link copied.'); } catch {} }}
              style={{ borderWidth: 1, borderColor: '#d6d3d1', borderRadius: rs.s(8), paddingHorizontal: rs.s(14), paddingVertical: rs.s(7) }}>
              <Text style={{ color: '#1c1917', fontWeight: '700', fontSize: rs.font(12) }}>Copy link</Text>
            </TouchableOpacity>
          </View>
        </View>
      ) : null}
    </View>
  );
};

const StatsLookup: React.FC<{ myApt: string | null; myAddress: string | null; myPubkey?: string | null }> = ({ myApt, myAddress, myPubkey }) => {
  const [lookupQuery, setLookupQuery] = useState('');
  const [isLooking, setIsLooking] = useState(false);
  const [result, setResult] = useState<StatsResult | null>(null);
  const [kvScan, setKvScan] = useState<any>(null);
  const [kvScanning, setKvScanning] = useState(false);

  const handleLookup = async () => {
    const q = lookupQuery.trim();
    if (!q) return;
    setIsLooking(true);
    setResult(null);

    try {
      let lookupResult: { pubkey: string | null; stats: any } | null = null;

      const _qLow = q.toLowerCase();
      if (/^0[23][0-9a-f]{64}$/.test(_qLow)) {
        // Raw compressed pubkey -> straight to /user-stats
        console.log('[StatsLookup] Raw pubkey lookup');
        const res = await fetch('https://kasvillage.app.runonflux.io/user-stats', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pubkey: _qLow }) });
        if (res.ok) { lookupResult = { pubkey: _qLow, stats: await res.json() }; }
      } else if (_qLow.startsWith('kaspa:') || _qLow.startsWith('kaspatest:')) {
        // Address lookup → Arweave KV-Address tag → pubkey → stats
        lookupResult = await lookupByAddress(q);
      } else {
        // APT lookup: check self first, then Arweave
        const aptNum = q.replace(/^APT-/i, '');
        const myAptNum = (myApt || '').replace(/^APT-/i, '');
        if (aptNum === myAptNum && myPubkey) {
          console.log('[StatsLookup] Self-lookup via /user-stats');
          const res = await fetch('https://kasvillage.app.runonflux.io/user-stats', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pubkey: myPubkey }) });
          if (res.ok) { lookupResult = { pubkey: myPubkey, stats: await res.json() }; }
        } else {
          lookupResult = await lookupByApt(aptNum);
        }
      }

      // KV_LOOKUP_NET: the network this lookup is ABOUT follows the Real/Tutorial toggle.
      // On mainnet the chain is the ONLY source: the relay's /user-stats tallies are
      // testnet-era and carry no network, so they must never stand in for mainnet history.
      const _net: string = require('./kv_vault_active').kvActiveNet();
      if (_net === 'mainnet' && lookupResult?.pubkey) lookupResult = { pubkey: lookupResult.pubkey, stats: {} };
      // A pubkey/address resolves straight from its bytes - no relay record needed to look it up
      if (!lookupResult?.pubkey && /^0[23][0-9a-f]{64}$/.test(_qLow)) lookupResult = { pubkey: _qLow, stats: {} };

      // KASPA-AUTHORITATIVE: scan awaited; chain result feeds setResult below.
      let _scanRes: any = null;
      if (lookupResult?.pubkey) {
        const _pk = lookupResult.pubkey;
        setKvScan(null);
        setKvScanning(true);
        try {
          _scanRes = await (await import('./counterparty_scan')).scanCounterparty(_pk, _net, 40, false);
          setKvScan(_scanRes);
        } catch (e) { console.warn('[StatsLookup] scan failed:', e); setKvScan({ error: true }); }
        finally { setKvScanning(false); }
      }

      if (lookupResult?.pubkey && lookupResult?.stats) {
        const s = lookupResult.stats;
        
        // Parallel attestation query
        let platform = '';
        let lastAttested = 0;
        let deviceHashPrefix = '';
        let attestationFound = false;
        // KV_NO_ARWEAVE: device-attestation lookups lived on Arweave (dead); not shown.

        // KV_NO_ARWEAVE: ask Town Hall for a FRESH chain-sourced stats proof, then check it
        // against the public verifier right here.
        let proofTxId = "";
        let proofType = "";
        let l1EventsRoot = "";
        let proofVerified = false;
        let proofJson: any = null;
        try {
          const pr = await fetch(TOWNHALL_BASE + '/api/verify/stats', { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ pubkey: lookupResult.pubkey, network: _net }) });
          const pj = await pr.json();
          if (pj && pj.proof) {
            proofJson = pj.proof;
            proofType = String(pj.proof.proof_type || '');
            l1EventsRoot = String(pj.proof.public_inputs?.l1_events_root || '');
            // Bind the proof to THIS lookup: its public pubkey_hash must be sha256(pubkey).
            let _boundOk = false;
            try {
              const { sha256 } = require('@noble/hashes/sha256'); const { bytesToHex, utf8ToBytes } = require('@noble/hashes/utils');
              _boundOk = String(pj.proof.public_inputs?.pubkey_hash || '').toLowerCase() === bytesToHex(sha256(utf8ToBytes(String(lookupResult.pubkey))));
            } catch {}
            proofVerified = _boundOk && (await kvCheckProof('stats', pj.proof));
            if (!_boundOk) console.warn('[StatsLookup] proof is not about this pubkey - rejected');
          }
        } catch (e) { console.warn('[StatsLookup] Proof fetch/check failed:', e); }

        // mainnet: the scan is authoritative even at zero (a fresh record is a real answer);
        // testnet keeps the legacy relay fallback when the scan finds nothing
        const _useChain = _scanRes && !_scanRes.error && (_net === 'mainnet' || _scanRes.total > 0);
        const _cs = _useChain ? _scanRes.settled : (s.successes ?? 0);
        const _cd = _useChain ? _scanRes.deadlocked : (s.deadlocks ?? 0);
        if (_useChain) console.log('[StatsLookup] KASPA-AUTHORITATIVE — settled:', _cs, 'deadlocked:', _cd);
        setResult({
          pubkey: lookupResult.pubkey,
          apt: 'APT-' + deriveApt(lookupResult.pubkey),
          xp: _useChain ? Math.max(0, _cs * 10 - _cd * 50) : (s.xp ?? 0),
          pComplete: _useChain ? (1 + _cs) / (2 + _cs + _cd) : (s.p_complete ?? s.pComplete ?? 0.5),
          successes: _cs,
          deadlocks: _cd,
          platform,
          lastAttested,
          deviceHashPrefix,
          attestationFound,
          proofTxId,
          proofType,
          l1EventsRoot,
          proofVerified,
          proofJson,
        } as any);
      } else {
        setResult({ pubkey: '', apt: '', xp: 0, pComplete: 0, successes: 0, deadlocks: 0, attestationFound: false, error: 'Not found — user may not have completed a transaction yet' });
      }
    } catch (e) {
      console.error('[StatsLookup]', e);
      setResult({ pubkey: '', apt: '', xp: 0, pComplete: 0, successes: 0, deadlocks: 0, attestationFound: false, error: 'Lookup failed' });
    }

    setIsLooking(false);
  };

  // Bayesian reputation: (1 + successes) / (2 + successes + deadlocks)
  const bayesianScore = result && !result.error
    ? ((1 + result.successes) / (2 + result.successes + result.deadlocks) * 100).toFixed(1)
    : null;

  return (
    <View>
      <View style={{ flexDirection: 'row', gap: rs.s(10) }}>
        <TextInput
          style={[styles.searchInput, { flex: 1 }]}
          value={lookupQuery}
          onChangeText={setLookupQuery}
          placeholder="APT-11167863 or kaspa:..."
          placeholderTextColor={COLORS.stone400}
          onSubmitEditing={handleLookup}
        />
        <TouchableOpacity style={styles.searchBtn} onPress={handleLookup} disabled={isLooking}>
          {isLooking ? (
            <ActivityIndicator size="small" color={COLORS.white} />
          ) : (
            <Search size={rs.s(20)} color={COLORS.white} />
          )}
        </TouchableOpacity>
      </View>
      {(kvScanning || kvScan) && (
        <View style={{ marginTop: rs.s(12), padding: rs.s(12), backgroundColor: COLORS.stone100, borderRadius: rs.s(8), borderWidth: 1, borderColor: COLORS.stone200 }}>
          <Text style={{ fontSize: rs.font(11), fontWeight: '700', color: COLORS.stone500, marginBottom: rs.s(6) }}>
            ON-CHAIN HISTORY (KASPA)
          </Text>
          {kvScanning && <Text style={{ fontSize: rs.font(11), color: COLORS.stone400 }}>Reading the chain...</Text>}
          {kvScan && kvScan.error && <Text style={{ fontSize: rs.font(11), color: COLORS.stone400 }}>Unavailable right now.</Text>}
          {kvScan && !kvScan.error && kvScan.total === 0 && (
            <Text style={{ fontSize: rs.font(11), color: COLORS.stone400 }}>No agreement history found for this key.</Text>
          )}
          {kvScan && !kvScan.error && kvScan.total > 0 && (
            <>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                <View style={{ alignItems: 'center' }}>
                  <Text style={{ fontSize: rs.font(18), fontWeight: '900', color: COLORS.stone800 }}>{kvScan.settled}</Text>
                  <Text style={{ fontSize: rs.font(10), color: COLORS.stone500 }}>Settled</Text>
                </View>
                <View style={{ alignItems: 'center' }}>
                  <Text style={{ fontSize: rs.font(18), fontWeight: '900', color: COLORS.stone800 }}>{kvScan.deadlocked + kvScan.open}</Text>
                  <Text style={{ fontSize: rs.font(10), color: COLORS.stone500 }}>Unresolved</Text>
                </View>
                <View style={{ alignItems: 'center' }}>
                  <Text style={{ fontSize: rs.font(18), fontWeight: '900', color: COLORS.stone800 }}>{kvScan.distinctCounterparties}</Text>
                  <Text style={{ fontSize: rs.font(10), color: COLORS.stone500 }}>Parties</Text>
                </View>
              </View>
              <Text style={{ fontSize: rs.font(10), color: COLORS.stone400, marginTop: rs.s(8) }}>
                {kvScan.total}{kvScan.truncated ? '+' : ''} escrows read from consensus. Unresolved means the trade did not settle - it does not say who walked away.
              </Text>
            </>
          )}
        </View>
      )}
      {result && !result.error && (
        <View style={{
          marginTop: rs.s(12),
          padding: rs.s(12),
          backgroundColor: COLORS.stone100,
          borderRadius: rs.s(8),
          borderWidth: 1,
          borderColor: COLORS.stone200,
        }}>
          <Text style={{ fontSize: rs.font(13), color: COLORS.stone500, marginBottom: rs.s(4) }}>
            {result.apt}
          </Text>
          <Text style={{ fontSize: rs.font(11), color: COLORS.stone400, marginBottom: rs.s(8) }} numberOfLines={1}>
            {result.pubkey.slice(0, 16)}...{result.pubkey.slice(-8)}
          </Text>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <View style={{ alignItems: 'center' }}>
              <Text style={{ fontSize: rs.font(18), fontWeight: '900', color: COLORS.stone800 }}>{result.xp}</Text>
              <Text style={{ fontSize: rs.font(10), color: COLORS.stone500 }}>XP</Text>
            </View>
            <View style={{ alignItems: 'center' }}>
              <Text style={{ fontSize: rs.font(18), fontWeight: '900', color: COLORS.stone800 }}>{bayesianScore}%</Text>
              <Text style={{ fontSize: rs.font(10), color: COLORS.stone500 }}>Trust</Text>
            </View>
            <View style={{ alignItems: 'center' }}>
              <Text style={{ fontSize: rs.font(18), fontWeight: '900', color: COLORS.green600 }}>{result.successes}</Text>
              <Text style={{ fontSize: rs.font(10), color: COLORS.stone500 }}>Finished</Text>
            </View>
            <View style={{ alignItems: 'center' }}>
              <Text style={{ fontSize: rs.font(18), fontWeight: '900', color: COLORS.amber600 }}>{result.deadlocks}</Text>
              <Text style={{ fontSize: rs.font(10), color: COLORS.stone500 }}>Unresolved</Text>
            </View>
          </View>
        </View>
      )}


      {result && !result.error && (
        <View style={{
          marginTop: rs.s(8),
          padding: rs.s(10),
          backgroundColor: result.attestationFound ? '#f0fdf4' : '#fef2f2',
          borderRadius: rs.s(6),
          borderWidth: 1,
          borderColor: result.attestationFound ? '#bbf7d0' : '#fecaca',
        }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <Text style={{ fontSize: rs.font(12), fontWeight: '700', color: result.attestationFound ? '#166534' : '#991b1b' }}>
              {result.attestationFound ? '✓ Device attested' : '✗ No attestation'}
            </Text>
            {result.attestationFound && result.platform ? (
              <Text style={{ fontSize: rs.font(11), color: '#166534' }}>
                {result.platform === 'ios' ? '📱 iOS' : result.platform === 'android' ? '🤖 Android' : result.platform}
              </Text>
            ) : null}
          </View>
          {result.attestationFound && (
            <View style={{ marginTop: rs.s(4) }}>
              <Text style={{ fontSize: rs.font(10), color: (() => {
                if (!result.lastAttested) return COLORS.stone500;
                const daysAgo = Math.floor((Date.now() - result.lastAttested) / 86400000);
                if (daysAgo < 30) return '#16a34a';
                if (daysAgo < 180) return '#d97706';
                return '#dc2626';
              })() }}>
                {(() => {
                  if (!result.lastAttested) return 'Timestamp unavailable';
                  const daysAgo = Math.floor((Date.now() - result.lastAttested) / 86400000);
                  if (daysAgo < 1) return 'Verified today';
                  if (daysAgo < 30) return 'Verified ' + daysAgo + ' days ago';
                  if (daysAgo < 365) return 'Verified ' + Math.floor(daysAgo / 30) + ' months ago';
                  return 'Verified ' + Math.floor(daysAgo / 365) + '+ years ago';
                })()}
              </Text>
              {result.deviceHashPrefix ? (
                <Text style={{ fontSize: rs.font(9), color: COLORS.stone400, marginTop: 2 }}>
                  Device: {result.deviceHashPrefix}...
                </Text>
              ) : null}
            </View>
          )}
        </View>
      )}


      {result && !result.error && result.proofVerified && (
        <TouchableOpacity
          onPress={async () => { if ((result as any).proofJson) { await Clipboard.setStringAsync(JSON.stringify({ kind: 'stats', proof: (result as any).proofJson, check: 'POST ' + TOWNHALL_BASE + '/api/verify/stats-check' })); Alert.alert('Proof copied', 'Anyone can check it.'); } }}
          style={{
            marginTop: rs.s(8),
            padding: rs.s(10),
            backgroundColor: '#f0fdf4',
            borderRadius: rs.s(6),
            borderWidth: 1,
            borderColor: '#bbf7d0',
          }}
        >
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <Text style={{ fontSize: rs.font(12), fontWeight: '700', color: '#166534' }}>
              🔐 Stats proof verified (fresh from the chain)
            </Text>
            <Text style={{ fontSize: rs.font(10), color: '#166534' }}>
              {result.proofType}
            </Text>
          </View>
          <Text style={{ fontSize: rs.font(9), color: COLORS.stone400, marginTop: rs.s(4) }}>
            Events root {String(result.l1EventsRoot || '').slice(0, 16)}… · tap to copy the proof
          </Text>
        </TouchableOpacity>
      )}

      {result && !result.error && !result.proofVerified && (
        <View style={{
          marginTop: rs.s(8),
          padding: rs.s(10),
          backgroundColor: '#fffbeb',
          borderRadius: rs.s(6),
          borderWidth: 1,
          borderColor: '#fde68a',
        }}>
          <Text style={{ fontSize: rs.font(12), fontWeight: '700', color: '#92400e' }}>
            ⚠️ Stats proof not verified
          </Text>
          <Text style={{ fontSize: rs.font(10), color: COLORS.stone500, marginTop: 2 }}>
            Town Hall did not return a proof that passes the public check (offline, or the proof failed). The chain scan above still stands on its own.
          </Text>
        </View>
      )}
      {result?.error && (
        <View style={{
          marginTop: rs.s(12),
          padding: rs.s(12),
          backgroundColor: '#fef2f2',
          borderRadius: rs.s(8),
          borderWidth: 1,
          borderColor: '#fecaca',
        }}>
          <Text style={{ fontSize: rs.font(13), color: '#991b1b' }}>{result.error}</Text>
        </View>
      )}
    </View>
  );
};

// ============================================================================
// PIXEL TOWN HALL BUILDING BACKGROUND
// ============================================================================
const TownHallBackground: React.FC = () => {
  const w = SCREEN_WIDTH;
  const h = SCREEN_HEIGHT * 0.45; // Building takes top 45%
  
  // Building dimensions
  const buildingW = w * 0.85;
  const buildingH = h * 0.55;
  const buildingX = (w - buildingW) / 2;
  const buildingY = h * 0.35;
  
  // Roof
  const roofH = h * 0.22;
  const roofY = buildingY - roofH + rs.s(10);
  
  // Portico (entrance)
  const porticoW = buildingW * 0.28;
  const porticoH = buildingH * 0.75;
  const porticoX = (w - porticoW) / 2;
  const porticoY = buildingY + buildingH - porticoH;
  
  // Columns
  const columnW = rs.s(14);
  const columnH = porticoH - rs.s(30);
  
  // Windows
  const windowW = rs.s(28);
  const windowH = rs.s(40);
  
  return (
    <View style={styles.backgroundContainer}>
      <Svg width={w} height={h} style={StyleSheet.absoluteFill}>
        {/* Sky */}
        <Rect x="0" y="0" width={w} height={h} fill={COLORS.skyBlue} />
        
        {/* Clouds */}
        <G>
          {/* Cloud 1 - left */}
          <Ellipse cx={w * 0.15} cy={h * 0.15} rx={rs.s(45)} ry={rs.s(25)} fill={COLORS.cloudWhite} />
          <Ellipse cx={w * 0.1} cy={h * 0.18} rx={rs.s(35)} ry={rs.s(20)} fill={COLORS.cloudWhite} />
          <Ellipse cx={w * 0.22} cy={h * 0.17} rx={rs.s(40)} ry={rs.s(22)} fill={COLORS.cloudWhite} />
          
          {/* Cloud 2 - center */}
          <Ellipse cx={w * 0.55} cy={h * 0.1} rx={rs.s(50)} ry={rs.s(28)} fill={COLORS.cloudWhite} />
          <Ellipse cx={w * 0.48} cy={h * 0.12} rx={rs.s(38)} ry={rs.s(22)} fill={COLORS.cloudWhite} />
          <Ellipse cx={w * 0.63} cy={h * 0.11} rx={rs.s(42)} ry={rs.s(24)} fill={COLORS.cloudWhite} />
          
          {/* Cloud 3 - right */}
          <Ellipse cx={w * 0.85} cy={h * 0.18} rx={rs.s(48)} ry={rs.s(26)} fill={COLORS.cloudWhite} />
          <Ellipse cx={w * 0.78} cy={h * 0.2} rx={rs.s(36)} ry={rs.s(20)} fill={COLORS.cloudWhite} />
          <Ellipse cx={w * 0.92} cy={h * 0.19} rx={rs.s(40)} ry={rs.s(23)} fill={COLORS.cloudWhite} />
        </G>
        
        {/* Birds */}
        <G stroke={COLORS.black} strokeWidth="1.5" fill="none">
          <Path d={`M${w * 0.52} ${h * 0.08} Q${w * 0.54} ${h * 0.06} ${w * 0.56} ${h * 0.08}`} />
          <Path d={`M${w * 0.56} ${h * 0.08} Q${w * 0.58} ${h * 0.06} ${w * 0.60} ${h * 0.08}`} />
          <Path d={`M${w * 0.58} ${h * 0.12} Q${w * 0.60} ${h * 0.10} ${w * 0.62} ${h * 0.12}`} />
          <Path d={`M${w * 0.62} ${h * 0.12} Q${w * 0.64} ${h * 0.10} ${w * 0.66} ${h * 0.12}`} />
        </G>
        
        {/* Grass */}
        <Rect x="0" y={h * 0.85} width={w} height={h * 0.15} fill={COLORS.grassGreen} />
        <Rect x="0" y={h * 0.87} width={w} height={h * 0.13} fill={COLORS.grassLight} />
        
        {/* Main Building - Brick body */}
        <Rect
          x={buildingX}
          y={buildingY}
          width={buildingW}
          height={buildingH}
          fill={COLORS.brickRed}
        />
        
        {/* Brick texture lines */}
        {Array.from({ length: 8 }).map((_, i) => (
          <Line
            key={`brick-h-${i}`}
            x1={buildingX}
            y1={buildingY + (i + 1) * (buildingH / 9)}
            x2={buildingX + buildingW}
            y2={buildingY + (i + 1) * (buildingH / 9)}
            stroke={COLORS.brickDark}
            strokeWidth="1"
            opacity="0.3"
          />
        ))}
        
        {/* Roof */}
        <Polygon
          points={`
            ${buildingX - rs.s(10)},${buildingY + rs.s(5)}
            ${w / 2},${roofY}
            ${buildingX + buildingW + rs.s(10)},${buildingY + rs.s(5)}
          `}
          fill={COLORS.roofNavy}
        />
        
        {/* Roof texture */}
        {Array.from({ length: 6 }).map((_, i) => (
          <Line
            key={`roof-${i}`}
            x1={buildingX + rs.s(20) + i * rs.s(25)}
            y1={buildingY + rs.s(5) - i * rs.s(4)}
            x2={buildingX + rs.s(50) + i * rs.s(25)}
            y2={buildingY + rs.s(5) - i * rs.s(4) - rs.s(3)}
            stroke={COLORS.roofDark}
            strokeWidth="2"
            opacity="0.4"
          />
        ))}
        
        {/* Flag pole and flag */}
        <Line
          x1={w / 2}
          y1={roofY - rs.s(35)}
          x2={w / 2}
          y2={roofY}
          stroke={COLORS.columnGray}
          strokeWidth="3"
        />
        <Polygon
          points={`
            ${w / 2},${roofY - rs.s(35)}
            ${w / 2 + rs.s(20)},${roofY - rs.s(28)}
            ${w / 2},${roofY - rs.s(20)}
          `}
          fill={COLORS.brickRed}
        />
        
        {/* Clock on pediment */}
        <Circle cx={w / 2} cy={buildingY - rs.s(8)} r={rs.s(14)} fill={COLORS.cloudWhite} />
        <Circle cx={w / 2} cy={buildingY - rs.s(8)} r={rs.s(12)} fill={COLORS.white} stroke={COLORS.stone400} strokeWidth="1" />
        <Line x1={w / 2} y1={buildingY - rs.s(8)} x2={w / 2} y2={buildingY - rs.s(15)} stroke={COLORS.black} strokeWidth="2" />
        <Line x1={w / 2} y1={buildingY - rs.s(8)} x2={w / 2 + rs.s(6)} y2={buildingY - rs.s(5)} stroke={COLORS.black} strokeWidth="2" />
        
        {/* Portico pediment (triangle above entrance) */}
        <Polygon
          points={`
            ${porticoX - rs.s(8)},${porticoY + rs.s(5)}
            ${w / 2},${porticoY - rs.s(25)}
            ${porticoX + porticoW + rs.s(8)},${porticoY + rs.s(5)}
          `}
          fill={COLORS.columnLight}
        />
        <Polygon
          points={`
            ${porticoX},${porticoY + rs.s(5)}
            ${w / 2},${porticoY - rs.s(18)}
            ${porticoX + porticoW},${porticoY + rs.s(5)}
          `}
          fill={COLORS.columnGray}
        />
        
        {/* Columns */}
        {[0, 1, 2, 3].map((i) => {
          const colX = porticoX + (i === 0 ? rs.s(8) : i === 3 ? porticoW - rs.s(8) - columnW : porticoW * (i / 3));
          return (
            <G key={`col-${i}`}>
              <Rect
                x={colX}
                y={porticoY + rs.s(5)}
                width={columnW}
                height={columnH}
                fill={COLORS.columnLight}
              />
              {/* Column lines */}
              <Line
                x1={colX + columnW * 0.3}
                y1={porticoY + rs.s(10)}
                x2={colX + columnW * 0.3}
                y2={porticoY + columnH}
                stroke={COLORS.columnGray}
                strokeWidth="1"
              />
              <Line
                x1={colX + columnW * 0.7}
                y1={porticoY + rs.s(10)}
                x2={colX + columnW * 0.7}
                y2={porticoY + columnH}
                stroke={COLORS.columnGray}
                strokeWidth="1"
              />
            </G>
          );
        })}
        
        {/* Door */}
        <Rect
          x={w / 2 - rs.s(22)}
          y={buildingY + buildingH - rs.s(55)}
          width={rs.s(44)}
          height={rs.s(55)}
          fill={COLORS.doorNavy}
          rx={rs.s(3)}
        />
        {/* Door lights */}
        <Circle cx={w / 2 - rs.s(8)} cy={buildingY + buildingH - rs.s(25)} r={rs.s(3)} fill="#FFA500" />
        <Circle cx={w / 2 + rs.s(8)} cy={buildingY + buildingH - rs.s(25)} r={rs.s(3)} fill="#FFA500" />
        
        {/* Windows - Left side */}
        {[0, 1].map((row) => 
          [0, 1].map((col) => {
            const wx = buildingX + rs.s(18) + col * (windowW + rs.s(18));
            const wy = buildingY + rs.s(15) + row * (windowH + rs.s(12));
            return (
              <G key={`win-l-${row}-${col}`}>
                <Rect x={wx} y={wy} width={windowW} height={windowH} fill={COLORS.windowBeige} rx={rs.s(2)} />
                <Line x1={wx + windowW / 2} y1={wy} x2={wx + windowW / 2} y2={wy + windowH} stroke={COLORS.windowFrame} strokeWidth="2" />
                <Line x1={wx} y1={wy + windowH / 2} x2={wx + windowW} y2={wy + windowH / 2} stroke={COLORS.windowFrame} strokeWidth="2" />
                <Line x1={wx} y1={wy + windowH / 3} x2={wx + windowW} y2={wy + windowH / 3} stroke={COLORS.windowFrame} strokeWidth="1" />
                <Line x1={wx} y1={wy + windowH * 2 / 3} x2={wx + windowW} y2={wy + windowH * 2 / 3} stroke={COLORS.windowFrame} strokeWidth="1" />
              </G>
            );
          })
        )}
        
        {/* Windows - Right side */}
        {[0, 1].map((row) => 
          [0, 1].map((col) => {
            const wx = buildingX + buildingW - rs.s(18) - windowW - col * (windowW + rs.s(18));
            const wy = buildingY + rs.s(15) + row * (windowH + rs.s(12));
            return (
              <G key={`win-r-${row}-${col}`}>
                <Rect x={wx} y={wy} width={windowW} height={windowH} fill={COLORS.windowBeige} rx={rs.s(2)} />
                <Line x1={wx + windowW / 2} y1={wy} x2={wx + windowW / 2} y2={wy + windowH} stroke={COLORS.windowFrame} strokeWidth="2" />
                <Line x1={wx} y1={wy + windowH / 2} x2={wx + windowW} y2={wy + windowH / 2} stroke={COLORS.windowFrame} strokeWidth="2" />
                <Line x1={wx} y1={wy + windowH / 3} x2={wx + windowW} y2={wy + windowH / 3} stroke={COLORS.windowFrame} strokeWidth="1" />
                <Line x1={wx} y1={wy + windowH * 2 / 3} x2={wx + windowW} y2={wy + windowH * 2 / 3} stroke={COLORS.windowFrame} strokeWidth="1" />
              </G>
            );
          })
        )}
        
        {/* Trees - Left */}
        <G>
          {/* Tree 1 */}
          <Rect x={buildingX - rs.s(25)} y={h * 0.78} width={rs.s(8)} height={rs.s(20)} fill={COLORS.trunk} />
          <Ellipse cx={buildingX - rs.s(21)} cy={h * 0.72} rx={rs.s(18)} ry={rs.s(22)} fill={COLORS.treeGreen} />
          <Ellipse cx={buildingX - rs.s(25)} cy={h * 0.68} rx={rs.s(14)} ry={rs.s(18)} fill={COLORS.treeDark} />
          
          {/* Bush */}
          <Ellipse cx={buildingX + rs.s(8)} cy={h * 0.88} rx={rs.s(14)} ry={rs.s(10)} fill={COLORS.treeGreen} />
          
          {/* Tree 2 */}
          <Rect x={buildingX - rs.s(55)} y={h * 0.75} width={rs.s(10)} height={rs.s(25)} fill={COLORS.trunk} />
          <Ellipse cx={buildingX - rs.s(50)} cy={h * 0.65} rx={rs.s(22)} ry={rs.s(28)} fill={COLORS.treeDark} />
          <Ellipse cx={buildingX - rs.s(55)} cy={h * 0.60} rx={rs.s(18)} ry={rs.s(22)} fill={COLORS.treeGreen} />
        </G>
        
        {/* Trees - Right */}
        <G>
          {/* Tree 1 */}
          <Rect x={buildingX + buildingW + rs.s(17)} y={h * 0.78} width={rs.s(8)} height={rs.s(20)} fill={COLORS.trunk} />
          <Ellipse cx={buildingX + buildingW + rs.s(21)} cy={h * 0.72} rx={rs.s(18)} ry={rs.s(22)} fill={COLORS.treeGreen} />
          <Ellipse cx={buildingX + buildingW + rs.s(25)} cy={h * 0.68} rx={rs.s(14)} ry={rs.s(18)} fill={COLORS.treeDark} />
          
          {/* Bush */}
          <Ellipse cx={buildingX + buildingW - rs.s(8)} cy={h * 0.88} rx={rs.s(14)} ry={rs.s(10)} fill={COLORS.treeGreen} />
          
          {/* Tree 2 */}
          <Rect x={buildingX + buildingW + rs.s(45)} y={h * 0.75} width={rs.s(10)} height={rs.s(25)} fill={COLORS.trunk} />
          <Ellipse cx={buildingX + buildingW + rs.s(50)} cy={h * 0.65} rx={rs.s(22)} ry={rs.s(28)} fill={COLORS.treeDark} />
          <Ellipse cx={buildingX + buildingW + rs.s(55)} cy={h * 0.60} rx={rs.s(18)} ry={rs.s(22)} fill={COLORS.treeGreen} />
        </G>
        
        {/* Small bushes */}
        <Ellipse cx={porticoX - rs.s(15)} cy={h * 0.90} rx={rs.s(12)} ry={rs.s(8)} fill={COLORS.treeDark} />
        <Ellipse cx={porticoX + porticoW + rs.s(15)} cy={h * 0.90} rx={rs.s(12)} ry={rs.s(8)} fill={COLORS.treeDark} />
      </Svg>
    </View>
  );
};

// ============================================================================
// MAIN COMPONENT
// ============================================================================
export const TownHallScreen: React.FC<TownHallScreenProps> = ({ onClose, onNavigateNodeRegister }) => {
  const [thTab, setThTab] = React.useState<'check' | 'mine' | 'nodes' | 'report'>('check'); // KV_TH_UI: three jobs, three tabs
  // State
  const [searchQuery, setSearchQuery] = useState('');
  const [isSearching, setIsSearching] = useState(false);
  const [searchResult, setSearchResult] = useState<VerificationResult | null>(null);
  const [isVerifying, setIsVerifying] = useState(false);
  const [myAddress, setMyAddress] = useState<string | null>(null);
  const [myPubkey, setMyPubkey] = useState<string | null>(null);
  const [myApt, setMyApt] = useState<string | null>(null);
  const [accessLevel, setAccessLevel] = useState<AccessLevel>('GUEST');
  const [traitCount, setTraitCount] = useState(0);
  const [isVerified, setIsVerified] = useState(false);
  useEffect(() => { SecureStore.getItemAsync('kv_townhall_verified').then(v => { if (v === 'true') setIsVerified(true); }); }, []);
  // Verification from Arweave, not local flag
  const [myStats, setMyStats] = useState<UserStats | null>(null);
  
  // Verification events history
  const [verificationEvents, setVerificationEvents] = useState<VerificationEvent[]>([]);
  
  // Send verification modal
  const [showSendModal, setShowSendModal] = useState(false);
  const [sendType, setSendType] = useState<'dapp' | 'store' | 'stats'>('dapp');
  const [sendName, setSendName] = useState('');
  const [sendCodeUrl, setSendCodeUrl] = useState('');
  const [sendDescription, setSendDescription] = useState('');
  const [sendAddress, setSendAddress] = useState('');
  const [isSending, setIsSending] = useState(false);
  
  // Receive proofs modal
  const [showReceiveModal, setShowReceiveModal] = useState(false);
  const [myProofs, setMyProofs] = useState<VerificationEvent[]>([]);
  const [isLoadingProofs, setIsLoadingProofs] = useState(false);
  
  // APT conflict modal
  const [showAptConflict, setShowAptConflict] = useState(false);
  const [aptConflict, setAptConflict] = useState<AptConflict | null>(null);
  
  // Load user data
  useEffect(() => {
    const loadData = async () => {
      const pubkey = await SecureStore.getItemAsync('kv_public_key');
      const kaspaAddress = await SecureStore.getItemAsync('kaspa_address');
      // Count traits from avatar recipe (same as ProfileScreen)
      let traits = null;
      try {
        const recipeStr = await SecureStore.getItemAsync('kv_avatar_recipe');
        if (recipeStr) {
          const recipe = JSON.parse(recipeStr);
          const traitKeys = ['name','race','class','occupation','animal','originStory','formativeMemory','scenarioDesire','characterDescription','voiceLine','lifePhilosophy','powerSpike','signatureMove'];
          const filled = traitKeys.filter(k => recipe[k] && recipe[k].length > 0).length;
          traits = String(filled);
        }
      } catch {}
      
      if (pubkey) {
        setMyPubkey(pubkey);
        const { apt: derivedApt } = await deriveAptWithCheck(pubkey);
        setMyApt('APT-' + derivedApt);
        console.log('[TownHall] pubkey:', pubkey.slice(0, 10) + '... → APT-' + derivedApt);
      }
      if (kaspaAddress) setMyAddress(kaspaAddress);
      if (traits) setTraitCount(parseInt(traits, 10) || 0);
      
      // Load verification events from storage
      const eventsJson = await SecureStore.getItemAsync('kv_verification_events');
      if (eventsJson) {
        // KV_NO_ARWEAVE: Arweave-era "pending" entries waited on an upload that never lands
        const evs: VerificationEvent[] = JSON.parse(eventsJson).map((e: VerificationEvent) =>
          e.status === 'pending' && !e.proofId ? { ...e, status: 'expired' as const } : e);
        setVerificationEvents(evs);
      }
    };
    loadData();
  }, []);
  
  // Search for verification (APT, address, DApp, stats)
  // KV_SEARCH_CHAIN: the old search read Arweave (retired - its gateway answers non-JSON, hence
  // "Parse: error decoding response body"). Now chain-only:
  //  - kaspa: address / pubkey -> resolved from its own bytes
  //  - APT number -> an APT is a one-way hash of a pubkey, so it can only be matched against keys
  //    we already know: you, plus every signed publisher/operator on the Kaspa registries
  //  - "Verified" = has a signed, on-chain KasVillage listing (game/DApp) or operator announce
  const handleSearch = async () => {
    const query = searchQuery.trim();
    if (!query) return;
    setIsSearching(true);
    setSearchResult(null);
    try {
      const net: string = require('./kv_vault_active').kvActiveNet();
      const low = query.toLowerCase();
      const getJson = async (u: string) => {
        const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 15000);
        try { const r = await fetch(u, { signal: ctl.signal }); return r.ok ? await r.json() : null; } catch { return null; } finally { clearTimeout(t); }
      };
      const [idx, reg] = await Promise.all([
        getJson(`${TOWNHALL_BASE}/api/games/index?network=${net}`),
        getJson(`${TOWNHALL_BASE}/api/nodes/registry?network=${net}`),
      ]);
      const listings: any[] = [...((idx && idx.games) || []), ...((idx && idx.dapps) || [])];
      const operators: any[] = (reg && reg.nodes) || [];
      const xOf = (pk: string) => { const h = String(pk || '').toLowerCase(); return h.length === 66 ? h.slice(2) : h; };
      const known = new Set<string>();
      if (myPubkey) known.add(xOf(myPubkey));
      listings.forEach(g => g.publisher && known.add(xOf(g.publisher)));
      operators.forEach(o => o.owner && known.add(xOf(o.owner)));

      let x: string | null = null;
      let byName: any = null;
      let fullKnown = ''; let noParity = false; let manyPub = 0; // AUDIT 2026-11-01: APT needs the real 02/03 prefix
      if (low.startsWith('kaspa:') || low.startsWith('kaspatest:')) {
        const pk = require('./kv_proposal').addressToPubkey(low);
        if (pk) x = xOf(pk);
        noParity = true; // an address carries only the x-only key
      } else if (/^(0[23])?[0-9a-f]{64}$/.test(low)) {
        x = xOf(low); if (low.length === 66) fullKnown = low;
      } else if (/^(apt-)?\d{5,}$/.test(low)) {
        const n = low.replace(/^apt-/, '');
        for (const k of known) {
          const _f = [k, '02' + k, '03' + k].find(f => verifyApt(f, n).valid);
          if (_f) { x = k; fullKnown = _f.length === 66 ? _f : ''; break; }
        }
        if (!x) {
          setSearchResult({ found: false, error: `APT-${n} isn't a publisher or operator on ${net}. An APT number is a one-way fingerprint of a key, so other people can only be found by their kaspa: address or public key (ask them to copy it from Town Hall).` });
          return;
        }
      } else {
        const q = low.replace(/^(dapp|game|store)-/, '');
        // AUDIT 2026-11-01: exact (trimmed, case-insensitive) name or head-id prefix only - no substring guess
        const _hits = listings.filter(g => String(g.name || '').trim().toLowerCase() === q || (q.length >= 8 && String(g.head || '').toLowerCase().startsWith(q)));
        manyPub = new Set(_hits.map(g => xOf(g.publisher))).size;
        byName = _hits[0] || null;
        if (byName) { x = xOf(byName.publisher); if (String(byName.publisher || '').length === 66) fullKnown = String(byName.publisher).toLowerCase(); }
      }
      if (!x || !/^[0-9a-f]{64}$/.test(x)) {
        setSearchResult({ found: false, error: 'Not found. Search an APT number, a kaspa: address, a public key, or a game/DApp name.' });
        return;
      }
      const mine = listings.filter(g => xOf(g.publisher) === x);
      const op = operators.find(o => xOf(o.owner) === x);
      const isMe = !!myPubkey && xOf(myPubkey) === x;
      if (!fullKnown) { const _l = mine.find((g: any) => String(g.publisher || '').length === 66) || (op && String(op.owner || '').length === 66 ? { publisher: op.owner } : null); if (_l) { fullKnown = String(_l.publisher).toLowerCase(); noParity = false; } }
      const fullPk = (isMe && myPubkey) ? myPubkey : fullKnown; // AUDIT 2026-11-01: never guess the 02 prefix
      let addr = '';
      try { addr = require('./wallet_registration_v2').kaspaAddressFromXOnly(require('@noble/hashes/utils').hexToBytes(x), net === 'mainnet' ? 'kaspa' : 'kaspatest'); } catch {}
      const apt = isMe && myApt ? myApt : fullPk ? 'APT-' + deriveApt(fullPk) : (noParity ? 'APT unknown (address has no parity)' : 'APT unknown');
      const what = manyPub > 1 ? 'Several publishers use this name (' + manyPub + ') - search by kaspa: address or public key instead'
        : byName ? byName.name
        : mine.length ? `${mine.length} listing${mine.length > 1 ? 's' : ''}: ${mine.slice(0, 3).map((g: any) => g.name).join(', ')}`
        : op ? `${op.svc} operator${op.bond_unspent ? ' (10 KAS bond held)' : ''}` : (isMe ? 'You' : 'No listings yet');
      setSearchResult({
        found: true,
        type: (byName || mine.length) ? 'dapp' : op ? 'operator' as any : 'address' as any,
        verified: manyPub <= 1 && (mine.length > 0 || !!op),
        aptNumber: apt,
        address: addr || fullPk || x,
        advisory: true, // AUDIT 2026-11-01: from the relay index; signatures are not re-verified on this phone
        name: what,
        isOwner: isMe,
      } as any);
    } catch (e: any) {
      setSearchResult({ found: false, error: 'Search failed: ' + String(e?.message || e) });
    } finally {
      setIsSearching(false);
    }
  };
  
  // SEND: Submit content for verification
  const handleSendVerification = async () => {
    if (!sendName.trim()) {
      Alert.alert('Error', 'Name is required');
      return;
    }
    
    if (sendType === 'dapp' && !sendCodeUrl.trim()) {
      Alert.alert('Error', 'Add the link to your DApp code so it can be checked');
      return;
    }
    
    setIsSending(true);
    
    try {
      let payload: any;
      
      if (sendType === 'dapp') {
        payload = {
          owner_pubkey: myPubkey || '',
          apt_number: myApt || '',
          dapp_name: sendName,
          dapp_code: '', // Town Hall fetches the code from dapp_url (allowlisted hosts) and proves THAT file
          dapp_url: sendCodeUrl.trim(),
          category: 'UtilityTool',
          // KV_DAPP_V2: the real (network-scoped) XP; it's bound into the proof and picks the board
          xp_commitment: await (async () => { try { const _us: any = await require('./wallet_registration_v2').getUserStats(); return Math.max(0, Math.floor(Number(_us?.xp || 0))); } catch { return 0; } })(),
          trait_count: traitCount,
          signature: 'self-attest',
          device_attestation: 'pending',
        };
      } else if (sendType === 'store') {
        payload = {
          owner_pubkey: myPubkey || '',
          apt_number: myApt || '',
          name: sendName,
          description: sendDescription,
          signature: 'self-attest',
        };
      } else {
        // Stats verification
        payload = {
          owner_pubkey: myPubkey || '',
          apt_number: myApt || '',
          stats: myStats || { xp: 0, successes: 0, deadlocks: 0, total_transactions: 0, created_at: 0, last_active_at: Date.now() },
          stats_signature: 'self-attest',
          device_attestation: 'pending',
        };
      }
      
      let response;
      if (sendType === 'stats') {
        // SNARK proof via counterparty endpoint
        response = await fetch(`${TOWNHALL_BASE}/api/counterparty/${myPubkey}/proof?include_proof=true&network=${require('./kv_vault_active').kvActiveNet()}&address=${encodeURIComponent(sendAddress || myAddress || "")}`);
      } else {
        const sendEndpoint = sendType === 'dapp' ? '/api/verify/dapp' : '/api/verify/store';
        response = await fetch(`${TOWNHALL_BASE}${sendEndpoint}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
      }
      
      const data = await response.json();
      
      if (data.ok || data.found || data.proof) {
        // Add to verification events
        const _evId = String(data.verification_id || data.dapp_id || (sendType + '-' + Date.now()));
        let _status: VerificationEvent['status'] = 'rejected';
        let _proofId: string | undefined;
        let _ptype: string | undefined;
        const _bound = sendType === 'stats' ? data.proof : sendType === 'dapp' ? data.bound_proof : null;
        if (_bound) {
          // KV_NO_ARWEAVE: check it right now against the live verifier, keep it on the phone
          const _ok = await kvCheckProof(sendType as KvProofKind, _bound);
          _status = _ok ? 'verified' : 'rejected';
          _proofId = _evId; _ptype = _bound.proof_type;
          await kvSaveProof(_evId, sendType as KvProofKind, _bound);
        } else if (sendType === 'store') {
          _status = data.verified ? 'verified' : 'rejected';   // stores: Town Hall attestation (no SNARK)
        }
        const newEvent: VerificationEvent = {
          id: _evId,
          type: sendType,
          name: sendName,
          status: _status,
          proofId: _proofId,
          proofType: _ptype,
          timestamp: Date.now(),
        };
        
        // Save proof for later retrieval
        if (data.proof) {
          await SecureStore.setItemAsync('kv_last_stats_proof', JSON.stringify(data.proof));
          await SecureStore.setItemAsync('kv_last_stats', JSON.stringify(data.stats));
        }

        // DAPP ATTEST: anchor the Halo2-IPA-DApp-V1 proof on Kaspa L1.
        // k:'dapp' announce (pledge-anchored, Mailbox-visible) + k:'attest'
        // chunks carrying the proof. Replaces the dead Arweave path.
        if (sendType === 'dapp' && data.verified && data.proof) {
          try {
            const { publishContent, announceToRegistry } = require('./payload_publish');
            const { publishConfigChunks } = require('./config_chunks');
            const { _kvResolvePrivHex } = require('./proposal_share');
            const _priv = await _kvResolvePrivHex();
            const _addr = (await SecureStore.getItemAsync('kv_kaspa_address'))
              || (await SecureStore.getItemAsync('kaspa_address')) || '';
            if (_priv && myPubkey && _addr) {
              const _owner = { privateKeyHex: _priv, pubkeyHex: myPubkey, address: _addr, network: require('./kv_net').KV_NET as any };
              const DAPP_PLEDGE_SOMPI = 500_000_000n; // 5 KAS anchor
              const _dAge = await require('./kv_age').askGameAge(sendName || 'this DApp'); // KV_AGE_RATING (Apple 4.7)
              if (!_dAge) throw new Error('age rating required - nothing published');
              const _pub: any = await publishContent(_owner, 'dapp', {
                name: sendName,
                category: 'UtilityTool',
                dappId: data.dapp_id,
                codeHash: data.code_hash,
                codeUrl: sendCodeUrl,
                board: data.board,
              }, 1, DAPP_PLEDGE_SOMPI); // nonce 1 = dapp slot (0 = store)
              if (_pub && _pub.success !== false) {
                console.log('[DAppAttest] published · addr:', _pub.storeAddress);
                try { await announceToRegistry(_owner, _pub.storeAddress, sendName, 'GameGrid', 'dapp', { age: _dAge }); } catch {} // KV_DKIM_ANNOUNCE: kind arg was missing - announce landed on the store registry
                const _attest = {
                  kind: 'dapp_verify',
                  dappId: data.dapp_id,
                  codeHash: data.code_hash,
                  board: data.board,
                  proofType: data.proof.proof_type,
                  publicInputsHash: data.proof.public_inputs_hash,
                  publicInputs: data.bound_proof ? data.bound_proof.public_inputs : undefined,
                  vkFingerprint: data.bound_proof ? data.bound_proof.vk_fingerprint : undefined,
                  proofB64: (() => { try {
                    const bytes = data.proof.proof_bytes;
                    if (typeof bytes === 'string') return bytes;
                    let bin = ''; for (const b of bytes) bin += String.fromCharCode(b);
                    return btoa(bin);
                  } catch { return ''; } })(),
                  generatedAt: data.proof.generated_at,
                };
                const _ck: any = await publishConfigChunks(_owner, _pub.storeAddress, _attest);
                if (_ck.success) console.log('[DAppAttest] proof anchored:', _ck.totalChunks, 'chunk(s), hash', _ck.hash.slice(0, 16));
                else console.warn('[DAppAttest] proof anchor incomplete:', _ck.error);
              } else {
                console.warn('[DAppAttest] dapp publish failed:', _pub && _pub.error);
              }
            }
          } catch (e) { console.warn('[DAppAttest] anchor error (verify still succeeded):', e); }
        }
        const updatedEvents = [newEvent, ...verificationEvents];
        setVerificationEvents(updatedEvents);
        await SecureStore.setItemAsync('kv_verification_events', JSON.stringify(updatedEvents));
        
        setShowSendModal(false);
        setSendName('');
        setSendCodeUrl('');
        setSendDescription('');
        
        Alert.alert(
          newEvent.status === 'verified' ? 'Verified ✓' : 'Not verified',
          newEvent.status === 'verified'
            ? (newEvent.proofId
                ? `Your ${sendType} proof was checked against the public verifier and saved on your phone. Find it under My badges - anyone can check it.`
                : `Town Hall verified your ${sendType}.`)
            : (data.error || (data.scan_result && data.scan_result.status) || `The ${sendType} did not pass verification.`),
          [{ text: 'OK' }]
        );
      } else {
        // Check for APT conflict
        if (data.apt_conflict) {
          setAptConflict({
            requestedApt: data.requested_apt,
            existingOwner: data.existing_owner,
            suggestedAlternatives: data.alternatives || [],
          });
          setShowAptConflict(true);
        } else {
          Alert.alert('Error', data.error || 'Submission failed');
        }
      }
    } catch (error) {
      Alert.alert('Error', 'Network error. Try again.');
    }
    
    setIsSending(false);
  };
  
  // RECEIVE: Load and download proofs
  const handleReceiveProofs = async () => {
    setShowReceiveModal(true);
    setIsLoadingProofs(true);
    
    try {
      // KV_NO_ARWEAVE: proofs live on this phone (checked when they arrived)
      setMyProofs(verificationEvents.filter((e) => !!e.proofId));
    } catch (error) {
      Alert.alert('Error', 'Failed to load proofs');
    }
    
    setIsLoadingProofs(false);
  };
  
  // KV_NO_ARWEAVE: copy the proof itself + where anyone can check it
  const handleDownloadProof = async (proofId: string, name: string) => {
    try {
      const p = await kvLoadProof(proofId);
      if (!p) { Alert.alert('Not found', 'This proof is no longer on this phone.'); return; }
      const bundle = { kind: p.kind, name, proof: p.proof, check: 'POST ' + TOWNHALL_BASE + '/api/verify/' + p.kind + '-check  body: {"proof": <proof>}' };
      await Clipboard.setStringAsync(JSON.stringify(bundle));
      Alert.alert('Proof copied', 'Paste it anywhere. Anyone can check it at /api/verify/' + p.kind + '-check against the published VK.');
    } catch (error) {
      Alert.alert('Error', 'Failed to copy proof');
    }
  };
  
  // Generate stats hash
  const generateStatsHash = async (stats: UserStats | null): Promise<string> => {
    if (!stats) return '';
    const statsJson = JSON.stringify({
      xp: stats.xp,
      successes: stats.successes,
      deadlocks: stats.deadlocks,
      totalTransactions: stats.totalTransactions,
    });
    // In production: use crypto hash
    return `stats_${Date.now()}`;
  };
  
  // Handle APT conflict resolution
  const handleChangeApt = async (newApt: string) => {
    try {
      const response = await fetch(`${TOWNHALL_BASE}/api/apt/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          pubkey: myPubkey, 
          current_apt: myApt,
          new_apt: newApt,
        }),
      });
      
      const data = await response.json();
      
      if (data.ok || data.found || data.proof) {
        setMyApt(newApt);
        await SecureStore.setItemAsync('kv_apt_number', newApt);
        setShowAptConflict(false);
        Alert.alert('Success', `Your APT is now ${newApt}`);
      } else {
        Alert.alert('Error', data.error || 'Failed to change APT');
      }
    } catch (error) {
      Alert.alert('Error', 'Network error');
    }
  };
  
  // Request verification (for current user)
  const handleVerify = async () => {
    if (traitCount < 6) {
      Alert.alert(
        'Passport Required',
        `You need 6 traits to verify. You have ${traitCount}.`,
        [{ text: 'OK' }]
      );
      return;
    }
    
    setIsVerifying(true);
    
    try {
      // Build avatar from recipe
      let avatar = { animal:'',class:'',combatStyle:'',definingMoment:'',formativeMemory:'',lifePhilosophy:'',loreOrigin:'',mutant:'',mutate:'',name:'',occupation:'',originStory:'',personality:'',powerSpike:'',race:'',signatureMove:'',voiceLine:'',weakness:'' };
      try {
        const recipeStr = await SecureStore.getItemAsync('kv_avatar_recipe');
        if (recipeStr) {
          const r = JSON.parse(recipeStr);
          avatar.name = r.name || '';
          avatar.race = r.race || '';
          avatar.class = r.class || '';
          avatar.occupation = r.occupation || '';
          avatar.animal = r.animal || '';
          avatar.originStory = r.originStory || '';
          avatar.formativeMemory = r.formativeMemory || '';
          avatar.lifePhilosophy = r.lifePhilosophy || '';
          avatar.powerSpike = r.powerSpike || '';
          avatar.signatureMove = r.signatureMove || '';
          avatar.voiceLine = r.voiceLine || '';
          avatar.personality = r.characterDescription || r.scenarioDesire || '';
          avatar.definingMoment = r.scenarioDesire || r.characterDescription || '';
        }
      } catch {}
      const response = await fetch(`${TOWNHALL_BASE}/verify-identity`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pubkey: myPubkey, avatar, signature: 'self-attest' }),
      });
      const data = await response.json();
      
      if (data.ok || data.success || data.proof_id) {
        // Poll for async proof
        if (data.proof_id) {
          const pollForProof = async () => {
            for (let i = 0; i < 48; i++) {
              await new Promise(r => setTimeout(r, 5000));
              try {
                const pollRes = await fetch(`${TOWNHALL_BASE}/proof-status/${data.proof_id}?t=${Date.now()}`);
                const pollData = await pollRes.json();
                console.log('[TownHall] Proof poll:', pollData.status);
                if (pollData.status === 'ready' && pollData.response) {
                  data.proof_hash = pollData.response.proof_hash;
                  data.proof_public_inputs = pollData.response.proof_public_inputs;
                  break;
                }
                if (pollData.status === 'failed') break;
                if (!pollData.status && pollData.error) continue; // Wrong container, retry
              } catch {}
            }
          };
          await pollForProof();
        }
        setIsVerified(true);
        // KV_NO_ARWEAVE: the verified flag no longer depends on a (dead) Arweave upload
        await SecureStore.setItemAsync('kv_townhall_verified', 'true');
        if (data.proof_hash) await SecureStore.setItemAsync('kv_verification_tx', String(data.proof_hash));
        Alert.alert('✓ Verified!', 'Town Hall verified your identity' + (data.proof_hash ? '. Proof: ' + String(data.proof_hash).slice(0, 24) + '…' : '.'));
      } else {
        Alert.alert('Check did not pass', data.error || 'Please try again.');
      }
    } catch (error) {
      Alert.alert('Check did not pass', 'Network error. Please try again.');
    }
    
    setIsVerifying(false);
  };
  
  // Copy address
  const handleCopyAddress = async () => {
    if (myAddress) {
      await Clipboard.setStringAsync(myAddress);
      Alert.alert('Copied', 'Address copied to clipboard');
    }
  };
  
  // Copy APT
  const handleCopyApt = async () => {
    if (myApt) {
      await Clipboard.setStringAsync(myApt);
      Alert.alert('Copied', 'APT number copied to clipboard');
    }
  };
  const [aptRegistering, setAptRegistering] = React.useState(false);
  // Register (backfill) APT -> pubkey mapping on Arweave. APT is derived from pubkey, so record is self-verifying.
  const handleRegisterApt = async () => {
    // KV_NO_ARWEAVE: APT search used an Arweave index (dead). An APT is derived FROM the pubkey,
    // so it can't be looked up without an index - share your pubkey or kaspa: address instead;
    // Town Hall looks those up straight from the chain.
    const share = myAddress || myPubkey || '';
    if (share) { await Clipboard.setStringAsync(share); }
    Alert.alert('Share your address instead', 'People can look you up by your kaspa: address or pubkey - both resolve straight from the chain. ' + (share ? 'Your address was copied.' : ''));
  };
  
  // Get icon for result type
  const getTypeIcon = (type?: string) => {
    switch (type) {
      case 'apt':
      case 'address':
        return <User size={rs.s(20)} color={COLORS.indigo500} />;
      case 'store':
        return <Package size={rs.s(20)} color={COLORS.amber600} />;
      case 'academic':
        return <GraduationCap size={rs.s(20)} color={COLORS.green500} />;
      case 'service':
        return <Wrench size={rs.s(20)} color={COLORS.stone500} />;
      case 'dapp':
        return <Gamepad2 size={rs.s(20)} color={COLORS.indigo500} />;
      default:
        return <Building2 size={rs.s(20)} color={COLORS.stone500} />;
    }
  };
  
  return (
    <View style={styles.container}>
      <StatusBar barStyle="dark-content" />
      
      {/* Town Hall Building Background */}
      <TownHallBackground />
      
      {/* Content overlay */}
      <ScrollView 
        style={styles.scrollView}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {/* Spacer for building */}
        <View style={styles.buildingSpacer} />
        
        {/* Title */}
        <View style={styles.titleBar}>
          {onClose && (
            <TouchableOpacity onPress={onClose} style={{ paddingRight: 12, paddingVertical: 4 }}>
              <Text style={{ fontSize: 16, color: COLORS.amber600, fontWeight: 'bold' }}>← Back</Text>
            </TouchableOpacity>
          )}
          <Building2 size={rs.s(24)} color={COLORS.amber600} />
          <Text style={styles.title}>Town Hall</Text>
        </View>
        {/* KV_TH_UI: what Town Hall is for, then three tabs */}
        <View style={{ backgroundColor: 'rgba(255,255,255,0.92)', borderRadius: rs.s(14), padding: rs.s(12), marginBottom: rs.s(12) }}>
          <Text style={{ fontSize: rs.font(13), color: COLORS.stone800, lineHeight: rs.font(19) }}>The village's safety desk: check links, people, stores and DApps before you trust them - and get your own work verified.</Text>
          <View style={{ flexDirection: 'row', backgroundColor: '#f5f5f4', borderRadius: rs.s(10), padding: 3, marginTop: rs.s(10) }}>
            {([['check', '🔍 Check'], ['mine', '🪪 My ID'], ['nodes', '🖥 Nodes'], ['report', '🚨 Report']] as const).map(([k, l]) => (
              <TouchableOpacity key={k} onPress={() => setThTab(k)} style={{ flex: 1, paddingVertical: rs.s(10), minHeight: 44, justifyContent: 'center', borderRadius: rs.s(8), alignItems: 'center', backgroundColor: thTab === k ? (k === 'report' ? '#b91c1c' : COLORS.amber600) : 'transparent' }}>
                <Text style={{ color: thTab === k ? '#fff' : COLORS.stone500, fontWeight: 'bold', fontSize: rs.font(13) }}>{l}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>
        
        {thTab === 'check' ? (<>
        {/* KV_LINK_CHECK */}
        <View style={styles.card}>
          <Text style={styles.cardTitle}>🔎 Check a link</Text>
          <Text style={styles.cardSubtitle}>
            Drop a link before you open it. TownHall visits the page for you (following redirects) and checks it against 100,000+ known phishing sites (MetaMask's list plus KasVillage's own) and looks for scam signs: look-alike domains, seed-phrase prompts, wallet drainers, clipboard hijacks, hidden code.
            {'\n\n'}Advisory only: this check cannot prove a site is safe. Always proceed with caution.
          </Text>
          <LinkCheck />
        </View>
        </>) : null}

        {/* KV_IC3: report fraud - permanent home for the disclaimer's ic3.gov link */}
        {thTab === 'report' ? (<>
        <View style={[styles.card, { marginBottom: rs.s(10) }]}>
          <Text style={styles.cardTitle}>🚨 Scammed or targeted?</Text>
          <Text style={[styles.cardSubtitle, { fontSize: rs.font(13), lineHeight: rs.font(19) }]}>{'KasVillage has no company behind it to call. Two things to do:\n\n1. Report it to the FBI at ic3.gov (tap the red box below).\n2. Flag the listing in the Mailbox so the moderator can delist it.\n\nNever share your seed card or backup QR codes with anyone who "offers to help".'}</Text>
        </View>
        <TouchableOpacity
          onPress={() => { try { Linking.openURL('https://www.ic3.gov'); } catch {} }}
          style={{ backgroundColor: '#fef2f2', borderWidth: 1, borderColor: '#fecaca', borderRadius: rs.s(10), padding: rs.s(12), marginBottom: rs.s(12) }}
        >
          <Text style={{ fontSize: rs.font(12), fontWeight: '700', color: '#991b1b' }}>🚨 Report fraud</Text>
          <Text style={{ fontSize: rs.font(10), color: '#7f1d1d', marginTop: 2 }}>
            Scammed or targeted in a scam? KasVillage has no company behind it to call. Report internet crime
            to the FBI at ic3.gov (tap here) and flag the listing in the Mailbox so the mod can delist it.
          </Text>
        </TouchableOpacity>
        </>) : null}

        {/* Search Section */}
        {thTab === 'check' ? (<>
        <View style={styles.card}>
          <Text style={styles.cardTitle}>🔍 Is it verified?</Text>
          <Text style={styles.cardSubtitle}>
            Look up any APT number, Kaspa address, store or DApp to see whether Town Hall has verified it.
          </Text>
          
          <View style={styles.searchRow}>
            <TextInput
              style={styles.searchInput}
              value={searchQuery}
              onChangeText={setSearchQuery}
              placeholder="APT-303, kaspa:..., dapp-xyz..."
              placeholderTextColor={COLORS.stone400}
              autoCapitalize="none"
              onSubmitEditing={handleSearch}
            />
            <TouchableOpacity
              style={styles.searchBtn}
              onPress={handleSearch}
              disabled={isSearching}
            >
              {isSearching ? (
                <ActivityIndicator size="small" color={COLORS.white} />
              ) : (
                <Search size={rs.s(20)} color={COLORS.white} />
              )}
            </TouchableOpacity>
          </View>
          
          {/* Search Result */}
          {searchResult && (
            <View style={[
              styles.resultBox,
              searchResult.found && searchResult.verified && styles.resultBoxVerified,
              searchResult.found && !searchResult.verified && styles.resultBoxUnverified,
              !searchResult.found && styles.resultBoxNotFound,
            ]}>
              {searchResult.found ? (
                <>
                  <View style={styles.resultHeader}>
                    {getTypeIcon(searchResult.type)}
                    <Text style={styles.resultType}>
                      {searchResult.type?.toUpperCase()}
                    </Text>
                    {searchResult.verified ? (
                      <View style={styles.verifiedBadge}>
                        <CheckCircle size={rs.s(14)} color={COLORS.green500} />
                        <Text style={styles.verifiedText}>Verified{(searchResult as any).advisory ? ' per relay index (advisory)' : ''}</Text>
                      </View>
                    ) : (
                      <View style={styles.unverifiedBadge}>
                        <Clock size={rs.s(14)} color={COLORS.amber600} />
                        <Text style={styles.unverifiedText}>Unverified</Text>
                      </View>
                    )}
                  </View>
                  
                  {searchResult.aptNumber && (
                    <Text style={styles.resultApt}>🏠 {searchResult.aptNumber}</Text>
                  )}
                  {searchResult.name && (
                    <Text style={styles.resultName}>{searchResult.name}</Text>
                  )}
                  {searchResult.address && (
                    <Text style={styles.resultAddress} numberOfLines={1}>
                      {searchResult.address}
                    </Text>
                  )}
                  {searchResult.traits !== undefined && (
                    <Text style={styles.resultTraits}>
                      {searchResult.traits}/6 traits
                    </Text>
                  )}
                  
                  {/* DApp owner-only verify button */}
                  {false && (
                    <TouchableOpacity style={styles.resultVerifyBtn}>
                      <Shield size={rs.s(16)} color={COLORS.white} />
                      <Text style={styles.resultVerifyText}>Check this DApp</Text>
                    </TouchableOpacity>
                  )}
                  
                  {/* Non-owner sees status only */}
                  {searchResult.type === 'dapp' && !searchResult.isOwner && !searchResult.verified && (
                    <View style={styles.pendingNote}>
                      <AlertTriangle size={rs.s(14)} color={COLORS.amber600} />
                      <Text style={styles.pendingText}>
                        No signed on-chain listing yet
                      </Text>
                    </View>
                  )}
                  
                  {/* KV_NO_ARWEAVE: Arweave links retired */}
                </>
              ) : (
                <View style={styles.notFoundBox}>
                  <XCircle size={rs.s(24)} color={COLORS.red500} />
                  <Text style={styles.notFoundText}>{searchResult.error}</Text>
                </View>
              )}
            </View>
          )}
        </View>
        
        </>) : null}
        {/* Your Identity Section */}
        {thTab === 'mine' ? (<>
        <View style={styles.card}>
          <Text style={styles.cardTitle}>🪪 Your village ID</Text>
          
          {myApt ? (
            <>
              <View style={styles.identityRow}>
                <View style={styles.identityInfo}>
                  <Text style={styles.identityLabel}>Apartment number (your village ID)</Text>
                  <Text style={styles.identityValue}>{myApt}</Text>
                </View>
                <TouchableOpacity style={styles.copyBtn} onPress={handleCopyApt}>
                  <Copy size={rs.s(18)} color={COLORS.amber600} />
                </TouchableOpacity>
              </View>
              <TouchableOpacity
                style={{ marginTop: 8, paddingVertical: 10, paddingHorizontal: 12, backgroundColor: COLORS.amber600, borderRadius: 8, alignItems: 'center', opacity: aptRegistering ? 0.6 : 1 }}
                disabled={aptRegistering}
                onPress={handleRegisterApt}
              >
                <Text style={{ color: '#fff', fontSize: 13, fontWeight: 'bold' }}>{'Copy my address (how people find you)'}</Text>
              </TouchableOpacity>
              
              <View style={styles.identityRow}>
                <View style={styles.identityInfo}>
                  <Text style={styles.identityLabel}>Kaspa Address</Text>
                  <Text style={styles.identityAddress} numberOfLines={1}>
                    {myAddress}
                  </Text>
                </View>
                <TouchableOpacity style={styles.copyBtn} onPress={handleCopyAddress}>
                  <Copy size={rs.s(18)} color={COLORS.amber600} />
                </TouchableOpacity>
              </View>
              
              {/* Verification Status */}
              <View style={styles.statusRow}>
                <View style={styles.statusItem}>
                  <Text style={styles.statusLabel}>Traits</Text>
                  <Text style={styles.statusValue}>{Math.min(traitCount, 6)} of 6</Text>
                </View>
                <View style={styles.statusItem}>
                  <Text style={styles.statusLabel}>Level</Text>
                  <Text style={styles.statusValue}>
                    {accessLevel === 'VERIFIED_PASSPORT' ? '🏰 Passport' :
                     accessLevel === 'PASSPORT_ELIGIBLE' ? '📜 Eligible' :
                     accessLevel === 'RESIDENT' ? '🏠 Resident' : '👤 Guest'}
                  </Text>
                </View>
                <View style={styles.statusItem}>
                  <Text style={styles.statusLabel}>Status</Text>
                  {isVerified ? (
                    <View style={styles.miniVerified}>
                      <CheckCircle size={rs.s(12)} color={COLORS.green500} />
                      <Text style={styles.miniVerifiedText}>Verified</Text>
                    </View>
                  ) : (
                    <Text style={styles.statusValue}>—</Text>
                  )}
                </View>
              </View>
              
              {/* User Stats Display */}
              {myStats && (
                <View style={styles.statsBox}>
                  <Text style={styles.statsTitle}>📊 Your Stats</Text>
                  <View style={styles.statsGrid}>
                    <View style={styles.statItem}>
                      <Text style={styles.statValue}>{myStats.xp}</Text>
                      <Text style={styles.statLabel}>XP</Text>
                    </View>
                    <View style={styles.statItem}>
                      <Text style={styles.statValue}>{myStats.successes}</Text>
                      <Text style={styles.statLabel}>Finished</Text>
                    </View>
                    <View style={styles.statItem}>
                      <Text style={styles.statValue}>{myStats.deadlocks}</Text>
                      <Text style={styles.statLabel}>Unresolved</Text>
                    </View>
                    <View style={styles.statItem}>
                      <Text style={styles.statValue}>
                        {((1 + myStats.successes) / (2 + myStats.successes + myStats.deadlocks) * 100).toFixed(0)}%
                      </Text>
                      <Text style={styles.statLabel}>Trust</Text>
                    </View>
                  </View>
                </View>
              )}
              
              {/* Verification Proof Buttons (NOT wallet send/receive) */}
              <Text style={styles.proofSectionTitle}>✅ Trust badges</Text>
              <View style={styles.actionRow}>
                <TouchableOpacity style={styles.actionBtn} onPress={handleReceiveProofs}>
                  <Download size={rs.s(20)} color={COLORS.white} />
                  <Text style={styles.actionBtnText}>My badges</Text>
                </TouchableOpacity>
                <TouchableOpacity style={[styles.actionBtn, styles.sendBtn]} onPress={() => { setSendAddress(myAddress || ''); setShowSendModal(true); }}>
                  <Upload size={rs.s(20)} color={COLORS.white} />
                  <Text style={styles.actionBtnText}>Get a badge</Text>
                </TouchableOpacity>
              </View>
              <Text style={styles.proofNote}>
                A badge shows people your store, game or stats were checked and are real.{'\n'}
                Your badges stay on this phone. Anyone you share them with can check them.
              </Text>
            </>
          ) : (
            <View style={styles.noWalletBox}>
              <AlertTriangle size={rs.s(24)} color={COLORS.amber600} />
              <Text style={styles.noWalletText}>No wallet registered</Text>
              <TouchableOpacity style={styles.downloadBtn}>
                <Download size={rs.s(18)} color={COLORS.white} />
                <Text style={styles.downloadBtnText}>Create Wallet</Text>
              </TouchableOpacity>
            </View>
          )}
        </View>
        
        {/* Verification Events History */}
        {verificationEvents.length > 0 && (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>📜 Past checks</Text>
            {verificationEvents.slice(0, 5).map((event) => (
              <View key={event.id} style={styles.eventRow}>
                <View style={styles.eventIcon}>
                  {event.type === 'dapp' ? <Gamepad2 size={rs.s(16)} color={COLORS.indigo500} /> :
                   event.type === 'store' ? <Package size={rs.s(16)} color={COLORS.amber600} /> :
                   event.type === 'stats' ? <BarChart3 size={rs.s(16)} color={COLORS.green500} /> :
                   <Shield size={rs.s(16)} color={COLORS.stone500} />}
                </View>
                <View style={styles.eventInfo}>
                  <Text style={styles.eventName}>{event.name}</Text>
                  <Text style={styles.eventType}>{event.type.toUpperCase()}</Text>
                </View>
                <View style={[
                  styles.eventStatus,
                  event.status === 'verified' && styles.eventStatusVerified,
                  event.status === 'pending' && styles.eventStatusPending,
                  event.status === 'rejected' && styles.eventStatusRejected,
                ]}>
                  <Text style={styles.eventStatusText}>
                    {event.status === 'verified' ? '✓' : event.status === 'pending' ? '⏳' : event.status === 'expired' ? '–' : '✗'}
                  </Text>
                </View>
                {event.proofId && (
                  <TouchableOpacity onPress={() => handleDownloadProof(event.proofId!, event.name)}>
                    <ExternalLink size={rs.s(16)} color={COLORS.indigo500} />
                  </TouchableOpacity>
                )}
              </View>
            ))}
          </View>
        )}
        
        {/* Verify Your Content Section */}
        <View style={styles.card}>
          <Text style={styles.cardTitle}>🛡️ Get your work checked</Text>
          <Text style={styles.cardSubtitle}>
            Verification makes your storefronts, DApps, academics, and services visible in search.
            Proofs are checked against the public verifier and kept on your phone - FREE.
          </Text>
          
          {isVerified ? (
            <View style={styles.alreadyVerified}>
              <CheckCircle size={rs.s(24)} color={COLORS.green500} />
              <Text style={styles.alreadyVerifiedText}>
                You're verified! Your content is visible in search.
              </Text>
            
              <TouchableOpacity
                style={{ backgroundColor: '#F59E0B', borderRadius: 10, padding: 12, marginTop: 10, alignItems: 'center', width: '100%' }}
                onPress={() => { setIsVerified(false); }}
              >
                <Text style={{ color: '#000', fontWeight: '700', fontSize: 13 }}>Check again</Text>
              </TouchableOpacity>
            </View>
          ) : traitCount >= 6 ? (
            <TouchableOpacity
              style={styles.verifyBtn}
              onPress={handleVerify}
              disabled={isVerifying}
            >
              {isVerifying ? (
                <ActivityIndicator color={COLORS.white} />
              ) : (
                <>
                  <Shield size={rs.s(20)} color={COLORS.white} />
                  <Text style={styles.verifyBtnText}>Check now (free)</Text>
                </>
              )}
            </TouchableOpacity>
          ) : (
            <View style={styles.needTraitsBox}>
              <Text style={styles.needTraitsText}>
                This identity was created with {traitCount} of 6 traits. Traits are set once, before the wallet is made, and cannot be added later. Reaching seller (Passport) tier requires creating a new identity - which starts reputation and XP from zero.
              </Text>
              <View style={styles.traitProgress}>
                <View
                  style={[
                    styles.traitProgressFill,
                    { width: `${(traitCount / 6) * 100}%` },
                  ]}
                />
              </View>
              <Text style={styles.traitProgressText}>
                {traitCount}/6 traits (fixed at creation)
              </Text>
            </View>
          )}
        </View>
        
        </>) : null}
        {/* User Stats Lookup & Proof Generation */}
        {thTab === 'check' ? (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>📊 Someone's deal record</Text>
          <Text style={styles.cardSubtitle}>
            Look up anyone's finished and unresolved deals, or make a proof of your own to share. Proofs are tied to the Kaspa chain, so anyone can re-check them.
          </Text>
          
          <StatsLookup 
            myApt={myApt}
            myAddress={myAddress}
            myPubkey={myPubkey}
          />
        </View>
        ) : null}
        
        {/* Info Section */}
        {thTab === 'mine' ? (<>
        <View style={styles.infoCard}>
          <Text style={styles.infoTitle}>How checks work</Text>
          <View style={styles.infoRow}>
            <Text style={styles.infoBullet}>1.</Text>
            <Text style={styles.infoText}>
              Complete 6 avatar traits (Passport level)
            </Text>
          </View>
          <View style={styles.infoRow}>
            <Text style={styles.infoBullet}>2.</Text>
            <Text style={styles.infoText}>
              Tap "Check now" — Town Hall looks it over and signs off on it
            </Text>
          </View>
          <View style={styles.infoRow}>
            <Text style={styles.infoBullet}>3.</Text>
            <Text style={styles.infoText}>
              Your proof is checked on the spot and saved on your phone (FREE)
            </Text>
          </View>
          <View style={styles.infoRow}>
            <Text style={styles.infoBullet}>4.</Text>
            <Text style={styles.infoText}>
              Your content becomes visible in search
            </Text>
          </View>
        </View>
        
        </>) : null}
        {/* KV_TH_NODES: the ledger service gets its own tab */}
        {thTab === 'nodes' ? (<>
        <View style={[styles.card, { marginBottom: rs.s(10) }]}>
          <Text style={styles.cardTitle}>🖥 Village nodes</Text>
          <Text style={[styles.cardSubtitle, { fontSize: rs.font(13), lineHeight: rs.font(19) }]}>{'Neighbors\u2019 computers that keep the village online and keep copies of its records, so history is never lost. They never touch your money or your keys.'}</Text>
        </View>
        <LedgerService onRegister={onNavigateNodeRegister} />
        {(() => { const { KvMyRelayCard } = require('./kv_my_relay_card'); return <KvMyRelayCard />; })()}
        </>) : null}
        {thTab === 'check' ? (
          <TouchableOpacity onPress={() => setThTab('report')} style={{ alignSelf: 'center', paddingVertical: rs.s(10), minHeight: 44, justifyContent: 'center' }}>
            <Text style={{ color: '#b91c1c', fontSize: rs.font(13), fontWeight: 'bold' }}>🚨 Scammed or targeted? Report it ›</Text>
          </TouchableOpacity>
        ) : null}

        <View style={styles.bottomSpacer} />
      </ScrollView>
      
      {/* SEND VERIFICATION MODAL */}
      <Modal visible={showSendModal} animationType="slide" transparent>
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>📤 Send to be checked</Text>
              <TouchableOpacity onPress={() => setShowSendModal(false)}>
                <XCircle size={rs.s(24)} color={COLORS.stone400} />
              </TouchableOpacity>
            </View>
            
            <Text style={styles.modalSubtitle}>
              Submit your content for Town Hall to review (FREE). DApp, academic and stats proofs are SNARK-bound: every claim is a public input and anyone can verify them at /api/verify/*-check. Store and service reviews are Town Hall attestations.
            </Text>
            
            {/* Type selector */}
            <View style={styles.typeSelector}>
              {(['dapp', 'store', 'stats'] as const).map((type) => (
                <TouchableOpacity
                  key={type}
                  style={[styles.typeBtn, sendType === type && styles.typeBtnActive]}
                  onPress={() => setSendType(type)}
                >
                  {type === 'dapp' && <Gamepad2 size={rs.s(16)} color={sendType === type ? COLORS.white : COLORS.stone600} />}
                  {type === 'store' && <Package size={rs.s(16)} color={sendType === type ? COLORS.white : COLORS.stone600} />}
                  {type === 'stats' && <BarChart3 size={rs.s(16)} color={sendType === type ? COLORS.white : COLORS.stone600} />}
                  <Text style={[styles.typeBtnText, sendType === type && styles.typeBtnTextActive]}>
                    {type === 'dapp' ? 'DApp/Game' : type === 'store' ? 'Store' : 'Stats'}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
            
            {/* Name input */}
            <Text style={styles.inputLabel}>Name</Text>
            <TextInput
              style={styles.modalInput}
              value={sendName}
              onChangeText={setSendName}
              placeholder={sendType === 'stats' ? 'My stats' : `My ${sendType} name...`}
              placeholderTextColor={COLORS.stone400}
            />
            
            {/* Code URL for DApps */}
            {sendType === 'dapp' && (
              <>
                <Text style={styles.inputLabel}>Code Repository URL</Text>
                <TextInput
                  style={styles.modalInput}
                  value={sendCodeUrl}
                  onChangeText={setSendCodeUrl}
                  placeholder="https://github.com/..."
                  placeholderTextColor={COLORS.stone400}
                  autoCapitalize="none"
                />
                <Text style={styles.inputHint}>
                  Town Hall will verify your code follows rules (no casino, no prohibited content)
                </Text>
              </>
            )}
            
            {/* Stats preview */}
            {sendType === 'stats' && myStats && (
              <View style={styles.statsPreview}>
                <Text style={styles.statsPreviewTitle}>Stats to check:</Text>
                <Text style={styles.statsPreviewText}>
                  XP: {myStats.xp} | Success: {myStats.successes} | Deadlock: {myStats.deadlocks}
                </Text>
                <Text style={styles.statsPreviewText}>
                  Trust: {((1 + myStats.successes) / (2 + myStats.successes + myStats.deadlocks) * 100).toFixed(1)}%
                </Text>
              </View>
            )}

            {/* Kaspa Address for L1 queries */}
            {sendType === 'stats' && (
              <>
                <Text style={styles.inputLabel}>Kaspa Address (for L1 proof)</Text>
                <TextInput
                  style={styles.modalInput}
                  value={sendAddress}
                  onChangeText={setSendAddress}
                  placeholder="kaspa:qr0n..."
                  placeholderTextColor={COLORS.stone400}
                  autoCapitalize="none"
                />
                <Text style={styles.inputHint}>
                  Your on-chain address — needed to verify L1 transaction history
                </Text>
              </>
            )}
            
            {/* Description */}
            <Text style={styles.inputLabel}>Description (optional)</Text>
            <TextInput
              style={[styles.modalInput, styles.modalInputMulti]}
              value={sendDescription}
              onChangeText={setSendDescription}
              placeholder="Brief description..."
              placeholderTextColor={COLORS.stone400}
              multiline
              numberOfLines={3}
            />
            
            <TouchableOpacity
              style={[styles.submitBtn, isSending && styles.submitBtnDisabled]}
              onPress={handleSendVerification}
              disabled={isSending}
            >
              {isSending ? (
                <ActivityIndicator color={COLORS.white} />
              ) : (
                <>
                  <Upload size={rs.s(18)} color={COLORS.white} />
                  <Text style={styles.submitBtnText}>Submit for Verification</Text>
                </>
              )}
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
      
      {/* RECEIVE PROOFS MODAL */}
      <Modal visible={showReceiveModal} animationType="slide" transparent>
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>📥 Your Verification Proofs</Text>
              <TouchableOpacity onPress={() => setShowReceiveModal(false)}>
                <XCircle size={rs.s(24)} color={COLORS.stone400} />
              </TouchableOpacity>
            </View>
            
            <Text style={styles.modalSubtitle}>
              Your proofs, saved on this phone. Copy one to share it - anyone can verify it at the public check endpoint.
            </Text>
            
            {isLoadingProofs ? (
              <ActivityIndicator size="large" color={COLORS.amber500} style={{ marginVertical: rs.s(40) }} />
            ) : myProofs.length === 0 ? (
              <View style={styles.noProofsBox}>
                <FileCode size={rs.s(40)} color={COLORS.stone300} />
                <Text style={styles.noProofsText}>No proofs yet</Text>
                <Text style={styles.noProofsSubtext}>Submit content for verification to get proofs</Text>
              </View>
            ) : (
              <ScrollView style={styles.proofsScroll}>
                {myProofs.map((proof) => (
                  <View key={proof.id} style={styles.proofCard}>
                    <View style={styles.proofHeader}>
                      {proof.type === 'dapp' && <Gamepad2 size={rs.s(20)} color={COLORS.indigo500} />}
                      {proof.type === 'store' && <Package size={rs.s(20)} color={COLORS.amber600} />}
                      {proof.type === 'stats' && <BarChart3 size={rs.s(20)} color={COLORS.green500} />}
                      <Text style={styles.proofName}>{proof.name}</Text>
                    </View>
                    
                    <View style={styles.proofMeta}>
                      <Text style={styles.proofType}>{proof.type.toUpperCase()}</Text>
                      <View style={[
                        styles.proofStatus,
                        proof.status === 'verified' && styles.proofStatusVerified,
                      ]}>
                        {proof.status === 'verified' ? (
                          <CheckCircle size={rs.s(12)} color={COLORS.green500} />
                        ) : (
                          <Clock size={rs.s(12)} color={COLORS.amber600} />
                        )}
                        <Text style={styles.proofStatusText}>{proof.status}</Text>
                      </View>
                    </View>
                    
                    {proof.proofId && (
                      <TouchableOpacity
                        style={styles.downloadProofBtn}
                        onPress={() => handleDownloadProof(proof.proofId!, proof.name)}
                      >
                        <Download size={rs.s(16)} color={COLORS.white} />
                        <Text style={styles.downloadProofText}>Copy proof</Text>
                      </TouchableOpacity>
                    )}
                    
                    <Text style={styles.proofDate}>
                      {new Date(proof.timestamp).toLocaleDateString()}
                    </Text>
                  </View>
                ))}
              </ScrollView>
            )}
            
            <TouchableOpacity
              style={styles.closeModalBtn}
              onPress={() => setShowReceiveModal(false)}
            >
              <Text style={styles.closeModalText}>Close</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
      
      {/* APT CONFLICT MODAL */}
      <Modal visible={showAptConflict} animationType="fade" transparent>
        <View style={styles.modalOverlay}>
          <View style={styles.conflictModal}>
            <AlertCircle size={rs.s(40)} color={COLORS.amber600} />
            <Text style={styles.conflictTitle}>APT Number Conflict</Text>
            <Text style={styles.conflictText}>
              {aptConflict?.requestedApt} is already assigned to another device.
              Please choose a different APT number:
            </Text>
            
            {aptConflict?.suggestedAlternatives.map((alt) => (
              <TouchableOpacity
                key={alt}
                style={styles.altAptBtn}
                onPress={() => handleChangeApt(alt)}
              >
                <Text style={styles.altAptText}>🏠 {alt}</Text>
              </TouchableOpacity>
            ))}
            
            <TouchableOpacity
              style={styles.cancelConflictBtn}
              onPress={() => setShowAptConflict(false)}
            >
              <Text style={styles.cancelConflictText}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </View>
  );
};

// ============================================================================
// STYLES
// ============================================================================
const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: COLORS.cardBg,
  },
  backgroundContainer: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: SCREEN_HEIGHT * 0.45,
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: rs.s(16),
  },
  buildingSpacer: {
    height: SCREEN_HEIGHT * 0.38,
  },
  titleBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: rs.s(10),
    marginBottom: rs.s(16),
  },
  title: {
    fontSize: rs.font(28),
    fontWeight: '900',
    color: COLORS.stone800,
  },
  card: {
    backgroundColor: COLORS.white,
    borderRadius: rs.s(16),
    padding: rs.s(16),
    marginBottom: rs.s(16),
    shadowColor: COLORS.black,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06,
    shadowRadius: 4,
    elevation: 3,
    borderWidth: 1,
    borderColor: '#E7DCCB',
  },
  cardTitle: {
    fontSize: rs.font(17),
    fontWeight: '800',
    color: COLORS.stone800,
    marginBottom: rs.s(6),
  },
  cardSubtitle: {
    fontSize: rs.font(12),
    color: COLORS.stone500,
    marginBottom: rs.s(14),
    lineHeight: rs.font(18),
  },
  searchRow: {
    flexDirection: 'row',
    gap: rs.s(10),
  },
  searchInput: {
    flex: 1,
    backgroundColor: COLORS.stone50,
    borderRadius: rs.s(12),
    paddingHorizontal: rs.s(14),
    paddingVertical: rs.s(12),
    fontSize: rs.font(13),
    color: COLORS.stone800,
    borderWidth: 1,
    borderColor: COLORS.stone200,
  },
  searchBtn: {
    backgroundColor: COLORS.amber600,
    borderRadius: rs.s(12),
    width: rs.s(48),
    justifyContent: 'center',
    alignItems: 'center',
  },
  resultBox: {
    backgroundColor: COLORS.stone50,
    borderRadius: rs.s(12),
    padding: rs.s(14),
    marginTop: rs.s(14),
    borderWidth: 1,
    borderColor: COLORS.stone200,
  },
  resultBoxVerified: {
    backgroundColor: '#f0fdf4',
    borderColor: COLORS.green500,
  },
  resultBoxUnverified: {
    backgroundColor: '#fffbeb',
    borderColor: COLORS.amber500,
  },
  resultBoxNotFound: {
    marginBottom: rs.s(10),
  },
  resultHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: rs.s(8),
    marginBottom: rs.s(10),
  },
  resultType: {
    fontSize: rs.font(10),
    fontWeight: 'bold',
    color: COLORS.stone500,
    flex: 1,
  },
  verifiedBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: rs.s(4),
    backgroundColor: COLORS.green500 + '20',
    borderRadius: rs.s(8),
    paddingHorizontal: rs.s(8),
    paddingVertical: rs.s(4),
  },
  verifiedText: {
    fontSize: rs.font(10),
    fontWeight: 'bold',
    color: COLORS.green600,
  },
  unverifiedBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: rs.s(4),
    backgroundColor: COLORS.amber500 + '20',
    borderRadius: rs.s(8),
    paddingHorizontal: rs.s(8),
    paddingVertical: rs.s(4),
  },
  unverifiedText: {
    fontSize: rs.font(10),
    fontWeight: 'bold',
    color: COLORS.amber700,
  },
  resultApt: {
    fontSize: rs.font(20),
    fontWeight: '900',
    color: COLORS.stone800,
    marginBottom: rs.s(4),
  },
  resultName: {
    fontSize: rs.font(14),
    fontWeight: 'bold',
    color: COLORS.stone700,
    marginBottom: rs.s(4),
  },
  resultAddress: {
    fontSize: rs.font(10),
    fontFamily: 'monospace',
    color: COLORS.stone500,
    marginBottom: rs.s(4),
  },
  resultTraits: {
    fontSize: rs.font(11),
    color: COLORS.stone500,
  },
  resultVerifyBtn: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: rs.s(8),
    backgroundColor: COLORS.green600,
    borderRadius: rs.s(12),
    paddingVertical: rs.s(10),
    marginTop: rs.s(12),
  },
  resultVerifyText: {
    fontSize: rs.font(13),
    fontWeight: 'bold',
    color: COLORS.white,
  },
  pendingNote: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: rs.s(6),
    marginTop: rs.s(10),
  },
  pendingText: {
    fontSize: rs.font(11),
    color: COLORS.amber700,
  },
  arweaveLink: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: rs.s(4),
    marginTop: rs.s(10),
  },
  arweaveLinkText: {
    fontSize: rs.font(11),
    color: COLORS.indigo500,
  },
  notFoundBox: {
    alignItems: 'center',
    gap: rs.s(8),
  },
  notFoundText: {
    fontSize: rs.font(13),
    color: COLORS.red600,
  },
  identityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLORS.stone50,
    borderRadius: rs.s(12),
    padding: rs.s(12),
    marginBottom: rs.s(10),
  },
  identityInfo: {
    flex: 1,
  },
  identityLabel: {
    fontSize: rs.font(12),
    color: COLORS.stone500,
    marginBottom: rs.s(2),
  },
  identityValue: {
    fontSize: rs.font(18),
    fontWeight: 'bold',
    color: COLORS.amber600,
  },
  identityAddress: {
    fontSize: rs.font(11),
    fontFamily: 'monospace',
    color: COLORS.stone700,
  },
  copyBtn: {
    minHeight: 44,
    padding: rs.s(8),
  },
  statusRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: rs.s(14),
  },
  statusItem: {
    alignItems: 'center',
  },
  statusLabel: {
    fontSize: rs.font(12),
    color: COLORS.stone500,
    marginBottom: rs.s(2),
  },
  statusValue: {
    fontSize: rs.font(13),
    fontWeight: 'bold',
    color: COLORS.stone700,
  },
  miniVerified: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: rs.s(3),
  },
  miniVerifiedText: {
    fontSize: rs.font(11),
    fontWeight: 'bold',
    color: COLORS.green600,
  },
  actionRow: {
    flexDirection: 'row',
    gap: rs.s(12),
  },
  actionBtn: {
    minHeight: 44,
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: rs.s(8),
    backgroundColor: COLORS.amber600,
    borderRadius: rs.s(12),
    paddingVertical: rs.s(14),
  },
  actionBtnText: {
    fontSize: rs.font(14),
    fontWeight: 'bold',
    color: COLORS.white,
  },
  noWalletBox: {
    alignItems: 'center',
    paddingVertical: rs.s(20),
  },
  noWalletText: {
    fontSize: rs.font(14),
    color: COLORS.stone500,
    marginVertical: rs.s(10),
  },
  downloadBtn: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: rs.s(8),
    backgroundColor: COLORS.amber600,
    borderRadius: rs.s(12),
    paddingVertical: rs.s(12),
    paddingHorizontal: rs.s(24),
  },
  downloadBtnText: {
    fontSize: rs.font(14),
    fontWeight: 'bold',
    color: COLORS.white,
  },
  alreadyVerified: {
    flexDirection: 'column',
    alignItems: 'center',
    gap: rs.s(10),
    backgroundColor: COLORS.green500 + '15',
    borderRadius: rs.s(12),
    padding: rs.s(14),
  },
  alreadyVerifiedText: {
    flex: 1,
    fontSize: rs.font(13),
    color: COLORS.green700,
  },
  verifyBtn: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: rs.s(10),
    backgroundColor: COLORS.green600,
    borderRadius: rs.s(12),
    paddingVertical: rs.s(16),
  },
  verifyBtnText: {
    fontSize: rs.font(16),
    fontWeight: 'bold',
    color: COLORS.white,
  },
  needTraitsBox: {
    alignItems: 'center',
    paddingVertical: rs.s(10),
  },
  needTraitsText: {
    fontSize: rs.font(13),
    color: COLORS.stone600,
    marginBottom: rs.s(10),
  },
  traitProgress: {
    width: '100%',
    height: rs.s(8),
    backgroundColor: COLORS.stone200,
    borderRadius: rs.s(4),
    overflow: 'hidden',
  },
  traitProgressFill: {
    height: '100%',
    backgroundColor: COLORS.amber500,
    borderRadius: rs.s(4),
  },
  traitProgressText: {
    fontSize: rs.font(11),
    color: COLORS.stone500,
    marginTop: rs.s(6),
  },
  infoCard: {
    backgroundColor: COLORS.stone100,
    borderRadius: rs.s(16),
    padding: rs.s(18),
    marginBottom: rs.s(16),
    borderWidth: 1,
    borderColor: '#E7DCCB',
  },
  infoTitle: {
    fontSize: rs.font(14),
    fontWeight: 'bold',
    color: COLORS.stone700,
    marginBottom: rs.s(12),
  },
  infoRow: {
    flexDirection: 'row',
    gap: rs.s(8),
    marginBottom: rs.s(8),
  },
  infoBullet: {
    fontSize: rs.font(12),
    fontWeight: 'bold',
    color: COLORS.amber600,
    width: rs.s(18),
  },
  infoText: {
    flex: 1,
    fontSize: rs.font(12),
    color: COLORS.stone600,
    lineHeight: rs.font(18),
  },
  bottomSpacer: {
    height: rs.s(100),
  },
  // Stats box
  statsBox: {
    backgroundColor: COLORS.stone50,
    borderRadius: rs.s(12),
    padding: rs.s(14),
    marginBottom: rs.s(14),
  },
  statsTitle: {
    fontSize: rs.font(12),
    fontWeight: 'bold',
    color: COLORS.stone700,
    marginBottom: rs.s(10),
  },
  statsGrid: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  statItem: {
    alignItems: 'center',
  },
  statValue: {
    fontSize: rs.font(18),
    fontWeight: '900',
    color: COLORS.amber600,
  },
  statLabel: {
    fontSize: rs.font(12),
    color: COLORS.stone500,
    marginTop: rs.s(2),
  },
  // Proof section
  proofSectionTitle: {
    fontSize: rs.font(13),
    fontWeight: '700',
    color: COLORS.stone600,
    marginBottom: rs.s(8),
    marginTop: rs.s(4),
  },
  sendBtn: {
    backgroundColor: COLORS.indigo600,
  },
  proofNote: {
    fontSize: rs.font(12),
    color: COLORS.stone500,
    textAlign: 'center',
    marginTop: rs.s(8),
    lineHeight: rs.font(16),
  },
  // Event history
  eventRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: rs.s(10),
    paddingVertical: rs.s(10),
    borderBottomWidth: 1,
    borderBottomColor: COLORS.stone100,
  },
  eventIcon: {
    width: rs.s(32),
    height: rs.s(32),
    borderRadius: rs.s(8),
    backgroundColor: COLORS.stone100,
    justifyContent: 'center',
    alignItems: 'center',
  },
  eventInfo: {
    flex: 1,
  },
  eventName: {
    fontSize: rs.font(13),
    fontWeight: 'bold',
    color: COLORS.stone800,
  },
  eventType: {
    fontSize: rs.font(9),
    color: COLORS.stone500,
  },
  eventStatus: {
    width: rs.s(24),
    height: rs.s(24),
    borderRadius: rs.s(12),
    backgroundColor: COLORS.stone200,
    justifyContent: 'center',
    alignItems: 'center',
  },
  eventStatusVerified: {
    backgroundColor: COLORS.green500 + '30',
  },
  eventStatusPending: {
    backgroundColor: COLORS.amber500 + '30',
  },
  eventStatusRejected: {
    backgroundColor: COLORS.red500 + '30',
  },
  eventStatusText: {
    fontSize: rs.font(12),
  },
  // Modals
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.6)',
    justifyContent: 'flex-end',
  },
  modalContent: {
    backgroundColor: COLORS.white,
    borderTopLeftRadius: rs.s(24),
    borderTopRightRadius: rs.s(24),
    padding: rs.s(20),
    maxHeight: '85%',
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: rs.s(12),
  },
  modalTitle: {
    fontSize: rs.font(18),
    fontWeight: '900',
    color: COLORS.stone800,
  },
  modalSubtitle: {
    fontSize: rs.font(12),
    color: COLORS.stone500,
    marginBottom: rs.s(20),
    lineHeight: rs.font(18),
  },
  typeSelector: {
    flexDirection: 'row',
    gap: rs.s(10),
    marginBottom: rs.s(20),
  },
  typeBtn: {
    minHeight: 44,
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: rs.s(6),
    backgroundColor: COLORS.stone100,
    borderRadius: rs.s(12),
    paddingVertical: rs.s(12),
  },
  typeBtnActive: {
    backgroundColor: COLORS.amber600,
  },
  typeBtnText: {
    fontSize: rs.font(11),
    fontWeight: 'bold',
    color: COLORS.stone600,
  },
  typeBtnTextActive: {
    color: COLORS.white,
  },
  inputLabel: {
    fontSize: rs.font(12),
    fontWeight: 'bold',
    color: COLORS.stone600,
    marginBottom: rs.s(6),
  },
  modalInput: {
    backgroundColor: COLORS.stone50,
    borderRadius: rs.s(10),
    borderWidth: 1,
    borderColor: COLORS.stone200,
    paddingHorizontal: rs.s(14),
    paddingVertical: rs.s(12),
    fontSize: rs.font(14),
    color: COLORS.stone800,
    marginBottom: rs.s(14),
  },
  modalInputMulti: {
    height: rs.s(80),
    textAlignVertical: 'top',
  },
  inputHint: {
    fontSize: rs.font(12),
    color: COLORS.stone500,
    marginTop: rs.s(-10),
    marginBottom: rs.s(14),
  },
  statsPreview: {
    backgroundColor: COLORS.green500 + '15',
    borderRadius: rs.s(10),
    padding: rs.s(12),
    marginBottom: rs.s(14),
  },
  statsPreviewTitle: {
    fontSize: rs.font(11),
    fontWeight: 'bold',
    color: COLORS.green700,
    marginBottom: rs.s(4),
  },
  statsPreviewText: {
    fontSize: rs.font(12),
    color: COLORS.stone600,
  },
  submitBtn: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: rs.s(10),
    backgroundColor: COLORS.green600,
    borderRadius: rs.s(12),
    paddingVertical: rs.s(16),
    marginTop: rs.s(10),
  },
  submitBtnDisabled: {
    backgroundColor: COLORS.stone300,
  },
  submitBtnText: {
    fontSize: rs.font(15),
    fontWeight: 'bold',
    color: COLORS.white,
  },
  // Receive modal
  noProofsBox: {
    alignItems: 'center',
    paddingVertical: rs.s(40),
  },
  noProofsText: {
    fontSize: rs.font(16),
    fontWeight: 'bold',
    color: COLORS.stone500,
    marginTop: rs.s(12),
  },
  noProofsSubtext: {
    fontSize: rs.font(12),
    color: COLORS.stone400,
    marginTop: rs.s(4),
  },
  proofsScroll: {
    maxHeight: rs.s(300),
  },
  proofCard: {
    backgroundColor: COLORS.stone50,
    borderRadius: rs.s(16),
    padding: rs.s(14),
    marginBottom: rs.s(12),
    borderWidth: 1,
    borderColor: '#E7DCCB',
  },
  proofHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: rs.s(10),
    marginBottom: rs.s(8),
  },
  proofName: {
    fontSize: rs.font(14),
    fontWeight: 'bold',
    color: COLORS.stone800,
  },
  proofMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: rs.s(10),
    marginBottom: rs.s(10),
  },
  proofType: {
    fontSize: rs.font(9),
    fontWeight: 'bold',
    color: COLORS.stone500,
    backgroundColor: COLORS.stone200,
    paddingHorizontal: rs.s(6),
    paddingVertical: rs.s(2),
    borderRadius: rs.s(4),
  },
  proofStatus: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: rs.s(4),
  },
  proofStatusVerified: {},
  proofStatusText: {
    fontSize: rs.font(10),
    color: COLORS.stone600,
  },
  downloadProofBtn: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: rs.s(6),
    backgroundColor: COLORS.indigo500,
    borderRadius: rs.s(12),
    paddingVertical: rs.s(10),
    marginBottom: rs.s(8),
  },
  downloadProofText: {
    fontSize: rs.font(12),
    fontWeight: 'bold',
    color: COLORS.white,
  },
  proofDate: {
    fontSize: rs.font(10),
    color: COLORS.stone400,
    textAlign: 'right',
  },
  closeModalBtn: {
    minHeight: 44,
    backgroundColor: COLORS.stone200,
    borderRadius: rs.s(12),
    paddingVertical: rs.s(14),
    alignItems: 'center',
    marginTop: rs.s(16),
  },
  closeModalText: {
    fontSize: rs.font(14),
    fontWeight: 'bold',
    color: COLORS.stone700,
  },
  // Conflict modal
  conflictModal: {
    backgroundColor: COLORS.white,
    borderRadius: rs.s(20),
    padding: rs.s(24),
    margin: rs.s(20),
    alignItems: 'center',
  },
  conflictTitle: {
    fontSize: rs.font(18),
    fontWeight: '900',
    color: COLORS.stone800,
    marginTop: rs.s(12),
    marginBottom: rs.s(8),
  },
  conflictText: {
    fontSize: rs.font(13),
    color: COLORS.stone600,
    textAlign: 'center',
    marginBottom: rs.s(20),
    lineHeight: rs.font(20),
  },
  altAptBtn: {
    minHeight: 44,
    backgroundColor: COLORS.amber100,
    borderRadius: rs.s(12),
    paddingVertical: rs.s(14),
    paddingHorizontal: rs.s(32),
    marginBottom: rs.s(10),
    width: '100%',
    alignItems: 'center',
  },
  altAptText: {
    fontSize: rs.font(16),
    fontWeight: 'bold',
    color: COLORS.amber800,
  },
  cancelConflictBtn: {
    marginTop: rs.s(10),
  },
  cancelConflictText: {
    fontSize: rs.font(14),
    color: COLORS.stone500,
  },
});

export default TownHallScreen;



