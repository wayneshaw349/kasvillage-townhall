// ProfileScreen.tsx — KasVillage Expo
// User profile with stats, XP, Bayesian trust, avatar traits

import React, { useState, useEffect, useContext } from 'react';
import {
  View, Text, ScrollView, TouchableOpacity, StyleSheet,
  Dimensions, RefreshControl, Alert, Platform, TextInput } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import Svg, { Rect, Circle, Path, Text as SvgText } from 'react-native-svg';
import * as SecureStore from 'expo-secure-store';
import { vaultGoCold } from './kasvillage_cold_wallet';
import { getUserStats } from './wallet_registration_v2';
import * as LocalAuthentication from 'expo-local-authentication';
import MnemonicExportModal from './MnemonicExportModal';
import ProceduralBackground from './expo_procedural_backgrounds';
import { StoredAvatarRenderer, getStoredAvatar, RACE_GENERATORS, storeAvatarLocally, computeAvatarHash } from './avatar_silhouette_generator';
import type { AvatarIdentity, Race, Gender } from './avatar_silhouette_generator';
import { storeSerialHash, getSerialHash, getDeviceHash } from './device_attestation';
import { deriveApt } from './apt_derivation';
import { uploadToTurbo } from './arweave_upload';
import * as Clipboard from 'expo-clipboard';
import { useStreamer, setStreamer, STREAMER_BAL } from './streamer_mode'; // KV_STREAMER

const { width: SCREEN_WIDTH } = Dimensions.get('window');
const rs = (size: number) => Math.round((size * SCREEN_WIDTH) / 375);

// ============================================================================
// TYPES
// ============================================================================

interface UserStats {
  xp: number;
  xp_balance: number;
  p_complete: number;
  p_dispute: number;
  p_deadlock: number;
  transactions_completed: number;
  successful_completions: number;
  deadlock_count: number;
  trait_count: number;
  storefront_count: number;
  dapps_created: number;
  dapp_approval_rate: number;
  academic_answers_count: number;
  academic_avg_rating: number;
  total_xp_slashed: number;
  in_snail_mode: boolean;
  snail_mode_reason: string | null;
  risk_rating: string;
  tier: string;
}

interface Avatar {
  name: string;
  race: string;
  class: string;
  occupation: string;
  personality: string;
  origin_story: string;
  defining_moment: string;
  weakness: string;
  signature_move: string;
  [key: string]: string;
}

// ============================================================================
// CONSTANTS
// ============================================================================

const XP_TIERS = [
  { name: 'Base', threshold: 0, color: '#9CA3AF' },
  { name: 'Verified', threshold: 200, color: '#ec4899' },   // KV_PINK
  { name: 'Custodian', threshold: 500, color: '#4f46e5' },  // indigo - matches Mailbox dev XP
  { name: 'Sentinel', threshold: 1000, color: '#8B5CF6' },
  { name: 'Archon', threshold: 2000, color: '#F59E0B' },
];

const SNAIL_THRESHOLD = 150;
const ELITE_THRESHOLD = 500; // KV_XP_ONE_LADDER: Elite = Custodian = full ranking weight
const CITADEL_BUYER_THRESHOLD = 5;
const CITADEL_SELLER_THRESHOLD = 6;

// ============================================================================
// MOCK DATA
// ============================================================================

const mockStats: UserStats = {
  xp: 0,
  xp_balance: 0,
  p_complete: -1,           // -1 = not available (TownHall offline)
  p_dispute: -1,
  p_deadlock: -1,
  transactions_completed: 0,
  successful_completions: 0,
  deadlock_count: 0,
  trait_count: 0,
  storefront_count: 0,
  dapps_created: 0,
  dapp_approval_rate: 0,
  academic_answers_count: 0,
  academic_avg_rating: 0,
  total_xp_slashed: 0,
  in_snail_mode: false,
  snail_mode_reason: null,
  risk_rating: 'Unavailable',
  tier: 'Base',
};

const mockAvatar: Avatar = {
  name: 'Villager',
  race: '',
  class: '',
  occupation: '',
  personality: '',
  origin_story: '',
  defining_moment: '',
  weakness: '',
  signature_move: '',
};

// ============================================================================
// HELPER FUNCTIONS
// ============================================================================

const getXpTier = (xp: number) => {
  let current = XP_TIERS[0];
  for (const tier of XP_TIERS) {
    if (xp >= tier.threshold) current = tier;
  }
  return current;
};

const getNextTier = (xp: number) => {
  for (const tier of XP_TIERS) {
    if (xp < tier.threshold) return tier;
  }
  return XP_TIERS[XP_TIERS.length - 1];
};

// KV_SNAIL_FAIR: same rule as the unlock/agreement gates - new users (<3 deals) and N/A stats never show snail
const isSnailMode = (xp: number, pComplete: number, samples: number = 0) => 
  samples >= 3 && pComplete >= 0 && pComplete < 0.5; // KV_SNAIL_RULE: low XP alone never triggers it

const isEliteMode = (xp: number) => xp >= ELITE_THRESHOLD;

const getFilledTraits = (avatar: Avatar): number => {
  const traitKeys = [
    'name', 'race', 'class', 'occupation', 'personality',
    'origin_story', 'defining_moment', 'weakness', 'signature_move',
    'lore_origin', 'combat_style', 'power_spike', 'voice_line',
    'formative_memory', 'life_philosophy', 'animal', 'mutant', 'mutate'
  ];
  return traitKeys.filter(k => avatar[k] && avatar[k].trim() !== '').length;
};

// ============================================================================
// COMPONENTS
// ============================================================================

const XpProgressBar: React.FC<{ xp: number }> = ({ xp }) => {
  const current = getXpTier(xp);
  const next = getNextTier(xp);
  const progress = next.threshold > current.threshold
    ? ((xp - current.threshold) / (next.threshold - current.threshold)) * 100
    : 100;

  return (
    <View style={styles.xpContainer}>
      <View style={styles.xpHeader}>
        <Text style={[styles.xpTierText, { color: current.color }]}>
          {current.name}
        </Text>
        <Text style={styles.xpText}>{xp} XP</Text>
      </View>
      <View style={styles.xpBarBg}>
        <View style={[styles.xpBarFill, { width: `${progress}%`, backgroundColor: current.color }]} />
      </View>
      <Text style={styles.xpNextText}>
        {next.threshold - xp} more XP to reach {next.name}
      </Text>
      <Text style={[styles.xpNextText, { textAlign: 'left', marginTop: 2 }]}>Earn XP by finishing deals and helping neighbors.</Text>
    </View>
  );
};

const BayesianCard: React.FC<{ stats: UserStats }> = ({ stats }) => (
  <View style={styles.bayesianCard}>
    <Text style={styles.cardTitle}>🤝 Trust score</Text>
    <Text style={[styles.bayesianSubtitle, { textTransform: 'none' }]}>What others see: how likely your deals end well, from your past deals.</Text>
    
    <View style={styles.bayesianGrid}>
      <View style={styles.bayesianStat}>
        <Text style={styles.bayesianValue}>
          {stats.p_complete < 0 ? '–' : (stats.p_complete * 100).toFixed(0) + '%'}
        </Text>
        <Text style={styles.bayesianLabel}>End well</Text>
      </View>
      <View style={styles.bayesianStat}>
        <Text style={[styles.bayesianValue, { color: '#F59E0B' }]}>
          {stats.p_dispute < 0 ? '–' : (stats.p_dispute * 100).toFixed(0) + '%'}
        </Text>
        <Text style={styles.bayesianLabel}>Disputed</Text>
      </View>
      <View style={styles.bayesianStat}>
        <Text style={[styles.bayesianValue, { color: '#EF4444' }]}>
          {stats.p_deadlock < 0 ? '–' : (stats.p_deadlock * 100).toFixed(0) + '%'}
        </Text>
        <Text style={styles.bayesianLabel}>Unresolved</Text>
      </View>
    </View>

    <View style={styles.bayesianBar}>
      <View style={[styles.bayesianSegment, { flex: Math.max(0, stats.p_complete), backgroundColor: '#10B981' }]} />
      <View style={[styles.bayesianSegment, { flex: Math.max(0, stats.p_dispute), backgroundColor: '#F59E0B' }]} />
      <View style={[styles.bayesianSegment, { flex: Math.max(0, stats.p_deadlock), backgroundColor: '#EF4444' }]} />
    </View>
    
    <Text style={styles.bayesianFooter}>
      Based on {stats.transactions_completed} deal{stats.transactions_completed === 1 ? '' : 's'} · {stats.risk_rating}
    </Text>
  </View>
);

const StatsGrid: React.FC<{ stats: UserStats }> = ({ stats }) => (
  <View style={styles.statsGrid}>
    <View style={styles.statBox}>
      <Text style={styles.statValue}>{stats.transactions_completed}</Text>
      <Text style={styles.statLabel}>Deals</Text>
    </View>
    <View style={styles.statBox}>
      <Text style={styles.statValue}>{stats.successful_completions}</Text>
      <Text style={styles.statLabel}>Finished</Text>
    </View>
    <View style={styles.statBox}>
      <Text style={[styles.statValue, stats.deadlock_count > 0 && { color: '#EF4444' }]}>
        {stats.deadlock_count}
      </Text>
      <Text style={styles.statLabel}>Unresolved</Text>
    </View>
    <View style={styles.statBox}>
      <Text style={styles.statValue}>{stats.storefront_count}</Text>
      <Text style={styles.statLabel}>Stores</Text>
    </View>
  </View>
);

