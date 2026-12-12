// KV_FRIENDLY_ERRORS unit test. run: npx -y tsx _test_friendly_errors.ts
const F = require('./kv_friendly_errors');
let pass = 0, fail = 0;
const ok = (n: string, c: boolean, x = '') => { if (c) { pass++; console.log('  ok  ' + n); } else { fail++; console.log('  FAIL ' + n + (x ? ' - ' + x : '')); } };
const t = (m: string) => F.kvFriendlyError(m);
const cases: Array<[string, RegExp]> = [
  ['L1 rejected: script error: false stack entry at end of script execution', /rejected a signature/],
  ['L1 rejected: transaction 1a2b is an orphan', /hasn't seen the coins/],
  ['L1 rejected: input already spent by transaction ab12', /already used/],
  ['L1 rejected: transaction storage mass of 120000 is larger than max allowed', /too big for one transaction/],
  ['L1 rejected: fee is less than the minimum relay fee', /below the network's minimum/],
  ['No UTXOs available', /Not enough available KAS/],
  ['Amount too small: 12 sompi is below the ~600 sompi dust limit', /too small to send/],
  ['tx not indexed yet (404)', /still processing/],
  ['fetch failed: FetchRequestCanceledException: Fetch request has been canceled', /Couldn't reach the network/],
  ['TypeError: Network request failed', /Couldn't reach the network/],
  ['Wallet not ready', /still loading/],
];
for (const [raw, want] of cases) {
  const out = t(raw);
  ok(raw.slice(0, 50), want.test(out) && out.endsWith('Details: ' + raw), out);
}
console.log('untouched');
for (const m of ['Your main address is retired, so it can no longer fund public proofs (pledges, escrow). Use your new identity.', 'Sweep is on the network.', 'Copy the message from your DM first.', '', 'No spendable coins: the rest are held by a prepared agreement funding']) ok('kept: ' + m.slice(0, 40), t(m) === m);
ok('non-strings pass through', t(undefined as any) === undefined && t(42 as any) === 42);
ok('never translated twice', t(t('No UTXOs available')) === t('No UTXOs available'));
ok('long details are cut at 400 chars', t('L1 rejected: orphan ' + 'x'.repeat(1000)).length < 600);
// install wraps Alert.alert and keeps title/buttons
const Module = require('module'); const _o = Module._load; let seen: any[] = [];
const _fakeRN = { Alert: { alert: (...x: any[]) => { seen = x; } } };
Module._load = function (r: string, ...a: any[]) { if (r === 'react-native') return _fakeRN; return _o.call(this, r, ...a); };
const F2 = require('./kv_friendly_errors'); F2.kvInstallFriendlyAlerts();
const RN = require('react-native'); const btns = [{ text: 'OK' }];
RN.Alert.alert('Send failed', 'L1 rejected: orphan', btns);
ok('installed: title and buttons untouched, message translated', seen[0] === 'Send failed' && seen[2] === btns && /hasn't seen the coins/.test(seen[1]));
RN.Alert.alert('Done', 'All good');
ok('installed: ordinary messages unchanged', seen[1] === 'All good');
console.log('\n' + pass + ' passed, ' + fail + ' failed'); if (fail) process.exit(1);
