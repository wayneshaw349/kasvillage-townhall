// kv_met_card.tsx - KV_MET UI: optional "Met in person" - two phones scan each other face to face.
import React, { useEffect, useRef, useState } from 'react';
import { View, Text, TouchableOpacity, Alert, Switch } from 'react-native';
import QRCode from 'react-native-qrcode-svg';
import * as M from './kv_met';

const C = { card: '#FFFFFF', inner: '#F5F3FF', line: '#DDD6FE', text: '#1C1917', sub: '#6B7280', accent: '#7C3AED', good: '#15803D', bad: '#B91C1C' };
type Mode = 'idle' | 'show' | 'scanReply' | 'scanOffer' | 'showReply' | 'done';

export const KvMetInPerson: React.FC<{ onDone?: () => void }> = ({ onDone }) => {
  const _cam = (() => { try { return require('expo-camera'); } catch { return null; } })();
  const [camOk, setCamOk] = useState(false);
  const [mode, setMode] = useState<Mode>('idle');
  const [qr, setQr] = useState('');
  const [left, setLeft] = useState(0);
  const [msg, setMsg] = useState('');
  const [people, setPeople] = useState(0);
  const [list, setList] = useState<M.KvMetRecord[]>([]);
  const [share, setShare] = useState(false);
  const lock = useRef(false);

  const refresh = async () => { setPeople(await M.kvMetPeople()); setList(await M.kvMetList()); setShare(await M.kvMetShareOn()); };
  useEffect(() => { refresh(); }, []);
  useEffect(() => { // countdown for the 2-minute window
    if (mode !== 'show' && mode !== 'scanReply') return;
    const t = setInterval(() => setLeft((s) => Math.max(0, s - 1)), 1000); return () => clearInterval(t);
  }, [mode]);
  const askCam = async () => { try { const r = await _cam?.Camera?.requestCameraPermissionsAsync?.(); setCamOk(r?.status === 'granted'); return r?.status === 'granted'; } catch { return false; } };

  const start = async () => {
    try { setQr(await M.kvMetOffer()); setLeft(Math.round(M.KV_MET_FRESH_MS / 1000)); setMsg(''); setMode('show'); }
    catch (e: any) { Alert.alert('Cannot start', String(e?.message || e)); }
  };
  const scanTheirs = async () => { if (await askCam()) { lock.current = false; setMsg(''); setMode('scanOffer'); } else Alert.alert('Camera needed', 'Allow the camera to scan their code.'); };
  const scanReply = async () => { if (await askCam()) { lock.current = false; setMode('scanReply'); } else Alert.alert('Camera needed', 'Allow the camera to scan their reply.'); };

  const onScan = async (d: string) => {
    if (lock.current) return; lock.current = true;
    if (mode === 'scanOffer' && d.startsWith('KVMET1|')) {
      const r = await M.kvMetAnswer(d);
      if ('error' in r) { setMsg('⚠ ' + r.error); setMode('idle'); return; }
      setQr(r.reply); setMode('showReply'); refresh(); return;
    }
    if (mode === 'scanReply' && d.startsWith('KVMET2|')) {
      const r = await M.kvMetFinish(d);
      if ('error' in r) { setMsg('⚠ ' + r.error); setMode('idle'); return; }
      setMode('done'); refresh(); return;
    }
    lock.current = false; // not the code we wait for - keep scanning
  };

  const Btn = ({ label, onPress, solid }: { label: string; onPress: () => void; solid?: boolean }) => (
    <TouchableOpacity onPress={onPress} style={{ flex: 1, minHeight: 48, borderRadius: 12, alignItems: 'center', justifyContent: 'center', marginTop: 10, marginHorizontal: 4, backgroundColor: solid ? C.accent : 'transparent', borderWidth: solid ? 0 : 1.5, borderColor: C.accent }}>
      <Text style={{ color: solid ? '#fff' : C.accent, fontWeight: '800', fontSize: 14 }}>{label}</Text>
    </TouchableOpacity>
  );
  const Cam = () => (_cam?.CameraView && camOk ? (
    <View style={{ height: 260, borderRadius: 12, overflow: 'hidden', marginTop: 10 }}>
      <_cam.CameraView style={{ flex: 1 }} barcodeScannerSettings={{ barcodeTypes: ['qr'] }} onBarcodeScanned={(e: any) => onScan(String(e?.data || ''))} />
    </View>
  ) : <Text style={{ color: C.sub, marginTop: 10 }}>Camera not available.</Text>);
  const Code = ({ value }: { value: string }) => (
    <View style={{ alignItems: 'center', marginTop: 12, padding: 14, backgroundColor: '#fff', borderRadius: 12 }}>
      <QRCode value={value} size={220} />
    </View>
  );

  return (
    <View style={{ backgroundColor: C.card, borderRadius: 16, padding: 16, borderWidth: 1, borderColor: C.line, marginBottom: 16 }}>
      <Text style={{ fontSize: 17, fontWeight: '800', color: C.text }}>🤝 Met in person <Text style={{ fontSize: 12, color: C.sub, fontWeight: '600' }}>(optional)</Text></Text>
      <Text style={{ fontSize: 13, color: C.sub, marginTop: 4, lineHeight: 19 }}>
        Prove you met someone face to face: your two phones scan each other. Bots and fake accounts can't do this. Nothing is posted anywhere - the proof stays on your two phones.
      </Text>
      <View style={{ backgroundColor: C.inner, borderRadius: 12, padding: 12, marginTop: 10, flexDirection: 'row', alignItems: 'center' }}>
        <Text style={{ fontSize: 22, marginRight: 10 }}>🤝</Text>
        <Text style={{ color: C.text, fontSize: 14, fontWeight: '700', flex: 1 }}>{people ? 'You met ' + people + ' ' + (people === 1 ? 'person' : 'people') + ' in person' : 'No in-person meetings yet'}</Text>
      </View>

      {mode === 'idle' || mode === 'done' ? (
        <>
          {mode === 'done' ? <Text style={{ color: C.good, fontWeight: '800', marginTop: 10 }}>✓ Done - you both now hold proof you met.</Text> : null}
          {msg ? <Text style={{ color: C.bad, marginTop: 10 }}>{msg}</Text> : null}
          <Text style={{ color: C.text, fontSize: 13, marginTop: 12, lineHeight: 19 }}>{'One person taps "I\'ll show my code", the other taps "Scan their code". Takes about 10 seconds.'}</Text>
          <View style={{ flexDirection: 'row', marginHorizontal: -4 }}>
            <Btn label="I'll show my code" onPress={start} solid />
            <Btn label="Scan their code" onPress={scanTheirs} />
          </View>
        </>
      ) : null}

      {mode === 'show' ? (
        <>
          <Text style={{ color: C.text, fontWeight: '700', marginTop: 12 }}>1. Let them scan this ({left}s left)</Text>
          <Code value={qr} />
          <Btn label="2. Now scan their reply" onPress={scanReply} solid />
          <Btn label="Cancel" onPress={() => setMode('idle')} />
        </>
      ) : null}
      {mode === 'scanReply' ? (<><Text style={{ color: C.text, fontWeight: '700', marginTop: 12 }}>Scan the reply on their screen ({left}s left)</Text><Cam /><Btn label="Cancel" onPress={() => setMode('idle')} /></>) : null}
      {mode === 'scanOffer' ? (<><Text style={{ color: C.text, fontWeight: '700', marginTop: 12 }}>Scan the code on their screen</Text><Cam /><Btn label="Cancel" onPress={() => setMode('idle')} /></>) : null}
      {mode === 'showReply' ? (
        <>
          <Text style={{ color: C.good, fontWeight: '800', marginTop: 12 }}>✓ Their code checks out. Now let them scan your reply:</Text>
          <Code value={qr} />
          <Btn label="They scanned it - done" onPress={() => { setMode('done'); onDone && onDone(); }} solid />
        </>
      ) : null}

      <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 14, borderTopWidth: 1, borderTopColor: C.line, paddingTop: 10 }}>
        <View style={{ flex: 1 }}>
          <Text style={{ color: C.text, fontSize: 14, fontWeight: '700' }}>Include meetings in my shared record</Text>
          <Text style={{ color: C.sub, fontSize: 12 }}>Off = private (default). On = when you share your record, it includes these meetings so others can check them. It shows the other phones' public keys, never names.</Text>
        </View>
        <Switch value={share} onValueChange={async (v) => { setShare(v); await M.kvMetSetShare(v); }} />
      </View>
      {list.length ? (
        <View style={{ marginTop: 10 }}>
          {list.slice(0, 5).map((r) => (
            <Text key={r.reply} style={{ color: C.sub, fontSize: 12, marginTop: 2 }}>{'🤝 ' + (r.withAddr ? r.withAddr.slice(0, 14) + '…' + r.withAddr.slice(-4) : r.with.slice(0, 12) + '…') + ' · ' + new Date(r.t).toLocaleDateString()}</Text>
          ))}
        </View>
      ) : null}
    </View>
  );
};
