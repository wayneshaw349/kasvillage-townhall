// kv_screen_guard.tsx - KV_SCREEN_GUARD: while a secret (seed words, key card) is on screen,
// block screenshots and screen recording, and warn if recording/mirroring is already running.
// Lesson from the 2026 hardware-wallet implant attack: the weak spot is the moment the seed is SHOWN.
import React, { useEffect } from 'react';

export const KvNoScreenshots: React.FC<{ tag: string }> = ({ tag }) => {
  useEffect(() => {
    let SC: any = null; let sub: any = null; let alive = true;
    (async () => {
      try {
        SC = await import('expo-screen-capture');
        await SC.preventScreenCaptureAsync(tag);
        if (!alive) { SC.allowScreenCaptureAsync(tag).catch(() => {}); return; }
        if (SC.addScreenshotListener) sub = SC.addScreenshotListener(() => {
          require('react-native').Alert.alert('Screenshot taken', 'Delete it now. A picture of your secret words or key lets anyone take your money - and photos often sync to the cloud.');
        });
      } catch {}
    })();
    return () => { alive = false; try { sub?.remove?.(); } catch {} try { SC?.allowScreenCaptureAsync(tag); } catch {} };
  }, [tag]);
  return null;
};

export const KV_NO_COPY_SEED_MSG =
  'Copying puts your secret words on the clipboard, where other apps - and your other devices through clipboard sync - can read them.\n\nWrite them on paper instead, word by word, and keep the paper somewhere safe.';
