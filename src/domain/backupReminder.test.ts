import { describe, expect, it } from 'vitest';
import { backupAgeText, backupReminderDue, type BackupReminderInput } from './backupReminder';

const DAY = 86_400_000;
const now = Date.UTC(2026, 11, 24);
const base: BackupReminderInput = { lastAt: now - 31 * DAY, firstSeenAt: now - 400 * DAY, now, automatic: false, hasData: true, enabled: true };

describe('backup reminder', () => {
  it('due after 30 days without a backup', () => {
    expect(backupReminderDue(base)).toBe(true);
    expect(backupReminderDue({ ...base, lastAt: now - 29 * DAY })).toBe(false);
    expect(backupReminderDue({ ...base, lastAt: now - 30 * DAY })).toBe(true);
  });
  it('never backed up: counts from the first time this device looked', () => {
    expect(backupReminderDue({ ...base, lastAt: null, firstSeenAt: now - 2 * DAY })).toBe(false);
    expect(backupReminderDue({ ...base, lastAt: null, firstSeenAt: now - 30 * DAY })).toBe(true);
  });
  it('off, automatic backups, or nothing to back up', () => {
    expect(backupReminderDue({ ...base, enabled: false })).toBe(false);
    expect(backupReminderDue({ ...base, automatic: true })).toBe(false);
    expect(backupReminderDue({ ...base, hasData: false })).toBe(false);
  });
  it('age in words', () => {
    expect(backupAgeText(null, now)).toMatch(/haven't/);
    expect(backupAgeText(now - 1000, now)).toBe('Your last backup was today.');
    expect(backupAgeText(now - DAY - 5, now)).toBe('Your last backup was yesterday.');
    expect(backupAgeText(now - 41 * DAY, now)).toBe('Your last backup was 41 days ago.');
  });
});
