// ============================================================================
// KASVILLAGE EXPO - DASHBOARD COMPONENT
// ============================================================================
// Migrated from frontend.jsx with identical UI/UX
// Sims-inspired pixel backgrounds, chessboard header, warm earth tones
// ============================================================================

import React, { useState, useEffect, useContext, useCallback, useMemo, memo } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  Dimensions,
  PixelRatio,
  Animated,
  Modal,
  ActivityIndicator,
  RefreshControl,
  Alert,
} from 'react-native';
import Svg, { Rect, Defs, LinearGradient, Stop, Pattern, Line, Path as SvgPath, Circle as SvgCircle } from 'react-native-svg';
import { 
  MapPin, Wallet, Mail, Store, Scale, User, 
  ShieldCheck, Zap, Activity 
} from 'lucide-react-native';
import { useKaspaPrice } from './useKaspaPrice';
import * as SecureStore from 'expo-secure-store';
import * as Clipboard from 'expo-clipboard';
import ProceduralBackground from './expo_procedural_backgrounds';
// KV_ARWEAVE_RETIRED: SlothPoisonBar (Arweave upload meter) no longer shown
// import { SlothPoisonBar } from './SlothPoisonMeter';
import type { IOULedger } from './IOUBalanceSheetShare';
import { calculateNetPosition } from './IOUBalanceSheetShare';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getFinancialSummary } from './proposal_share';
import { useStreamer, isStreamer, maskAddr, STREAMER_BAL, STREAMER_USD } from './streamer_mode'; // KV_STREAMER
// TownHall stats fetched directly via /user-stats POST (no counterparty_lookup needed)

// ============================================================================
// DASHBOARD STATS HOOK — UTXO Ledger + Arweave + IOU + TX History
// ============================================================================
function useDashboardStats(pubkey?: string, balanceSompiFallback: bigint = 0n, xpFallback: number = 0) {
  const [kvScan, setKvScan] = useState<any>(null);
  const [kvScanning, setKvScanning] = useState(false);
  const [stats, setStats] = useState({
    agreementsCompleted: 0,
    deadlocks: 0,
    pComplete: 0,
    xp: 0,
    totalVolumeSompi: 0,
    totalBalanceSompi: 0n,
    spendableBalanceSompi: 0n,
    committedSompi: 0n,
    iouAllocatedSompi: 0n,
    iousOwedSompi: 0n,
    iousOwedToYouSompi: 0n,
    agreementReturnsSompi: 0n,
    totalSentSompi: 0n,
    totalReceivedSompi: 0n,
    sendCount: 0,
    receiveCount: 0,
    storefronts: 0,
    isSnailPoison: false,
    // TownHall Bayesian
    bayesianScore: 0.5,
    bayesianConfidence: 0,
    townhallRiskRating: 'unknown' as string,
    townhallOnline: false,
    townhallVolumeSompi: 0,
    townhallAvgCompletionMs: 0,
    townhallSuccesses: 0,
    townhallDeadlocks: 0,
    enhancedFactors: null as any,
    pendingProposals: 0,
    acceptedProposals: 0,
    loading: true,
  });

  const refresh = useCallback(async () => {
    setStats(s => ({ ...s, loading: true }));

    try {
      // Derive pubkey from address if all SecureStore keys empty
      let resolvedPubkey = pubkey 
        || (await SecureStore.getItemAsync('kv_public_key')) 
        || (await SecureStore.getItemAsync('kaspa_pubkey')) 
        || (await SecureStore.getItemAsync('kv_l1_pubkey'))
        || (await SecureStore.getItemAsync('public_key'))
        || '';
      const addr = await SecureStore.getItemAsync('kaspa_address') || '';

      if (!resolvedPubkey && addr) {
        // Kaspa P2PK address embeds x-only pubkey in bech32 — decode it
        try {
          const CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
          const dataPart = addr.split(':')[1] || '';
          const stripped = dataPart.slice(0, dataPart.length - 8); // remove 8-char checksum
          const fiveBit: number[] = [];
          for (const c of stripped) {
            const v = CHARSET.indexOf(c);
            if (v === -1) break;
            fiveBit.push(v);
          }
          // first 5-bit value is address type (0=P2PK), skip it
          const payload = fiveBit.slice(1);
          // convert 5-bit to 8-bit
          let acc = 0, bits = 0;
          const bytes: number[] = [];
          for (const v of payload) {
            acc = (acc << 5) | v;
            bits += 5;
            if (bits >= 8) {
              bits -= 8;
              bytes.push((acc >> bits) & 0xff);
            }
          }
          if (bytes.length >= 32) {
            const xOnly = bytes.slice(0, 32).map(b => b.toString(16).padStart(2, '0')).join('');
            resolvedPubkey = (await SecureStore.getItemAsync('kv_public_key')) || ('02' + xOnly); // assume even y (standard for x-only)
            console.log('[DashStats] Derived pubkey from address:', resolvedPubkey.slice(0, 16));
          }
        } catch (e) { console.warn('[DashStats] Address decode error:', e); }
      }

      console.log('[DashStats] pubkey:', resolvedPubkey.slice(0, 12) || 'NONE', 'addr:', addr.slice(0, 20) || 'NONE');
      let kvScanResult: any = null;
      if (resolvedPubkey) {
        setKvScanning(true);
        try {
          kvScanResult = await require('./counterparty_scan').scanCounterparty(String(resolvedPubkey), require('./kv_net').KV_NET, 40);
          setKvScan(kvScanResult);
        } catch (e) { console.warn('[DashStats] self-scan failed:', e); setKvScan({ error: true }); }
        finally { setKvScanning(false); }
      }

      // Read local XP from kv_user_stats (TownHall writes here)
      let localXp = 0;
      try {
        const statsJson = await SecureStore.getItemAsync('kv_user_stats');
        if (statsJson) {
          const us = JSON.parse(statsJson);
          localXp = us.xp ?? 0;
          console.log('[DashStats] Local XP from kv_user_stats:', localXp);
        }
      } catch {}

      // 1) UTXO ledger from AsyncStorage
      let totalBalanceSompi = 0n;
      let spendableBalanceSompi = 0n;
      try { const { releaseOrphanCollateral } = require('./utxo_ledger'); let _live: string[]=[]; try { const raw = await AsyncStorage.getItem('kv_frost_active_list'); if (raw) _live = (JSON.parse(raw)||[]).map((x: any) => x.agrId || x.agreementId).filter(Boolean); } catch {}
      const n = await releaseOrphanCollateral(_live); if (n > 0) console.log('[DashStats] freed', n, 'orphan UTXOs'); } catch {}
      let committedSompi = 0n;
      let iouAllocatedSompi = 0n;
      // DASH-RESYNC: heal stale/foreign ledger cache on every dashboard load
      try {
        const SecureStoreMod = require('expo-secure-store');
        const primary = (await SecureStoreMod.getItemAsync('kv_kaspa_address'))
          || (await SecureStoreMod.getItemAsync('kaspa_address')) || '';
        if (primary) {
          const { syncLedger } = require('./utxo_ledger');
          await syncLedger(primary);
        }
      } catch (e) { console.warn('[DashStats] resync skipped:', e); }
      try {
        const ledgerJson = await AsyncStorage.getItem('kv_utxo_ledger');
        console.log('[DashStats] UTXO ledger:', ledgerJson ? ledgerJson.length + ' chars' : 'NONE');
        if (ledgerJson) {
          const entries: Array<{ amountSompi: string; status: string }> = JSON.parse(ledgerJson);
          for (const e of entries) {
            const amt = BigInt(e.amountSompi);
            totalBalanceSompi += amt;
            switch (e.status) {
              case 'free': spendableBalanceSompi += amt; break;
              case 'iou-allocated': iouAllocatedSompi += amt; break;
              case 'collateral-committed':
              case 'collateral-locked': committedSompi += amt; break;
            }
          }
          console.log('[DashStats] UTXO total:', Number(totalBalanceSompi)/1e8, 'free:', Number(spendableBalanceSompi)/1e8);
        }
      } catch (e) { console.warn('[DashStats] UTXO ledger error:', e); }

      // Fallback: if ledger empty but we have balanceSompi from prop, use it
      if (totalBalanceSompi === 0n && balanceSompiFallback > 0n) {
        totalBalanceSompi = balanceSompiFallback;
        spendableBalanceSompi = balanceSompiFallback; // assume all free if ledger not populated
        console.log('[DashStats] Using balanceSompi fallback:', Number(balanceSompiFallback)/1e8);
      }

      // KV_NET_SCOPE: reputation is per-network. Records carry KV-Network / network fields;
      // legacy records without one are testnet-era. Mainnet trust must be earned on mainnet -
      // otherwise testnet XP (free coins, free trust) would display as real reputation.
      const __expectNet: string = require('./kv_tutorial').kvIsTutorial() ? 'testnet-10' : require('./kv_net').KV_NET;
      // 2) Arweave: frost-agreement stats (direct GraphQL, 8s timeout)
      let agreementsCompleted = 0, deadlocks = 0, pComplete = 0, xp = 0, totalVolumeSompi = 0;
      let totalAgreements = 0;
      try {
        if (resolvedPubkey) {
          const gql = `{ transactions(tags: [{ name: "App-Name", values: ["KasVillage"] }, { name: "KV-Type", values: ["frost-agreement"] }, { name: "KV-Pubkey", values: ["${resolvedPubkey}"] }], first: 100, sort: HEIGHT_DESC) { edges { node { tags { name value } } } } }`;
          const gql2 = `{ transactions(tags: [{ name: "App-Name", values: ["KasVillage"] }, { name: "KV-Type", values: ["frost-agreement"] }, { name: "KV-Counterparty", values: ["${resolvedPubkey}"] }], first: 100, sort: HEIGHT_DESC) { edges { node { tags { name value } } } } }`;

          const fetchAr = async (q: string) => {
            const r = await fetch('https://arweave.net/graphql', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ query: q }),
            });
            const d = await r.json();
            return d?.data?.transactions?.edges || [];
          };

          const timeout = new Promise<never>((_, rej) => setTimeout(() => rej(new Error('Arweave timeout')), 8000));
          const [edges1, edges2] = await Promise.race([
            Promise.all([fetchAr(gql), fetchAr(gql2)]),
            timeout.then(() => { throw new Error('timeout'); }),
          ]) as [any[], any[]];

          const allEdges = [...edges1, ...edges2];
          // Status ranking: Released/Deadlocked are terminal, keep highest per agreement
          const rank: Record<string, number> = { Proposed: 1, Accepted: 2, Agreed: 3, Released: 4, Deadlocked: 4 };
          const agrMap = new Map<string, { status: string; amount: number }>();

          for (const e of allEdges) {
            const tags: Record<string, string> = {};
            for (const t of e.node.tags) tags[t.name] = t.value;
            if ((tags['KV-Network'] || 'testnet-10') !== __expectNet) continue; // KV_NET_SCOPE
            const agrId = tags['KV-AgreementId'] || '';
            const status = tags['KV-Status'] || '';
            const amount = parseInt(tags['KV-Amount'] || '0', 10);
            if (!agrId) continue;
            const existing = agrMap.get(agrId);
            if (!existing || (rank[status] || 0) > (rank[existing.status] || 0)) {
              agrMap.set(agrId, { status, amount });
            }
          }

          totalAgreements = agrMap.size;
          for (const [, v] of agrMap) {
            if (v.status === 'Released') { agreementsCompleted++; totalVolumeSompi += v.amount; }
            if (v.status === 'Deadlocked') { deadlocks++; }
          }

          // XP from Arweave: +10 per success, -50 per deadlock
          const arweaveXp = Math.max(0, agreementsCompleted * 10 - deadlocks * 50);
          // pComplete: Bayesian (1+s)/(2+s+d)
          pComplete = totalAgreements > 0 ? (1 + agreementsCompleted) / (2 + agreementsCompleted + deadlocks) : 0;
          xp = arweaveXp;

          console.log('[DashStats] Arweave — total:', totalAgreements, 'completed:', agreementsCompleted, 'deadlocks:', deadlocks, 'xp:', xp, 'volume:', totalVolumeSompi / 1e8);
        }
      } catch (e) { console.warn('[DashStats] Arweave error:', e); }

      // Use local XP if Arweave didn't provide it (legacy local tallies are testnet-era)
      if (__expectNet === 'testnet-10') { // KV_NET_SCOPE
        if (xp === 0 && localXp > 0) xp = localXp;
        if (xp === 0 && xpFallback > 0) xp = xpFallback;
      }

      // ── TownHall Bayesian stats via /user-stats POST (direct Flux endpoint) ──
      const TOWNHALL_STATS_URL = 'https://kasvillage.app.runonflux.io/user-stats';
      let bayesianScore = pComplete || 0.5;
      let bayesianConfidence = 0;
      let townhallRiskRating = 'unknown';
      let townhallOnline = false;
      let townhallVolumeSompi = 0;
      let townhallAvgCompletionMs = 0;
      let townhallSuccesses = 0;
      let townhallDeadlocks = 0;
      let enhancedFactors: any = null;
      try {
        if (resolvedPubkey) {
          const controller = new AbortController();
          const timeoutId = setTimeout(() => controller.abort(), 10000);
          const resp = await fetch(TOWNHALL_STATS_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
            body: JSON.stringify({ pubkey: resolvedPubkey }),
            signal: controller.signal,
          });
          clearTimeout(timeoutId);
          if (resp.ok) {
            const ts = await resp.json();
            townhallOnline = true;
            // KV_NET_SCOPE: the relay's tallies are network-blind today (testnet-era data).
            // Only merge them when they match this wallet's network; once the relay reports
            // a 'network' field for mainnet, its stats flow in automatically.
            if (((ts && ts.network) || 'testnet-10') !== __expectNet) throw new Error('TownHall stats are ' + ((ts && ts.network) || 'testnet-10') + ', wallet is ' + __expectNet + ' - skipped');
            const s = ts.successes || 0;
            const d = ts.deadlocks || 0;
            const n = s + d;
            const thXp = ts.xp || 0;
            const thPComplete = n > 0 ? (1 + s) / (2 + n) : 0.5;
            const thConfidence = Math.min(n / 10, 1);
            bayesianScore = thPComplete;
            bayesianConfidence = thConfidence;
            townhallSuccesses = s;
            townhallDeadlocks = d;
            // Risk rating
            if (thPComplete > 0.9 && thConfidence > 0.5) townhallRiskRating = 'highly_trusted';
            else if (thPComplete > 0.75) townhallRiskRating = 'reliable';
            else if (thPComplete < 0.4) townhallRiskRating = 'high_risk';
            else townhallRiskRating = 'medium_risk';
            // Prefer TownHall over local Arweave
            if (s > 0 || d > 0) {
              agreementsCompleted = s;
              deadlocks = d;
              pComplete = thPComplete;
              if (thXp > 0) xp = thXp;
            }
            console.log('[DashStats] TownHall — pComplete:', bayesianScore.toFixed(3),
              'confidence:', bayesianConfidence.toFixed(2), 'risk:', townhallRiskRating, 'xp:', thXp);
          } else {
            console.log('[DashStats] TownHall — HTTP', resp.status, 'using Arweave data');
          }
        }
      } catch (e: any) {
        console.warn('[DashStats] TownHall fetch error (non-fatal):', e?.message || e);
      }

