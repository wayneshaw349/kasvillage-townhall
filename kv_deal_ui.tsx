// kv_deal_ui.tsx - KV_DEAL_UI: display-only helpers for Neighbor Agreements.
//
//  - Titles on copied payloads: a plain-English first line ("📋 KasVillage deal
//    ... Step 2 of 7 ... who pastes it where") so a DM reader knows what it is.
//    kvDropTitle() removes that line again at every paste entrance, BEFORE the
//    existing parsers see the text, so the parsers and signing code are untouched.
//  - DealTracker: the 7-step timeline (done / now / next) for a phase + role.
//  - PlainReceipt / kvReceiptText: what the deal does with the money, in words.
//
// Nothing here builds, signs, verifies or sends a transaction.

import React, { useState, useRef } from 'react';
import { View, Text, TouchableOpacity, Animated, PanResponder } from 'react-native';

// ---------------------------------------------------------------------------
// Titles
// ---------------------------------------------------------------------------
export type KvPayloadKind = 'proposal' | 'templates' | 'cosig' | 'kill' | 'template' | 'response' | 'releasekey' | 'payload';

const TITLE_FOR: Record<KvPayloadKind, { step: string; what: string; todo: string }> = {
  proposal: { step: 'Step 1 of 7', what: "Buyer's proposal", todo: 'Seller: open Agreements and paste it in the blue "Paste Buyer Proposal" box' },
  templates: { step: 'Step 2 of 7', what: "🟧 Seller's safety net (refund + cancel templates)", todo: 'Buyer: paste it in the 🟧 AMBER box' },
  cosig: { step: 'Step 3 of 7', what: "🟩 Buyer's approval (co-signature)", todo: 'Seller: paste it in the 🟩 GREEN box' },
  kill: { step: 'Step 4 of 7', what: "🟪 Seller's cancel ticket (kill tx)", todo: 'Buyer: paste it in the 🟪 PURPLE box' },
  template: { step: 'Step 6 of 7', what: "🟦 Buyer's release template", todo: 'Seller: open Agreements and tap Paste' },
  response: { step: 'Step 6 of 7', what: "🟦 Seller's release signature", todo: 'Buyer: open Agreements and tap Paste' },
  releasekey: { step: 'Step 7 of 7', what: "Buyer's release key", todo: 'Seller: paste it, then press Check for Release' },
  payload: { step: '', what: 'agreement payload', todo: 'Open Agreements and tap Paste' },
};

/** The title line itself (no trailing newline). */
export function kvTitleLine(kind: KvPayloadKind, agrId: string, label?: string): string {
  const t = TITLE_FOR[kind] || TITLE_FOR.payload;
  const id = String(agrId || '').slice(0, 16);
  return '📋 KasVillage deal' + (id ? ' ' + id : '') + (t.step ? ' · ' + t.step : '') + ' · ' + (label || t.what) + ' → ' + t.todo;
}

/** Title + newline + the payload exactly as it was. */
export function kvTitled(kind: KvPayloadKind, agrId: string, payload: string, label?: string): string {
  return kvTitleLine(kind, agrId, label) + '\n' + String(payload ?? '');
}

const TITLE_RE = /^\s*(📋|📋)\s*KasVillage deal\b/;
/** Remove leading title line(s) and the blank lines around them. Everything else is returned untouched. */
export function kvDropTitle(raw: string): string {
  const s = String(raw ?? '');
  if (!TITLE_RE.test(s)) return s;
  const lines = s.split('\n');
  let i = 0;
  while (i < lines.length && (TITLE_RE.test(lines[i]) || lines[i].trim() === '')) i++;
  return lines.slice(i).join('\n');
}

// ---------------------------------------------------------------------------
// Tracker
// ---------------------------------------------------------------------------
export const KV_DEAL_STEPS: string[] = [
  'Seller accepts the proposal',
  'Buyer approves the 🟧 safety net',
  "Seller locks their deposit",
  "Buyer gets the 🟪 cancel ticket (seller's early refund is cancelled)",
  "Buyer's payment locks (automatic)",
  'Release is prepared and signed by both',
  'Done: money released',
];