const CitadelStatus: React.FC<{ traitCount: number }> = ({ traitCount }) => {
  const isBuyer = traitCount >= CITADEL_BUYER_THRESHOLD;
  const isSeller = traitCount >= CITADEL_SELLER_THRESHOLD;
  
  return (
    <View style={styles.citadelCard}>
      <Text style={styles.cardTitle}>🏰 What you can do</Text>
      
      <View style={styles.citadelRow}>
        <View style={[styles.citadelBadge, isBuyer && styles.citadelActive]}>
          <Text style={styles.citadelIcon}>🛒</Text>
          <Text style={styles.citadelText}>Resident</Text>
          <Text style={styles.citadelReq}>{isBuyer ? '✓ Can buy' : traitCount + ' of ' + CITADEL_BUYER_THRESHOLD + ' traits'}</Text>
        </View>
        
        <View style={[styles.citadelBadge, isSeller && styles.citadelActive]}>
          <Text style={styles.citadelIcon}>🛍️</Text>
          <Text style={styles.citadelText}>Passport</Text>
          <Text style={styles.citadelReq}>{isSeller ? '✓ Can sell' : traitCount + ' of ' + CITADEL_SELLER_THRESHOLD + ' traits'}</Text>
        </View>
      </View>
      
      {!isBuyer && (
        <Text style={styles.citadelHint}>
          Create a new wallet with {CITADEL_BUYER_THRESHOLD} traits to buy items
        </Text>
      )}
      {isBuyer && !isSeller && (
        <Text style={styles.citadelHint}>
          Create a new wallet with {CITADEL_SELLER_THRESHOLD} traits to sell
        </Text>
      )}
    </View>
  );
};

const AvatarTraits: React.FC<{ avatar: Avatar }> = ({ avatar }) => {
  const displayTraits = [
    { key: 'name', label: 'Name' },
    { key: 'race', label: 'Race' },
    { key: 'class', label: 'Class' },
    { key: 'occupation', label: 'Occupation' },
    { key: 'personality', label: 'Personality' },
    { key: 'origin_story', label: 'Origin' },
    { key: 'defining_moment', label: 'Defining Moment' },
    { key: 'weakness', label: 'Weakness' },
    { key: 'signature_move', label: 'Signature Move' },
  ];

  return (
    <View style={styles.traitsCard}>
      <Text style={styles.cardTitle}>👤 Avatar Identity</Text>
      
      {displayTraits.map(({ key, label }) => (
        <View key={key} style={styles.traitRow}>
          <Text style={styles.traitLabel}>{label}</Text>
          <Text style={styles.traitValue}>
            {avatar[key] || '—'}
          </Text>
        </View>
      ))}
      
      <TouchableOpacity style={styles.editButton}>
        <Text style={styles.editButtonText}>Edit Avatar</Text>
      </TouchableOpacity>
    </View>
  );
};

const SnailModeBanner: React.FC<{ reason?: string | null }> = ({ reason }) => (
  <View style={styles.snailBanner}>
    <Text style={styles.snailIcon}>🐌</Text>
    <View>
      <Text style={styles.snailTitle}>SLOW LANE</Text>
      <Text style={styles.snailText}>
        {reason || 'Under 50% of recent deals finished - apps open slower, money works normally. Finish deals cleanly to speed back up.'}
      </Text>
    </View>
  </View>
);

const EliteModeBanner: React.FC = () => (
  <View style={styles.eliteBanner}>
    <Text style={styles.eliteIcon}>⚡</Text>
    <View>
      <Text style={styles.eliteTitle}>ELITE STATUS</Text>
      <Text style={styles.eliteText}>Priority processing • No rate limits</Text>
    </View>
  </View>
);

// ============================================================================
// MAIN COMPONENT
// ============================================================================



// KV_RECLAIM: your publishing pledges, with a reclaim button each

// KV_RETIRE_PLEDGE: the retirement canary. Before retirement: early warning
// (spends without the seed link). After: the pledged coins must never move.
const RetirePledgeCard: React.FC = () => {
  const [open, setOpen] = React.useState(false);
  const [st, setSt] = React.useState<any>(null);
  const net = require('./kv_net').KV_NET as string;
  const load = async () => { setSt(null); try { setSt(await require('./kv_retire_pledge').kvPledgeStatus(net)); } catch (e: any) { setSt({ error: String(e?.message || e) }); } };
  React.useEffect(() => { if (open) load(); }, [open]);
  const tw = st?.tripwire;
  const alarms = (tw?.alarms || []).filter((a: any) => a.kind !== 'pre-spent-sent');
  const live = st?.state === 'live';
  return (
    <View style={{ backgroundColor: '#292524', borderRadius: 16, padding: 16, marginBottom: 16, borderWidth: 1, borderColor: alarms.length ? '#EF4444' : '#44403C', borderLeftWidth: alarms.length ? 4 : 1 }}>{/* KV_UI card */}
      <TouchableOpacity onPress={() => setOpen(!open)} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', minHeight: 44 }}>
        <Text style={{ color: alarms.length ? '#EF4444' : '#FFFFFF', fontSize: 17, fontWeight: '800', flex: 1 }}>{alarms.length ? '\u26A0 Key alarm' : (live ? '\uD83D\uDC24 Tripwire coins' : '\uD83D\uDEE1 Key early warning')}</Text>
        <Text style={{ color: '#D4AF37', fontSize: 12, fontWeight: '700' }}>{open ? 'Hide ▴' : 'Show ▾'}</Text>
      </TouchableOpacity>
      {!open && <Text style={{ color: '#A8A29E', fontSize: 12, lineHeight: 17, marginTop: 2 }}>Like a burglar alarm for your wallet: tells you if someone else spends your coins.</Text>}
      {open && (st === null ? <Text style={{ color: '#888', fontSize: 12, marginTop: 8 }}>Checking\u2026</Text> : (
        <View style={{ marginTop: 8 }}>
          <Text style={{ color: '#aaa', fontSize: 12 }}>
            {live
              ? 'Retired. ' + (st.canaryKas ? st.canaryKas + ' KAS stay' : 'The coins stay') + ' at your old address like a tripwire. You promised never to touch them. If they ever move, a thief did it - and your promise, posted earlier, proves it was not you.'
              : 'Think of a house key and a secret knock.\n\nA thief might copy your key. But only you know the knock. Every time you send coins, this app quietly adds your knock.\n\nIf coins ever leave WITHOUT the knock, it was not you - a red alarm shows up here so you can act fast.\n\nLater, if you switch to a newer, safer key, you leave a few coins behind and promise never to touch them (like a tripwire). If they ever move, that proves a thief did it.'}
          </Text>
          {tw?.error ? <Text style={{ color: '#888', fontSize: 11, marginTop: 6 }}>{'Could not reach the chain (' + tw.error + ').'}</Text>
            : alarms.length ? (<View style={{ backgroundColor: '#331d1d', borderRadius: 8, padding: 8, marginTop: 8 }}>
              <Text style={{ color: '#e06c5a', fontSize: 12, fontWeight: '700' }}>{live ? 'The tripwire coins moved.' : alarms.length + ' payment' + (alarms.length === 1 ? '' : 's') + ' left WITHOUT your secret knock.'}</Text>
              <Text style={{ color: '#caa', fontSize: 11, marginTop: 3 }}>{(live ? 'You promised these coins would never move. This is proof your old key was stolen.\n' : 'Did you send it from another phone or app? Tap This was me. If not, someone has your key - switch to a new one.\n') + alarms.map((a: any) => '\u2022 ' + a.txId.slice(0, 16) + '\u2026').join('\n')}</Text>
              <TouchableOpacity onPress={async () => { // KV_BREAK + KV_BREAK_CHECK: rule out the innocent explanations first
                const RPc = require('./kv_retire_pledge');
                const ck = await RPc.kvBreakCheck(net);
                const kas = (x: any) => (Number(x || 0) / 1e8).toFixed(4);
                if (ck.verdict !== 'broken') {
                  Alert.alert(ck.verdict === 'false-flag' ? 'Looks like you, not a thief' : ck.verdict === 'pledged-home' ? 'Only the pledged move' : ck.verdict === 'quiet' ? 'Nothing to announce' : 'Could not decide',
                    ck.why + (ck.stillThereSompi !== undefined ? '\n\nStill at the address: ' + kas(ck.stillThereSompi) + ' KAS.' : '') + '\n\nNothing was announced.');
                  load(); return;
                }
                const alarm0 = ck.alarm || alarms[0];
                Alert.alert('Announce this key broken?', 'Checks passed:\n\u2022 not sent by you (no seed link, not marked "This was me")\n\u2022 not the pledged move to your home\n\u2022 ' + kas(ck.lostSompi) + ' KAS left your control' + (ck.destinations && ck.destinations.length ? ' (to ' + ck.destinations.map((d: string) => d.slice(0, 18) + '\u2026').join(', ') + ')' : '') + '\n\u2022 still at the address: ' + kas(ck.stillThereSompi) + ' KAS\n\nPublishes a permanent public notice, proven with your seed: anything this key signed from ' + new Date(alarm0.time || Date.now()).toLocaleString() + ' on is not you. Every KasVillage phone will reject it. Paid from your hidden coins - the canary is not touched. This cannot be undone.', [
                  { text: 'Cancel', style: 'cancel' },
                  { text: 'Announce', style: 'destructive', onPress: async () => { const r = await require('./kv_retire_pledge').kvBreakPublish(net, alarm0); Alert.alert(r.error ? 'Not sent' : 'Announced', r.error || (r.already ? 'Already announced earlier.' : 'Notice is on the chain (tx ' + String(r.txId).slice(0, 10) + '\u2026).')); } },
                ]);
              }} style={{ marginTop: 8, backgroundColor: '#7f1d1d', borderRadius: 8, paddingVertical: 8, minHeight: 44, justifyContent: 'center', alignItems: 'center' }}>
                <Text style={{ color: '#fff', fontSize: 12, fontWeight: '700' }}>Announce break</Text>
              </TouchableOpacity>
              {!live && <TouchableOpacity onPress={async () => { for (const a of alarms) await require('./kv_retire_pledge').kvKnownSendAdd(a.txId); load(); }}
                style={{ marginTop: 8, borderWidth: 1, borderColor: '#888', borderRadius: 8, paddingVertical: 7, minHeight: 44, justifyContent: 'center', alignItems: 'center' }}>
                <Text style={{ color: '#ccc', fontSize: 12 }}>This was me</Text>
              </TouchableOpacity>}
            </View>)
            : <Text style={{ color: '#10B981', fontSize: 12, marginTop: 6 }}>{live ? 'All clear \u2713 the tripwire coins have not moved' : 'All clear \u2713 every payment had your knock'}{' (' + (tw?.checked || 0) + ' checked)'}</Text>}
          <View style={{ flexDirection: 'row', marginTop: 8 }}>
            <TouchableOpacity onPress={load} style={{ flex: 1, borderWidth: 1, borderColor: '#D4AF37', borderRadius: 8, paddingVertical: 7, minHeight: 44, justifyContent: 'center', alignItems: 'center', marginRight: live ? 6 : 0 }}>
              <Text style={{ color: '#D4AF37', fontSize: 12 }}>Check now</Text>
            </TouchableOpacity>
            {live && <TouchableOpacity onPress={async () => {
              const t = await require('./kv_retire_pledge').kvPledgeEvidence();
              if (t) { try { await require('react-native').Share.share({ message: t }); } catch {} }
            }} style={{ flex: 1, borderWidth: 1, borderColor: '#555', borderRadius: 8, paddingVertical: 7, minHeight: 44, justifyContent: 'center', alignItems: 'center' }}>
              <Text style={{ color: '#ccc', fontSize: 12 }}>Export evidence</Text>
            </TouchableOpacity>}
          </View>
          {st.error ? <Text style={{ color: '#e06c5a', fontSize: 11, marginTop: 6 }}>{String(st.error)}</Text> : null}
        </View>
      ))}
    </View>
  );
};

