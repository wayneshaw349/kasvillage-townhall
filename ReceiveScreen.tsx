// ============================================================================
// KASVILLAGE - RECEIVE KAS SCREEN
// ============================================================================

import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  Dimensions,
  PixelRatio,
  Modal,
  ScrollView,
  Share,
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import QRCode from 'react-native-qrcode-svg';
import * as SecureStore from 'expo-secure-store';
import {
  Copy,
  Share as ShareIcon,
  CheckCircle,
  X,
} from 'lucide-react-native';

import { getBalance, formatKAS } from './kaspa_unified';
import { useKaspaPrice } from './useKaspaPrice';
import KvQuote from './kv_quotes'; // KV_QUOTES
import { useStreamer, isStreamer, maskAddr, STREAMER_BAL, STREAMER_USD } from './streamer_mode'; // KV_STREAMER

const SECURESTORE_KEYS = {
  KASPA_ADDRESS: 'kv_kaspa_address',
  PUBLIC_KEY: 'kv_public_key',
};

const { width: SCREEN_WIDTH } = Dimensions.get('window');
const scale = Math.min(SCREEN_WIDTH / 393, 1.2);
const rs = {
  s: (size: number) => Math.round(size * scale),
  font: (size: number) => Math.round(size * scale * (PixelRatio.getFontScale() > 1 ? 0.9 : 1)),
};

const COLORS = {
  background: '#0a0a0a',
  cardBg: '#1a1a2e',
  primary: '#49d6aa',
  text: '#ffffff',
  textMuted: '#888888',
  border: '#333333',
  success: '#2ecc71',
};

export interface ReceiveScreenProps {
  visible: boolean;
  onClose: () => void;
  myAddress?: string;
}

