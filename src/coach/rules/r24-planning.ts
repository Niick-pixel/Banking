/**
 * Planning rules (v0.42): built on Targets, rollover, Age of Money and runway (planning.ts).
 * R24 underfunded target · R25 Cost to Be Me over income · R26 Age of Money falling ·
 * R27 short runway · R32 rollover debt.
 */
import { ageOfMoney, envelope, planMonth, runwayDays, spentByCategoryMonth, costToBeMe } from '../../domain/planning';
import type { Entry } from '../../domain/reportQuery';
import { shiftMonth, spendOf, SPEND_GROUPS, type Ctx } from '../context';
import { median } from '../stats';
import type { Insight } from '../types';
import { crc, make, pct, rule } from './rule';

const ESSENTIAL = ['Fixed', 'Living'];
const CASH_POOL = ['checking', 'savings', 'cash', 'goal_savings'];
const LIQUID = ['checking', 'savings', 'cash'];

/** Living-cost rows in the shape planning.ts expects (CRC spending by category and month). */
function spendEntries(ctx: Ctx): Entry[] {
  const out: Entry[] = [];
  for (const t of ctx.past) {
    const s = spendOf(t);
    if (!s?.categoryId || t.kind !== 'expense') continue;
    out.push({ txId: t.id, date: t.date, month: t.date.slice(0, 7), kind: 'living', amount: s.amount, categoryId: s.categoryId, accountId: t.from.accountId, description: t.description, place: '', tags: t.tags, costOfDebt: false, estimated: !!t.dateEstimated });
  }
  return out;
}

/** Median essential (Fixed + Living) spending of the last complete months. */
export function monthlyEssentials(ctx: Ctx): number {
  return median(ctx.history.slice(0, 3).map((m) => [...(ctx.flows.get(m)?.byCategory ?? new Map<string, number>())].filter(([id]) => ESSENTIAL.includes(ctx.cat.get(id)?.group ?? '')).reduce((s, [, v]) => s + Math.max(0, v), 0)));
}
export function liquidNow(ctx: Ctx): number {
  return ctx.accounts.filter((a) => LIQUID.includes(a.type) && !a.archived && a.currency === 'CRC').reduce((s, a) => s + (ctx.known.get(a.id) ?? ctx.balances.get(a.id)?.total ?? 0), 0);
}
export function aomOf(ctx: Ctx) {
  const pool = new Set(ctx.accounts.filter((a) => CASH_POOL.includes(a.type) && a.currency === 'CRC').map((a) => a.id));
  return ageOfMoney({ txs: ctx.past, pool, openings: ctx.accounts.map((a) => ({ accountId: a.id, date: a.openingDate, amount: a.openingBalance })), toCRC: (n) => n, today: ctx.today });
}
const rolloverOn = (ctx: Ctx, id: string) => ctx.budgets.some((b) => b.categoryId === id && b.rollover);
const firstMonth = (ctx: Ctx) => ctx.history.at(-1) ?? ctx.month;

function rows(ctx: Ctx, ids: string[]) {
  return planMonth({ month: ctx.month, first: firstMonth(ctx), categoryIds: ids, targets: ctx.targets ?? {}, spent: spentByCategoryMonth(spendEntries(ctx)), assignedFor: (id, m) => ctx.budget(id, m), rollover: (id) => rolloverOn(ctx, id) });
}

export const R24 = rule({
  id: 'R24', name: 'Underfunded target', trigger: "A category's budget this month is below what its target needs by more than 10 %",
  defaults: { gap: 0.1 }, labels: { gap: 'Flag when short by more than' },
  evaluate(ctx, p) {
    const ids = Object.keys(ctx.targets ?? {}).filter((id) => ctx.cat.has(id) && !ctx.cat.get(id)!.archived);
    if (!ids.length) return [];
    return rows(ctx, ids).filter((r) => r.need > 0 && r.underfunded > r.need * p.gap).map((r) => {
      const name = ctx.cat.get(r.categoryId)!.name;
      return make({
        ruleId: 'R24', severity: 'heads_up', title: `${name} is ${crc(r.underfunded)} short of its target`,
        body: ctx.say(`Its target needs ${crc(r.need)} this month; the budget is ${crc(r.assigned)}. Fund the gap or lower the target.`, `The target asks for ${crc(r.need)} this month and ${crc(r.assigned)} is set aside. Topping it up keeps the plan on track.`),
        why: { formula: 'target need − budget this month', inputs: { need: crc(r.need), budget: crc(r.assigned) }, threshold: `short by > ${pct(p.gap)} of the need` },
        impactCRC: r.underfunded, actWithinDays: 14, confidence: 0.9,
        action: { label: 'Open Targets', kind: 'open', payload: { to: '/targets', categoryId: r.categoryId } },
        dedupeKey: `R24:${r.categoryId}:${ctx.month}`,
      });
    });
  },
});

