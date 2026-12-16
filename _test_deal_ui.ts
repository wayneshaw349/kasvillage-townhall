// KV_DEAL_UI unit test - titles must be invisible to every existing reader, and
// the receipt must say what the payout code actually does.
// run: npx -y tsx _test_deal_ui.ts
const Module = require('module');
const _orig = Module._resolveFilename;
Module._resolveFilename = function (request: string, ...args: any[]) {
  if (request === 'react-native' || request === 'expo-secure-store' || request === 'expo-crypto') return _orig.call(this, './_test_stubs/' + (request === 'react-native' ? 'react-native' : request) + '.js', ...args);
  if (/^expo-|^@react-native-async-storage/.test(request)) return _orig.call(this, './_test_stubs/generic.js', ...args);
  return _orig.call(this, request, ...args);
};
const UI = require('./kv_deal_ui');
const C = require('./canonical_agreement_steps');

let pass = 0, fail = 0;
const ok = (n: string, c: boolean, x = '') => { if (c) { pass++; console.log('  ok  ' + n); } else { fail++; console.log('  FAIL ' + n + (x ? ' - ' + x : '')); } };

// The app's own readers, copied verbatim from NeighborAgreement.tsx (they are not exported).
function stripKvHeaderOld(raw: string): string { const t = (raw || '').trim(); if (t.startsWith('KV-STEP-')) { const nl = t.indexOf('\n'); return nl >= 0 ? t.slice(nl + 1).trim() : ''; } return t; }
function stripKvHeaderNew(raw: string): string { const t = UI.kvDropTitle(raw || '').trim(); if (t.startsWith('KV-STEP-')) { const nl = t.indexOf('\n'); return nl >= 0 ? t.slice(nl + 1).trim() : ''; } return t; }
function bannerRoute(txt: string): { kind: string; agr: string; body: string } | null {
  const _rt = txt.trim();
  if (!_rt.startsWith('KV-STEP-')) return null;
  const _rnl = _rt.indexOf('\n'); const _rhdr = _rnl >= 0 ? _rt.slice(0, _rnl) : _rt; const _rbody = _rnl >= 0 ? _rt.slice(_rnl + 1).trim() : '';
  const _rm = _rhdr.match(/^KV-STEP-(\d+)-([A-Z]+)\|(.+)$/);
  return _rm && _rbody ? { kind: _rm[2], agr: _rm[3].trim(), body: _rbody } : null;
}

