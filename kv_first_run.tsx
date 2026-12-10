// kv_first_run.tsx - KV_FIRST_RUN: the "set up your wallet" checklist on the home
// screen. Shows until every step is done (or the user hides it). Every check is
// local - nothing is fetched - so it never slows the home screen.
//
//   1. QR backup cards   - key cards made for THIS wallet, or the user says done
//   2. Money seed        - hidden addresses' seed is set up and verified
//   3. Identity anchored - this phone holds the anchor proof
//   4. Quantum-safe key  - the hash-only retirement key is committed
//
// Display only: taps open the existing screens; nothing here signs or sends.

import React, { useEffect, useState, useCallback } from 'react';
import { View, Text, TouchableOpacity } from 'react-native';

const K_HIDDEN = 'kv_first_run_hidden';
const K_BACKUP_SAID = 'kv_first_run_backup_done';

function _as(): any { return require('@react-native-async-storage/async-storage').default; }

export interface KvFirstRunState { backup: boolean; seed: boolean; anchor: boolean; quantum: boolean }

export async function kvFirstRunState(): Promise<KvFirstRunState> {
  const st: KvFirstRunState = { backup: false, seed: false, anchor: false, quantum: false };
  try {
    const SS = require('expo-secure-store');
    const kc = String((await SS.getItemAsync('kv_key_cards_addr')) || '');
    let hot = '';
    try { hot = String((await require('./kv_savings_qr').sqHotAddress()) || ''); } catch {}
    const said = (await _as().getItem(K_BACKUP_SAID)) === '1';
    st.backup = said || (!!kc && !!hot && kc.split(':')[1] === hot.split(':')[1]);
  } catch {}
  try { st.seed = (await require('./kv_home_lane').kvLaneSeedStatus()) === 'active'; } catch {}
  let proof: any = null;
  try { proof = await require('./kv_id_spv').kvStoredIdProof(); } catch {}
  st.anchor = !!proof;
  try {
    const declared = !!(await _as().getItem('kv_wots_declared_tx'));
    st.quantum = declared || !!(proof && proof.record && proof.record.d && proof.record.d.wpk);
  } catch {}
  return st;
}

export const FirstRunChecklist: React.FC<{ onProfile?: () => void; onReceive?: () => void }> = ({ onProfile, onReceive }) => {
  const [st, setSt] = useState<KvFirstRunState | null>(null);
  const [hidden, setHidden] = useState(true);
  const refresh = useCallback(async () => {
    try { setHidden((await _as().getItem(K_HIDDEN)) === '1'); } catch { setHidden(false); }
    try { setSt(await kvFirstRunState()); } catch {}
  }, []);
  useEffect(() => { refresh(); const t = setInterval(refresh, 20000); return () => clearInterval(t); }, [refresh]);
  if (hidden || !st) return null;
  const items: Array<{ done: boolean; title: string; where: string; go?: () => void; why: string; canSay?: boolean }> = [
    { done: st.backup, title: 'Make your QR backup cards', where: 'Profile → Security & Backup', go: onProfile, why: 'Without a backup, a lost phone means lost money.', canSay: true },
    { done: st.seed, title: 'Set up your money seed', where: 'Receive → Money seed', go: onReceive, why: 'Turns on hidden addresses for your payments.' },
    { done: st.anchor, title: 'Anchor your identity', where: 'Receive → Anchor identity', go: onReceive, why: 'A dated, on-chain proof that this identity is yours.' },
    { done: st.quantum, title: 'Commit your quantum-safe key', where: 'Profile → Identity Proof Kit', go: onProfile, why: 'Lets you hand your identity to a quantum-safe key later.' },
  ];
  const left = items.filter((i) => !i.done).length;
  if (left === 0) return null;
  return (
    <View style={{ backgroundColor: '#14141f', borderRadius: 14, borderWidth: 1, borderColor: '#D4AF37', padding: 14, marginHorizontal: 16, marginBottom: 14 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <Text style={{ color: '#D4AF37', fontSize: 15, fontWeight: 'bold' }}>{'Set up your wallet · ' + (items.length - left) + ' of ' + items.length}</Text>
        <TouchableOpacity onPress={async () => { try { await _as().setItem(K_HIDDEN, '1'); } catch {} setHidden(true); }}>
          <Text style={{ color: '#777', fontSize: 12 }}>Hide</Text>
        </TouchableOpacity>
      </View>
      {items.map((i, n) => (
        <TouchableOpacity key={n} disabled={i.done} onPress={i.go} style={{ flexDirection: 'row', alignItems: 'flex-start', marginTop: 10, opacity: i.done ? 0.55 : 1 }}>
          <View style={{ width: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center', marginRight: 10, marginTop: 1,
            backgroundColor: i.done ? '#10B981' : 'transparent', borderWidth: i.done ? 0 : 2, borderColor: '#D4AF37' }}>
            <Text style={{ color: i.done ? '#fff' : '#D4AF37', fontSize: 12, fontWeight: 'bold' }}>{i.done ? '✓' : String(n + 1)}</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ color: i.done ? '#888' : '#fff', fontSize: 13, fontWeight: 'bold', textDecorationLine: i.done ? 'line-through' : 'none' }}>{i.title}</Text>
            {!i.done && <Text style={{ color: '#aaa', fontSize: 11, marginTop: 2 }}>{i.why + '  ' + i.where + ' ›'}</Text>}
            {!i.done && i.canSay && (
              <TouchableOpacity onPress={async () => { try { await _as().setItem(K_BACKUP_SAID, '1'); } catch {} refresh(); }} style={{ marginTop: 4 }}>
                <Text style={{ color: '#D4AF37', fontSize: 11 }}>I already have my backup ✓</Text>
              </TouchableOpacity>
            )}
          </View>
        </TouchableOpacity>
      ))}
    </View>
  );
};
