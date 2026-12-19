/**
 * Habit & income rules (v0.42). R38 weekend pattern · R39 small leaks · R40 lean month ahead ·
 * R41 savings rate sliding · R44 FX exposure · R45 aguinaldo plan · R46 budget never used.
 */
import { occurrences, templateAmount } from '../../domain/recurring';
import { debtStatus } from '../../domain/ledger';
import { addDays, shiftMonth, spendOf, WINDFALL_RE, type Ctx } from '../context';
import { median } from '../stats';
import type { Insight } from '../types';
import { crc, make, pct, rule } from './rule';

const VARIABLE = ['Living', 'Discretionary'];
const wd = (iso: string) => new Date(`${iso}T00:00:00Z`).getUTCDay();

function variableByDay(ctx: Ctx, from: string, filter?: (amount: number) => boolean) {
  const by = new Map<string, number>();
  let n = 0;
  for (const t of ctx.past) {
    if (t.date < from || t.kind !== 'expense' || t.dateEstimated) continue;
    const s = spendOf(t);
    if (!s?.categoryId || !VARIABLE.includes(ctx.cat.get(s.categoryId)?.group ?? '')) continue;
    if (filter && !filter(s.amount)) continue;
    by.set(t.date, (by.get(t.date) ?? 0) + s.amount); n++;
  }
  return { by, n };
}

export const R38 = rule({
  id: 'R38', name: 'Weekend pattern', trigger: 'Over 4 weeks, weekend days cost more than 2× a weekday',
  defaults: { times: 2, min: 20_000_00 }, labels: { times: 'Weekend vs weekday', min: 'Ignore if weekends total under' },
  evaluate(ctx, p) {
    const from = addDays(ctx.today, -27);
    const { by } = variableByDay(ctx, from);
    let we = 0, wk = 0, weN = 0, wkN = 0;
    for (let d = from; d <= ctx.today; d = addDays(d, 1)) { const v = by.get(d) ?? 0; if ([0, 6].includes(wd(d))) { we += v; weN++; } else { wk += v; wkN++; } }
    const weAvg = weN ? we / weN : 0, wkAvg = wkN ? wk / wkN : 0;
    if (we < p.min || wkAvg <= 0 || weAvg <= wkAvg * p.times) return [];
    const cap = Math.round((wkAvg * 2 * 1.3) / 100_00) * 100_00;
    return [make({
      ruleId: 'R38', severity: 'heads_up', title: `Weekends cost ${(weAvg / wkAvg).toFixed(1)}× a weekday (${crc(weAvg)} vs ${crc(wkAvg)} a day)`,
      body: ctx.say(`Weekends took ${crc(we)} in 4 weeks. A weekend limit of ${crc(cap)} would keep ${crc(Math.max(0, we / 4 - cap) * 4)} a month.`, `Weekends are where the money goes. Try a gentle weekend limit for a month and see how it feels.`),
      why: { formula: 'average daily living + discretionary spending, Sat–Sun vs Mon–Fri, last 28 days', inputs: { weekend: crc(weAvg), weekday: crc(wkAvg) }, threshold: `> ${p.times}×` },
      impactCRC: Math.max(0, we - wkAvg * weN), actWithinDays: 7, confidence: 0.75,
      action: { label: 'Start a weekend challenge', kind: 'open', payload: { to: '/coach/challenges', challenge: { kind: 'weekend_cap', title: `Weekends under ${crc(cap)}`, days: 28, amount: cap } } },
      dedupeKey: `R38:${ctx.month}`,
    })];
  },
});

export const R39 = rule({
  id: 'R39', name: 'Small leaks', trigger: 'Buys under ₡3 000 add up to more than 15 % of everyday spending in 30 days',
  defaults: { under: 3_000_00, share: 0.15, count: 10 }, labels: { under: 'A small buy is under', share: 'Flag above (share)', count: 'At least this many buys' },
  evaluate(ctx, p) {
    const from = addDays(ctx.today, -29);
    const all = variableByDay(ctx, from), small = variableByDay(ctx, from, (a) => a < p.under);
    const total = [...all.by.values()].reduce((s, v) => s + v, 0), leak = [...small.by.values()].reduce((s, v) => s + v, 0);
    if (small.n < p.count || total <= 0 || leak / total <= p.share) return [];
    return [make({
      ruleId: 'R39', severity: 'info', title: `${small.n} small buys added up to ${crc(leak)} in 30 days (${pct(leak / total)} of everyday spending)`,
      body: ctx.say(`Each one is nothing; together it's ${crc(leak * 12)} a year. Try two weeks without them.`, `Coffees and snacks add up quietly. A two-week break shows how much they really matter to you.`),
      why: { formula: 'sum of living + discretionary buys under the limit ÷ all of them, last 30 days', inputs: { small: crc(leak), all: crc(total), buys: small.n }, threshold: `> ${pct(p.share)} and ≥ ${p.count} buys` },
      impactCRC: leak, actWithinDays: 14, confidence: 0.75,
      action: { label: 'Start a 14-day challenge', kind: 'open', payload: { to: '/coach/challenges', challenge: { kind: 'small_buys', title: `No buys under ${crc(p.under)} for 14 days`, days: 14, amount: p.under } } },
      dedupeKey: `R39:${ctx.month}`,
    })];
  },
});

