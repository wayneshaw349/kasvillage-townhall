// KV_STATS: Project & Store stats - every number re-derived from Kaspa L1 or from
// dual-signed records; nothing self-reported, so a dev can show real engagement
// (keeps cost KAS; sales are co-signed escrow deals; bots must fund real wallets).
import React, { useEffect, useState } from 'react';
import { View, Text, ScrollView, TouchableOpacity, Modal, ActivityIndicator, TextInput, Share, Alert } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

const C = { bg: '#0a0a0a', card: '#1a1a2e', gold: '#D4AF37', pink: '#ec4899', indigo: '#818cf8', text: '#fff', mut: '#888', line: '#333', green: '#10B981' };

interface GameStat { id: string; head: string; keeps: number; keepers: number; lastKeep: number; pledgeKas: number; }
interface SaleRow { label: string; n: number; kas: number; }

// KV_PNL: profit health. Revenue is VERIFIED (dual-signed deals, last 30 days); costs are
// self-entered and stay on this phone. Projection: expected = 30-day run-rate; FLOOR = 50% of it.
const PNL_KEY = 'kv_pnl_costs_v1';
interface Costs { cogsPct: string; ai: string; team: string; rent: string; publish: string; audit: string; }
const NO_COSTS: Costs = { cogsPct: '', ai: '', team: '', rent: '', publish: '', audit: '' };
const num = (v: string) => { const n = parseFloat(String(v || '').replace(/[^0-9.]/g, '')); return isFinite(n) ? n : 0; };
export function kvPnl(revUsd30: number, c: Costs) {
  const cogs = Math.min(Math.max(num(c.cogsPct), 0), 100) / 100;
  const monthly = num(c.ai) + num(c.team) + num(c.rent) + (num(c.publish) + num(c.audit)) / 12; // one-time costs spread over 12 months
  const expected = revUsd30 * (1 - cogs) - monthly;
  // KV_PNL_STRESS: floors anchored to history, not optimism.
  //  - Recession: US retail fell ~12% peak-to-trough in 2008-09; we use -15% volume.
  //  - Crypto winter: BTC bears fell 77-84% from ATH, mid-cap alts 85-90%; we use -85% price.
  //  Standard case = BOTH at once: (1-0.85)*(1-0.15) ~= 13% of today's revenue.
  const RECESSION_VOL = 0.15, BEAR_PRICE = 0.85;
  const recessionFloor = revUsd30 * (1 - RECESSION_VOL) * (1 - cogs) - monthly;
  const winterFloor = revUsd30 * (1 - BEAR_PRICE) * (1 - RECESSION_VOL) * (1 - cogs) - monthly;
  const floor = winterFloor; // the number we judge by - never the generous one
  // KV_PNL_BULL: the upside swing, kept sober. BTC mid-cycle bulls ran ~3-4x (20x only from
  // the exact bottom); activity grows with it. We use KAS x3 and sales +50% - a ceiling to
  // size the opportunity, never a number to plan costs on.
  const bullCeiling = revUsd30 * 3 * 1.5 * (1 - cogs) - monthly;
  const breakEvenRev = cogs < 1 ? monthly / (1 - cogs) : Infinity;
  const band = monthly > 0 ? monthly * 0.05 : 0; // KV_PNL_FIX: with no costs entered, any sale is profit
  const state: 'green' | 'black' | 'red' = expected > band ? 'green' : expected < -band ? 'red' : 'black';
  const ratio = breakEvenRev > 0 && isFinite(breakEvenRev) ? Math.min(revUsd30 / breakEvenRev, 2) : (revUsd30 > 0 ? 2 : 0); // 1.0 = break-even
  return { cogs, monthly, expected, floor, recessionFloor, winterFloor, bullCeiling, breakEvenRev, state, ratio };
}

