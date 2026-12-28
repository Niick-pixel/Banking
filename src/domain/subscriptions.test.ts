import { describe, expect, it } from 'vitest';
import { addMonths, detectSubscriptions, subKey, summarize, whenText } from './subscriptions';
import type { RecurringRule, Transaction } from './schemas';

const base = { dateEstimated: false, currency: 'CRC' as const, tags: [], notes: '', createdAt: 0, updatedAt: 0 };
const exp = (id: string, date: string, amount: number, description: string, extra: Partial<Transaction> = {}): Transaction =>
  ({ ...base, id, date, kind: 'expense', from: { accountId: 'card' }, amount, categoryId: 'c-subs', description, ...extra }) as Transaction;
const month = (i: number, day: number) => { const y = 2026 + Math.floor((i - 1) / 12); const m = ((i - 1) % 12) + 1; return `${y}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`; };
const RATE = 500; // fictional: ₡500 per dollar
const toCRC = (a: number, c: string) => (c === 'USD' ? a * RATE : a);
const today = '2026-12-20';

const txs: Transaction[] = [
  // Streaming, monthly, went up in September
  ...[1, 2, 3, 4, 5, 6, 7, 8].map((m) => exp(`s${m}`, month(m, 5), 5_500_00, `STREAMFLIX.COM ${4000 + m}`)),
  ...[9, 10, 11, 12].map((m) => exp(`s${m}`, month(m, 5), 6_700_00, 'Streamflix.com')),
  // Gym, monthly, same price
  ...[6, 7, 8, 9, 10, 11, 12].map((m) => exp(`g${m}`, month(m, 28), 18_000_00, 'Gimnasio Demo')),
  // Cloud storage in dollars (the colón amount moves with the rate; the dollar price is steady)
  ...[9, 10, 11, 12].map((m, i) => exp(`c${m}`, month(m, 14), 1_499_00 + i * 700, 'Nubecita Storage', { fx: { currency: 'USD', amount: 299, rate: 50_000 + i * 200, rateDate: month(m, 14), source: 'manual', side: 'sell' } })),
  // A yearly domain, due again in January
  exp('d1', '2025-01-08', 9_000_00, 'Dominio ejemplo'), exp('d2', '2026-01-09', 9_500_00, 'DOMINIO EJEMPLO'),
  // Supermarket: many a month, different amounts → not a subscription
  ...Array.from({ length: 30 }, (_, i) => exp(`m${i}`, month(1 + (i % 12), 1 + (i % 25)), 20_000_00 + i * 1_500_00, 'Super Ficticio')),
  // Cancelled in May: stopped
  ...[1, 2, 3, 4, 5].map((m) => exp(`o${m}`, month(m, 2), 4_000_00, 'Revista Online')),
  // Tasa Cero cuotas are never subscriptions
  ...[8, 9, 10, 11, 12].map((m) => exp(`t${m}`, month(m, 15), 30_000_00, 'Tienda TV cuota', { installmentPlanId: 'p1', installmentNumber: m - 7 })),
];

describe('subscription key', () => {
  it('drops accents, case, punctuation and reference numbers', () => {
    expect(subKey('STREAMFLIX.COM 4007')).toBe('streamflix');
    expect(subKey('Streamflix.com')).toBe('streamflix');
    expect(subKey('Música Plus *Mensual 2 personas')).toBe('musica plus mensual');
  });
  it('adds months, clamped to the month end', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2026-02-28', 1, 31)).toBe('2026-03-31');
    expect(addMonths('2026-12-05', 1)).toBe('2027-01-05');
  });
});

