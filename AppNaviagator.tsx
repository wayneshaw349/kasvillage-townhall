// ============================================================================
// KASVILLAGE EXPO - APP NAVIGATOR (Root)
// ============================================================================
// Return Auth Flow: Biometric → 1 Quiz Question → Dashboard
// New User Flow: IdentityRitual (includes 5-question quiz at end)
// ============================================================================

import { onUtxoRefresh } from './wallet_merkle_archive';
import { uploadToIrys } from './arweave_upload';
import React, { useState, useEffect, useCallback, useRef } from 'react';
import { registerPushToken, setupNotificationHandlers, inscribePushToken } from './push_notifications';
import {
  View,
  StyleSheet,
  ActivityIndicator,
  Text,
  Dimensions,
  TouchableOpacity,
  ScrollView,
  Alert,
  TextInput,
  AppState,
} from 'react-native';
import * as SecureStore from 'expo-secure-store';
import * as LocalAuthentication from 'expo-local-authentication';

import { IdentityRitual, getReturnAuthQuestion, verifyReturnAuth } from './expo_identity_ritual';
import type { AvatarRecipe, QuizQuestion, ColorMix } from './expo_identity_ritual';
import { Dashboard } from './Dashboard';
import { SendKAS } from './SendKAS';
import { ReceiveScreen } from './ReceiveScreen';
import IOUBalanceSheetModal from './IOUBalanceSheetShare';
import { PhoneProofScreen } from './PhoneProofScreen';
import { SnailModeScreen } from './SnailModeScreen';
import { computeTrust, snailGateRemaining, snailMarkPassed } from './snail_rule'; // KV_SNAIL_RULE
import { DisclaimerGate, KV_DISCLAIMER_KEY } from './DisclaimerGate'; // KV_DISCLAIMER
import { TownHallScreen } from './TownHallScreen';
import { TransactionHistory } from './TransactionHistory';
import VillageMailbox from './VillageMailbox';
import { Workspace } from './Workspace';
import { useBluetoothPay, PayablePeer } from './bluetooth_p2p';
import { sendKASWithHybridSig } from './kasvillage_cold_wallet';
import { EntertainmentCenter } from './EntertainmentCenter';
import { ProfileScreen } from './ProfileScreen';
import { QRPayNearby } from './QRPayNearby';
import TradeFiScreen from './TradeFiScreen';
import { NeighborAgreement } from './NeighborAgreement';
import { VaultBackupScreen } from './VaultBackupScreen';
import { VaultRecoveryScreen } from './VaultRecoveryScreen';
import { GenerateVaultScreen } from './GenerateVaultScreen';
import { SavingsQRScreen } from './SavingsQRScreen'; // KV_SAVINGS_QR
import { CashNoteScreen } from './CashNoteScreen'; // KV_CASH_NOTE
import { VaultSetupScreen, loadFrostVault } from './VaultSetupScreen';
import { VaultQRSignScreen } from './VaultQRSignScreen';
import { VaultCosignScreen } from './VaultCosignScreen';
import type { VaultInfo } from './frost_qr_signer';
import { createIdentityBoundBackup } from './vault_generator';
import {
  getUserStats,
  isInSnailMode,
  getCreationDelayMs,
  restoreWalletFromMnemonic,
} from './wallet_registration_v2';
import { startPriceFeed, subscribeToPriceUpdates, getKasPrice } from './kas_price_feed';
import { getBalance as getKaspaBalance, setNetwork } from './kaspa_unified';
import { getDeviceHash, getSerialHash } from './device_attestation';
import { NodeRegisterScreen } from './NodeRegisterScreen';

// ============================================================================
// TYPES
// ============================================================================

type AppScreen =
  | 'welcome'
  | 'booting'
  | 'onboarding'
  | 'biometric_gate'
  | 'kv_locked'
  | 'quiz_gate'
  | 'dashboard'
  | 'send_kas'
  | 'receive_kas'
  | 'phone_proof'
  | 'balance_sheet'
  | 'snail_mode'
  | 'kaspa_test'
  | 'town_hall'
  | 'node_register'
  | 'mailbox'
  | 'workspace'
  | 'entertainment'
  | 'profile'
  | 'neighbor_agreement'
  | 'tx_history'
  | 'bathroom'
  | 'pay_nearby'
  | 'vault_backup'
  | 'vault_recovery'
  | 'generate_vault'
  | 'vault_setup'
  | 'vault_sign'
  | 'vault_cosign'
  | 'savings_qr' // KV_SAVINGS_QR
  | 'cash_note'; // KV_CASH_NOTE

interface SessionUser {
  apartment: string;
  xp: number;
  pubkey?: string;
  publicKey?: string;
  name?: string;
}

// ============================================================================
// STORE KEYS
// ============================================================================

const STORE_KEYS = {
  PRIVATE_KEY: 'kasvillage_private_key',
  PUBLIC_KEY:  'public_key',
  APT_ALIAS:   'apt_alias',
  IDENTITY:    'kv_citadel_identity',
  AVATAR_RECIPE: 'kv_avatar_recipe',
  COLOR_MIX_HISTORY: 'kv_color_mix_history',
};

// ============================================================================
// STYLES
// ============================================================================

const { width: W, height: H } = Dimensions.get('window');

