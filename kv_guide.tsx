// kv_guide.tsx - KV_GUIDE: the wallet's instruction manual + "explain before you do it".
//
//  - KV_GUIDE_TOPICS: an index of everything the wallet does - what it is, why, how, where.
//  - KvGuideModal: searchable index (like the back of a manual). Open it from anywhere with
//    kvOpenGuide(topicId?) - in Tutorial AND in Real mode.
//  - kvExplainThen(id, run): in Tutorial mode every action first pops its explanation
//    ("Do it" / "Read more" / "Cancel"). In Real mode it just runs.
// Display only - never touches money.

import React, { useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, Modal, ScrollView, TextInput, Alert } from 'react-native';

export interface KvGuideTopic { id: string; section: string; icon: string; title: string; what: string; why?: string; steps?: string[]; where?: string; tags?: string }

export const KV_GUIDE_SECTIONS = ['Start here', 'Practice', 'Everyday money', 'Deals & IOUs', 'Stores', 'Safety & backups', 'Identity', 'Your record'];

export const KV_GUIDE_TOPICS: KvGuideTopic[] = [
  // ---- Start here
  { id: 'concept', section: 'Start here', icon: '🏘', title: 'What is this wallet?',
    what: 'A Kaspa wallet built for a village: pay people, run a store, make deals with neighbors and keep promises (IOUs) - all without a bank or a company in the middle. You hold your own keys; KasVillage never holds your money and takes no fee on deals.',
    why: 'Trust between neighbors is built from your record: deals you finish are signed on the Kaspa chain, so anyone can check them and no one can fake them.',
    steps: ['Practice everything in Tutorial mode first - the coins are pretend.', 'Make your backups (QR cards + money seed card).', 'Switch to Real Kaspa when you are ready.'],
    tags: 'about intro overview' },
  { id: 'memoir', section: 'Start here', icon: '📖', title: 'Learn by playing: KasVillage Memoirs, Book 1',
    what: 'The easiest way to understand the wallet is to live it. The story walk-through game puts you in the village: you trade, make deals, keep promises and face the people who don\'t - and every move teaches a real wallet feature.',
    why: 'People remember what they do far better than what they read.',
    steps: ['Coming soon - Book 1 is being finished.', 'Until then, use Tutorial mode: every button explains itself before it runs.'],
    tags: 'game story memoir book walkthrough' },
  { id: 'mode', section: 'Start here', icon: '🎓', title: 'Tutorial vs Real Kaspa',
    what: 'Tutorial mode gives you 1000 practice coins. Send, receive, deals and IOUs all work, but nothing is signed or sent to the chain. Real Kaspa uses your real coins.',
    why: 'Learn every flow with zero risk before real money is involved.',
    steps: ['Tap the Tutorial / Real Kaspa button on the Dashboard.', 'Confirm the switch.', 'In Tutorial, every button shows what it does before it runs. You don\'t have to finish anything - come back any time.'],
    where: 'Dashboard → Tutorial / Real Kaspa button', tags: 'practice demo real switch toggle' },
  { id: 'guide', section: 'Start here', icon: '❓', title: 'Using this guide',
    what: 'This is the wallet\'s manual. Search for what you want to do, read how, then go do it. It works in Tutorial and Real mode.',
    where: 'Dashboard → 📖 Guide (or the ❓ in the Tutorial banner)', tags: 'help manual index search' },

  // ---- Practice scenarios (Tutorial mode, pretend coins and pretend neighbors)
  { id: 'practice-receive', section: 'Practice', icon: '🎯', title: 'Practice 1: Get paid',
    what: 'A pretend neighbor pays you, so you see exactly what happens when money arrives.',
    steps: ['Tap Practice it now (switches to Tutorial if needed).', 'On Receive, look at your QR - this is what someone scans to pay you.', 'Tap "Simulate a neighbor paying me".', 'Watch your practice balance go up, then open History to see the payment.'],
    tags: 'scenario practice receive tutorial' },
  { id: 'practice-send', section: 'Practice', icon: '🎯', title: 'Practice 2: Pay someone',
    what: 'Pay Kofi the Baker 10 pretend KAS for bread - the full send flow, safely.',
    steps: ['Tap Practice it now.', 'Tap "Fill in Kofi\'s address" (enters his address and 10 KAS).', 'Tap Preview. Check the bold start and end of the address.', 'Tap Confirm & Send. Your practice balance drops and History shows it.'],
    tags: 'scenario practice send pay tutorial' },
  { id: 'practice-deal', section: 'Practice', icon: '🎯', title: 'Practice 3: A safe deal',
    what: 'Buy Kofi\'s bike with an agreement both of you must approve. A pretend Kofi answers every step, so you can walk all 7 alone. Later, try it for real-style with a friend\'s phone, both in Tutorial.',
    steps: ['Tap Practice it now (opens Agreement).', 'Tap "Practice a deal: buy Kofi\'s bike".', 'Read each step - what the message is and which colored box it goes in.', 'With a friend: Agreement → Trade, and follow the "Step N of 7" titles.'],
    tags: 'scenario practice deal agreement escrow' },
  { id: 'practice-iou', section: 'Practice', icon: '🎯', title: 'Practice 4: An IOU',
    what: 'Owe Kofi 5 KAS, or be owed 20 by Mama Ade - pretend neighbors answer each step. Then try it with a friend\'s phone, both in Tutorial.',
    steps: ['Tap Practice it now (opens Village Tab).', 'Tap "I owe Kofi 5" or "Mama Ade owes me 20".', 'With a friend:','You: Village Tab → I owe someone → 5 KAS and your friend\'s public key → send.', 'Friend: Paste a message → Check → Accept → sends the acceptance back.', 'You: paste the acceptance → Pay & Settle.'],
    tags: 'scenario practice iou promise' },
  { id: 'practice-phoneproof', section: 'Practice', icon: '🎯', title: 'Practice 5: Check someone first',
    what: 'Before buying Kofi\'s bike, check his record. See what a good record and an unresolved deal look like.',
    steps: ['Tap Practice it now (opens Phone Proof).', 'Tap "Check Kofi\'s practice record".', 'Read the verdict: 7 finished, 1 unresolved - mostly reliable, ask him about the one.', 'Real life: paste the public key from his proposal into "Their public key".'],
    tags: 'scenario practice phone proof check record' },

  // ---- Everyday money
  { id: 'receive', section: 'Everyday money', icon: '⬇️', title: 'Receive Kaspa',
    what: 'Shows a QR code and address someone can pay. Payments land in a fresh hidden address each time, so your payments can\'t be linked together.',
    steps: ['Tap Receive.', 'Show the QR, or copy the address and send it.', 'The payment shows in your balance and History.'],
    where: 'Dashboard → Receive', tags: 'get paid address qr deposit' },
  { id: 'send', section: 'Everyday money', icon: '📤', title: 'Send Kaspa',
    what: 'Pay any Kaspa address. Before it sends, the Preview shows the amount, the fee and the address with its start and end in bold.',
    why: 'Sends can\'t be reversed. The Preview warns if the address looks like one you paid before but is different in the middle - a common scam ("address poisoning").',
    steps: ['Tap Send.', 'Paste or scan the address, enter the amount.', 'Tap Preview. Check the bold start and end against what the person gave you.', 'Tap Confirm & Send.'],
    where: 'Dashboard → Send', tags: 'pay transfer address poisoning look-alike' },
  { id: 'history', section: 'Everyday money', icon: '🧾', title: 'History',
    what: 'Every transaction, labeled in plain words: deal deposit, deal payout, savings slip, moved to a hidden address, identity anchor, and so on.',
    where: 'Dashboard → History', tags: 'transactions labels' },
  { id: 'buy', section: 'Everyday money', icon: '💵', title: 'Buy Kaspa / Cash Out',
    what: 'Buy: opens an exchange where you buy Kaspa, then send it to your Receive address. Cash Out: send Kaspa to an exchange and sell it there.',
    why: 'KasVillage never buys or sells for you - exchanges do, under their own rules.',
    where: 'Dashboard → Buy Kaspa / Cash Out', tags: 'exchange kraken fiat dollars' },
  { id: 'paynearby', section: 'Everyday money', icon: '📡', title: 'Pay Nearby',
    what: 'Pay or get paid face to face with QR codes. Pick what you are doing: getting paid (show my QR), paying at a store (scan items, or a pay-by-the-minute tab), or running the store (cash register, open a tab, check a receipt).',
    why: 'Works even without internet: one phone makes a hotspot, you scan QR codes, and the payment goes out when the internet is back.',
    where: 'Dashboard → Pay Nearby', tags: 'qr store shop tab meter offline hotspot receipt' },

  // ---- Deals & IOUs
  { id: 'agreement', section: 'Deals & IOUs', icon: '🤝', title: 'Neighbor Agreement (deals)',
    what: 'A safe deal between a buyer and a seller. Both lock money in a shared agreement that needs BOTH signatures to pay out - neither side can run off with it.',
    why: 'Trade with people you don\'t know yet. Finished deals build your record; deals left locked count as "unresolved".',
    steps: ['Buyer creates the deal and sends it in your DM.', 'You pass a few signed messages back and forth - each is titled "Step N of 7" with a colored mark so you know which box to paste it in.', 'Both fund the agreement.', 'Both approve the release - the seller is paid.'],
    where: 'Dashboard → Agreement', tags: 'agreement escrow lockbox trade buyer seller frost deal collateral' },
  { id: 'agreement-cancel', section: 'Deals & IOUs', icon: '🗑', title: 'Cancel or continue a deal',
    what: 'Deals in progress show first in Agreement. Tap one to continue it. Swipe a card left to cancel it - only allowed while no money has moved.',
    why: 'Once money is in the agreement, cancelling happens inside the deal (the refund / cancel steps), so neither side loses money.',
    steps: ['Open Agreement.', 'Tap a deal to continue, or swipe it left → Cancel deal.', 'Tell the other person in your DM - cancelling doesn\'t notify them.'],
    where: 'Dashboard → Agreement → Continue a deal', tags: 'resume swipe delete' },
  { id: 'iou', section: 'Deals & IOUs', icon: '🤞', title: 'Village Tab (IOUs)',
    what: 'An IOU is a signed promise to pay later. The coins you promise are set aside in your wallet (not sent) so you can\'t spend them by accident.',
    steps: ['The person who owes taps "I owe someone", enters the amount and the other person\'s public key, and sends the IOU message.', 'The other person pastes it and taps Accept - an acceptance message goes back.', 'The person who owes pastes the acceptance, then taps Pay & Settle (or Cancel to free the coins).'],
    where: 'Dashboard → Village Tab (needs 150 XP)', tags: 'promise owe debt tab ledger' },

  { id: 'deal-collateral', section: 'Deals & IOUs', icon: '🤝', title: 'Start a Collateral Agreement',
    what: 'Both of you lock the same deposit as a promise of good faith - for services, loans, rentals, freelance work. When the job is done you each get your own deposit back.',
    steps: ['Enter what the agreement is for and the deposit.', 'Send the proposal to the other person in your DM.', 'Follow the colored steps until both deposits are in.'], tags: 'deposit good faith service loan rental' },
  { id: 'deal-trade', section: 'Deals & IOUs', icon: '🛍', title: 'Start a Trade (buy / sell)',
    what: 'The buyer locks the price, the seller locks a smaller commitment deposit. When both approve the release, the seller gets paid and their deposit back.',
    steps: ['The buyer creates the deal and sends it to the seller in your DM.', 'Pass the colored messages back and forth (Step N of 7).', 'Both approve the release.'], tags: 'buy sell purchase goods' },
  { id: 'deal-continue', section: 'Deals & IOUs', icon: '▶️', title: 'Continue a deal',
    what: 'Fills the Resume Agreement box with the deal\'s original proposal. Tap "Resume from Proposal" and the app works out your role, the agreement and your step from the proposal and the chain.',
    tags: 'resume pick up' },
  { id: 'iou-owe', section: 'Deals & IOUs', icon: '✍️', title: 'Write an IOU (I owe someone)',
    what: 'You promise to pay someone later. The amount is set aside from your free coins - not sent - so you can\'t spend it by accident.',
    steps: ['Enter the amount and the other person\'s public key (they copy it from My Pubkey).', 'Tap Create - share the IOU message with them.', 'When they send back an acceptance, paste it here.'], tags: 'promise debt write' },
  { id: 'iou-paste', section: 'Deals & IOUs', icon: '📋', title: 'Paste an IOU message',
    what: 'Paste what you were sent. An IOU (someone owes you): check it and Accept. An acceptance (someone accepted your IOU): then Pay & Settle or Cancel.',
    tags: 'accept acceptance verify' },
  { id: 'iou-accept', section: 'Deals & IOUs', icon: '✅', title: 'Accept an IOU',
    what: 'Signs that you accept their promise and sends them an acceptance message. No money moves now - they pay later with Pay & Settle.', tags: 'agree promise' },
  { id: 'iou-pay', section: 'Deals & IOUs', icon: '💸', title: 'Pay & Settle an IOU',
    what: 'Sends the promised KAS to the person who accepted your IOU and closes it. This is a real payment and can\'t be reversed.', tags: 'pay settle close' },
  { id: 'send-confirm', section: 'Everyday money', icon: '✅', title: 'Confirm & Send',
    what: 'Sends the payment. Check the amount and the bold start and end of the address first - sends can\'t be reversed.', tags: 'confirm send final' },

  // ---- Stores
  { id: 'store', section: 'Stores', icon: '🏪', title: 'Run a store',
    what: 'Add items with prices, show customers a QR to pay, open pay-by-the-minute tabs, and check customer receipts. Your sales are counted only from deals the buyer co-signed - nothing self-reported.',
    where: 'Pay Nearby → I run the store', tags: 'register catalog items sell shop' },
  { id: 'pn-showqr', section: 'Stores', icon: '📷', title: 'Show my QR (get paid)',
    what: 'Shows your payment QR. The other person scans it with their wallet and pays you.', tags: 'receive qr get paid' },
  { id: 'pn-shop', section: 'Stores', icon: '🛒', title: 'Shop here (scan items)',
    what: 'At a store: scan the item codes as you shop, then pay once at the end. You get a receipt the store can check.', tags: 'customer cart scan' },
  { id: 'pn-tab', section: 'Stores', icon: '⏱', title: 'Pay-by-the-minute tab',
    what: 'For things charged by time - laundry, parking, rentals. The store shows a tab QR, you scan it, and you pay for the minutes used when you stop.', tags: 'meter tab minute' },
  { id: 'pn-register', section: 'Stores', icon: '🧮', title: 'Cash register (run a store)',
    what: 'Ring up a customer\'s items. The customer scans your QR to pay. Add your items and prices first in Manage Items.', tags: 'register store sell' },
  { id: 'pn-receipt', section: 'Stores', icon: '🔍', title: 'Check a receipt',
    what: 'Scan a customer\'s receipt QR to confirm they really paid for what they are carrying out.', tags: 'verify security receipt' },
  { id: 'bizstats', section: 'Stores', icon: '📊', title: 'Project & Store Stats',
    what: 'Your sales, profit health, projects and village economics. Every number is re-derived from the Kaspa chain or dual-signed records. Your own costs stay on your phone.',
    where: 'Dashboard → Stats', tags: 'profit sales revenue business' },

  // ---- Safety & backups
  { id: 'two-backups', section: 'Safety & backups', icon: '🗝', title: 'Main address vs hidden addresses',
    what: 'MAIN ADDRESS: your public identity - anyone can see its history. Keep it nearly empty. HIDDEN ADDRESSES: where your money lives. Each is new, comes from your money seed, and can\'t be linked to your main address.',
    why: 'Even if someone stole or cracked your main key, they could not find or spend your hidden coins.',
    tags: 'privacy hidden lane main identity' },
  { id: 'backup', section: 'Safety & backups', icon: '💾', title: 'Back up your wallet (two cards)',
    what: 'QR backup cards restore your MAIN key (identity + main address). The money seed card restores your HIDDEN addresses (your money). You need both.',
    steps: ['Profile → Backup & savings → make your QR cards.', 'Receive → Money seed → print the seed card and scan it back to switch it on.', 'Keep both away from your phone. Never photograph them or paste them into chats.'],
    where: 'Profile → Backup & savings, and Receive → Money seed', tags: 'restore lost phone seed cards print' },
  { id: 'savings', section: 'Safety & backups', icon: '🏦', title: 'Savings QR',
    what: 'Moves coins onto printed QR slips whose key is then forgotten by the phone. To spend, scan a slip back - it can only move its coins into your own hot wallet.',
    why: 'A thief with your unlocked phone can\'t reach coins that live only on paper.',
    where: 'Dashboard → Savings', tags: 'vault cold paper save' },
  { id: 'paper', section: 'Safety & backups', icon: '🧾', title: 'Paper wallet',
    what: 'Puts an amount (up to $100 per sheet) on a printable QR. Whoever holds the paper can claim the coins - like handing someone a bill.',
    where: 'Send → Paper wallet', tags: 'gift print' },

  // ---- Identity
  { id: 'pubkey', section: 'Identity', icon: '🔑', title: 'My Pubkey',
    what: 'Your public key - share it so people can send you IOUs and check your signed records. It is safe to share; it can\'t spend anything.',
    where: 'Dashboard → My Pubkey', tags: 'public key share identity' },
  { id: 'profile', section: 'Identity', icon: '👤', title: 'Profile',
    what: 'Your safety in one place: Your protection (what is on), Backup & savings (cards, savings slips, paper wallets), identity tools (Key early warning, Identity Proof Kit, My Pledges) and your record (level, trust score).',
    where: 'Dashboard → Profile', tags: 'settings security account' },
  { id: 'anchor', section: 'Identity', icon: '⚓', title: 'Anchor your identity',
    what: 'Locks your name to your money seed card with a dated proof on the Kaspa chain, also stamped into Bitcoin. Your phone keeps the proof so anyone can check it later.',
    where: 'Receive → Anchor identity', tags: 'proof timestamp ots bitcoin' },
  { id: 'quantum', section: 'Identity', icon: '🛡', title: 'Quantum-safe key',
    what: 'Commits a second, hash-based key now, so that when Kaspa moves to quantum-safe signatures you can hand your identity to a quantum-safe key that only you could have committed.',
    where: 'Profile → Identity tools → Identity Proof Kit', tags: 'winternitz post-quantum retire' },
  { id: 'retire', section: 'Identity', icon: '🐤', title: 'Key early warning (tripwire)',
    what: 'Like a burglar alarm. Every payment you send carries a secret knock only you can make - a payment without it means someone else has your key. When you switch to a newer key, a few coins stay behind as a tripwire: if they ever move, your phone holds dated proof it was not you.',
    where: 'Profile → Identity tools → Key early warning', tags: 'pledge stolen key evidence tripwire break canary retire alarm knock' },
  { id: 'phoneproof', section: 'Identity', icon: '📱', title: 'Phone Proof',
    what: 'Check someone\'s deal record before trading, and share your own - proven from public records, even when the village server is down.',
    where: 'Dashboard → Phone Proof', tags: 'verify counterparty record' },
  { id: 'pn-met', section: 'Safety & backups', icon: '🤝', title: 'Met in person (optional)',
    what: 'Two phones scan each other face to face. Each phone keeps signed proof that you really met - something bots and fake accounts cannot do. Nothing is posted anywhere. If you turn on "Show my in-person count", your shared record says how many people you met, never who.',
    where: 'Pay Nearby → We met in person, or Phone Proof → Met', tags: 'met in person face to face proof bot fake privacy' },
  { id: 'townhall', section: 'Safety & backups', icon: '🏛', title: 'Town Hall',
    what: 'The village safety desk. 🔍 Check a link, person, store or DApp before you trust it. 🪪 My ID shows your village ID and trust badges. 🖥 Nodes shows the record keepers. 🚨 Report sends scams to the right place.',
    where: 'Dashboard → Town Hall', tags: 'check scam link report badge verify id' },
  { id: 'badges', section: 'Safety & backups', icon: '✅', title: 'Trust badges',
    what: 'A badge shows people your store, game or stats were checked and are real. Tap Get a badge, then share it - anyone can check it. Your badges stay on this phone.',
    where: 'Town Hall → My ID → Trust badges', tags: 'verify verified proof badge check store game stats' },
  { id: 'nodes', section: 'Safety & backups', icon: '📒', title: 'Record keepers (nodes)',
    what: 'Neighbors\' computers that keep copies of village records so history is never lost. ✅ means it passed its spot check. You can tip keepers that pass. They never touch your money or keys.',
    where: 'Town Hall → Nodes', tags: 'node operator ledger archive tip server' },

  // ---- Your record
  { id: 'trust', section: 'Your record', icon: '📈', title: 'Your Stats & trust score',
    what: 'What others see: deals finished, unresolved deals, finish rate and risk. Your score starts as a guess and firms up after 3 deals. Tap any number for what it means.',
    where: 'Dashboard → Your Stats card', tags: 'score reputation xp level finish rate' },
  { id: 'slow', section: 'Your record', icon: '🐌', title: 'Slow mode (Snail Poison)',
    what: 'If fewer than half your deals finish (after 3 or more), some screens make you wait before opening - 1 minute plus 1 per unresolved deal, up to 10. Your money is never slowed.',
    why: 'It costs people who start deals and walk away; honest users never see it. It lifts on its own once over half your deals finish.',
    tags: 'snail poison penalty wait throttle' },
];

