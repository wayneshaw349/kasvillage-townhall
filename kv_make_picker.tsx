// kv_make_picker.tsx - KV_MAKE_PICKER: "What do you want to make?" Web page / Game / DApp,
// each with a starter that already passes the checks. Display + clipboard only.
import React from 'react';
import { View, Text, TouchableOpacity, Alert } from 'react-native';
import * as Clipboard from 'expo-clipboard';

const g: any = globalThis as any;
const preview = (id: string, html: string) => {
  if (typeof g.__kvPreview === 'function') g.__kvPreview({ id, html, noPublish: true });
  else Alert.alert('Scroll down', 'Open the PUBLISH YOUR GAME shelf once, then try again.');
};

export const KvMakePicker: React.FC<{ onCopyDapp?: () => void }> = ({ onCopyDapp }) => {
  const DP = require('./kv_dev_publish');
  const tiles = [
    { icon: '🌐', name: 'Web page', what: 'A mini-site inside the wallet: a shop, menu, club, portfolio or guide.', html: DP.KV_WEBPAGE_TEMPLATE, id: 'web-starter', file: 'my-page.html' },
    { icon: '🎮', name: 'Game', what: 'Anything playable: arcade, puzzle, board game, story walk.', html: DP.KV_GAME_TEMPLATE, id: 'template', file: 'my-game.html' },
  ];
  const Btn = ({ label, onPress, solid }: { label: string; onPress: () => void; solid?: boolean }) => (
    <TouchableOpacity onPress={onPress} style={{ flex: 1, minHeight: 44, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: solid ? '#1c1917' : '#fff', borderWidth: 1.5, borderColor: '#1c1917', marginHorizontal: 3 }}>
      <Text style={{ color: solid ? '#fff' : '#1c1917', fontWeight: 'bold', fontSize: 13 }}>{label}</Text>
    </TouchableOpacity>
  );
  return (
    <View style={{ backgroundColor: '#fff', borderRadius: 12, padding: 14, marginBottom: 12, borderWidth: 1, borderColor: '#e7e5e4' }}>
      <Text style={{ fontSize: 16, fontWeight: 'bold', color: '#1c1917' }}>What do you want to make?</Text>
      <Text style={{ fontSize: 13, color: '#57534e', marginTop: 2, lineHeight: 18 }}>Web pages and games are the same thing underneath: ONE .html file, art drawn in code, published to the chain. Start from a starter that already passes every check.</Text>
      {tiles.map((t) => (
        <View key={t.name} style={{ marginTop: 12, borderRadius: 12, backgroundColor: '#fafaf9', borderWidth: 1, borderColor: '#e7e5e4', padding: 12 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <Text style={{ fontSize: 28, marginRight: 10 }}>{t.icon}</Text>
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 15, fontWeight: 'bold', color: '#1c1917' }}>{t.name}</Text>
              <Text style={{ fontSize: 13, color: '#57534e', lineHeight: 18 }}>{t.what}</Text>
            </View>
          </View>
          <View style={{ flexDirection: 'row', marginTop: 10, marginHorizontal: -3 }}>
            <Btn label="👁 Try the starter" onPress={() => preview(t.id, t.html)} />
            <Btn label="📋 Copy the code" solid onPress={async () => { await Clipboard.setStringAsync(t.html); Alert.alert('Copied', 'Paste it into a new file named ' + t.file + ' on your computer and make it yours.\n\nWhen it is ready: PUBLISH YOUR GAME shelf below → ＋ NEW GAME → pick or paste the file.'); }} />
          </View>
        </View>
      ))}
      <View style={{ marginTop: 12, borderRadius: 12, backgroundColor: '#fafaf9', borderWidth: 1, borderColor: '#e7e5e4', padding: 12 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <Text style={{ fontSize: 28, marginRight: 10 }}>🧩</Text>
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 15, fontWeight: 'bold', color: '#1c1917' }}>DApp (app with wallet features)</Text>
            <Text style={{ fontSize: 13, color: '#57534e', lineHeight: 18 }}>Uses the KasVillage SDK: avatar, identity, approved data. Needs the safety check below.</Text>
          </View>
        </View>
        {onCopyDapp ? <View style={{ flexDirection: 'row', marginTop: 10, marginHorizontal: -3 }}><Btn label="📋 Copy the DApp starter" solid onPress={onCopyDapp} /></View> : null}
      </View>
      <Text style={{ fontSize: 12, color: '#78716c', marginTop: 10, lineHeight: 17 }}>Rules for all three: no photos or pictures, no outside scripts, no links to other sites. Text is checked before upload.</Text>
    </View>
  );
};
