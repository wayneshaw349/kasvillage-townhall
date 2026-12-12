// kv_friendly_errors.ts - KV_FRIENDLY_ERRORS: plain words for raw errors.
//
// Installed once at startup. Every Alert.alert message is checked against a short
// list of raw error signatures (node rejections, network failures, script errors).
// On a match the alert gets one plain sentence saying what happened and what to do,
// and the original text is kept underneath as "Details" so nothing is hidden.
// Messages that match nothing are shown exactly as before. Nothing here changes
// what the app does - only the words in the alert.

type Rule = { re: RegExp; say: string };

export const KV_ERROR_RULES: Rule[] = [
  { re: /false stack entry|script (?:failed|error)|signature (?:is )?invalid|invalid signature|failed to verify/i,
    say: 'The network rejected a signature, so nothing moved. Usually the wrong deal or step was used: open the deal with Resume Agreement and try again.' },
  { re: /already spent|double[- ]?spend|is already in the mempool|already accepted/i,
    say: 'Those coins were already used, possibly by an earlier attempt that went through. Refresh your balance before trying again.' },
  { re: /\borphan\b/i,
    say: "The network hasn't seen the coins this uses yet. Wait a few seconds and try again." },
  { re: /storage mass|mass (?:of|exceeds|too)|exceeds (?:the )?(?:maximum )?(?:standard )?mass/i,
    say: 'This is too big for one transaction (too many small coins, or a very small output). Try a different amount, or send yourself a payment first to merge your coins.' },
  { re: /fee (?:is )?(?:too low|less than|below)|minimum (?:relay )?fee|insufficient fee/i,
    say: "The fee was below the network's minimum. Try again." },
  { re: /^No UTXOs available$|insufficient funds|Insufficient FROST balance|Single UTXO insufficient/i,
    say: 'Not enough available KAS for this. Some may be locked in a deal or a savings slip.' },
  { re: /^Amount too small/i,
    say: 'That amount is too small to send on Kaspa.' },
  { re: /not indexed yet|not in a block yet/i,
    say: 'The network is still processing this. Try again in a minute.' },
  { re: /Network request failed|fetch failed|FetchRequestCanceledException|Fetch request has been canceled|ETIMEDOUT|ECONNRESET|ECONNREFUSED|socket hang up|Arweave timeout|request timed out/i,
    say: "Couldn't reach the network. Check your connection and try again." },
  { re: /^Wallet not ready$/i,
    say: 'Your wallet is still loading. Wait a moment and try again.' },
];

/** Plain sentence + the original as details; unchanged when nothing matches. */
export function kvFriendlyError(msg: any): any {
  if (typeof msg !== 'string' || !msg) return msg;
  if (msg.indexOf('\n\nDetails: ') >= 0) return msg; // already translated
  for (const r of KV_ERROR_RULES) {
    if (r.re.test(msg)) return r.say + '\n\nDetails: ' + (msg.length > 400 ? msg.slice(0, 400) + '…' : msg);
  }
  return msg;
}

let _installed = false;
/** Wrap Alert.alert once. Titles, buttons and options pass through untouched. */
export function kvInstallFriendlyAlerts(): void {
  if (_installed) return;
  try {
    const RN = require('react-native');
    const A = RN && RN.Alert;
    if (!A || typeof A.alert !== 'function') return;
    const orig = A.alert.bind(A);
    A.alert = (title: any, message?: any, buttons?: any, options?: any) => {
      let m = message;
      try { m = kvFriendlyError(message); } catch {}
      return orig(title, m, buttons, options);
    };
    _installed = true;
  } catch {}
}
