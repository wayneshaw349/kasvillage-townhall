// _test_trust_weight.ts - KV_TRUST_WEIGHT
const { kvEffectiveDeals, kvTrustBasis } = require('./kv_trust_weight');
let pass = 0, fail = 0; const ok = (c: boolean, m: string) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };
const wash = kvEffectiveDeals(Array.from({ length: 10 }, (_, i) => ({ cp: 'buddy', kas: 5, ok: true, t: i })));
const real = kvEffectiveDeals(Array.from({ length: 10 }, (_, i) => ({ cp: 'p' + i, kas: 5, ok: true, t: i })));
ok(wash.effSuccesses < 2.01, '10 deals with one buddy count as < 2 (' + wash.effSuccesses + ')');
ok(real.effSuccesses === 10, '10 deals with 10 people count as 10');
const tiny = kvEffectiveDeals(Array.from({ length: 10 }, (_, i) => ({ cp: 'p' + i, kas: 0.01, ok: true })));
ok(tiny.effSuccesses <= 0.11, 'ten 0.01 KAS deals count almost nothing (' + tiny.effSuccesses + ')');
const bad = kvEffectiveDeals([{ cp: 'x', kas: 5, ok: false }, { cp: 'x', kas: 5, ok: false }]);
ok(bad.badDeals === 2, 'unresolved deals always count in full');
ok(real.people === 10 && wash.people === 1, 'people counted');
ok(kvTrustBasis(10, 3) === 'Based on 10 deals with 3 different people' && kvTrustBasis(1, 1) === 'Based on 1 deal with 1 different person', 'basis text');
const { trustFromStats } = require('./snail_rule');
const tw = trustFromStats({ successes: wash.effSuccesses, deadlocks: 2 }), tr = trustFromStats({ successes: real.effSuccesses, deadlocks: 2 });
ok(tw.pComplete < tr.pComplete, 'washed record scores lower than a real one');
console.log('trust weight: ' + pass + ' passed, ' + fail + ' failed'); if (fail) process.exit(1);
