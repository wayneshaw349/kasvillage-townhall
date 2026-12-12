// LedgerService.tsx — "TownHall Ledger Service" wallet panel
// Shows registered archival/indexer operators, bond + audit status, and lets
// the user tip passing operators in KAS. Wire into TownHallScreen (or wallet):
//
//   import { LedgerService } from './LedgerService';
//   ...
//   <LedgerService />
//
// Registry entries + audits come from TownHall; tips ride the normal send rail.

import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, TextInput, ActivityIndicator, ScrollView, Alert } from 'react-native';
import {
  fetchRegistry, fetchAudit, tipOperators,
  NodeRegistryEntry, NodeAuditEntry,
} from './node_registry';

const C = {
  bg: '#F5EFE6', card: '#EFE6D9', border: '#C8B79A',
  text: '#3E2F23', dim: '#7A6A57', accent: '#D98E2B',
  good: '#3FB950', bad: '#F85149', warn: '#D29922',
};

export function LedgerService({ onRegister }: { onRegister?: () => void } = {}) {
  const [nodes, setNodes] = useState<NodeRegistryEntry[]>([]);
  const [audit, setAudit] = useState<Record<string, NodeAuditEntry>>({});
  const [loading, setLoading] = useState(false);
  const [tipKas, setTipKas] = useState('1');
  const [tipping, setTipping] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [reg, aud] = await Promise.all([fetchRegistry(), fetchAudit()]);
      setNodes(reg);
      const byPayout: Record<string, NodeAuditEntry> = {};
      for (const a of aud) byPayout[a.payout] = a;
      setAudit(byPayout);
    } catch (e: any) {
      console.log('[LedgerService] load failed:', e?.message || e);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const passing = nodes.filter((n) => audit[n.payout]?.pass && n.bond_unspent);

  const onTip = async () => {
    const kas = parseFloat(tipKas);
    if (!isFinite(kas) || kas <= 0) { Alert.alert('Tip', 'Enter a valid KAS amount'); return; }
    if (passing.length === 0) { Alert.alert('Tip', 'No passing operators to tip right now'); return; }
    // AUDIT 2026-10-31: real KAS leaves the wallet - confirm first.
    const ok = await new Promise<boolean>((res) => Alert.alert('Send tips?',
      kas + ' KAS split across up to ' + passing.length + ' operator(s), one payment each. Your phone re-checks each operator first and skips any that fail.',
      [{ text: 'Cancel', style: 'cancel', onPress: () => res(false) }, { text: 'Send ' + kas + ' KAS', onPress: () => res(true) }], { cancelable: true, onDismiss: () => res(false) }));
    if (!ok) return;
    setTipping(true);
    try {
      const res = await tipOperators({ totalSompi: BigInt(Math.round(kas * 1e8)) });
      if (res.success) {
        Alert.alert('Tip sent', `${kas} KAS split across ${res.paid} operator(s)\n${(res.txid || '').slice(0, 16)}…`);
      } else {
        Alert.alert('Tip failed', res.error || 'unknown error');
      }
    } finally {
      setTipping(false);
    }
  };

  // KV_NODES_UI: plain words, one clear action each. Tip and register logic unchanged.
  const statusFor = (n: NodeRegistryEntry) => {
    if (!n.bond_unspent) return { label: 'Left', icon: '⚪', color: C.dim };
    const a = audit[n.payout];
    if (!a || !a.audited) return { label: 'Not checked yet', icon: '⏳', color: C.warn };
    return a.pass ? { label: 'Verified', icon: '✅', color: C.good } : { label: 'Failed check', icon: '❌', color: C.bad };
  };
  const how = () => Alert.alert('How record keepers work',
    'Neighbors run a small server that keeps copies of KasVillage records.\n\n' +
    '✅ Verified = it passed this round’s spot check (it really has the records).\n' +
    '⏳ Not checked yet = new, waiting for its first check.\n' +
    '❌ Failed check = it could not prove it has the records - no tips go to it.\n\n' +
    'Each keeper puts down a deposit they get back when they leave. They never touch your money or keys.');

  return (
    <View style={{ backgroundColor: '#fff', borderColor: '#e7dccb', borderWidth: 1, borderRadius: 14, padding: 16, marginVertical: 8 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <Text style={{ color: C.text, fontSize: 17, fontWeight: '800' }}>📒 Record keepers</Text>
        <TouchableOpacity onPress={load} disabled={loading} hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }} style={{ minHeight: 44, justifyContent: 'center' }}>
          <Text style={{ color: C.accent, fontWeight: '700' }}>{loading ? '…' : '↻ Refresh'}</Text>
        </TouchableOpacity>
      </View>
      <TouchableOpacity onPress={how} style={{ minHeight: 36, justifyContent: 'center' }}>
        <Text style={{ color: C.dim, fontSize: 13 }}>Who is keeping village history safe right now. <Text style={{ color: C.accent, fontWeight: '700' }}>How it works ⓘ</Text></Text>
      </TouchableOpacity>

      <View style={{ flexDirection: 'row', marginTop: 10, marginBottom: 4 }}>
        {[['Keepers', String(nodes.filter((n) => n.bond_unspent).length)], ['Verified', String(passing.length)]].map(([l, v]) => (
          <View key={l} style={{ flex: 1, backgroundColor: '#faf6f0', borderRadius: 10, paddingVertical: 10, alignItems: 'center', marginRight: l === 'Keepers' ? 8 : 0 }}>
            <Text style={{ color: C.text, fontSize: 22, fontWeight: '800' }}>{v}</Text>
            <Text style={{ color: C.dim, fontSize: 12 }}>{l}</Text>
          </View>
        ))}
      </View>

      {loading && nodes.length === 0 ? (
        <ActivityIndicator color={C.accent} style={{ marginVertical: 14 }} />
      ) : nodes.length === 0 ? (
        <View style={{ backgroundColor: '#faf6f0', borderRadius: 10, padding: 14, marginTop: 8, alignItems: 'center' }}>
          <Text style={{ fontSize: 28 }}>🌱</Text>
          <Text style={{ color: C.text, fontSize: 14, fontWeight: '700', marginTop: 4 }}>No record keepers yet</Text>
          <Text style={{ color: C.dim, fontSize: 13, textAlign: 'center', marginTop: 2 }}>Be the first. Neighbors can tip keepers who pass their checks.</Text>
        </View>
      ) : (
        <ScrollView style={{ maxHeight: 280, marginTop: 6 }}>
          {nodes.map((n) => {
            const st = statusFor(n);
            return (
              <View key={n.txid} style={{ borderTopColor: '#efe6d9', borderTopWidth: 1, paddingVertical: 10, flexDirection: 'row', alignItems: 'center' }}>
                <Text style={{ fontSize: 18, marginRight: 10 }}>{st.icon}</Text>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: C.text, fontSize: 14, fontWeight: '700' }} numberOfLines={1}>{n.payout.slice(6, 14)}…{n.payout.slice(-4)}</Text>
                  <Text style={{ color: C.dim, fontSize: 12 }}>Deposit {(n.bond_amount / 1e8).toFixed(0)} KAS{n.bond_unspent ? '' : ' (taken back)'}</Text>
                </View>
                <Text style={{ color: st.color, fontSize: 13, fontWeight: '700' }}>{st.label}</Text>
              </View>
            );
          })}
        </ScrollView>
      )}

      {passing.length > 0 ? (
        <View style={{ marginTop: 14, backgroundColor: '#faf6f0', borderRadius: 10, padding: 12 }}>
          <Text style={{ color: C.text, fontSize: 14, fontWeight: '700' }}>Say thanks with a tip</Text>
          <Text style={{ color: C.dim, fontSize: 12, marginTop: 2 }}>Split equally between the {passing.length} verified keeper{passing.length === 1 ? '' : 's'}. KasVillage takes nothing.</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 10 }}>
            <TextInput
              value={tipKas}
              onChangeText={setTipKas}
              keyboardType="decimal-pad"
              style={{ width: 90, minHeight: 44, color: C.text, borderColor: C.border, borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, fontSize: 16, backgroundColor: '#fff' }}
              placeholder="KAS"
              placeholderTextColor={C.dim}
            />
            <TouchableOpacity onPress={onTip} disabled={tipping} style={{ flex: 1, marginLeft: 8, minHeight: 44, backgroundColor: C.accent, borderRadius: 10, alignItems: 'center', justifyContent: 'center' }}>
              <Text style={{ color: '#fff', fontWeight: '800' }}>{tipping ? 'Sending…' : 'Tip ' + (tipKas || '0') + ' KAS'}</Text>
            </TouchableOpacity>
          </View>
        </View>
      ) : null}

      {onRegister ? (
        <TouchableOpacity onPress={onRegister} style={{ backgroundColor: C.text, borderRadius: 10, minHeight: 48, alignItems: 'center', justifyContent: 'center', marginTop: 14 }}>
          <Text style={{ color: '#fff', fontWeight: '800', fontSize: 14 }}>🖥 Run a record keeper</Text>
        </TouchableOpacity>
      ) : null}
      {onRegister ? <Text style={{ color: C.dim, fontSize: 12, textAlign: 'center', marginTop: 6 }}>Needs a computer that stays on. Your deposit comes back when you stop.</Text> : null}
    </View>
  );
}

export default LedgerService;
