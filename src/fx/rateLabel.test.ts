import { describe, expect, it } from 'vitest';
import { infoOf, lastKnownRate, rateLabel, shortDay } from './rateLabel';
import type { ExchangeRate } from '../domain/schemas';

const today = '2026-12-24';
const r = (date: string, sell: number, source: ExchangeRate['source'] = 'BCCR'): ExchangeRate => ({ id: `rate-${date}`, date, buy: sell - 600, sell, source, createdAt: 0, updatedAt: 0 });

describe('rate label', () => {
  it('source and day in a few words', () => {
    expect(rateLabel({ source: 'BCCR', side: 'sell', rateDate: '2026-12-24', origin: 'fresh' }, today)).toBe('BCCR venta, 24 Dec');
    expect(rateLabel({ source: 'BCCR', side: 'buy', rateDate: '2026-12-23', origin: 'saved' }, today)).toBe('Saved rate: BCCR compra, 23 Dec');
    expect(rateLabel({ source: 'market', side: 'sell', rateDate: '2026-12-24', origin: 'fresh' }, today)).toBe('Market rate, 24 Dec');
    expect(rateLabel({ source: 'market', side: 'sell', rateDate: '2025-12-30', origin: 'offline' }, today)).toBe('Offline, last known: market rate, 30 Dec 2025');
    expect(rateLabel({ source: 'BCCR', side: 'sell', rateDate: '2026-12-24', origin: 'typed' }, today)).toBe('Typed by you');
    expect(rateLabel(null, today)).toBe('No rate yet');
  });
  it('short day', () => {
    expect(shortDay('2026-01-05', today)).toBe('5 Jan');
    expect(shortDay('2025-01-05', today)).toBe('5 Jan 2025');
  });
  it('a quote from the saved rates says so', () => {
    expect(infoOf({ date: today, rateDate: today, rate: 50500, source: 'BCCR', side: 'sell', cached: true }).origin).toBe('saved');
    expect(infoOf({ date: today, rateDate: '2026-12-23', rate: 50500, source: 'BCCR', side: 'sell' })).toEqual({ source: 'BCCR', side: 'sell', rateDate: '2026-12-23', origin: 'fresh' });
  });
  it('last known: the newest saved rate on or before the day, the chosen side', () => {
    const rates = [r('2026-12-20', 50500), r('2026-12-22', 50700, 'market'), r('2026-12-26', 51000)];
    expect(lastKnownRate(rates, today, 'sell')).toEqual({ rate: 50700, info: { source: 'market', side: 'sell', rateDate: '2026-12-22', origin: 'offline' } });
    expect(lastKnownRate(rates, today, 'buy')!.rate).toBe(50100);
    expect(lastKnownRate(rates, '2026-12-01', 'sell')).toBeNull();
  });
});
