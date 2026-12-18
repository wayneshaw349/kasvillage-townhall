// kv_ui.tsx - KV_UI: one set of "furniture" for every room.
// Each room keeps its own backdrop + one accent colour; buttons, cards, headers,
// folds and text sizes are the same everywhere so people know how to use any screen.
import React, { useState } from 'react';
import { View, Text, TouchableOpacity, ViewStyle, TextStyle } from 'react-native';

// ---- Text: four sizes only ----
export const KV_TYPE = {
  title: { fontSize: 22, fontWeight: '800', lineHeight: 28 } as TextStyle,
  heading: { fontSize: 17, fontWeight: '800', lineHeight: 22 } as TextStyle,
  body: { fontSize: 14, fontWeight: '400', lineHeight: 20 } as TextStyle,
  small: { fontSize: 12, fontWeight: '400', lineHeight: 17 } as TextStyle,
};

// ---- Shapes ----
export const KV_SHAPE = { card: 16, inner: 12, pad: 16, gap: 12, btn: 48, btn2: 44 };

// ---- Rooms: backdrop + accent. Everything else is shared. ----
export type KvRoomName = 'wallet' | 'profile' | 'townhall' | 'workspace' | 'stats' | 'village';
export type KvRoom = { bg: string; card: string; inner: string; line: string; text: string; sub: string; accent: string; onAccent: string; good: string; warn: string; bad: string };
const DARK = { bg: '#1C1917', card: '#292524', inner: '#1C1917', line: '#44403C', text: '#FFFFFF', sub: '#A8A29E', good: '#10B981', warn: '#F59E0B', bad: '#EF4444' };
const LIGHT = { bg: '#FBF6EE', card: '#FFFFFF', inner: '#FAF6F0', line: '#E7DCCB', text: '#1C1917', sub: '#78716C', good: '#15803D', warn: '#B45309', bad: '#B91C1C' };
export const KV_ROOMS: Record<KvRoomName, KvRoom> = {
  wallet: { ...DARK, accent: '#F59E0B', onAccent: '#1C1917' },
  profile: { ...DARK, accent: '#D4AF37', onAccent: '#1C1917' },
  village: { ...DARK, accent: '#10B981', onAccent: '#06281d' },
  stats: { ...DARK, bg: '#0b0a08', card: '#12100c', inner: '#1a1712', line: '#4a3f2e', accent: '#FF5EC8', onAccent: '#2a0a1f' },
  townhall: { ...LIGHT, accent: '#D97706', onAccent: '#FFFFFF' },
  workspace: { ...LIGHT, accent: '#B45309', onAccent: '#FFFFFF' },
};
export const kvRoom = (r?: KvRoomName) => KV_ROOMS[r || 'wallet'];

// ---- Card ----
export const KvCard: React.FC<{ room?: KvRoomName; accent?: string; style?: ViewStyle; children?: React.ReactNode }> = ({ room, accent, style, children }) => {
  const R = kvRoom(room);
  return (
    <View style={[{ backgroundColor: R.card, borderRadius: KV_SHAPE.card, padding: KV_SHAPE.pad, marginBottom: KV_SHAPE.gap + 4, borderWidth: 1, borderColor: R.line },
      accent ? { borderLeftWidth: 4, borderLeftColor: accent } : null, style]}>
      {children}
    </View>
  );
};

// ---- Text helpers ----
export const KvTitle: React.FC<{ room?: KvRoomName; children?: React.ReactNode; style?: TextStyle }> = ({ room, children, style }) => <Text style={[KV_TYPE.title, { color: kvRoom(room).text }, style]}>{children}</Text>;
export const KvHeading: React.FC<{ room?: KvRoomName; children?: React.ReactNode; style?: TextStyle }> = ({ room, children, style }) => <Text style={[KV_TYPE.heading, { color: kvRoom(room).text }, style]}>{children}</Text>;
export const KvBody: React.FC<{ room?: KvRoomName; children?: React.ReactNode; style?: TextStyle; sub?: boolean }> = ({ room, children, style, sub }) => <Text style={[KV_TYPE.body, { color: sub ? kvRoom(room).sub : kvRoom(room).text }, style]}>{children}</Text>;
export const KvSmall: React.FC<{ room?: KvRoomName; children?: React.ReactNode; style?: TextStyle }> = ({ room, children, style }) => <Text style={[KV_TYPE.small, { color: kvRoom(room).sub }, style]}>{children}</Text>;
export const KvSection: React.FC<{ room?: KvRoomName; children?: React.ReactNode }> = ({ room, children }) => (
  <Text style={[KV_TYPE.small, { color: kvRoom(room).sub, fontWeight: '700', letterSpacing: 0.5, marginTop: 8, marginBottom: 8, marginHorizontal: 4 }]}>{children}</Text>
);

