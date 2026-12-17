// kv_backup_gate.ts - KV_BACKUP_GATE: "back up later, but not too late".
// You can receive and look around first. Before a deal (or once you hold a real amount) we ask for the backup.
import { Alert } from 'react-native';
export const KV_BACKUP_NUDGE_KAS = 25;

export async function kvIsBackedUp(): Promise<boolean> {
  try { return !!(await require('./kv_first_run').kvFirstRunState()).backup; } catch { return true; } // never block on an error
}

/** Resolves true to go ahead, false to stop. */
export async function kvBackupGate(action: string): Promise<boolean> {
  if (await kvIsBackedUp()) return true;
  return new Promise((resolve) => {
    Alert.alert('Back up first', 'Before you ' + action + ', make your QR backup cards. If this phone is lost or broken without them, the money in the deal is lost too.\n\nIt takes about 2 minutes: Profile → Backup & savings → QR backup cards.',
      [{ text: 'Not now', style: 'cancel', onPress: () => resolve(false) },
       { text: 'I already did it', onPress: async () => { try { await require('@react-native-async-storage/async-storage').default.setItem('kv_first_run_backup_done', '1'); } catch {} resolve(true); } }]);
  });
}
