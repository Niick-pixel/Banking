import { weakSpots } from '../../domain/weakspots';
import { crc, make, rule } from './rule';

/** R23 Didn't need it: items you flagged "didn't need it" when breaking down a purchase add up this month. */
export const R23 = rule({
  id: 'R23', name: "Things you didn't need", trigger: 'Items flagged "didn\'t need it" this month ≥ ₡5,000 (or above your monthly average)',
  defaults: { min: 500_000 }, labels: { min: 'Alert from (céntimos)' },
  evaluate(ctx, p) {
    const r = weakSpots({ transactions: ctx.transactions, categories: ctx.categories, budgets: ctx.budgets, today: ctx.today, flows: ctx.flows }, { months: 3 });
    const u = r.unneeded;
    if (u.thisMonth < p.min && !(u.perMonth > 0 && u.thisMonth > u.perMonth)) return [];
    if (u.thisMonth <= 0) return [];
    const top = u.top.slice(0, 3).map((x) => x.name).join(', ');
    return [make({
      ruleId: 'R23', severity: u.perMonth > 0 && u.thisMonth > u.perMonth * 1.2 ? 'warning' : 'heads_up',
      title: `${crc(u.thisMonth)} on things you didn't need this month`,
      body: ctx.say(`Items you flagged "didn't need it" add up to ${crc(u.thisMonth)} so far${u.perMonth ? `, vs ${crc(u.perMonth)} a month lately` : ''}.${top ? ` Most often: ${top}.` : ''} Skipping them for a month is ${crc(Math.max(u.thisMonth, u.perMonth))} you keep.`,
        `A few extras slipped in this month: ${crc(u.thisMonth)}.${top ? ` Mostly ${top}.` : ''}`),
      why: { formula: 'sum of items flagged "didn\'t need it" this month', inputs: { thisMonth: crc(u.thisMonth), perMonth: crc(u.perMonth) }, threshold: `≥ ${crc(p.min)} or above your monthly average` },
      impactCRC: Math.max(u.thisMonth, u.perMonth), actWithinDays: 14, confidence: 0.85,
      action: { label: 'See them in Weak spots', kind: 'open', payload: { to: '/weak-spots' } },
      dedupeKey: `R23:${ctx.month}`,
    })];
  },
});
