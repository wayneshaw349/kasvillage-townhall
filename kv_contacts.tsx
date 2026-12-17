// kv_contacts.tsx - KV_CONTACTS: pay a PERSON, not a long address.
// Your people come from what is already on this phone: addresses you paid, people you met in person,
// and deal partners. Give them a name once; after that, Send -> "Pick a person". Stays on this phone.
import React, { useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, Modal, TextInput, FlatList, Alert } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

const NAMES = 'kv_contact_names_v1';
export type KvContact = { addr: string; name: string; from: string[] };

export async function kvContactNames(): Promise<Record<string, string>> {
  try { return JSON.parse((await AsyncStorage.getItem(NAMES)) || '{}'); } catch { return {}; }
}
export async function kvSetContactName(addr: string, name: string) {
  const all = await kvContactNames(); const n = name.trim().slice(0, 40);
  if (n) all[addr] = n; else delete all[addr];
  try { await AsyncStorage.setItem(NAMES, JSON.stringify(all)); } catch {}
}

/** Everyone this phone knows, newest first. Named people first. */
export async function kvContacts(): Promise<KvContact[]> {
  const map = new Map<string, KvContact>();
  const add = (addr: string, src: string) => {
    if (!addr || !/^kaspa(test)?:/.test(addr)) return;
    const c = map.get(addr) || { addr, name: '', from: [] }; if (!c.from.includes(src)) c.from.push(src); map.set(addr, c);
  };
  try { for (const a of await require('./kv_send_check').kvPaidList()) add(typeof a === 'string' ? a : a?.addr, 'paid'); } catch {}
  try { for (const r of await require('./kv_met').kvMetList()) add(r.withAddr, 'met'); } catch {}
  try {
    const L = require('./local_agreements'); const all = await L.listAgreements();
    const P = require('./kv_proposal');
    for (const a of all || []) { // the other side's address comes from the signed proposal body
      try { const pr = a.proposalBody ? P.parseProposal(a.proposalBody) : null; if (pr) add(a.role === 'buyer' ? pr.sellerAddress : pr.buyerAddress, 'deal'); } catch {}
    }
  } catch {}
  const names = await kvContactNames();
  for (const [addr, n] of Object.entries(names)) { const c = map.get(addr) || { addr, name: '', from: [] }; c.name = n; map.set(addr, c); }
  return [...map.values()].sort((a, b) => (a.name ? 0 : 1) - (b.name ? 0 : 1));
}

const FROM: Record<string, string> = { paid: 'paid before', met: '🤝 met in person', deal: 'deal partner' };

export const KvContactPicker: React.FC<{ visible: boolean; onClose: () => void; onPick: (addr: string, name: string) => void }> = ({ visible, onClose, onPick }) => {
  const [list, setList] = useState<KvContact[]>([]); const [q, setQ] = useState('');
  const [edit, setEdit] = useState<KvContact | null>(null); const [nm, setNm] = useState('');
  const load = async () => setList(await kvContacts());
  useEffect(() => { if (visible) load(); }, [visible]);
  const shown = list.filter((c) => !q || (c.name + ' ' + c.addr).toLowerCase().includes(q.toLowerCase()));
  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: '#1C1917', paddingTop: 54, paddingHorizontal: 16 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 10 }}>
          <Text style={{ color: '#fff', fontSize: 22, fontWeight: '800', flex: 1 }}>👥 Pick a person</Text>
          <TouchableOpacity onPress={onClose} style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 8 }}><Text style={{ color: '#F59E0B', fontSize: 16, fontWeight: '700' }}>Close</Text></TouchableOpacity>
        </View>
        <Text style={{ color: '#A8A29E', fontSize: 13, marginBottom: 10 }}>People you paid, met in person, or did a deal with. Tap ✏️ to give someone a name. Names stay on this phone only.</Text>
        <TextInput value={q} onChangeText={setQ} placeholder="Search name or address" placeholderTextColor="#78716C"
          style={{ minHeight: 46, borderRadius: 12, backgroundColor: '#292524', color: '#fff', paddingHorizontal: 12, fontSize: 15, marginBottom: 8 }} />
        <FlatList data={shown} keyExtractor={(c) => c.addr}
          ListEmptyComponent={<Text style={{ color: '#A8A29E', marginTop: 20, textAlign: 'center' }}>Nobody yet. After your first payment, deal or in-person meeting, people show up here.</Text>}
          renderItem={({ item: c }) => (
            <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: '#292524', borderRadius: 12, padding: 12, marginBottom: 8 }}>
              <TouchableOpacity style={{ flex: 1 }} onPress={() => { onPick(c.addr, c.name); onClose(); }}>
                <Text style={{ color: '#fff', fontSize: 15, fontWeight: '700' }}>{c.name || 'No name yet'}</Text>
                <Text style={{ color: '#A8A29E', fontSize: 12, marginTop: 2 }}>{c.addr.slice(0, 14) + '…' + c.addr.slice(-6)}</Text>
                <Text style={{ color: '#10B981', fontSize: 11, marginTop: 2 }}>{c.from.map((f) => FROM[f] || f).join(' · ')}</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={() => { setEdit(c); setNm(c.name); }} style={{ minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' }}>
                <Text style={{ fontSize: 18 }}>✏️</Text>
              </TouchableOpacity>
            </View>
          )} />
        <Modal visible={!!edit} transparent animationType="fade" onRequestClose={() => setEdit(null)}>
          <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'center', padding: 24 }}>
            <View style={{ backgroundColor: '#292524', borderRadius: 16, padding: 16 }}>
              <Text style={{ color: '#fff', fontSize: 17, fontWeight: '800' }}>Name this person</Text>
              <Text style={{ color: '#A8A29E', fontSize: 12, marginTop: 4 }}>{edit ? edit.addr.slice(0, 18) + '…' + edit.addr.slice(-6) : ''}</Text>
              <TextInput value={nm} onChangeText={setNm} autoFocus placeholder="e.g. Kofi the baker" placeholderTextColor="#78716C"
                style={{ minHeight: 46, borderRadius: 12, backgroundColor: '#1C1917', color: '#fff', paddingHorizontal: 12, fontSize: 15, marginTop: 10 }} />
              <View style={{ flexDirection: 'row', marginTop: 12 }}>
                <TouchableOpacity onPress={() => setEdit(null)} style={{ flex: 1, minHeight: 46, alignItems: 'center', justifyContent: 'center' }}><Text style={{ color: '#A8A29E', fontWeight: '700' }}>Cancel</Text></TouchableOpacity>
                <TouchableOpacity onPress={async () => { if (edit) await kvSetContactName(edit.addr, nm); setEdit(null); load(); }} style={{ flex: 1, minHeight: 46, borderRadius: 12, backgroundColor: '#F59E0B', alignItems: 'center', justifyContent: 'center' }}><Text style={{ color: '#1C1917', fontWeight: '800' }}>Save</Text></TouchableOpacity>
              </View>
            </View>
          </View>
        </Modal>
      </View>
    </Modal>
  );
};

/** One-line helper for the Send screen: "Paying Kofi the baker" when the address has a name. */
export async function kvNameFor(addr: string): Promise<string> { return (await kvContactNames())[addr] || ''; }