const styles = StyleSheet.create({
  loading: {
    flex: 1,
    backgroundColor: '#0a0a0a',
    alignItems: 'center',
    justifyContent: 'center',
  },
  loadingLogo: {
    fontSize: W * 0.18,
  },
  loadingTitle: {
    fontSize: 28,
    fontWeight: '900',
    color: '#49EACB',
    letterSpacing: 2,
    marginTop: 12,
  },
  // Quiz Gate styles
  quizGateContainer: {
    flex: 1,
    backgroundColor: '#1A1512',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  quizGateTitle: {
    fontSize: 24,
    fontWeight: 'bold',
    color: '#D4AF37',
    textAlign: 'center',
    marginBottom: 8,
  },
  quizGateSubtitle: {
    fontSize: 14,
    color: '#A89070',
    textAlign: 'center',
    marginBottom: 24,
  },
  quizCard: {
    backgroundColor: '#2A2520',
    borderRadius: 16,
    padding: 24,
    width: '100%',
    maxWidth: 400,
    borderWidth: 2,
    borderColor: '#D4AF37',
  },
  quizQuestion: {
    fontSize: 18,
    fontWeight: '600',
    color: '#FFF',
    textAlign: 'center',
    marginBottom: 20,
    lineHeight: 26,
  },
  optionsContainer: {
    gap: 12,
  },
  optionButton: {
    backgroundColor: '#3D3530',
    borderRadius: 12,
    padding: 16,
    borderWidth: 2,
    borderColor: '#4A4035',
  },
  optionButtonSelected: {
    borderColor: '#D4AF37',
    backgroundColor: '#4A4035',
  },
  optionText: {
    fontSize: 16,
    color: '#FFF',
    textAlign: 'center',
  },
  colorOptionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
    justifyContent: 'center',
  },
  colorSwatch: {
    width: 50,
    height: 50,
    borderRadius: 8,
    borderWidth: 3,
    borderColor: 'transparent',
  },
  colorSwatchSelected: {
    borderColor: '#D4AF37',
  },
  submitButton: {
    backgroundColor: '#D4AF37',
    borderRadius: 12,
    padding: 16,
    marginTop: 20,
  },
  submitButtonDisabled: {
    backgroundColor: '#4A4035',
  },
  submitButtonText: {
    fontSize: 16,
    fontWeight: 'bold',
    color: '#1A1512',
    textAlign: 'center',
  },
  feedbackCorrect: {
    backgroundColor: '#1B4332',
    borderRadius: 12,
    padding: 16,
    marginTop: 16,
  },
  feedbackWrong: {
    backgroundColor: '#4A1515',
    borderRadius: 12,
    padding: 16,
    marginTop: 16,
  },
  feedbackText: {
    fontSize: 16,
    fontWeight: 'bold',
    color: '#FFF',
    textAlign: 'center',
  },
  lockoutContainer: {
    flex: 1,
    backgroundColor: '#1A1512',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  lockoutTitle: {
    fontSize: 24,
    fontWeight: 'bold',
    color: '#FF4444',
    marginBottom: 16,
  },
  lockoutText: {
    fontSize: 16,
    color: '#A89070',
    textAlign: 'center',
    lineHeight: 24,
  },
});

// ============================================================================
// LOADING SCREEN
// ============================================================================

const LoadingScreen: React.FC = () => (
  <View style={styles.loading}>
    <Text style={styles.loadingLogo}>🏘️</Text>
    <Text style={styles.loadingTitle}>Da Village</Text>
    <ActivityIndicator size="large" color="#49EACB" style={{ marginTop: 24 }} />
  </View>
);

// ============================================================================
// BIOMETRIC GATE
// ============================================================================

// KV_WALLET_KEYS: every SecureStore slot that holds main-wallet key material
const KV_WALLET_KEY_SLOTS = ['kv_private_key', 'kv_mnemonic', 'kv_l1_privkey_enc', 'kasvillage_private_key', 'kv_l1_privkey'];
async function kvWalletKeysExist(): Promise<boolean> {
  for (const k of KV_WALLET_KEY_SLOTS) {
    try { if (await SecureStore.getItemAsync(k)) return true; } catch { return true; } // unreadable store -> fail closed
  }
  return false;
}

// KV_QUIZ_SESSION: set on a passed Sentry quiz; the identity ritual requires it (10 min)
// before it may overwrite kv_avatar_recipe or reuse an existing wallet.
const KV_QUIZ_WINDOW_MS = 10 * 60_000;
function kvMarkQuizPassed() { (globalThis as any).__kvQuizPassedAt = Date.now(); }
function kvQuizPassedRecently(): boolean {
  const t = Number((globalThis as any).__kvQuizPassedAt || 0);
  return t > 0 && Date.now() - t >= 0 && Date.now() - t < KV_QUIZ_WINDOW_MS;
}

// KV_DEVICE_AUTH: Face ID / fingerprint or the phone PIN/passcode. An unsupported /
// not-enrolled answer only lets the user through when the OS reports the phone has
// no lock at all (getEnrolledLevelAsync() === 0) — a PIN-only phone must still enter its PIN.
async function kvDeviceAuth(promptMessage: string): Promise<boolean> {
  let lvl: number | null = null;
  const level = async () => {
    if (lvl == null) { try { lvl = await LocalAuthentication.getEnrolledLevelAsync(); } catch { lvl = -1; } }
    return lvl;
  };
  try {
    const hasHardware = await LocalAuthentication.hasHardwareAsync();
    const isEnrolled  = await LocalAuthentication.isEnrolledAsync();
    if ((!hasHardware || !isEnrolled) && (await level()) === 0) return true; // phone has no lock at all - nothing to ask
    const result = await LocalAuthentication.authenticateAsync({
      promptMessage,
      fallbackLabel:         'Use Passcode',
      cancelLabel:           'Cancel',
      disableDeviceFallback: false,
    });
    if (result.success) return true;
    /* KV_GATE_NOTSUP */
    if (/not_enrolled|not_available|passcode_not_set/.test(String((result as any).error || '')) && (await level()) === 0) return true;
    return false;
  } catch {
    return false; /* KV_GATE_FAILCLOSED */
  }
}

const BiometricGate: React.FC<{ onSuccess: () => void; onFail: () => void }> = ({
  onSuccess,
  onFail,
}) => {
  useEffect(() => {
    (async () => {
      /* KV_GATE_PASSCODE: no Face ID -> still ask the phone passcode */
      (await kvDeviceAuth('Verify your identity to enter Da Village')) ? onSuccess() : onFail();
    })();
  }, [onSuccess, onFail]);

  return <LoadingScreen />;
};

// ============================================================================
// QUIZ GATE - 1 Question from 50-Question Bank
// ============================================================================

interface QuizGateProps {
  onSuccess: () => void;
  onFail: () => void;
}

const QuizGate: React.FC<QuizGateProps> = ({ onSuccess, onFail }) => {
  const [question, setQuestion] = useState<QuizQuestion | null>(null);
  const [selectedAnswer, setSelectedAnswer] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<'correct' | 'wrong' | null>(null);
  const [attempts, setAttempts] = useState(0);
  const [loading, setLoading] = useState(true);
  const [lockout, setLockout] = useState(false);
  const [lockoutRemaining, setLockoutRemaining] = useState(0);
  
  const MAX_ATTEMPTS = 3;
  const LOCKOUT_KEY = 'kv_quiz_lockout';
  const FAIL_COUNT_KEY = 'kv_quiz_fail_count';
  const ATTEMPTS_KEY = 'kv_quiz_attempts'; // KV_QUIZ_PERSIST: survives app kill
  const lockoutTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  
  // Check for active lockout on mount
  useEffect(() => {
    checkLockout();
    return () => { if (lockoutTimerRef.current) { clearInterval(lockoutTimerRef.current); lockoutTimerRef.current = null; } }; // KV_LOCKOUT_TIMER_CLEANUP
  }, []);

  
  
  const checkLockout = async () => {
    try {
      const lockoutUntilStr = await SecureStore.getItemAsync(LOCKOUT_KEY);
      const failCountStr = await SecureStore.getItemAsync(FAIL_COUNT_KEY);
      try { // KV_QUIZ_PERSIST: restore in-progress miss count
        const a = parseInt((await SecureStore.getItemAsync(ATTEMPTS_KEY)) || '0', 10);
        if (a > 0 && Number.isFinite(a)) setAttempts(a);
      } catch {}
      
      if (lockoutUntilStr) {
        const lockoutUntil = parseInt(lockoutUntilStr, 10);
        const now = Date.now();
        if (now < lockoutUntil) {
          // Still locked out
          setLockout(true);
          setLoading(false);
          const remaining = Math.ceil((lockoutUntil - now) / 1000);
          setLockoutRemaining(remaining);
          
          // Countdown timer
          if (lockoutTimerRef.current) clearInterval(lockoutTimerRef.current);
          const interval = setInterval(() => {
            const left = Math.ceil((lockoutUntil - Date.now()) / 1000);
            if (left <= 0) {
              clearInterval(interval);
              lockoutTimerRef.current = null;
              setLockout(false);
              setLockoutRemaining(0);
              setAttempts(0);
              SecureStore.deleteItemAsync(ATTEMPTS_KEY).catch(() => {});
              loadQuestion();
            } else {
              setLockoutRemaining(left);
            }
          }, 1000);
          lockoutTimerRef.current = interval;
          return;
        }
        // Lockout expired, clear it
        await SecureStore.deleteItemAsync(LOCKOUT_KEY);
      }
      
      loadQuestion();
    } catch {
      loadQuestion();
    }
  };
  
  // Exponential backoff: 30s, 2min, 10min, 1hr, 24hr
  const getLockoutDurationMs = async (): Promise<number> => {
    const failCountStr = await SecureStore.getItemAsync(FAIL_COUNT_KEY);
    const failCount = failCountStr ? parseInt(failCountStr, 10) : 0;
    const durations = [30_000, 120_000, 600_000, 3600_000, 86400_000];
    return durations[Math.min(failCount, durations.length - 1)];
  };
  
  const recordFailedSession = async () => {
    const failCountStr = await SecureStore.getItemAsync(FAIL_COUNT_KEY);
    const failCount = (failCountStr ? parseInt(failCountStr, 10) : 0) + 1;
    await SecureStore.setItemAsync(FAIL_COUNT_KEY, failCount.toString());
    
    const lockoutMs = await getLockoutDurationMs();
    const lockoutUntil = Date.now() + lockoutMs;
    await SecureStore.setItemAsync(LOCKOUT_KEY, lockoutUntil.toString());
    await SecureStore.deleteItemAsync(ATTEMPTS_KEY).catch(() => {});
    
    return lockoutMs;
  };
  
  const clearFailCount = async () => {
    await SecureStore.deleteItemAsync(FAIL_COUNT_KEY);
    await SecureStore.deleteItemAsync(LOCKOUT_KEY);
    await SecureStore.deleteItemAsync(ATTEMPTS_KEY).catch(() => {});
  };
  
  const loadQuestion = async () => {
    try {
      // Load stored avatar recipe and color mix history
      const recipeStr = await SecureStore.getItemAsync(STORE_KEYS.AVATAR_RECIPE);
      const mixHistoryStr = await SecureStore.getItemAsync(STORE_KEYS.COLOR_MIX_HISTORY);
      
      if (!recipeStr) {
        // No stored recipe, skip quiz
        onSuccess();
        return;
      }
      
      // KV_QUIZ_PARSE_SAFE: this gate only runs after BiometricGate succeeded this session,
      // so a missing/corrupt recipe skips the quiz (fail-open is bounded by that biometric pass)
      // rather than locking the owner out of their own wallet. Parse errors never crash.
      let recipe: AvatarRecipe | null = null;
      try { recipe = JSON.parse(recipeStr); } catch { recipe = null; }
      if (!recipe) { onSuccess(); return; }
      let colorMixHistory: ColorMix[] = [];
      try { colorMixHistory = mixHistoryStr ? JSON.parse(mixHistoryStr) : []; } catch { colorMixHistory = []; }
      
      // Get a random question from the 50-question bank
      const q = getReturnAuthQuestion(recipe, colorMixHistory);
      
      if (!q) {
        // No questions available, skip quiz
        onSuccess();
        return;
      }
      
      setQuestion(q);
      setLoading(false);
      
    } catch (err) {
      console.error('[QuizGate] Failed to load question:', err);
      onSuccess(); // Fail open if we can't load
    }
  };
  
  const handleSubmit = async () => {
    if (!question || !selectedAnswer) return;
    
    const isCorrect = verifyReturnAuth(question, selectedAnswer);
    
    if (isCorrect) {
      setFeedback('correct');
      await clearFailCount(); // Reset fail counter on success
      setTimeout(() => {
        onSuccess();
      }, 1000);
    } else {
      setFeedback('wrong');
      let prior = attempts;
      try { prior = Math.max(prior, parseInt((await SecureStore.getItemAsync(ATTEMPTS_KEY)) || '0', 10) || 0); } catch {}
      const newAttempts = prior + 1;
      setAttempts(newAttempts);
      try { await SecureStore.setItemAsync(ATTEMPTS_KEY, String(newAttempts)); } catch {} // KV_QUIZ_PERSIST: every miss
      
      if (newAttempts >= MAX_ATTEMPTS) {
        const lockoutMs = await recordFailedSession();
        const lockoutSecs = Math.ceil(lockoutMs / 1000);
        setLockoutRemaining(lockoutSecs);
        setTimeout(() => {
          setLockout(true);
        }, 1500);
      } else {
        setTimeout(() => {
          setFeedback(null);
          setSelectedAnswer(null);
          // Load a new question for retry
          loadQuestion();
        }, 1500);
      }
    }
  };
  
  if (lockout) {
    const formatTime = (secs: number): string => {
      if (secs >= 3600) return `${Math.floor(secs / 3600)}h ${Math.floor((secs % 3600) / 60)}m`;
      if (secs >= 60) return `${Math.floor(secs / 60)}m ${secs % 60}s`;
      return `${secs}s`;
    };
    
    return (
      <View style={styles.lockoutContainer}>
        <Text style={styles.lockoutTitle}>⚔️ Access Denied</Text>
        <Text style={styles.lockoutText}>
          Too many failed attempts.{'\n\n'}
          {lockoutRemaining > 0 
            ? `Try again in ${formatTime(lockoutRemaining)}`
            : 'Loading...'
          }
          {'\n\n'}
          If you've forgotten your avatar details,{'\n'}
          you may need to recover using your{'\n'}
          12-word recovery phrase.
        </Text>
        <TouchableOpacity 
          style={[styles.submitButton, { marginTop: 24 }]}
          onPress={onFail}
        >
          <Text style={styles.submitButtonText}>Go to Recovery</Text>
        </TouchableOpacity>
      </View>
    );
  }
  
  if (loading || !question) {
    return <LoadingScreen />;
  }
  
  const isColorQuestion = question.isVisual;
  
  return (
    <ScrollView 
      contentContainerStyle={styles.quizGateContainer}
      showsVerticalScrollIndicator={false}
    >
      <Text style={styles.quizGateTitle}>⚔️ Sentry Checkpoint</Text>
      <Text style={styles.quizGateSubtitle}>
        The Sentry demands proof of identity.{'\n'}Answer correctly to enter the village.
      </Text>
      
      <View style={styles.quizCard}>
        <Text style={styles.quizQuestion}>{question.question}</Text>
        
        {isColorQuestion ? (
          // Color swatch grid
          <View style={styles.colorOptionRow}>
            {question.options.map((color, idx) => (
              <TouchableOpacity
                key={idx}
                style={[
                  styles.colorSwatch,
                  { backgroundColor: color },
                  selectedAnswer === color && styles.colorSwatchSelected,
                ]}
                onPress={() => setSelectedAnswer(color)}
              />
            ))}
          </View>
        ) : (
          // Text options - scrollable grid for 20 options
          <ScrollView style={{ maxHeight: 350 }} nestedScrollEnabled showsVerticalScrollIndicator>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, padding: 4 }}>
              {question.options.map((option, idx) => (
                <TouchableOpacity
                  key={idx}
                  style={[
                    { backgroundColor: "#1A1A1A", paddingVertical: 8, paddingHorizontal: 10, borderRadius: 8, borderWidth: 2, borderColor: "#333", minWidth: "45%" as any, maxWidth: "100%" as any, flexShrink: 1 },
                    selectedAnswer === option && { borderColor: "#D4AF37", backgroundColor: "#2A2A1A" },
                  ]}
                  onPress={() => setSelectedAnswer(option)}
                >
                  <Text style={{ color: selectedAnswer === option ? "#D4AF37" : "#FFF", fontSize: 12 }} numberOfLines={3}>{option}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </ScrollView>
        )}
        
        <TouchableOpacity
          style={[
            styles.submitButton,
            !selectedAnswer && styles.submitButtonDisabled,
          ]}
          onPress={handleSubmit}
          disabled={!selectedAnswer || feedback !== null}
        >
          <Text style={styles.submitButtonText}>
            {feedback === null ? 'Confirm' : 'Checking...'}
          </Text>
        </TouchableOpacity>
        
        {feedback === 'correct' && (
          <View style={styles.feedbackCorrect}>
            <Text style={styles.feedbackText}>✓ Correct! Entering village...</Text>
          </View>
        )}
        
        {feedback === 'wrong' && (
          <View style={styles.feedbackWrong}>
            <Text style={styles.feedbackText}>
              ✗ Incorrect ({MAX_ATTEMPTS - attempts} attempts left)
            </Text>
          </View>
        )}
      </View>
    </ScrollView>
  );
};

// ============================================================================
// ROOT APP NAVIGATOR
// ============================================================================

export const AppNavigator: React.FC = () => {
  const [screen, setScreen] = useState<AppScreen>('booting');
  // KV_NEW_ID_GUARD: does this phone hold wallet key material? (null = not checked yet -> fail closed)
  const [welcomeKeys, setWelcomeKeys] = useState<boolean | null>(null);
  const onboardAfterQuizRef = useRef(false); // "New identity" with an existing wallet: unlock -> quiz -> ritual
  // KV_DEAL_SHARE: a kasvillage://deal?d=... link puts the deal code on the clipboard and says where to paste it
  useEffect(() => {
    const L = require('react-native').Linking;
    const take = (url: string | null) => {
      const t = url ? require('./kv_deal_share').kvDealFromLink(url) : null; if (!t) return;
      require('expo-clipboard').setStringAsync(t).catch(() => {});
      require('react-native').Alert.alert('Deal received', 'The deal code is ready. Open Agreements and tap Paste - the app puts it in the right box.');
    };
    L.getInitialURL().then(take).catch(() => {});
    const sub = L.addEventListener('url', (e: any) => take(e?.url || null));
    return () => { try { sub?.remove?.(); } catch {} };
  }, []);
  useEffect(() => {
    if (screen !== 'welcome') return;
    let live = true;
    setWelcomeKeys(null);
    kvWalletKeysExist().then((h) => { if (live) setWelcomeKeys(h); }).catch(() => { if (live) setWelcomeKeys(true); });
    return () => { live = false; };
  }, [screen]);
  const [user, setUser] = useState<SessionUser>({ apartment: '', xp: 0 });
  const [balance, setBalance] = useState(0);
  const [balanceSompi, setBalanceSompi] = useState(0n);
  const [inAgreementsSompi, setInAgreementsSompi] = useState(0n);
  const [iousOwedSompi, setIousOwedSompi] = useState(0n);
  const [iousOwedToYouSompi, setIousOwedToYouSompi] = useState(0n);
  const [agreementReturnsSompi, setAgreementReturnsSompi] = useState(0n);
  const [snailMode, setSnailMode] = useState(false);
  const [snailDelayMs, setSnailDelayMs] = useState(0);
  const [snailReason, setSnailReason] = useState('');
  const [snailPComplete, setSnailPComplete] = useState(0);
  const [snailDeadlocks, setSnailDeadlocks] = useState(0);
  const [, setSnailTick] = useState(0); // KV_SNAIL_GATE re-render when a gate opens
  const [disclaimerOk, setDisclaimerOk] = useState<boolean | null>(null); // KV_DISCLAIMER
  useEffect(() => { (async () => { try { const AS = require('@react-native-async-storage/async-storage').default; setDisclaimerOk(!!(await AS.getItem(KV_DISCLAIMER_KEY))); } catch { setDisclaimerOk(false); } })(); }, []);
  const [vaultWires, setVaultWires] = useState<string[]>([]);
  const balanceSompiRef = useRef<bigint>(0n); // KV_STALE_BAL: loadUserStats has [] deps, read latest balance via ref
  useEffect(() => { balanceSompiRef.current = balanceSompi; }, [balanceSompi]);

  // ------------------------------------------------------------------
  // Load stats helper
  // ------------------------------------------------------------------
  const loadUserStats = useCallback(async (aptAlias: string, publicKey: string) => {
    try {
      const stats = await getUserStats();
      setUser((prev) => ({ ...prev, xp: stats.xp }));
      const tr = await computeTrust(); // KV_SNAIL_RULE: one shared, forgiving rule
      setSnailMode(tr.snail);
      setSnailDelayMs(tr.waitMs);
      setSnailPComplete(tr.pComplete);
      setSnailDeadlocks(tr.deadlocks);
      setSnailReason(tr.reason);
    } catch { /* non-fatal */ }

    try {
      // Load active mode
        const savedMode = await SecureStore.getItemAsync('kaspa_active_mode');
        const mode = (savedMode === 'real') ? 'real' : 'tutorial';
        setActiveMode(mode);
        require('./kv_tutorial').kvSetMode(mode); // KV_TUTORIAL: tx layer reads this flag
        
        // Load address for current mode
        const tutorialAddr = await SecureStore.getItemAsync('kaspa_address_tutorial') || await SecureStore.getItemAsync('kaspa_address') || '';
        const realAddr = await SecureStore.getItemAsync('kaspa_address_real') || '';
        const kaspaAddr = mode === 'real' ? realAddr : tutorialAddr;
        
        // Save tutorial addr if migrating from old key
        if (tutorialAddr && !(await SecureStore.getItemAsync('kaspa_address_tutorial'))) {
          await SecureStore.setItemAsync('kaspa_address_tutorial', tutorialAddr);
        }
        // KV_ACTIVE_ADDR: shared keys follow the active mode from boot onward
        if (kaspaAddr) {
          try {
            await SecureStore.setItemAsync('kaspa_address', kaspaAddr);
            await SecureStore.setItemAsync('kv_kaspa_address', kaspaAddr);
            await SecureStore.setItemAsync('kaspa_network', kaspaAddr.startsWith('kaspatest:') ? 'testnet-10' : 'mainnet'); // KV_ACTIVE_NET
          } catch {}
        }
      if (kaspaAddr) {
        // Auto-detect network from address prefix
        const net = kaspaAddr.startsWith('kaspatest:') ? 'testnet-10' : 'mainnet';
        setNetwork(net);
        console.log('[AppNav] Network:', net, 'Address:', kaspaAddr.slice(0, 20) + '...');
        // Use REST API directly (wRPC fails in Expo Go)
        const apiBase = kaspaAddr.startsWith('kaspatest:') ? 'https://api-tn10.kaspa.org' : 'https://api.kaspa.org';
        let sompi = 0n;
        const balResp = await fetch(`${apiBase}/addresses/${kaspaAddr}/balance`);
        if (balResp.ok) {
          const balData = await balResp.json();
          sompi = BigInt(balData.balance);
          try { sompi += await require('./kv_home_lane').kvLaneExtraSompi(net); } catch {} // KV_HOME_LANE: + coins behind hashes
          console.log('[AppNav] Balance loaded:', sompi.toString(), 'sompi');
          const prevSompi = balanceSompiRef.current; // KV_STALE_BAL
          balanceSompiRef.current = sompi;
          setBalanceSompi(sompi); // Show balance immediately
          // Fetch agreement data for financial summary
          try {
            const pubkey = await SecureStore.getItemAsync('kv_l1_pubkey');
            if (pubkey) {
              const agResp = await fetch('https://kasvillage.app.runonflux.io/api/agreements/proposed');
              if (agResp.ok) {
                const agreements = await agResp.json();
                let inAg = 0n;
                for (const a of (agreements.proposals || [])) {
                  if (a.amount_sompi) inAg += BigInt(a.amount_sompi);
                }
                setInAgreementsSompi(inAg);
              }
            }
          } catch (e) { /* TownHall unreachable */ }
          // Sync UTXO ledger · tags new receives as 'free' + update financial summary
          try {
            const { syncLedger } = await import('./utxo_ledger');
            const ledgerResult = await syncLedger(kaspaAddr); // KV_LEDGER_ADDR: was stale '' state from [] deps
            const committed = ledgerResult.committedBalance;
            const iouAlloc = ledgerResult.iouAllocated;
            if (committed > 0n) setInAgreementsSompi(committed);
            if (iouAlloc > 0n) setIousOwedSompi(iouAlloc);
          } catch {}
          // Merkle archive: snapshot only when balance CHANGES (new receive)
          if (sompi !== prevSompi) {
            try {
              const utxoResp = await fetch(`${apiBase}/addresses/${kaspaAddr}/utxos`);
              if (utxoResp.ok) {
                const utxos = await utxoResp.json();
                onUtxoRefresh(utxos, kaspaAddr.startsWith('kaspa:') ? 'mainnet' : 'testnet') /* KV_UTXO_NET */.catch(e => console.warn('[AppNav] UTXO snapshot failed:', e));
              }
            } catch (e) { /* non-fatal */ }
          }
          setBalanceSompi(sompi);
        }
        const price = getKasPrice();
        if (price) {
          const kas = Number(sompi) / 100_000_000;
          setBalance(parseFloat((kas * price.usdPerKas).toFixed(2)));
        }
      }
    } catch { /* L1 unreachable */ }
  }, []);

  // ------------------------------------------------------------------
  // BOOT: check if wallet / identity exists
  // ------------------------------------------------------------------
  useEffect(() => {
    // KV_AUDIO_MIX: game sounds layer OVER the person's own music (Apple Music, Spotify)
    // instead of pausing it. Guarded: builds without the expo-audio native module just skip it.
    try {
      const _ea = require('expo-audio');
      console.log('[AudioMix] expo-audio module:', !!_ea, '- setAudioModeAsync:', typeof _ea.setAudioModeAsync);
      _ea.setAudioModeAsync({ playsInSilentMode: true, interruptionMode: 'mixWithOthers', interruptionModeAndroid: 'duckOthers', shouldPlayInBackground: false })
        .then(() => console.log('[AudioMix] session set: mixWithOthers OK'))
        .catch((e: any) => console.log('[AudioMix] setAudioModeAsync FAILED:', String(e?.message || e)));
    } catch (e: any) { console.log('[AudioMix] expo-audio require FAILED (native module not in this build):', String(e?.message || e)); }
    const stopPriceFeed = startPriceFeed();

    (async () => {
      try {
        const privateKey: string = (await SecureStore.getItemAsync('kv_private_key'))
          || (await SecureStore.getItemAsync(STORE_KEYS.PRIVATE_KEY)) || '';
        const privKeyEnc: string = (await SecureStore.getItemAsync('kv_l1_privkey_enc')) || '';
        const kaspaAddrBoot: string = (await SecureStore.getItemAsync('kv_kaspa_address'))
          || (await SecureStore.getItemAsync('kaspa_address')) || '';
        const aptAlias: string = (await SecureStore.getItemAsync('kv_apt_alias'))
          || (await SecureStore.getItemAsync(STORE_KEYS.APT_ALIAS)) || '';
        const kvVerified: string = (await SecureStore.getItemAsync('kv_verified')) || '';
        const hasWallet = !!((privateKey || privKeyEnc) && kaspaAddrBoot);
        console.log('[AppNav] boot keys — priv:', !!privateKey, 'privEnc:', !!privKeyEnc,
          'addr:', !!kaspaAddrBoot, 'alias:', !!aptAlias, 'verified:', kvVerified || 'none');
        const isReturning = hasWallet || kvVerified === 'true';

        if (!isReturning) {
          setScreen('welcome');
          return;
        }
        const publicKey: string = (await SecureStore.getItemAsync('kv_public_key'))
          || (await SecureStore.getItemAsync(STORE_KEYS.PUBLIC_KEY))
          || (await SecureStore.getItemAsync('kaspa_pubkey')) || ''; console.log('[AppNav] Your PubKey:', publicKey);
        try {
          const _C='qpzry9x8gf2tvdw0s3jn54khce6mua7l';
          const _poly=(v: number[])=>{let c=1n;for(const d of v){const c0=c>>35n;c=((c&0x07fffffffffn)<<5n)^BigInt(d);if(c0&0x01n)c^=0x98f2bc8e61n;if(c0&0x02n)c^=0x79b76d99e2n;if(c0&0x04n)c^=0xf33e5fb3c4n;if(c0&0x08n)c^=0xae2eabe2a8n;if(c0&0x10n)c^=0x1e4f43e470n;}return c^1n;};
          const _c85=(p: number[])=>{const r=[];let b=0,q=0;for(const c of p){b=(b<<8)|c;q+=8;while(q>=5){q-=5;r.push((b>>q)&31);b&=(1<<q)-1;}}if(q>0)r.push((b<<(5-q))&31);return r;};
          if(publicKey && publicKey.length>=66 && kaspaAddrBoot){
            const _xo=[];for(let i=2;i<66;i+=2)_xo.push(parseInt(publicKey.substr(i,2),16));
            const _hrp=kaspaAddrBoot.split(':')[0]||'kaspatest';
            const _fv=_c85([0,..._xo]);
            const _pre=Array.from(_hrp).map(c=>c.charCodeAt(0)&0x1f);
            const _cs=_poly([..._pre,0,..._fv,0,0,0,0,0,0,0,0]);
            const _cb=[];for(let i=4;i>=0;i--)_cb.push(Number((_cs>>BigInt(i*8))&0xFFn));
            let _a=_hrp+':';for(const d of [..._fv,..._c85(_cb)])_a+=_C[d];
            console.log('[KeyCheck] derived:',_a.slice(0,22),'stored:',kaspaAddrBoot.slice(0,22),'match:',_a===kaspaAddrBoot);
          }
        } catch(e){ console.log('[KeyCheck] failed:', String(e)); }
        // pubkey logged above
        const identityRaw: string = (await SecureStore.getItemAsync(STORE_KEYS.IDENTITY)) || '';
        let identity: any = null; // KV_BOOT_TOLERANT: corrupt identity JSON must not drop a wallet into onboarding
        try { identity = identityRaw ? JSON.parse(identityRaw) : null; } catch (pe) { console.warn('[AppNav] identity JSON corrupt, ignoring:', String(pe)); identity = null; }

        const resolvedAlias: string = aptAlias 
          || (identity?.identityHash
              ? `KV-${identity.identityHash.slice(0, 8).toUpperCase()}`
              : 'Villager');

        const avatarName: string = identity ? `${identity.race} ${identity.class}` : '';

        setUser({ apartment: resolvedAlias, xp: 0, pubkey: publicKey, publicKey, name: avatarName });
        setScreen('biometric_gate');
        loadUserStats(resolvedAlias, publicKey);

        // Register push notifications
        if (kvVerified === 'true') {
          registerPushToken().then(async (token) => {
            if (token && privateKey) {
              await inscribePushToken({ pubkey: publicKey, privKeyHex: privateKey });
              console.log('[AppNav] Push token registered + inscribed');
            }
          }).catch(e => console.warn('[AppNav] Push registration failed:', e));
          (async () => {
            try {
              const _sr = await import('./stat_records');
              const _n = await _sr.backfillAnchors();
              if (_n) console.log('[AppNav] StatSig anchors backfilled:', _n);
            } catch (_be) { console.warn('[AppNav] anchor backfill failed:', _be); }
          })();
        }
      } catch (bootErr) {
        // KV_BOOT_NO_ONBOARD: if any wallet key material exists, a boot error goes to the auth gate, never onboarding
        console.warn('[AppNav] boot error:', String(bootErr));
        let hasKeys = false;
        for (const k of ['kv_private_key', 'kv_mnemonic', 'kv_l1_privkey_enc', STORE_KEYS.PRIVATE_KEY, 'kasvillage_private_key', 'kv_l1_privkey']) {
          try { if (await SecureStore.getItemAsync(k)) { hasKeys = true; break; } } catch { hasKeys = true; break; } // unreadable store -> fail closed
        }
        setScreen(hasKeys ? 'biometric_gate' : 'onboarding');
      }
    })();

    return stopPriceFeed;
  }, [loadUserStats]);

  // Push notification handlers
  useEffect(() => {
    const cleanup = setupNotificationHandlers((event, data) => {
      console.log('[Push] Received:', event, data?.agreementId || '');
    });
    return cleanup;
  }, []);

  // ------------------------------------------------------------------
  // Price feed → USD balance
  // ------------------------------------------------------------------
  useEffect(() => {
    const unsub = subscribeToPriceUpdates((price: { usdPerKas: number }) => {
      if (balanceSompi > 0n) {
        const kas = Number(balanceSompi) / 100_000_000;
        setBalance(parseFloat((kas * price.usdPerKas).toFixed(2)));
      }
    });
    return unsub;
  }, [balanceSompi]);

  // After biometric succeeds, go to quiz gate (not directly to dashboard)
  const handleBiometricSuccess = useCallback(() => {
    // Device attestation check (non-blocking)
    (async () => {
      try {
        const deviceHash = await getDeviceHash();
        const serialHash = await getSerialHash();
        console.log('[DeviceAttestation] deviceHash:', deviceHash?.slice(0, 16) || 'none');
        console.log('[DeviceAttestation] serialHash:', serialHash?.slice(0, 16) || 'none');
        if (deviceHash) await SecureStore.setItemAsync('kv_last_device_hash', deviceHash);
      } catch (attErr) {
        console.warn('[DeviceAttestation] Check failed (non-fatal):', attErr);
      }
    })();
    if (relockRef.current) { relockRef.current = false; setScreen(relockReturnRef.current || 'dashboard'); return; } // KV_RESUME_RELOCK: resume unlock goes straight back
    setScreen('quiz_gate');
  }, []);

  // KV_RESUME_RELOCK: re-lock wallet screens after > 5 min in background (a send, publish,
  // camera/QR scan, share sheet or picker backgrounds the app briefly — those must not lose
  // their screen), and after re-auth return to the SAME screen it locked from
  const relockRef = useRef(false);
  const relockReturnRef = useRef<AppScreen>('dashboard');
  const screenRef = useRef<AppScreen>(screen);
  useEffect(() => { screenRef.current = screen; }, [screen]);
  const bgAtRef = useRef<number>(0);
  useEffect(() => {
    const NO_RELOCK: AppScreen[] = ['booting', 'welcome', 'onboarding', 'kv_locked', 'biometric_gate', 'quiz_gate', 'vault_recovery'];
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'background') { bgAtRef.current = Date.now(); return; }
      if (next === 'active') {
        const away = bgAtRef.current ? Date.now() - bgAtRef.current : 0;
        bgAtRef.current = 0;
        const cur = screenRef.current;
        if (away > 5 * 60_000 && !NO_RELOCK.includes(cur)) {
          relockRef.current = true;
          relockReturnRef.current = cur; // back to where the user was (the screen re-mounts after unlock)
          setScreen('biometric_gate');
        }
      }
    });
    return () => sub.remove();
  }, []);

  const handleBiometricFail = useCallback(() => { onboardAfterQuizRef.current = false; setScreen('kv_locked' as any); }, []); // KV_ONBOARD_REF_CLEAR // KV_LOCKED_SCREEN: a cancelled / failed unlock never reaches onboarding

  // After quiz succeeds, check snail poison then go to dashboard
  const handleQuizSuccess = useCallback(() => {
    kvMarkQuizPassed(); // KV_QUIZ_SESSION
    if (onboardAfterQuizRef.current) { onboardAfterQuizRef.current = false; setScreen('onboarding'); return; }
    setScreen('dashboard'); // KV_SNAIL_RULE: unlocking never waits - snail only slows opening apps/screens
  }, [snailMode, snailDelayMs]);

  const handleQuizFail = useCallback(() => { relockRef.current = false; onboardAfterQuizRef.current = false; (globalThis as any).__kvQuizPassedAt = 0; setScreen('vault_recovery'); }, []);

  const handleSnailModeComplete = useCallback(() => {
    setSnailMode(false);
    setScreen('dashboard');
  }, []);

  const openVaultBackup = useCallback(async () => {
    try {
      // KV_BACKUP_REAUTH: fresh unlock before showing backup cards (KV_DEVICE_AUTH rules:
      // not_enrolled / passcode_not_set pass only on a phone with no lock at all)
      if (!(await kvDeviceAuth('Unlock to view your backup cards'))) {
        Alert.alert('Locked', 'Backup cards need Face ID or your passcode.');
        return;
      }
      const mnemonic = await SecureStore.getItemAsync('kv_mnemonic');
      const pubHex = (await SecureStore.getItemAsync('kv_public_key')) || '';
      const privHex = (await SecureStore.getItemAsync('kv_private_key')) || '';
      const walletAddr = (await SecureStore.getItemAsync('kv_kaspa_address')) || (await SecureStore.getItemAsync('kaspa_address')) || '';
      // KV_KEY_CARDS: cards must restore THIS wallet. If the stored words derive this
      // wallet's key, split the words (portable, as always). If they don't - recipe
      // drift, or no words at all - split the PRIVATE KEY itself in the same card
      // format. Never again print word cards that are decoys for the live wallet.
      let _useWords = false;
      if (mnemonic && walletAddr) {
        try {
          const { previewAddressFromMnemonic } = require('./wallet_registration_v2');
          const net = walletAddr.startsWith('kaspatest:') ? 'testnet-10' : 'mainnet';
          const pv = await previewAddressFromMnemonic(mnemonic, net);
          _useWords = !!pv?.address && pv.address.split(':')[1] === walletAddr.split(':')[1];
        } catch {}
      }
      if (_useWords) {
        const backup = createIdentityBoundBackup(mnemonic as string, pubHex, 4); // 2-of-4, identity-bound
        setVaultWires(backup.wires);
        setScreen('vault_backup');
        return;
      }
      if (/^[0-9a-f]{64}$/i.test(privHex)) {
        const { createKeyBoundBackup } = require('./vault_generator');
        const backup = createKeyBoundBackup(privHex, pubHex, 4); // 2-of-4, key-bound
        try { await SecureStore.setItemAsync('kv_key_cards_addr', walletAddr); } catch {}
        setVaultWires(backup.wires);
        setScreen('vault_backup');
        Alert.alert('Key cards', mnemonic
          ? 'The 12 words on this phone do NOT restore this wallet (recipe drift), so these cards carry the wallet key itself. Any 2 of the 4 restore this exact wallet. Treat old word-based cards as void for this wallet.'
          : 'This wallet has no seed words, so these cards carry the wallet key itself. Any 2 of the 4 restore this exact wallet.');
        return;
      }
      setScreen('generate_vault'); // no key either -> offer to mint a backable wallet
    } catch (e: any) {
      Alert.alert('Backup error', e?.message || 'Could not create backup cards.');
    }
  }, []);

  // ---- FROST vault (2-device signer) ----
  const [frostVault, setFrostVault] = useState<VaultInfo | null>(null);
  useEffect(() => { loadFrostVault().then(setFrostVault).catch(() => {}); }, [screen]);

  const getMyPubkeyHex = useCallback(async () => {
    return (await SecureStore.getItemAsync('kv_public_key'))
      || (await SecureStore.getItemAsync(STORE_KEYS.PUBLIC_KEY))
      || (await SecureStore.getItemAsync('kaspa_pubkey'))
      || '';
  }, []);

  const getPrivKeyHex = useCallback(async () => {
    return (await SecureStore.getItemAsync('kv_private_key'))
      || (await SecureStore.getItemAsync(STORE_KEYS.PRIVATE_KEY))
      || '';
  }, []);

  const openFrostMenu = useCallback(() => {
    if (!frostVault) { setScreen('vault_setup'); return; }
    Alert.alert(
      'FROST Vault',
      frostVault.address.slice(0, 28) + '...\nverify: ' + frostVault.verificationCode,
      [
        { text: 'Send (this device builds)', onPress: () => setScreen('vault_sign') },
        { text: 'Co-Sign (this device approves)', onPress: () => setScreen('vault_cosign') },
        { text: 'New vault (replace)', onPress: () => setScreen('vault_setup') },
        { text: 'Cancel', style: 'cancel' },
      ]
    );
  }, [frostVault]);

  const navigation = {
    navigate: (screenName: string) => {
      if (snailMode && (screenName === 'SendKAS')) {
        setScreen('snail_mode');
        return;
      }
      if (screenName === 'SendKAS') setScreen('send_kas');
      if (screenName === 'ReceiveKAS') setScreen('receive_kas');
      if (screenName === 'KaspaTest') setScreen('kaspa_test');
      if (screenName === 'TownHall') setScreen('town_hall');
      if (screenName === 'PayNearby') setScreen('pay_nearby');
    },
  };

  // Get current kaspa address for ReceiveScreen and SendKAS
  const [kaspaAddress, setKaspaAddress] = useState<string>('');

  // Refresh balance on demand (called after send/receive)
  const refreshBalance = useCallback(async () => {
    if (!kaspaAddress) return;
    try {
      const prefix = kaspaAddress.startsWith('kaspatest:') ? 'api-tn10' : 'api';
      const resp = await fetch('https://' + prefix + '.kaspa.org/addresses/' + kaspaAddress + '/balance');
      if (resp.ok) {
        const data = await resp.json();
        console.log('[Refresh]', kaspaAddress.slice(0, 20), '->', data.balance);
        let _b = BigInt(data.balance || '0');
        try { _b += await require('./kv_home_lane').kvLaneExtraSompi(kaspaAddress.startsWith('kaspatest:') ? 'testnet-10' : 'mainnet'); } catch {} // KV_HOME_LANE
        setBalanceSompi(_b);
      }
    } catch {}
  }, [kaspaAddress]);

  // Auto-refresh balance every 30 seconds (detects incoming payments)
  useEffect(() => {
    if (!kaspaAddress) return;
    const interval = setInterval(refreshBalance, 30000);
    return () => clearInterval(interval);
  }, [kaspaAddress, refreshBalance]);
  const [activeMode, setActiveMode] = useState<'tutorial' | 'real'>('tutorial');

  // KV_ACTIVE_ADDR: dozens of screens (Mailbox, Stats, History, sends) read the shared
  // 'kaspa_address' / 'kv_kaspa_address' keys. Point them at the ACTIVE mode's address so the
  // whole app follows the toggle. The tutorial address is preserved under its own key first.
  const __kvSyncActiveAddr = async (addr: string) => {
    if (!addr) return;
    try {
      const cur = (await SecureStore.getItemAsync('kaspa_address')) || '';
      if (cur.startsWith('kaspatest:') && !(await SecureStore.getItemAsync('kaspa_address_tutorial'))) {
        await SecureStore.setItemAsync('kaspa_address_tutorial', cur);
      }
      await SecureStore.setItemAsync('kaspa_address', addr);
      await SecureStore.setItemAsync('kv_kaspa_address', addr);
      // KV_ACTIVE_NET: escrow derivation, DAA reads and balance checks read this setting
      await SecureStore.setItemAsync('kaspa_network', addr.startsWith('kaspatest:') ? 'testnet-10' : 'mainnet');
    } catch (e) { console.warn('[AppNav] active-address sync failed:', e); }
  };

  const switchMode = useCallback(async (newMode: 'tutorial' | 'real') => {
    if (newMode === 'real') {
      const addr = await SecureStore.getItemAsync('kaspa_address_real') || '';
      if (!addr) {
        // Derive mainnet address from same key
        const privKey = await SecureStore.getItemAsync('kv_private_key');
        if (!privKey) return;
        const { secp256k1 } = require('@noble/curves/secp256k1');
        const pub = secp256k1.getPublicKey(privKey, true);
        const xOnly = pub.slice(1);
        const { kaspaAddressFromXOnly } = require('./wallet_registration_v2');
        const mainAddr = kaspaAddressFromXOnly(xOnly, 'kaspa');
        await SecureStore.setItemAsync('kaspa_address_real', mainAddr);
        setKaspaAddress(mainAddr);
        await __kvSyncActiveAddr(mainAddr);
      } else {
        setKaspaAddress(addr);
        await __kvSyncActiveAddr(addr);
      }
      setActiveMode('real');
      require('./kv_tutorial').kvSetMode('real'); // KV_TUTORIAL
      await SecureStore.setItemAsync('kaspa_active_mode', 'real');
      try {
        const a = await SecureStore.getItemAsync('kaspa_address_real') || '';
        const r = await fetch('https://api.kaspa.org/addresses/' + a + '/balance');
        if (r.ok) { const d = await r.json(); let _b = BigInt(d.balance); try { _b += await require('./kv_home_lane').kvLaneExtraSompi('mainnet'); } catch {} setBalanceSompi(_b); } // KV_HOME_LANE
      } catch {}
      // Auto-inscribe on mainnet if funded and not yet inscribed
      const mainInscribed = await SecureStore.getItemAsync('kv_mainnet_inscribed');
      const mainAddr2 = await SecureStore.getItemAsync('kaspa_address_real') || '';
      if (!mainInscribed && mainAddr2) {
        const privKey = await SecureStore.getItemAsync('kv_private_key');
        const recipeStr = await SecureStore.getItemAsync('kv_avatar_recipe');
        if (privKey && recipeStr) {
          const recipe = JSON.parse(recipeStr);
          const { inscribeIdentityViaRest } = require('./kaspa_rest_tx');
          Alert.alert(
            'Inscribe on Mainnet?',
            'Permanently inscribe your identity on Kaspa mainnet. Costs ~0.00001 KAS.',
            [
              { text: 'Later', style: 'cancel' },
              { text: 'Inscribe Now', onPress: async () => {
                try {
                  const result = await inscribeIdentityViaRest({
                    identityHash: recipe.recipeHash || '',
                    address: mainAddr2,
                    privateKeyHex: privKey,
                    network: 'mainnet',
                  });
                  if (result.success) {
                    await SecureStore.setItemAsync('kv_mainnet_inscribed', 'true');
                    await SecureStore.setItemAsync('kv_mainnet_txid', result.txId || '');
                    Alert.alert('Success', 'Identity inscribed on Kaspa mainnet!');
                  } else {
                    Alert.alert('Failed', result.error || 'Try again later.');
                  }
                } catch (e: any) {
                  Alert.alert('Error', e.message);
                }
              }},
            ]
          );
        }
      }
    } else {
      const addr = await SecureStore.getItemAsync('kaspa_address_tutorial') || await SecureStore.getItemAsync('kaspa_address') || '';
      setKaspaAddress(addr);
      await __kvSyncActiveAddr(addr);
      setActiveMode('tutorial');
      require('./kv_tutorial').kvSetMode('tutorial'); // KV_TUTORIAL
      await SecureStore.setItemAsync('kaspa_active_mode', 'tutorial');
      try {
        const r = await fetch('https://api-tn10.kaspa.org/addresses/' + addr + '/balance');
        if (r.ok) { const d = await r.json(); setBalanceSompi(BigInt(d.balance)); }
      } catch {}
    }
  }, []);
  useEffect(() => {
    (async () => {
      const mode = (await SecureStore.getItemAsync('kaspa_active_mode')) === 'real' ? 'real' : 'tutorial';
      const addr = mode === 'real'
        ? (await SecureStore.getItemAsync('kaspa_address_real')) || ''
        : (await SecureStore.getItemAsync('kaspa_address_tutorial'))
          || (await SecureStore.getItemAsync('kaspa_address')) || '';
      console.log('[AppNav] kaspaAddress state init:', mode, addr.slice(0, 20) || 'none');
      if (addr) setKaspaAddress(addr);
    })();
  }, []);

  // ------------------------------------------------------------------
  // RENDER
  // ------------------------------------------------------------------
  // KV_DISCLAIMER: shown on entry until accepted once (bump KV_DISCLAIMER_KEY to re-show)
  if (disclaimerOk === false && screen !== 'booting') {
    return <DisclaimerGate onAccept={() => setDisclaimerOk(true)} />;
  }
  // KV_SNAIL_GATE: apps/screens wait in the slow lane; money screens never do (see snail_rule.ts)
  const __snailWait = snailGateRemaining(screen);
  if (__snailWait > 0) {
    const __gs = screen;
    return (
      <SnailModeScreen
        key={'snail-' + __gs}
        reason={snailReason}
        delayMs={__snailWait}
        xp={user.xp}
        pComplete={snailPComplete}
        deadlocks={snailDeadlocks}
        onDelayComplete={() => { snailMarkPassed(__gs); setSnailTick((t) => t + 1); }}
        onBack={() => setScreen('dashboard')}
      />
    );
  }
  switch (screen) {
    case 'booting':
      return <LoadingScreen />;

    case 'welcome':
      return (
        <View style={{ flex: 1, backgroundColor: '#0d0d0f', justifyContent: 'center', padding: 28 }}>
          <Text style={{ color: '#e8ddd0', fontSize: 26, fontWeight: '700', marginBottom: 10 }}>KasVillage</Text>
          <Text style={{ color: '#8a8a8a', fontSize: 14, marginBottom: 36 }}>
            Start a new identity, or restore the one you already hold on cards.
          </Text>
          {/* KV_NEW_ID_GUARD: with wallet key material on the phone, "New identity" is only
              offered after a passed Sentry quiz this session; otherwise unlock instead */}
          {welcomeKeys === false || (welcomeKeys === true && kvQuizPassedRecently()) ? (
            <TouchableOpacity
              onPress={async () => {
                if ((await kvWalletKeysExist()) && !kvQuizPassedRecently()) { setScreen('kv_locked'); return; }
                setScreen('onboarding');
              }}
              style={{ backgroundColor: '#49b675', padding: 16, borderRadius: 10, marginBottom: 14 }}
            >
              <Text style={{ color: '#0d0d0f', fontSize: 16, fontWeight: '700', textAlign: 'center' }}>
                New identity
              </Text>
            </TouchableOpacity>
          ) : welcomeKeys === true ? (
            <>
              <TouchableOpacity
                onPress={() => { onboardAfterQuizRef.current = false; setScreen('kv_locked'); }}
                style={{ backgroundColor: '#D4AF37', padding: 16, borderRadius: 10, marginBottom: 14 }}
              >
                <Text style={{ color: '#0d0d0f', fontSize: 16, fontWeight: '700', textAlign: 'center' }}>
                  Unlock existing wallet
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => { relockRef.current = false; onboardAfterQuizRef.current = true; setScreen('biometric_gate'); }}
                style={{ borderColor: '#49b675', borderWidth: 1, padding: 16, borderRadius: 10, marginBottom: 14 }}
              >
                <Text style={{ color: '#49b675', fontSize: 15, fontWeight: '600', textAlign: 'center' }}>
                  New identity (unlock + Sentry checkpoint first)
                </Text>
              </TouchableOpacity>
            </>
          ) : null}
          <TouchableOpacity
            onPress={() => setScreen('vault_recovery')}
            style={{ borderColor: '#49b675', borderWidth: 1, padding: 16, borderRadius: 10 }}
          >
            <Text style={{ color: '#49b675', fontSize: 16, fontWeight: '600', textAlign: 'center' }}>
              Restore from recovery cards
            </Text>
          </TouchableOpacity>
        </View>
      );

    case 'onboarding':
      return <IdentityRitual onLocked={() => setScreen('kv_locked')} onComplete={() => {
        // Ritual finished — reload user data and go to dashboard
        (async () => {
          try {
            const publicKey = (await SecureStore.getItemAsync(STORE_KEYS.PUBLIC_KEY)) || (await SecureStore.getItemAsync('kaspa_pubkey')) || '';
            const identityRaw = (await SecureStore.getItemAsync(STORE_KEYS.IDENTITY)) || '';
            const avatarRaw = (await SecureStore.getItemAsync('kv_avatar_recipe')) || '';
            const identity = identityRaw ? JSON.parse(identityRaw) : null;
            const avatar = avatarRaw ? JSON.parse(avatarRaw) : null;
            const aptAlias = (await SecureStore.getItemAsync(STORE_KEYS.APT_ALIAS)) || 
              (identity?.identityHash ? `KV-${identity.identityHash.slice(0, 8).toUpperCase()}` : 'Villager');
            const avatarName = avatar ? `${avatar.race || ''} ${avatar.class || ''}`.trim() : '';
            
            setUser({ apartment: aptAlias, xp: 0, pubkey: publicKey, publicKey, name: avatarName });
            setScreen('dashboard');
          } catch {
            setScreen('dashboard');
          }
        })();
      }} />;

    case 'kv_locked':
      return (
        <View style={{ flex: 1, backgroundColor: '#0a0a0a', alignItems: 'center', justifyContent: 'center', padding: 24 }}>
          <Text style={{ color: '#D4AF37', fontSize: 24, fontWeight: '800', marginBottom: 10 }}>{'\u{1F512}'} Locked</Text>
          <Text style={{ color: '#aaa', fontSize: 14, textAlign: 'center', marginBottom: 26 }}>Unlock with Face ID or your phone passcode to open your wallet.</Text>
          <TouchableOpacity onPress={() => setScreen('biometric_gate')} style={{ backgroundColor: '#D4AF37', paddingHorizontal: 34, paddingVertical: 14, borderRadius: 10 }}>
            <Text style={{ color: '#000', fontWeight: '800', fontSize: 16 }}>Unlock</Text>
          </TouchableOpacity>
        </View>
      );

    case 'biometric_gate':
      return <BiometricGate onSuccess={handleBiometricSuccess} onFail={handleBiometricFail} />;

    case 'quiz_gate':
      return <QuizGate onSuccess={handleQuizSuccess} onFail={handleQuizFail} />;

    case 'dashboard':
      return (
        <View style={{ flex: 1 }}>{/* frost-wrap */}
        <Dashboard
          user={user}
          balance={balance}
          balanceSompi={balanceSompi}
          isSnailMode={snailMode}
          isEliteMode={user.xp >= 10000}
          onNavigateSendKas={() => setScreen('send_kas')}
          onNavigateTownHall={() => setScreen('town_hall')}
          onNavigatePayNearby={() => setScreen('pay_nearby')}
          onNavigateBathroom={() => setScreen('bathroom')}
          onNavigateReceive={() => setScreen('receive_kas')}
          onNavigateTxHistory={() => setScreen('tx_history')}
          activeMode={activeMode}
          onSwitchMode={switchMode}
          onNavigateMailbox={() => setScreen('mailbox')}
          onNavigateWorkspace={() => setScreen('workspace')}
          onNavigateEntertainment={() => { (globalThis as any).__kvEcFrom = 'dashboard'; setScreen('entertainment'); }} /* KV_EC_FROM */
          onNavigateProfile={() => setScreen('profile')}
          onNavigateNeighbor={() => setScreen('neighbor_agreement')}
          onNavigatePhoneProof={() => setScreen('phone_proof')}
          onNavigateBalanceSheet={() => setScreen('balance_sheet')}
          onNavigateSavings={() => setScreen('savings_qr')} // KV_SAVINGS_UI
        />
        <TouchableOpacity
          onPress={openFrostMenu}
          style={{ position: 'absolute', bottom: 96, right: 14, backgroundColor: '#14532D', borderRadius: 24, paddingVertical: 10, paddingHorizontal: 14, borderWidth: 1, borderColor: '#4ADE80', zIndex: 99 }}
        >
          <Text style={{ color: '#BBF7D0', fontWeight: 'bold', fontSize: 12 }}>{'\uD83D\uDD17 FROST'}</Text>
        </TouchableOpacity>
        </View>
      );

    case 'send_kas':
      return (
        <SendKAS
          onOpenSavings={(m: 'scan' | 'add', a?: string) => { (globalThis as any).__kvSavingsMode = m; (globalThis as any).__kvSavingsAmount = a || ''; setScreen('savings_qr'); }} // KV_SAVINGS_UI
          onOpenFrostSend={(p: { to: string; kas: string }) => { (globalThis as any).__kvFrostPrefill = p; setScreen('vault_sign'); }} // KV_SEND_FROST
          onOpenCashNote={(m: 'make' | 'redeem', a?: string) => { (globalThis as any).__kvCashMode = m; (globalThis as any).__kvCashAmount = a || ''; setScreen('cash_note'); }} // KV_CASH_NOTE
          visible={true}
          onClose={() => setScreen('dashboard')}
          onSuccess={(txId: string) => {
            (globalThis as any).__kvLastTxId = txId;
            console.log('[AppNavigator] SendKAS success:', txId);
            console.log('[AppNavigator] SendKAS success:', txId); setTimeout(() => refreshBalance(), 2000);
          }}
          initialAddress=""
          myAddress={kaspaAddress}
        />
      );

    case 'balance_sheet':
      return <IOUBalanceSheetModal visible={true} onClose={() => setScreen('dashboard')} />;

    case 'phone_proof':
      return <PhoneProofScreen visible={true} onClose={() => setScreen('dashboard')} />;

    case 'receive_kas':
      return (
        <ReceiveScreen
          visible={true}
          onClose={() => setScreen('dashboard')}
          myAddress={kaspaAddress}
        />
      );

    case 'snail_mode':
      return (
        <SnailModeScreen
          reason={snailReason}
          delayMs={snailDelayMs}
          xp={user.xp}
            inAgreementsSompi={inAgreementsSompi}
            iousOwedSompi={iousOwedSompi}
            iousOwedToYouSompi={iousOwedToYouSompi}
            agreementReturnsSompi={agreementReturnsSompi}
          pComplete={snailPComplete}
          deadlocks={snailDeadlocks}
          onDelayComplete={handleSnailModeComplete}
        />
      );

    case 'kaspa_test':
      return <View style={{flex:1,backgroundColor:'#0A0A0A',justifyContent:'center',alignItems:'center'}}><Text style={{color:'#FFF'}}>Kaspa Test (disabled)</Text></View>;

    case 'node_register':
      return <NodeRegisterScreen onClose={() => setScreen('town_hall')} />;

    case 'town_hall':
      return <TownHallScreen onClose={() => setScreen('dashboard')} onNavigateNodeRegister={() => setScreen('node_register')} />;

    case 'mailbox':
      return (
        <View style={{ flex: 1 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', paddingTop: 50, paddingHorizontal: 16, paddingBottom: 8, backgroundColor: '#1A1A1A' }}>
            <TouchableOpacity onPress={() => setScreen('dashboard')} style={{ padding: 8 }}>
              <Text style={{ color: '#D4AF37', fontSize: 18 }}>← Back</Text>
            </TouchableOpacity>
            <Text style={{ color: '#FFF', fontSize: 16, fontWeight: 'bold', marginLeft: 12 }}>Village Mailbox</Text>
          </View>
          <VillageMailbox />
        </View>
      );

    case 'workspace':
      return (
        <View style={{ flex: 1 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', paddingTop: 50, paddingHorizontal: 16, paddingBottom: 8, backgroundColor: '#1A1A1A' }}>
            <TouchableOpacity onPress={() => setScreen('dashboard')} style={{ padding: 8 }}>
              <Text style={{ color: '#D4AF37', fontSize: 18 }}>← Back</Text>
            </TouchableOpacity>
            <Text style={{ color: '#FFF', fontSize: 16, fontWeight: 'bold', marginLeft: 12 }}>Workspace</Text>
          </View>
          {(() => { const Q = require('./kv_quotes').default; return <Q />; })()}
          <Workspace
            userPubkey={user.pubkey || ''}
            userXp={user.xp}
          />
        </View>
      );

    case 'entertainment':
      return <EntertainmentCenter
        onClose={() => setScreen((((globalThis as any).__kvEcFrom) || 'dashboard') as any)}
      />;

    case 'profile':
      return <ProfileScreen
        navigation={{ goBack: () => setScreen('dashboard') }}
          onNavigatePhoneProof={() => setScreen('phone_proof')}
        onNavigateEntertainment={() => { (globalThis as any).__kvEcFrom = 'profile'; setScreen('entertainment'); }}
        onNavigateTownHall={() => setScreen('town_hall')}
        onNavigateBookshelf={() => { (globalThis as any).__kvEcFrom = 'profile'; setScreen('entertainment'); }}
        onNavigateVaultBackup={openVaultBackup}
        onNavigateVaultRestore={() => setScreen('vault_recovery')}
        onNavigateCreateVault={() => setScreen('generate_vault')}
        onNavigateSavings={() => setScreen('savings_qr')} // KV_SAVINGS_UI
        onNavigateCashNote={() => setScreen('cash_note')} // KV_CASH_NOTE
      />;

    case 'neighbor_agreement':
      return <NeighborAgreement
        visible={true}
        userPubkey={user.pubkey || ''}
        onClose={() => setScreen('dashboard')}
      />;

    case 'tx_history':
      return <TransactionHistory onClose={() => setScreen('dashboard')} />;
    case 'bathroom':
      return (
        <View style={{ flex: 1 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', paddingTop: 50, paddingHorizontal: 16, paddingBottom: 8, backgroundColor: '#1A1A1A' }}>
            <TouchableOpacity onPress={() => setScreen('dashboard')} style={{ padding: 8 }}>
              <Text style={{ color: '#D4AF37', fontSize: 18 }}>{'<'} Back</Text>
            </TouchableOpacity>
            <Text style={{ color: '#FFF', fontSize: 18, fontWeight: 'bold', marginLeft: 12 }}>Bathroom Mirror</Text>
          </View>
          <TradeFiScreen />
        </View>
      );
    case 'pay_nearby':
      return <QRPayNearby onClose={() => setScreen('dashboard')} onNavigateSend={(addr?: string, sompi?: number) => { (globalThis as any).__kvSendPrefill = { addr, sompi }; setScreen('send_kas'); }} />;

    case 'cash_note': // KV_CASH_NOTE
      return <CashNoteScreen initialMode={(() => { const m = (globalThis as any).__kvCashMode; (globalThis as any).__kvCashMode = undefined; return m; })()} onClose={() => setScreen('dashboard')} />;

    case 'savings_qr': // KV_SAVINGS_QR
      return <SavingsQRScreen initialMode={(() => { const m = (globalThis as any).__kvSavingsMode; (globalThis as any).__kvSavingsMode = undefined; return m; })()} onClose={() => setScreen('dashboard')} />;

    case 'generate_vault':
      return (
        <GenerateVaultScreen
          network={kaspaAddress.startsWith('kaspatest:') ? 'testnet-10' : 'mainnet'}
          onDone={() => setScreen('dashboard')}
          onCancel={() => setScreen('dashboard')}
          onRestorePaper={() => setScreen('vault_recovery')}
          onSavingsQR={() => setScreen('savings_qr')} // KV_SAVINGS_QR
        />
      );

    case 'vault_backup':
      return (
        <VaultBackupScreen
          wires={vaultWires}
          threshold={2}
          onDone={() => { setVaultWires([]); setScreen('dashboard'); }}
          onCancel={() => { setVaultWires([]); setScreen('dashboard'); }}
        />
      );

    case 'vault_recovery':
      return (
        <VaultRecoveryScreen
          onRecovered={(mnemonic) => {
            (async () => {
              const knownAddr = kaspaAddress
                || (await SecureStore.getItemAsync('kv_kaspa_address'))
                || (await SecureStore.getItemAsync('kaspa_address')) || '';
              const knownNet = (await SecureStore.getItemAsync('kaspa_network')) || '';
              // fresh install: nothing known -> testnet-10, never a silent mainnet restore
              const net: 'mainnet' | 'testnet-10' =
                (knownAddr.startsWith('kaspa:') || knownNet === 'mainnet') ? 'mainnet' : 'testnet-10';
              console.log('[Restore] network:', net, 'from addr:', knownAddr.slice(0, 12) || 'none');
              // ---- KV_KEY_CARDS: cards that carry the wallet key itself ----
              if (mnemonic.startsWith('KVPK1|')) {
                const _priv = mnemonic.slice(6).toLowerCase();
                const { restoreWalletFromPrivKey } = await import('./wallet_registration_v2');
                const _cur = (await SecureStore.getItemAsync('kv_private_key')) || '';
                if (_cur && _cur.toLowerCase() === _priv) {
                  try { await SecureStore.setItemAsync('kv_key_cards_addr', knownAddr); } catch {}
                  Alert.alert('Already on this phone', 'These key cards restore the wallet already active here. Nothing was changed - the backup is confirmed working.');
                  relockRef.current = false;
                  setScreen('dashboard');
                  return;
                }
                const r = await restoreWalletFromPrivKey(_priv, net);
                if (!r.success) { Alert.alert('Restore failed', r.error || 'Could not restore from key cards.'); return; }
                Alert.alert('Wallet restored ✓', 'Key cards restored:\n' + (r.kaspaAddress || '').slice(0, 28) + '…\n\nIf this wallet has a money seed, scan its seed card next (Receive -> Money seed) to bring back the hidden coins.');
                relockRef.current = false;
                setScreen((await kvWalletKeysExist()) ? 'kv_locked' : 'welcome');
                return;
              }
              // ---- VAULT-ROUTE: cards for the vault must never overwrite the main wallet ----
              const { previewAddressFromMnemonic } = await import('./wallet_registration_v2');
              const preview = await previewAddressFromMnemonic(mnemonic, net);
              const vaultAddr = (await SecureStore.getItemAsync('kv_vault_address')) || '';
              const vaultPub = (await SecureStore.getItemAsync('kv_vault_pubkey')) || '';
              console.log('[Restore] VAULT-ROUTE preview:', preview?.address?.slice(0, 22) || 'none',
                'vault:', vaultAddr.slice(0, 22) || 'none');
              // KV_VAULT_ACTIVE: match by key, not address - a testnet-era vault has a kaspatest: address
              // KV_CARD_PAPER_VAULT: a paper was scanned first -> these cards are that vault's key.
              const _pendRaw = await SecureStore.getItemAsync('kv_pending_paper_restore');
              if (preview && _pendRaw) {
                try {
                  const pend = JSON.parse(_pendRaw);
                  const F = require('./frost_qr_signer');
                  const fv = { ...F.deriveVault({ vaultId: pend.vaultId, myPubkey: preview.publicKeyHex, cosignerPubkey: pend.pubkey, network: pend.network, p2sh: !!pend.p2sh }), paperCosign: true }; // KV_VAULT_P2SH: form comes from the paper QR
                  await SecureStore.setItemAsync('kv_vault_mnemonic', mnemonic, { keychainAccessible: SecureStore.WHEN_PASSCODE_SET_THIS_DEVICE_ONLY });
                  await SecureStore.setItemAsync('kv_vault_pubkey', preview.publicKeyHex);
                  await SecureStore.setItemAsync('kv_frost_vault', JSON.stringify(fv));
                  await SecureStore.setItemAsync('kv_vault_address', fv.address);
                  await SecureStore.setItemAsync('kv_vault_kind', 'cards_paper');
                  await SecureStore.deleteItemAsync('kv_pending_paper_restore');
                  Alert.alert('Vault restored', 'Card + paper vault rebuilt:\n' + fv.address.slice(0, 28) + '…\nCheck this is your vault address. Your main wallet was not changed.');
                  relockRef.current = false;
                  setScreen((await kvWalletKeysExist()) ? 'kv_locked' : 'welcome');
                  return;
                } catch (e: any) { Alert.alert('Restore failed', String(e?.message || e)); return; }
              }
              const _isVault = !!preview && ((vaultPub && preview.publicKeyHex.toLowerCase() === vaultPub.toLowerCase())
                || (vaultAddr && preview.address.split(':')[1] === vaultAddr.split(':')[1])
                // KV_VAULT_P2SH: a hashed vault stores a kaspa:p... address of this same key
                || (vaultAddr && require('./kv_savings_core').sqP2shAddress(preview.publicKeyHex.slice(2), vaultAddr.startsWith('kaspatest:') ? 'testnet-10' : 'mainnet') === vaultAddr));
              if (preview && _isVault) {
                await SecureStore.setItemAsync('kv_vault_mnemonic', mnemonic, {
                  keychainAccessible: SecureStore.WHEN_PASSCODE_SET_THIS_DEVICE_ONLY,
                });
                await SecureStore.setItemAsync('kv_vault_pubkey', preview.publicKeyHex);
                Alert.alert(
                  'Vault cards detected',
                  'These cards belong to your VAULT wallet. The vault key was restored to vault storage. Your main wallet was not changed.',
                );
                // KV_VAULT_CARDS_GATE: vault cards never open the main wallet — unlock + quiz first
                relockRef.current = false;
                setScreen((await kvWalletKeysExist()) ? 'kv_locked' : 'welcome');
                return;
              }
              // KV_RESTORE_CONFIRM: ask before replacing a different main wallet
              const curMain = (await SecureStore.getItemAsync('kv_kaspa_address'))
                || (await SecureStore.getItemAsync('kaspa_address')) || '';
              const hasMainKeys = !!((await SecureStore.getItemAsync('kv_private_key'))
                || (await SecureStore.getItemAsync('kv_l1_privkey_enc')));
              if (curMain && hasMainKeys && preview?.address && preview.address !== curMain) {
                const ok = await new Promise<boolean>((resolve) => Alert.alert(
                  'Replace wallet?',
                  'Replace your current wallet? The current one is kept as a backup slot.\n\nCurrent: ' + curMain.slice(0, 24) + '...\nCards: ' + preview.address.slice(0, 24) + '...',
                  [
                    { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
                    { text: 'Replace', style: 'destructive', onPress: () => resolve(true) },
                  ],
                  { cancelable: true, onDismiss: () => resolve(false) },
                ));
                if (!ok) { setScreen('kv_locked'); return; } // never straight to dashboard: recovery is reachable from a quiz lockout
              }
              const res = await restoreWalletFromMnemonic(mnemonic, net);
              if (res.success) {
                setKaspaAddress(res.kaspaAddress || '');
                setUser((prev) => ({ ...prev, pubkey: res.publicKey, publicKey: res.publicKey }));
                Alert.alert('Wallet restored', 'Same address recovered from your cards.');
                setScreen('dashboard');
              } else {
                Alert.alert('Restore failed', res.error || 'Try re-scanning your cards.');
              }
            })();
          }}
          onCancel={() => {
            // KV_RECOVERY_CANCEL: with a wallet on the phone, Cancel goes to the lock screen
            // (unlock -> quiz), never to welcome -> "New identity" -> ritual
            relockRef.current = false;
            kvWalletKeysExist().then((has) => setScreen(has ? 'kv_locked' : 'welcome')).catch(() => setScreen('kv_locked'));
          }}
        />
      );

    case 'vault_setup':
      return (
        <VaultSetupScreen
          visible={true}
          onClose={() => setScreen('dashboard')}
          getMyPubkey={getMyPubkeyHex}
          network={kaspaAddress.startsWith('kaspatest:') ? 'testnet-10' : 'mainnet'}
          onCreated={(v) => setFrostVault(v)}
        />
      );

    case 'vault_sign':
      return frostVault ? (
        <VaultQRSignScreen
          visible={true}
          onClose={() => { (globalThis as any).__kvFrostPrefill = undefined; (globalThis as any).__kvFrostPrefillOpen = undefined; setScreen('dashboard'); }}
          vault={frostVault}
          getPrivateKeyHex={getPrivKeyHex}
          onSuccess={() => setTimeout(() => refreshBalance(), 2000)}
          {...(() => { const g = globalThis as any; if (g.__kvFrostPrefill !== undefined) { g.__kvFrostPrefillOpen = { ...g.__kvFrostPrefill, at: Date.now() }; g.__kvFrostPrefill = undefined; } const p = g.__kvFrostPrefillOpen && Date.now() - g.__kvFrostPrefillOpen.at < 5000 ? g.__kvFrostPrefillOpen : undefined; return { initialRecipient: p?.to || undefined, initialAmountKas: p?.kas || undefined }; })()} // KV_SEND_FROST: prefill read-and-cleared once on open
        />
      ) : <LoadingScreen />;

    case 'vault_cosign':
      return frostVault ? (
        <VaultCosignScreen
          visible={true}
          onClose={() => setScreen('dashboard')}
          vault={frostVault}
          getPrivateKeyHex={getPrivKeyHex}
        />
      ) : <LoadingScreen />;

    default:
      return <LoadingScreen />;
  }
};

export default AppNavigator;

// =============================================================================
// PAY NEARBY SCREEN — Bluetooth Direct Pay
// =============================================================================

function PayNearbyScreen({ userAddress, userName, onBack }: {
  userAddress: string;
  userName: string;
  onBack: () => void;
}) {
  const { scanning, advertising, payees, startReceiving, stopReceiving, startScanning, stopScanning } = useBluetoothPay();
  const [mode, setMode] = useState<'choose' | 'scan' | 'receive'>('choose');
  const [selectedPayee, setSelectedPayee] = useState<PayablePeer | null>(null);
  const [amountKAS, setAmountKAS] = useState('');
  const [receiveAmountKAS, setReceiveAmountKAS] = useState('');

  // Network guard — prevent sending testnet to mainnet or vice versa
  const getNetworkFromAddress = (addr: string): 'mainnet' | 'testnet' => {
    return addr.startsWith('kaspa:') ? 'mainnet' : 'testnet';
  };

  const handleSelectPayee = (payee: PayablePeer) => {
    // Check network compatibility
    const myNetwork = getNetworkFromAddress(userAddress);
    const theirNetwork = getNetworkFromAddress(payee.kaspaAddress);
    
    if (myNetwork !== theirNetwork) {
      Alert.alert(
        '⚠️ Network Mismatch',
        `You are on ${myNetwork === 'mainnet' ? '🌐 Mainnet (real KAS)' : '🧪 Testnet (tKAS)'}.\n\n${payee.displayName} is on ${theirNetwork === 'mainnet' ? '🌐 Mainnet (real KAS)' : '🧪 Testnet (tKAS)'}.\n\nYou cannot send ${myNetwork === 'mainnet' ? 'KAS' : 'tKAS'} to a ${theirNetwork === 'mainnet' ? 'kaspa:' : 'kaspatest:'} address.`,
        [{ text: 'OK' }]
      );
      return;
    }
    
    setSelectedPayee(payee);
    if (payee.requestedAmount) {
      setAmountKAS(payee.requestedAmount.toString());
    }
  };

  const [sending, setSending] = useState(false);

  const handleConfirmPay = () => {
    if (!selectedPayee || !amountKAS || sending) return;
    
    const myNetwork = getNetworkFromAddress(userAddress);
    const theirNetwork = getNetworkFromAddress(selectedPayee.kaspaAddress);
    const currencyLabel = myNetwork === 'mainnet' ? 'KAS' : 'tKAS';
    
    // Double-check network guard
    if (myNetwork !== theirNetwork) {
      Alert.alert('⚠️ Network Mismatch', 'Cannot send across networks.');
      return;
    }
    
    Alert.alert(
      'Confirm Payment',
      `Send ${amountKAS} ${currencyLabel} to ${selectedPayee.displayName}?\n\nNetwork: ${myNetwork === 'mainnet' ? '🌐 Mainnet' : '🧪 Testnet'}\nAddress: ${selectedPayee.kaspaAddress.slice(0, 25)}...`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: `Send ${currencyLabel}`,
          onPress: async () => {
            setSending(true);
            try {
              const amountSompi = BigInt(Math.round(parseFloat(amountKAS) * 1e8));
              const result = await sendKASWithHybridSig(
                selectedPayee.kaspaAddress,
                amountSompi,
                `BLE pay to ${selectedPayee.displayName}`
              );
              if (result.success) {
                Alert.alert(
                  '✅ Sent!',
                  `${amountKAS} ${currencyLabel} sent to ${selectedPayee.displayName}\n\nTX: ${result.kaspaTxId?.slice(0, 16)}...`
                );
                setSelectedPayee(null);
                setAmountKAS('');
                stopScanning();
                setMode('choose');
              } else {
                Alert.alert('❌ Failed', result.error || 'Transaction failed');
              }
            } catch (e: any) {
              Alert.alert('❌ Error', e.message || 'Send failed');
            } finally {
              setSending(false);
            }
          },
        },
      ]
    );
  };

  return (
    <View style={{ flex: 1, backgroundColor: '#0A0A0A' }}>
      {/* Header */}
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingTop: 60, paddingHorizontal: 20, paddingBottom: 16 }}>
        <TouchableOpacity onPress={() => { stopScanning(); stopReceiving(); onBack(); }}>
          <Text style={{ color: '#4CAF50', fontSize: 16 }}>← Back</Text>
        </TouchableOpacity>
        <Text style={{ color: '#FFF', fontSize: 20, fontWeight: 'bold', marginLeft: 16 }}>📡 Pay Nearby</Text>
      </View>

      {/* Mode selector */}
      {mode === 'choose' && (
        <View style={{ padding: 20 }}>
          <TouchableOpacity
            style={{ backgroundColor: '#1A2A1A', borderWidth: 2, borderColor: '#4CAF50', borderRadius: 16, padding: 24, marginBottom: 16, alignItems: 'center' }}
            onPress={() => { setMode('scan'); startScanning(20000); }}
          >
            <Text style={{ fontSize: 40 }}>📤</Text>
            <Text style={{ color: '#4CAF50', fontSize: 20, fontWeight: 'bold', marginTop: 12 }}>Send KAS</Text>
            <Text style={{ color: '#8BC34A', fontSize: 13, marginTop: 6 }}>Scan for nearby people to pay</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={{ backgroundColor: '#1A1A2A', borderWidth: 2, borderColor: '#4169E1', borderRadius: 16, padding: 24, alignItems: 'center' }}
            onPress={() => { setMode('receive'); startReceiving(userAddress, userName, receiveAmountKAS ? parseFloat(receiveAmountKAS) : undefined); }}
          >
            <Text style={{ fontSize: 40 }}>📥</Text>
            <Text style={{ color: '#4169E1', fontSize: 20, fontWeight: 'bold', marginTop: 12 }}>Receive KAS</Text>
            <Text style={{ color: '#87CEEB', fontSize: 13, marginTop: 6 }}>Broadcast your address to nearby senders</Text>
          </TouchableOpacity>

          <View style={{ marginTop: 20 }}>
            <Text style={{ color: '#888', fontSize: 12, marginBottom: 6 }}>Optional: Request specific amount</Text>
            <TextInput
              style={{ backgroundColor: '#1A1A1A', borderRadius: 10, padding: 14, color: '#FFF', fontSize: 16, borderWidth: 1, borderColor: '#333' }}
              placeholder="Amount (KAS) — leave blank for any"
              placeholderTextColor="#555"
              value={receiveAmountKAS}
              onChangeText={setReceiveAmountKAS}
              keyboardType="decimal-pad"
            />
          </View>
        </View>
      )}

      {/* Scanning mode — find payees */}
      {mode === 'scan' && (
        <ScrollView style={{ padding: 20 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 16 }}>
            {scanning && <ActivityIndicator color="#4CAF50" style={{ marginRight: 10 }} />}
            <Text style={{ color: '#4CAF50', fontSize: 16, fontWeight: 'bold' }}>
              {scanning ? `Scanning... (${payees.length} found)` : `Found ${payees.length} nearby`}
            </Text>
            <TouchableOpacity onPress={() => { setMode('choose'); stopScanning(); }} style={{ marginLeft: 'auto' }}>
              <Text style={{ color: '#FF6B6B', fontSize: 14 }}>Cancel</Text>
            </TouchableOpacity>
          </View>

          {payees.length === 0 && scanning && (
            <Text style={{ color: '#666', textAlign: 'center', marginTop: 40, fontSize: 14 }}>
              Looking for nearby KasVillage users...{'\n'}Make sure the receiver has Bluetooth on
            </Text>
          )}

          {payees.map(payee => (
            <TouchableOpacity
              key={payee.id}
              style={{
                backgroundColor: selectedPayee?.id === payee.id ? '#1A3A1A' : '#1A1A1A',
                borderWidth: 1, borderColor: selectedPayee?.id === payee.id ? '#4CAF50' : '#333',
                borderRadius: 12, padding: 16, marginBottom: 10,
              }}
              onPress={() => handleSelectPayee(payee)}
            >
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <View>
                  <Text style={{ color: '#FFF', fontSize: 16, fontWeight: 'bold' }}>{payee.displayName}</Text>
                  <Text style={{ color: '#888', fontSize: 11, marginTop: 4 }}>{payee.kaspaAddress.slice(0, 25)}...</Text>
                </View>
                <View style={{ alignItems: 'flex-end' }}>
                  {payee.requestedAmount && (
                    <Text style={{ color: '#D4AF37', fontSize: 14, fontWeight: 'bold' }}>{payee.requestedAmount} KAS</Text>
                  )}
                  <Text style={{ color: '#666', fontSize: 10 }}>Signal: {payee.rssi}dB</Text>
                </View>
              </View>
            </TouchableOpacity>
          ))}

          {/* Amount input + send button when payee selected */}
          {selectedPayee && (
            <View style={{ marginTop: 16, backgroundColor: '#1A2A1A', borderRadius: 12, padding: 16, borderWidth: 1, borderColor: '#4CAF50' }}>
              <Text style={{ color: '#4CAF50', fontSize: 14, fontWeight: 'bold', marginBottom: 10 }}>
                Sending to: {selectedPayee.displayName}
              </Text>
              <TextInput
                style={{ backgroundColor: '#0A0A0A', borderRadius: 10, padding: 14, color: '#FFF', fontSize: 20, fontWeight: 'bold', textAlign: 'center', borderWidth: 1, borderColor: '#333', marginBottom: 12 }}
                placeholder="0.00"
                placeholderTextColor="#555"
                value={amountKAS}
                onChangeText={setAmountKAS}
                keyboardType="decimal-pad"
              />
              <TouchableOpacity
                style={{ backgroundColor: amountKAS && !sending ? '#4CAF50' : '#333', borderRadius: 10, padding: 16, alignItems: 'center' }}
                onPress={handleConfirmPay}
                disabled={!amountKAS || sending}
              >
                {sending ? (
                  <ActivityIndicator color="#000" />
                ) : (
                  <Text style={{ color: amountKAS ? '#000' : '#666', fontSize: 16, fontWeight: 'bold' }}>
                    Send {amountKAS || '0'} {getNetworkFromAddress(userAddress) === 'mainnet' ? 'KAS' : 'tKAS'}
                  </Text>
                )}
              </TouchableOpacity>
            </View>
          )}
        </ScrollView>
      )}

      {/* Receiving mode — waiting for payment */}
      {mode === 'receive' && (
        <View style={{ padding: 20, alignItems: 'center' }}>
          <View style={{ backgroundColor: '#1A1A2A', borderWidth: 2, borderColor: '#4169E1', borderRadius: 16, padding: 24, alignItems: 'center', width: '100%' }}>
            {advertising && <ActivityIndicator color="#4169E1" size="large" style={{ marginBottom: 16 }} />}
            <Text style={{ color: '#4169E1', fontSize: 18, fontWeight: 'bold' }}>
              {advertising ? 'Broadcasting...' : 'Ready'}
            </Text>
            <Text style={{ color: '#87CEEB', fontSize: 13, marginTop: 8, textAlign: 'center' }}>
              Your address is visible to nearby senders via Bluetooth
            </Text>
            {receiveAmountKAS ? (
              <Text style={{ color: '#D4AF37', fontSize: 20, fontWeight: 'bold', marginTop: 16 }}>
                Requesting: {receiveAmountKAS} KAS
              </Text>
            ) : null}
            <Text style={{ color: '#666', fontSize: 11, marginTop: 12, textAlign: 'center' }} numberOfLines={2}>
              {userAddress}
            </Text>
          </View>

          <TouchableOpacity
            style={{ marginTop: 24, backgroundColor: '#333', borderRadius: 10, paddingVertical: 14, paddingHorizontal: 30 }}
            onPress={() => { stopReceiving(); setMode('choose'); }}
          >
            <Text style={{ color: '#FFF', fontSize: 14, fontWeight: '600' }}>Stop Receiving</Text>
          </TouchableOpacity>
        </View>
      )}
    </View>
  );
}