(() => {
  const agr = 'AGR_db650e178ec6';
  const b64 = 'eyJ2IjoyLCJ1IjpbeyJ0IjoiYWJjIn1dfQ==';
  const samples: Array<[string, any, string]> = [
    ['templates', 'templates', 'KV-STEP-2-TEMPLATES|' + agr + '\nKasVillage refund+kill templates. In Neighbor Agreement, paste ALL of this into the box titled "Paste seller refund template" (amber), co-sign, and send your signature back.\n\n' + b64 + '|' + b64],
    ['cosig', 'cosig', 'KV-STEP-3-COSIG|' + agr + '\n' + b64 + '|' + b64],
    ['template', 'template', 'KV-STEP-6-TEMPLATE|' + agr + '|STATSIG:' + 'ab'.repeat(60) + '\n' + b64],
    ['response', 'response', 'KV-STEP-6-RESPONSE|' + agr + '\n' + b64],
  ];
  console.log('1. headered payloads: titled == untitled for every reader');
  for (const [name, kind, raw] of samples) {
    const titled = UI.kvTitled(kind, agr, raw);
    ok(name + ': title is the first line and plain English', titled.split('\n')[0].startsWith('📋 KasVillage deal ' + agr) && /Step \d of 7/.test(titled.split('\n')[0]));
    ok(name + ': stripKvHeader gives the identical body', stripKvHeaderNew(titled) === stripKvHeaderOld(raw));
    const a = bannerRoute(UI.kvDropTitle(titled)), b = bannerRoute(raw);
    ok(name + ': banner router routes it identically', !!a && !!b && JSON.stringify(a) === JSON.stringify(b));
    ok(name + ': WITHOUT the strip the router would have rejected it (why the strip exists)', bannerRoute(titled) === null);
  }

  console.log('2. unheadered payloads');
  const kill = JSON.stringify({ transaction: { version: 0, inputs: [], outputs: [] }, allowOrphan: false });
  const tk = UI.kvTitled('kill', agr, kill);
  ok('kill tx: dropped title -> JSON.parse works and is identical', JSON.stringify(JSON.parse(UI.kvDropTitle(tk).trim())) === JSON.stringify(JSON.parse(kill)));
  const rel = 'AGR: ' + agr + '\nR: ' + 'cd'.repeat(33) + '\nSIG: ' + 'ef'.repeat(64) + '\nSeller: press Check for Release';
  ok('release key: identical after drop', UI.kvDropTitle(UI.kvTitled('releasekey', agr, rel)) === rel);
  const prop = 'KasVillage agreement proposal. Open Neighbor Agreement and paste ALL of this into the box titled "Paste Buyer Proposal" (blue).\n\nKV|' + agr + '|kaspa:qa|kaspa:qb|100|10|mainnet|R|CODE|desc';
  const tp = UI.kvTitled('proposal', agr, '') + prop;
  ok('proposal: the KV| line is still found the way the app finds it', UI.kvDropTitle(tp).substring(UI.kvDropTitle(tp).indexOf('KV|')).split('\n')[0] === prop.substring(prop.indexOf('KV|')).split('\n')[0]);

  console.log('3. the strip never changes anything else');
  for (const t of ['', 'hello', 'KV-STEP-3-COSIG|x\nbody', '  📎 not ours\nabc', 'line1\n📋 KasVillage deal in the middle\nline3', kill]) ok('untouched: ' + JSON.stringify(t.slice(0, 24)), UI.kvDropTitle(t) === t);
  ok('blank lines around the title are dropped too', UI.kvDropTitle('\n📋 KasVillage deal X · Step 2 of 7 · y → z\n\nPAYLOAD') === 'PAYLOAD');
  ok('two stacked titles (pasted twice) both dropped', UI.kvDropTitle(UI.kvTitled('cosig', agr, UI.kvTitled('cosig', agr, 'BODY'))) === 'BODY');
  ok('Windows line endings survive', stripKvHeaderNew(UI.kvTitled('cosig', agr, 'KV-STEP-3-COSIG|' + agr + '\r\nBODY')) === 'BODY');

  console.log('4. receipt says what the payout code does');
  const tr = UI.kvReceiptLines({ role: 'buyer', type: 'trade', priceKas: 50, depositKas: 10, timeoutMinutes: 5 });
  const net = 6_000_000_000n - 5000n;
  const rel2 = C.computeReleaseOutputs('release', 6_000_000_000n, 5000n, 5_000_000_000n, 1_000_000_000n, 'aa'.repeat(32), 'bb'.repeat(32));
  ok('trade "deal done": seller receives payment + deposit (release pays the seller the whole lock)', tr.some((l: string) => /seller receives 60 KAS/.test(l)) && rel2.outputs.length === 1 && rel2.outputs[0].v === net.toString() && rel2.outputs[0].s.includes('bb'.repeat(32)));
  const can = C.computeReleaseOutputs('cancel', 6_000_000_000n, 5000n, 5_000_000_000n, 1_000_000_000n, 'aa'.repeat(32), 'bb'.repeat(32));
  ok('trade "called off": each gets back what they put in (cancel splits by deposit)', tr.some((l: string) => /each of you gets back what you put in/.test(l)) && can.outputs.length === 2 && BigInt(can.outputs[0].v) > BigInt(can.outputs[1].v) * 4n);
  ok('wording follows the reader: buyer sees "You pay", seller sees "The buyer pays"', tr[0].startsWith('You pay 50 KAS') && UI.kvReceiptLines({ role: 'seller', type: 'trade', priceKas: 50, depositKas: 10 })[0].startsWith('The buyer pays 50 KAS'));
  const sm = UI.kvReceiptLines({ role: 'buyer', type: 'simple', priceKas: 20, depositKas: 20, timeoutMinutes: 2880 });
  ok('collateral: each gets their own deposit back, no "seller receives"', sm.some((l: string) => /each of you gets your own deposit back/.test(l)) && !sm.some((l: string) => /seller receives/.test(l)));
  ok('timeout in friendly units', sm.some((l: string) => /after 2 days/.test(l)) && tr.some((l: string) => /after 5 minutes/.test(l)));
  const un = UI.kvReceiptLines({ role: 'seller', type: null, priceKas: 50, depositKas: 10 });
  ok('unknown type: only lines true for every deal (no payout claims)', !un.some((l: string) => /Deal done|each of you gets your own deposit back|seller receives/.test(l)) && un.some((l: string) => /Nothing moves unless you both sign/.test(l)));
  const us = UI.kvReceiptLines({ role: 'buyer', type: 'trade', priceKas: 115, depositKas: 10, usd: { usd: 100 } });
  ok('USD deal: seller gets the dollar price, extra comes back to the buyer', us.some((l: string) => /\$100\.00 in KAS/.test(l) && /extra comes back to the buyer/.test(l)));
  ok('no-fee line present', tr.some((l: string) => /takes no fee/.test(l)));

  console.log('5. tracker steps');
  ok('seven steps, last is done', UI.KV_DEAL_STEPS.length === 7 && /Done/.test(UI.KV_DEAL_STEPS[6]));

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  if (fail) process.exit(1);
})();