export function ReceiveScreen({ visible, onClose, myAddress }: ReceiveScreenProps) {
  const [address, setAddress] = useState<string | null>(myAddress || null);
  const [vaultAddr, setVaultAddr] = useState<string | null>(null);
  const [hashedAddr, setHashedAddr] = useState<string | null>(null); // KV_HOME_LANE: hashed receive address (kaspa:p...)
  const [seedStatus, setSeedStatus] = useState<'none' | 'unverified' | 'active'>('none'); // KV_LANE_SEED
  const [seedScan, setSeedScan] = useState(false);
  const [idAnchor, setIdAnchor] = useState<'unknown' | 'none' | 'committed' | 'foreign' | 'busy'>('unknown'); // KV_ID_COMMIT
  const _cam = React.useMemo(() => { try { return require('expo-camera'); } catch { return null; } }, []);
  const seedLock = React.useRef(false);
  const [recvSource, setRecvSource] = useState<'hot' | 'vault'>('hot');
  const [balance, setBalance] = useState<bigint>(0n);
  const [copied, setCopied] = useState(false);
  const __sm = useStreamer();
  const { usdPerKas } = useKaspaPrice();

  useEffect(() => {
    if (!visible) return;
    (async () => {
      const addr = myAddress || await SecureStore.getItemAsync(SECURESTORE_KEYS.KASPA_ADDRESS);
      try { setVaultAddr((await require('./kv_vault_active').kvVaultAddrActive()) || null); } catch {} // KV_VAULT_ACTIVE
      if (addr) {
        setAddress(addr);
        // KV_HOME_LANE: the hot wallet receives behind a hash - no pubkey on display
        try { setHashedAddr(await require('./kv_home_lane').kvRecvAddress(addr.startsWith('kaspatest:') ? 'testnet-10' : 'mainnet')); } catch {}
        try { setSeedStatus(await require('./kv_home_lane').kvLaneSeedStatus()); } catch {} // KV_LANE_SEED
      // balance now loaded by toggle-aware effect below
      }
    })();
  }, [visible, myAddress]);

  // recvBalEffect: balance follows the Hot/Vault toggle, REST-based
  useEffect(() => {
    const a = recvSource === 'vault' ? vaultAddr : address;
    if (!visible || !a) { return; }
    (async () => {
      try {
        const prefix = a.startsWith('kaspatest:') ? 'api-tn10' : 'api';
        const resp = await fetch('https://' + prefix + '.kaspa.org/addresses/' + a + '/balance');
        if (resp.ok) {
          const data = await resp.json();
          let _b = BigInt(data.balance || '0');
          if (recvSource === 'hot') { try { _b += await require('./kv_home_lane').kvLaneExtraSompi(a.startsWith('kaspatest:') ? 'testnet-10' : 'mainnet'); } catch {} } // KV_HOME_LANE
          setBalance(_b);
        }
      } catch {}
    })();
  }, [visible, recvSource, address, vaultAddr]);

  // KV_HOME_LANE: rotate to a brand-new hashed receive address
  const handleFreshAddress = async () => {
    if (!address) return;
    try {
      const nx = await require('./kv_home_lane').kvRecvAddress(address.startsWith('kaspatest:') ? 'testnet-10' : 'mainnet', true);
      // AUDIT 2026-12-07: an address that was never used is already fresh - it stays
      if (nx && nx === hashedAddr) require('react-native').Alert.alert('Already fresh', 'This address has never been used, so it is still fresh. A new one appears once it receives a payment.');
      setHashedAddr(nx);
    } catch {}
  };

  const handleCopy = async () => {
    if (!shownAddress) return;
    await Clipboard.setStringAsync(shownAddress);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleShare = async () => {
    if (!shownAddress) return;
    if (isStreamer()) return;
    // KV_ADDR_PROOF: a hidden address carries a signed owner proof so the payer's phone can
    // check your reputation by public key (Copy stays the plain address)
    let proof = '';
    if (recvSource === 'hot' && hashedAddr && shownAddress === hashedAddr) {
      try { proof = (await require('./kv_home_lane').kvSignAddrProof(hashedAddr)) || ''; } catch {}
    }
    await Share.share({ message: `My Kaspa address: ${shownAddress}` + (proof ? `\n\nKasVillage owner proof (paste this whole message into Send):\n${proof}` : '') });
  };

  // KV_LANE_SEED: print the seed card, then scan it back from paper to activate
  const handleSeedPrint = async () => {
    let Print: any = null; try { if (require('expo-modules-core').requireOptionalNativeModule('ExpoPrint')) Print = require('expo-print'); } catch {}
    if (!Print?.printAsync) { require('react-native').Alert.alert('Printing not available', 'This build cannot print yet. Update the app build first.'); return; }
    const html = await require('./kv_home_lane').kvLaneSeedCardHtml();
    if (!html) { require('react-native').Alert.alert('Seed', 'Could not prepare the seed card.'); return; }
    try { await Print.printAsync({ html }); } catch {}
    try { setSeedStatus(await require('./kv_home_lane').kvLaneSeedStatus()); } catch {}
    require('react-native').Alert.alert('Now prove the print', 'Scan the printed card (from PAPER, not a screen). Only then does the new seed go live - identity backup cards alone cannot recover seed coins.',
      [{ text: 'Later' }, { text: 'Scan now', onPress: async () => { try { const r = await _cam?.Camera?.requestCameraPermissionsAsync?.(); if (r?.status === 'granted') setSeedScan(true); } catch {} } }]);
  };
  const handleSeedScanned = async (data: string) => {
    if (seedLock.current) return; seedLock.current = true;
    try {
      const net = (address || '').startsWith('kaspatest:') ? 'testnet-10' : 'mainnet';
      const r = await require('./kv_home_lane').kvLaneSeedScan(data, net);
      if (r.error) { require('react-native').Alert.alert('Seed card', r.error); return; }
      setSeedScan(false);
      try { setSeedStatus(await require('./kv_home_lane').kvLaneSeedStatus()); } catch {}
      try { setHashedAddr(await require('./kv_home_lane').kvRecvAddress(net)); } catch {}
      require('react-native').Alert.alert(r.already ? 'Already active' : r.imported ? 'Seed restored' : 'Seed active',
        r.imported ? 'Your seed coins will appear after the scan finishes.' : 'New hidden addresses now come from your money seed - independent of your identity key. Keep the card safe and APART from your identity backup.');
    } finally { setTimeout(() => { seedLock.current = false; }, 1200); }
  };

  const shownAddress = recvSource === 'vault' ? (vaultAddr || address) : (hashedAddr || address); // KV_HOME_LANE: hot receives behind a hash
  const shortAddress = shownAddress
    ? shownAddress.slice(0, 20) + '...' + shownAddress.slice(-12)
    : '';

  if (!visible) return null;

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet">
      <View style={styles.container}>
        <View style={styles.header}>
          <Text style={styles.headerTitle}>Receive KASPA</Text>
          <TouchableOpacity onPress={onClose}>
            <X size={rs.s(24)} color={COLORS.textMuted} />
          </TouchableOpacity>
        </View>

        <ScrollView style={styles.content}>
          {require('./kv_tutorial').kvIsTutorial() ? (
            <View style={{ backgroundColor: '#2b2410', borderWidth: 1, borderColor: '#D4AF37', borderRadius: 8, padding: 8, marginBottom: 10 }}>
              <Text style={{ color: '#D4AF37', fontSize: 11, fontWeight: 'bold', textAlign: 'center' }}>🎓 TUTORIAL — practice only. Go Real on the Dashboard before sharing this address to get paid.</Text>
              {/* KV_PRACTICE: watch a payment arrive */}
              <Text style={{ color: '#e9dfc0', fontSize: 12, textAlign: 'center', marginTop: 6 }}>{'Practice: in real life you show this QR (or copy the address) and the other person pays it. Tap below and a pretend neighbor pays you.'}</Text>
              <TouchableOpacity onPress={async () => {
                const tu = require('./kv_tutorial');
                require('react-native').Alert.alert('Waiting for payment…', 'A neighbor is scanning your QR. It arrives in a couple of seconds.');
                const tx = await tu.kvPracticeIncoming();
                require('react-native').Alert.alert('💰 Payment received', tx.who + ' paid you ' + tx.kas + ' KAS.\n\nPractice balance: ' + tu.kvPracticeBalance().toFixed(2) + ' KAS. It also shows in History.\n\nIn real mode it would land at a fresh hidden address, so payments can\'t be linked together.');
              }} style={{ marginTop: 8, backgroundColor: '#D4AF37', borderRadius: 8, paddingVertical: 10, alignItems: 'center' }}>
                <Text style={{ color: '#000', fontWeight: 'bold', fontSize: 13 }}>Simulate a neighbor paying me</Text>
              </TouchableOpacity>
            </View>
          ) : null}
          {vaultAddr ? (
        <View style={{ flexDirection: 'row', gap: 8, marginBottom: 12, justifyContent: 'center' }}>
          {([['hot', 'Hot Wallet'], ['vault', 'Vault']] as const).map(([src, label]) => (
            <TouchableOpacity
              key={src}
              onPress={() => setRecvSource(src)}
              style={{ paddingVertical: 8, paddingHorizontal: 16, borderRadius: 12, borderWidth: 1,
                borderColor: recvSource === src ? '#49d6aa' : '#333',
                backgroundColor: recvSource === src ? '#12241d' : 'transparent' }}
            >
              <Text style={{ color: recvSource === src ? '#49d6aa' : '#AAA', fontWeight: recvSource === src ? '700' : '400' }}>
                {label}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      ) : null}
      {address && !__sm && (
            <View style={styles.qrContainer}>
              <View style={styles.qrWrapper}>
                <QRCode
                  value={shownAddress || address}
                  size={rs.s(200)}
                  backgroundColor={COLORS.cardBg}
                  color={COLORS.primary}
                />
              </View>
            </View>
          )}

          <View style={styles.addressBox}>
            <Text style={styles.addressLabel}>Your Kaspa Address</Text>
            <Text style={styles.addressText} selectable={!__sm}>{__sm ? maskAddr(shownAddress) : shortAddress}</Text>

            <View style={styles.addressActions}>
              <TouchableOpacity style={styles.actionBtn} onPress={handleCopy}>
                {copied ? (
                  <CheckCircle size={rs.s(20)} color={COLORS.success} />
                ) : (
                  <Copy size={rs.s(20)} color={COLORS.primary} />
                )}
                <Text style={styles.actionBtnText}>{copied ? 'Copied!' : 'Copy'}</Text>
              </TouchableOpacity>

              <TouchableOpacity style={styles.actionBtn} onPress={handleShare}>
                <ShareIcon size={rs.s(20)} color={COLORS.primary} />
                <Text style={styles.actionBtnText}>Share</Text>
              </TouchableOpacity>
            </View>
            {recvSource === 'hot' && hashedAddr ? (
              <TouchableOpacity onPress={handleFreshAddress} style={{ marginTop: rs.s(10), alignSelf: 'center' }}>
                <Text style={{ color: COLORS.primary, fontSize: rs.font(12) }}>↻ Fresh address</Text>
              </TouchableOpacity>
            ) : null}
          </View>

          <View style={styles.balanceBox}>
            <Text style={styles.balanceLabel}>Current Balance</Text>
            <Text style={styles.balanceAmount}>{__sm ? STREAMER_BAL : formatKAS(balance)}</Text>
            {usdPerKas && !__sm ? (
              <Text style={styles.balanceUsd}>
                {String.fromCharCode(8776)} {'$' + (Number(balance) / 1e8 * usdPerKas).toFixed(2)} USD
              </Text>
            ) : null}
          </View>

          <View style={styles.infoBox}>
            {((shownAddress || '').split(':')[1] || '')[0] === 'p' ? ( /* KV_VAULT_P2SH: any hidden address (hot or new vault) */
              <>
                <Text style={styles.infoTitle}>Hidden Address</Text>
                <Text style={styles.infoText}>
                  {'This address shows only a hash on chain - no public key until the moment you spend.' + (recvSource === 'hot' ? ' Your older kaspa:q address still works and its coins spend together with these.' : '')}
                </Text>
              </>
            ) : (
              <>
                <Text style={styles.infoTitle}>Standard Address</Text>
                <Text style={styles.infoText}>
                  Your Kaspa address is public. Anyone can see your balance and transaction history.
                </Text>
              </>
            )}
          </View>
          {recvSource === 'hot' && !require('./kv_tutorial').kvIsTutorial() ? (
            <View style={styles.infoBox}>
              <Text style={styles.infoTitle}>Money seed {seedStatus === 'active' ? '✓ separate from identity' : ''}</Text>
              {seedStatus === 'active' ? (
                <>
                <Text style={styles.infoText}>Your hidden addresses derive from a seed that never touches the chain. Reprint the card anytime; store it apart from your identity backup.</Text>
                <Text style={[styles.infoText, { marginTop: rs.s(8) }]}>{idAnchor === 'committed' ? 'Identity anchor ✓ - your next identity key is committed on chain, and the proof bundle on this phone outlives pruning. Export it now and keep a copy off-phone. Your records also carry one-time hash links from the seed (identity = signature + seed), so a cracked key alone cannot forge them.'
                  : idAnchor === 'foreign' ? '⚠ A DIFFERENT identity commitment exists on chain. Investigate before trusting this identity.'
                  : idAnchor === 'none' ? 'Identity anchor: not yet published. One small tx commits the hash of your NEXT identity key (derived from the seed) - a thief who someday cracks your public key still cannot claim your name.'
                  : idAnchor === 'busy' ? '⏳ Working… reading the Kaspa chain, building your proof and asking Bitcoin timestamp servers. This can take up to 15 seconds - please wait.'
                  : 'Identity anchor: tap Check to read the chain.'}</Text>
                <View style={{ flexDirection: 'row', gap: rs.s(10), marginTop: rs.s(8) }}>
                  {idAnchor !== 'committed' ? (
                    <TouchableOpacity style={[styles.actionBtn, { flex: 1 }]} disabled={idAnchor === 'busy'} onPress={async () => {
                      setIdAnchor('busy');
                      try { const st = await require('./kv_id_commit').kvIdCommitStatus(); setIdAnchor(st.state);
                        if ((st as any).merkleMismatch) require('react-native').Alert.alert('Report this', 'Proof bundle captured but the recomputed merkle root does not match the live block header. Raw materials kept - do not trust the bundle until resolved.');
                        if ((st as any).chainConflict) require('react-native').Alert.alert('Report this', 'The hash chain in your on-chain anchor does NOT match the chain pinned on this phone. If you did not re-anchor yourself, treat this identity as under attack.'); }
                      catch (e: any) { setIdAnchor('unknown'); require('react-native').Alert.alert('Identity anchor', String(e?.message || e)); }
                    }}><Text style={styles.actionBtnText}>{idAnchor === 'busy' ? '…' : 'Check'}</Text></TouchableOpacity>
                  ) : null}
                  {idAnchor === 'committed' ? (
                    <TouchableOpacity style={[styles.actionBtn, { flex: 2 }]} onPress={async () => {
                      const j = await require('./kv_id_spv').kvIdProofExport();
                      if (!j) { require('react-native').Alert.alert('Proof', 'No proof bundle stored yet - tap Check first (while the anchor tx is fresh).'); return; }
                      const v = require('./kv_id_spv').kvIdProofVerify(JSON.parse(j));
                      // KV_EVIDENCE: the anchor plus every other identity record (pledge, retirement, notices) with their proofs
                      let all = j; let n = 0;
                      try { all = await require('./kv_evidence').kvEvidenceExport(); n = JSON.parse(all).records.length; } catch {}
                      await Share.share({ message: 'KasVillage identity evidence (anchor' + (n ? ' + ' + n + ' record' + (n === 1 ? '' : 's') : '') + '; verifies without KasVillage' + (v.ok ? '' : ' - WARNING: a check failed, see checks') + '):\n' + all });
                    }}><Text style={styles.actionBtnText}>Export proof</Text></TouchableOpacity>
                  ) : null}
                  {idAnchor === 'committed' ? (
                    <TouchableOpacity style={[styles.actionBtn, { flex: 2 }]} onPress={async () => {
                      // KV_BLOCK_POW + KV_OTS + KV_PROOF_LINK: refresh (adds header / stamps / upgrades), then report by name
                      try { await require('./kv_id_commit').kvIdCommitStatus(); } catch {}
                      const SPV = require('./kv_id_spv');
                      const p = await SPV.kvStoredIdProof();
                      if (!p) { require('react-native').Alert.alert('Proof', 'No proof bundle stored yet.'); return; }
                      const v = SPV.kvIdProofVerify(p); const c: any = v.checks;
                      let btc = '';
                      try { if (p.ots?.otsHex && require('./kv_ots').kvOtsInfo(p.ots.otsHex).bitcoin.length) { const r = await require('./kv_ots').kvOtsCheckBitcoin(p.ots.otsHex); btc = r.map((x: any) => x.ok === true ? ' ✓ confirmed on ' + x.source : x.ok === false ? ' ✗ DOES NOT MATCH ' + x.source : ' (explorer unreachable)').join(''); } } catch {}
                      require('react-native').Alert.alert(v.ok ? 'Proof checks ✓' : 'Report this',
                        'Kaspa: ' + (c.proofOfWork === true ? 'block hash recomputed, proof-of-work verified (' + c.workBits + ')' : String(c.headerPowBinding || 'work check FAILED')) +
                        '\n\nBitcoin timestamp: ' + String(c.bitcoinTimestamp) + btc +
                        '\n\nLinked to: ' + String(c.linkedTo) +
                        (v.ok ? '' : '\n\nFailed: ' + Object.keys(c).filter((k) => c[k] === false).join(', ')));
                    }}><Text style={styles.actionBtnText}>Proof status</Text></TouchableOpacity>
                  ) : null}
                  {idAnchor === 'none' ? (
                    <TouchableOpacity style={[styles.actionBtn, { flex: 2 }]} onPress={() => {
                      require('react-native').Alert.alert('Anchor your identity?', 'Publishes one small record (0.2 KAS self-send + fee): the hash of your NEXT identity key, derived from your money seed. Earliest commitment wins - do this while your identity key is safe.',
                        [{ text: 'Cancel', style: 'cancel' }, { text: 'Anchor', onPress: async () => {
                          setIdAnchor('busy');
                          const r = await require('./kv_id_commit').kvIdPublishCommit().catch((e: any) => ({ error: String(e?.message || e) }));
                          if (r.error) { setIdAnchor('none'); require('react-native').Alert.alert('Not anchored', r.error); }
                          else { setIdAnchor('committed'); require('react-native').Alert.alert(r.already ? 'Already anchored' : 'Anchored', (r.merkleMismatch ? 'WARNING: the proof bundle\'s merkle check failed - report this. Otherwise: ' : '') + 'Your name now belongs to whoever holds the money seed - not to whoever cracks the old key. Tap Export proof and keep a copy off-phone.'); }
                        } }]);
                    }}><Text style={styles.actionBtnText}>Anchor identity</Text></TouchableOpacity>
                  ) : null}
                </View>
                </>
              ) : (
                <Text style={styles.infoText}>{seedStatus === 'unverified'
                  ? 'Seed created but NOT active: scan the printed card from paper to finish.'
                  : 'Today your hidden addresses derive from your identity key. One printed card gives the money its own root - an attacker who someday cracks your public identity key still could not find or take these coins.'}</Text>
              )}
              {seedScan && _cam?.CameraView ? (
                <View style={{ height: rs.s(220), borderRadius: rs.s(12), overflow: 'hidden', marginTop: rs.s(10) }}>
                  <_cam.CameraView style={{ flex: 1 }} barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
                    onBarcodeScanned={(e: any) => { const d = String(e?.data || ''); if (d.startsWith('KVLS1|')) handleSeedScanned(d); }} />
                </View>
              ) : null}
              <View style={{ flexDirection: 'row', gap: rs.s(10), marginTop: rs.s(10) }}>
                {seedStatus !== 'active' || !seedScan ? (
                  <TouchableOpacity style={[styles.actionBtn, { flex: 1 }]} onPress={handleSeedPrint}>
                    <Text style={styles.actionBtnText}>{seedStatus === 'none' ? 'Print seed card' : 'Reprint card'}</Text>
                  </TouchableOpacity>
                ) : null}
                {seedStatus !== 'active' ? (
                  <TouchableOpacity style={[styles.actionBtn, { flex: 1 }]} onPress={async () => { if (seedScan) { setSeedScan(false); return; } try { const r = await _cam?.Camera?.requestCameraPermissionsAsync?.(); if (r?.status === 'granted') setSeedScan(true); else require('react-native').Alert.alert('Camera', 'Camera permission is needed to scan the card.'); } catch {} }}>
                    <Text style={styles.actionBtnText}>{seedScan ? 'Stop scanning' : 'Scan seed card'}</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            </View>
          ) : null}
          <KvQuote />
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.background },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: rs.s(16), borderBottomWidth: 1, borderBottomColor: COLORS.border },
  headerTitle: { fontSize: rs.font(20), fontWeight: 'bold', color: COLORS.text },
  content: { flex: 1, padding: rs.s(16) },

  qrContainer: { alignItems: 'center', marginBottom: rs.s(20), marginTop: rs.s(12) },
  qrWrapper: { padding: rs.s(16), backgroundColor: COLORS.cardBg, borderRadius: rs.s(16), borderWidth: 2, borderColor: COLORS.primary },

  addressBox: { backgroundColor: COLORS.cardBg, borderRadius: rs.s(12), padding: rs.s(16), marginBottom: rs.s(16) },
  addressLabel: { color: COLORS.textMuted, fontSize: rs.font(12), marginBottom: rs.s(8) },
  addressText: { color: COLORS.text, fontSize: rs.font(14), fontFamily: 'monospace' },
  addressActions: { flexDirection: 'row', gap: rs.s(12), marginTop: rs.s(12) },
  actionBtn: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: rs.s(6), padding: rs.s(10), backgroundColor: '#49d6aa10', borderRadius: rs.s(8) },
  actionBtnText: { color: COLORS.primary, fontSize: rs.font(13), fontWeight: '500' },

  balanceBox: { backgroundColor: COLORS.cardBg, borderRadius: rs.s(12), padding: rs.s(16), marginBottom: rs.s(16), alignItems: 'center' },
  balanceLabel: { color: COLORS.textMuted, fontSize: rs.font(12) },
  balanceAmount: { color: COLORS.text, fontSize: rs.font(28), fontWeight: 'bold', marginTop: rs.s(4) },
  balanceUsd: { color: COLORS.textMuted, fontSize: rs.font(14), marginTop: rs.s(4) },

  infoBox: { backgroundColor: COLORS.cardBg, borderRadius: rs.s(12), padding: rs.s(16), marginBottom: rs.s(24) },
  infoTitle: { color: COLORS.text, fontSize: rs.font(14), fontWeight: '600', marginBottom: rs.s(8) },
  infoText: { color: COLORS.textMuted, fontSize: rs.font(12), lineHeight: rs.font(18) },
});

export default ReceiveScreen;