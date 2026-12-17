// _test_deal_share.ts - KV_DEAL_SHARE link round-trip + colour kinds
const Module = require('module'); const orig = Module._load;
Module._load = function (r: string, ...a: any[]) { if (/^(react-native|react-native-qrcode-svg|expo-)/.test(r)) return new Proxy({}, { get: () => () => null }); return orig.call(this, r, ...a); };
const S = require('./kv_deal_share');
const { kvTitled } = { kvTitled: (k: string, id: string, p: string) => '📋 KasVillage deal ' + id + ' · ' + ({ templates: "🟧 Seller's safety net", kill: "🟪 Seller's cancel ticket (kill tx)", proposal: "Buyer's proposal" } as any)[k] + ' → x\n' + p };
let pass = 0, fail = 0; const ok = (c: boolean, m: string) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };
const prop = kvTitled('proposal', 'AGR_1', 'KV|AGR_1|kaspa:qq…|kaspa:qp…|100|50|mainnet|02ab|1234|Blue hat – size M ü|sig');
const back = S.kvDealFromLink(S.kvDealLink(prop));
ok(back === prop, 'link round-trips exactly (incl. emoji and accents)');
ok(S.kvDealKind(prop) === 'proposal', 'proposal kind');
ok(S.kvDealKind(kvTitled('templates', 'A', 'KV-STEP-2-TEMPLATES|A\nxx')) === 'templates', 'amber kind');
ok(S.kvDealKind(kvTitled('kill', 'A', '{"txBody":1}')) === 'kill', 'purple kind');
ok(S.kvIsDealText(prop) && !S.kvIsDealText('hello'), 'deal text detection');
ok(S.kvDealFromLink('https://evil.example/deal?d=abc') === null, 'only kasvillage:// links');
console.log('deal share: ' + pass + ' passed, ' + fail + ' failed'); if (fail) process.exit(1);
