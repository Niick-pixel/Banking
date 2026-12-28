/**
 * Data → Warranties: things you bought with a warranty, when each one ends, and which end soon.
 * Pure date math; the list lives in the `warranties` preference, the receipt photos in the device-only
 * `attachments` table (never synced, never in a backup file).
 */
import { daysBetween, daysInMonth, type ISODate } from '../lib/dates';
import type { Currency } from '../lib/money';

export interface Warranty {
  id: string;
  item: string;
  shop: string;
  /** Day you bought it. */
  date: ISODate;
  /** What it cost, minor units. */
  price: number;
  currency: Currency;
  /** Warranty length in months (0 = no warranty, kept for the receipt only). */
  months: number;
  /** The movement it was paid with, if you linked one. */
  txId?: string;
  /** Receipt photo in the attachments table, on this device only. */
  photoId?: string;
  notes: string;
  createdAt: number;
}
export interface WarrantiesPref { items: Warranty[] }
export const WARRANTIES_DEFAULT: WarrantiesPref = { items: [] };

/** The bell reminds you this many days before a warranty ends. */
export const SOON_DAYS = 30;

/** The same day `months` months later, clamped to the month's last day (31 Jan + 1 month = 28/29 Feb). */
export function addMonths(iso: ISODate, months: number): ISODate {
  const y0 = Number(iso.slice(0, 4)), m0 = Number(iso.slice(5, 7)) - 1, d = Number(iso.slice(8, 10));
  const t = y0 * 12 + m0 + months;
  const y = Math.floor(t / 12), m = (t % 12) + 1;
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(Math.min(d, daysInMonth(y, m))).padStart(2, '0')}`;
}

/** The last day the warranty covers. */
export const warrantyEnd = (w: Pick<Warranty, 'date' | 'months'>): ISODate => addMonths(w.date, w.months);

export type WarrantyState = 'active' | 'soon' | 'expired' | 'none';
export interface WarrantyStatus { end: ISODate; days: number; state: WarrantyState; elapsed: number }

export function warrantyStatus(w: Pick<Warranty, 'date' | 'months'>, today: ISODate): WarrantyStatus {
  const end = warrantyEnd(w);
  const days = daysBetween(today, end);
  const total = Math.max(1, daysBetween(w.date, end));
  const elapsed = Math.min(1, Math.max(0, daysBetween(w.date, today) / total));
  const state: WarrantyState = w.months <= 0 ? 'none' : days < 0 ? 'expired' : days <= SOON_DAYS ? 'soon' : 'active';
  return { end, days, state, elapsed };
}

/** Covered ones first (ending soonest first), then receipts without a warranty, then expired (latest first). */
export function sortWarranties<T extends Warranty>(items: T[], today: ISODate): (T & { status: WarrantyStatus })[] {
  const rank: Record<WarrantyState, number> = { soon: 0, active: 0, none: 1, expired: 2 };
  return items.map((w) => ({ ...w, status: warrantyStatus(w, today) })).sort((a, b) => {
    const r = rank[a.status.state] - rank[b.status.state];
    if (r) return r;
    if (a.status.state === 'expired') return b.status.end.localeCompare(a.status.end);
    if (a.status.state === 'none') return b.date.localeCompare(a.date);
    return a.status.end.localeCompare(b.status.end);
  });
}

/** Warranties that end within SOON_DAYS (today included): what the bell shows. */
export const endingSoon = <T extends Warranty>(items: T[], today: ISODate) =>
  sortWarranties(items, today).filter((w) => w.status.state === 'soon');

/** "ends in 23 days", "ends today", "ended 3 months ago", "no warranty". */
export function endText(s: WarrantyStatus): string {
  if (s.state === 'none') return 'no warranty';
  const d = s.days;
  if (d === 0) return 'ends today';
  if (d === 1) return 'ends tomorrow';
  const span = (n: number) => (n < 60 ? `${n} days` : n < 730 ? `${Math.round(n / 30.44)} months` : `${Math.floor(n / 365.25)} years`);
  return d > 0 ? `ends in ${span(d)}` : d === -1 ? 'ended yesterday' : `ended ${span(-d)} ago`;
}

/** Common warranty lengths for the form. */
export const MONTH_CHOICES = [3, 6, 12, 24, 36] as const;