// KASPA-AUTHORITATIVE: consensus scan overrides Arweave-derived stats.
      if (kvScanResult && !kvScanResult.error && kvScanResult.total > 0) {
        agreementsCompleted = kvScanResult.settled;
        deadlocks = kvScanResult.deadlocked;
        pComplete = (1 + agreementsCompleted) / (2 + agreementsCompleted + deadlocks);
        xp = Math.max(0, agreementsCompleted * 10 - deadlocks * 50);
        let volFromChain = 0;
        for (const esc of (kvScanResult.escrows || [])) {
          if (esc.resolution === 'settled') volFromChain += Number(esc.fundedTotal || 0);
        }
        totalVolumeSompi = volFromChain;
        console.log('[DashStats] KASPA-AUTHORITATIVE — settled:', agreementsCompleted, 'deadlocked:', deadlocks, 'xp:', xp, 'vol:', totalVolumeSompi / 1e8);
      }

      // 3) IOU ledgers: net positions
      let iousOwedSompi = 0n;
      let iousOwedToYouSompi = 0n;
      let agreementReturnsSompi = 0n;
      try {
        const json = await SecureStore.getItemAsync('kv_iou_ledgers');
        if (json) {
          const ledgers: IOULedger[] = JSON.parse(json);
          for (const ledger of ledgers) {
            if (ledger.status === 'settled') continue;
            const pos = calculateNetPosition(ledger, resolvedPubkey);
            iousOwedToYouSompi += pos.theyOwe;
            iousOwedSompi += pos.iOwe;
            if (ledger.status === 'settling' && pos.theyOwe > 0n) {
              agreementReturnsSompi += pos.theyOwe;
            }
          }
        }
      } catch (e) { console.warn('[DashStats] IOU error:', e); }
    /* PROP-IOU-DASH: proposal-based IOUs (kv1/kv1a) from kv_prop_ious */
    try {
      const pj = await AsyncStorage.getItem('kv_prop_ious');
      if (pj) {
        const arr = JSON.parse(pj);
        for (const pi of arr) {
          const amt = BigInt(pi.amountSompi || '0');
          if (pi.role === 'issuer' && pi.status === 'accepted') iousOwedSompi += amt;
          if (pi.role === 'recipient' && pi.status === 'accepted') iousOwedToYouSompi += amt;
        }
      }
    } catch (e) { console.warn('[DashStats] prop-IOU error:', e); }

      // 4) TX history: direct send/receive
      let totalSentSompi = 0n;
      let totalReceivedSompi = 0n;
      let sendCount = 0;
      let receiveCount = 0;
      try {
        const txJson = await SecureStore.getItemAsync('kv_tx_history');
        if (txJson) {
          const txs: Array<{ type: string; amountSompi: string; status: string }> = JSON.parse(txJson);
          for (const tx of txs) {
            if (tx.status === 'failed') continue;
            if (((tx as any).network || 'testnet-10') !== __expectNet) continue; // KV_NET_SCOPE
            const amt = BigInt(tx.amountSompi);
            if (tx.type === 'send') { totalSentSompi += amt; sendCount++; }
            if (tx.type === 'receive') { totalReceivedSompi += amt; receiveCount++; }
          }
        }
      } catch (e) { console.warn('[DashStats] TX history error:', e); }

      // 5) Proposals: pending + accepted counts
      let pendingProposals = 0;
      let acceptedProposals = 0;
      try {
        const propJson = await SecureStore.getItemAsync('kv_proposals');
        if (propJson) {
          const proposals = JSON.parse(propJson);
          pendingProposals = proposals.filter((p: any) => p.status === 'proposed').length;
          acceptedProposals = proposals.filter((p: any) => p.status === 'accepted').length;
          console.log('[DashStats] Proposals — pending:', pendingProposals, 'accepted:', acceptedProposals);
        }
      } catch (e) { console.warn('[DashStats] Proposals error:', e); }

      setStats(prev => ({ ...prev,
        agreementsCompleted, deadlocks, pComplete, xp, totalVolumeSompi,
        totalBalanceSompi, spendableBalanceSompi, committedSompi, iouAllocatedSompi,
        iousOwedSompi, iousOwedToYouSompi, agreementReturnsSompi,
        totalSentSompi, totalReceivedSompi, sendCount, receiveCount,
        storefronts: 0,
        // KV_STATS_UI: Slow mode uses the SAME rule that actually slows screens (snail_rule), not XP
        isSnailPoison: (() => { try { return require('./snail_rule').trustFromStats({ xp, successes: agreementsCompleted, deadlocks }).snail; } catch { return false; } })(),
        bayesianScore, bayesianConfidence, townhallRiskRating, townhallOnline,
        townhallVolumeSompi, townhallAvgCompletionMs, townhallSuccesses, townhallDeadlocks,
        enhancedFactors,
        loading: false,
      }));
    } catch (e) {
      console.warn('[DashStats] OUTER error:', e);
      setStats(s => ({ ...s, loading: false }));
    }
  }, [pubkey, balanceSompiFallback, xpFallback]);

  useEffect(() => { refresh(); }, [refresh]);

  return { ...stats, kvScan, kvScanning, refresh };
}

// ============================================================================
// RESPONSIVE SCALER (Same as expo_phone_)
// ============================================================================
const { width: SCREEN_WIDTH, height: SCREEN_HEIGHT } = Dimensions.get('window');
const BASE_WIDTH = 393;
const BASE_HEIGHT = 852;
const widthScale = SCREEN_WIDTH / BASE_WIDTH;
const heightScale = SCREEN_HEIGHT / BASE_HEIGHT;
const scale = Math.min(widthScale, heightScale);

const rs = {
  s: (size: number) => Math.round(size * scale),
  w: (size: number) => Math.round(size * widthScale),
  h: (size: number) => Math.round(size * heightScale),
  font: (size: number) => Math.round(size * scale * (PixelRatio.getFontScale() > 1 ? 0.9 : 1)),
  fullWidth: (padding = 20) => SCREEN_WIDTH - (padding * 2 * widthScale),
  screenWidth: SCREEN_WIDTH,
  screenHeight: SCREEN_HEIGHT,
  isSmallDevice: SCREEN_WIDTH < 375,
};

// ============================================================================
// COLORS (Exact match from frontend.jsx)
// ============================================================================
const COLORS = {
  // Base warm tones
  warmWall: '#C5B8A8',
  darkWood: '#4A3728',
  medWood: '#3D2E22',
  lightWood: '#C4A77D',
  cream: '#E8DDD0',
  pink: '#D4A5A5',
  
  // Stone palette (Tailwind stone)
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
  
  // Amber palette
  amber50: '#fffbeb',
  amber100: '#fef3c7',
  amber200: '#fde68a',
  amber600: '#d97706',
  amber700: '#b45309',
  amber800: '#92400e',
  amber900: '#78350f',
  
  // Green palette
  green400: '#4ade80',
  green500: '#22c55e',
  green600: '#16a34a',
  
  // Red palette
  red600: '#dc2626',
  red800: '#991b1b',
  
  // Purple/Indigo
  purple600: '#9333ea',
  indigo600: '#4f46e5',
  
  // UI
  cardBg: '#FFF8F0',
  headerBg: '#C4A77D',
  chessLight: '#C4A77D',
  chessDark: '#6B4423',
};

// ============================================================================
// PIXEL BACKGROUNDS (SVG-based, matching frontend.jsx)
// ============================================================================