describe('finding subscriptions', () => {
  const subs = detectSubscriptions(txs, { today, toCRC });
  const by = (k: string) => subs.find((s) => s.key === k);
  it('finds monthly and yearly charges, not shopping, stopped ones or cuotas', () => {
    expect(subs.map((s) => s.key).sort()).toEqual(['dominio ejemplo', 'gimnasio demo', 'nubecita storage', 'streamflix']);
  });
  it('knows the cadence, the next date and the yearly cost', () => {
    const s = by('streamflix')!;
    expect(s.cadence).toBe('monthly');
    expect(s.price).toBe(6_700_00);
    expect(s.yearlyCRC).toBe(6_700_00 * 12);
    expect(s.next).toBe('2027-01-05');
    expect(s.daysToNext).toBe(16);
    const d = by('dominio ejemplo')!;
    expect(d.cadence).toBe('yearly');
    expect(d.next).toBe('2027-01-09');
    expect(d.yearlyCRC).toBe(9_500_00);
    expect(by('gimnasio demo')!.next).toBe('2026-12-28');
  });
  it('compares dollar charges in dollars and shows them in colones at today’s rate', () => {
    const c = by('nubecita storage')!;
    expect(c.currency).toBe('USD');
    expect(c.price).toBe(299);
    expect(c.priceCRC).toBe(299 * RATE);
    expect(c.increase).toBeUndefined();
  });
  it('finds the latest price rise', () => {
    const inc = by('streamflix')!.increase!;
    expect(inc).toMatchObject({ date: '2026-09-05', from: 5_500_00, to: 6_700_00, diff: 1_200_00, yearlyCRC: 1_200_00 * 12 });
    expect(whenText(inc.date, today)).toBe('in September');
    expect(whenText('2025-03-01', today)).toBe('in March 2025');
    expect(by('gimnasio demo')!.increase).toBeUndefined();
  });
  it('marks the ones already tracked as recurring', () => {
    const rule = { id: 'r1', name: 'Gimnasio demo', active: true } as RecurringRule;
    expect(detectSubscriptions(txs, { today, toCRC, recurring: [rule] }).find((s) => s.key === 'gimnasio demo')!.tracked).toBe(true);
    expect(by('gimnasio demo')!.tracked).toBe(false);
  });
  it('ignores a one-off price jump that is too big to be the same plan', () => {
    const odd = [...[1, 2, 3].map((m) => exp(`x${m}`, month(m, 3), 3_000_00, 'Club Demo')), exp('x4', month(4, 3), 9_000_00, 'Club Demo')];
    expect(detectSubscriptions(odd, { today: '2026-04-10', toCRC })).toHaveLength(0);
  });
});

describe('the summary', () => {
  const subs = detectSubscriptions(txs, { today, toCRC });
  it('adds per month and per year, renewals in 30 days, what you could save', () => {
    const s = summarize(subs, ['gimnasio demo'], today);
    const year = 6_700_00 * 12 + 18_000_00 * 12 + 299 * RATE * 12 + 9_500_00;
    expect(s.perYear).toBe(year);
    expect(s.perMonth).toBe(Math.round(year / 12));
    expect(s.couldSave).toBe(18_000_00 * 12);
    expect(s.notUsingCount).toBe(1);
    expect(s.renewals.map((r) => r.key)).toEqual(['gimnasio demo', 'streamflix', 'dominio ejemplo', 'nubecita storage']);
    expect(s.increases.map((r) => r.key)).toEqual(['streamflix', 'dominio ejemplo']); // newest first
    expect(summarize(subs, [], today, 10).renewals.map((r) => r.key)).toEqual(['gimnasio demo']);
  });
});

describe('what is not a subscription, and missing rates', () => {
  it('leaves out rent, loans and groceries by category', () => {
    const rent = [1, 2, 3, 4].map((m) => exp(`r${m}`, month(m, 2), 250_000_00, 'Alquiler casa', { categoryId: 'c-rent' }));
    const cats = [{ id: 'c-rent', name: 'House rent' }, { id: 'c-subs', name: 'Subscriptions' }] as never;
    expect(detectSubscriptions(rent, { today: '2026-04-20', toCRC })).toHaveLength(1);
    expect(detectSubscriptions(rent, { today: '2026-04-20', toCRC, categories: cats })).toHaveLength(0);
  });
  it('uses the charge’s own colón amount when today’s dollar rate is unknown', () => {
    const noRate = (a: number, c: string) => (c === 'USD' ? 0 : a);
    const c = detectSubscriptions(txs, { today, toCRC: noRate }).find((s) => s.key === 'nubecita storage')!;
    expect(c.priceCRC).toBe(1_499_00 + 3 * 700);
  });
});

describe('a price rise followed by more charges', () => {
  it('still counts as the same subscription', () => {
    const music = [1, 2, 3, 4, 5, 6].map((m) => exp(`u${m}`, month(m, 19), m <= 4 ? 3_490_00 : 3_990_00, 'Música Plus Familiar'));
    const [s] = detectSubscriptions(music, { today: '2026-06-25', toCRC });
    expect(s).toMatchObject({ key: 'musica plus familiar', price: 3_990_00, increase: { date: '2026-05-19', diff: 500_00 } });
  });
});