const g: any = globalThis as any;
/** The Dashboard hands over its real handlers so a guide page can "Practice it" / "Do it now". */
export function kvRegisterGuideActions(map: Record<string, (() => void) | undefined>, switchMode?: (m: 'tutorial' | 'real') => void): void {
  g.__kvGuideActions = map; g.__kvGuideSwitch = switchMode;
}
export function kvOpenGuide(topicId?: string): void { try { g.__kvGuideOpen && g.__kvGuideOpen(topicId || ''); } catch {} }
export const kvGuideTopic = (id: string) => KV_GUIDE_TOPICS.find((t) => t.id === id) || null;

/** In Tutorial mode: explain first, then run. In Real mode: just run. */
export function kvExplainThen(id: string, run?: () => void, opts?: { once?: boolean }): void {
  let tut = false; try { tut = require('./kv_tutorial').kvIsTutorial(); } catch {}
  const t = kvGuideTopic(id);
  if (!tut || !t) { run && run(); return; }
  // once: in-screen steps explain the first time per session, then just run (repeat taps stay quick)
  const seen: Record<string, boolean> = (g.__kvGuideSeen = g.__kvGuideSeen || {});
  if (opts && opts.once && seen[id]) { run && run(); return; }
  if (opts && opts.once) seen[id] = true;
  const body = t.what + (t.steps && t.steps.length ? '\n\nHow:\n' + t.steps.map((s, i) => (i + 1) + '. ' + s).join('\n') : '');
  Alert.alert('🎓 ' + t.title, body, [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Read more', onPress: () => kvOpenGuide(id) },
    ...(run ? [{ text: 'Do it', onPress: run }] : []),
  ]);
}