// Bedroom Background (Dashboard default)
const BedroomBackground: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  return (
    <View style={bgStyles.container}>
      {/* Base warm gray walls */}
      <View style={[bgStyles.layer, { backgroundColor: COLORS.warmWall }]} />
      
      {/* Dark wood floor (bottom 1/3) */}
      <View style={bgStyles.floor}>
        <Svg width="100%" height="100%">
          <Defs>
            <Pattern id="woodPattern" width={50} height={100} patternUnits="userSpaceOnUse">
              <Rect width={48} height={100} fill={COLORS.darkWood} />
              <Rect x={48} width={2} height={100} fill={COLORS.medWood} />
            </Pattern>
          </Defs>
          <Rect width="100%" height="100%" fill="url(#woodPattern)" />
        </Svg>
      </View>
      
      {/* Grass strip at top */}
      <View style={bgStyles.grassStrip}>
        <Svg width="100%" height="100%">
          <Defs>
            <LinearGradient id="grassGrad" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor="#7CB342" />
              <Stop offset="0.5" stopColor="#8BC34A" />
              <Stop offset="1" stopColor="#9CCC65" />
            </LinearGradient>
          </Defs>
          <Rect width="100%" height="100%" fill="url(#grassGrad)" />
        </Svg>
      </View>
      
      {/* Pixel grid overlay */}
      <View style={bgStyles.pixelOverlay}>
        <Svg width="100%" height="100%" opacity={0.08}>
          <Defs>
            <Pattern id="pixelGrid" width={16} height={16} patternUnits="userSpaceOnUse">
              <Line x1={0} y1={0} x2={16} y2={0} stroke="#5D4E37" strokeWidth={1} />
              <Line x1={0} y1={0} x2={0} y2={16} stroke="#5D4E37" strokeWidth={1} />
            </Pattern>
          </Defs>
          <Rect width="100%" height="100%" fill="url(#pixelGrid)" />
        </Svg>
      </View>
      
      {/* Decorative elements */}
      <View style={bgStyles.decorContainer}>
        <Text style={[bgStyles.plantEmoji, { bottom: '35%', left: '5%' }]}>🌿</Text>
        <Text style={[bgStyles.plantEmoji, { bottom: '40%', left: '25%' }]}>🪴</Text>
        <Text style={[bgStyles.plantEmoji, { bottom: '38%', right: '35%' }]}>🌱</Text>
        <Text style={[bgStyles.starEmoji, { top: '8%', left: '10%' }]}>⭐</Text>
      </View>
      
      {/* Content */}
      <View style={bgStyles.content}>{children}</View>
    </View>
  );
};

// Dynamic Background Switcher
const DynamicBackground: React.FC<{
  activeTab: string;
  avatarConfig?: { race: string; class: string; occupation: string; name: string; gender?: string };
  children: React.ReactNode
}> = ({ activeTab, avatarConfig, children }) => {
  if (avatarConfig && avatarConfig.race) {
    const section = activeTab === "workspace" ? "workspace" : activeTab === "bathroom" ? "tradfi_ed" : "dashboard";
    return (
      <View style={{ flex: 1 }}>
        <View style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, zIndex: -1 }}>
          <ProceduralBackground avatar={avatarConfig} section={section} />
        </View>
        <View style={{ flex: 1 }}>{children}</View>
      </View>
    );
  }
  return <BedroomBackground>{children}</BedroomBackground>;
};

const bgStyles = StyleSheet.create({
  container: {
    flex: 1,
    position: 'relative',
  },
  layer: {
    ...StyleSheet.absoluteFillObject,
    zIndex: -10,
  },
  floor: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    height: '33%',
    zIndex: -9,
  },
  grassStrip: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: rs.h(60),
    zIndex: -9,
  },
  pixelOverlay: {
    ...StyleSheet.absoluteFillObject,
    zIndex: -8,
  },
  decorContainer: {
    ...StyleSheet.absoluteFillObject,
    zIndex: -7,
    opacity: 0.6,
  },
  plantEmoji: {
    position: 'absolute',
    fontSize: rs.font(32),
    color: '#2D5A27',
  },
  starEmoji: {
    position: 'absolute',
    fontSize: rs.font(40),
    color: '#FFD700',
    opacity: 0.4,
  },
  content: {
    flex: 1,
    zIndex: 1,
  },
});

// ============================================================================
// CHESSBOARD HEADER
// ============================================================================
const ChessboardHeader: React.FC<{
  apartment: string;
  isSnailMode?: boolean;
  isEliteMode?: boolean;
  network?: string;
  activeMode?: 'tutorial' | 'real';
  onSwitchMode?: (mode: 'tutorial' | 'real') => void;
}> = ({ apartment, isSnailMode, isEliteMode, network, activeMode, onSwitchMode }) => {
  const topOffset = isSnailMode ? rs.h(56) : isEliteMode ? rs.h(40) : 0;
  
  return (
    <View style={[headerStyles.container, { marginTop: topOffset }]}>
      {/* Chessboard pattern background */}
      <Svg style={StyleSheet.absoluteFill}>
        <Defs>
          <Pattern id="chess" width={40} height={40} patternUnits="userSpaceOnUse">
            <Rect width={20} height={20} fill={COLORS.chessDark} />
            <Rect x={20} y={20} width={20} height={20} fill={COLORS.chessDark} />
            <Rect x={20} width={20} height={20} fill={COLORS.chessLight} />
            <Rect y={20} width={20} height={20} fill={COLORS.chessLight} />
          </Pattern>
        </Defs>
        <Rect width="100%" height="100%" fill="url(#chess)" />
      </Svg>
      
      {/* Chess pieces silhouettes */}
      <View style={headerStyles.chessPieces}>
        <Text style={headerStyles.pieceText}>♔</Text>
        <Text style={headerStyles.pieceText}>♞</Text>
        <Text style={headerStyles.pieceText}>♕</Text>
        <Text style={headerStyles.pieceText}>♜</Text>
        <Text style={headerStyles.pieceText}>♗</Text>
      </View>
      <TouchableOpacity
        onPress={() => {
          console.log('[Toggle] onSwitchMode exists:', !!onSwitchMode);
        if (!onSwitchMode) { console.log('[Toggle] onSwitchMode is undefined!'); return; }
          const next = activeMode === "tutorial" ? "real" : "tutorial";
          Alert.alert(
            next === "real" ? "Switch to Real KAS?" : "Switch to Tutorial?",
            next === "real" ? "You will use REAL Kaspa (mainnet). Transactions cost real money." : "Practice mode: simulated coins, nothing touches the chain.",
            [{ text: "Cancel", style: "cancel" }, { text: next === "real" ? "Go Real" : "Go Tutorial", onPress: () => onSwitchMode(next) }]
          );
        }}
        style={{ backgroundColor: activeMode === "real" ? "#10B981" : "#F59E0B", paddingHorizontal: 10, paddingVertical: 4, borderRadius: 8, position: "absolute", top: 8, right: 12 }}
      >
        <Text style={{ color: "#000", fontSize: 10, fontWeight: "bold" }}>{activeMode === "real" ? "REAL KAS ($)" : "TUTORIAL (free)"}</Text>
      </TouchableOpacity>
      
      {/* Warm overlay for readability */}
      <View style={headerStyles.overlay} />
      
      {/* Header content */}
      <View style={headerStyles.content}>
        <View style={headerStyles.leftSection}>
          <View style={headerStyles.titleRow}>
            <MapPin size={rs.s(20)} color={COLORS.amber700} />
            <Text style={headerStyles.title}>{apartment} Apartment</Text>
          </View>
          <Text style={headerStyles.subtitle}>Identity Protocol</Text>
        </View>
        
        <View style={headerStyles.rightSection}>
          <View style={headerStyles.statusDot} />
          <View style={headerStyles.avatar}>
            <User size={rs.s(20)} color={COLORS.amber800} />
          </View>
        </View>
      </View>
    </View>
  );
};

const headerStyles = StyleSheet.create({
  container: {
    paddingHorizontal: rs.s(24),
    paddingTop: rs.s(24),
    paddingBottom: rs.s(16),
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(180, 83, 9, 0.5)',
    position: 'relative',
    overflow: 'hidden',
  },
  chessPieces: {
    ...StyleSheet.absoluteFillObject,
    flexDirection: 'row',
    alignItems: 'center',
    opacity: 0.15,
  },
  pieceText: {
    fontSize: rs.font(48),
    color: '#1a1a1a',
  },
  overlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(255, 251, 235, 0.6)',
  },
  content: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    zIndex: 10,
  },
  leftSection: {},
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: rs.s(8),
  },
  title: {
    fontSize: rs.font(20),
    fontWeight: '900',
    color: COLORS.stone900,
  },
  subtitle: {
    fontSize: rs.font(10),
    fontWeight: 'bold',
    color: COLORS.amber800,
    textTransform: 'uppercase',
    letterSpacing: -0.5,
    marginTop: rs.s(2),
  },
  rightSection: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: rs.s(8),
  },
  statusDot: {
    width: rs.s(8),
    height: rs.s(8),
    borderRadius: rs.s(4),
    backgroundColor: COLORS.green500,
  },
  avatar: {
    width: rs.s(40),
    height: rs.s(40),
    backgroundColor: COLORS.amber100,
    borderWidth: 2,
    borderColor: COLORS.amber600,
    borderRadius: rs.s(20),
    justifyContent: 'center',
    alignItems: 'center',
  },
});

// ============================================================================
// SNAIL POISON BANNER
// ============================================================================
const SnailModeBanner: React.FC<{ threshold: number }> = ({ threshold }) => {
  const pulseAnim = React.useRef(new Animated.Value(1)).current;
  
  useEffect(() => {
    Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, { toValue: 0.7, duration: 1000, useNativeDriver: true }),
        Animated.timing(pulseAnim, { toValue: 1, duration: 1000, useNativeDriver: true }),
      ])
    ).start();
  }, []);
  
  return (
    <Animated.View style={[bannerStyles.snailBanner, { opacity: pulseAnim }]}>
      <View style={bannerStyles.bannerContent}>
        <Text style={bannerStyles.bannerEmoji}>🐌</Text>
        <View>
          <Text style={bannerStyles.bannerTitle}>SLOW MODE (Snail Poison)</Text>
          <Text style={bannerStyles.bannerText}>
            {(() => { try { const r = require('./snail_rule').getTrust().reason; if (r) return r + ' '; } catch {} return 'Fewer than half your deals finished. '; })()}Some screens make you wait. Your money is never slowed.
          </Text>
        </View>
        <Text style={bannerStyles.bannerEmoji}>🐌</Text>
      </View>
    </Animated.View>
  );
};

// Elite Mode Banner
const EliteModeBanner: React.FC = () => (
  <View style={bannerStyles.eliteBanner}>
    <View style={bannerStyles.bannerContent}>
      <Text style={bannerStyles.eliteEmoji}>⚡</Text>
      <Text style={bannerStyles.eliteTitle}>ELITE STATUS ACTIVE</Text>
      <Text style={bannerStyles.eliteText}>Priority access • 120 req/min • Gold features</Text>
      <Text style={bannerStyles.eliteEmoji}>⚡</Text>
    </View>
  </View>
);

const bannerStyles = StyleSheet.create({
  snailBanner: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 100,
    paddingVertical: rs.s(12),
    paddingHorizontal: rs.s(16),
  },
  snailBannerGradient: {
    ...StyleSheet.absoluteFillObject,
  },
  bannerContent: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: rs.s(8),
  },
  bannerEmoji: {
    fontSize: rs.font(24),
  },
  bannerTitle: {
    fontWeight: '900',
    fontSize: rs.font(12),
    color: '#fff',
    textAlign: 'center',
  },
  bannerText: {
    fontSize: rs.font(10),
    color: 'rgba(255,255,255,0.9)',
    textAlign: 'center',
  },
  eliteBanner: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 100,
    backgroundColor: COLORS.purple600,
    paddingVertical: rs.s(8),
    paddingHorizontal: rs.s(16),
  },
  eliteEmoji: {
    fontSize: rs.font(16),
  },
  eliteTitle: {
    fontWeight: '900',
    fontSize: rs.font(12),
    color: '#fff',
  },
  eliteText: {
    fontSize: rs.font(10),
    color: 'rgba(255,255,255,0.9)',
  },
});

