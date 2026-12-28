import { describe, expect, it } from 'vitest';
import { addMonths, endText, endingSoon, sortWarranties, warrantyEnd, warrantyStatus, type Warranty } from './warranties';

const w = (id: string, date: string, months: number): Warranty => ({ id, item: id, shop: 'Shop', date, price: 10_000_00, currency: 'CRC', months, notes: '', createdAt: 0 });

describe('warranty dates', () => {
  it('adds months, clamping to the month end', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2027-12-31', 2)).toBe('2028-02-29');
    expect(addMonths('2026-11-15', 14)).toBe('2028-01-15');
    expect(warrantyEnd(w('a', '2026-03-10', 12))).toBe('2027-03-10');
  });
  it('states: active, soon (30 days), expired, none', () => {
    expect(warrantyStatus(w('a', '2026-01-01', 12), '2026-06-01').state).toBe('active');
    const soon = warrantyStatus(w('a', '2026-01-24', 12), '2026-12-28');
    expect(soon).toMatchObject({ state: 'soon', days: 27, end: '2027-01-24' });
    expect(warrantyStatus(w('a', '2025-12-28', 12), '2026-12-28')).toMatchObject({ state: 'soon', days: 0 });
    expect(warrantyStatus(w('a', '2025-12-27', 12), '2026-12-28').state).toBe('expired');
    expect(warrantyStatus(w('a', '2026-01-01', 0), '2026-06-01').state).toBe('none');
    expect(warrantyStatus(w('a', '2026-01-01', 12), '2026-07-02').elapsed).toBeCloseTo(0.5, 1);
  });
  it('words', () => {
    expect(endText(warrantyStatus(w('a', '2026-01-20', 12), '2026-12-28'))).toBe('ends in 23 days');
    expect(endText(warrantyStatus(w('a', '2025-12-28', 12), '2026-12-28'))).toBe('ends today');
    expect(endText(warrantyStatus(w('a', '2025-12-29', 12), '2026-12-28'))).toBe('ends tomorrow');
    expect(endText(warrantyStatus(w('a', '2025-06-28', 6), '2026-09-28'))).toBe('ended 9 months ago');
    expect(endText(warrantyStatus(w('a', '2026-01-01', 24), '2026-02-01'))).toBe('ends in 23 months');
  });
  it('sorts soonest first, receipts after, expired last (latest first)', () => {
    const items = [w('old', '2023-01-01', 12), w('long', '2026-06-01', 36), w('soon', '2026-01-10', 12), w('rcpt', '2026-05-01', 0), w('older', '2020-01-01', 12)];
    expect(sortWarranties(items, '2026-12-28').map((x) => x.id)).toEqual(['soon', 'long', 'rcpt', 'old', 'older']);
    expect(endingSoon(items, '2026-12-28').map((x) => x.id)).toEqual(['soon']);
  });
});