export const R40 = rule({
  id: 'R40', name: 'Lean month ahead', trigger: 'Expected income this month is 20 % under your usual',
  defaults: { drop: 0.2 }, labels: { drop: 'Flag a drop above' },
  evaluate(ctx, p) {
    if (ctx.history.length < 3) return [];
    const from = `${ctx.month}-01`, to = addDays(`${shiftMonth(ctx.month, 1)}-01`, -1);
    let planned = 0, rules = 0;
    for (const r of ctx.recurring) {
      if (!r.active || r.informational || (r.template as { kind?: string }).kind !== 'income') continue;
      rules++; planned += occurrences(r.schedule, r.startDate, from, r.endDate && r.endDate < to ? r.endDate : to).length * templateAmount(r);
    }
    if (!rules) return [];
    const usual = median(ctx.history.slice(0, 6).map((m) => ctx.flows.get(m)?.income ?? 0));
    const already = ctx.flows.get(ctx.month)?.income ?? 0;
    const expected = Math.max(planned, already);
    if (usual <= 0 || expected >= usual * (1 - p.drop)) return [];
    return [make({
      ruleId: 'R40', severity: 'warning', title: `This month should bring ${crc(expected)}, ${pct(1 - expected / usual)} under your usual ${crc(usual)}`,
      body: ctx.say('Run a lean month: essentials and debt minimums first, everything else waits.', 'A lighter month is coming. Covering essentials first and pausing extras keeps it calm.'),
      why: { formula: 'recurring income due this month (or already received) vs median of the last months', inputs: { expected: crc(expected), usual: crc(usual) }, threshold: `< −${pct(p.drop)}` },
      impactCRC: usual - expected, actWithinDays: 10, confidence: 0.8,
      action: { label: 'Open Budget', kind: 'open', payload: { to: '/tracker' } },
      dedupeKey: `R40:${ctx.month}`,
    })];
  },
});

export const R41 = rule({
  id: 'R41', name: 'Savings rate sliding', trigger: 'The 3-month average savings rate fell 3 months running',
  defaults: {},
  evaluate(ctx) {
    const months = [...ctx.history].reverse(); // oldest first
    if (months.length < 6) return [];
    const rate = (m: string) => { const f = ctx.flows.get(m); return f && f.income > 0 ? f.saved / f.income : 0; };
    const avg = months.map((_, i) => (i < 2 ? null : (rate(months[i]!) + rate(months[i - 1]!) + rate(months[i - 2]!)) / 3)).filter((x): x is number => x !== null);
    const last4 = avg.slice(-4);
    if (last4.length < 4 || !(last4[0]! > last4[1]! && last4[1]! > last4[2]! && last4[2]! > last4[3]!)) return [];
    return [make({
      ruleId: 'R41', severity: 'heads_up', title: `Your savings rate has slipped 3 months running: ${pct(last4[0]!)} → ${pct(last4[3]!)}`,
      body: ctx.say('Small slides become the new normal. Automate the transfer on payday so saving happens first.', 'It’s drifting down a little each month. Saving on payday, before spending, usually turns it around.'),
      why: { formula: '3-month average of saved ÷ income', inputs: Object.fromEntries(last4.map((v, i) => [`step ${i + 1}`, pct(v)])), threshold: 'lower 3 times in a row' },
      impactCRC: Math.max(0, (last4[0]! - last4[3]!) * ctx.avgMonthlyIncome), actWithinDays: 30, confidence: 0.8,
      action: { label: 'Income vs spending', kind: 'open', payload: { to: '/reports/cash-flow' } },
      dedupeKey: `R41:${ctx.month}`,
    })];
  },
});

