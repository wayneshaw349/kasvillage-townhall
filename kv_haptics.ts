// KV_HAPTICS: phone buzz on the moments that matter. Uses React Native's built-in
// Vibration (in today's dev builds already - iOS gives a fixed-length buzz).
// When a build ships expo-haptics, it is picked up automatically for soft Taptic taps.
import { Vibration } from 'react-native';

let H: any = null;
try { H = require('expo-haptics'); if (!H || !H.notificationAsync) H = null; } catch { H = null; }

export function kvBuzz(kind: 'tap' | 'ok' | 'done' | 'error' = 'tap'): void {
  try {
    if (H) {
      if (kind === 'done' || kind === 'ok') H.notificationAsync(H.NotificationFeedbackType.Success);
      else if (kind === 'error') H.notificationAsync(H.NotificationFeedbackType.Error);
      else H.impactAsync(H.ImpactFeedbackStyle.Light);
      return;
    }
    if (kind === 'done') Vibration.vibrate([0, 300, 180, 300]);
    else if (kind === 'error') Vibration.vibrate([0, 450, 220, 450, 220, 450]);
    else Vibration.vibrate(120);
  } catch {}
}

// KV_HAPTIC_ALERTS: buzz on success / error pop-ups app-wide, by title only.
// Lets money screens give feedback without touching their code.
const _KV_ERR = /error|failed|invalid|not found|denied|locked|wrong|too low|insufficient/i;
const _KV_OK = /released|accepted|sent|success|complete!|passport|received|verified|stamped|✅|🎉/i;
export function kvInstallAlertBuzz(): void {
  try {
    const RN = require('react-native');
    const A = RN.Alert; if (!A || (A as any).__kvBuzz) return;
    const orig = A.alert.bind(A);
    A.alert = (title: any, ...rest: any[]) => {
      try { const t = String(title || ''); if (_KV_ERR.test(t)) kvBuzz('error'); else if (_KV_OK.test(t)) kvBuzz('done'); } catch {}
      return orig(title, ...rest);
    };
    (A as any).__kvBuzz = true;
  } catch {}
}
