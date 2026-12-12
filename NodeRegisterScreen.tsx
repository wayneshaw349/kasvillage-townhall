// NodeRegisterScreen.tsx - register as a KasVillage archival/indexer operator.
// Bond 10 KAS (pledge at own derived address, reclaimable) + 1 KAS announce to the registry.
// Payout address and keys come from SecureStore inside registerNode().
import React, { useState, useEffect } from 'react';
import { View, Text, TextInput, TouchableOpacity, ScrollView, ActivityIndicator, Alert } from 'react-native';
import { registerNode, nodeRegistryAddress } from './node_registry';
import * as SecureStore from 'expo-secure-store';

const C = {
  bg: '#F5EFE6', card: '#EFE6D9', border: '#C8B79A',
  text: '#3E2F23', dim: '#7A6A57', accent: '#D98E2B',
};

const SERVICES: Array<{ id: 'index' | 'archive'; label: string; blurb: string }> = [
  { id: 'archive', label: 'Archive', blurb: 'kaspad --archival + an indexer (e.g. simply-kaspa-indexer) + kaspa-rest-server, keeping tx payloads. Answers /transactions/{id} audits.' },
];

export function NodeRegisterScreen({ onClose }: { onClose: () => void }) {
  const [svc, setSvc] = useState<'index' | 'archive'>('archive');
  const [apiBaseUrl, setApiBaseUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [payout, setPayout] = useState('');

  useEffect(() => {
    (async () => {
      const a = (await SecureStore.getItemAsync('kv_kaspa_address'))
        || (await SecureStore.getItemAsync('kaspa_address')) || '';
      setPayout(a);
    })();
  }, []);

  const submit = async () => {
    const url = apiBaseUrl.trim();
    if (!/^https:\/\/.+/.test(url)) {
      Alert.alert('Invalid URL', 'Enter a reachable https base URL, e.g. https://node.example.com');
      return;
    }
    Alert.alert(
      'Register operator?',
      'This spends 11 KAS:\n\u2022 10 KAS deposit - stays yours, take it back any time in My Pledges\n\u2022 1 KAS sign-up fee\n\nYour server must stay online to pass spot checks.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Register',
          onPress: async () => {
            setBusy(true);
            try {
              const res = await registerNode({ svc, apiBaseUrl: url });
              if (res.success) {
                Alert.alert('Registered', 'Announce tx: ' + (res.txid || '').slice(0, 16) + '...');
                onClose();
              } else {
                Alert.alert('Failed', res.error || 'unknown error');
              }
            } catch (e: any) {
              Alert.alert('Failed', String(e?.message || e));
            } finally {
              setBusy(false);
            }
          },
        },
      ]
    );
  };

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingTop: 50, paddingHorizontal: 16, paddingBottom: 12, borderBottomWidth: 1, borderBottomColor: C.border }}>
        <TouchableOpacity onPress={onClose} style={{ padding: 8 }}>
          <Text style={{ color: C.text, fontSize: 16 }}>{'< Back'}</Text>
        </TouchableOpacity>
        <Text style={{ color: C.text, fontSize: 18, fontWeight: '700', marginLeft: 8 }}>Run a record keeper</Text>
      </View>

      <ScrollView contentContainerStyle={{ padding: 16 }}>
        <Text style={{ color: C.dim, marginBottom: 16, lineHeight: 20 }}>
          A record keeper is a computer that keeps copies of village records so history is never lost. The village spot-checks it; neighbors can tip keepers that pass. KasVillage takes nothing.

This is for people who run a server. You need it switched on all the time.
        </Text>

        <Text style={{ color: C.text, fontWeight: '700', marginBottom: 8 }}>What you run</Text>
        {SERVICES.map((s) => (
          <TouchableOpacity
            key={s.id}
            onPress={() => setSvc(s.id)}
            style={{
              backgroundColor: svc === s.id ? C.accent : C.card,
              borderColor: C.border, borderWidth: 1, borderRadius: 10,
              padding: 12, marginBottom: 8,
            }}
          >
            <Text style={{ color: C.text, fontWeight: '700' }}>{s.label}</Text>
            <Text style={{ color: svc === s.id ? C.text : C.dim, fontSize: 12, marginTop: 2 }}>{s.blurb}</Text>
          </TouchableOpacity>
        ))}

        <Text style={{ color: C.text, fontWeight: '700', marginTop: 12, marginBottom: 8 }}>Your server's web address</Text>
        <TextInput
          value={apiBaseUrl}
          onChangeText={setApiBaseUrl}
          placeholder="https://node.example.com"
          placeholderTextColor={C.dim}
          autoCapitalize="none"
          autoCorrect={false}
          style={{
            color: C.text, backgroundColor: C.card, borderColor: C.border, borderWidth: 1,
            borderRadius: 8, paddingHorizontal: 12, paddingVertical: 10,
          }}
        />
        <Text style={{ color: C.dim, fontSize: 12, marginTop: 6 }}>
          The public address of your kaspa-rest-server. Spot checks ask it for older village records and make sure each one is real.
        </Text>

        <View style={{ backgroundColor: C.card, borderColor: C.border, borderWidth: 1, borderRadius: 10, padding: 12, marginTop: 16 }}>
          <Text style={{ color: C.text, fontWeight: '700', marginBottom: 6 }}>Tips go to</Text>
          <Text style={{ color: C.dim, fontSize: 11 }} numberOfLines={2}>
            {payout || 'wallet address unavailable'}
          </Text>
          <Text style={{ color: C.dim, fontSize: 11, marginTop: 6 }}>
            This phone's wallet. Only this phone controls your deposit.
          </Text>
        </View>

        <View style={{ backgroundColor: C.card, borderColor: C.border, borderWidth: 1, borderRadius: 10, padding: 12, marginTop: 16 }}>
          <Text style={{ color: C.text, fontWeight: '700', marginBottom: 6 }}>Cost</Text>
          <Text style={{ color: C.dim, fontSize: 13 }}>10 KAS deposit - stays yours. Take it back any time in My Pledges (that also signs you out as a keeper).</Text>
          <Text style={{ color: C.dim, fontSize: 13 }}>1 KAS sign-up fee - sent to the village list address (not refundable).</Text>
          <Text style={{ color: C.dim, fontSize: 11, marginTop: 8 }} numberOfLines={2}>
            Registry: {nodeRegistryAddress()}
          </Text>
        </View>

        <TouchableOpacity
          onPress={submit}
          disabled={busy}
          style={{
            backgroundColor: busy ? C.border : C.accent, borderRadius: 10,
            paddingVertical: 14, alignItems: 'center', marginTop: 20, marginBottom: 40,
          }}
        >
          {busy ? <ActivityIndicator color={C.text} /> : <Text style={{ color: C.text, fontWeight: '700', fontSize: 16 }}>Sign up - 11 KAS</Text>}
        </TouchableOpacity>
      </ScrollView>
    </View>
  );
}

export default NodeRegisterScreen;