/** stepNum 1..7 from the screen's existing ceremony status. */
export const DealTracker: React.FC<{ stepNum: number; mine: boolean; label: string; complete?: boolean }> = ({ stepNum, mine, label, complete }) => {
  const [open, setOpen] = useState(false);
  const cur = complete ? 8 : Math.max(1, Math.min(7, stepNum));
  return (
    <View style={{ marginTop: 8 }}>
      <TouchableOpacity onPress={() => setOpen(!open)}>
        <Text style={{ fontSize: 11, color: '#4f46e5', fontWeight: '600' }}>{open ? 'Hide steps ▲' : 'See all steps ▼'}</Text>
      </TouchableOpacity>
      {open && (
        <View style={{ marginTop: 6 }}>
          {KV_DEAL_STEPS.map((s, i) => {
            const n = i + 1;
            const done = n < cur;
            const now = n === cur;
            return (
              <View key={n} style={{ flexDirection: 'row', alignItems: 'flex-start', marginBottom: 6 }}>
                <View style={{ width: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center', marginRight: 8,
                  backgroundColor: done ? '#16a34a' : now ? (mine ? '#4f46e5' : '#94a3b8') : '#e2e8f0' }}>
                  <Text style={{ color: done || now ? '#fff' : '#64748b', fontSize: 11, fontWeight: 'bold' }}>{done ? '✓' : String(n)}</Text>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={{ fontSize: 12, color: done ? '#166534' : now ? '#1e293b' : '#94a3b8', fontWeight: now ? 'bold' : 'normal' }}>{s}</Text>
                  {now && !complete ? <Text style={{ fontSize: 11, color: mine ? '#4f46e5' : '#64748b', marginTop: 1 }}>{(mine ? 'Your turn: ' : 'Waiting on them: ') + label}</Text> : null}
                </View>
              </View>
            );
          })}
          <View style={{ marginTop: 4, borderTopWidth: 1, borderTopColor: '#e2e8f0', paddingTop: 6 }}>
            {KV_DEAL_GLOSSARY.map(([w, d]) => <Text key={w} style={{ fontSize: 10, color: '#64748b', marginTop: 2 }}><Text style={{ fontWeight: 'bold' }}>{w}: </Text>{d}</Text>)}
          </View>
        </View>
      )}
    </View>
  );
};

// ---------------------------------------------------------------------------
// Receipt
// ---------------------------------------------------------------------------
export interface KvReceiptInput {
  role: 'buyer' | 'seller' | null;
  type: 'simple' | 'trade' | null;
  priceKas: number;     // buyer's lock
  depositKas: number;   // seller's lock
  timeoutMinutes?: number;
  usd?: { usd: number } | null;
}
const k = (n: number) => (Math.round(Number(n || 0) * 10000) / 10000).toString() + ' KAS';
function _timeout(m?: number): string {
  const x = Number(m || 0);
  if (!(x > 0)) return 'the agreed timeout';
  if (x < 120) return x + ' minutes';
  if (x < 2880) return Math.round(x / 60) + ' hours';
  return Math.round(x / 1440) + ' days';
}

/** Plain-language lines describing the deal (accurate to the payout code). */
export function kvReceiptLines(r: KvReceiptInput): string[] {
  const me = r.role === 'seller' ? 'seller' : 'buyer';
  const you = (who: 'buyer' | 'seller') => (who === me ? 'You' : who === 'buyer' ? 'The buyer' : 'The seller');
  const L: string[] = [];
  if (r.type == null) {
    // type unknown (e.g. reviewing a pasted proposal): only what is true for every deal
    L.push(you('buyer') + ' lock' + (me === 'buyer' ? '' : 's') + ' ' + k(r.priceKas) + '. ' + you('seller') + ' lock' + (me === 'seller' ? '' : 's') + ' ' + k(r.depositKas) + ' as a good-faith deposit.');
    L.push('Nothing moves unless you both sign.');
  } else if (r.type === 'simple') {
    L.push(you('buyer') + ' lock' + (me === 'buyer' ? '' : 's') + ' ' + k(r.priceKas) + ' and ' + you('seller').toLowerCase() + ' lock' + (me === 'seller' ? '' : 's') + ' ' + k(r.depositKas) + ' as good-faith deposits.');
    L.push('Nothing moves unless you both sign. When you do, each of you gets your own deposit back.');
  } else {
    L.push(you('buyer') + (me === 'buyer' ? ' pay ' : ' pays ') + (r.usd ? '$' + r.usd.usd.toFixed(2) + ' worth of KAS (' + k(r.priceKas) + ' locked, with a price buffer)' : k(r.priceKas)) + ' into a shared lock.');
    L.push(you('seller') + ' lock' + (me === 'seller' ? '' : 's') + ' ' + k(r.depositKas) + ' as a good-faith deposit.');
    L.push('Nothing moves unless you both sign:');
    L.push(r.usd
      ? '• Deal done: the seller receives $' + r.usd.usd.toFixed(2) + ' in KAS at the release-time price plus their deposit; any extra comes back to the buyer.'
      : '• Deal done: the seller receives ' + k(r.priceKas + r.depositKas) + ' (the payment plus their deposit back).');
    L.push('• Called off: each of you gets back what you put in.');
  }
  L.push('If the buyer never funds, the seller can take their own deposit back after ' + _timeout(r.timeoutMinutes) + '.');
  L.push('KasVillage never holds the money and takes no fee (the Kaspa network fee is a fraction of a KAS).');
  return L;
}
export function kvReceiptText(r: KvReceiptInput): string { return kvReceiptLines(r).join('\n'); }

