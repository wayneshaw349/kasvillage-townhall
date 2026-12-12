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

// KV_PUBLISH_BUILDER: the checklist as 4 steps - make it, check it, list it, publish it.
// Still display only: the scan decides, publishing code is untouched.
export const KvPublishChecklist: React.FC<{ onRunCheck?: () => void }> = ({ onRunCheck }) => {
  const [scan, setScan] = useState<KvScanSummary>(kvScanSummary(g.__kvLastScan, g.__kvLastRawFetch));
  const [ready, setReady] = useState<Record<string, boolean>>({});
  const [open, setOpen] = useState<number | null>(null);
  useEffect(() => {
    (async () => { try { setReady(JSON.parse((await require('@react-native-async-storage/async-storage').default.getItem(K_READY)) || '{}')); } catch {} })();
    const t = setInterval(() => setScan(kvScanSummary(g.__kvLastScan, g.__kvLastRawFetch)), 1500); // follow the scan when it runs
    return () => clearInterval(t);
  }, []);
  const tick = useCallback(async (id: string) => {
    const next = { ...ready, [id]: !ready[id] }; setReady(next);
    try { await require('@react-native-async-storage/async-storage').default.setItem(K_READY, JSON.stringify(next)); } catch {}
  }, [ready]);

  const s = scan;
  const safetyOk = s.ran && s.passed;
  const readyCount = READY_ITEMS.filter((i) => ready[i.id]).length;
  const done = [!!ready.made || s.ran, safetyOk, readyCount === READY_ITEMS.length, false];
  const current = done.findIndex((d) => !d);
  const shown = open === null ? current : open;

  const Row = ({ state, label, how }: { state: 'ok' | 'warn' | 'bad' | 'todo'; label: string; how: string }) => (
    <TouchableOpacity onPress={() => Alert.alert(label, how)} style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 8, minHeight: 44 }}>
      <Text style={{ width: 26, fontSize: 16 }}>{state === 'ok' ? '✅' : state === 'warn' ? '⚠️' : state === 'bad' ? '❌' : '⬜'}</Text>
      <Text style={{ flex: 1, fontSize: 14, color: state === 'bad' ? '#991b1b' : '#1c1917' }}>{label} <Text style={{ color: '#a8a29e' }}>ⓘ</Text></Text>
    </TouchableOpacity>
  );
  const Btn = ({ label, onPress, solid }: { label: string; onPress: () => void; solid?: boolean }) => (
    <TouchableOpacity onPress={onPress} style={{ marginTop: 8, minHeight: 46, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: solid ? '#b45309' : '#fff', borderWidth: solid ? 0 : 1.5, borderColor: '#b45309' }}>
      <Text style={{ color: solid ? '#fff' : '#b45309', fontWeight: 'bold', fontSize: 14 }}>{label}</Text>
    </TouchableOpacity>
  );
  const steps: Array<{ title: string; sub: string; body: React.ReactNode }> = [
    { title: 'Make your game', sub: 'One .html file, or a no-code Game JSON', body: (<>
      <Text style={{ fontSize: 13, color: '#44403c', lineHeight: 19 }}>{'Your game is ONE .html file with everything inside it - or a no-code Game JSON (see "Publish Game JSON" below).\n\n• It must import at least one KasVillage module, e.g.\n   import { kvFetch } from \'./procedural_sdk\'\n• Draw textures with code: kasvillage_materials (bricks, cobble, wood, metal...). Real photos are not allowed.\n• Use kvFetch() instead of fetch().'}</Text>
      <Btn label={ready.made ? '✓ My game file is ready' : 'My game file is ready'} onPress={() => tick('made')} solid={!ready.made} />
    </>) },
    { title: 'Safety check', sub: safetyOk ? 'Passed' : s.ran ? (s.critical + s.high + s.medium) + ' problem(s) to fix' : 'Paste your code and run the check', body: (<>
      {!s.ran ? (
        <Text style={{ fontSize: 13, color: '#44403c', lineHeight: 19 }}>Paste your game code into the safety check. It looks for anything that could hurt players: eval, iframes, outside scripts, real photos, hidden pictures, camera, HTML injection.</Text>
      ) : (<>
        <Row state={s.critical + s.high + s.medium === 0 ? 'ok' : 'bad'} label={s.critical + s.high + s.medium === 0 ? 'No problems found' : (s.critical + s.high + s.medium) + ' problem(s) to fix'} how="The check blocks eval / new Function, iframes, outside scripts and workers, real images (photos, embedded or hidden in data), camera and HTML injection. Open the check to see each line it flagged." />
        <Row state={s.sdkImport ? 'ok' : 'bad'} label="Imports a KasVillage module" how={"One line is enough, for example:\nimport { kvFetch } from './procedural_sdk';"} />
        <Row state={s.rawFetch ? 'warn' : 'ok'} label={s.rawFetch ? 'Uses fetch() - switch to kvFetch()' : 'Network goes through kvFetch'} how="kvFetch() blocks image downloads and keeps your game on approved sites." />
      </>)}
      {onRunCheck ? <Btn label={s.ran ? 'Run the check again' : 'Run safety check'} onPress={onRunCheck} solid={!safetyOk} /> : null}
    </>) },
    { title: 'Get your listing ready', sub: readyCount + ' of ' + READY_ITEMS.length + ' done (recommended)', body: (<>
      {READY_ITEMS.map((i) => (
        <View key={i.id} style={{ flexDirection: 'row', alignItems: 'center', minHeight: 46 }}>
          <TouchableOpacity onPress={() => tick(i.id)} style={{ width: 46, height: 46, alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ fontSize: 20 }}>{ready[i.id] ? '☑️' : '⬜'}</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={() => Alert.alert(i.label, i.how)} style={{ flex: 1, paddingVertical: 8 }}>
            <Text style={{ fontSize: 14, color: '#1c1917' }}>{i.label} <Text style={{ color: '#a8a29e' }}>ⓘ</Text></Text>
          </TouchableOpacity>
        </View>
      ))}
    </>) },
    { title: 'Publish', sub: safetyOk ? 'Ready when you are' : 'Pass the safety check first', body: (<>
      <Text style={{ fontSize: 13, color: '#44403c', lineHeight: 19 }}>{'• Code game: tap  ＋ NEW GAME  on the 🎮 PUBLISH YOUR GAME shelf below. You can Test run before spending anything.\n• No-code game: use Publish Game JSON below.\n\nYour pledge stays yours - you get it back when you remove the game. You see the exact cost before anything is spent.'}</Text>
    </>) },
  ];
  const allDone = done[0] && done[1] && done[2];
  return (
    <View style={{ backgroundColor: '#fff', borderRadius: 12, padding: 14, marginBottom: 12, borderWidth: 2, borderColor: allDone ? '#16a34a' : '#D4AF37' }}>
      <Text style={{ fontSize: 16, fontWeight: 'bold', color: '#1c1917' }}>🛠 Publish a game in 4 steps</Text>
      <Text style={{ fontSize: 12, color: '#78716c', marginTop: 2 }}>Tap a step to open it. Nothing is spent until step 4.</Text>
      {steps.map((st, n) => {
        const isOpen = shown === n; const d = done[n];
        return (
          <View key={n} style={{ marginTop: 10, borderRadius: 10, borderWidth: 1, borderColor: isOpen ? '#D4AF37' : '#e7e5e4', backgroundColor: isOpen ? '#fffbeb' : '#fafaf9' }}>
            <TouchableOpacity onPress={() => setOpen(isOpen ? -1 : n)} style={{ flexDirection: 'row', alignItems: 'center', padding: 10, minHeight: 52 }}>
              <View style={{ width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center', backgroundColor: d ? '#16a34a' : n === current ? '#b45309' : '#d6d3d1', marginRight: 10 }}>
                <Text style={{ color: '#fff', fontWeight: 'bold' }}>{d ? '✓' : String(n + 1)}</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 15, fontWeight: 'bold', color: '#1c1917' }}>{st.title}</Text>
                <Text style={{ fontSize: 12, color: d ? '#15803d' : '#78716c' }}>{st.sub}</Text>
              </View>
              <Text style={{ color: '#a8a29e', fontSize: 16 }}>{isOpen ? '▾' : '▸'}</Text>
            </TouchableOpacity>
            {isOpen ? <View style={{ paddingHorizontal: 12, paddingBottom: 12 }}>{st.body}</View> : null}
          </View>
        );
      })}
      <Text style={{ fontSize: 11, color: '#78716c', marginTop: 10 }}>This guide never blocks you - the safety check itself decides, same as before.</Text>
    </View>
  );
};