/** Pure: topics matching a search (title, text, tags). */
export function kvGuideSearch(q: string): KvGuideTopic[] {
  const s = String(q || '').trim().toLowerCase();
  if (!s) return KV_GUIDE_TOPICS;
  const words = s.split(/\s+/);
  return KV_GUIDE_TOPICS.filter((t) => { const hay = (t.title + ' ' + t.what + ' ' + (t.why || '') + ' ' + (t.tags || '') + ' ' + (t.steps || []).join(' ')).toLowerCase(); return words.every((w) => hay.includes(w)); });
}

/** Mount once (Dashboard). Opens on kvOpenGuide(). */
export const KvGuideModal: React.FC = () => {
  const [open, setOpen] = useState(false);
  const [topic, setTopic] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => { const fn = (id: string) => { setTopic(id || ''); setQ(''); setOpen(true); }; g.__kvGuideOpen = fn; return () => { if (g.__kvGuideOpen === fn) g.__kvGuideOpen = undefined; }; }, []); // the newest mounted screen owns it
  if (!open) return null;
  const t = topic ? kvGuideTopic(topic) : null;
  const list = kvGuideSearch(q);
  const gold = '#D4AF37';
  return (
    <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setOpen(false)}>
      <View style={{ flex: 1, backgroundColor: '#0f0f17' }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 16, borderBottomWidth: 1, borderBottomColor: '#25253a' }}>
          {t ? <TouchableOpacity onPress={() => setTopic('')}><Text style={{ color: gold, fontSize: 15 }}>‹ Index</Text></TouchableOpacity> : <Text style={{ color: gold, fontSize: 20, fontWeight: 'bold' }}>📖 Guide</Text>}
          <TouchableOpacity onPress={() => setOpen(false)}><Text style={{ color: '#888', fontSize: 18 }}>✕</Text></TouchableOpacity>
        </View>
        {t ? (
          <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 18 }}>
            <Text style={{ fontSize: 34 }}>{t.icon}</Text>
            <Text style={{ color: '#fff', fontSize: 22, fontWeight: 'bold', marginTop: 6 }}>{t.title}</Text>
            <Text style={{ color: '#888', fontSize: 12, marginTop: 2 }}>{t.section}</Text>
            <Text style={{ color: '#e5e5ee', fontSize: 15, lineHeight: 22, marginTop: 14 }}>{t.what}</Text>
            {t.why ? (<><Text style={{ color: gold, fontSize: 13, fontWeight: 'bold', marginTop: 16, letterSpacing: 1 }}>WHY IT MATTERS</Text><Text style={{ color: '#d0d0dc', fontSize: 14, lineHeight: 21, marginTop: 4 }}>{t.why}</Text></>) : null}
            {t.steps && t.steps.length ? (<>
              <Text style={{ color: gold, fontSize: 13, fontWeight: 'bold', marginTop: 16, letterSpacing: 1 }}>HOW TO DO IT</Text>
              {t.steps.map((s, i) => (
                <View key={i} style={{ flexDirection: 'row', marginTop: 8 }}>
                  <View style={{ width: 24, height: 24, borderRadius: 12, borderWidth: 2, borderColor: gold, alignItems: 'center', justifyContent: 'center', marginRight: 10 }}><Text style={{ color: gold, fontSize: 12, fontWeight: 'bold' }}>{i + 1}</Text></View>
                  <Text style={{ color: '#e5e5ee', fontSize: 14, lineHeight: 21, flex: 1 }}>{s}</Text>
                </View>
              ))}
            </>) : null}
            {t.where ? (<View style={{ backgroundColor: '#1b1b2a', borderRadius: 10, padding: 12, marginTop: 18 }}><Text style={{ color: '#9a9ab0', fontSize: 12 }}>WHERE</Text><Text style={{ color: '#fff', fontSize: 14, marginTop: 2 }}>{t.where}</Text></View>) : null}
            {/* KV_GUIDE: learn it -> practice it -> do it */}
            {(() => {
              const act = g.__kvGuideActions && g.__kvGuideActions[t.id];
              const sw = g.__kvGuideSwitch;
              let tut = false; try { tut = require('./kv_tutorial').kvIsTutorial(); } catch {}
              const go = (fn: () => void) => { setOpen(false); setTimeout(fn, 350); };
              return (
                <View style={{ marginTop: 18 }}>
                  {act ? (tut ? (
                    <TouchableOpacity onPress={() => go(act)} style={{ backgroundColor: gold, borderRadius: 10, padding: 14, alignItems: 'center' }}>
                      <Text style={{ color: '#000', fontSize: 15, fontWeight: 'bold' }}>🎓 Practice it now</Text>
                      <Text style={{ color: '#3a2f0b', fontSize: 11, marginTop: 2 }}>practice coins - nothing real moves</Text>
                    </TouchableOpacity>
                  ) : (<>
                    {sw ? (
                      <TouchableOpacity onPress={() => go(() => { sw('tutorial'); setTimeout(act, 400); })} style={{ backgroundColor: gold, borderRadius: 10, padding: 14, alignItems: 'center' }}>
                        <Text style={{ color: '#000', fontSize: 15, fontWeight: 'bold' }}>🎓 Practice it first</Text>
                        <Text style={{ color: '#3a2f0b', fontSize: 11, marginTop: 2 }}>switches to Tutorial - practice coins</Text>
                      </TouchableOpacity>
                    ) : null}
                    <TouchableOpacity onPress={() => go(act)} style={{ borderColor: gold, borderWidth: 1, borderRadius: 10, padding: 14, alignItems: 'center', marginTop: 8 }}>
                      <Text style={{ color: gold, fontSize: 15, fontWeight: 'bold' }}>▶ Do it now</Text>
                      <Text style={{ color: '#9a9ab0', fontSize: 11, marginTop: 2 }}>real Kaspa</Text>
                    </TouchableOpacity>
                  </>)) : null}
                  {tut && sw ? (
                    <TouchableOpacity onPress={() => go(() => sw('real'))} style={{ borderColor: '#2e2e45', borderWidth: 1, borderRadius: 10, padding: 12, alignItems: 'center', marginTop: 8 }}>
                      <Text style={{ color: '#ddd', fontSize: 13 }}>Ready? Switch to Real Kaspa</Text>
                    </TouchableOpacity>
                  ) : null}
                </View>
              );
            })()}
            <View style={{ height: 30 }} />
          </ScrollView>
        ) : (
          <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 16 }} keyboardShouldPersistTaps="handled">
            <TextInput value={q} onChangeText={setQ} placeholder="What do you want to do? (e.g. send, backup, IOU)" placeholderTextColor="#666"
              style={{ backgroundColor: '#1b1b2a', color: '#fff', borderRadius: 10, padding: 12, fontSize: 15, borderWidth: 1, borderColor: '#2e2e45' }} />
            {KV_GUIDE_SECTIONS.map((sec) => {
              const items = list.filter((x) => x.section === sec);
              if (!items.length) return null;
              return (
                <View key={sec} style={{ marginTop: 18 }}>
                  <Text style={{ color: gold, fontSize: 12, fontWeight: 'bold', letterSpacing: 1, marginBottom: 6 }}>{sec.toUpperCase()}</Text>
                  {items.map((x) => (
                    <TouchableOpacity key={x.id} onPress={() => setTopic(x.id)} style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: '#17172a', borderRadius: 10, padding: 12, marginBottom: 6 }}>
                      <Text style={{ fontSize: 20, width: 32 }}>{x.icon}</Text>
                      <View style={{ flex: 1 }}>
                        <Text style={{ color: '#fff', fontSize: 15, fontWeight: '600' }}>{x.title}</Text>
                        <Text style={{ color: '#9a9ab0', fontSize: 12, marginTop: 2 }} numberOfLines={1}>{x.what}</Text>
                      </View>
                      <Text style={{ color: '#666', fontSize: 18 }}>›</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              );
            })}
            {!list.length ? <Text style={{ color: '#888', marginTop: 20, textAlign: 'center' }}>Nothing found. Try another word.</Text> : null}
            <View style={{ height: 30 }} />
          </ScrollView>
        )}
      </View>
    </Modal>
  );
};
