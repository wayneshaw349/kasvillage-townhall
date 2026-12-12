// kv_practice_scenes.ts - KV_PRACTICE_SCENES: guided make-believe for Tutorial mode.
// A pretend neighbor answers each step, so one person can walk a whole IOU or deal alone.
// Pop-ups only - no keys, no signing, no network. Money moves only in the practice wallet.

import { Alert } from 'react-native';

type Step = { title: string; body: string; button: string; run?: () => void };

/** Show steps one after another; each waits for the user's tap. */
function play(steps: Step[], i = 0): void {
  const st = steps[i]; if (!st) return;
  Alert.alert(st.title, st.body, [
    { text: 'Stop', style: 'cancel' },
    { text: st.button, onPress: () => { try { st.run && st.run(); } catch {} setTimeout(() => play(steps, i + 1), 400); } },
  ]);
}
const T = () => require('./kv_tutorial');

export function kvPracticeIouOwe(): void {
  play([
    { title: '🎓 IOU practice 1/4', body: 'Kofi the Baker gave you bread today. You will pay him 5 KAS on Friday.\n\nYou write an IOU: "I owe Kofi 5 KAS". Your phone sets 5 KAS aside so you can\'t spend it by accident - nothing is sent yet.', button: 'Write the IOU' },
    { title: '✍️ IOU written (2/4)', body: 'Your phone signed the IOU and made a message for Kofi. In real life you copy it and paste it into your DM with him.\n\n5 KAS is now "Set aside for IOUs".', button: 'Send it to Kofi' },
    { title: '✅ Kofi accepted (3/4)', body: 'Kofi pasted your IOU, his phone checked your signature, and he tapped Accept. His acceptance message came back in your DM.\n\nIn real life you paste it into "Paste a message". Now you can Pay & Settle.', button: 'Pay & Settle' },
    { title: '💸 Paid - IOU closed (4/4)', body: 'You paid Kofi 5 KAS. The IOU is closed and the set-aside coins were used to pay it.\n\nCheck your practice balance and History.', button: 'Done', run: () => T().kvPracticeRecord('send', 5, 'Kofi the Baker', 'IOU paid') },
  ]);
}

export function kvPracticeIouOwed(): void {
  play([
    { title: '🎓 IOU practice: someone owes you (1/3)', body: 'Mama Ade borrowed 20 KAS for market stock. She sends you an IOU message in your DM.\n\nYou paste it into "Paste a message" and tap Check.', button: 'Check her IOU' },
    { title: '✓ Signature checks out (2/3)', body: '"Mama Ade promises to pay you 20 KAS".\n\nThe check proves the IOU really came from her key. Tap Accept - your phone sends her an acceptance. No money moves yet.', button: 'Accept' },
    { title: '💰 She paid you (3/3)', body: 'Mama Ade tapped Pay & Settle. 20 KAS arrived. Tap "Got paid / remove" on the IOU in real life.', button: 'Done', run: () => T().kvPracticeRecord('receive', 20, 'Mama Ade', 'IOU repaid') },
  ]);
}

export function kvPracticeDeal(): void {
  play([
    { title: '🎓 Deal practice: buy a bike (1/7)', body: 'Kofi sells a bike for 50 KAS. You don\'t know him well, so you use a safe deal: the money sits in an agreement that needs BOTH of you to release it.\n\nTip: check his record first in Phone Proof.', button: 'Create the deal' },
    { title: '📋 Step 1 · Proposal', body: 'You fill in "Bike", 50 KAS and his public key, and send the proposal in your DM. Every message the app gives you has a title like "Step 1 of 7" so nobody pastes it in the wrong box.', button: 'Send proposal' },
    { title: '🟧 Step 2 · Safety net', body: 'Kofi accepts and sends back his 🟧 safety net: his refund and cancel templates. It lets him take back his own deposit if you never pay - it can\'t pay anyone else. You paste it in the box with the 🟧 mark.', button: 'Paste the safety net' },
    { title: '🟩 Step 3 · Your approval', body: 'Your phone signs the safety net and gives you a 🟩 approval to send back. Sending it moves no money.', button: 'Send approval' },
    { title: '🔒 Step 4-5 · Both pay in', body: 'Kofi locks his 10 KAS deposit. His 🟪 cancel ticket arrives - it cancels his early refund once you pay. Then you lock the 50 KAS price.\n\nNow the agreement holds 60 KAS and neither of you can take it alone.', button: 'Lock my 50 KAS', run: () => T().kvPracticeRecord('send', 50, 'Bike agreement', 'deal deposit') },
    { title: '🚲 Step 6 · You get the bike', body: 'You meet, the bike is good. You both approve the 🟦 release.', button: 'Approve release' },
    { title: '✅ Step 7 · Deal finished', body: 'The agreement paid Kofi 50 KAS plus his 10 KAS deposit back. Both your records now show one more finished deal - and that is what Phone Proof shows other people.\n\nIf the bike had been bad, you would not approve, and the money stays locked - a deal left that way counts as "unresolved" on BOTH records.', button: 'Done' },
  ]);
}
