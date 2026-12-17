// kv_deal_share.tsx - KV_DEAL_SHARE: send a deal step as ONE link or ONE colour-coded QR
// instead of copy-pasting long codes. Nothing about the codes themselves changes:
// the link and the QR carry exactly the text that "Copy" puts on the clipboard.
import React, { useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, Modal, Share, Alert } from 'react-native';
import QRCode from 'react-native-qrcode-svg';

// Same colours as the deal boxes (🟧 amber, 🟩 green, 🟪 purple, 🟦 blue).
// Dark shades on white so every phone camera can still read them.
export const KV_DEAL_COLORS: Record<string, { box: string; dark: string; name: string }> = {
  proposal: { box: '#2563EB', dark: '#1E3A8A', name: 'Blue - buyer\'s proposal' },
  templates: { box: '#F59E0B', dark: '#92400E', name: '🟧 Amber - safety net' },
  cosig: { box: '#16A34A', dark: '#14532D', name: '🟩 Green - buyer\'s approval' },
  kill: { box: '#9333EA', dark: '#4C1D95', name: '🟪 Purple - cancel ticket' },
  template: { box: '#0EA5E9', dark: '#0C4A6E', name: '🟦 Blue - release template' },
  response: { box: '#0EA5E9', dark: '#0C4A6E', name: '🟦 Blue - release signature' },
  releasekey: { box: '#CA8A04', dark: '#713F12', name: 'Gold - release key' },
  payload: { box: '#57534E', dark: '#1C1917', name: 'Deal code' },
};

/** Which step a copied deal text belongs to (from its title line or header). */
export function kvDealKind(text: string): string {
  const t = String(text || '');
  if (/Buyer's proposal|^KV\||\nKV\|/.test(t)) return 'proposal';
  if (/safety net|KV-STEP-2-TEMPLATES/.test(t)) return 'templates';
  if (/co-signature|KV-STEP-3-COSIG/.test(t)) return 'cosig';
  if (/cancel ticket|kill tx/.test(t)) return 'kill';
  if (/release template|KV-STEP-6-TEMPLATE\|/.test(t)) return 'template';
  if (/release signature|KV-STEP-6-RESPONSE/.test(t)) return 'response';
  if (/release key/.test(t)) return 'releasekey';
  return 'payload';
}
export function kvIsDealText(text: string): boolean {
  const t = String(text || '');
  return t.length > 40 && (/KasVillage deal|KV-STEP-|(^|\n)KV\||"txBody"|KVRK|RELEASE_KEY/.test(t));
}

// ---- link: kasvillage://deal?d=<base64url of the exact text> ----
const b64u = (s: string) => {
  const bytes = new TextEncoder().encode(s); let bin = ''; for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const unb64u = (s: string) => {
  const p = s.replace(/-/g, '+').replace(/_/g, '/'); const bin = atob(p + '==='.slice((p.length + 3) % 4));
  const bytes = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
};
export const kvDealLink = (text: string) => 'kasvillage://deal?d=' + b64u(String(text || ''));
export function kvDealFromLink(url: string): string | null {
  const m = /^kasvillage:\/\/deal\?d=([A-Za-z0-9_-]+)/.exec(String(url || '').trim());
  if (!m) return null; try { return unb64u(m[1]); } catch { return null; }
}

// ---- "Copied ✓" bar: every deal copy offers link + QR, without changing the copy itself ----
let _last = ''; const _subs = new Set<(t: string) => void>();
export function kvNoteDealCopy(text: string) { if (!kvIsDealText(text)) return; _last = text; _subs.forEach((f) => f(text)); }
/** Drop-in for expo-clipboard inside the deal screen: copies exactly as before, then offers link / QR. */
export function kvDealClipboard(real: any) {
  return { ...real, setStringAsync: async (t: string) => { const r = await real.setStringAsync(t); try { kvNoteDealCopy(t); } catch {} return r; } };
}

export const KvDealQrSheet: React.FC<{ text: string; visible: boolean; onClose: () => void }> = ({ text, visible, onClose }) => {
  const kind = kvDealKind(text); const col = KV_DEAL_COLORS[kind] || KV_DEAL_COLORS.payload;
  const big = text.length > 1100;
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.7)', justifyContent: 'center', padding: 18 }}>
        <View style={{ backgroundColor: '#fff', borderRadius: 18, padding: 16, borderWidth: 6, borderColor: col.box, alignItems: 'center' }}>
          <Text style={{ fontSize: 15, fontWeight: '800', color: col.dark, textAlign: 'center' }}>{col.name}</Text>
          <Text style={{ fontSize: 12, color: '#57534E', textAlign: 'center', marginTop: 2 }}>The other phone: Agreements → 📷 Scan deal code</Text>
          <View style={{ marginTop: 12, padding: 10, backgroundColor: '#fff' }}>
            <QRCode value={text} size={290} color={col.dark} backgroundColor="#FFFFFF" ecl="L" quietZone={10} />
          </View>
          {big ? <Text style={{ fontSize: 12, color: '#92400E', textAlign: 'center', marginTop: 6 }}>Big code: turn brightness up and hold the phones close - or use Send as link.</Text> : null}
          <TouchableOpacity onPress={onClose} style={{ marginTop: 12, minHeight: 46, alignSelf: 'stretch', borderRadius: 12, backgroundColor: col.box, alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ color: '#fff', fontWeight: '800', fontSize: 15 }}>Done</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
};

export async function kvSendDealLink(text: string) {
  const kind = kvDealKind(text); const col = KV_DEAL_COLORS[kind] || KV_DEAL_COLORS.payload;
  const link = kvDealLink(text);
  try {
    await Share.share({ message: 'KasVillage deal - ' + col.name + '\nTap to open in KasVillage:\n' + link + '\n\nIf the link does not open, copy this whole message and tap Paste in Agreements.\n\n' + text });
  } catch (e: any) { Alert.alert('Could not share', String(e?.message || e)); }
}

export const KvCopiedBar: React.FC = () => {
  const [text, setText] = useState(''); const [qr, setQr] = useState(false);
  useEffect(() => { const f = (t: string) => setText(t); _subs.add(f); return () => { _subs.delete(f); }; }, []);
  useEffect(() => { if (!text || qr) return; const t = setTimeout(() => setText(''), 20000); return () => clearTimeout(t); }, [text, qr]);
  if (!text) return null;
  const col = KV_DEAL_COLORS[kvDealKind(text)] || KV_DEAL_COLORS.payload;
  return (
    <>
      <View style={{ position: 'absolute', left: 12, right: 12, bottom: 24, zIndex: 50, backgroundColor: '#1C1917', borderRadius: 14, padding: 10, borderLeftWidth: 6, borderLeftColor: col.box, flexDirection: 'row', alignItems: 'center', elevation: 10 }}>
        <Text style={{ color: '#fff', fontSize: 13, fontWeight: '700', flex: 1 }}>Copied ✓  Or send it easier:</Text>
        <TouchableOpacity onPress={() => kvSendDealLink(text)} style={{ minHeight: 40, paddingHorizontal: 10, justifyContent: 'center', borderRadius: 10, backgroundColor: col.box, marginLeft: 6 }}>
          <Text style={{ color: '#fff', fontWeight: '800', fontSize: 12 }}>📤 Link</Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={() => setQr(true)} style={{ minHeight: 40, paddingHorizontal: 10, justifyContent: 'center', borderRadius: 10, backgroundColor: '#fff', marginLeft: 6 }}>
          <Text style={{ color: col.dark, fontWeight: '800', fontSize: 12 }}>▦ QR</Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={() => setText('')} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }} style={{ paddingHorizontal: 8 }}>
          <Text style={{ color: '#a8a29e', fontSize: 16 }}>✕</Text>
        </TouchableOpacity>
      </View>
      <KvDealQrSheet text={text} visible={qr} onClose={() => { setQr(false); setText(''); }} />
    </>
  );
};