const IdentityToolsCard: React.FC = () => {
  const [open, setOpen] = React.useState(false);
  const [pending, setPending] = React.useState<string>('');
  const net = require('./kv_net').KV_NET as string;
  const share = async (m: string) => { try { await require('react-native').Share.share({ message: m }); } catch {} };
  const btn = { flex: 1, borderWidth: 1, borderColor: '#D4AF37', borderRadius: 8, paddingVertical: 8, minHeight: 44, justifyContent: 'center' as const, alignItems: 'center' as const };
  return (
    <View style={{ backgroundColor: '#292524', borderRadius: 16, padding: 16, marginBottom: 16, borderWidth: 1, borderColor: '#44403C' }}>{/* KV_UI card */}
      <TouchableOpacity onPress={() => setOpen(!open)} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', minHeight: 44 }}>
        <Text style={{ color: '#FFFFFF', fontSize: 17, fontWeight: '800', flex: 1 }}>{'\uD83E\uDEAA Identity Proof Kit'}</Text>
        <Text style={{ color: '#D4AF37', fontSize: 12, fontWeight: '700' }}>{open ? 'Hide ▴' : 'Show ▾'}</Text>
      </TouchableOpacity>
      {!open && <Text style={{ color: '#A8A29E', fontSize: 12, lineHeight: 17, marginTop: 2 }}>Like a security question only you can answer: proves it is really you.</Text>}
      {open && (<View style={{ marginTop: 8 }}>
        <Text style={{ color: '#aaa', fontSize: 12 }}>{'Like when your bank asks a security question only you know.\n\nSomeone not sure it is really you? They send you a question code. Tap Prove it\u2019s me, paste it, and send back the answer. Only your seed can answer it - a thief with just your key cannot.'}</Text>
        <View style={{ flexDirection: 'row', marginTop: 10 }}>
          <TouchableOpacity style={[btn, { marginRight: 6 }]} onPress={() => {
            require('./kv_prompt').kvPrompt('Prove it\u2019s me', 'Paste the challenge you were sent (starts with KVCH1|).', [
              { text: 'Cancel', style: 'cancel' },
              { text: 'Answer', onPress: async (t: string) => {
                const r = await require('./kv_id_proofkit').kvProofKitAnswer(String(t || ''));
                if ('error' in r) { Alert.alert('Could not answer', r.error); return; }
                Alert.alert('Answer ready', 'Send this back to the person who challenged you. It works once.', [{ text: 'Share answer', onPress: () => share(r.answer) }]);
              } },
            ], 'plain-text', '');
          }}><Text style={{ color: '#D4AF37', fontSize: 12 }}>Prove it's me</Text></TouchableOpacity>
          <TouchableOpacity style={btn} onPress={() => {
            const c = require('./kv_id_proofkit').kvProofKitChallenge();
            setPending(c);
            Alert.alert('Challenge created', 'Send this to the person. When they answer, tap "Check answer". It expires in 15 minutes.', [{ text: 'Share challenge', onPress: () => share(c) }]);
          }}><Text style={{ color: '#D4AF37', fontSize: 12 }}>Check someone</Text></TouchableOpacity>
        </View>
        {pending ? (
          <TouchableOpacity style={[btn, { marginTop: 8, borderColor: '#10B981' }]} onPress={() => {
            require('./kv_prompt').kvPrompt('Check answer', 'Paste their answer (starts with KVIP1|).', [
              { text: 'Cancel', style: 'cancel' },
              { text: 'Check', onPress: async (t: string) => {
                const r = await require('./kv_id_proofkit').kvProofKitVerify(String(t || ''), pending, net);
                const c: any = r.checks;
                Alert.alert(r.ok ? 'Verified \u2713' : 'NOT verified',
                  (r.ok ? 'This answer was made with the seed behind identity ' + String(r.who).slice(0, 14) + '\u2026 (anchored ' + c.anchoredAt + ').'
                    : 'Failed: ' + Object.keys(c).filter((k) => c[k] === false).join(', ') + (typeof c.anchorOnChain === 'string' ? '\n' + c.anchorOnChain : '')));
                if (r.ok) setPending('');
              } },
            ], 'plain-text', '');
          }}><Text style={{ color: '#10B981', fontSize: 12 }}>Check answer</Text></TouchableOpacity>
        ) : null}
        <TouchableOpacity style={[btn, { marginTop: 8, borderColor: '#555' }]} onPress={async () => {
          const r = await require('./kv_id_retire').kvRetireReadiness(net);
          Alert.alert(r.ready ? 'Ready to retire this key' : 'Not ready to retire this key',
            (r.blockers.length ? 'Still tied to your current key:\n' + r.blockers.map((b: any) => '\u2022 ' + b.what + '\n   ' + b.fix).join('\n') + '\n\n' : '')
            + (r.checked.length ? 'OK: ' + r.checked.join(', ') + '.' : '')
            + '\n\nRetiring is only needed if your key is compromised or when Kaspa switches to quantum-safe signatures.');
        }}><Text style={{ color: '#ccc', fontSize: 12 }}>Retirement readiness check</Text></TouchableOpacity>
        <TouchableOpacity style={[btn, { marginTop: 8, borderColor: '#555' }]} onPress={async () => { // KV_WOTS
          const RT = require('./kv_id_retire');
          const st = await RT.kvWotsDeclareStatus();
          if (st === 'declared') { Alert.alert('Already committed \u2713', 'Your quantum-safe retirement key is on the chain. If you ever retire this identity, the hand-over is signed with hashes only.'); return; }
          if (st !== 'needed') { Alert.alert('Anchor first', 'Anchor your identity (Receive -> Anchor identity), then come back.'); return; }
          Alert.alert('Commit quantum-safe retirement key?', 'Publishes the hash of a one-time, hash-only key (from your money seed). If you ever retire this identity, that key signs the hand-over - no elliptic-curve math involved. Costs a 0.2 KAS self-send plus fee.', [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Commit', onPress: async () => { const r = await RT.kvWotsDeclare(); Alert.alert(r.error ? 'Not sent' : 'Committed \u2713', r.error || (r.already ? 'It was already on the chain.' : 'On the chain (tx ' + String(r.txId).slice(0, 10) + '\u2026).')); } },
          ]);
        }}><Text style={{ color: '#ccc', fontSize: 12 }}>Quantum-safe retirement key</Text></TouchableOpacity>
      </View>)}
    </View>
  );
};

