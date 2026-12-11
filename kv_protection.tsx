// kv_protection.tsx - KV_PROTECTION: one card that shows every shield the wallet gives you,
// whether it is on, and what it protects you from. Tap a row to read how (opens the Guide).
// Display only - reads status, never changes anything.

import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, TouchableOpacity } from 'react-native';

export interface KvShield { id: string; icon: string; name: string; on: boolean; protects: string; todo: string }

/** Pure: build the shield list from status flags. */
export function kvShields(st: { backup: boolean; seed: boolean; anchor: boolean; quantum: boolean; watching: boolean; pledged: boolean }): KvShield[] {
  return [
    { id: 'backup', icon: '💾', name: 'Main key backup (QR cards)', on: st.backup, protects: 'Losing your phone: restores your identity and main address.', todo: 'Profile → Security & Backup' },
    { id: 'two-backups', icon: '🗝', name: 'Money seed card', on: st.seed, protects: 'Losing your phone: restores your hidden addresses (your money). Also keeps your money unfindable if your main key is ever cracked.', todo: 'Receive → Money seed' },
    { id: 'anchor', icon: '⚓', name: 'Identity anchor', on: st.anchor, protects: 'Someone claiming your identity later: a dated on-chain proof, also stamped into Bitcoin, that it was yours first.', todo: 'Receive → Anchor identity' },
    { id: 'quantum', icon: '🛡', name: 'Quantum-safe key', on: st.quantum, protects: 'Future quantum computers: lets you hand your identity to a quantum-safe key only you committed.', todo: 'Profile → Identity Proof Kit' },
    { id: 'retire', icon: '🐤', name: st.pledged ? 'Retirement canary' : 'Key early warning', on: st.pledged || st.watching, protects: st.pledged ? 'A stolen retired key: if the canary coins ever move, it was not you - and your phone holds dated proof.' : 'A stolen key: warns you if your main address spends without you.', todo: 'Profile → ' + (st.pledged ? 'Retirement canary' : 'Key early warning') },
    { id: 'send', icon: '🎯', name: 'Look-alike address check', on: true, protects: 'Address-poisoning scams: warns when an address looks like one you paid but differs in the middle.', todo: 'Always on (Send → Preview)' },
  ];
}

export async function kvProtectionState() {
  const st = { backup: false, seed: false, anchor: false, quantum: false, watching: false, pledged: false };
  try { Object.assign(st, await require('./kv_first_run').kvFirstRunState()); } catch {}
  try { st.pledged = !!(await require('./kv_retire_pledge').kvPledgeStored()); } catch {}
  try { st.watching = !!(await require('@react-native-async-storage/async-storage').default.getItem('kv_tripwire_armed_v1')); } catch {}
  return st;
}

export const ProtectionCard: React.FC = () => {
  const [rows, setRows] = useState<KvShield[] | null>(null);
  const [open, setOpen] = useState('');
  const load = useCallback(async () => { try { setRows(kvShields(await kvProtectionState())); } catch {} }, []);
  useEffect(() => { load(); }, [load]);
  if (!rows) return null;
  const on = rows.filter((r) => r.on).length;
  return (
    <View style={{ backgroundColor: '#0f172a', borderRadius: 14, padding: 14, marginHorizontal: 16, marginBottom: 14, borderWidth: 1, borderColor: on === rows.length ? '#10B981' : '#D4AF37' }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <Text style={{ color: '#fff', fontSize: 16, fontWeight: 'bold' }}>🛡 Your protection</Text>
        <Text style={{ color: on === rows.length ? '#10B981' : '#D4AF37', fontWeight: 'bold' }}>{on + ' of ' + rows.length + ' on'}</Text>
      </View>
      <Text style={{ color: '#94a3b8', fontSize: 12, marginTop: 4 }}>Tap a shield to see what it guards against and how to turn it on.</Text>
      {rows.map((r) => (
        <TouchableOpacity key={r.id + r.name} onPress={() => setOpen(open === r.name ? '' : r.name)} style={{ marginTop: 10, minHeight: 44 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <Text style={{ fontSize: 18, width: 28 }}>{r.icon}</Text>
            <Text style={{ color: '#e2e8f0', fontSize: 14, flex: 1, fontWeight: '600' }}>{r.name}</Text>
            <Text style={{ color: r.on ? '#10B981' : '#f59e0b', fontSize: 13, fontWeight: 'bold' }}>{r.on ? '✓ On' : 'Off'}</Text>
          </View>
          {open === r.name ? (
            <View style={{ marginLeft: 28, marginTop: 4 }}>
              <Text style={{ color: '#cbd5e1', fontSize: 13, lineHeight: 18 }}>{'Protects against: ' + r.protects}</Text>
              <Text style={{ color: '#94a3b8', fontSize: 12, marginTop: 4 }}>{(r.on ? 'Where: ' : 'Turn it on: ') + r.todo}</Text>
              <TouchableOpacity onPress={() => { try { require('./kv_guide').kvOpenGuide(r.id); } catch {} }} style={{ marginTop: 6, minHeight: 32, justifyContent: 'center' }}>
                <Text style={{ color: '#D4AF37', fontSize: 13, fontWeight: 'bold' }}>📖 How it works ›</Text>
              </TouchableOpacity>
            </View>
          ) : null}
        </TouchableOpacity>
      ))}
      {/* KV_BALANCE_ASK: which games may see your balance */}
      <TouchableOpacity onPress={async () => {
        try {
          const EH = require('./EngineHost'); const ch = await EH.kvBalanceChoices(); const ids = Object.keys(ch);
          const { Alert } = require('react-native');
          if (!ids.length) { Alert.alert('Games and your balance', 'No game has asked to see your balance yet. When one does, you choose: Deny, Rough amount only, or Exact. Games can only look - never move money.'); return; }
          Alert.alert('Games and your balance', ids.map((k) => '• ' + k + ': ' + (ch[k] === 'exact' ? 'exact amount' : ch[k] === 'range' ? 'rough amount' : 'denied')).join('\n'), [
            { text: 'OK', style: 'cancel' },
            { text: 'Reset - ask me again', style: 'destructive', onPress: () => { EH.kvResetBalanceChoices(); } },
          ]);
        } catch {}
      }} style={{ marginTop: 12, minHeight: 40, justifyContent: 'center' }}>
        <Text style={{ color: '#D4AF37', fontSize: 13, fontWeight: 'bold' }}>🎮 Games that can see your balance ›</Text>
      </TouchableOpacity>
      <TouchableOpacity onPress={load} style={{ marginTop: 10, alignSelf: 'flex-end', minHeight: 32, justifyContent: 'center' }}>
        <Text style={{ color: '#64748b', fontSize: 12 }}>↻ Recheck</Text>
      </TouchableOpacity>
    </View>
  );
};