// ============================================================================
// NAV BUTTON (Bottom Tab)
// ============================================================================
interface NavButtonProps {
  active: boolean;
  icon: any;
  label: string;
  onPress: () => void;
}

const NavButton: React.FC<NavButtonProps> = ({ active, icon: Icon, label, onPress }) => (
  <TouchableOpacity 
    style={[navStyles.button, active && navStyles.buttonActive]} 
    onPress={onPress}
    activeOpacity={0.7}
  >
    {typeof Icon === 'string' ? (
      <Text style={navStyles.iconEmoji}>{Icon}</Text>
    ) : (
      <Icon 
        size={rs.s(20)} 
        color={active ? COLORS.amber700 : COLORS.stone400} 
      />
    )}
    <Text style={[navStyles.label, active && navStyles.labelActive]}>
      {label}
    </Text>
  </TouchableOpacity>
);

const navStyles = StyleSheet.create({
  button: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: rs.s(8),
    paddingHorizontal: rs.s(16),
    borderRadius: rs.s(12),
  },
  buttonActive: {
    backgroundColor: COLORS.amber100,
  },
  iconEmoji: {
    fontSize: rs.font(20),
  },
  label: {
    fontSize: rs.font(10),
    fontWeight: 'bold',
    color: COLORS.stone400,
    marginTop: rs.s(4),
  },
  labelActive: {
    color: COLORS.amber700,
  },
});

// ============================================================================
// CARD COMPONENT
// ============================================================================
const Card: React.FC<{
  children: React.ReactNode;
  style?: any;
  variant?: 'default' | 'amber' | 'green' | 'blue';
}> = ({ children, style, variant = 'default' }) => {
  const variantStyles = {
    default: { backgroundColor: COLORS.cardBg, borderColor: COLORS.stone200 },
    amber: { backgroundColor: COLORS.amber50, borderColor: COLORS.amber200 },
    green: { backgroundColor: '#f0fdf4', borderColor: '#bbf7d0' },
    blue: { backgroundColor: '#eff6ff', borderColor: '#bfdbfe' },
  };
  
  return (
    <View style={[cardStyles.card, variantStyles[variant], style]}>
      {children}
    </View>
  );
};

const cardStyles = StyleSheet.create({
  card: {
    borderRadius: rs.s(16),
    padding: rs.s(16),
    borderWidth: 1,
  },
});

// ============================================================================
// BAYESIAN TRUST GAUGE (SVG semi-arc + RN text overlay)
// ============================================================================
const BayesianGauge: React.FC<{
  score: number;      // 0..1
  confidence: number; // 0..1
  riskRating: string;
  online: boolean;
  loading?: boolean;
  deals?: number;
}> = ({ score, confidence, riskRating, online, loading, deals }) => {
  const size = rs.s(160);
  const sw = rs.s(14);
  const r = (size - sw) / 2;
  const cx = size / 2;
  const cy = size / 2 + rs.s(8);

  // Semi-arc: 180° (left) to 0° (right)
  const clampedScore = Math.max(0, Math.min(1, score));
  const fillAngle = Math.PI - Math.PI * clampedScore;

  const x1 = cx + r * Math.cos(Math.PI);
  const y1 = cy - r * Math.sin(Math.PI);
  const x2 = cx + r * Math.cos(0);
  const y2 = cy - r * Math.sin(0);
  const fx = cx + r * Math.cos(fillAngle);
  const fy = cy - r * Math.sin(fillAngle);

  const largeArc = 0; // KV_STATS_UI: the fill is at most 180 degrees - never the large arc (1 drew it the long way round, clipped)

  // Color based on score
  const gc = clampedScore >= 0.85 ? '#22c55e'
    : clampedScore >= 0.7 ? '#84cc16'
    : clampedScore >= 0.5 ? '#eab308'
    : clampedScore >= 0.3 ? '#f97316'
    : '#ef4444';

  const riskLabels: Record<string, string> = {
    highly_trusted: '\u2B50 Highly Trusted',
    reliable: '\u2713 Reliable',
    medium_risk: '\u26A0 Medium Risk',
    high_risk: '\uD83D\uDEA8 High Risk',
    unknown: '🆕 New User',
  };

  const pctText = loading ? '...' : (clampedScore * 100).toFixed(0) + '%';

  return (
    <View style={{ alignItems: 'center', marginBottom: rs.s(8) }}>
      <View style={{ width: size, height: size / 2 + rs.s(30), position: 'relative' }}>
        <Svg width={size} height={size / 2 + rs.s(20)}>
          {/* Background arc */}
          <SvgPath
            d={`M ${x1} ${y1} A ${r} ${r} 0 1 1 ${x2} ${y2}`}
            fill="none"
            stroke="#e7e5e4"
            strokeWidth={sw}
            strokeLinecap="round"
          />
          {/* Filled arc */}
          {clampedScore > 0.01 && (
            <SvgPath
              d={`M ${x1} ${y1} A ${r} ${r} 0 ${largeArc} 1 ${fx} ${fy}`}
              fill="none"
              stroke={gc}
              strokeWidth={sw}
              strokeLinecap="round"
            />
          )}
        </Svg>
        {/* Center text overlay (RN Text, not SVG Text — avoids import conflict) */}
        <View style={{ position: 'absolute', top: rs.s(20), left: 0, right: 0, alignItems: 'center' }}>
          <Text style={{ fontSize: rs.font(32), fontWeight: '900', color: gc }}>{pctText}</Text>
          <Text style={{ fontSize: rs.font(11), color: '#78716c', marginTop: rs.s(2) }}>Trust score</Text>
        </View>
      </View>
      <Text style={{ fontSize: rs.font(13), fontWeight: 'bold', color: gc, marginTop: -rs.s(4) }}>
        {riskLabels[riskRating] || riskRating}
      </Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: rs.s(8), marginTop: rs.s(4) }}>
        <Text style={{ fontSize: rs.font(11), color: '#78716c' }}>
          {/* KV_STATS_UI: plain words instead of "Confidence %" */}
          {(deals || 0) < 3 ? 'Starting score - firms up after 3 deals' : (() => { const p = Number((globalThis as any).__kvMyPeople || 0); return p > 0 ? require('./kv_trust_weight').kvTrustBasis(deals || 0, p) : 'Based on ' + (deals || 0) + ' deals'; })()}
        </Text>
        <View style={{ width: rs.s(6), height: rs.s(6), borderRadius: rs.s(3), backgroundColor: online ? '#22c55e' : '#ef4444' }} />
        <Text style={{ fontSize: rs.font(9), color: online ? '#22c55e' : '#a8a29e' }}>
          {online ? 'Village online' : 'Offline'}
        </Text>
      </View>
    </View>
  );
};

