// KV_TUTORIAL - practice mode. When active, every money function in the wallet returns a
// simulated success instead of touching the network: send, agreement funding, settle, refund,
// inscribe. Users learn the full flow with practice coins; nothing is signed onto any chain.
// Real mode is one toggle away on the Dashboard ("Go Real").
export const kvSetMode = (m: 'tutorial' | 'real'): void => { (globalThis as any).__kvMode = m; };
export const kvIsTutorial = (): boolean => (globalThis as any).__kvMode === 'tutorial';

export const TUTORIAL_KAS = 1000; // practice balance shown on the Dashboard

export function kvFakeTxid(): string {
  let h = '';
  for (let i = 0; i < 12; i++) h += '0123456789abcdef'[Math.floor(Math.random() * 16)];
  return 'TUTORIAL' + h; // unmistakable in any history view; never a real txid
}

// One simulated broadcast: short delay so the UI feels real, then success.
export async function kvTutorialTx(): Promise<{ success: true; txId: string; explorerUrl: string }> {
  await new Promise((r) => setTimeout(r, 900));
  const txId = kvFakeTxid();
  return { success: true, txId, explorerUrl: '' };
}

// ---------------------------------------------------------------------------
// KV_PRACTICE: a pretend wallet for Tutorial mode - its own balance and history, so
// practice sends/receives show up like real ones. Lives in memory; resets when the app restarts.
// ---------------------------------------------------------------------------
export interface KvPracticeTx { id: string; type: 'send' | 'receive'; kas: number; who: string; t: number; note?: string }
const _g: any = globalThis as any;
export function kvPracticeState(): { bal: number; txs: KvPracticeTx[] } {
  if (!_g.__kvPractice) _g.__kvPractice = { bal: TUTORIAL_KAS, txs: [] };
  return _g.__kvPractice;
}
export const kvPracticeBalance = (): number => kvPracticeState().bal;
export function kvPracticeRecord(type: 'send' | 'receive', kas: number, who: string, note?: string): KvPracticeTx {
  const st = kvPracticeState();
  const tx: KvPracticeTx = { id: kvFakeTxid(), type, kas: Math.max(0, Number(kas) || 0), who, t: Date.now(), note };
  st.bal = Math.max(0, st.bal + (type === 'receive' ? tx.kas : -tx.kas));
  st.txs.unshift(tx);
  try { (_g.__kvPracticeListeners || []).forEach((f: any) => f()); } catch {}
  return tx;
}
export function kvPracticeReset(): void { _g.__kvPractice = { bal: TUTORIAL_KAS, txs: [] }; }

/** The pretend neighbors you practice with. */
export const KV_PRACTICE_NEIGHBORS = ['Mama Ade', 'Kofi the Baker', 'Grace at the Laundry', 'Uncle Joe'];

/** A valid-format practice address for "Kofi" - only ever used in Tutorial mode. */
export function kvPracticeAddress(network = 'mainnet'): string {
  try {
    const { sha256 } = require('@noble/hashes/sha256');
    const x = sha256(new TextEncoder().encode('KV_PRACTICE_NEIGHBOR_KOFI'));
    return require('./wallet_registration_v2').kaspaAddressFromXOnly(x, network.includes('test') ? 'kaspatest' : 'kaspa');
  } catch { return ''; }
}

/** Simulate a neighbor paying you after a short wait. */
export async function kvPracticeIncoming(kas?: number): Promise<KvPracticeTx> {
  await new Promise((r) => setTimeout(r, 2500));
  const who = KV_PRACTICE_NEIGHBORS[Math.floor(Math.random() * KV_PRACTICE_NEIGHBORS.length)];
  return kvPracticeRecord('receive', kas || [5, 12, 25, 40][Math.floor(Math.random() * 4)], who, 'practice payment');
}
