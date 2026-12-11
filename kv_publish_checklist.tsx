// kv_publish_checklist.tsx - KV_PUBLISH_CHECK: "ready to publish?" for games & DApps.
// SAFETY rows mirror the existing SDK scan result (nothing new is enforced - the scan
// itself still decides). READY rows are quality reminders the dev ticks; they never block.
// Display only.

import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, Alert } from 'react-native';

const K_READY = 'kv_publish_ready_v1';
const g: any = globalThis as any;

export interface KvScanSummary { ran: boolean; passed: boolean; sdkImport: boolean; rawFetch: boolean; critical: number; high: number; medium: number }

/** Pure: summarize a scanDAppCode() result for the checklist. */
export function kvScanSummary(r: any, rawFetchSeen?: boolean): KvScanSummary {
  if (!r) return { ran: false, passed: false, sdkImport: false, rawFetch: false, critical: 0, high: 0, medium: 0 };
  const v: any[] = r.violations || []; const w: any[] = r.warnings || [];
  const count = (sev: string) => v.filter((x) => x.severity === sev && x.pattern !== 'missing_sdk_import').length;
  return {
    ran: true, passed: !!r.passed,
    sdkImport: !v.some((x) => x.pattern === 'missing_sdk_import'),
    rawFetch: !!rawFetchSeen || w.some((x) => x.pattern === 'raw_fetch_without_kvFetch'),
    critical: count('critical'), high: count('high'), medium: count('medium'),
  };
}

const READY_ITEMS: Array<{ id: string; label: string; how: string }> = [
  { id: 'board', label: 'At least one playable board', how: 'Play it start to finish on your own phone once before publishing - an empty or broken game hurts your record.' },
  { id: 'info', label: 'Name, category and description filled in', how: 'Players pick games by these. One clear sentence on what the game is.' },
  { id: 'video', label: 'Video demo link added', how: 'A 15-60s Instagram Reel or TikTok showing gameplay - it is your listing\'s first impression.' },
  { id: 'pledge', label: 'Pledge chosen', how: 'Your KAS pledge stays yours (locked, returned later). A bigger pledge = more visibility.' },
];

export const KvPublishChecklist: React.FC = () => {
  const [scan, setScan] = useState<KvScanSummary>(kvScanSummary(g.__kvLastScan, g.__kvLastRawFetch));
  const [ready, setReady] = useState<Record<string, boolean>>({});
  useEffect(() => {
    (async () => { try { setReady(JSON.parse((await require('@react-native-async-storage/async-storage').default.getItem(K_READY)) || '{}')); } catch {} })();
    const t = setInterval(() => setScan(kvScanSummary(g.__kvLastScan, g.__kvLastRawFetch)), 1500); // follow the scan when it runs
    return () => clearInterval(t);
  }, []);
  const tick = useCallback(async (id: string) => {
    const next = { ...ready, [id]: !ready[id] }; setReady(next);
    try { await require('@react-native-async-storage/async-storage').default.setItem(K_READY, JSON.stringify(next)); } catch {}
  }, [ready]);

  const Row = ({ state, label, how }: { state: 'ok' | 'warn' | 'bad' | 'todo'; label: string; how: string }) => (
    <TouchableOpacity onPress={() => Alert.alert(label, how)} style={{ flexDirection: 'row', alignItems: 'flex-start', paddingVertical: 6, minHeight: 36 }}>
      <Text style={{ width: 24, fontSize: 15 }}>{state === 'ok' ? '✅' : state === 'warn' ? '⚠️' : state === 'bad' ? '❌' : '⬜'}</Text>
      <Text style={{ flex: 1, fontSize: 13, color: state === 'bad' ? '#991b1b' : '#1c1917' }}>{label} <Text style={{ color: '#a8a29e' }}>ⓘ</Text></Text>
    </TouchableOpacity>
  );
  const s = scan;
  const safetyOk = s.ran && s.passed;
  const readyCount = READY_ITEMS.filter((i) => ready[i.id]).length;
  return (
    <View style={{ backgroundColor: '#fff', borderRadius: 12, padding: 14, marginBottom: 12, borderWidth: 2, borderColor: safetyOk && readyCount === READY_ITEMS.length ? '#16a34a' : '#D4AF37' }}>
      <Text style={{ fontSize: 15, fontWeight: 'bold', color: '#1c1917' }}>✔ Ready to publish?</Text>
      <Text style={{ fontSize: 12, color: '#78716c', marginTop: 2 }}>Tap any line to see what it means.</Text>

      <Text style={{ fontSize: 11, fontWeight: 'bold', color: '#991b1b', letterSpacing: 1, marginTop: 10 }}>SAFETY · MUST PASS</Text>
      {!s.ran ? (
        <Row state="todo" label="Run the SDK Compliance Check (below)" how="Paste your DApp code into SDK Compliance Check. It looks for anything that could hurt players: eval, iframes, outside scripts, real photos or camera, HTML injection." />
      ) : (<>
        <Row state={s.critical + s.high + s.medium === 0 ? 'ok' : 'bad'} label={s.critical + s.high + s.medium === 0 ? 'Safety scan: no problems found' : 'Safety scan: ' + (s.critical + s.high + s.medium) + ' problem(s) to fix'} how="The scan blocks eval / new Function, iframes, outside scripts, workers and CSS, real images, photos and camera, and innerHTML / document.write. Open the Compliance Check to see each line it flagged." />
        <Row state={s.sdkImport ? 'ok' : 'bad'} label="Imports a KasVillage module" how={"One line is enough, for example:\nimport { kvFetch } from './procedural_sdk';\n\nEverything else (avatar, rendering, audio...) is optional building blocks."} />
        <Row state={s.rawFetch ? 'warn' : 'ok'} label={s.rawFetch ? 'Uses raw fetch() - switch to kvFetch()' : 'Network goes through kvFetch (or not used)'} how="kvFetch() blocks image downloads at runtime and keeps your game on approved domains. Raw fetch() is allowed today but shows this warning." />
      </>)}

      <Text style={{ fontSize: 11, fontWeight: 'bold', color: '#92400e', letterSpacing: 1, marginTop: 10 }}>{'READY · ' + readyCount + ' OF ' + READY_ITEMS.length + ' (TICK WHEN DONE)'}</Text>
      {READY_ITEMS.map((i) => (
        <View key={i.id} style={{ flexDirection: 'row', alignItems: 'center' }}>
          <TouchableOpacity onPress={() => tick(i.id)} style={{ width: 36, height: 36, alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ fontSize: 18 }}>{ready[i.id] ? '☑️' : '⬜'}</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={() => Alert.alert(i.label, i.how)} style={{ flex: 1, paddingVertical: 6 }}>
            <Text style={{ fontSize: 13, color: '#1c1917' }}>{i.label} <Text style={{ color: '#a8a29e' }}>ⓘ</Text></Text>
          </TouchableOpacity>
        </View>
      ))}
      <Text style={{ fontSize: 11, color: '#78716c', marginTop: 8 }}>
        {safetyOk ? (readyCount === READY_ITEMS.length ? 'All set - publish when you are ready.' : 'Safe to publish. The unticked items are recommended, not required.') : 'Publishing still works exactly as before - the scan itself decides. This list just shows where you stand.'}
      </Text>
    </View>
  );
};