// ============================================================================
// WALLET OVERVIEW
// ============================================================================
const WalletOverview: React.FC<{
  balance: number;
  xp: number;
  onDeposit: () => void;
  onWithdraw: () => void;
  onSend: () => void;
  onPayNearby: () => void;
  onNavigateProfile?: () => void;
  onNavigateNeighbor?: () => void;
  onNavigateTxHistory?: () => void;
  onNavigatePhoneProof?: () => void;
  onNavigateBalanceSheet?: () => void;
  onNavigatePOBox?: () => void;
  onSwitchMode?: (mode: 'tutorial' | 'real') => void;
  activeMode?: 'tutorial' | 'real';
  balanceSompi?: bigint;
  onNavigateSavings?: () => void; // KV_SAVINGS_UI
  // Stats from hook
  ds: ReturnType<typeof useDashboardStats>;
}> = ({ balance, xp, onDeposit, onWithdraw, onSend, onPayNearby, onNavigateProfile, onNavigateNeighbor, onNavigateTxHistory, onNavigatePOBox,
  onNavigatePhoneProof, onNavigateBalanceSheet, activeMode, onSwitchMode, balanceSompi = 0n, ds, onNavigateSavings }) => {
  const [collatOpen, setCollatOpen] = React.useState(false);
  // KV_MONEY_FOLD: 'Your money' summary folds; starts folded in streamer mode
  const [kvMoneyOpenRaw, setKvMoneyOpen] = React.useState<boolean | null>(null);
  const kvMoneyOpen = kvMoneyOpenRaw ?? !isStreamer();
  const [collatRows, setCollatRows] = React.useState<{ agreementId: string; sompi: bigint; role: string; count: number }[]>([]);
  const loadCollat = React.useCallback(async () => {
    try {
      const { getTaggedUtxos } = require("./utxo_ledger");
      const { committed, locked } = await getTaggedUtxos();
      const byAgr: Record<string, { sompi: bigint; role: string; count: number }> = {};
      for (const it of [...committed, ...locked]) {
        const id = it.agreementId || "(untagged)";
        if (!byAgr[id]) byAgr[id] = { sompi: 0n, role: it.role || "unknown", count: 0 };
        byAgr[id].sompi += BigInt(it.entry.amountSompi);
        byAgr[id].count += 1;
      }
      const rows = Object.entries(byAgr).map(([agreementId, v]) => ({ agreementId, sompi: v.sompi, role: v.role, count: v.count }));
      rows.sort((a, b) => Number(b.sompi - a.sompi));
      setCollatRows(rows);
    } catch (e) { console.warn("[Collat] load failed", e); setCollatRows([]); }
  }, []);
  const { formattedPrice, usdPerKas, loading: priceLoading, isStale } = useKaspaPrice({ autoStart: true });
  console.log('[WalletUI] render balanceSompi:', balanceSompi.toString());
  const __kvTut = require('./kv_tutorial').kvIsTutorial(); // KV_TUTORIAL: practice coins on the dashboard
  const __kvHi = { borderColor: '#D4AF37', borderWidth: 2, shadowColor: '#D4AF37', shadowOpacity: 0.6, shadowRadius: 6, shadowOffset: { width: 0, height: 0 } }; // KV_GUIDE: in Tutorial every action glows - tap it to learn it
  // KV_GUIDE: the manual can "Practice it" / "Do it now" - it needs the real handlers and the mode switch
  try { require('./kv_guide').kvRegisterGuideActions({
    receive: onDeposit, send: onSend, 'practice-receive': onDeposit, 'practice-send': onSend, 'practice-deal': onNavigateNeighbor, 'practice-iou': () => onNavigateBalanceSheet?.(), 'practice-phoneproof': () => onNavigatePhoneProof?.(), paynearby: onPayNearby, profile: onNavigateProfile, store: onPayNearby,
    history: () => onNavigateTxHistory?.(), agreement: onNavigateNeighbor, 'agreement-cancel': onNavigateNeighbor,
    iou: () => onNavigateBalanceSheet?.(), phoneproof: () => onNavigatePhoneProof?.(),
    bizstats: () => { (globalThis as any).__kvStatsOpen && (globalThis as any).__kvStatsOpen(); },
    savings: onNavigateSavings, backup: onNavigateProfile, quantum: onNavigateProfile, retire: onNavigateProfile, anchor: onDeposit,
  }, onSwitchMode); } catch {}
  const kasBalance = __kvTut ? require('./kv_tutorial').kvPracticeBalance() /* KV_PRACTICE */ : Number(balanceSompi) / 100_000_000;
  const usdValue = kasBalance * usdPerKas;
  const __sm = useStreamer();
  const [showKvStats, setShowKvStats] = useState(false); // KV_STATS
  useEffect(() => { try { require('./upload_queue').clearQueue().catch(() => {}); } catch {} }, []); // KV_ARWEAVE_RETIRED: drop uploads that can never land (stops the background retry loop)
  useEffect(() => { (globalThis as any).__kvStatsOpen = () => setShowKvStats(true); return () => { if ((globalThis as any).__kvStatsOpen) (globalThis as any).__kvStatsOpen = undefined; }; }, []);

  return (
    <View style={walletStyles.container}>
      {showKvStats ? (() => { const P = require('./kv_stats_panel').default; return <P visible={showKvStats} onClose={() => setShowKvStats(false)} />; })() : null}
      {(() => { const { KvGuideModal } = require('./kv_guide'); return <KvGuideModal />; })()}{/* KV_GUIDE: the manual, openable from anywhere */}
      {/* KV_ARWEAVE_RETIRED: the upload-queue meter tracked Arweave uploads only - retired with Arweave */}
      {__kvTut ? (
        <View style={{ backgroundColor: '#2b2410', borderWidth: 1, borderColor: '#D4AF37', borderRadius: 8, padding: 8, marginBottom: 8 }}>
          <Text style={{ color: '#D4AF37', fontSize: 12, fontWeight: 'bold', textAlign: 'center' }}>🎓 TUTORIAL — practice coins. Nothing touches the chain.</Text>
          <Text style={{ color: '#e9dfc0', fontSize: 11, textAlign: 'center', marginTop: 3 }}>Tap any button: it explains what it does before it runs. You don't have to finish anything - switch to Real Kaspa any time.</Text>
          <View style={{ flexDirection: 'row', justifyContent: 'center', marginTop: 6, gap: 8 }}>
            <TouchableOpacity onPress={() => require('./kv_guide').kvOpenGuide('concept')} style={{ backgroundColor: '#D4AF37', borderRadius: 6, paddingHorizontal: 10, paddingVertical: 5 }}><Text style={{ color: '#000', fontSize: 12, fontWeight: 'bold' }}>🏘 What is this wallet?</Text></TouchableOpacity>
            <TouchableOpacity onPress={() => require('./kv_guide').kvOpenGuide()} style={{ borderColor: '#D4AF37', borderWidth: 1, borderRadius: 6, paddingHorizontal: 10, paddingVertical: 5 }}><Text style={{ color: '#D4AF37', fontSize: 12, fontWeight: 'bold' }}>📖 Guide</Text></TouchableOpacity>
          </View>
        </View>
      ) : null}
      {/* Price Card */}
      <Card style={walletStyles.priceCard}>
        <View style={walletStyles.priceRow}>
          <Text style={walletStyles.priceLabel}>Kaspa Price</Text>
          {isStale && <Text style={walletStyles.staleText}>⚠️</Text>}
        </View>
        <Text style={walletStyles.priceValue}>
          {priceLoading ? '...' : formattedPrice}
        </Text>
      </Card>

      {/* Balance Card */}
      <Card style={walletStyles.balanceCard}>
        <Text style={walletStyles.balanceLabel}>Balance</Text>
        <Text style={walletStyles.balanceValue}>
          {__sm ? STREAMER_BAL : kasBalance.toFixed(4) + ' KASPA'}
        </Text>
        {usdPerKas > 0 && (
          <Text style={walletStyles.usdValue}>{__sm ? STREAMER_USD : '≈ $' + usdValue.toFixed(2) + ' USD'}</Text>
        )}
        {/* KV_SAVINGS_UI: Savings vault tally (printed QRs not yet spent) */}
        {!__kvTut ? (() => { const { KvSavingsTally } = require('./SavingsQRScreen'); return <KvSavingsTally style={{ marginTop: 6 }} hidden={!!__sm} onPress={onNavigateSavings} />; })() : null}
        <View style={walletStyles.xpRow}>
          {/* KV_PINK sweep: violet XP */}
          <Zap size={rs.s(14)} color={'#a78bfa'} />
          <Text style={walletStyles.xpText}>{ds.loading ? '...' : ds.xp} XP</Text>
        </View>
      </Card>
      {(() => { const { KvQuoteFull } = require('./kv_quotes'); return <KvQuoteFull />; })()}{/* KV_QUOTES: the full aphorism lives on the Dashboard */}
    
    {/* Action Buttons */}
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginVertical: 4 }}>
    <View style={[walletStyles.actions, { paddingHorizontal: 4 }]}>
      {/* DASH_PUBKEY_BTN */}
      <TouchableOpacity style={[walletStyles.actionBtn, { borderRadius: 8 }, __kvTut ? __kvHi : null]} onPress={() => require('./kv_guide').kvExplainThen('pubkey', async () => {
        try {
          const myPub = (await SecureStore.getItemAsync('kv_public_key'))
            || (await SecureStore.getItemAsync('kaspa_pubkey'))
            || (await SecureStore.getItemAsync('kv_l1_pubkey')) || '';
          if (myPub && /^0[23][0-9a-f]{64}$/i.test(myPub)) {
            await Clipboard.setStringAsync(myPub);
            Alert.alert('Copied', 'Your pubkey is copied. Share it with a counterparty to start a trade.');
          } else {
            Alert.alert('Not available', 'Your pubkey is not ready yet.');
          }
        } catch (e) { console.warn('[Dashboard][Pubkey] failed:', e); }
      })}>
        <Text style={walletStyles.actionIcon}>🔑</Text>
        <Text style={walletStyles.actionLabel}>My Pubkey</Text>
      </TouchableOpacity>
      <TouchableOpacity style={[walletStyles.actionBtn, { backgroundColor: activeMode === 'real' ? '#10B981' : '#F59E0B', borderRadius: 8 }]} onPress={() => {
        console.log('[Toggle] onSwitchMode exists:', !!onSwitchMode);
        if (!onSwitchMode) { console.log('[Toggle] onSwitchMode is undefined!'); return; }
        const next = activeMode === 'tutorial' ? 'real' : 'tutorial';
        Alert.alert(
          next === 'real' ? 'Switch to Real Kaspa?' : 'Switch to Tutorial?',
          next === 'real' ? 'Transactions will use REAL Kaspa (mainnet).' : 'Practice mode: simulated coins, nothing touches the chain.',
          [{ text: 'Cancel', style: 'cancel' }, { text: next === 'real' ? 'Go Real' : 'Go Tutorial', onPress: () => onSwitchMode(next) }]
        );
      }}>
        <Text style={walletStyles.actionIcon}>{' '}</Text>
        <Text style={[walletStyles.actionLabel, { color: '#000' }]}>{activeMode === 'real' ? 'Real Kaspa' : 'Tutorial'}</Text>
      </TouchableOpacity>
      
      
      <TouchableOpacity style={[walletStyles.actionBtn, __kvTut ? __kvHi : null]} onPress={() => require('./kv_guide').kvExplainThen('bizstats', () => { (globalThis as any).__kvStatsOpen && (globalThis as any).__kvStatsOpen(); })}>{/* KV_STATS */}
        <Text style={walletStyles.actionIcon}>📊</Text>
        <Text style={walletStyles.actionLabel}>Stats</Text>
      </TouchableOpacity>
      <TouchableOpacity style={[walletStyles.actionBtn, __kvTut ? __kvHi : null]} onPress={() => require('./kv_guide').kvOpenGuide()}>{/* KV_GUIDE */}
        <Text style={walletStyles.actionIcon}>📖</Text>
        <Text style={walletStyles.actionLabel}>Guide</Text>
      </TouchableOpacity>
      <TouchableOpacity style={[walletStyles.actionBtn, __kvTut ? __kvHi : null]} onPress={() => require('./kv_guide').kvExplainThen('receive', onDeposit)}>
        <Text style={walletStyles.actionIcon}>⬇️</Text>
        <Text style={walletStyles.actionLabel}>Receive</Text>
      </TouchableOpacity>
      <TouchableOpacity style={[walletStyles.actionBtn, __kvTut ? __kvHi : null]} onPress={() => require('./kv_guide').kvExplainThen('send', onSend)}>
        <Text style={walletStyles.actionIcon}>📤</Text>
        <Text style={walletStyles.actionLabel}>Send</Text>
      </TouchableOpacity>
      <TouchableOpacity style={[walletStyles.actionBtn, __kvTut ? __kvHi : null]} onPress={() => require('./kv_guide').kvExplainThen('paynearby', onPayNearby)}>
        <Text style={walletStyles.actionIcon}>📡</Text>
        <Text style={walletStyles.actionLabel}>Pay Nearby</Text>
      </TouchableOpacity>
      <TouchableOpacity style={[walletStyles.actionBtn, __kvTut ? __kvHi : null]} onPress={() => require('./kv_guide').kvExplainThen('profile', onNavigateProfile)}>
        <Text style={walletStyles.actionIcon}>{' '}</Text>
        <Text style={walletStyles.actionLabel}>Profile</Text>
      </TouchableOpacity>
      <TouchableOpacity style={[walletStyles.actionBtn, __kvTut ? __kvHi : null]} onPress={() => require('./kv_guide').kvExplainThen('history', () => onNavigateTxHistory?.())}>
        <Text style={walletStyles.actionIcon}>{' '}</Text>
        <Text style={walletStyles.actionLabel}>History</Text>
      </TouchableOpacity>
      
      <TouchableOpacity style={[walletStyles.actionBtn, __kvTut ? __kvHi : null]} onPress={() => require('./kv_guide').kvExplainThen('buy', () => {
        require('react-native').Linking.openURL('https://www.kraken.com/prices/kaspa');
      })}>
        <Text style={walletStyles.actionIcon}>{' '}</Text>
        <Text style={walletStyles.actionLabel}>Buy Kaspa</Text>
      </TouchableOpacity>
      <TouchableOpacity style={[walletStyles.actionBtn, __kvTut ? __kvHi : null]} onPress={() => {
        require('react-native').Alert.alert(
          'Cash Out to USD',
          '1. Send KAS to your Kraken account\n2. Sell KAS for USD on Kraken\n3. Withdraw USD to your bank\n\nDa Village never holds your funds.',
          [
            { text: 'Open Kraken', onPress: () => require('react-native').Linking.openURL('https://www.kraken.com/prices/kaspa') },
            { text: 'Send KAS', onPress: () => onSend?.() },
            { text: 'Cancel', style: 'cancel' },
          ]
        );
      }}>
        <Text style={walletStyles.actionIcon}>{' '}</Text>
        <Text style={walletStyles.actionLabel}>Cash Out</Text>
      </TouchableOpacity>
      <TouchableOpacity style={[walletStyles.actionBtn, __kvTut ? __kvHi : null]} onPress={() => require('./kv_guide').kvExplainThen('phoneproof', () => { console.log('[PP] pressed', !!onNavigatePhoneProof); onNavigatePhoneProof?.(); })}>
        <Text style={walletStyles.actionIcon}>{' '}</Text>
        <Text style={walletStyles.actionLabel}>Phone Proof</Text>
      </TouchableOpacity>
      <TouchableOpacity style={[walletStyles.actionBtn, __kvTut ? __kvHi : null]} onPress={() => require('./kv_guide').kvExplainThen('agreement', onNavigateNeighbor)}>
        <Text style={walletStyles.actionIcon}>{' '}</Text>
        <Text style={walletStyles.actionLabel}>Agreement</Text>
      </TouchableOpacity>
      <TouchableOpacity style={[walletStyles.actionBtn, __kvTut ? __kvHi : null]} onPress={() => require('./kv_guide').kvExplainThen('iou', () => onNavigateBalanceSheet?.())}>
        <Text style={walletStyles.actionIcon}>{' '}</Text>
        <Text style={walletStyles.actionLabel}>Village Tab</Text>
      </TouchableOpacity>
    </View>
    </ScrollView>

    {/* KV_FIRST_RUN: set-up checklist until the four steps are done (local checks only) */}
    {!__kvTut ? (() => { const { FirstRunChecklist } = require('./kv_first_run'); return <FirstRunChecklist onProfile={onNavigateProfile} onReceive={onDeposit} />; })() : null}

    {/* Financial Summary — UTXO ledger tagged breakdown */}
    <Card variant="green" style={walletStyles.statsCard}>
      <TouchableOpacity onPress={() => setKvMoneyOpen(!kvMoneyOpen)} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', minHeight: 44 }} accessibilityRole="button" accessibilityLabel={kvMoneyOpen ? 'Hide your money summary' : 'Show your money summary'}>
        <Text style={walletStyles.statsTitle}>
          {ds.loading ? 'Loading your money…' : 'Your money'}
        </Text>
        <Text style={{ color: '#D4AF37', fontSize: 13, fontWeight: 'bold' }}>{kvMoneyOpen ? '▾ Hide' : '▸ Show'}</Text>
      </TouchableOpacity>
      {kvMoneyOpen ? (
      <View style={{ marginTop: 8 }}>
        <View style={{ flexDirection: "row", justifyContent: "space-between", paddingVertical: 6 }}>
          <Text style={{ color: "#888", fontSize: 13, paddingVertical: 8 }} suppressHighlighting={false} onPress={() => Alert.alert('All your KAS', 'Everything you hold on the Kaspa chain: free coins, coins locked in deals and coins set aside for IOUs.')}>All your KAS ⓘ</Text>
          <Text style={{ color: "#D4AF37", fontSize: 13, fontWeight: "bold" }}>{(Number(ds.totalBalanceSompi) / 1e8).toFixed(4)} KASPA</Text>
        </View>
        <TouchableOpacity onPress={() => { loadCollat(); setCollatOpen(true); }} style={{ flexDirection: "row", justifyContent: "space-between", paddingVertical: 6 }}>
          <Text style={{ color: "#888", fontSize: 13 }}>Locked in deals ⓘ</Text>
          <Text style={{ color: "#E67E22", fontSize: 13 }}>{((Number(ds.totalBalanceSompi || 0) - Number(ds.spendableBalanceSompi || 0)) / 1e8).toFixed(4)} KASPA</Text>
        </TouchableOpacity>
        <Modal visible={collatOpen} transparent animationType="fade" onRequestClose={() => setCollatOpen(false)}>
          <TouchableOpacity activeOpacity={1} onPress={() => setCollatOpen(false)} style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.6)", justifyContent: "center", padding: 20 }}>
            <TouchableOpacity activeOpacity={1} onPress={() => {}} style={{ backgroundColor: "#1a1a1a", borderRadius: 12, padding: 16, borderWidth: 1, borderColor: "#E67E22" }}>
              <Text style={{ color: "#E67E22", fontSize: 16, fontWeight: "bold", marginBottom: 4 }}>Locked in deals</Text>
              <Text style={{ color: "#888", fontSize: 12, marginBottom: 12 }}>{(collatRows.reduce((a, r) => a + Number(r.sompi), 0) / 1e8).toFixed(4)} KASPA across {collatRows.length} agreement{collatRows.length === 1 ? "" : "s"}</Text>
              <ScrollView style={{ maxHeight: 320 }}>
                {collatRows.length === 0 ? (
                  <Text style={{ color: "#666", fontSize: 13, paddingVertical: 12 }}>Nothing locked in deals right now. Money you put into a deal's agreement shows here until the deal pays out or is refunded.</Text>
                ) : collatRows.map((r) => (
                  <TouchableOpacity key={r.agreementId} onPress={() => { Clipboard.setStringAsync(r.agreementId); Alert.alert("Copied", r.agreementId); }} style={{ paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: "#333" }}>
                    <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                      <Text style={{ color: "#D4AF37", fontSize: 13, fontWeight: "bold" }}>{isStreamer() ? STREAMER_BAL : (Number(r.sompi) / 1e8).toFixed(4) + ' KAS'}</Text>
                      <Text style={{ color: "#888", fontSize: 11 }}>{r.role} · {r.count} UTXO{r.count === 1 ? "" : "s"}</Text>
                    </View>
                    <Text style={{ color: "#aaa", fontSize: 11, marginTop: 2 }} numberOfLines={1}>{r.agreementId}</Text>
                    <Text style={{ color: "#555", fontSize: 10, marginTop: 2 }}>tap to copy ID</Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
              <TouchableOpacity onPress={() => setCollatOpen(false)} style={{ marginTop: 12, paddingVertical: 10, backgroundColor: "#333", borderRadius: 8 }}>
                <Text style={{ color: "#fff", fontSize: 13, textAlign: "center", fontWeight: "bold" }}>Close</Text>
              </TouchableOpacity>
            </TouchableOpacity>
          </TouchableOpacity>
        </Modal>
        <View style={{ flexDirection: "row", justifyContent: "space-between", paddingVertical: 6 }}>
          <Text style={{ color: "#888", fontSize: 13, paddingVertical: 8 }} suppressHighlighting={false} onPress={() => Alert.alert('Set aside for IOUs', "Coins held back for IOUs you wrote. They never leave your wallet; they are held so you can't spend money you promised, and freed when you pay or cancel.")}>Set aside for IOUs ⓘ</Text>
          <Text style={{ color: "#E67E22", fontSize: 13 }}>{(Number(ds.iouAllocatedSompi) / 1e8).toFixed(4)} KASPA</Text>
        </View>
        <View style={{ flexDirection: "row", justifyContent: "space-between", paddingVertical: 6 }}>
          <Text style={{ color: "#888", fontSize: 13, paddingVertical: 8 }} suppressHighlighting={false} onPress={() => Alert.alert('You owe (IOUs)', 'What you still owe on IOUs, after subtracting what those same people owe you.')}>You owe (IOUs) ⓘ</Text>
          <Text style={{ color: "#E74C3C", fontSize: 13 }}>{(Number(ds.iousOwedSompi) / 1e8).toFixed(4)} KASPA</Text>
        </View>
        {ds.pendingProposals > 0 && (
        <View style={{ flexDirection: "row", justifyContent: "space-between", paddingVertical: 6 }}>
          <Text style={{ color: "#888", fontSize: 13, paddingVertical: 8 }} suppressHighlighting={false} onPress={() => Alert.alert('Deals waiting to start', 'Deals created but not yet accepted by the other person.')}>Deals waiting to start ⓘ</Text>
          <Text style={{ color: "#F59E0B", fontSize: 13, fontWeight: "bold" }}>{ds.pendingProposals}</Text>
        </View>
        )}
        {ds.acceptedProposals > 0 && (
        <View style={{ flexDirection: "row", justifyContent: "space-between", paddingVertical: 6 }}>
          <Text style={{ color: "#888", fontSize: 13, paddingVertical: 8 }} suppressHighlighting={false} onPress={() => Alert.alert('Deals in progress', 'Deals both sides accepted that are not finished yet.')}>Deals in progress ⓘ</Text>
          <Text style={{ color: "#10B981", fontSize: 13, fontWeight: "bold" }}>{ds.acceptedProposals}</Text>
        </View>
        )}
        <View style={{ height: 1, backgroundColor: "#333", marginVertical: 8 }} />
        <View style={{ flexDirection: "row", justifyContent: "space-between", paddingVertical: 6 }}>
          <Text style={{ color: "#888", fontSize: 14, fontWeight: "bold" }} onPress={() => Alert.alert('Free to spend', 'All your KAS minus what is locked in deals and what you owe on IOUs. This is what you can safely send.')}>Free to spend ⓘ</Text>
          <Text style={{ color: "#27AE60", fontSize: 14, fontWeight: "bold" }}>{((Number(ds.spendableBalanceSompi || 0) - Number(ds.iousOwedSompi || 0)) / 1e8).toFixed(4)} KASPA</Text>
        </View>
        <View style={{ height: 1, backgroundColor: "#333", marginVertical: 8 }} />
        <View style={{ flexDirection: "row", justifyContent: "space-between", paddingVertical: 6 }}>
          <Text style={{ color: "#888", fontSize: 13, paddingVertical: 8 }} suppressHighlighting={false} onPress={() => Alert.alert('Owed to you (IOUs)', 'What other people promised to pay you on IOUs you accepted.')}>Owed to you (IOUs) ⓘ</Text>
          <Text style={{ color: "#27AE60", fontSize: 13 }}>+{(Number(ds.iousOwedToYouSompi) / 1e8).toFixed(4)} KASPA</Text>
        </View>
        <View style={{ flexDirection: "row", justifyContent: "space-between", paddingVertical: 6 }}>
          <Text style={{ color: "#888", fontSize: 13, paddingVertical: 8 }} suppressHighlighting={false} onPress={() => Alert.alert("Coming back from deals", "Your own deposits that come back to you when your deals finish.")}>Coming back from deals ⓘ</Text>
          <Text style={{ color: "#27AE60", fontSize: 13 }}>+{(Number(ds.agreementReturnsSompi) / 1e8).toFixed(4)} KASPA</Text>
        </View>
        <View style={{ height: 1, backgroundColor: "#333", marginVertical: 8 }} />
        <View style={{ flexDirection: "row", justifyContent: "space-between", paddingVertical: 6 }}>
          <Text style={{ color: "#D4AF37", fontSize: 14, fontWeight: "bold" }} onPress={() => Alert.alert("If everything comes back", "All your KAS, plus what people owe you on IOUs, plus your deposits coming back from deals. Not yours to spend until it actually arrives.")}>If everything comes back ⓘ</Text>
          <Text style={{ color: "#D4AF37", fontSize: 14, fontWeight: "bold" }}>{((Number(ds.totalBalanceSompi) + Number(ds.iousOwedToYouSompi) + Number(ds.agreementReturnsSompi)) / 1e8).toFixed(4)} KASPA</Text>
        </View>
        <View style={{ height: 1, backgroundColor: "#555", marginVertical: 8 }} />
        <View style={{ flexDirection: "row", justifyContent: "space-between", paddingVertical: 6 }}>
          <Text style={{ color: "#888", fontSize: 13, paddingVertical: 8 }} suppressHighlighting={false} onPress={() => Alert.alert("Sent from this app", "Payments you sent with this app on this phone. For every payment in and out, open History.")}>Sent from this app ({ds.sendCount}) ⓘ</Text>
          <Text style={{ color: "#E74C3C", fontSize: 13 }}>-{(Number(ds.totalSentSompi) / 1e8).toFixed(4)} KASPA</Text>
        </View>
        <View style={{ flexDirection: "row", justifyContent: "space-between", paddingVertical: 6 }}>
          <Text style={{ color: "#888", fontSize: 13, paddingVertical: 8 }} suppressHighlighting={false} onPress={() => Alert.alert("Received (logged here)", "Payments this app logged on this phone. Money arriving at your hidden addresses is in your balance and in History even when it is not counted here.")}>Received, logged here ({ds.receiveCount}) ⓘ</Text>
          <Text style={{ color: "#27AE60", fontSize: 13 }}>+{(Number(ds.totalReceivedSompi) / 1e8).toFixed(4)} KASPA</Text>
        </View>
      </View>
      ) : (
        <Text style={{ color: '#888', fontSize: 12, marginTop: 4 }}>Summary hidden. Tap Show to see it.</Text>
      )}
    </Card>

    {/* Village Stats — TownHall Bayesian + Arweave data */}
    <Card variant="green" style={walletStyles.statsCard}>
      <Text style={walletStyles.statsTitle}>
        {ds.loading ? 'Loading Stats\u2026' : 'Your Stats'}
      </Text>
      {/* Bayesian Trust Gauge */}
      <BayesianGauge
        score={ds.bayesianScore}
        confidence={ds.bayesianConfidence}
        riskRating={ds.townhallRiskRating}
        online={ds.townhallOnline}
        loading={ds.loading}
        deals={(() => { try { (globalThis as any).__kvMyPeople = ds.kvScan?.distinctCounterparties || 0; } catch {} return (ds.agreementsCompleted || 0) + (ds.deadlocks || 0); })()}
      />
      {/* Enhanced Bayesian factor badges */}
      {ds.enhancedFactors && !ds.loading && (
        <View style={{ flexDirection: 'row', justifyContent: 'center', flexWrap: 'wrap', gap: rs.s(4), marginBottom: rs.s(8) }}>
          {ds.enhancedFactors.recencyFactor > 1 && (
            <Text style={{ fontSize: rs.font(9), color: '#22c55e', backgroundColor: '#f0fdf4', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4, overflow: 'hidden' }}>Active</Text>
          )}
          {ds.enhancedFactors.recencyFactor < 1 && (
            <Text style={{ fontSize: rs.font(9), color: '#f97316', backgroundColor: '#fff7ed', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4, overflow: 'hidden' }}>Stale</Text>
          )}
          {ds.enhancedFactors.patternPenalty < 1 && (
            <Text style={{ fontSize: rs.font(9), color: '#ef4444', backgroundColor: '#fef2f2', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4, overflow: 'hidden' }}>Pattern</Text>
          )}
          {ds.enhancedFactors.resolutionBonus > 1 && (
            <Text style={{ fontSize: rs.font(9), color: '#3b82f6', backgroundColor: '#eff6ff', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4, overflow: 'hidden' }}>Recovered</Text>
          )}
          {ds.enhancedFactors.speedFactor > 1 && (
            <Text style={{ fontSize: rs.font(9), color: '#8b5cf6', backgroundColor: '#f5f3ff', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4, overflow: 'hidden' }}>Fast</Text>
          )}
          {ds.enhancedFactors.speedFactor < 1 && (
            <Text style={{ fontSize: rs.font(9), color: '#f97316', backgroundColor: '#fff7ed', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4, overflow: 'hidden' }}>Slow</Text>
          )}
        </View>
      )}
      {/* KV_STATS_UI: one plain sentence, then what others see, then your activity. Tap any number for what it means. */}
      {!ds.loading && (() => {
        const _deals = (ds.agreementsCompleted || 0) + (ds.deadlocks || 0);
        const _rate = _deals > 0 ? Math.round(ds.pComplete * 100) + '%' : '-';
        const _risk = ds.agreementsCompleted > 0 ? (ds.pComplete >= 0.9 ? 'Low' : ds.pComplete >= 0.7 ? 'Medium' : 'High') : 'Unknown';
        const _level = ds.xp >= 2000 ? 'Archon' : ds.xp >= 1000 ? 'Sentinel' : ds.xp >= 500 ? 'Custodian' : ds.xp >= 200 ? 'Verified' : 'Base';
        const _next = ds.xp >= 2000 ? '' : ds.xp >= 1000 ? 'Archon at 2000 XP' : ds.xp >= 500 ? 'Sentinel at 1000 XP' : ds.xp >= 200 ? 'Custodian at 500 XP' : 'Verified at 200 XP';
        const _head = _deals === 0 ? 'No deals yet. Your first finished deal starts your record.'
          : ds.isSnailPoison ? 'Fewer than half your deals finished - slow mode is on.'
          : (ds.agreementsCompleted + ' deal' + (ds.agreementsCompleted === 1 ? '' : 's') + ' finished' + (ds.deadlocks ? ', ' + ds.deadlocks + ' unresolved.' : ', none unresolved.') + (_deals < 3 ? ' Your score firms up after 3 deals.' : ''));
        const _info = (t: string, m: string) => Alert.alert(t, m);
        const Tile = ({ v, l, info, color }: { v: string; l: string; info: string; color?: string }) => (
          <TouchableOpacity style={walletStyles.statItem} onPress={() => _info(l, info)}>
            <Text style={[walletStyles.statValue, color ? { color } : {}]} numberOfLines={1} adjustsFontSizeToFit>{v}</Text>
            <Text style={[walletStyles.statLabel, { fontSize: rs.font(11), textAlign: 'center' }]} numberOfLines={2}>{l + ' ⓘ'}</Text>
          </TouchableOpacity>
        );
        return (
          <View>
            <Text style={{ fontSize: rs.font(13), color: '#1c1917', textAlign: 'center', marginBottom: rs.s(10), fontWeight: '600' }}>{_head}</Text>
            {ds.isSnailPoison ? (
              <TouchableOpacity onPress={() => _info('Slow mode (Snail Poison)', 'Slow mode protects the village from people who start deals and walk away.\n\nWhat causes it: after 3 or more deals, fewer than half finished.\n\nWhat it does: opening the Mailbox, Workspace, games, apps, Town Hall or a NEW agreement makes you wait first - 1 minute plus 1 per unresolved deal, up to 10. Each screen then stays open for 30 minutes.\n\nYour money is never slowed: balance, send, receive, existing deals and vaults always open instantly.\n\nHow it ends: finish deals cleanly. It lifts by itself once over half your deals finish.')}
                style={{ backgroundColor: '#fef2f2', borderColor: '#dc2626', borderWidth: 1, borderRadius: 10, padding: rs.s(10), marginBottom: rs.s(10) }}>
                <Text style={{ color: '#991b1b', fontWeight: 'bold', fontSize: rs.font(13) }}>🐌 Slow mode is on ⓘ</Text>
                <Text style={{ color: '#991b1b', fontSize: rs.font(12), marginTop: 2 }}>{(() => { try { return require('./snail_rule').trustFromStats({ xp: ds.xp, successes: ds.agreementsCompleted, deadlocks: ds.deadlocks }).reason; } catch { return ''; } })()}</Text>
              </TouchableOpacity>
            ) : null}
            <Text style={{ fontSize: rs.font(11), fontWeight: 'bold', color: '#15803d', letterSpacing: 1, marginBottom: 4 }}>WHAT OTHERS SEE</Text>
            <View style={walletStyles.statsRow}>
              <Tile v={String(ds.agreementsCompleted)} l="Finished" info="Deals you completed and paid out." />
              <Tile v={String(ds.deadlocks)} l="Unresolved" color={ds.deadlocks ? COLORS.red600 : undefined} info="Deals where the money stayed locked because the two sides never both approved a release. Fewer is better." />
              <Tile v={_rate} l="Finish rate" info="Your finished deals out of all your deals, adjusted so one lucky deal can't read as 100%: (finished + 1) / (all deals + 2). That's why 4 of 4 shows 83%." />
              <Tile v={_risk} l="Risk" color={_risk === 'High' ? COLORS.red600 : undefined} info="Low = 90%+ finish rate. Medium = 70-90%. High = under 70%. Unknown until your first finished deal." />
            </View>
            <Text style={{ fontSize: rs.font(11), fontWeight: 'bold', color: '#15803d', letterSpacing: 1, marginTop: rs.s(12), marginBottom: 4 }}>YOUR ACTIVITY</Text>
            <View style={walletStyles.statsRow}>
              <Tile v={(ds.totalVolumeSompi / 1e8).toFixed(2)} l="Volume (KAS)" info="Total KAS that went through your deals." />
              <Tile v={String(ds.xp)} l="XP" info="Experience points from finished deals and village activity." />
              <Tile v={_level} l="Level" info={'Levels: Base, Verified (200 XP), Custodian (500), Sentinel (1000), Archon (2000).' + (_next ? '\n\nNext: ' + _next + '.' : '')} />
              <Tile v={String(ds.storefronts)} l="Stores" info="Storefronts you run in the village." />
            </View>
          </View>
        );
      })()}
    </Card>
    </View>
  );
};