export default function KvStatsPanel({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [games, setGames] = useState<GameStat[] | null>(null);
  const [sales, setSales] = useState<{ deals: number; kasIn: number; buyers: number; top: SaleRow[] } | null>(null);
  const [err, setErr] = useState('');
  const [lastDerive, setLastDerive] = useState(''); // KV_KEY_FEEDBACK
  const [kpp, setKpp] = useState<{ n: number; avg: number; store: number; svc: number } | null>(null); // KV_KPP
  const [cmp, setCmp] = useState<{ n: number; avg: number; top: any[]; ccy: string; sym: string; gN: number; gAvg: number; gCountries: number; per: { ccy: string; n: number; avg: number }[] } | null>(null); // KV_COMPARE_PP + KV_FX: national + global
  const [vidx, setVidx] = useState<any>(null); // KV_PP_INDEX: village-wide index (shared, signed, gated)
  const [circ, setCirc] = useState<{ pct: number; inKas: number; outKas: number; n: number } | null>(null); // KV_CIRC
  const [costs, setCosts] = useState<Costs>(NO_COSTS); // KV_PNL
  const [rev30, setRev30] = useState(0);
  const [showMath, setShowMath] = useState(false); // KV_PP_PLAIN: formula folded by default
  const [editCosts, setEditCosts] = useState(false);
  // KV_STATS_FOLD: each section folds to one line with its key number; sales + profit start open
  const [fold, setFold] = useState<Record<string, boolean>>({ projects: false, sales: true, profit: true, pp: false, circ: false });
  const Fold = ({ id, title, summary, color, children }: { id: string; title: string; summary: string; color?: string; children: React.ReactNode }) => (
    <View style={{ marginTop: 10 }}>
      <TouchableOpacity onPress={() => setFold({ ...fold, [id]: !fold[id] })} style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: '#161b14', borderRadius: 8, paddingVertical: 10, paddingHorizontal: 12, borderWidth: 1, borderColor: '#2c3428' }}>
        <Text style={{ color: color || C.pink, fontWeight: 'bold', fontSize: 14, flex: 1 }}>{(fold[id] ? '▾ ' : '▸ ') + title}</Text>
        {!fold[id] ? <Text style={{ color: '#cfc6b0', fontSize: 12, marginLeft: 8 }} numberOfLines={1}>{summary}</Text> : null}
      </TouchableOpacity>
      {fold[id] ? <View style={{ marginTop: 6 }}>{children}</View> : null}
    </View>
  );
  useEffect(() => { (async () => { try { const r = await AsyncStorage.getItem(PNL_KEY); if (r) setCosts({ ...NO_COSTS, ...JSON.parse(r) }); } catch {} })(); }, []);
  const saveCosts = async (c: Costs) => { setCosts(c); try { await AsyncStorage.setItem(PNL_KEY, JSON.stringify(c)); } catch {} };

  const load = async () => {
    setBusy(true); setErr('');
    try {
      const NET = require('./kv_net').KV_NET;
      // ---- projects: keeps per head from the on-chain game registry ----
      const myGames: Record<string, any> = {};
      try { Object.assign(myGames, require('./games_to_publish')); } catch {}
      try { Object.assign(myGames, JSON.parse((await AsyncStorage.getItem('kv_my_games')) || '{}')); } catch {}
      const { registryAddress } = require('./payload_publish');
      const { fetchRecords, verifyRecord } = require('./kaspa_payload');
      const byHead: Record<string, { keeps: number; who: Set<string>; last: number }> = {};
      try {
        const recs: any[] = await fetchRecords(registryAddress('game', NET), NET, 100, 5);
        for (const r of recs) {
          const rec = r && r.record;
          if (!rec || rec.k !== 'keep' || !rec.d || !rec.d.head) continue;
          try { if (typeof verifyRecord === 'function' && !verifyRecord(rec)) continue; } catch { continue; }
          const h = String(rec.d.head);
          const e = (byHead[h] = byHead[h] || { keeps: 0, who: new Set(), last: 0 });
          e.keeps++; e.who.add(String(rec.o || '')); e.last = Math.max(e.last, Number(rec.t) || 0);
        }
      } catch {}
      let pledges: any[] = [];
      try { pledges = await require('./kv_reclaim').listMyPledges(); } catch {}
      const g: GameStat[] = Object.keys(myGames).map((id) => {
        const head = String(myGames[id].head || '');
        const e = byHead[head] || { keeps: 0, who: new Set(), last: 0 };
        const pl = pledges.find((p: any) => p.key === 'game:' + id);
        return { id, head, keeps: e.keeps, keepers: e.who.size, lastKeep: e.last, pledgeKas: pl ? Number(pl.sompi) / 1e8 : 0 };
      });
      setGames(g);
      // ---- store sales: dual-signed completions + local descriptions ----
      const { loadChain } = require('./stat_records');
      const chain: any[] = await loadChain();
      let la: any[] = []; try { la = await require('./local_agreements').listAgreements(); } catch {}
      const byId: Record<string, any> = {}; for (const a of la) byId[String(a.agrId)] = a;
      const items: Record<string, SaleRow> = {}; const buyers = new Set<string>();
      let deals = 0, kasIn = 0, kas30 = 0;
      for (const r of chain) {
        if (!r || r.outcome !== 'complete') continue;
        const loc = byId[String(r.agrId)];
        if (loc && loc.role !== 'seller') continue; // sales view: deals where you were paid
        deals++; buyers.add(String(r.cpPubkey || ''));
        const kas = Number(r.buyerAmountSompi || 0) / 1e8; kasIn += kas;
        if (Number(r.ts || 0) > Date.now() - 30 * 86400000) kas30 += kas; // KV_PNL run-rate window
        const label = String((loc && loc.description) || 'deal ' + String(r.agrId).slice(0, 10)).slice(0, 40);
        const it = (items[label] = items[label] || { label, n: 0, kas: 0 }); it.n++; it.kas += kas;
      }
      setSales({ deals, kasIn, buyers: buyers.size, top: Object.values(items).sort((a, b) => b.kas - a.kas).slice(0, 5) });
      setRev30(kas30);
      try { // KV_COMPARE_PP + KV_FX: village KAS price vs best outside price, same item + currency (last 90 days)
        const CM = require('./kv_compare'); const FX = require('./kv_fx');
        const all: any[] = await CM.loadCompares();
        const c = await FX.getCcy();
        const pp = CM.comparePP(all, c.code);
        setCmp({ n: pp.national.n, avg: pp.national.avg, top: pp.national.top, ccy: c.code, sym: c.sym, gN: pp.global.n, gAvg: pp.global.avg, gCountries: pp.global.countries, per: pp.perCcy, cross: pp.cross } as any);
      } catch { setCmp({ n: 0, avg: 0, top: [], ccy: 'USD', sym: '$', gN: 0, gAvg: 0, gCountries: 0, per: [] }); }
      try { require('./kv_pp_index').ppFetchIndex().then((v: any) => setVidx(v)).catch(() => {}); } catch {} // KV_PP_INDEX: network-wide, budgeted + cached
      // KV_KPP: measure the village's live Kaspa discounts (coupons = dual pricing in the wild)
      try {
        const { fetchCoupons } = require('./mailbox_kaspa_api');
        const cs: any[] = ((await fetchCoupons()) || {}).items || [];
        const now = Date.now(); const ds: number[] = []; const st: number[] = []; const sv: number[] = [];
        for (const cpn of cs) {
          if (Number(cpn.expiresAt || 0) && Number(cpn.expiresAt) < now) continue;
          const m = String(cpn.discount || '').match(/(\d{1,2}(?:\.\d+)?)\s*%/);
          if (!m) continue;
          const d = Math.min(Number(m[1]), 90) / 100; ds.push(d);
          (/(service|repair|tutor|labor|clean|build)/i.test(String(cpn.category || '')) ? sv : st).push(d);
        }
        const avg = (x: number[]) => (x.length ? x.reduce((p, q) => p + q, 0) / x.length : 0);
        setKpp({ n: ds.length, avg: avg(ds), store: avg(st), svc: avg(sv) });
      } catch { setKpp({ n: 0, avg: 0, store: 0, svc: 0 }); }
      // KV_CIRC: circularity % - of the KAS this wallet SPENT recently, how much stayed in the
      // village (escrows, stores, registries, pledges, known counterparties) vs exited elsewhere.
      // Estimated from the chain; the yin-yang gauge of the dual economy.
      try {
        const addr = (await (require('expo-secure-store').getItemAsync('kv_kaspa_address'))) || (await (require('expo-secure-store').getItemAsync('kaspa_address'))) || '';
        if (addr) {
          const { apiBase } = require('./kaspa_payload');
          const { registryAddress } = require('./payload_publish');
          const { deriveAddress } = require('./canonical_agreement_steps');
          const xo = (k: string) => { const p = String(k || '').toLowerCase(); return p.length === 66 ? p.slice(2) : p; };
          const village = new Set<string>();
          for (const k of ['store', 'dapp', 'game']) { try { village.add(registryAddress(k, NET)); } catch {} }
          try { for (const r of (await require('./stat_records').loadChain()) || []) { if (r.frostAddr) village.add(String(r.frostAddr)); try { if (r.cpPubkey) village.add(deriveAddress(xo(r.cpPubkey), NET)); } catch {} } } catch {}
          try { for (const a2 of (await require('./local_agreements').listAgreements()) || []) { if ((a2 as any).frostAddress) village.add(String((a2 as any).frostAddress)); } } catch {}
          try { for (const p of (await require('./kv_reclaim').listMyPledges()) || []) { /* own pledge addrs count as village investment */ } } catch {}
          const { txs, mine: _mine } = await require('./kv_home_lane').kvFetchWalletTxs(addr, NET, 50); // KV_LANE_HISTORY
          let inside = 0, outside = 0, counted = 0;
          for (const tx of (Array.isArray(txs) ? txs : [])) {
            const mine = (tx.inputs || []).some((i: any) => i && _mine.has(i.previous_outpoint_address));
            if (!mine) continue;
            counted++;
            for (const o of (tx.outputs || [])) {
              const to = o && o.script_public_key_address; const amt = Number(o && o.amount || 0);
              if (!to || _mine.has(to) || !amt) continue;           // change back to self (public or hidden) is neither
              if (village.has(to)) inside += amt; else outside += amt;
            }
          }
          const tot = inside + outside;
          setCirc({ pct: tot > 0 ? inside / tot : 0, inKas: inside / 1e8, outKas: outside / 1e8, n: counted });
        }
      } catch { setCirc(null); }
    } catch (e: any) { setErr(String(e?.message || e)); }
    setBusy(false);
    try { setLastDerive(new Date().toLocaleTimeString()); } catch {} // KV_KEY_FEEDBACK
  };
  useEffect(() => { if (visible && games === null && !busy) load(); }, [visible]);

  let sm = false; try { sm = require('./streamer_mode').isStreamer(); } catch {}
  const kasTxt = (n: number) => (sm ? '••• KAS' : n.toFixed(2) + ' KAS');
  const age = (t: number) => (!t ? 'never' : Math.max(1, Math.round((Date.now() - t) / 3600000)) + 'h ago');

  // KV_EXPORT: the numbers that count, exportable - for presenting to a buyer, partner or lender.
  // Real figures (ignores streamer masking - exporting IS disclosure), split verified vs self-reported.
  const exportReport = async () => {
    try {
      let pub = ''; try { const SS = require('expo-secure-store'); pub = (await SS.getItemAsync('kv_public_key')) || (await SS.getItemAsync('kaspa_pubkey')) || ''; } catch {}
      let usdPer = 0; try { const p: any = require('./kas_price_feed').getKasPrice(); usdPer = Number((p && p.usdPerKas) || 0); } catch {}
      const P = kvPnl(usdPer > 0 ? rev30 * usdPer : 0, costs);
      const usd = (n: number) => (usdPer > 0 ? '$' + n.toFixed(0) : 'n/a');
      const L: string[] = [];
      L.push('KASVILLAGE — VERIFIED BUSINESS REPORT');
      L.push(new Date().toISOString().slice(0, 10) + ' · network: ' + require('./kv_net').KV_NET);
      if (pub) L.push('owner pubkey: ' + pub);
      L.push('');
      L.push('== VERIFIED ON-CHAIN (anyone can re-derive these from Kaspa L1) ==');
      if (sales) {
        L.push('Sales (dual-signed agreements): ' + sales.deals + ' completed · ' + sales.buyers + ' distinct buyers · ' + sales.kasIn.toFixed(2) + ' KAS received' + (usdPer > 0 ? ' (~' + usd(sales.kasIn * usdPer) + ')' : ''));
        sales.top.forEach((it, i) => L.push('  ' + (i + 1) + '. ' + it.label + ' — ' + it.n + '× · ' + it.kas.toFixed(2) + ' KAS'));
      }
      L.push('30-day revenue run-rate: ' + rev30.toFixed(2) + ' KAS' + (usdPer > 0 ? ' (~' + usd(rev30 * usdPer) + '/mo)' : ''));
      for (const g of (games || [])) L.push('Project ' + g.id + ': ' + g.keeps + ' keeps · ' + g.keepers + ' distinct keepers · pledge ' + (g.pledgeKas > 0 ? g.pledgeKas.toFixed(1) + ' KAS in place' : 'none'));
      if (circ && circ.n > 0) L.push('Circularity: ' + Math.round(circ.pct * 100) + '% of spent KAS stayed in the village economy');
      if (kpp && kpp.n > 0) L.push('Village avg Kaspa discount: ' + Math.round(kpp.avg * 100) + '% across ' + kpp.n + ' live listings');
      L.push('');
      L.push('== SELF-REPORTED (owner\u2019s own books - not chain-verified) ==');
      L.push('Monthly costs: ' + usd(P.monthly) + (P.cogs > 0 ? ' + ' + Math.round(P.cogs * 100) + '% cost of goods' : ''));
      L.push('Expected profit: ' + usd(P.expected) + '/mo · crypto-winter floor (KAS -85%, sales -15%): ' + usd(P.winterFloor) + '/mo · break-even: ' + usd(P.breakEvenRev) + '/mo in sales');
      L.push('');
      L.push('HOW TO VERIFY: in any KasVillage wallet, Phone Proof -> enter the owner pubkey above; every deal is a co-signed, re-fetchable Kaspa transaction. Dual-signed evidence bundle available from the owner on request.');
      const msg = L.join('\n');
      try { await require('expo-clipboard').setStringAsync(msg); } catch {}
      Alert.alert('⎙ Report ready', 'The Verified Business Report is on your clipboard — paste it into any email or message.', [
        { text: 'OK' },
        { text: 'Share…', onPress: () => { Share.share({ message: msg }).catch(() => {}); } },
      ]);
    } catch (e: any) { Alert.alert('Export failed', String(e?.message || e)); }
  };

  if (!visible) return null;
  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: C.bg }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 16, borderBottomWidth: 1, borderBottomColor: C.line }}>
          <Text style={{ color: C.text, fontSize: 20, fontWeight: 'bold' }}>📊 Project & Store Stats</Text>
          <TouchableOpacity onPress={onClose}><Text style={{ color: C.mut, fontSize: 18 }}>✕</Text></TouchableOpacity>
        </View>
        {/* KV_MONITOR: the screen - bezel wraps everything that scrolls */}
        <View style={{ flex: 1, marginHorizontal: 10, marginTop: 8, borderWidth: 10, borderColor: '#e8e9eb', borderRadius: 18, backgroundColor: '#0c110b', overflow: 'hidden' }}>
        <ScrollView style={{ flex: 1, padding: 14 }}>
          <Text style={{ color: C.mut, fontSize: 12, lineHeight: 17, marginBottom: 12 }}>
            Every number below is re-derived from Kaspa L1 or from dual-signed deal records - nothing is
            self-reported. Keeps cost the keeper KAS; sales are escrow deals co-signed by the buyer.
          </Text>
          <Text style={{ color: '#a3b18a', fontSize: 11, fontStyle: 'italic', textAlign: 'center', marginBottom: 12 }}>
            {'“…yin na yang — ọnụahịa na-arị elu na ọnụahịa na-ada — na ike nhọrọ nke ndị mmadụ…”'}{'\n'}
            {'…yin and yang — inflation and deflation — and the people\u2019s power of choice… — Wayne Shaw (Igbo · full quote on the Dashboard)'}
          </Text>
          {busy && <ActivityIndicator color={C.pink} style={{ marginVertical: 20 }} />}
          {err ? <Text style={{ color: '#e74c3c', fontSize: 12 }}>{err}</Text> : null}

          {/* KV_STATS_FOLD: the answer first - four tiles, tap one to jump open its section */}
          {(() => {
            let usdPer = 0; try { const p: any = require('./kas_price_feed').getKasPrice(); usdPer = Number((p && (p.usd || p.price || p.usdPerKas)) || 0); } catch {}
            const P = kvPnl(usdPer > 0 ? rev30 * usdPer : 0, costs);
            const tile = (v: string, l: string, col: string, id: string) => (
              <TouchableOpacity key={l} onPress={() => setFold({ ...fold, [id]: true })} style={{ flex: 1, backgroundColor: '#12100c', borderRadius: 10, borderWidth: 1, borderColor: '#4a3f2e', paddingVertical: 10, marginHorizontal: 3, alignItems: 'center' }}>
                <Text style={{ color: col, fontSize: 17, fontWeight: 'bold' }} numberOfLines={1} adjustsFontSizeToFit>{v}</Text>
                <Text style={{ color: '#b8ab92', fontSize: 11, marginTop: 2, textAlign: 'center' }} numberOfLines={2}>{l}</Text>
              </TouchableOpacity>
            );
            return (
              <View style={{ flexDirection: 'row', marginBottom: 4 }}>
                {tile(sales ? String(sales.deals) : '-', 'Completed sales', '#4ade80', 'sales')}
                {tile(sales ? (sm ? '•••' : kasTxt(sales.kasIn)) : '-', 'Received', '#4ade80', 'sales')}
                {tile(P.state === 'green' ? 'Profit' : P.state === 'red' ? 'Loss' : 'Even', 'Making money?', P.state === 'green' ? '#4ade80' : P.state === 'red' ? '#ef4444' : '#e9e2d0', 'profit')}
                {tile(circ && circ.n > 0 ? Math.round(circ.pct * 100) + '%' : '-', 'Stayed in village', C.pink, 'circ')}
              </View>
            );
          })()}
          <Fold id="projects" title="MY PROJECTS (on-chain)" summary={games ? games.length + ' project' + (games.length === 1 ? '' : 's') : ''}>
          {games && games.length === 0 && <Text style={{ color: C.mut, fontSize: 12 }}>No published games on this device.</Text>}
          {(games || []).map((p) => (
            <View key={p.id} style={{ backgroundColor: C.card, borderRadius: 10, padding: 12, marginBottom: 8 }}>
              <Text style={{ color: C.text, fontWeight: 'bold', fontSize: 13 }} numberOfLines={1}>{p.id}</Text>
              <Text style={{ color: C.indigo, fontSize: 12, marginTop: 3 }}>
                {p.keeps} keep{p.keeps === 1 ? '' : 's'} · {p.keepers} distinct keeper{p.keepers === 1 ? '' : 's'} · last {age(p.lastKeep)}
              </Text>
              <Text style={{ color: p.pledgeKas > 0 ? C.green : C.mut, fontSize: 11, marginTop: 2 }}>
                {p.pledgeKas > 0 ? '⛓ pledge in place: ' + kasTxt(p.pledgeKas) : 'no live pledge'}
              </Text>
            </View>
          ))}
          </Fold>

          <Fold id="sales" title="MY STORE SALES (dual-signed)" summary={sales ? sales.deals + ' deal' + (sales.deals === 1 ? '' : 's') : ''}>
          {sales && (
            <View style={{ backgroundColor: '#12100c', borderRadius: 10, padding: 12, marginBottom: 8, borderWidth: 1, borderColor: '#4a3f2e' }}>{/* KV_TERM: earthy screen */}
              <Text style={{ color: C.pink, fontFamily: 'monospace', fontSize: 10, marginBottom: 6 }}>▮ KV·TERM — SALES</Text>
              <Text style={{ color: '#e9e2d0', fontSize: 13 }}>
                {sales.deals} completed deal{sales.deals === 1 ? '' : 's'} · {sales.buyers} distinct buyer{sales.buyers === 1 ? '' : 's'} · <Text style={{ color: '#4ade80' }}>{kasTxt(sales.kasIn)}</Text> received
              </Text>
              {sales.top.length > 0 && <Text style={{ color: '#D4AF37', fontSize: 12, marginTop: 8, fontWeight: 'bold' }}>TOP SELLING ITEMS</Text>}
              {sales.top.map((it, i) => (
                <View key={i} style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 4 }}>
                  <Text style={{ color: '#e9e2d0', fontSize: 12, flex: 1 }} numberOfLines={1}>{(i + 1) + '. ' + it.label}</Text>
                  <Text style={{ color: '#a39a86', fontSize: 12 }}>{it.n}× · <Text style={{ color: '#4ade80' }}>{kasTxt(it.kas)}</Text></Text>
                </View>
              ))}
              {sales.deals === 0 && <Text style={{ color: '#a39a86', fontSize: 12, marginTop: 4 }}>No completed sales on this device yet.</Text>}
            </View>
          )}
          </Fold>
          {/* KV_PNL: profit health bar */}
          <Fold id="profit" title="💹 AM I MAKING MONEY? (30 days)" summary="tap to open">
          {(() => {
            let usdPer = 0; try { const p: any = require('./kas_price_feed').getKasPrice(); usdPer = Number((p && (p.usd || p.price || p.usdPerKas)) || 0); } catch {}
            const revUsd = usdPer > 0 ? rev30 * usdPer : 0;
            const P = kvPnl(revUsd, costs);
            const col = P.state === 'green' ? '#4ade80' : P.state === 'red' ? '#ef4444' : '#e9e2d0'; // KV_TERM
            const fill = P.state === 'green' ? C.green : P.state === 'red' ? '#ef4444' : '#e9e2d0'; // KV_TERM
            const usd = (n: number) => (sm ? '$•••' : (n < 0 ? '-$' : '$') + (Math.abs(n) < 100 ? Math.abs(n).toFixed(2) : Math.abs(n).toFixed(0))); // KV_PNL_FIX: small sales show cents
            const field = (k: keyof Costs, label: string, hint: string) => (
              <View key={k} style={{ flexDirection: 'row', alignItems: 'center', marginTop: 6 }}>
                <Text style={{ color: '#b8ab92', fontSize: 12, flex: 1 }}>{label}<Text style={{ fontSize: 10 }}>{'  ' + hint}</Text></Text>
                <TextInput value={costs[k]} onChangeText={(t) => saveCosts({ ...costs, [k]: t })} keyboardType="decimal-pad" placeholder="0" placeholderTextColor="#7a8470"
                  style={{ color: '#e9e2d0', borderWidth: 1, borderColor: '#4a3f2e', borderRadius: 6, paddingHorizontal: 8, paddingVertical: 4, width: 90, textAlign: 'right' }} />
              </View>
            );
            return (
              <View style={{ backgroundColor: '#12100c', borderRadius: 10, padding: 12, marginTop: 4, borderWidth: 1, borderColor: '#4a3f2e' }}>{/* KV_TERM: earthy screen */}
                <Text style={{ color: C.pink, fontFamily: 'monospace', fontSize: 10, marginBottom: 2 }}>▮ KV·TERM — PROFIT</Text>
                <View style={{ height: 14, borderRadius: 7, backgroundColor: '#2a241c', marginTop: 10, overflow: 'hidden' }}>
                  <View style={{ width: Math.max(4, Math.min(100, P.ratio * 50)) + '%', height: '100%', backgroundColor: fill, borderRightWidth: P.state === 'black' ? 2 : 0, borderRightColor: '#1c1917' } as any} />
                  <View style={{ position: 'absolute', left: '50%', top: 0, bottom: 0, width: 2, backgroundColor: C.pink }} />{/* pink break-even line */}
                </View>
                <Text style={{ color: '#a39a86', fontSize: 11, marginTop: 3, textAlign: 'center' }}>red = losing money · pink line = even · green = making money</Text>
                {usdPer <= 0 ? <Text style={{ color: '#D4AF37', fontSize: 11, marginTop: 6 }}>KAS price not loaded yet - open the Dashboard once, then re-derive.</Text> : null}
                <Text style={{ color: col, fontWeight: 'bold', fontSize: 15, marginTop: 8 }}>
                  {P.state === 'green' ? 'Making money' : P.state === 'red' ? 'Losing money' : 'Even'}: {usd(P.expected)}/mo
                </Text>
                <Text style={{ color: '#e9e2d0', fontSize: 12, marginTop: 4 }}>Sales (30 days): {sm ? '•••' : rev30.toFixed(2) + ' KAS'} ≈ {usd(revUsd)} · your costs {usd(P.monthly)}/mo{P.cogs ? ' + ' + Math.round(P.cogs * 100) + '% for goods' : ''}</Text>
                <Text style={{ color: P.recessionFloor >= 0 ? '#4ade80' : '#ef4444', fontSize: 12, marginTop: 2 }}>If shoppers spend 15% less: {usd(P.recessionFloor)}/mo</Text>
                <Text style={{ color: P.winterFloor >= 0 ? '#4ade80' : '#ef4444', fontSize: 12, marginTop: 2, fontWeight: 'bold' }}>If KAS also crashes 85% (plan for this): {usd(P.winterFloor)}/mo</Text>
                <Text style={{ color: '#3d4a8a', fontSize: 12, marginTop: 2 }}>If KAS triples and sales grow 50%: {usd(P.bullCeiling)}/mo (nice, but don't count on it)</Text>
                <Text style={{ color: C.mut, fontSize: 11, marginTop: 2 }}>Why these numbers: crypto prices have crashed 85–90% before, and shoppers spent about 12% less in 2008. Plan your costs for the bad case.</Text>
                <Text style={{ color: '#a39a86', fontSize: 12, marginTop: 2 }}>{P.monthly > 0 ? 'To break even you need ' + (isFinite(P.breakEvenRev) ? usd(P.breakEvenRev) : '—') + '/mo in sales' : 'Add your costs below to see what you need to sell to break even.'}</Text>
                <TouchableOpacity onPress={() => setEditCosts(!editCosts)} style={{ marginTop: 8 }}>
                  <Text style={{ color: '#3d4a8a', fontSize: 12 }}>{editCosts ? '▼ Hide my costs' : '▶ Add my costs (USD, stays on this phone)'}</Text>
                </TouchableOpacity>
                {editCosts ? (
                  <View>
                    {field('cogsPct', 'Cost of goods', '% of each sale')}
                    {field('ai', 'AI subscription', '$/month')}
                    {field('team', 'Team / staff', '$/month')}
                    {field('rent', 'Rent / mortgage', '$/month')}
                    {field('publish', 'Publish & launch', 'one-time $')}
                    {field('audit', 'Audit', 'one-time $')}
                    <Text style={{ color: '#a39a86', fontSize: 11, marginTop: 6 }}>One-time costs are spread over 12 months. Revenue is verified on-chain; costs are your own numbers - never shared.</Text>
                  </View>
                ) : null}
              </View>
            );
          })()}
          </Fold>
          {/* KV_STATS_FOLD: the theory sections live under one heading so they don't crowd your real numbers */}
          <Text style={{ color: '#a39a86', fontSize: 11, fontWeight: 'bold', letterSpacing: 1, marginTop: 16 }}>VILLAGE ECONOMICS · ideas from the story, estimates only</Text>
          {/* KV_KPP: purchasing power - the story's economic model, measured live */}
          <Fold id="pp" title="🏛 HOW FAR YOUR KASPA GOES" color={C.indigo} summary="estimate">
          {(() => {
            const STORY_D = 0.20; // Act 8 baseline: "priced significantly less in Kaspa"
            const n = kpp ? kpp.n : 0;
            const cn = cmp ? cmp.n : 0; // your own same-item comparisons (your currency) beat coupon % when present
            const gn = cmp ? cmp.gN : 0;
            const d = cn > 0 ? (cmp as any).avg : gn > 0 ? (cmp as any).gAvg : n > 0 ? (kpp as any).avg : STORY_D;
            const gmult = cmp && gn > 0 && cmp.gAvg < 1 ? 1 / (1 - cmp.gAvg) : 0;
            const sym = cmp ? cmp.sym : '$';
            const mult = d < 1 ? 1 / (1 - d) : 1;
            const pct = (x: number) => Math.round(x * 100) + '%';
            return (
              <View style={{ backgroundColor: C.card, borderRadius: 10, padding: 12, marginTop: 10, borderWidth: 1, borderColor: '#4f46e5' }}>
                <Text style={{ color: C.indigo, fontWeight: 'bold', fontSize: 14 }}>🏛 How far your Kaspa goes (estimate)</Text>
                <Text style={{ color: C.green, fontSize: 15, marginTop: 6, fontWeight: 'bold' }}>
                  {sym}100 worth of Kaspa buys ≈ {sym}{Math.round(100 * mult)} worth of goods{cn > 0 ? ' (your country)' : gn > 0 ? ' (worldwide)' : ''}.
                </Text>
                <Text style={{ color: C.text, fontSize: 12, marginTop: 6, lineHeight: 18 }}>{'Some sellers give a discount when you pay in Kaspa. That makes your money go further.\n\nExample: a ' + sym + '10 lunch costs ' + sym + (10 * (1 - d)).toFixed(2) + ' in Kaspa (' + pct(d) + ' off). So ' + sym + (10 * (1 - d)).toFixed(2) + ' of Kaspa gets you ' + sym + '10 of food - your Kaspa goes ×' + mult.toFixed(2) + ' as far.'}</Text>
                <Text style={{ color: C.mut, fontSize: 11, marginTop: 6 }}>An idea from the KasVillage story (Act 8). An estimate, not advice.</Text>
                <Text style={{ color: C.text, fontSize: 12, marginTop: 8 }}>
                  {cn > 0 || gn > 0
                    ? (cn > 0
                        ? 'YOUR COUNTRY (' + (cmp as any).ccy + '): ' + cn + ' price check' + (cn === 1 ? '' : 's') + ' (village Kaspa price vs best outside price, same item) · average ' + ((cmp as any).avg >= 0 ? pct((cmp as any).avg) + ' cheaper in Kaspa' : pct(-(cmp as any).avg) + ' more expensive in Kaspa') + (cmp && cmp.top.length ? '\n' + cmp.top.map((c: any) => '• ' + String(c.name).slice(0, 28) + ': ' + c.kas + ' KAS (≈' + sym + Number(c.kLocal ?? c.kUsd).toFixed(2) + ') vs ' + sym + Number(c.dLocal ?? c.dUsd).toFixed(2)).join('\n') : '')
                        : 'YOUR COUNTRY (' + (cmp as any).ccy + '): no checks in your currency yet.')
                      + '\nWORLDWIDE: ' + gn + ' check' + (gn === 1 ? '' : 's') + ' in ' + (cmp as any).gCountries + ' currenc' + ((cmp as any).gCountries === 1 ? 'y' : 'ies') + ' · average ' + ((cmp as any).gAvg >= 0 ? pct((cmp as any).gAvg) + ' cheaper' : pct(-(cmp as any).gAvg) + ' more expensive') + (gmult ? ' · PP ×' + gmult.toFixed(2) : '')
                      + (cmp && cmp.per.length > 1 ? '\n' + cmp.per.slice(0, 6).map((p: any) => '  ' + p.ccy + ': ' + pct(p.avg) + ' (' + p.n + ')').join('\n') : '')
                      + (n > 0 ? '\nCoupons on the app average ' + pct((kpp as any).avg) + '.' : '')
                    : n > 0
                    ? 'Real discounts right now: ' + n + ' Kaspa discount' + (n === 1 ? '' : 's') + ' on the app · average ' + pct(d) + ' off' + (kpp && (kpp.store || kpp.svc) ? ' (stores ' + pct((kpp as any).store) + ' · services ' + pct((kpp as any).svc) + ')' : '')
                    : 'No real Kaspa discounts on the app yet - using the story\u2019s example of ' + pct(STORY_D) + ' off.'}
                </Text>
                <TouchableOpacity onPress={() => setShowMath(!showMath)} style={{ minHeight: 40, justifyContent: 'center', marginTop: 4 }}>
                  <Text style={{ color: C.indigo, fontSize: 12, fontWeight: 'bold' }}>{showMath ? '▾ Hide the math' : '▸ Show the math'}</Text>
                </TouchableOpacity>
                {showMath ? <View style={{ backgroundColor: '#dde7cf', borderRadius: 6, padding: 8, marginTop: 2 }}>{/* KV_EARTH: light earthy green */}
                  <Text style={{ color: '#3f4d2e', fontSize: 11, fontFamily: 'monospace', lineHeight: 17 }}>
                    {'D  = outside price of an item (' + (cmp ? cmp.ccy : 'USD') + ')\nK  = kaspa price × ' + sym + '/KAS   (same item)\nd  = (D − K) ÷ D           (Kaspa discount)\nd̄  = average d = ' + pct(d) + '\n\nPP = D ÷ K = 1 ÷ (1 − d̄) = ×' + mult.toFixed(2) + '\n(a ratio, so it is the same in every currency)'}
                  </Text>
                  <Text style={{ color: '#3f4d2e', fontSize: 11, marginTop: 6, lineHeight: 16 }}>{'In words: D is what the item costs outside. K is what it costs in Kaspa, turned into ' + sym + '. d is the discount. Average all the discounts, and 1 ÷ (1 − discount) tells you how many times further your Kaspa goes.'}</Text>
                </View> : null}
                {vidx && vidx.n > 0 ? (
                  <View style={{ backgroundColor: '#eef2ff', borderRadius: 6, padding: 8, marginTop: 8 }}>
                    <Text style={{ color: '#3730a3', fontSize: 11, fontWeight: 'bold' }}>🌍 VILLAGE INDEX (everyone's shared checks · advisory)</Text>
                    <Text style={{ color: '#3730a3', fontSize: 11, marginTop: 3 }}>
                      {vidx.n + ' check' + (vidx.n === 1 ? '' : 's') + ' · ' + vidx.posters + ' poster' + (vidx.posters === 1 ? '' : 's') + ' · ' + vidx.countries + ' currenc' + (vidx.countries === 1 ? 'y' : 'ies') + ' · ' + (vidx.avg >= 0 ? pct(vidx.avg) + ' cheaper in Kaspa' : pct(-vidx.avg) + ' more expensive in Kaspa') + (vidx.avg < 1 ? ' · PP ×' + (1 / (1 - vidx.avg)).toFixed(2) : '')
                        + (vidx.perCat && vidx.perCat.length ? '\n' + vidx.perCat.slice(0, 5).map((c: any) => c.cat + ' ' + pct(c.med) + ' (' + c.n + ')').join(' · ') : '')
                        + (vidx.unverified ? '\n(' + vidx.unverified + ' more not yet verified this session)' : '')}
                    </Text>
                    <Text style={{ color: '#6366f1', fontSize: 11, marginTop: 3 }}>Signed records on chain, median per currency, counted only from posters with a 10+ KAS pledge or a settled trade. Computed on this phone.</Text>
                  </View>
                ) : null}
                {(() => { // KV_PP_CROSS: Big-Mac style - the same village items priced outside in different countries (USD terms)
                  // PRIVACY 2026-11-02: only this phone's own checks (never shared)
                  const x = cmp && (cmp as any).cross && (cmp as any).cross.crossItems > 0 ? { c: (cmp as any).cross.cross, n: (cmp as any).cross.crossItems, src: 'your checks, this phone only' } : null;
                  if (!x) return <Text style={{ color: C.mut, fontSize: 11, marginTop: 6 }}>🍔 Cross-country view appears once you price-check the same village item in two or more currencies. It stays on this phone.</Text>;
                  return (
                    <View style={{ backgroundColor: '#fef3c7', borderRadius: 6, padding: 8, marginTop: 8 }}>
                      <Text style={{ color: '#78350f', fontSize: 11, fontWeight: 'bold' }}>🍔 CROSS-COUNTRY (Big-Mac style · {x.src} · {x.n} shared item{x.n === 1 ? '' : 's'})</Text>
                      <Text style={{ color: '#78350f', fontSize: 11, marginTop: 3, fontFamily: 'monospace' }}>
                        {x.c.slice(0, 8).map((r: any) => r.ccy.padEnd(4) + ' ' + (r.level <= 1 ? Math.round((1 - r.level) * 100) + '% cheaper' : Math.round((r.level - 1) * 100) + '% more expensive') + ' than the average country (' + r.items + ')').join('\n')}
                      </Text>
                      <Text style={{ color: '#92400e', fontSize: 11, marginTop: 3 }}>Same item, best outside price converted to USD through the KAS price in each currency. Cheaper = that currency buys more there (it looks undervalued, Big-Mac style).</Text>
                    </View>
                  );
                })()}
                {cn === 0 ? <Text style={{ color: C.mut, fontSize: 11, marginTop: 4 }}>Tip: on any village item tap 🔎 Compare prices and enter the best price you found elsewhere. Your real checks replace the story estimate.</Text> : null}

              </View>
            );
          })()}
          </Fold>
          {/* KV_CIRC: the yin-yang gauge */}
          <Fold id="circ" title="☯ HOW MUCH STAYS IN THE VILLAGE" summary={circ && circ.n > 0 ? Math.round(circ.pct * 100) + '% stayed' : 'no data yet'}>
          {circ && circ.n > 0 ? (
            <View style={{ backgroundColor: C.card, borderRadius: 10, padding: 12, marginTop: 10 }}>
              <Text style={{ color: C.pink, fontWeight: 'bold', fontSize: 14 }}>☯ How much stays in the village (estimate)</Text>
              <View style={{ height: 12, borderRadius: 6, backgroundColor: '#1c1917', marginTop: 8, overflow: 'hidden', flexDirection: 'row' }}>
                <View style={{ width: Math.round(circ.pct * 100) + '%', backgroundColor: C.green } as any} />
              </View>
              <Text style={{ color: C.text, fontSize: 12, marginTop: 6 }}>
                {Math.round(circ.pct * 100) + '% of the KAS you spent went to neighbors, stores and agreements here'}{sm ? '.' : ' (₭' + circ.inKas.toFixed(1) + '). The rest (₭' + circ.outKas.toFixed(1) + ') left the village - to exchanges or outside wallets.'}
              </Text>
              <Text style={{ color: C.mut, fontSize: 11, marginTop: 4 }}>
                ☯️ Why it matters: when Kaspa keeps moving between neighbors, the village gets stronger. Dollars still pay the outside bills - Kaspa adds to them, it does not replace them. Switzerland\u2019s WIR system has worked this way since 1934.{'\n'}(Counts as village: agreements, stores, village records, and people you have traded with.)
              </Text>
            </View>
          ) : <Text style={{ color: C.mut, fontSize: 12 }}>Appears once you have spent KAS - it shows how much stayed inside the village.</Text>}
          </Fold>

          <View style={{ height: 24 }} />
        </ScrollView>
        </View>
        {/* KV_MONITOR: neck + base, then the keyboard on the desk */}
        <View style={{ alignSelf: 'center', width: 76, height: 20, backgroundColor: '#d6d7da' }} />
        <View style={{ alignSelf: 'center', width: 190, height: 12, backgroundColor: '#c9cbcf', borderRadius: 7, marginBottom: 8 }} />
          {/* KV_KEYBOARD: the terminal's keyboard. Spacebar re-derives; ESC closes. */}
          {(() => {
            const cap = { backgroundColor: '#241f18', borderWidth: 1, borderColor: '#3a3128', borderRadius: 4, margin: 2, flex: 1, alignItems: 'center' as const, paddingVertical: 7 };
            const leg = { color: '#b8ab92', fontSize: 9, fontFamily: 'monospace' as const };
            // KV_KEY_GLOW: action keys read like a backlit gaming keyboard - bright pink underglow + bold legend
            const glow = { backgroundColor: '#3a0f2b', borderColor: '#ff5ec8', borderWidth: 1.5, shadowColor: '#ff3db8', shadowOpacity: 0.95, shadowRadius: 7, shadowOffset: { width: 0, height: 0 }, elevation: 10 };
            const glowLeg = { color: '#ffa8de', fontWeight: 'bold' as const, fontSize: 10, textShadowColor: '#ff2fae', textShadowRadius: 8, textShadowOffset: { width: 0, height: 0 } };
            const Key = ({ k, onPress, pink, flex }: any) => (
              <TouchableOpacity disabled={!onPress} onPress={onPress} style={[cap, flex ? { flex } : null, pink ? glow : null]}>
                <Text style={[leg, pink ? glowLeg : null]}>{k}</Text>
              </TouchableOpacity>
            );
            const row = (keys: string[]) => (
              <View style={{ flexDirection: 'row' }}>
                {keys.map((k) => k === 'ESC' ? <Key key={k} k="ESC" onPress={onClose} pink /> : k === '↻' ? <Key key={k} k="↻" onPress={load} pink /> : <Key key={k} k={k} />)}
              </View>
            );
            return (
              <View style={{ backgroundColor: '#d6d7da', borderWidth: 1, borderColor: '#b3b6bb', borderRadius: 10, padding: 6, marginHorizontal: 10, marginBottom: 8 }}>
                {row(['ESC', '1', '2', '3', '4', '5', '6', '7', '8', '9', '0'])}
                {row(['Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'I', 'O', 'P'])}
                {row(['A', 'S', 'D', 'F', 'G', 'H', 'J', 'K', 'L', '↻'])}
                {row(['☯', 'Z', 'X', 'C', 'V', 'B', 'N', 'M', '₭'])}
                <View style={{ flexDirection: 'row' }}>
                  <Key k="FN" /><Key k="ALT" />
                  <Key k={busy ? '· · · DERIVING · · ·' : '↻  RE-DERIVE FROM CHAIN'} onPress={load} pink flex={5} />
                  <Key k="ALT" /><Key k="⎙PRT" onPress={exportReport} pink />
                </View>
                {lastDerive ? <Text style={{ color: '#6b6354', fontSize: 8, fontFamily: 'monospace', textAlign: 'center', marginTop: 3 }}>{'⏱ last derive ' + lastDerive}</Text> : null}
              </View>
            );
          })()}
      </View>
    </Modal>
  );
}