export const PlainReceipt: React.FC<KvReceiptInput & { title?: string; collapsible?: boolean }> = (p) => {
  const [open, setOpen] = useState(!p.collapsible);
  const lines = kvReceiptLines(p);
  return (
    <View style={{ backgroundColor: '#fffbeb', borderColor: '#fcd34d', borderWidth: 1, borderRadius: 12, padding: 12, marginBottom: 12 }}>
      <TouchableOpacity disabled={!p.collapsible} onPress={() => setOpen(!open)} style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <Text style={{ fontSize: 13, fontWeight: 'bold', color: '#92400e' }}>{p.title || 'What this deal does'}</Text>
        {p.collapsible ? <Text style={{ fontSize: 11, color: '#b45309' }}>{open ? 'Hide ▲' : 'Show ▼'}</Text> : null}
      </TouchableOpacity>
      {open && lines.map((l, i) => (
        <Text key={i} style={{ fontSize: 12, color: '#78350f', marginTop: i === 0 ? 6 : 3, lineHeight: 17, fontWeight: l.startsWith('Nothing moves') ? 'bold' : 'normal' }}>{l}</Text>
      ))}
    </View>
  );
};

// ---------------------------------------------------------------------------
// Paste button for a box: reads the clipboard, drops the title line, hands
// the text to the box exactly as if it had been pasted into it.
// ---------------------------------------------------------------------------
export const KvPasteBtn: React.FC<{ onText: (t: string) => void; color?: string; label?: string }> = ({ onText, color, label }) => (
  <TouchableOpacity
    onPress={async () => {
      try {
        const CB = require('expo-clipboard');
        const t = kvDropTitle(String((await CB.getStringAsync()) || ''));
        if (!t.trim()) { require('react-native').Alert.alert('Clipboard empty', 'Copy the message from your DM first.'); return; }
        onText(t);
      } catch {}
    }}
    style={{ alignSelf: 'flex-start', backgroundColor: color || '#4f46e5', borderRadius: 8, paddingVertical: 7, paddingHorizontal: 14, marginBottom: 8 }}>
    <Text style={{ color: '#fff', fontSize: 12, fontWeight: 'bold' }}>{label || 'Paste'}</Text>
  </TouchableOpacity>
);

/** Plain names for the payloads (shown in the step list). */
export const KV_DEAL_GLOSSARY: Array<[string, string]> = [
  ['🟧 Safety net', "the seller's refund + cancel templates. Lets the seller take back their own deposit if the buyer never pays; can't pay anyone else."],
  ['🟩 Approval', 'your signature on the safety net (a "co-signature"). Sending it moves no money.'],
  ['🟪 Cancel ticket', 'the "kill tx". Cancels the seller\'s early refund once the buyer pays. It pays no one.'],
  ['🟦 Release', 'the final signatures from both of you that pay out the deal.'],
];


// ---------------------------------------------------------------------------
// KV_DEAL_SWIPE: swipe a "Continue a deal" card left to reveal Cancel.
// Cancelling only drops the deal from THIS phone's list, and only when no money
// has moved: escrow confirmed empty on chain, and no funding step was ever reached.
// ---------------------------------------------------------------------------
const PRE_MONEY = ['proposed', 'agreed', 'templates_ready', 'templates_built', 'cosigned', 'draft'];

/** Pure: can this deal be cancelled without touching money? Returns null if yes, or the reason. */
export function kvCancelBlock(r: any, rec?: any): string | null {
  if (!r) return 'Deal not found.';
  if (!r.l1Ok) return "Couldn't check the agreement on chain right now. Try again when online.";
  if (Number(r.balanceKas || 0) > 0) return 'Money is in the agreement. Use the cancel/refund steps inside the deal instead.';
  // KV_KILL_DONE: an empty agreement whose cancel ticket was already sent holds nothing - it may be cleared.
  const _killedEmpty = !!(rec && rec.killTxId) && Number(r.balanceKas || 0) === 0 && Number(r.utxoCount || 0) === 0;
  if (r.neverFunded) return null; // KV_EVER_FUNDED: the chain shows no money ever reached this agreement
  if (PRE_MONEY.indexOf(String(r.phase || '')) < 0 && !(_killedEmpty && String(r.phase) === 'kill_dead')) return 'This deal reached a funding step. Open it and finish or cancel it inside the deal.';
  if (rec && rec.escrowTxId && !_killedEmpty) return 'A payment was already sent for this deal. Open it instead.';
  return null;
}

