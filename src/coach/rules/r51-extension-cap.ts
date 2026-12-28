import { capUse, personLabel, HOUSEHOLD_DEFAULT } from '../../domain/household';
import { make, rule } from './rule';
import { formatMoney } from '../../lib/money';

/**
 * R51 An extension card near or over its cap for this statement period (Household, v0.63).
 * Neutral wording: it says what the card has charged, never who "overspent".
 */
export const R51 = rule({
  id: 'R51', name: 'Extension card cap', trigger: 'An extension card has used most of its cap this statement period',
  defaults: { warnPct: 80 }, labels: { warnPct: 'Warn at (% of the cap)' },
  evaluate(ctx, p) {
    return capUse(ctx.accounts, ctx.past, ctx.today).filter((u) => u.pct * 100 >= p.warnPct).map((u) => {
      const over = u.used > u.cap;
      const money = (n: number) => formatMoney(n, u.account.currency, { decimals: 0 });
      const who = personLabel(u.holder, HOUSEHOLD_DEFAULT);
      return make({
        ruleId: 'R51', severity: over ? 'warning' : 'info',
        title: over ? `${u.name} is ${money(u.used - u.cap)} over its cap` : `${u.name} has used ${Math.round(u.pct * 100)}% of its cap`,
        body: `${money(u.used)} of ${money(u.cap)} charged on ••${u.last4} (${who}) since ${u.from.split('-').reverse().slice(0, 2).join('/')}. The period closes on ${u.to.split('-').reverse().slice(0, 2).join('/')}.`,
        why: { formula: 'purchases − refunds on the extension card this statement period ÷ its cap', inputs: { used: money(u.used), cap: money(u.cap), period: `${u.from} → ${u.to}` }, threshold: `${p.warnPct}%` },
        impactCRC: Math.max(0, u.used - u.cap), actWithinDays: 3, confidence: 1,
        action: { label: 'Open Household', kind: 'open', payload: { to: '/plan/household' } },
        dedupeKey: `R51:${u.last4}:${u.to}:${over ? 'over' : 'near'}`,
      });
    });
  },
});
