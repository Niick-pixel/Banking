/**
 * Backup file downloads, remembered on this device, and the reminder in the bell when it's been a while.
 * The download is the same complete file as Settings → Data & sync → Backup file.
 */
import { useSyncExternalStore } from 'react';
import { backupFileText } from '../sync/backup';
import { saveFile } from '../export/download';
import { isTauri } from '../sync/backends';
import { useSync } from '../sync';
import { getMirror } from '../db/native';
import { todayISO } from '../lib/dates';
import { backupReminderDue } from '../domain/backupReminder';
import { readPersisted, writePersisted } from './persist';
import { usePref } from './prefs';
import { useLedger } from './data';

const LAST = 'backup.lastAt';
const FIRST = 'backup.firstSeen';
const listeners = new Set<() => void>();
const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };

export function recordBackup(at = Date.now()) { writePersisted(LAST, at); for (const f of listeners) f(); }
export const lastBackupAt = () => readPersisted<number | null>(LAST, null);

/** Download the backup file (a normal download in the browser and on the phone) and remember when. */
export async function downloadBackup(): Promise<string> {
  const name = await saveFile(`NorthstarEconomy_backup_${todayISO()}.aufwind`, await backupFileText(), 'application/json');
  recordBackup();
  return name;
}

export function useLastBackup(): number | null {
  return useSyncExternalStore(subscribe, lastBackupAt, () => null);
}

/** True when the bell should suggest a backup. */
export function useBackupDue(): boolean {
  const lastAt = useLastBackup();
  const [enabled] = usePref('backupReminder');
  const { engine } = useSync();
  const l = useLedger();
  let first = readPersisted<number | null>(FIRST, null);
  if (first === null) { first = Date.now(); writePersisted(FIRST, first); }
  // The desktop app backs its database up every day, and a data folder keeps daily backups.
  const automatic = !!engine || (isTauri() && !!getMirror());
  return backupReminderDue({ lastAt, firstSeenAt: first, now: Date.now(), automatic, hasData: l.transactions.length > 0, enabled });
}