const MyPledgesCard: React.FC<{ hidden: boolean }> = ({ hidden }) => {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<any[] | null>(null);
  const [busy, setBusy] = useState('');
  const [plErr, setPlErr] = useState(''); // KV_PLEDGE_ERR
  const load = async () => { setRows(null); setPlErr(''); try { setRows(await require('./kv_reclaim').listMyPledges()); } catch (e: any) { setPlErr(String(e?.message || e)); setRows([]); } };
  useEffect(() => { if (open && rows === null) load(); }, [open]);
  const go = (p: any) => {
    const amt = (Number(p.sompi) / 1e8).toFixed(2);
    Alert.alert('Reclaim ' + (hidden ? '' : amt + ' KAS'), p.label + '\n\n' + p.note + '\n\nThe coins go back to your wallet (minus a small network fee).', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Reclaim', style: 'destructive', onPress: async () => {
        try {
          const ok = await LocalAuthentication.authenticateAsync({ promptMessage: 'Reclaim pledge' });
          if (!ok.success) { Alert.alert('Could not confirm it is you', 'Face ID said: ' + String((ok as any).error || 'cancelled') + '. Nothing was moved - tap Reclaim to try again.'); return; } // KV_RECLAIM_LOUD
          console.log('[Reclaim] starting', p.key, '-', p.nonces.length, 'addresses,', (Number(p.sompi) / 1e8).toFixed(2), 'KAS');
          setBusy(p.key);
          const kas = await require('./kv_reclaim').reclaimPledge(p);
          try { require('./kv_reclaim').forgetPledgeCache(); } catch {}
          Alert.alert(kas > 0 ? 'Reclaimed' : 'Sweeps submitted',
            kas > 0 ? ((hidden ? '' : kas.toFixed(2) + ' KAS ') + 'sent back to your wallet.')
              : 'The network accepted the sweeps but the ledger is still catching up. Give it a few minutes, then reopen My Pledges - the balance updates as they confirm.');
          await load();
        } catch (e: any) { Alert.alert('Reclaim failed', String(e?.message || e) + '\n\nWait a minute and try again.'); }
        setBusy('');
      } },
    ]);
  };
  return (
    <View style={{ backgroundColor: '#292524', borderRadius: 16, padding: 16, marginBottom: 16, borderWidth: 1, borderColor: '#44403C' }}>{/* KV_UI card */}
      <TouchableOpacity onPress={() => setOpen(!open)} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', minHeight: 44 }}>
        <Text style={{ color: '#FFFFFF', fontSize: 17, fontWeight: '800', flex: 1 }}>⛓ My Pledges</Text>
        <Text style={{ color: '#D4AF37', fontSize: 12, fontWeight: '700' }}>{open ? 'Hide ▴' : 'Show ▾'}</Text>
      </TouchableOpacity>
      {!open && <Text style={{ color: '#A8A29E', fontSize: 12, lineHeight: 17, marginTop: 2 }}>Like a security deposit: coins you locked when you published a game. Still yours - take them back here.</Text>}
      {open && (rows === null ? <Text style={{ color: '#888', fontSize: 12, marginTop: 8 }}>Checking your pledge addresses…</Text>
        : plErr ? (<View style={{ marginTop: 8 }}>
            <Text style={{ color: '#e06c5a', fontSize: 12 }}>{'Could not read the chain (rate-limited or offline). Your pledges are untouched - nothing reads as gone when the network fails.\n' + plErr}</Text>
            <TouchableOpacity onPress={load} style={{ marginTop: 8, borderWidth: 1, borderColor: '#D4AF37', borderRadius: 8, paddingVertical: 7, minHeight: 44, justifyContent: 'center', alignItems: 'center' }}>
              <Text style={{ color: '#D4AF37', fontSize: 12 }}>Try again</Text>
            </TouchableOpacity>
          </View>)
        : rows.length === 0 ? <Text style={{ color: '#888', fontSize: 12, marginTop: 8 }}>No pledges in place (confirmed by the chain).</Text>
        : (<>
          <View style={{ backgroundColor: '#20331f', borderRadius: 8, padding: 8, marginTop: 8 }}>{/* KV_PLEDGE_TALLY */}
            <Text style={{ color: '#10B981', fontSize: 13, fontWeight: '700' }}>
              {'Parked total: ' + (hidden ? '••• KAS' : (rows.reduce((a: number, p: any) => a + Number(p.sompi), 0) / 1e8).toFixed(2) + ' KAS') + ' in ' + rows.length + ' pledge' + (rows.length === 1 ? '' : 's')}
            </Text>
            <Text style={{ color: '#8aa88a', fontSize: 10, marginTop: 2 }}>All of it is yours - staked at addresses only this wallet's key can spend. Reclaiming moves it back here, minus a small network fee.</Text>
          </View>
          {rows.map((p: any) => (
          <View key={p.key} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 8, borderTopWidth: 1, borderTopColor: '#2a2a2a', marginTop: 6 }}>
            <View style={{ flex: 1, paddingRight: 8 }}>
              <Text style={{ color: '#fff', fontSize: 13 }} numberOfLines={1}>{p.label}</Text>
              <Text style={{ color: '#10B981', fontSize: 12 }}>{hidden ? '••• KAS' : (Number(p.sompi) / 1e8).toFixed(2) + ' KAS'}</Text>
            </View>
            <TouchableOpacity disabled={!!busy} onPress={() => go(p)} style={{ backgroundColor: busy === p.key ? '#444' : '#7f1d1d', borderRadius: 8, paddingVertical: 6, paddingHorizontal: 14, minHeight: 44, justifyContent: 'center' }}>
              <Text style={{ color: '#fff', fontSize: 12 }}>{busy === p.key ? 'Sending…' : 'Reclaim'}</Text>
            </TouchableOpacity>
          </View>
        ))}</>))}
      {open ? (
        <TouchableOpacity onPress={() => { // KV_PLEDGE_FIND
          require('./kv_prompt').kvPrompt('Find a removed game', 'Type the game name exactly as it was published (e.g. showcase-kascity-v417). Its parked coins are derived from your key + that name.', [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Scan', onPress: async (t: string) => {
              try {
                const p = await require('./kv_reclaim').findGamePledges(String(t || ''));
                if (!p) { Alert.alert('Nothing there', 'No coins at that name\u2019s addresses. Check the exact spelling (dashes matter), or it was already reclaimed.'); return; }
                setRows((r: any[] | null) => { const rs = (r || []).filter((x: any) => x.key !== p.key); return [...rs, p]; });
                Alert.alert('Found ' + (Number(p.sompi) / 1e8).toFixed(2) + ' KAS', 'Listed below - press Reclaim to sweep it back.');
              } catch (e: any) { Alert.alert('Scan failed', String(e?.message || e)); }
            } },
          ], 'plain-text', ''); }}
          style={{ marginTop: 8, borderWidth: 1, borderColor: '#D4AF37', borderRadius: 8, paddingVertical: 7, minHeight: 44, justifyContent: 'center', alignItems: 'center' }}>
          <Text style={{ color: '#D4AF37', fontSize: 12 }}>{'\uD83D\uDD0D Find a removed game\u2019s coins'}</Text>
        </TouchableOpacity>
      ) : null}
    </View>
  );
};

const AvatarLikenessCard: React.FC<{
  identity: AvatarIdentity | null;
  showLikeness: boolean;
  onToggle: () => void;
  uploading: boolean;
  uploadTx: string | null;
  onUpload: () => void;
}> = ({ identity, showLikeness, onToggle, uploading, uploadTx, onUpload }) => {
  if (!identity) return null;

  return (
    <View style={styles.traitsCard}>
      <TouchableOpacity onPress={onToggle} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <Text style={styles.cardTitle}>{showLikeness ? '\u25BC' : '\u25B6'} Avatar Likeness</Text>
        <Text style={{ color: '#A8A29E', fontSize: rs(11) }}>{showLikeness ? 'Hide' : 'Show'}</Text>
      </TouchableOpacity>

      {showLikeness && (
        <View style={{ alignItems: 'center', paddingVertical: rs(12) }}>
          <View style={{ 
            backgroundColor: '#0f0f23', borderRadius: rs(16), padding: rs(16),
            borderWidth: 1, borderColor: '#8b5cf6',
          }}>
            <StoredAvatarRenderer identity={identity} size={rs(200)} fillColor="#1a1a2e" strokeColor="#8b5cf6" />
          </View>
          <Text style={{ color: '#A8A29E', fontSize: rs(10), marginTop: rs(8) }}>
            {identity.race} | {identity.gender} | {identity.paths.length} paths
          </Text>
          <Text style={{ color: '#78716C', fontSize: rs(9), marginTop: rs(2) }}>
            Hash: {identity.hash.slice(0, 24)}...
          </Text>
        </View>
      )}

      <TouchableOpacity 
        style={[styles.editButton, uploading && { opacity: 0.5 }]} 
        onPress={onUpload} disabled={uploading}
      >
        <Text style={styles.editButtonText}>
          {uploading ? 'Uploading...' : uploadTx ? 'Re-upload to Arweave' : 'Upload Likeness to Arweave'}
        </Text>
      </TouchableOpacity>

      {uploadTx && (
        <Text style={{ color: '#10B981', fontSize: rs(10), textAlign: 'center', marginTop: rs(8) }}>
          Uploaded: {uploadTx.slice(0, 24)}...
        </Text>
      )}
    </View>
  );
};

