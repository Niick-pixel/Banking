import { afterEach, describe, expect, it } from 'vitest';
import { formatMoney, isPrivate, priv, PRIVACY_MASK, setPrivate } from './money';

describe('privacy mode', () => {
  afterEach(() => setPrivate(false));
  it('masks every formatted amount and hand-written short amounts', () => {
    expect(formatMoney(1_234_500, 'CRC')).toBe('₡12,345');
    setPrivate(true);
    expect(isPrivate()).toBe(true);
    expect(formatMoney(1_234_500, 'CRC')).toBe(`₡${PRIVACY_MASK}`);
    expect(formatMoney(-50_00, 'USD')).toBe(`$${PRIVACY_MASK}`);
    expect(priv('−₡1.2M')).toBe(`−₡${PRIVACY_MASK}`); // the sign stays: only the size is private
    expect(priv('Arrives every month (₡1,200,000–₡1,850,000)')).toBe(`Arrives every month (₡${PRIVACY_MASK}–₡${PRIVACY_MASK})`);
    expect(priv('day 28 of 31')).not.toBe('day 28 of 31'); // digits in any text passed to priv are hidden: only pass amounts
  });
  it('leaves everything as is when off', () => {
    expect(priv('₡45k')).toBe('₡45k');
  });
});