export const R44 = rule({
  id: 'R44', name: 'Dollar exposure', trigger: 'You owe dollars and the exchange rate moved more than 2 % in 30 days',
  defaults: { move: 0.02 }, labels: { move: 'Flag a move above' },
  evaluate(ctx, p) {
    const usd = ctx.debts.filter((d) => d.status === 'active' && d.currency === 'USD');
    const rates = [...(ctx.rates ?? [])].filter((r) => r.date <= ctx.today).sort((a, b) => a.date.localeCompare(b.date));
    if (!usd.length || rates.length < 2) return [];
    const now = rates.at(-1)!, then = [...rates].reverse().find((r) => r.date <= addDays(ctx.today, -30));
    if (!then) return [];
    const change = now.sell / then.sell - 1;
    if (Math.abs(change) <= p.move) return [];
    const owedUsd = usd.reduce((s, d) => s + Math.max(0, debtStatus(d, ctx.past).balance), 0);
    const impact = Math.round((owedUsd * (now.sell - then.sell)) / 100);
    return [make({
      ruleId: 'R44', severity: change > 0 ? 'heads_up' : 'info', title: `The dollar ${change > 0 ? 'rose' : 'fell'} ${pct(Math.abs(change))} in a month: your dollar debt ${change > 0 ? 'grew' : 'shrank'} by ${crc(Math.abs(impact))}`,
      body: ctx.say(change > 0 ? 'You earn colones and owe dollars. Paying the dollar debt down faster lowers this risk.' : 'A cheaper dollar: a good moment for an extra payment on the dollar debt.', change > 0 ? 'Owing dollars while earning colones means the rate matters. Nothing to do today, just good to know.' : 'With the dollar cheaper, extra dollar payments go further right now.'),
      why: { formula: 'dollars owed × (sell rate now − sell rate 30 days ago)', inputs: { owedUSD: `$${(owedUsd / 100).toLocaleString('en-US')}`, then: crc(then.sell), now: crc(now.sell) }, threshold: `> ±${pct(p.move)}` },
      impactCRC: Math.abs(impact), actWithinDays: 30, confidence: 0.9,
      action: { label: 'Open Debts', kind: 'open', payload: { to: '/debts' } },
      dedupeKey: `R44:${ctx.month}:${change > 0 ? 'up' : 'down'}`,
    })];
  },
});

export const R45 = rule({
  id: 'R45', name: 'Aguinaldo plan', trigger: 'November to mid-December: estimate the aguinaldo and plan it before it arrives',
  defaults: {},
  evaluate(ctx) {
    const m = Number(ctx.month.slice(5)), y = Number(ctx.month.slice(0, 4));
    if (!(m === 11 || (m === 12 && ctx.day <= 20))) return [];
    const from = `${y - 1}-12-01`, to = `${y}-11-30`;
    let gross = 0;
    for (const t of ctx.past) if (t.kind === 'income' && t.date >= from && t.date <= to && ctx.isSalaryCategory(ctx.cat.get(t.categoryId)) && !WINDFALL_RE.test(t.description)) gross += t.amount;
    const got = ctx.past.some((t) => t.kind === 'income' && t.date >= `${y}-11-15` && WINDFALL_RE.test(`${t.description} ${ctx.cat.get(t.categoryId)?.name ?? ''}`));
    if (gross <= 0 || got) return [];
    const est = Math.round(gross / 12);
    return [make({
      ruleId: 'R45', severity: 'info', title: `Aguinaldo coming: about ${crc(est)} by December 20`,
      body: ctx.say('Decide the split now, before it lands: refill what you borrowed, the emergency fund, year-end bills, then a fun part.', 'Planning it ahead is the easiest way to enjoy it and still have it help you in January.'),
      why: { formula: 'salary received Dec–Nov ÷ 12 (Costa Rican law: one twelfth of the year’s salary, by Dec 20)', inputs: { salaryYear: crc(gross), estimate: crc(est) }, threshold: 'November to Dec 20, not received yet' },
      impactCRC: est, actWithinDays: 30, confidence: 0.75,
      action: { label: 'See the plan', kind: 'open', payload: { to: '/coach' } },
      dedupeKey: `R45:${y}`,
    })];
  },
});

export const R46 = rule({
  id: 'R46', name: 'Budget never used', trigger: 'A budgeted category with ₡0 spent for 3 months',
  defaults: { months: 3 }, labels: { months: 'Months unused' },
  evaluate(ctx, p) {
    const months = ctx.history.slice(0, p.months);
    if (months.length < p.months) return [];
    const out: Insight[] = [];
    for (const c of ctx.categories) {
      if (c.archived || !['Fixed', 'Living', 'Discretionary'].includes(c.group)) continue;
      if (!months.every((m) => ctx.budget(c.id, m) > 0 && !(ctx.flows.get(m)?.byCategory.get(c.id) ?? 0))) continue;
      const b = ctx.budget(c.id);
      out.push(make({
        ruleId: 'R46', severity: 'info', title: `${c.name} has a ${crc(b)} budget and nothing spent in ${p.months} months`,
        body: ctx.say('Move that budget where it’s actually needed, or turn it into a target if it’s for something yearly.', 'If it’s saving up for something yearly, a target fits better; otherwise that money can work elsewhere.'),
        why: { formula: 'budget > 0 and spent = 0, each of the last months', inputs: Object.fromEntries(months.map((m) => [m, '₡0 spent'])), threshold: `${p.months} months` },
        impactCRC: b, actWithinDays: 30, confidence: 0.85,
        action: { label: 'Open Budget', kind: 'open', payload: { to: '/tracker', categoryId: c.id } },
        dedupeKey: `R46:${c.id}:${ctx.month}`,
      }));
    }
    return out;
  },
});