export const ProfileScreen: React.FC<{ navigation?: any; onNavigatePhoneProof?: () => void; onNavigateEntertainment?: () => void; onNavigateTownHall?: () => void; onNavigateBookshelf?: () => void; onNavigateVaultBackup?: () => void; onNavigateVaultRestore?: () => void; onNavigateCreateVault?: () => void; onNavigateSavings?: () => void; onNavigateCashNote?: () => void }> = ({ navigation, onNavigateEntertainment, onNavigateTownHall, onNavigateBookshelf, onNavigateVaultBackup, onNavigateVaultRestore, onNavigateCreateVault, onNavigateSavings, onNavigateCashNote }) => {
  // KV_SAVINGS_UI: show the old-vault row only when a legacy card vault exists on this phone
  const [hasOldVault, setHasOldVault] = React.useState(false);
  React.useEffect(() => { (async () => { try { setHasOldVault(!!((await SecureStore.getItemAsync('kv_vault_address')) || (await SecureStore.getItemAsync('kv_vault_mnemonic')))); } catch {} })(); }, []);
  const [stats, setStats] = useState<UserStats>(mockStats);
  const [serialInput, setSerialInput] = React.useState('');
  const [serialHashed, setSerialHashed] = React.useState(false);
  const [existingSerialHash, setExistingSerialHash] = React.useState<string | null>(null);
  const [arweaveAttested, setArweaveAttested] = React.useState(false);

  // Check if serial already bound
  React.useEffect(() => {
    getSerialHash().then(h => { if (h) { setExistingSerialHash(h); setSerialHashed(true); } });
    SecureStore.getItemAsync('kv_arweave_attested').then(async (v) => {
      // Reset once for App-Name fix
        if (v === 'v2') { setArweaveAttested(true); return; }
      // Auto-inscribe if serial bound but not yet attested
      const sh = await getSerialHash();
      if (sh) {
        try {
          const pubkey = await SecureStore.getItemAsync('kv_public_key') || '';
          const deviceHash = await getDeviceHash();
          const { deriveApt: da } = await import('./apt_derivation');
          const apt = da(pubkey);
          await uploadToTurbo(JSON.stringify({ serialHash: sh, deviceHash, apt: 'APT-' + apt, timestamp: Date.now() }), [
            { name: 'App-Name', value: 'KasVillage' },
                      { name: 'Content-Type', value: 'application/json' },
                      { name: 'KV-Type', value: 'device-attestation' },
            { name: 'KV-Pubkey', value: pubkey },
            { name: 'KV-Apt', value: apt.replace(/^APT-/i,'') },
            { name: 'KV-DeviceHash', value: deviceHash || '' },
            { name: 'KV-SerialHash', value: sh },
            { name: 'KV-Platform', value: Platform.OS },
          ]);
          await SecureStore.setItemAsync('kv_arweave_attested', 'v2');
          setArweaveAttested(true);
          console.log('[Serial] Auto-attested to Arweave');
        } catch (e) { console.warn('[Serial] Auto-attest failed (non-fatal):', e); }
      }
    });
  }, []);
  const [avatar, setAvatar] = useState<Avatar>(mockAvatar);
  const [refreshing, setRefreshing] = useState(false);
  const [aptNumber, setAptNumber] = useState('APT-...');

  // Derive real APT from pubkey (same as TownHall)
  useEffect(() => {
    (async () => {
      try {
        // Check stored alias first
        const stored = await SecureStore.getItemAsync('apt_alias');
        if (stored) { setAptNumber(stored); return; }
        // Derive from pubkey
        const pubkey = await SecureStore.getItemAsync('kv_l1_pubkey') || await SecureStore.getItemAsync('kaspa_pubkey') || await SecureStore.getItemAsync('kv_public_key') || '';
        if (pubkey && pubkey.length >= 10) {
          const apt = 'APT-' + deriveApt(pubkey);
          setAptNumber(apt);
        }
      } catch {} 
    })();
  }, []);

  // Mnemonic export state
  const [mnemonicModalVisible, setMnemonicModalVisible] = useState(false);
  // KV_KEY_CARDS: show the Seed Words option ONLY when the stored words provably
  // restore the LIVE wallet. Words that derive some other address (recipe drift)
  // are a decoy backup - offering them is worse than offering nothing.
  const [seedWordsOk, setSeedWordsOk] = useState(false);
  useEffect(() => { (async () => {
    try {
      const m = await SecureStore.getItemAsync('kv_mnemonic');
      const addr = (await SecureStore.getItemAsync('kv_kaspa_address')) || (await SecureStore.getItemAsync('kaspa_address')) || '';
      if (!m || !addr) { setSeedWordsOk(false); return; }
      const { previewAddressFromMnemonic } = require('./wallet_registration_v2');
      const pv = await previewAddressFromMnemonic(m, addr.startsWith('kaspatest:') ? 'testnet-10' : 'mainnet');
      setSeedWordsOk(!!pv?.address && pv.address.split(':')[1] === addr.split(':')[1]);
    } catch { setSeedWordsOk(false); }
  })(); }, []);
  const [mnemonic, setMnemonic] = useState('');
  const [walletAddress, setWalletAddress] = useState('');
  const [kasBalance, setKasBalance] = useState(0);
  const [allBal, setAllBal] = useState<{ total: number; free: number } | null>(null); // KV_PROFILE_BAL: all addresses, from the same ledger the Dashboard uses
  const [txId, setTxId] = useState<string | null>(null);
  const [kaspaAddress, setKaspaAddress] = useState<string | null>(null);
  const [showAvatar, setShowAvatar] = useState(false);
  const [kvRecipeColors, setKvRecipeColors] = useState<string[]>([]); // KV_PAINT_COLORS
  const [kvPreviewOpen, setKvPreviewOpen] = useState(false); // KV_PREVIEW
  const __sm = useStreamer();
  const [avatarUploading, setAvatarUploading] = useState(false);
  const [avatarUploadTx, setAvatarUploadTx] = useState<string | null>(null);
  const [avatarIdentity, setAvatarIdentity] = useState<AvatarIdentity | null>(null);

  useEffect(() => {
    getStoredAvatar().then(async (id) => {
      // REGEN: regenerate from recipe if no stored avatar
      if (!id) {
        try {
          const recipeStr = await SecureStore.getItemAsync('kv_avatar_recipe');
          if (recipeStr) {
            const recipe = JSON.parse(recipeStr);
            // Using imports from top of file
            const race = recipe.race || 'human';
            const gender = recipe.gender || 'male';
            const gen = RACE_GENERATORS[race.toLowerCase() as Race] || RACE_GENERATORS['human'];
            const paths = gen(gender, 1);
            const hash = computeAvatarHash(paths);
            const ident = { race: race as Race, gender: gender as Gender, paths, hash, name: recipe.name || 'Villager', createdAt: Date.now() };
            await storeAvatarLocally(ident);
            setAvatarIdentity(ident as any);
            console.log('[Profile] Avatar regenerated:', race, gender, paths.length, 'paths');
            return;
          }
        } catch (e) { console.warn('[Profile] Avatar regen failed:', e); }
      }
      if (id) {
        setAvatarIdentity(id);
      } else {
        // Local avatar missing — try Arweave recovery
        try {
          const pubkey = await SecureStore.getItemAsync('kaspa_pubkey');
          if (pubkey) {
            console.log('[Profile] No local avatar, attempting Arweave recovery...');
            const recovery: any = { success: false, identity: null, arweaveTxId: null };
            if (recovery.success && recovery.identity) {
              setAvatarIdentity(recovery.identity as any);
              console.log('[Profile] Avatar recovered from Arweave:', recovery.arweaveTxId);
            }
          }
        } catch (e) { console.warn('[Profile] Avatar recovery failed:', e); }
      }
    }).catch(() => {});
  }, []); // Default hidden

  // Load real data from SecureStore + REST API
  useEffect(() => {
    const loadProfile = async () => {
      try {
        const recipeStr = await SecureStore.getItemAsync('kv_avatar_recipe');
        if (recipeStr) {
          const recipe = JSON.parse(recipeStr);
          try { setKvRecipeColors(Object.values(recipe.colors || {}).filter((c: any) => typeof c === 'string') as string[]); } catch {}
          setAvatar(prev => ({ ...prev, name: 'Villager' }));
          const traitKeys = ['name', 'race', 'class', 'occupation', 'animal',
            'originStory', 'formativeMemory', 'scenarioDesire', 'characterDescription',
            'voiceLine', 'lifePhilosophy', 'powerSpike', 'signatureMove'];
          const filled = traitKeys.filter(k => recipe[k] && recipe[k].length > 0).length;
          setStats(prev => ({ ...prev, trait_count: filled }));
        console.log('[Profile] trait_count:', filled, 'filled keys:', JSON.stringify(traitKeys.filter(k => recipe[k] && recipe[k].length > 0)));
        }
        const addr = await SecureStore.getItemAsync('kaspa_address');
        if (addr) {
          setKaspaAddress(addr);
          try {
            const apiBase = addr.startsWith('kaspatest:') ? 'https://api-tn10.kaspa.org' : 'https://api.kaspa.org';
            const resp = await fetch(`${apiBase}/addresses/${addr}/balance`);
            if (resp.ok) {
              const data = await resp.json();
              setKasBalance(Number(BigInt(data.balance)) / 1e8);
            }
          } catch {}
        }
        try { // KV_PROFILE_BAL: hidden addresses, same source as the Receive screen
          const net = (addr || '').startsWith('kaspatest:') ? 'testnet-10' : 'mainnet';
          const extra = await require('./kv_home_lane').kvLaneExtraSompi(net);
          setAllBal({ total: 0, free: Number(BigInt(extra || 0)) / 1e8 });
        } catch {}
        const verified = await SecureStore.getItemAsync('kv_verified');
        if (verified === 'true') {
          setStats(prev => ({ ...prev, xp: Math.max(prev.xp, 200), tier: 'Verified' }));
        }
        // Fetch real stats from TownHall (Arweave-backed)
        try {
          console.log('[Profile] Fetching stats from TownHall...');
          console.log('[Profile] Fetching stats from TownHall...');
          const realStats = await getUserStats();
          console.log('[Profile] Got stats:', JSON.stringify(realStats));
          console.log('[Profile] Got stats:', JSON.stringify(realStats));
          if (realStats && realStats.xp > 0) {
            const pComplete = (1 + realStats.successes) / (2 + realStats.successes + realStats.deadlocks);
            setStats(prev => ({
              ...prev,
              xp: realStats.xp,
              p_complete: pComplete,
              p_dispute: realStats.deadlocks > 0 ? realStats.deadlocks / (realStats.successes + realStats.deadlocks) : 0,
              p_deadlock: realStats.deadlocks > 0 ? realStats.deadlocks / (realStats.successes + realStats.deadlocks) : 0,
              transactions_completed: realStats.successes + realStats.deadlocks,
              successful_completions: realStats.successes,
              deadlock_count: realStats.deadlocks,
              in_snail_mode: (realStats.successes + realStats.deadlocks) >= 3 && pComplete < 0.5,
              tier: (realStats as any).citadel_tier || prev.tier,
            }));
          }
        } catch (e) { console.warn('[Profile] TownHall stats failed:', e); }
        // KASPA-AUTHORITATIVE: the same chain scan the Dashboard uses overrides TownHall/Arweave,
        // so the Bayesian card here always matches the Stats on the Dashboard.
        try {
          const pk = (await SecureStore.getItemAsync('kv_public_key')) || '';
          if (pk) {
            const scan = await require('./counterparty_scan').scanCounterparty(pk, require('./kv_net').KV_NET, 40);
            if (scan && !scan.error && Number(scan.total) > 0) {
              const s = Number(scan.settled || 0), d = Number(scan.deadlocked || 0);
              const pComplete = (1 + s) / (2 + s + d);
              setStats(prev => ({
                ...prev,
                p_complete: pComplete,
                p_dispute: s + d > 0 ? d / (s + d) : 0,
                p_deadlock: s + d > 0 ? d / (s + d) : 0,
                transactions_completed: s + d,
                successful_completions: s,
                deadlock_count: d,
                in_snail_mode: (s + d) >= 3 && pComplete < 0.5,
                risk_rating: pComplete >= 0.8 ? 'Low Risk' : pComplete >= 0.5 ? 'Medium Risk' : 'High Risk',
              }));
              console.log('[Profile] KASPA-AUTHORITATIVE stats:', s, 'settled,', d, 'deadlocked');
            }
          }
        } catch (e) { console.warn('[Profile] chain-scan stats failed:', e); }
      } catch (err) {
        console.error('[Profile] Load failed:', err);
      }
    };
    loadProfile();
  }, []);
  const [publicKey, setPublicKey] = useState('');

  const traitCount = stats.trait_count;
  const snailMode = isSnailMode(stats.xp, stats.p_complete, Number((stats as any).transactions_completed) || 0);
  const eliteMode = isEliteMode(stats.xp);

  const onRefresh = async () => {
    setRefreshing(true);
    // TODO: Fetch from Town Hall
    await new Promise(r => setTimeout(r, 1000));
    setRefreshing(false);
  };

  const handleExportSeed = async () => {
    try {
      // KV_SEED_AUTH: Face ID / fingerprint or the phone PIN/passcode. A not_enrolled /
      // passcode_not_set / not_available error lets the export through ONLY when the OS
      // reports the phone has no lock at all (getEnrolledLevelAsync() === 0), like BiometricGate.
      let _kvLvl: number | null = null;
      const _kvLevel = async () => {
        if (_kvLvl == null) { try { _kvLvl = await LocalAuthentication.getEnrolledLevelAsync(); } catch { _kvLvl = -1; } }
        return _kvLvl;
      };
      let _kvOk = false;
      const _kvHw = await LocalAuthentication.hasHardwareAsync().catch(() => false);
      const _kvEn = await LocalAuthentication.isEnrolledAsync().catch(() => false);
      if ((!_kvHw || !_kvEn) && (await _kvLevel()) === 0) _kvOk = true; // phone has no lock at all
      if (!_kvOk) {
        const authResult = await LocalAuthentication.authenticateAsync({
          promptMessage: 'Authenticate to view seed phrase',
          fallbackLabel: 'Use Passcode',
          disableDeviceFallback: false,
        });
        _kvOk = authResult.success
          || (/not_enrolled|not_available|passcode_not_set/.test(String((authResult as any).error || '')) && (await _kvLevel()) === 0);
      }
      if (!_kvOk) {
        Alert.alert('Authentication Required', 'Face ID or your phone passcode is required to export your seed phrase.');
        return;
      }

      const storedMnemonic = await SecureStore.getItemAsync('kv_mnemonic');
      const storedAddress = (await SecureStore.getItemAsync('kv_kaspa_address')) || (await SecureStore.getItemAsync('kaspa_address')) || (await SecureStore.getItemAsync('kv_wallet_address')); // KV_PROFILE_ADDR
      const storedPubKey = await SecureStore.getItemAsync('kv_public_key');

      if (!storedMnemonic) {
        Alert.alert('No Seed Found', 'No seed phrase stored on this device.');
        return;
      }
      // KV_KEY_CARDS: never display words that do not restore the LIVE wallet
      try {
        const { previewAddressFromMnemonic } = require('./wallet_registration_v2');
        const _net = (storedAddress || '').startsWith('kaspatest:') ? 'testnet-10' : 'mainnet';
        const _pv = await previewAddressFromMnemonic(storedMnemonic, _net);
        if (!_pv?.address || !storedAddress || _pv.address.split(':')[1] !== storedAddress.split(':')[1]) {
          Alert.alert('These Words Are Retired', 'The words on this phone do NOT restore this wallet (they derive a different address). Your backup is the QR Backup Cards - key cards. Showing retired words would only invite a mistake.');
          return;
        }
      } catch {}

      setMnemonic(storedMnemonic);
      setWalletAddress(storedAddress || '');
      setPublicKey(storedPubKey || '');
      setMnemonicModalVisible(true);
    } catch (err) {
      Alert.alert('Error', 'Failed to retrieve seed phrase.');
    }
  };

    const handleUploadAvatar = async () => {
    if (!avatarIdentity) { Alert.alert('No Avatar', 'Complete the Identity Ritual first.'); return; }
    setAvatarUploading(true);
    try {
      // uploadAvatarSVG stub
      const uploadAvatarSVG = async (p: any): Promise<{success:boolean;error?:string;svgTxId?:string|null}> => ({success:false,error:"Not wired",svgTxId:null});
      const result = await uploadAvatarSVG({
        paths: avatarIdentity.paths, hash: avatarIdentity.hash,
        race: avatarIdentity.race, gender: avatarIdentity.gender, network: 'testnet-10',
      });
      if (result.success) {
        setAvatarUploadTx(result.svgTxId || null);
        Alert.alert('Uploaded!', 'Avatar SVG + paths on Arweave.\nTX: ' + (result.svgTxId || '').slice(0, 20) + '...');
      } else { Alert.alert('Failed', result.error || 'Unknown error'); }
    } catch (e) { Alert.alert('Error', e instanceof Error ? e.message : 'Upload failed'); }
    finally { setAvatarUploading(false); }
  };

  return (
    <SafeAreaView style={styles.container}>
      <View style={StyleSheet.absoluteFill}>
        <ProceduralBackground
          avatar={{ race: avatar.race || 'human', class: avatar.class || 'Warrior', occupation: avatar.occupation || '', name: avatar.name || '' }}
          section={'dashboard'}
        />
        <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.3)' }]} />
      </View>
      
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#F59E0B" />
        }
      >
        {/* Back Button */}
        <TouchableOpacity
          onPress={() => navigation?.goBack?.()}
          style={{ flexDirection: "row", alignItems: "center", paddingVertical: 12, paddingHorizontal: 4 }}
        >
          <Text style={{ color: "#F59E0B", fontSize: 16 }}>{"< Back to Village"}</Text>
        </TouchableOpacity>

        {/* Header */}
        <View style={styles.header}>
          <Text style={styles.headerTitle}>My Profile</Text>
          <View style={styles.aptBadge}>
            <Text style={styles.aptText}>{aptNumber}</Text>
          </View>
        </View>

        {/* Status Banners */}
        {snailMode && <SnailModeBanner reason={stats.snail_mode_reason} />}
        {eliteMode && !snailMode && <EliteModeBanner />}

        {/* Streamer Mode */}
        <TouchableOpacity
          onPress={() => setStreamer(!__sm)}
          style={{ backgroundColor: __sm ? '#4c1d95' : '#1A1A1A', padding: 12, borderRadius: 8, marginBottom: 12, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', borderWidth: 1, borderColor: __sm ? '#a78bfa' : '#333' }}
        >
          <Text style={{ color: '#fff', fontSize: 14 }}>🎥 Streamer Mode</Text>
          <Text style={{ color: __sm ? '#a78bfa' : '#888', fontSize: 13, fontWeight: 'bold' }}>{__sm ? 'ON — balances hidden' : 'OFF'}</Text>
        </TouchableOpacity>

        {/* KV_PREVIEW (dev only, temporary - remove after the look is checked) */}
        {__DEV__ && (() => { const Rit = require('./expo_identity_ritual').default; const RNModal = require('react-native').Modal; return (
          <>
            <TouchableOpacity onPress={() => setKvPreviewOpen(true)} style={{ backgroundColor: '#2d2740', padding: 12, borderRadius: 8, marginBottom: 12, alignItems: 'center', borderWidth: 1, borderColor: '#5fc4b4' }}>
              <Text style={{ color: '#5fc4b4', fontSize: 14, fontWeight: 'bold' }}>👀 Preview onboarding look (dev)</Text>
            </TouchableOpacity>
            <RNModal visible={kvPreviewOpen} animationType="slide" onRequestClose={() => setKvPreviewOpen(false)}>
              {kvPreviewOpen ? <Rit kvPreview onComplete={() => setKvPreviewOpen(false)} /> : null}
            </RNModal>
          </>
        ); })()}

        {/* Avatar Viewer (hidden by default) */}
        <TouchableOpacity
          onPress={() => setShowAvatar(!showAvatar)}
          style={{ backgroundColor: '#1A1A1A', padding: 12, borderRadius: 8, marginBottom: 12, alignItems: 'center', borderWidth: 1, borderColor: '#333' }}
        >
          <Text style={{ color: '#D4AF37', fontSize: 14 }}>{showAvatar ? 'Hide Avatar' : 'Show Avatar'}</Text>
        </TouchableOpacity>
        {showAvatar && (
          <View style={{ backgroundColor: '#0A0A0A', borderRadius: 12, padding: 16, marginBottom: 12, alignItems: 'center', borderWidth: 1, borderColor: '#333' }}>
            {avatarIdentity ? (
              <>
                <StoredAvatarRenderer identity={avatarIdentity} size={200} fillColor='#1a1a2e' strokeColor='#D4AF37' />
                {(() => { const { KvPhakeskiCard } = require('./kv_painting'); return <KvPhakeskiCard paths={avatarIdentity.paths} seed={avatarIdentity.hash} colors={kvRecipeColors} />; })()}
              </>
            ) : (
              <Text style={{ color: '#888', fontSize: 12 }}>No avatar SVG stored yet</Text>
            )}
            <Text style={{ color: '#D4AF37', fontSize: 11, marginTop: 8 }}>Trait Count: {stats.trait_count}/6</Text>
          </View>
        )}

        {/* KAS Balance */}
        {(kasBalance > 0 || (allBal && allBal.free > 0)) && (() => {
          const other = allBal ? allBal.free : 0; // hidden-address coins
          const total = kasBalance + other;
          const k = (n: number) => (__sm ? STREAMER_BAL : n.toFixed(4) + ' KAS');
          const info = () => Alert.alert('Your money, explained',
            'All your money: everything you hold, in every address this wallet owns.\n\n' +
            'Main address: your public address, tied to your ID. Anyone can look up what is in it - keep only small amounts here.\n\n' +
            'Hidden addresses: where most of your money should live. They keep your key out of sight. (Coins locked in an agreement show on the Dashboard under Locked in deals.)\n\n' +
            'Both add up in one balance - you can spend from all of them.');
          return (
            <TouchableOpacity activeOpacity={0.8} onPress={info} style={{ backgroundColor: '#292524', borderRadius: 16, padding: 16, marginBottom: 16, borderWidth: 1, borderColor: '#44403C' }}>{/* KV_UI card */}
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <Text style={{ color: '#A8A29E', fontSize: 12 }}>All your money</Text>
                <Text style={{ color: '#D4AF37', fontSize: 12, fontWeight: '700' }}>What's this? ⓘ</Text>
              </View>
              <Text style={{ color: '#10B981', fontSize: 22, fontWeight: '800', marginTop: 2 }}>{k(total)}</Text>
              <View style={{ marginTop: 10, borderTopWidth: 1, borderTopColor: '#44403C', paddingTop: 8 }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 3 }}>
                  <Text style={{ color: '#A8A29E', fontSize: 13 }}>🌐 Main address (public)</Text>
                  <Text style={{ color: '#FFFFFF', fontSize: 13 }}>{k(kasBalance)}</Text>
                </View>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 3 }}>
                  <Text style={{ color: '#A8A29E', fontSize: 13 }}>🔒 Hidden addresses</Text>
                  <Text style={{ color: '#FFFFFF', fontSize: 13 }}>{k(other)}</Text>
                </View>
              </View>
              {!allBal ? <Text style={{ color: '#A8A29E', fontSize: 12, marginTop: 6 }}>Adding up your hidden addresses… pull down to refresh.</Text> : null}
            </TouchableOpacity>
          );
        })()}

        {/* KV_PROTECTION: every shield in one place */}
        {(() => { const { ProtectionCard } = require('./kv_protection'); return <ProtectionCard />; })()}
        {(() => { const { KvGuideModal } = require('./kv_guide'); return <KvGuideModal />; })()}
        {/* KV_RECLAIM */}

        {/* Security & Backup */}
        <View style={styles.securityCard}>
          <Text style={styles.cardTitle}>🔐 Backup & savings</Text>

          {/* KV_SAVINGS_UI: only the current options - hot wallet backup (pick one) + Savings vault */}
          <Text style={[styles.seedExportSub, { marginTop: rs(4), marginBottom: rs(6), fontWeight: '700' }]}>IF YOU LOSE THIS PHONE - pick at least one</Text>
          <TouchableOpacity
            style={styles.seedExportButton}
            onPress={() => onNavigateVaultBackup?.()}
          >
            <View style={{ flex: 1 }}>
              <Text style={styles.seedExportText}>🔐 QR backup cards (best)</Text>
              <Text style={styles.seedExportSub}>4 cards. Any 2 bring this wallet back. Keep them in different places.</Text>
            </View>
          </TouchableOpacity>
          {seedWordsOk && (
          <TouchableOpacity
            style={styles.seedExportButton}
            onPress={handleExportSeed}
          >
            <Text style={styles.seedExportIcon}>🗝️</Text>
            <View style={{ flex: 1 }}>
              <Text style={styles.seedExportText}>Seed words</Text>
              <Text style={styles.seedExportSub}>12 words. Write them on paper. Never take a photo.</Text>
            </View>
            <Text style={styles.seedExportArrow}>›</Text>
          </TouchableOpacity>
          )}
          {!seedWordsOk && (
            <Text style={[styles.seedExportSub, { marginBottom: rs(6) }]}>This wallet has no seed words - the QR backup cards above are its backup. Your money seed card (Receive → Money seed) is a separate backup.</Text>
          )}
          <TouchableOpacity
            style={styles.seedExportButton}
            onPress={() => onNavigateVaultRestore?.()}
          >
            <View style={{ flex: 1 }}>
              <Text style={styles.seedExportText}>♻️ Bring a wallet back</Text>
              <Text style={styles.seedExportSub}>Scan any 2 of your backup cards.</Text>
            </View>
          </TouchableOpacity>

          <Text style={[styles.seedExportSub, { marginTop: rs(12), marginBottom: rs(6), fontWeight: '700' }]}>PUT MONEY AWAY</Text>
          <TouchableOpacity
            style={styles.seedExportButton}
            onPress={() => onNavigateSavings?.()}
          >
            <View style={{ flex: 1 }}>
              <Text style={styles.seedExportText}>🧾 Savings Vault</Text>
              <Text style={styles.seedExportSub}>Print KAS onto QR slips to keep it off your phone. Scan a slip to spend it again.</Text>
              {(() => { const { KvSavingsTally } = require('./SavingsQRScreen'); return <KvSavingsTally style={{ marginTop: rs(6) }} />; })()}
            </View>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.seedExportButton}
            onPress={() => onNavigateCashNote?.()}
          >
            <View style={{ flex: 1 }}>
              <Text style={styles.seedExportText}>{'\uD83D\uDCC4 Paper Wallet'}</Text>
              <Text style={styles.seedExportSub}>Print KAS on paper to keep or give. Whoever holds the paper can spend it. You can also check or claim one you were given.</Text>
            </View>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.seedExportButton}
            onPress={() => Alert.alert('2-of-2 Cold Wallet (FROST)', 'Two phones, one wallet: every send needs BOTH phones (FROST 2-of-2), passing QR codes between them. It has its own receive address and can send to anyone. Keep the second phone offline in airplane mode to make it truly cold.\n\nTo set it up or use it: go to the Dashboard home screen and press the FROST button in the lower right corner.', [
              { text: 'Close', style: 'cancel' },
              { text: 'Go to Dashboard', onPress: () => navigation?.goBack?.() },
            ])}
          >
            <View style={{ flex: 1 }}>
              <Text style={styles.seedExportText}>🧊 Two-phone wallet (cold)</Text>
              <Text style={styles.seedExportSub}>Both phones must say yes to send. Set up: Dashboard → FROST button (bottom right).</Text>
            </View>
          </TouchableOpacity>
          {hasOldVault ? (
            <TouchableOpacity
              style={styles.seedExportButton}
              onPress={() => Alert.alert('Old vault', 'Card vaults are retired. Your old vault still works: send from it on the Send screen (Send From: Vault), or open Savings Vault to move a card + paper vault to your hot wallet.', [
                { text: 'Close', style: 'cancel' },
                { text: 'Go Cold (remove its key)', onPress: async () => { const r = await vaultGoCold(); Alert.alert(r.success ? 'Vault is now cold' : 'Go Cold', r.success ? 'The old vault key was removed from this phone. Its cards are now the only way to spend it.' : (r.error || 'Failed')); } },
              ])}
            >
              <View style={{ flex: 1 }}>
                <Text style={styles.seedExportText}>Old vault (cards)</Text>
                <Text style={styles.seedExportSub}>Retired vault type - tools to empty it or keep it cold</Text>
              </View>
            </TouchableOpacity>
          ) : null}

          {/* Hardware Attestation — Serial Bind */}
          <View style={{ marginTop: rs(8), backgroundColor: '#1C1917', borderRadius: rs(12), padding: rs(14) }}>
            <Text style={{ color: '#FFFFFF', fontSize: rs(14), fontWeight: '700', marginBottom: rs(4) }}>🔒 Tie this wallet to this phone</Text>
            <Text style={{ color: '#AAA', fontSize: rs(11), lineHeight: rs(16), marginBottom: rs(8) }}>
              Proves this wallet lives on this phone. Only a scrambled code of the serial number is kept - never the number itself.
            </Text>
            {serialHashed ? (
              <>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Text style={{ color: '#4CAF50', fontSize: rs(13), fontWeight: '600' }}>✓ Tied to this phone</Text>
                <Text style={{ color: '#666', fontSize: rs(10) }}>{existingSerialHash?.slice(0, 12)}...</Text>
              </View>


              </>
            ) : (
              <>
                <Text style={{ color: '#888', fontSize: rs(10), marginBottom: rs(6) }}>Settings → About → Serial Number → Copy → Paste below</Text>
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <TextInput
                    style={{ flex: 1, backgroundColor: '#0A0A14', borderRadius: 8, padding: rs(10), color: '#FFF', fontSize: rs(14), fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace', borderWidth: 1, borderColor: '#333' }}
                    placeholder="Paste serial..."
                    placeholderTextColor="#555"
                    value={serialInput}
                    onChangeText={setSerialInput}
                    autoCapitalize="characters"
                  />
                  {serialInput.length >= 5 && (
                    <TouchableOpacity
                      style={{ backgroundColor: '#D4AF37', borderRadius: 12, paddingHorizontal: rs(14), minHeight: 44, justifyContent: 'center' }}
                      onPress={async () => {
                        try {
                          const hash = await storeSerialHash(serialInput);
                          setSerialHashed(true);
                          setExistingSerialHash(hash);
                          // Inscribe serial hash to Arweave (permanent)
                          try {
                            const pubkey = await SecureStore.getItemAsync('kv_public_key') || '';
                            const deviceHash = await getDeviceHash();
                            const apt = aptNumber;
                            await uploadToTurbo(JSON.stringify({ serialHash: hash, deviceHash, apt, timestamp: Date.now() }), [
                              { name: 'KV-Type', value: 'device-attestation' },
                              { name: 'KV-Pubkey', value: pubkey },
                              { name: 'KV-Apt', value: apt.replace('APT-','') },
                              { name: 'KV-DeviceHash', value: deviceHash || '' },
                              { name: 'KV-SerialHash', value: hash },
                              { name: 'KV-Platform', value: Platform.OS },
                            ]);
                            console.log('[Serial] Inscribed to Arweave');
                          } catch (e) { console.warn('[Serial] Arweave inscription failed (non-fatal):', e); }
                          Alert.alert('\u2705 Hardware Bound', 'Serial hash stored and inscribed to Arweave. Raw serial was NOT saved.');
                        } catch (e) { Alert.alert('Error', e instanceof Error ? e.message : 'Failed'); }
                      }}
                    >
                      <Text style={{ color: '#FFF', fontSize: rs(13), fontWeight: 'bold' }}>Bind</Text>
                    </TouchableOpacity>
                  )}
                </View>
              </>
            )}
          </View>
        </View>

        {/* KV_PROFILE_UI: identity tools, then your record */}
        <Text style={{ color: '#888', fontSize: 12, fontWeight: '700', marginHorizontal: 4, marginTop: 8, marginBottom: 6 }}>{'IDENTITY TOOLS (ADVANCED)'}</Text>
        <MyPledgesCard hidden={__sm} />
        <RetirePledgeCard />
        <IdentityToolsCard />
        <Text style={{ color: '#888', fontSize: 12, fontWeight: '700', marginHorizontal: 4, marginTop: 8, marginBottom: 6 }}>{'YOUR RECORD'}</Text>
        {/* XP Progress */}
        <XpProgressBar xp={stats.xp} />

        {/* Bayesian Trust */}
        <BayesianCard stats={stats} />

        {/* Quick Stats */}
        <StatsGrid stats={stats} />

        {/* Citadel Status */}
        <CitadelStatus traitCount={traitCount} />

        {/* Avatar Traits */}
        {/* Avatar traits hidden - quiz answers */}

        {/* Quick Actions */}
        <View style={styles.actionsCard}>
          <Text style={styles.cardTitle}>⚡ More</Text>
          
          <TouchableOpacity 
            style={styles.actionButton}
            onPress={() => onNavigateEntertainment?.()}
          >
            <Text style={styles.actionIcon}>🎮</Text>
            <Text style={styles.actionText}>Entertainment Center</Text>
          </TouchableOpacity>
          
          <TouchableOpacity 
            style={styles.actionButton}
            onPress={() => onNavigateBookshelf?.()}
          >
            <Text style={styles.actionIcon}>📚</Text>
            <Text style={styles.actionText}>My Book Shelf</Text>
          </TouchableOpacity>
          
          <TouchableOpacity 
            style={styles.actionButton}
            onPress={() => onNavigateTownHall?.()}
          >
            <Text style={styles.actionIcon}>🏛️</Text>
            <Text style={styles.actionText}>Town Hall Stats</Text>
          </TouchableOpacity>
        </View>

        {/* Footer Spacing */}
        <View style={{ height: rs(100) }} />
      </ScrollView>

      {/* Mnemonic Export Modal */}
      <MnemonicExportModal
        visible={mnemonicModalVisible}
        mnemonic={mnemonic}
        onClose={() => {
          setMnemonicModalVisible(false);
          setMnemonic('');
        }}
        walletAddress={walletAddress}
        publicKey={publicKey}
      />
    </SafeAreaView>
  );
};

