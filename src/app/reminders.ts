/**
 * Bill reminders as system notifications (Windows notification center on the
 * desktop app; browser notifications on the web, only while the app is open).
 * Each event notifies at most once.
 */
import { isTauri } from '../sync/backends';
import { localKV } from '../sync/engine';
import type { CalendarEvent } from '../domain/recurring';
import { formatMoney } from '../lib/money';

export async function notificationsAllowed(ask = false): Promise<boolean> {
  if (isTauri()) {
    const n = await import('@tauri-apps/plugin-notification');
    if (await n.isPermissionGranted()) return true;
    return ask ? (await n.requestPermission()) === 'granted' : false;
  }
  if (typeof Notification === 'undefined') return false;
  if (Notification.permission === 'granted') return true;
  return ask ? (await Notification.requestPermission()) === 'granted' : false;
}

export async function send(title: string, body: string) {
  if (isTauri()) { const n = await import('@tauri-apps/plugin-notification'); n.sendNotification({ title, body }); }
  else new Notification(title, { body, icon: `${import.meta.env.BASE_URL}icon.png` });
}

export interface PlannedReminder { key: string; fireOn: string; title: string; body: string }
const dayBefore = (iso: string) => new Date(Date.parse(`${iso}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

/**
 * The reminders for the coming week, each with the day it may be sent: a heads-up now for bills further
 * out, then the day before and on the day. The desktop engine keeps this plan and sends them itself.
 */
export function planReminders(events: CalendarEvent[], pendingCount: number, today: string, tomorrow: string): PlannedReminder[] {
  const out: PlannedReminder[] = [];
  for (const e of events) {
    if (e.status === 'posted' || e.status === 'skipped' || e.tone === 'info' || e.tone === 'income') continue;
    const body = e.amount ? formatMoney(e.amount, 'CRC') : 'Open Northstar Economy for details';
    if (e.date > tomorrow) {
      const days = Math.round((Date.parse(e.date) - Date.parse(today)) / 86_400_000);
      out.push({ key: `week|${e.date}|${e.title}`, fireOn: today, title: `In ${days} days: ${e.title}`, body });
    }
    const before = dayBefore(e.date);
    if (before >= today) out.push({ key: `${before}|${e.title}|before`, fireOn: before, title: `Tomorrow: ${e.title}`, body });
    out.push({ key: `${e.date}|${e.title}`, fireOn: e.date, title: `Today: ${e.title}`, body });
  }
  if (pendingCount > 0) out.push({ key: `${today}|pending|${pendingCount}`, fireOn: today, title: 'Northstar Economy', body: `${pendingCount} item(s) waiting for you to confirm` });
  return out;
}

/** Desktop: hand the plan to the engine, which sends each reminder once on its day, window or not. */
export async function planNative(events: CalendarEvent[], pendingCount: number, today: string, tomorrow: string, enabled: boolean) {
  if (!isTauri()) return false;
  const { invoke } = await import('@tauri-apps/api/core');
  try { await invoke('store_plan_reminders', { plan: enabled ? planReminders(events, pendingCount, today, tomorrow) : [], today }); return true; } catch { return false; }
}

/** Notify about bills a week ahead (once), again the day before and on the day, plus reminders waiting for confirmation. */
export async function notifyDue(events: CalendarEvent[], pendingCount: number, today: string, tomorrow: string) {
  if (!(await notificationsAllowed())) return;
  const seen = new Set<string>(JSON.parse(localKV.get('aufwind.notified') ?? '[]'));
  const fresh: string[] = [];
  for (const e of events) {
    if (e.status === 'posted' || e.status === 'skipped' || e.tone === 'info') continue;
    if (e.tone === 'income') continue;
    const near = e.date === today || e.date === tomorrow;
    // Near: the day before and on the day. Further out (up to a week): one heads-up per bill.
    const key = near ? `${e.date}|${e.title}` : `week|${e.date}|${e.title}`;
    if (seen.has(key)) continue;
    const days = Math.round((Date.parse(e.date) - Date.parse(today)) / 86_400_000);
    const when = e.date === today ? 'Today' : e.date === tomorrow ? 'Tomorrow' : `In ${days} days`;
    await send(`${when}: ${e.title}`, e.amount ? formatMoney(e.amount, 'CRC') : 'Open Northstar Economy for details');
    fresh.push(key);
  }
  const pk = `${today}|pending|${pendingCount}`;
  if (pendingCount > 0 && !seen.has(pk)) { await send('Northstar Economy', `${pendingCount} item(s) waiting for you to confirm`); fresh.push(pk); }
  if (fresh.length) localKV.set('aufwind.notified', JSON.stringify([...seen, ...fresh].slice(-300)));
}
