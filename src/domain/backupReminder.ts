/**
 * The backup reminder: a gentle note in the bell when no backup file was downloaded in a while.
 * Not shown where backups happen by themselves (the desktop app's database, a data folder), nor
 * before there is anything worth backing up.
 */
export const BACKUP_EVERY_DAYS = 30;
const DAY = 86_400_000;

export interface BackupReminderInput {
  /** When a backup file was last downloaded on this device (ms), if ever. */
  lastAt: number | null;
  /** When this device first looked (ms): a fresh install isn't nagged on day one. */
  firstSeenAt: number;
  now: number;
  /** Backups happen on their own here. */
  automatic: boolean;
  hasData: boolean;
  enabled: boolean;
  days?: number;
}

export function backupReminderDue(i: BackupReminderInput): boolean {
  if (!i.enabled || i.automatic || !i.hasData) return false;
  const since = i.lastAt ?? i.firstSeenAt;
  return i.now - since >= (i.days ?? BACKUP_EVERY_DAYS) * DAY;
}

/** "Your last backup was 41 days ago." / "You haven't downloaded a backup yet." */
export function backupAgeText(lastAt: number | null, now: number): string {
  if (lastAt === null) return "You haven't downloaded a backup on this device yet.";
  const d = Math.floor((now - lastAt) / DAY);
  return `Your last backup was ${d === 0 ? 'today' : d === 1 ? 'yesterday' : `${d} days ago`}.`;
}
