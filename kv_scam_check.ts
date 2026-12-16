// kv_scam_check.ts - KV_SCAM_CHECK: plain warnings for text that came from someone else
// (deal descriptions, store listings, pasted messages). Never blocks - only warns.
export type KvScamFlag = { level: 'red' | 'amber'; why: string };

const RULES: Array<{ re: RegExp; level: 'red' | 'amber'; why: string }> = [
  { re: /\b(seed|recovery|secret)\s*(words?|phrase)|\bmnemonic\b|\b(12|24)\s*words\b/i, level: 'red', why: 'Asks about seed words. Nobody honest ever needs your seed words - not KasVillage, not support, not a buyer.' },
  { re: /\bprivate\s*key\b|\bkey\s*card|\bbackup\s*card|\bqr\s*backup/i, level: 'red', why: 'Mentions your private key or backup cards. Never share them or scan someone else\'s.' },
  { re: /\b(verify|validate|sync|unlock|restore)\s+(your\s+)?(wallet|account)\b|\bwallet\s+(suspended|locked|compromised)\b/i, level: 'red', why: '"Verify your wallet" is a classic scam. KasVillage never asks you to verify, sync or unlock your wallet.' },
  { re: /\b(support|admin|moderator|official)\s*(team|staff|desk)?\b.*\b(kasvillage|kaspa|ledger)\b|\b(kasvillage|kaspa)\s*(support|team|admin)\b/i, level: 'amber', why: 'Claims to be KasVillage or Kaspa support. There is no support team that contacts you.' },
  { re: /\b(double|2x|triple|3x)\s*(your)?\s*(kas|money|coins|crypto)\b|\bgiveaway\b|\bairdrop\b|\bguaranteed\s*(return|profit)/i, level: 'red', why: 'Promises free or doubled coins. Send-to-receive "giveaways" are always scams.' },
  { re: /\b(urgent|immediately|right now|within\s+\d+\s*(min|minutes|hours?))\b|\bact\s+fast\b|\blast\s+chance\b/i, level: 'amber', why: 'Rushes you. Scammers use pressure so you skip checks - slow down.' },
  { re: /\b(pay|send)\b[^.]{0,40}\b(outside|off)\s*(the\s*)?(app|agreement)|\b(gift\s*card|zelle|cash\s*app|venmo|wire\s*transfer|western\s*union)\b/i, level: 'red', why: 'Wants payment outside the agreement (gift cards, cash apps, wires). Those cannot be protected or refunded.' },
  { re: /https?:\/\/|www\.|\b[a-z0-9-]+\.(xyz|top|click|live|io|app|link|site|online)\b/i, level: 'amber', why: 'Contains a web link. Do not enter keys or seed words on any site someone sends you.' },
  { re: /\b(t\.me|telegram|whatsapp|signal)\b/i, level: 'amber', why: 'Asks to move the chat to another app, where scams are harder to report.' },
];

export function kvScamFlags(text: string): KvScamFlag[] {
  const t = String(text || '');
  if (t.length < 4) return [];
  const out: KvScamFlag[] = [];
  for (const r of RULES) if (r.re.test(t) && !out.some((o) => o.why === r.why)) out.push({ level: r.level, why: r.why });
  return out.sort((a, b) => (a.level === b.level ? 0 : a.level === 'red' ? -1 : 1));
}

/** One block of text for an Alert, or '' when nothing looks wrong. */
export function kvScamWarningText(text: string): string {
  const f = kvScamFlags(text);
  if (!f.length) return '';
  return '⚠ SCAM WARNING\n' + f.map((x) => (x.level === 'red' ? '🔴 ' : '🟠 ') + x.why).join('\n') + '\n\n';
}