// KV_DEAL_SWIPE
{
  const { kvCancelBlock } = require('./kv_deal_ui');
  let p2 = 0, f2 = 0; const ok2 = (c: any, m: string) => { if (c) p2++; else { f2++; console.log('FAIL', m); } };
  ok2(kvCancelBlock({ l1Ok: true, balanceKas: 0, phase: 'proposed' }, {}) === null, 'fresh deal cancellable');
  ok2(kvCancelBlock({ l1Ok: true, balanceKas: 0, phase: 'cosigned' }, {}) === null, 'cosigned, unfunded cancellable');
  ok2(!!kvCancelBlock({ l1Ok: false, balanceKas: 0, phase: 'proposed' }, {}), 'offline blocked');
  ok2(!!kvCancelBlock({ l1Ok: true, balanceKas: 5, phase: 'proposed' }, {}), 'money in escrow blocked');
  ok2(!!kvCancelBlock({ l1Ok: true, balanceKas: 0, phase: 'seller_funded' }, {}), 'funding phase blocked');
  ok2(!!kvCancelBlock({ l1Ok: true, balanceKas: 0, phase: 'agreed' }, { escrowTxId: 'ab' }), 'sent tx blocked');
  console.log(`deal swipe: ${p2} passed, ${f2} failed`); if (f2) process.exit(1);
}

// KV_KILL_DONE: an emptied deal whose cancel ticket was sent may be cleared; one with money may not
{
  const { kvCancelBlock: cb } = require('./kv_deal_ui');
  const done = cb({ l1Ok: true, balanceKas: 0, utxoCount: 0, phase: 'kill_dead' }, { killTxId: 'k1' });
  const live = cb({ l1Ok: true, balanceKas: 5, utxoCount: 1, phase: 'kill_dead' }, { killTxId: 'k1' });
  const funded = cb({ l1Ok: true, balanceKas: 0, utxoCount: 0, phase: 'seller_funded' }, { escrowTxId: 'e1' });
  console.log('kill-done clearable:', done === null ? 'PASS' : 'FAIL ' + done, '| money still in:', live ? 'PASS' : 'FAIL', '| funded w/o kill blocked:', funded ? 'PASS' : 'FAIL');
}
{
  const { kvCancelBlock: cb } = require('./kv_deal_ui');
  const nf = cb({ l1Ok: true, balanceKas: 0, utxoCount: 0, phase: 'cosigned', neverFunded: true }, { escrowTxId: 'e1' });
  console.log('never-funded clearable:', nf === null ? 'PASS' : 'FAIL ' + nf);
}