// ---- Buttons: main (solid) and second (outlined) ----
export const KvButton: React.FC<{ room?: KvRoomName; label: string; onPress?: () => void; kind?: 'main' | 'second'; disabled?: boolean; style?: ViewStyle; color?: string }> = ({ room, label, onPress, kind = 'main', disabled, style, color }) => {
  const R = kvRoom(room); const c = color || R.accent; const main = kind === 'main';
  return (
    <TouchableOpacity onPress={() => { try { require('./kv_haptics').kvBuzz('tap'); } catch {} onPress && onPress(); }} disabled={disabled} activeOpacity={0.75}
      style={[{ minHeight: main ? KV_SHAPE.btn : KV_SHAPE.btn2, borderRadius: KV_SHAPE.inner, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16, marginTop: 10,
        backgroundColor: main ? c : 'transparent', borderWidth: main ? 0 : 1.5, borderColor: c, opacity: disabled ? 0.5 : 1 }, style]}>
      <Text style={{ fontSize: 15, fontWeight: '800', color: main ? R.onAccent : c }}>{label}</Text>
    </TouchableOpacity>
  );
};

// ---- Row: icon + title + one-line hint + chevron (menus inside cards) ----
export const KvRow: React.FC<{ room?: KvRoomName; icon?: string; title: string; sub?: string; onPress?: () => void; right?: React.ReactNode; children?: React.ReactNode }> = ({ room, icon, title, sub, onPress, right, children }) => {
  const R = kvRoom(room);
  return (
    <TouchableOpacity onPress={onPress} disabled={!onPress} activeOpacity={0.7}
      style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: R.inner, borderRadius: KV_SHAPE.inner, padding: 14, marginTop: 8, minHeight: 56 }}>
      {icon ? <Text style={{ fontSize: 22, marginRight: 12 }}>{icon}</Text> : null}
      <View style={{ flex: 1 }}>
        <Text style={[KV_TYPE.body, { color: R.text, fontWeight: '700' }]}>{title}</Text>
        {sub ? <Text style={[KV_TYPE.small, { color: R.sub, marginTop: 2 }]}>{sub}</Text> : null}
        {children}
      </View>
      {right !== undefined ? right : onPress ? <Text style={{ fontSize: 22, color: R.sub, marginLeft: 8 }}>›</Text> : null}
    </TouchableOpacity>
  );
};

// ---- Fold: same Show/Hide header everywhere, with a one-line hint while closed ----
export const KvFold: React.FC<{ room?: KvRoomName; icon?: string; title: string; hint?: string; open?: boolean; onToggle?: (o: boolean) => void; startOpen?: boolean; children?: React.ReactNode; alarm?: boolean }> = ({ room, icon, title, hint, open, onToggle, startOpen, children, alarm }) => {
  const R = kvRoom(room);
  const [own, setOwn] = useState(!!startOpen);
  const isOpen = open !== undefined ? open : own;
  const toggle = () => { const n = !isOpen; if (onToggle) onToggle(n); if (open === undefined) setOwn(n); };
  return (
    <KvCard room={room} accent={alarm ? R.bad : undefined}>
      <TouchableOpacity onPress={toggle} activeOpacity={0.7} style={{ flexDirection: 'row', alignItems: 'center', minHeight: 44 }}>
        {icon ? <Text style={{ fontSize: 20, marginRight: 10 }}>{icon}</Text> : null}
        <Text style={[KV_TYPE.heading, { color: R.text, flex: 1 }]}>{title}</Text>
        <Text style={[KV_TYPE.small, { color: R.accent, fontWeight: '700' }]}>{isOpen ? 'Hide ▴' : 'Show ▾'}</Text>
      </TouchableOpacity>
      {!isOpen && hint ? <Text style={[KV_TYPE.small, { color: R.sub, marginTop: 2 }]}>{hint}</Text> : null}
      {isOpen ? <View style={{ marginTop: 8 }}>{children}</View> : null}
    </KvCard>
  );
};

// ---- Status mark: same ✓ / ⚠ / ✕ look everywhere ----
export const KvStatus: React.FC<{ room?: KvRoomName; state: 'good' | 'warn' | 'bad' | 'off'; label: string }> = ({ room, state, label }) => {
  const R = kvRoom(room);
  const col = state === 'good' ? R.good : state === 'warn' ? R.warn : state === 'bad' ? R.bad : R.sub;
  const mark = state === 'good' ? '✓' : state === 'warn' ? '⚠' : state === 'bad' ? '✕' : '○';
  return <Text style={[KV_TYPE.small, { color: col, fontWeight: '800' }]}>{mark + ' ' + label}</Text>;
};

// ---- Screen header: ← Back always top-left, title next to it ----
export const KvHeader: React.FC<{ room?: KvRoomName; title: string; onBack?: () => void; right?: React.ReactNode }> = ({ room, title, onBack, right }) => {
  const R = kvRoom(room);
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: 52, marginBottom: 12 }}>
      {onBack ? (
        <TouchableOpacity onPress={onBack} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }} style={{ minHeight: 44, justifyContent: 'center', paddingRight: 12 }}>
          <Text style={{ fontSize: 16, fontWeight: '700', color: R.accent }}>← Back</Text>
        </TouchableOpacity>
      ) : null}
      <Text style={[KV_TYPE.title, { color: R.text, flex: 1 }]} numberOfLines={1}>{title}</Text>
      {right}
    </View>
  );
};
