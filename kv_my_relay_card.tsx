// kv_my_relay_card.tsx - KV_MY_RELAY UI: "Use my own relay" card for Town Hall -> Nodes.
import React, { useEffect, useState } from 'react';
import { View, Text, TextInput, Alert } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { KvCard, KvHeading, KvBody, KvSmall, KvButton, KvFold, KvStatus, kvRoom } from './kv_ui';
import { kvLoadMyRelay, kvSaveMyRelay, kvTestRelay, kvCleanRelayUrl, kvRelayUrlProblem, KV_RELAY_IMAGE } from './kv_my_relay';

const R = 'townhall' as const;
const DOCKER = 'docker run -d --restart unless-stopped -p 8080:8080 ' + KV_RELAY_IMAGE;

export const KvMyRelayCard: React.FC = () => {
  const C = kvRoom(R);
  const [url, setUrl] = useState('');
  const [on, setOn] = useState(false);
  const [saved, setSaved] = useState('');
  const [test, setTest] = useState<{ ok: boolean; msg: string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { kvLoadMyRelay().then((s) => { setUrl(s.url); setSaved(s.url); setOn(s.on); }); }, []);

  const runTest = async () => {
    const u = kvCleanRelayUrl(url); setUrl(u); setBusy(true); setTest(null);
    const r = await kvTestRelay(u); setTest(r); setBusy(false); return r;
  };
  const useIt = async () => {
    const r = await runTest(); if (!r.ok) return;
    const u = kvCleanRelayUrl(url);
    await kvSaveMyRelay({ url: u, on: true }); setOn(true); setSaved(u);
    Alert.alert('Using your relay', 'The app now talks to ' + u + '.\n\nIf it ever stops answering, the app quietly uses the village relay instead, so nothing breaks.');
  };
  const backToVillage = async () => { await kvSaveMyRelay({ url: saved, on: false }); setOn(false); };

  return (
    <KvCard room={R} accent={on ? C.good : undefined}>
      <KvHeading room={R}>🏠 Use my own relay</KvHeading>
      <KvBody room={R} sub style={{ marginTop: 4 }}>
        A relay is the helper computer the app talks to for village info (stats, store lists, game files). Running your own means you do not depend on anyone else's.
      </KvBody>
      <View style={{ marginTop: 12 }}>
        <KvFold room={R} icon="💡" title="Why would I run my own?" hint="Most people don't need to - the village relay works fine. It's for people who want more.">
          {[
            ['🛟', 'Keeps working if ours goes down', 'If the village relay is down or blocked, your app keeps going - and so do friends you share it with.'],
            ['🙈', 'More privacy', 'A relay sees what you look up and your internet address. With your own, nobody else does.'],
            ['⚡', 'Faster', 'A relay at home or nearby answers quicker - handy for a shop counter or weak internet.'],
            ['🌍', 'Harder to block', 'If a network or country blocks the village relay, your own (or a friend\'s over Tailscale) still works.'],
            ['🏪', 'For shops and groups', 'A market, church, club or business can run one for all its members.'],
            ['🔍', 'Trust, but check', 'You know exactly what software is answering your app.'],
            ['🤝', 'Makes the village stronger', 'More relays = more paths. KasVillage gets harder to take down.'],
          ].map(([ic, t, d]) => (
            <View key={t} style={{ flexDirection: 'row', marginTop: 10 }}>
              <Text style={{ fontSize: 20, width: 32 }}>{ic}</Text>
              <View style={{ flex: 1 }}>
                <Text style={{ color: C.text, fontSize: 14, fontWeight: '700' }}>{t}</Text>
                <KvSmall room={R}>{d}</KvSmall>
              </View>
            </View>
          ))}
          <View style={{ marginTop: 12, backgroundColor: C.inner, borderRadius: 12, padding: 10 }}>
            <KvSmall room={R}>{'Not for you if you just send and receive - the default is perfect, and you never need to touch this.'}</KvSmall>
          </View>
        </KvFold>
      </View>
      <View style={{ marginTop: 10, backgroundColor: C.inner, borderRadius: 12, padding: 12 }}>
        <KvSmall room={R}>Right now the app uses</KvSmall>
        <Text style={{ color: C.text, fontSize: 14, fontWeight: '700', marginTop: 2 }} numberOfLines={1}>{on && saved ? saved : 'The village relay (default)'}</Text>
        <View style={{ marginTop: 4 }}><KvStatus room={R} state={on ? 'good' : 'off'} label={on ? 'Your own relay' : 'Default'} /></View>
      </View>

      <Text style={{ color: C.text, fontSize: 14, fontWeight: '700', marginTop: 14 }}>Your relay's address</Text>
      <TextInput value={url} onChangeText={(t) => { setUrl(t); setTest(null); }} autoCapitalize="none" autoCorrect={false} keyboardType="url"
        placeholder="https://myrelay.example.com  or  http://100.x.x.x:8080" placeholderTextColor={C.sub}
        style={{ marginTop: 6, minHeight: 48, borderWidth: 1, borderColor: C.line, borderRadius: 12, paddingHorizontal: 12, fontSize: 15, color: C.text, backgroundColor: C.card }} />
      {url && kvRelayUrlProblem(kvCleanRelayUrl(url)) ? <KvSmall room={R} style={{ color: C.bad, marginTop: 4 }}>{kvRelayUrlProblem(kvCleanRelayUrl(url))}</KvSmall> : null}
      {test ? <View style={{ marginTop: 6 }}><KvStatus room={R} state={test.ok ? 'good' : 'bad'} label={test.msg} /></View> : null}

      <View style={{ flexDirection: 'row', gap: 8 }}>
        <KvButton room={R} kind="second" label={busy ? 'Testing…' : 'Test it'} onPress={runTest} disabled={busy || !url} style={{ flex: 1 }} />
        <KvButton room={R} label="Use it" onPress={useIt} disabled={busy || !url} style={{ flex: 1 }} />
      </View>
      {on ? <KvButton room={R} kind="second" label="Switch back to the village relay" onPress={backToVillage} /> : null}

      <View style={{ marginTop: 12 }}>
        <KvFold room={R} icon="🛠" title="How to run your own relay" hint="About 10 minutes if you already have a computer with Docker.">
          <KvBody room={R}>
            {'1. Use a computer that stays on: a home PC, a mini PC, a rented server, or a Flux node.\n\n2. Install Docker on it.\n\n3. Run this one line:'}
          </KvBody>
          <View style={{ backgroundColor: '#1C1917', borderRadius: 10, padding: 10, marginTop: 8 }}>
            <Text style={{ color: '#e9e2d0', fontFamily: 'monospace', fontSize: 12 }} selectable>{DOCKER}</Text>
          </View>
          <KvButton room={R} kind="second" label="📋 Copy the command" onPress={async () => { await Clipboard.setStringAsync(DOCKER); Alert.alert('Copied', 'Paste it into the terminal on your relay computer.'); }} />
          <KvBody room={R} style={{ marginTop: 10 }}>
            {'4. Point the app at it:\n• At home or over Tailscale: http://<computer address>:8080\n• On the internet: put it behind https (a domain with a certificate), then use https://your-domain\n\n5. Paste the address above, tap Test it, then Use it.'}
          </KvBody>
          <KvSmall room={R} style={{ marginTop: 10 }}>
            {'Good to know: a relay never holds money or keys - payments and agreements go straight between phones and the Kaspa chain. Signed records are still checked on this phone, so a relay cannot fake them. Never open router ports to the whole internet; use Tailscale or https.'}
          </KvSmall>
        </KvFold>
      </View>
    </KvCard>
  );
};
