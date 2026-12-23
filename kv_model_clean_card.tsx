// kv_model_clean_card.tsx - KV_GLB_CLEAN: Workspace "Make a 3D model game-safe" card.
// Pick a .glb (e.g. from Tripo) -> the phone reads its texture once, turns it into a few plain colours,
// and saves a new .glb with no pictures inside, ready to embed in a game. Nothing is uploaded.
import React, { useState } from 'react';
import { View, Text, TouchableOpacity, ActivityIndicator, Alert, Share } from 'react-native';

type Res = { name: string; uri: string; b64: string; palette: string[]; triangles: number; bytesIn: number; bytesOut: number; hadTexture: boolean };
const mb = (n: number) => (n / 1048576).toFixed(n < 1048576 ? 2 : 1) + ' MB';

export const KvModelCleanCard: React.FC = () => {
  const [busy, setBusy] = useState(false);
  const [colors, setColors] = useState(12);
  const [res, setRes] = useState<Res | null>(null);
  const [err, setErr] = useState('');

  const pick = async () => {
    setErr(''); setRes(null);
    let DP: any, FS: any;
    try { DP = require('expo-document-picker'); FS = require('expo-file-system/legacy'); } catch { setErr('File picking is not available in this build.'); return; }
    const r: any = await DP.getDocumentAsync({ type: ['model/gltf-binary', 'application/octet-stream', '*/*'], copyToCacheDirectory: true, multiple: false });
    if (r.canceled || !r.assets?.[0]) return;
    const a = r.assets[0];
    if (!/\.glb$/i.test(a.name || '')) { setErr('Pick a .glb file (single-file 3D model).'); return; }
    setBusy(true);
    setTimeout(async () => {
      try {
        const { kvCleanGlb, kvB64Decode, kvB64Encode } = require('./kv_glb_clean');
        const { kvGltfBlobCheck } = require('./procedural_sdk');
        const input = kvB64Decode(await FS.readAsStringAsync(a.uri, { encoding: 'base64' }));
        const out = kvCleanGlb(input, { maxColors: colors });
        const b64 = kvB64Encode(out.glb);
        const verdict = kvGltfBlobCheck(b64);
        if (verdict !== 'ok') throw new Error('Cleaned model still failed the safety check: ' + verdict);
        const dir = FS.documentDirectory + 'kv_models/';
        try { await FS.makeDirectoryAsync(dir, { intermediates: true }); } catch {}
        const name = String(a.name).replace(/\.glb$/i, '').replace(/[^A-Za-z0-9 _-]/g, '') + '_gamesafe.glb';
        await FS.writeAsStringAsync(dir + name, b64, { encoding: 'base64' });
        setRes({ name, uri: dir + name, b64, palette: out.palette, triangles: out.triangles, bytesIn: out.bytesIn, bytesOut: out.bytesOut, hadTexture: out.hadTexture });
      } catch (e: any) { setErr(e?.message || String(e)); }
      setBusy(false);
    }, 50);
  };

  const copy = async () => {
    if (!res) return;
    try {
      const C = require('expo-clipboard');
      await C.setStringAsync("const MODEL = 'data:model/gltf-binary;base64," + res.b64 + "';");
      Alert.alert('Copied', 'Paste it into your game file. Load it with three.js GLTFLoader.parse() after decoding the base64.');
    } catch { Alert.alert('Copy failed', 'The model may be too large to copy. Use Share instead.'); }
  };
  const share = async () => { if (res) { try { await Share.share({ url: res.uri, message: res.name }); } catch {} } };

  const btn = (label: string, on: () => void, solid = false) => (
    <TouchableOpacity onPress={on} style={{ backgroundColor: solid ? '#D4AF37' : 'transparent', borderWidth: 1, borderColor: '#D4AF37', borderRadius: 8, paddingVertical: 10, paddingHorizontal: 14, alignItems: 'center', marginTop: 8 }}>
      <Text style={{ color: solid ? '#231e30' : '#D4AF37', fontWeight: 'bold', fontSize: 14 }}>{label}</Text>
    </TouchableOpacity>
  );

  return (
    <View style={{ borderWidth: 1, borderColor: '#5d5180', borderRadius: 12, padding: 14, marginVertical: 10, backgroundColor: '#2d2740' }}>
      <Text style={{ color: '#f4eefc', fontSize: 17, fontWeight: 'bold' }}>🧊 Make a 3D model game-safe</Text>
      <Text style={{ color: '#bfb2d9', fontSize: 13, lineHeight: 19, marginTop: 6 }}>
        Games can't carry pictures. Pick a .glb (for example from Tripo): your phone reads its colours once, turns them into a few plain colours, and saves a new model with no pictures inside. The shape, bones and animations stay. Nothing is uploaded.
      </Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 10, flexWrap: 'wrap' }}>
        <Text style={{ color: '#e3daf2', fontSize: 13, marginRight: 8 }}>Colours:</Text>
        {[6, 8, 12, 16].map(n => (
          <TouchableOpacity key={n} onPress={() => setColors(n)} style={{ paddingVertical: 6, paddingHorizontal: 12, borderRadius: 14, marginRight: 6, backgroundColor: colors === n ? '#5fc4b4' : '#383052' }}>
            <Text style={{ color: colors === n ? '#231e30' : '#e3daf2', fontWeight: 'bold', fontSize: 13 }}>{n}</Text>
          </TouchableOpacity>
        ))}
      </View>
      {busy ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 12 }}><ActivityIndicator color="#D4AF37" /><Text style={{ color: '#e3daf2', marginLeft: 8 }}>Cleaning the model…</Text></View>
      ) : btn('Pick a .glb model', pick, true)}
      {!!err && <Text style={{ color: '#f29b9b', fontSize: 13, marginTop: 10 }}>⚠️ {err}</Text>}
      {res && (
        <View style={{ marginTop: 12, borderTopWidth: 1, borderTopColor: '#5d5180', paddingTop: 10 }}>
          <Text style={{ color: '#5fc4b4', fontWeight: 'bold', fontSize: 14 }}>✅ Game-safe - passes the safety check</Text>
          <Text style={{ color: '#e3daf2', fontSize: 13, marginTop: 4 }}>{res.triangles.toLocaleString()} triangles · {res.palette.length} colours · {mb(res.bytesIn)} → {mb(res.bytesOut)}</Text>
          {!res.hadTexture && <Text style={{ color: '#bfb2d9', fontSize: 12, marginTop: 2 }}>This model had no picture texture, so its plain colours were kept.</Text>}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: 8 }}>
            {res.palette.map((c, i) => <View key={i} style={{ width: 26, height: 26, borderRadius: 6, backgroundColor: c, marginRight: 6, marginBottom: 6, borderWidth: 1, borderColor: '#5d5180' }} />)}
          </View>
          <Text style={{ color: '#bfb2d9', fontSize: 12 }}>Saved as {res.name}. Add dirt and shading with code (kasvillage_materials or a cel shader).</Text>
          {btn('Copy for my game file', copy)}
          {btn('Share / save the .glb', share)}
        </View>
      )}
    </View>
  );
};