const walletStyles = StyleSheet.create({
  container: {
    padding: rs.s(16),
    gap: rs.s(16),
  },
  priceCard: {
    alignItems: 'center',
    backgroundColor: COLORS.amber50,
    borderColor: COLORS.amber200,
  },
  priceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: rs.s(4),
  },
  priceLabel: {
    fontSize: rs.font(10),
    color: COLORS.amber700,
    fontWeight: 'bold',
    textTransform: 'uppercase',
  },
  priceValue: {
    fontSize: rs.font(20),
    fontWeight: '900',
    color: COLORS.amber800,
    marginTop: rs.s(4),
  },
  staleText: {
    fontSize: rs.font(12),
  },
  usdValue: {
    fontSize: rs.font(12),
    color: COLORS.stone400,
    marginTop: rs.s(2),
  },
  balanceCard: {
    alignItems: 'center',
    backgroundColor: COLORS.stone800,
    borderColor: COLORS.stone700,
  },
  balanceLabel: {
    fontSize: rs.font(12),
    color: COLORS.stone400,
    fontWeight: 'bold',
    textTransform: 'uppercase',
  },
  balanceValue: {
    fontSize: rs.font(32),
    fontWeight: '900',
    color: '#fff',
    marginVertical: rs.s(8),
  },
  xpRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: rs.s(4),
  },
  xpText: {
    fontSize: rs.font(14),
    color: COLORS.amber600,
    fontWeight: 'bold',
  },
  actions: {
    flexDirection: 'row',
  },
  actionBtn: {
    alignItems: 'center',
    backgroundColor: COLORS.cardBg,
    paddingVertical: rs.s(16),
    paddingHorizontal: rs.s(24),
    borderRadius: rs.s(16),
    borderWidth: 1,
    borderColor: COLORS.stone200,
  },
  actionIcon: {
    fontSize: rs.font(24),
  },
  actionLabel: {
    fontSize: rs.font(12),
    fontWeight: 'bold',
    color: COLORS.stone700,
    marginTop: rs.s(4),
  },
  statsCard: {
    marginTop: rs.s(8),
  },
  statsTitle: {
    fontSize: rs.font(12),
    fontWeight: '900',
    color: COLORS.green600,
    textTransform: 'uppercase',
    marginBottom: rs.s(12),
  },
  statsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  statItem: {
    alignItems: 'center',
    flex: 1, // KV_STATS_UI: even columns
  },
  statValue: {
    fontSize: rs.font(18),
    fontWeight: '900',
    color: COLORS.stone800,
  },
  statLabel: {
    fontSize: rs.font(10),
    color: COLORS.stone500,
    marginTop: rs.s(2),
  },
});

