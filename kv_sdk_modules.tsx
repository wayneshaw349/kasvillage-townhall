// kv_sdk_modules.tsx - KV_SDK_MODULES: what a game NEEDS (1 line) vs optional building blocks.
// Display only - the scanner rule is unchanged (any one KasVillage module import passes).
import React, { useState } from 'react';
import { View, Text, TouchableOpacity, Alert } from 'react-native';
import * as Clipboard from 'expo-clipboard';

const FILE: Record<string, string> = { procedural_sdk: 'procedural_sdk.ts', game_input: 'kasvillage_game_input_paint.ts', engine_manual: 'kasvillage_engine_manual_rev2.md', sdk_complete_zip: 'kasvillage_sdk_complete.zip' };
export const kvModuleFile = (m: string) => FILE[m] || ('kasvillage_' + m + '.ts');

export const KV_OPTIONAL_MODULES: Array<{ cat: string; mods: string[] }> = [
  { cat: '⚙️ Game engine', mods: ['game_v1', 'game_loop', 'game_input'] },
  { cat: '🧑 Avatars', mods: ['avatar_engine', 'player_sprite', 'enemy_avatars'] },
  { cat: '🖼️ Drawing', mods: ['canvas_renderer', 'ps1_engine', 'ps1_presets', 'board_renderer', 'camera_system', 'shaders', 'skia_adapter', 'detail_engine'] },
  { cat: '🥊 Fighting & controls', mods: ['touch_input', 'parry_system', 'enemy_combos', 'paint_v2'] },
  { cat: '🌍 World', mods: ['environments', 'particles', 'wave_spawner', 'difficulty', 'vagrant_preset', 'world_physics', 'shape_dictionary'] },
  { cat: '🎵 Sound', mods: ['audio_ui', 'spotify_auth', 'spotify_sync', 'juice'] },
  { cat: '💎 Items & wallet', mods: ['item_library', 'wallet_bridge'] },
  { cat: '👥 Multiplayer', mods: ['multiplayer', 'tuned_config'] },
  { cat: '📦 Docs', mods: ['engine_manual', 'sdk_complete_zip'] },
];

const copy = (m: string) => {
  const f = kvModuleFile(m);
  const br = m === 'materials' ? 'sdk57-upgrade' : 'main'; // materials lives on the app branch until the next merge
  Clipboard.setStringAsync('Fetch this file and use it to build: https://raw.githubusercontent.com/wayneshaw349/kasvillage-townhall/' + br + '/' + f);
  Alert.alert('Copied', f + '\nIts link is on your clipboard.');
};

export const KvSdkModules: React.FC = () => {
  const [more, setMore] = useState(false);
  const Need = ({ m, title, line, why, tag }: { m: string; title: string; line: string; why: string; tag: string }) => (
    <TouchableOpacity onPress={() => copy(m)} activeOpacity={0.7} style={{ backgroundColor: '#fff', borderRadius: 10, padding: 12, marginTop: 8, borderWidth: 1.5, borderColor: tag === 'MUST' ? '#dc2626' : '#d97706', minHeight: 44 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <Text style={{ fontSize: 10, fontWeight: 'bold', color: '#fff', backgroundColor: tag === 'MUST' ? '#dc2626' : '#d97706', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4, overflow: 'hidden', marginRight: 8 }}>{tag}</Text>
        <Text style={{ fontSize: 15, fontWeight: 'bold', color: '#1c1917', flex: 1 }}>{title}</Text>
      </View>
      <Text style={{ fontSize: 12, fontFamily: 'monospace', color: '#7f1d1d', marginTop: 6 }}>{line}</Text>
      <Text style={{ fontSize: 13, color: '#57534e', marginTop: 4, lineHeight: 18 }}>{why}</Text>
    </TouchableOpacity>
  );
  return (
    <View style={{ backgroundColor: '#fef2f2', borderRadius: 12, padding: 14, marginBottom: 12, borderWidth: 1, borderColor: '#fca5a5' }}>
      <Text style={{ fontSize: 16, fontWeight: 'bold', color: '#991b1b' }}>🧩 What your game needs</Text>
      <Text style={{ fontSize: 13, color: '#44403c', marginTop: 4, lineHeight: 18 }}>Just one line. Everything else is optional. Tap a box to copy its link.</Text>
      <Need m="procedural_sdk" tag="MUST" title="KasVillage SDK" line="import { kvFetch } from './procedural_sdk';" why="Required - no KasVillage import means the safety check fails. Use kvFetch() instead of fetch(); it blocks image downloads." />
      <Need m="materials" tag="TIP" title="Textures (bricks, wood, stone, metal...)" line="import { kvMaterial } from './kasvillage_materials';" why="Realistic surfaces drawn by code - no image files, tiny download. Real photos are not allowed in games." />
      <Text style={{ fontSize: 12, color: '#57534e', marginTop: 10, lineHeight: 17 }}>Your own code is fine: your moves, combos, levels and story stay in your game. The modules below are only there if you want a head start.</Text>
      <TouchableOpacity onPress={() => setMore(!more)} style={{ marginTop: 10, minHeight: 44, borderRadius: 10, borderWidth: 1, borderColor: '#fca5a5', alignItems: 'center', justifyContent: 'center', backgroundColor: '#fff' }}>
        <Text style={{ color: '#991b1b', fontWeight: 'bold', fontSize: 14 }}>{more ? 'Hide optional modules ▴' : 'Optional building blocks (' + KV_OPTIONAL_MODULES.reduce((a, g) => a + g.mods.length, 0) + ') ▾'}</Text>
      </TouchableOpacity>
      {more ? KV_OPTIONAL_MODULES.map((g) => (
        <View key={g.cat} style={{ marginTop: 10 }}>
          <Text style={{ fontSize: 13, fontWeight: 'bold', color: '#78350f', marginBottom: 4 }}>{g.cat}</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
            {g.mods.map((m) => (
              <TouchableOpacity key={m} onPress={() => copy(m)} activeOpacity={0.6} style={{ backgroundColor: '#fff', paddingHorizontal: 10, minHeight: 36, justifyContent: 'center', borderRadius: 6, borderWidth: 1, borderColor: '#fca5a5', marginRight: 6, marginBottom: 6 }}>
                <Text style={{ fontSize: 12, fontFamily: 'monospace', color: '#991b1b' }}>{m}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>
      )) : null}
    </View>
  );
};