// ============================================================================
// STYLES
// ============================================================================

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#1C1917',
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    padding: rs(16),
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: rs(16),
  },
  headerTitle: {
    fontSize: rs(22),
    fontWeight: '900',
    color: '#FFFFFF',
  },
  aptBadge: {
    backgroundColor: '#F59E0B',
    paddingHorizontal: rs(12),
    paddingVertical: rs(6),
    borderRadius: rs(12),
  },
  aptText: {
    fontSize: rs(12),
    fontWeight: '800',
    color: '#1C1917',
  },

  // XP Progress
  xpContainer: {
    backgroundColor: '#292524',
    borderRadius: rs(16),
    padding: rs(16),
    marginBottom: rs(16),
    borderWidth: 1,
    borderColor: '#44403C',
  },
  xpHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: rs(8),
  },
  xpTierText: {
    fontSize: rs(18),
    fontWeight: '900',
  },
  xpText: {
    fontSize: rs(18),
    fontWeight: '900',
    color: '#FFFFFF',
  },
  xpBarBg: {
    height: rs(8),
    backgroundColor: '#44403C',
    borderRadius: rs(4),
    overflow: 'hidden',
  },
  xpBarFill: {
    height: '100%',
    borderRadius: rs(4),
  },
  xpNextText: {
    fontSize: rs(11),
    color: '#A8A29E',
    marginTop: rs(6),
    textAlign: 'right',
  },

  // Bayesian Card
  bayesianCard: {
    backgroundColor: '#292524',
    borderRadius: rs(16),
    padding: rs(16),
    marginBottom: rs(16),
    borderWidth: 1,
    borderColor: '#44403C',
  },
  cardTitle: {
    fontSize: rs(17),
    fontWeight: '900',
    color: '#FFFFFF',
    marginBottom: rs(4),
  },
  bayesianSubtitle: {
    fontSize: rs(12),
    color: '#A8A29E',
    marginBottom: rs(12),
    textTransform: 'uppercase',
  },
  bayesianGrid: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: rs(12),
  },
  bayesianStat: {
    alignItems: 'center',
    flex: 1,
  },
  bayesianValue: {
    fontSize: rs(20),
    fontWeight: '900',
    color: '#10B981',
  },
  bayesianLabel: {
    fontSize: rs(10),
    color: '#A8A29E',
    marginTop: rs(2),
  },
  bayesianBar: {
    height: rs(6),
    flexDirection: 'row',
    borderRadius: rs(3),
    overflow: 'hidden',
    marginBottom: rs(8),
  },
  bayesianSegment: {
    height: '100%',
  },
  bayesianFooter: {
    fontSize: rs(10),
    color: '#78716C',
    textAlign: 'center',
  },

  // Stats Grid
  statsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginBottom: rs(16),
    gap: rs(8),
  },
  statBox: {
    flex: 1,
    minWidth: '45%',
    backgroundColor: '#292524',
    borderRadius: rs(12),
    padding: rs(12),
    alignItems: 'center',
  },
  statValue: {
    fontSize: rs(24),
    fontWeight: '900',
    color: '#FFFFFF',
  },
  statLabel: {
    fontSize: rs(10),
    color: '#A8A29E',
    marginTop: rs(2),
  },

  // Citadel Card
  citadelCard: {
    backgroundColor: '#292524',
    borderRadius: rs(16),
    padding: rs(16),
    marginBottom: rs(16),
    borderWidth: 1,
    borderColor: '#44403C',
  },
  citadelRow: {
    flexDirection: 'row',
    gap: rs(12),
    marginTop: rs(12),
  },
  citadelBadge: {
    flex: 1,
    backgroundColor: '#1C1917',
    borderRadius: rs(12),
    padding: rs(12),
    alignItems: 'center',
    opacity: 0.5,
  },
  citadelActive: {
    opacity: 1,
    borderWidth: 2,
    borderColor: '#10B981',
  },
  citadelIcon: {
    fontSize: rs(24),
    marginBottom: rs(4),
  },
  citadelText: {
    fontSize: rs(14),
    fontWeight: '700',
    color: '#FFFFFF',
  },
  citadelReq: {
    fontSize: rs(10),
    color: '#A8A29E',
    marginTop: rs(2),
  },
  citadelHint: {
    fontSize: rs(11),
    color: '#F59E0B',
    marginTop: rs(12),
    textAlign: 'center',
  },

  // Avatar Traits
  traitsCard: {
    backgroundColor: '#292524',
    borderRadius: rs(16),
    padding: rs(16),
    marginBottom: rs(16),
    borderWidth: 1,
    borderColor: '#44403C',
  },
  traitRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: rs(8),
    borderBottomWidth: 1,
    borderBottomColor: '#44403C',
  },
  traitLabel: {
    fontSize: rs(12),
    color: '#A8A29E',
  },
  traitValue: {
    fontSize: rs(12),
    fontWeight: '600',
    color: '#FFFFFF',
    maxWidth: '60%',
    textAlign: 'right',
  },
  editButton: {
    backgroundColor: '#F59E0B',
    borderRadius: rs(8),
    padding: rs(12),
    alignItems: 'center',
    marginTop: rs(12),
  },
  editButtonText: {
    fontSize: rs(14),
    fontWeight: '700',
    color: '#1C1917',
  },

  // Status Banners
  snailBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#7F1D1D',
    borderRadius: rs(12),
    padding: rs(12),
    marginBottom: rs(16),
    gap: rs(12),
  },
  snailIcon: {
    fontSize: rs(28),
  },
  snailTitle: {
    fontSize: rs(12),
    fontWeight: '900',
    color: '#FCA5A5',
  },
  snailText: {
    fontSize: rs(10),
    color: '#FECACA',
  },
  eliteBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#5B21B6',
    borderRadius: rs(12),
    padding: rs(12),
    marginBottom: rs(16),
    gap: rs(12),
  },
  eliteIcon: {
    fontSize: rs(28),
  },
  eliteTitle: {
    fontSize: rs(12),
    fontWeight: '900',
    color: '#C4B5FD',
  },
  eliteText: {
    fontSize: rs(10),
    color: '#DDD6FE',
  },

  // Security & Backup Card
  securityCard: {
    backgroundColor: '#292524',
    borderRadius: rs(16),
    padding: rs(16),
    marginBottom: rs(16),
    borderWidth: 1,
    borderColor: '#44403C',
  },
  seedExportButton: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#1C1917',
    borderRadius: rs(12),
    padding: rs(14),
    marginTop: rs(8),
    gap: rs(12),
  },
  seedExportIcon: {
    fontSize: rs(24),
  },
  seedExportText: {
    fontSize: rs(14),
    fontWeight: '700',
    color: '#FFFFFF',
  },
  seedExportSub: {
    fontSize: rs(12),
    color: '#A8A29E',
    marginTop: rs(2),
  },
  seedExportArrow: {
    fontSize: rs(24),
    color: '#78716C',
    fontWeight: '300',
  },

  // Actions Card
  actionsCard: {
    backgroundColor: '#292524',
    borderRadius: rs(16),
    padding: rs(16),
    marginBottom: rs(16),
    borderWidth: 1,
    borderColor: '#44403C',
  },
  actionButton: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#1C1917',
    borderRadius: rs(12),
    padding: rs(14),
    marginTop: rs(8),
    gap: rs(12),
  },
  actionIcon: {
    fontSize: rs(20),
  },
  actionText: {
    fontSize: rs(15),
    fontWeight: '700',
    color: '#FFFFFF',
  },
});

export default ProfileScreen;