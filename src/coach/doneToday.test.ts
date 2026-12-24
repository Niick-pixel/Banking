import { describe, expect, it } from 'vitest';
import { handledSentence, handledToday, positiveFact, resolvedSince, returnsWhen, snoozedAlerts } from './doneToday';
import type { Insight, JournalEntry } from './types';

const dayOf = (iso: string) => iso.slice(0, 10);
const j = (at: string, dedupeKey: string, action: JournalEntry['action']): JournalEntry => ({ at, ruleId: 'R1', dedupeKey, title: dedupeKey, action });
const ins = (dedupeKey: string, o: Partial<Insight> = {}): Insight => ({ id: dedupeKey, ruleId: 'R1', severity: 'warning', title: dedupeKey, body: '', why: { formula: '', inputs: {}, threshold: '' }, impactCRC: 0, dedupeKey, actWithinDays: 1, confidence: 1, ...o });

describe('handled today', () => {
  it('counts each alert once, by the strongest thing you did, today only', () => {
    const journal = [
      j('2026-12-23T10:00:00Z', 'a', 'dismissed'),
      j('2026-12-24T09:00:00Z', 'a', 'snoozed'),
      j('2026-12-24T09:05:00Z', 'b', 'snoozed'),
      j('2026-12-24T09:06:00Z', 'b', 'acted'),
      j('2026-12-24T09:07:00Z', 'c', 'not_useful'),
      j('2026-12-24T09:08:00Z', 'd', 'shown'),
    ];
    expect(handledToday(journal, '2026-12-24', dayOf)).toEqual({ acted: 1, dismissed: 1, snoozed: 1 });
    expect(handledSentence({ acted: 1, dismissed: 1, snoozed: 1 })).toBe('3 alerts handled today: 1 acted on, 1 dismissed, 1 snoozed.');
    expect(handledSentence({ acted: 0, dismissed: 1, snoozed: 0 })).toBe('1 alert handled today: 1 dismissed.');
    expect(handledSentence({ acted: 0, dismissed: 0, snoozed: 0 })).toBe('Nothing new came up today.');
  });
});

describe('snoozed alerts', () => {
  it('still firing, snoozed past today, soonest first', () => {
    const list = snoozedAlerts([ins('a'), ins('b'), ins('c'), ins('d')], { snoozed: { a: '2026-12-31', b: '2026-12-25', c: '2026-12-24', d: '2026-12-30' }, dismissed: { d: '2026-12-20' } }, '2026-12-24');
    expect(list.map((x) => [x.insight.dedupeKey, x.until])).toEqual([['b', '2026-12-25'], ['a', '2026-12-31']]);
  });
  it('says when they come back', () => {
    expect(returnsWhen('2026-12-25', '2026-12-24')).toBe('tomorrow');
    expect(returnsWhen('2026-12-28', '2026-12-24')).toBe('on Monday');
    expect(returnsWhen('2027-01-04', '2026-12-24')).toBe('on 4 Jan');
    expect(returnsWhen('2026-12-24', '2026-12-24')).toBe('today');
  });
});

describe('one positive fact', () => {
  const fmt = (n: number) => `₡${n / 100}`;
  it('a win first, then money not wasted, then resolved alerts, then covered bills', () => {
    expect(positiveFact({ wins: [ins('w', { severity: 'win', title: 'Groceries are 12% under usual' })], moneyNotWasted: 5000, resolved30: 2, fmt })).toBe('Groceries are 12% under usual');
    expect(positiveFact({ wins: [], moneyNotWasted: 2_500_000, resolved30: 2, fmt })).toBe('Cooling-off has kept ₡25000 in your pocket so far.');
    expect(positiveFact({ wins: [], moneyNotWasted: 0, resolved30: 1, fmt })).toMatch(/^1 alert cleared up/);
    expect(positiveFact({ wins: [], moneyNotWasted: 0, resolved30: 0, safeTone: 'good', fmt })).toMatch(/covered until payday/);
    expect(positiveFact({ wins: [], moneyNotWasted: 0, resolved30: 0, safeTone: 'tight', fmt })).toMatch(/every alert/);
  });
  it('resolved in the last 30 days, each alert once', () => {
    const journal = [j('2026-12-01T00:00:00Z', 'a', 'resolved'), j('2026-12-02T00:00:00Z', 'a', 'resolved'), j('2026-11-01T00:00:00Z', 'b', 'resolved'), j('2026-12-03T00:00:00Z', 'c', 'dismissed')];
    expect(resolvedSince(journal, '2026-12-24', dayOf)).toBe(1);
  });
});