export const R25 = rule({
  id: 'R25', name: 'Cost to Be Me over income', trigger: 'What all targets and budgets need this month is more than your usual income',
  defaults: {},
  evaluate(ctx) {
    if (!ctx.targets || !Object.keys(ctx.targets).length || ctx.avgMonthlyIncome <= 0) return [];
    const ids = ctx.categories.filter((c) => !c.archived && (SPEND_GROUPS as readonly string[]).includes(c.group) && (ctx.targets![c.id] || ctx.budget(c.id) > 0)).map((c) => c.id);
    const cost = costToBeMe(rows(ctx, ids), ctx.avgMonthlyIncome);
    if (cost.gap >= 0) return [];
    return [make({
      ruleId: 'R25', severity: 'warning', title: `Your plan needs ${crc(cost.needed)}, ${crc(-cost.gap)} more than you usually earn`,
      body: ctx.say('Something in the plan has to shrink or wait. Start with the biggest targets.', 'The plan is a bit bigger than your income right now. Trimming one or two targets makes it work.'),
      why: { formula: 'sum of this month’s target needs (budget where no target) − usual income', inputs: { needed: crc(cost.needed), income: crc(cost.income), share: pct(cost.share) }, threshold: '> 100 % of income' },
      impactCRC: -cost.gap, actWithinDays: 14, confidence: 0.85,
      action: { label: 'Open Targets', kind: 'open', payload: { to: '/targets' } },
      dedupeKey: `R25:${ctx.month}`,
    })];
  },
});

export const R26 = rule({
  id: 'R26', name: 'Age of Money falling', trigger: 'Age of Money under 30 days, or down 7+ days in a month',
  defaults: { min: 30, drop: 7 }, labels: { min: 'Healthy from (days)', drop: 'Flag a monthly drop of (days)' },
  evaluate(ctx, p) {
    const a = aomOf(ctx);
    if (a.days === null || a.series.length < 2) return [];
    const prev = a.series.at(-2)!.days;
    const dropped = prev !== null && prev - a.days >= p.drop;
    if (a.days >= p.min && !dropped) return [];
    return [make({
      ruleId: 'R26', severity: 'heads_up', title: dropped ? `Age of Money fell ${prev! - a.days} days, to ${a.days}` : `Your money is ${a.days} days old when you spend it`,
      body: ctx.say(`Under ${p.min} days you're spending this month's pay, not last month's. Spend a little less than you earn each month and it climbs on its own.`, `A buffer builds slowly: every month you spend a bit less than you earn, your money gets older. ${p.min}+ days means a calm month-end.`),
      why: { formula: 'average age (days) of the last 10 outflows, oldest money first', inputs: { now: `${a.days} days`, lastMonth: prev === null ? '—' : `${prev} days` }, threshold: `< ${p.min} days or −${p.drop} in a month` },
      impactCRC: 0, actWithinDays: 30, confidence: 0.8,
      action: { label: 'See Age of Money', kind: 'open', payload: { to: '/targets' } },
      dedupeKey: `R26:${ctx.month}`,
    })];
  },
});

export const R27 = rule({
  id: 'R27', name: 'Short runway', trigger: 'Liquid money covers fewer than 30 days of essential spending',
  defaults: { days: 30 }, labels: { days: 'Flag under (days)' },
  evaluate(ctx, p) {
    const ess = monthlyEssentials(ctx);
    const liquid = liquidNow(ctx);
    const d = runwayDays(liquid, ess);
    if (d === null || d >= p.days || ctx.history.length < 2) return [];
    return [make({
      ruleId: 'R27', severity: 'warning', title: `Your liquid money lasts ${d} days of essentials`,
      body: ctx.say('One surprise and you are borrowing. Make the emergency fund the first target to fill.', 'A month of essentials set aside is the first safety step. Small, regular amounts get you there.'),
      why: { formula: 'checking + savings + cash ÷ (essential spending per month ÷ 30.44)', inputs: { liquid: crc(liquid), essentials: `${crc(ess)}/month` }, threshold: `< ${p.days} days` },
      impactCRC: Math.max(0, (ess / 30.44) * p.days - liquid), actWithinDays: 30, confidence: 0.85,
      action: { label: 'Open Goals', kind: 'open', payload: { to: '/goals' } },
      dedupeKey: `R27:${ctx.month}`,
    })];
  },
});

export const R32 = rule({
  id: 'R32', name: 'Rollover debt', trigger: 'A rollover category ended 2 months in a row overspent',
  defaults: { months: 2 }, labels: { months: 'Months in a row' },
  evaluate(ctx, p) {
    const out: Insight[] = [];
    const spent = spentByCategoryMonth(spendEntries(ctx));
    const last = shiftMonth(ctx.month, -1);
    for (const c of ctx.categories) {
      if (c.archived || !rolloverOn(ctx, c.id)) continue;
      const env = envelope(spent.get(c.id) ?? new Map(), (m) => ctx.budget(c.id, m), true, firstMonth(ctx), last);
      const tail = env.slice(-p.months);
      if (tail.length < p.months || !tail.every((e) => e.available < 0)) continue;
      const owed = -tail.at(-1)!.available;
      out.push(make({
        ruleId: 'R32', severity: 'heads_up', title: `${c.name} has carried a deficit for ${p.months} months (${crc(owed)})`,
        body: ctx.say('The budget is smaller than what this really costs. Raise it, or move money in once to clear it.', 'This envelope keeps ending short. A slightly bigger budget, or one top-up, resets it.'),
        why: { formula: 'carried + budget − spent at each month end (rollover)', inputs: Object.fromEntries(tail.map((e) => [e.month, crc(e.available)])), threshold: `< ₡0 for ${p.months} months` },
        impactCRC: owed, actWithinDays: 14, confidence: 0.9,
        action: { label: 'Open Targets', kind: 'open', payload: { to: '/targets', categoryId: c.id } },
        dedupeKey: `R32:${c.id}:${ctx.month}`,
      }));
    }
    return out;
  },
});
