// _test_tx_labels.ts - KV_TX_LABELS labeler (pure part)
const { kvLabelTx } = require('./kv_tx_labels');
let pass = 0, fail = 0; const ok = (c: any, m: string) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };
const ctx = { deals: new Map([['kaspa:deal1', { desc: 'Bike sale', agrId: 'a1' }]]), slips: new Map([['kaspa:slip1', 'gift']]), byTx: new Map([['abc', 'Identity anchor']]), hidden: new Set(['kaspa:h1']) };
const tx = (id: string, ins: string[], outs: string[], payload = '') => ({ transaction_id: id, payload, inputs: ins.map(a => ({ previous_outpoint_address: a })), outputs: outs.map(a => ({ script_public_key_address: a })) });
ok(kvLabelTx(tx('ABC', ['kaspa:me'], ['kaspa:me']), ctx, 'self')?.label === 'Identity anchor', 'anchor by txid');
ok(kvLabelTx(tx('x1', ['kaspa:h1'], ['kaspa:deal1', 'kaspa:h1']), ctx, 'send')?.label === 'Deal deposit: Bike sale', 'deal deposit');
ok(kvLabelTx(tx('x2', ['kaspa:deal1'], ['kaspa:h1']), ctx, 'receive')?.label === 'Deal payout: Bike sale', 'deal payout');
ok(kvLabelTx(tx('x3', ['kaspa:deal1'], ['kaspa:other']), ctx, 'send')?.label.startsWith('Deal released'), 'deal released');
ok(kvLabelTx(tx('x4', ['kaspa:h1'], ['kaspa:slip1']), ctx, 'send')?.label === 'Savings slip printed', 'slip printed');
ok(kvLabelTx(tx('x5', ['kaspa:slip1'], ['kaspa:h1']), ctx, 'receive')?.label === 'Savings slip redeemed', 'slip redeemed');
ok(kvLabelTx(tx('x6', ['kaspa:me'], ['kaspa:h1']), ctx, 'self')?.label === 'Moved to a hidden address', 'moved hidden');
ok(kvLabelTx(tx('x7', ['kaspa:stranger'], ['kaspa:h1']), ctx, 'receive')?.label === 'Received (hidden address)', 'recv hidden');
ok(kvLabelTx(tx('x8', ['kaspa:me'], ['kaspa:stranger']), ctx, 'send') === null, 'plain send stays plain');
ok(kvLabelTx(null, ctx, 'send') === null, 'bad tx -> null');
console.log(`tx labels: ${pass} passed, ${fail} failed`); if (fail) process.exit(1);