export const KvSwipeCard: React.FC<{ onCancel: () => void; children: React.ReactNode }> = ({ onCancel, children }) => { // also: long-press the card (wired by the caller)
  const x = useRef(new Animated.Value(0)).current;
  const open = useRef(false);
  const W = 96;
  const snap = (to: number) => { open.current = to !== 0; Animated.spring(x, { toValue: to, useNativeDriver: true, bounciness: 4 }).start(); };
  // KV_DEAL_SWIPE: capture phase so the card's own tap handler and the page scroll can't steal a sideways drag;
  // a short, quick flick is enough (distance OR speed), and once dragging we keep the gesture.
  const horiz = (g: any) => Math.abs(g.dx) > 6 && Math.abs(g.dx) > Math.abs(g.dy);
  const pan = useRef(PanResponder.create({
    onMoveShouldSetPanResponderCapture: (_e, g) => horiz(g),
    onMoveShouldSetPanResponder: (_e, g) => horiz(g),
    onPanResponderTerminationRequest: () => false,
    onShouldBlockNativeResponder: () => true,
    onPanResponderMove: (_e, g) => { const base = open.current ? -W : 0; x.setValue(Math.max(-W - 30, Math.min(0, base + g.dx))); },
    onPanResponderRelease: (_e, g) => {
      const base = open.current ? -W : 0; const pos = base + g.dx;
      if (g.vx < -0.25 || pos < -W * 0.3) snap(-W); else if (g.vx > 0.25 || pos > -W * 0.7) snap(0); else snap(open.current ? -W : 0);
    },
    onPanResponderTerminate: () => snap(open.current ? -W : 0),
  })).current;
  return (
    <View style={{ marginBottom: 8 }}>
      <View style={{ position: 'absolute', right: 0, top: 0, bottom: 0, width: W, backgroundColor: '#dc2626', borderRadius: 12, alignItems: 'center', justifyContent: 'center' }}>
        <TouchableOpacity onPress={() => { snap(0); onCancel(); }} style={{ flex: 1, width: '100%', alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ color: '#fff', fontWeight: 'bold', fontSize: 13 }}>Cancel{'\n'}deal</Text>
        </TouchableOpacity>
      </View>
      <Animated.View style={{ transform: [{ translateX: x }] }} {...pan.panHandlers}>{children}</Animated.View>
    </View>
  );
};

// ---------------------------------------------------------------------------
// KV_BUSY: a "please wait" card while a deal step builds/signs/checks, so nobody
// taps again or leaves before the copy window pops up. Seconds tick so it never looks frozen.
// ---------------------------------------------------------------------------
export const KvBusyOverlay: React.FC<{ visible: boolean; msg?: string }> = ({ visible, msg }) => {
  const [sec, setSec] = useState(0);
  const [hid, setHid] = useState(false); // after 30s the card can be hidden, so a stuck step never blocks the screen
  React.useEffect(() => {
    setHid(false);
    if (!visible) { setSec(0); return; }
    const t0 = Date.now(); const id = setInterval(() => setSec(Math.floor((Date.now() - t0) / 1000)), 1000);
    return () => clearInterval(id);
  }, [visible]);
  if (!visible || hid) return null;
  return (
    <View pointerEvents="auto" style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, zIndex: 1000, elevation: 20, backgroundColor: 'rgba(15,23,42,0.55)', alignItems: 'center', justifyContent: 'center', padding: 24 }}>
      <View style={{ backgroundColor: '#fff', borderRadius: 14, padding: 20, width: '100%', maxWidth: 360, alignItems: 'center', borderWidth: 2, borderColor: '#4f46e5' }}>
        <Text style={{ fontSize: 30 }}>⏳</Text>
        <Text style={{ fontSize: 16, fontWeight: 'bold', color: '#1e1b4b', marginTop: 6, textAlign: 'center' }}>{msg || 'Working on your deal…'}</Text>
        <Text style={{ fontSize: 13, color: '#475569', marginTop: 8, textAlign: 'center', lineHeight: 19 }}>Please wait. If there is a message to send, a window to copy it pops up when it's ready. Don't leave this screen.</Text>
        <Text style={{ fontSize: 12, color: '#6366f1', marginTop: 10, fontWeight: 'bold' }}>{sec + 's'}{sec >= 20 ? ' · still working - the network can be slow' : ''}</Text>
        {sec >= 30 ? (
          <TouchableOpacity onPress={() => setHid(true)} style={{ marginTop: 12, paddingHorizontal: 16, paddingVertical: 8, borderRadius: 8, borderWidth: 1, borderColor: '#cbd5e1' }}>
            <Text style={{ color: '#475569', fontSize: 13 }}>Hide this (keep waiting in the background)</Text>
          </TouchableOpacity>
        ) : null}
      </View>
    </View>
  );
};
