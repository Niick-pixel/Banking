import { describe, expect, it } from 'vitest';
import { bigBuyStatus, contribution, purchase, sortBigBuys } from './bigbuys';
import { TransactionSchema, type Account, type Goal } from './schemas';
import { accountBalances } from './ledger';

const g = (over: Partial<Goal> = {}): Goal => ({
  id: 'g1', name: 'Laptop', currency: 'CRC', target: 600_000_00, potId: 'p1', archived: false, bigBuy: true,
  createdAt: 0, updatedAt: 0, ...over,
} as Goal);

describe('big buys', () => {
  it('works out the monthly and per-quincena amount to reach the price by the date', () => {
    const s = bigBuyStatus(g({ targetDate: '2027-06-10' }), 120_000_00, '2026-12-10');
    expect(s.remaining).toBe(480_000_00);
    expect(s.monthsLeft).toBe(6);
    expect(s.requiredMonthly).toBe(80_000_00);
    expect(s.perQuincena).toBe(40_000_00);
    expect(s.canBuy).toBe(false);
  });
  it('can be bought once the fund holds the full price, and not twice', () => {
    expect(bigBuyStatus(g(), 600_000_00, '2026-12-10').canBuy).toBe(true);
    const done = bigBuyStatus(g({ boughtAt: '2026-12-01' }), 0, '2026-12-10');
    expect(done.bought).toBe(true);
    expect(done.canBuy).toBe(false);
  });
  it('lists the closest wish first and bought ones last', () => {
    const xs = [
      { goal: g({ id: 'a', name: 'A', boughtAt: '2026-11-01' }), status: bigBuyStatus(g({ boughtAt: '2026-11-01' }), 0, '2026-12-10') },
      { goal: g({ id: 'b', name: 'B' }), status: bigBuyStatus(g(), 100_000_00, '2026-12-10') },
      { goal: g({ id: 'c', name: 'C' }), status: bigBuyStatus(g(), 500_000_00, '2026-12-10') },
    ];
    expect(sortBigBuys(xs).map((x) => x.goal.id)).toEqual(['c', 'b', 'a']);
  });
  it('builds valid movements into the fund and out of it', () => {
    const b = { id: 't1', date: '2026-12-10', now: 1 };
    expect(TransactionSchema.safeParse(contribution(g(), 'chk', undefined, 'sav', 50_000_00, b)).success).toBe(true);
    const buy = purchase(g(), 'sav', 600_000_00, 'cat1', { ...b, id: 't2' });
    expect(TransactionSchema.safeParse(buy).success).toBe(true);
    expect(buy.from).toEqual({ accountId: 'sav', potId: 'p1' });
  });
  it('takes the money out of the account it came from and puts it in the fund', () => {
    const acc = (id: string, type: Account['type']) => ({ id, name: id, type, currency: 'CRC', openingBalance: 300_000_00, openingDate: '2026-01-01', archived: false, createdAt: 0, updatedAt: 0 } as unknown as Account);
    const b = { date: '2026-12-10', now: 1 };
    // From spending money in another account: that account goes down, the fund goes up.
    const cross = contribution(g(), 'chk', undefined, 'sav', 50_000_00, { ...b, id: 't1' });
    // From free money inside the same account: the account total stays, but the free part shrinks.
    const same = contribution(g(), 'sav', undefined, 'sav', 20_000_00, { ...b, id: 't2' });
    const bal = accountBalances([acc('chk', 'checking'), acc('sav', 'savings')], [cross, same]);
    expect(bal.get('chk')!.total).toBe(250_000_00);
    expect(bal.get('sav')!.total).toBe(350_000_00);
    expect(bal.get('sav')!.pots.get('p1')).toBe(70_000_00);
    expect(bal.get('sav')!.unassigned).toBe(280_000_00);
    // Buying it empties the fund and lowers the account.
    const after = accountBalances([acc('chk', 'checking'), acc('sav', 'savings')], [cross, same, purchase(g(), 'sav', 70_000_00, 'cat1', { ...b, id: 't3' })]);
    expect(after.get('sav')!.pots.get('p1')).toBe(0);
    expect(after.get('sav')!.total).toBe(280_000_00);
  });
});
