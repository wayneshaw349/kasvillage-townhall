// _test_scam_check.ts - KV_SCAM_CHECK
const { kvScamFlags, kvScamWarningText } = require('./kv_scam_check');
let pass = 0, fail = 0; const ok = (c: boolean, m: string) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };
const red = (t: string) => kvScamFlags(t).some((f: any) => f.level === 'red');
ok(red('Please send your 12 words so support can verify'), 'seed words');
ok(red('KasVillage support: verify your wallet now'), 'verify wallet');
ok(red('Giveaway! send 100 KAS get 200 back'), 'giveaway');
ok(red('pay me with a gift card instead'), 'gift card');
ok(kvScamFlags('URGENT reply within 10 minutes').length > 0, 'pressure');
ok(kvScamFlags('check this https://kaspa-claim.xyz').length > 0, 'link');
ok(kvScamFlags('Blue hat, size M, worn twice').length === 0, 'normal item: no warning');
ok(kvScamFlags('Used iPhone 13, 128GB, serial on box').length === 0, 'normal item 2: no warning');
ok(kvScamWarningText('nice watch') === '', 'empty text when clean');
console.log('scam check: ' + pass + ' passed, ' + fail + ' failed'); if (fail) process.exit(1);
