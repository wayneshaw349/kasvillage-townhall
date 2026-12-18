// KV_PORTRAIT_DEFAULT: this binary was built with orientation "default"; pin the app back to portrait at startup.
try { const _SO = require('expo-screen-orientation'); _SO.lockAsync(_SO.OrientationLock.PORTRAIT_UP).catch(() => {}); } catch {}
// Polyfill crypto.getRandomValues for Hermes (React Native)
// Must run BEFORE @noble/curves is imported anywhere
import * as ExpoCrypto from 'expo-crypto';
if (typeof globalThis.crypto === 'undefined') {
  (globalThis as any).crypto = {} as Crypto;
}
if (typeof globalThis.crypto.getRandomValues === 'undefined') {
  (globalThis.crypto as any).getRandomValues = (buffer: Uint8Array) => {
    const bytes = ExpoCrypto.getRandomBytes(buffer.length);
    buffer.set(bytes);
    return buffer;
  };
}

// KV_FRIENDLY_ERRORS: plain words on raw error alerts (originals kept as Details)
try { require('../kv_friendly_errors').kvInstallFriendlyAlerts(); } catch {}
try { require('../kv_my_relay').kvInstallRelayRewrite(); } catch {}
try { require('../kv_haptics').kvInstallAlertBuzz(); } catch {} // KV_HAPTIC_ALERTS // KV_MY_RELAY: use your own relay if you set one

// Use require() so polyfill runs BEFORE these modules initialize
const { registerRootComponent } = require('expo');
const { AppNavigator } = require('../AppNaviagator');

registerRootComponent(AppNavigator);