// ============================================================================
// MAIN DASHBOARD COMPONENT
// ============================================================================
interface DashboardProps {
  onNavigateBalanceSheet?: () => void;
  user: {
    apartment: string;
    xp: number;
    pubkey?: string;
  };
  balance: number;
  isSnailMode?: boolean;
  isEliteMode?: boolean;
  snailThreshold?: number;
  navigation?: any;
  onNavigateMailbox?: () => void;
  onNavigateWorkspace?: () => void;
  onNavigateEntertainment?: () => void;
  onNavigateProfile?: () => void;
  onNavigateNeighbor?: () => void;
  onNavigateSendKas?: () => void;
  onNavigateTownHall?: () => void;
  onNavigatePayNearby?: () => void;
  onNavigateBathroom?: () => void;
  onNavigateReceive?: () => void;
  onNavigateTxHistory?: () => void;
  onNavigatePhoneProof?: () => void;
  onNavigatePOBox?: () => void;
  activeMode?: 'tutorial' | 'real';
  onSwitchMode?: (mode: 'tutorial' | 'real') => void;
  balanceSompi?: bigint;
  onNavigateSavings?: () => void; // KV_SAVINGS_UI
}


export const Dashboard: React.FC<DashboardProps> = ({
  user,
  balance,
  isSnailMode = false,
  isEliteMode = false,
  snailThreshold = 150,
  navigation,
  onNavigateMailbox,
  onNavigateWorkspace,
  onNavigateEntertainment,
  onNavigateProfile,
  onNavigateNeighbor,
  onNavigateSendKas,
  onNavigateTownHall,
  onNavigatePayNearby,
  onNavigateBathroom,
  onNavigateReceive,
  onNavigateTxHistory,
  onNavigatePOBox,
  onNavigatePhoneProof,
  onNavigateBalanceSheet,
  activeMode = 'tutorial',
  onSwitchMode,
  balanceSompi = 0n,
  onNavigateSavings,
}) => {

  const [activeTab, setActiveTab] = useState<'wallet' | 'mailbox' | 'workspace' | 'bathroom'>('wallet');
  const [avatarConfig, setAvatarConfig] = useState<{ race: string; class: string; occupation: string; name: string; gender?: string } | null>(null);
  const [kaspaAddress, setKaspaAddress] = useState<string>('');

  // ---- REAL DATA HOOK ----
  const ds = useDashboardStats(user.pubkey, balanceSompi, user.xp);

  useEffect(() => {
    const loadConfig = async () => {
      try {
        const str = await SecureStore.getItemAsync("kv_avatar_recipe");
        if (str) {
          const r = JSON.parse(str);
          setAvatarConfig({ race: r.race || "human", class: r.class || "Warrior", occupation: r.occupation || "", name: r.name || "", gender: r.gender || "" });
        }
        const addr = await SecureStore.getItemAsync("kaspa_address");
        if (addr) setKaspaAddress(addr);
      } catch {}
    };
    loadConfig();
  }, []);
  const [refreshing, setRefreshing] = useState(false);
  
  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    await ds.refresh();
    setRefreshing(false);
  }, [ds.refresh]);
  
  const handleSend = useCallback(() => {
    onNavigateSendKas?.();
  }, [onNavigateSendKas]);
  
  const handleTownHall = useCallback(() => {
    onNavigateTownHall?.();
  }, [onNavigateTownHall]);
  
  return (
    <DynamicBackground activeTab={activeTab} avatarConfig={avatarConfig || undefined}>
      <View style={dashStyles.container}>
        {/* Status Banners */}
        {isSnailMode && <SnailModeBanner threshold={snailThreshold} />}
        {isEliteMode && <EliteModeBanner />}
        
        {/* Header */}
        <ChessboardHeader 
          apartment={user.apartment}
          isSnailMode={isSnailMode}
          isEliteMode={isEliteMode}
          network={activeMode === 'real' ? 'mainnet' : require('./kv_net').KV_NET}
          activeMode={activeMode}
          onSwitchMode={onSwitchMode}
        />
        
        {/* Main Content */}
        <ScrollView
          style={dashStyles.scrollView}
          contentContainerStyle={dashStyles.scrollContent}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={handleRefresh}
              tintColor={COLORS.amber600}
            />
          }
        >
          {activeTab === 'wallet' && (
            <WalletOverview
              balance={balance}
              balanceSompi={balanceSompi}
              xp={user.xp}
              ds={ds}
              onDeposit={() => onNavigateReceive?.()}
              onWithdraw={() => onNavigateSendKas?.()}
              onSend={handleSend}
              onNavigateProfile={onNavigateProfile}
              activeMode={activeMode}
              onSwitchMode={onSwitchMode}
              onNavigateNeighbor={onNavigateNeighbor}
              onNavigateTxHistory={onNavigateTxHistory}
              onNavigatePOBox={onNavigatePOBox}
              onNavigateSavings={onNavigateSavings}
              onNavigatePhoneProof={onNavigatePhoneProof}
              onNavigateBalanceSheet={onNavigateBalanceSheet}
              onPayNearby={() => onNavigatePayNearby?.()}
            />
          )}
          
          {activeTab === 'wallet' && (ds.kvScanning || ds.kvScan) ? (
            <View style={{ backgroundColor: '#FFF', borderRadius: 16, padding: 16, marginBottom: 12, borderWidth: 1, borderColor: '#E0D5C5' }}>
              <Text style={{ fontSize: 14, fontWeight: '900', color: '#8B7355', marginBottom: 8 }}>ON-CHAIN (KASPA)</Text>
              {ds.kvScanning ? <Text style={{ fontSize: 12, color: '#A89880' }}>Reading the chain...</Text> : null}
              {ds.kvScan && ds.kvScan.error ? <Text style={{ fontSize: 12, color: '#A89880' }}>Unavailable right now.</Text> : null}
              {ds.kvScan && !ds.kvScan.error && ds.kvScan.total === 0 ? (
                <Text style={{ fontSize: 12, color: '#A89880' }}>No agreement history on-chain yet.</Text>
              ) : null}
              {ds.kvScan && !ds.kvScan.error && ds.kvScan.total > 0 ? (
                <View>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-around' }}>
                    <View style={{ alignItems: 'center' }}>
                      <Text style={{ fontSize: 22, fontWeight: '900', color: '#2E7D32' }}>{ds.kvScan.settled}</Text>
                      <Text style={{ fontSize: 11, color: '#8B7355' }}>Settled</Text>
                    </View>
                    <View style={{ alignItems: 'center' }}>
                      <Text style={{ fontSize: 22, fontWeight: '900', color: '#B8860B' }}>{ds.kvScan.deadlocked + ds.kvScan.open}</Text>
                      <Text style={{ fontSize: 11, color: '#8B7355' }}>Unresolved</Text>
                    </View>
                    <View style={{ alignItems: 'center' }}>
                      <Text style={{ fontSize: 22, fontWeight: '900', color: '#4A90D9' }}>{ds.kvScan.distinctCounterparties}</Text>
                      <Text style={{ fontSize: 11, color: '#8B7355' }}>Parties</Text>
                    </View>
                  </View>
                  <Text style={{ fontSize: 10, color: '#A89880', marginTop: 8, textAlign: 'center' }}>
                    {ds.kvScan.total}{ds.kvScan.truncated ? '+' : ''} escrows from consensus - what a counterparty sees when they scan your key.
                  </Text>
                </View>
              ) : null}
            </View>
          ) : null}
          {activeTab === 'mailbox' && (
            <TouchableOpacity style={dashStyles.placeholder} onPress={onNavigateMailbox} activeOpacity={0.7}>
              <Text style={dashStyles.placeholderText}>📬 Village / Mailbox</Text>
              <Text style={dashStyles.placeholderSub}>Browse storefronts, coupons, DApps</Text>
              <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
                <TouchableOpacity
                  style={{ backgroundColor: '#D4AF37', paddingVertical: 10, paddingHorizontal: 20, borderRadius: 20 }}
                  onPress={onNavigateMailbox}
                >
                  <Text style={{ color: '#1A1A1A', fontWeight: 'bold' }}>Browse Storefronts</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={{ backgroundColor: '#4A90D9', paddingVertical: 10, paddingHorizontal: 20, borderRadius: 20 }}
                  onPress={onNavigateEntertainment}
                >
                  <Text style={{ color: '#FFF', fontWeight: 'bold' }}>DApps</Text>
                </TouchableOpacity>
              </View>
              <TouchableOpacity
                style={{ backgroundColor: '#4CAF50', paddingVertical: 10, paddingHorizontal: 20, borderRadius: 20, marginTop: 8 }}
                onPress={onNavigateNeighbor}
              >
                <Text style={{ color: '#FFF', fontWeight: 'bold' }}>🤝 New Trade Agreement</Text>
              </TouchableOpacity>
            </TouchableOpacity>
          )}
          
          {activeTab === 'workspace' && (
            <TouchableOpacity style={dashStyles.placeholder} onPress={onNavigateWorkspace} activeOpacity={0.7}>
              <Text style={dashStyles.placeholderText}>🔧 Workspace</Text>
              <Text style={dashStyles.placeholderSub}>Build your storefront, manage listings</Text>
              <TouchableOpacity
                style={{ backgroundColor: '#D4AF37', paddingVertical: 10, paddingHorizontal: 20, borderRadius: 20, marginTop: 12 }}
                onPress={onNavigateWorkspace}
              >
                <Text style={{ color: '#1A1A1A', fontWeight: 'bold' }}>Open Workspace</Text>
              </TouchableOpacity>
            </TouchableOpacity>
          )}
          
          {activeTab === 'bathroom' && (
            <TouchableOpacity style={dashStyles.placeholder} onPress={onNavigateProfile} activeOpacity={0.7}>
              <Text style={dashStyles.placeholderText}>🪞 Bathroom Mirror</Text>
              <Text style={dashStyles.placeholderSub}>View your avatar, trade history, reputation</Text>
              <TouchableOpacity
                style={{ backgroundColor: '#9932CC', paddingVertical: 10, paddingHorizontal: 20, borderRadius: 20, marginTop: 12 }}
                onPress={onNavigateProfile}
              >
                <Text style={{ color: '#FFF', fontWeight: 'bold' }}>View Profile</Text>
              </TouchableOpacity>
            </TouchableOpacity>
          )}
        </ScrollView>
        
        {/* Bottom Navigation */}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ position: 'absolute', bottom: 0, left: 0, right: 0, backgroundColor: COLORS.cardBg, borderTopWidth: 2, borderTopColor: COLORS.amber100 }} contentContainerStyle={{ flexDirection: 'row', alignItems: 'center', paddingVertical: rs.s(16), paddingBottom: rs.s(32), paddingHorizontal: 8 }}>
          <NavButton 
            active={activeTab === 'wallet'} 
            icon={Wallet} 
            label="Wallet" 
            onPress={() => setActiveTab('wallet')} 
          />
          <NavButton 
            active={activeTab === 'mailbox'} 
            icon={Mail} 
            label="Village" 
            onPress={() => onNavigateMailbox?.()} 
          />
          <NavButton 
            active={activeTab === 'workspace'} 
            icon={Store} 
            label="🔧 Workspace" 
            onPress={() => onNavigateWorkspace?.()} 
          />
          <NavButton 
            active={activeTab === 'bathroom'} 
            icon={Scale} 
            label="🪞 Mirror" 
            onPress={() => onNavigateBathroom?.()} 
          />
          <NavButton 
            active={false} 
            icon={ShieldCheck} 
            label="🏛️ Town Hall" 
            onPress={handleTownHall} 
          />
        </ScrollView>
      </View>
    </DynamicBackground>
  );
};

const dashStyles = StyleSheet.create({
  container: {
    flex: 1,
    paddingBottom: rs.h(100), // Space for bottom nav
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingBottom: rs.s(24),
  },
  bottomNav: {},
  placeholder: {
    margin: rs.s(16),
    alignItems: 'center',
    paddingVertical: rs.s(48),
  },
  placeholderText: {
    fontSize: rs.font(24),
    fontWeight: '900',
    color: COLORS.stone800,
  },
  placeholderSub: {
    fontSize: rs.font(14),
    color: COLORS.stone500,
    marginTop: rs.s(8),
  },
});

export default memo(Dashboard);