/** "📷 Scan deal code": reads a deal QR and hands the text to the normal Paste routing. */
export const KvDealScanButton: React.FC<{ onText: (t: string) => void }> = ({ onText }) => {
  const _cam = (() => { try { return require('expo-camera'); } catch { return null; } })();
  const [open, setOpen] = useState(false); const [ok, setOk] = useState(false); const [done, setDone] = useState(false);
  const start = async () => {
    try { const r = await _cam?.Camera?.requestCameraPermissionsAsync?.(); setOk(r?.status === 'granted'); if (r?.status !== 'granted') { Alert.alert('Camera needed', 'Allow the camera to scan the deal code.'); return; } } catch { return; }
    setDone(false); setOpen(true);
  };
  return (
    <>
      <TouchableOpacity onPress={start} style={{ minHeight: 44, borderRadius: 12, borderWidth: 1.5, borderColor: '#4f46e5', alignItems: 'center', justifyContent: 'center', marginVertical: 6, backgroundColor: '#fff' }}>
        <Text style={{ color: '#4f46e5', fontWeight: '800', fontSize: 14 }}>📷 Scan deal code</Text>
      </TouchableOpacity>
      <Modal visible={open} animationType="slide" onRequestClose={() => setOpen(false)}>
        <View style={{ flex: 1, backgroundColor: '#000' }}>
          {_cam?.CameraView && ok ? (
            <_cam.CameraView style={{ flex: 1 }} barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
              onBarcodeScanned={(e: any) => { if (done) return; const d = String(e?.data || ''); const t = kvDealFromLink(d) || d; if (!kvIsDealText(t) && t.indexOf('KV|') < 0) return; setDone(true); setOpen(false); onText(t); }} />
          ) : <Text style={{ color: '#fff', margin: 30 }}>Camera not available.</Text>}
          <Text style={{ color: '#fff', textAlign: 'center', padding: 10 }}>Point at the coloured deal code on the other phone</Text>
          <TouchableOpacity onPress={() => setOpen(false)} style={{ minHeight: 52, alignItems: 'center', justifyContent: 'center', backgroundColor: '#1C1917' }}>
            <Text style={{ color: '#fff', fontWeight: '800', fontSize: 16 }}>Cancel</Text>
          </TouchableOpacity>
        </View>
      </Modal>
    </>
  );
};
