// KV_PAINTING: "Phakeski painting" - an abstract painting made from the villager's own avatar SVG.
// Cosmetic only: seeded by the avatar hash, nothing is stored or sent.
import React from 'react';
import { View, Text } from 'react-native';
import Svg, { Rect, Circle, Path, G, Line } from 'react-native-svg';

const PALS = [
  ['#b5482a', '#f0b04a', '#5a2a14', '#f6e3c4'], ['#c2643a', '#f5c76b', '#7a3a1e', '#fbe9cf'],
  ['#8a4b2a', '#d9963c', '#3b2113', '#efd9b5'], ['#e2a15a', '#f7dca8', '#a8572e', '#fff3dc'],
  ['#9c5a28', '#e8b458', '#4a2a12', '#f3e2c2'], ['#d4952c', '#fbe3a6', '#8c3b1c', '#fff6e2'],
  ['#a0622e', '#e2c06a', '#5c3418', '#f2e4c4'], ['#cf6a3a', '#ffc977', '#6e2c16', '#fde7c8'],
];
const COOL = ['#5fc4b4', '#b9a7e6', '#8ec5e8', '#a9c79a', '#f29bc2', '#f29bc2', '#f29bc2'];

export function kvRng(seed: string) {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return () => { h = Math.imul(h ^ (h >>> 15), 2246822507) ^ Math.imul(h ^ (h >>> 13), 3266489909); h >>>= 0; return (h % 1e6) / 1e6; };
}

const _hex = (c: any) => typeof c === 'string' && /^#[0-9a-fA-F]{6}$/.test(c);
const _dark = (c: string, k = 0.6) => '#' + [1, 3, 5].map((i) => Math.round(parseInt(c.slice(i, i + 2), 16) * k).toString(16).padStart(2, '0')).join('');

export function KvPhakeskiPainting({ paths, seed, width = 200, colors }: { paths: string[]; seed: string; width?: number; colors?: string[] }) {
  const W = 132, H = 168;
  const r = kvRng(seed || 'villager');
  const pick = PALS[Math.floor(r() * PALS.length)];
  // KV_PAINT_COLORS: use the villager's own onboarding colours when we have them
  const mine = Array.from(new Set((colors || []).filter(_hex))).slice(0, 3);
  const p = mine.length >= 2 ? [mine[0], mine[1], mine[2] || _dark(mine[0]), '#f7eee2'] : pick;
  const c = (i: number) => p[i % p.length];
  const bands = [0, 1, 2, 3].map((i) => { const x = r() * W, w = 20 + r() * 60; return { i, x, w, y: -10 + r() * 40, o: 0.25 + r() * 0.35, a: -20 + r() * 40 }; });
  const pink = `M${8 + r() * 20} ${140 + r() * 20} Q${50 + r() * 30} ${100 + r() * 30} ${110 + r() * 15} ${120 + r() * 30}`;
  const ring = { cx: 40 + r() * 50, cy: 30 + r() * 40, rr: 10 + r() * 14 };
  const dots = [0, 1, 2, 3, 4, 5].map((i) => ({ i, cx: r() * W, cy: r() * H, rr: 1.5 + r() * 4, f: i % 2 ? COOL[Math.floor(r() * 7)] : c(i + 1) }));
  const sq = { x: r() * 100, y: 110 + r() * 40, w: 14 + r() * 18, h: 14 + r() * 18, f: COOL[Math.floor(r() * 7)], a: r() * 45 };
  const lines = [0, 1, 2].map((i) => { const y = r() * H; return { i, y, y2: y + (r() - 0.5) * 60 }; });
  return (
    <Svg width={width} height={(width * H) / W} viewBox={`0 0 ${W} ${H}`}>
      <Rect width={W} height={H} fill={c(3)} />
      {bands.map((b) => (
        <Rect key={'b' + b.i} x={b.x - b.w / 2} y={b.y} width={b.w} height={H + 20} fill={c(b.i)} opacity={b.o} transform={`rotate(${b.a} ${b.x} ${H / 2})`} />
      ))}
      <G transform="translate(-82 8) scale(0.74)">
        {paths.map((d, i) => <Path key={'p' + i} d={d} fill={c(2)} stroke={c(1)} strokeWidth={1.6} opacity={0.92} />)}
      </G>
      <Path d={pink} stroke="#f29bc2" strokeWidth={5} fill="none" strokeLinecap="round" opacity={0.85} />
      <Circle cx={ring.cx} cy={ring.cy} r={ring.rr} fill="none" stroke={c(1)} strokeWidth={2.5} opacity={0.8} />
      {dots.map((d) => <Circle key={'d' + d.i} cx={d.cx} cy={d.cy} r={d.rr} fill={d.f} opacity={0.8} />)}
      <Rect x={sq.x} y={sq.y} width={sq.w} height={sq.h} fill={sq.f} opacity={0.7} transform={`rotate(${sq.a})`} />
      {lines.map((l) => <Line key={'l' + l.i} x1={0} y1={l.y} x2={W} y2={l.y2} stroke={c(3)} strokeWidth={1.2} opacity={0.6} />)}
    </Svg>
  );
}

export function KvPhakeskiCard({ paths, seed, colors }: { paths: string[]; seed: string; colors?: string[] }) {
  return (
    <View style={{ alignItems: 'center', marginTop: 14 }}>
      <Text style={{ color: '#f29bc2', fontSize: 14, fontWeight: 'bold', marginBottom: 6 }}>🎨 Phakeski painting</Text>
      <View style={{ borderWidth: 3, borderColor: '#D4AF37', borderRadius: 10, overflow: 'hidden' }}>
        <KvPhakeskiPainting paths={paths} seed={seed} width={180} colors={colors} />
      </View>
      <Text style={{ color: '#bfb2d9', fontSize: 12, marginTop: 6, textAlign: 'center' }}>An abstract painting by Phakeski, made from your villager.</Text>
    </View>
  );
}
