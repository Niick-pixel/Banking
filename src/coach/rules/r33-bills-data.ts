/**
 * Bills & data rules (v0.42). R33 non-monthly bill coming · R34 seasonal bill jump ·
 * R35 account not checked lately · R37 new big place · R47 bills bunched up.
 */
import { occurrences, templateAmount } from '../../domain/recurring';
import { envelope } from '../../domain/planning';
import { addDays, diffDays, shiftMonth, spendOf } from '../context';
import { median } from '../stats';
import type { Insight } from '../types';
import { crc, ddmm, make, pct, rule } from './rule';

const placeKey = (d: string) => d.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z ]+/g, ' ').trim().split(/\s+/).slice(0, 2).join(' ');
type Tpl = { kind?: string; categoryId?: string };

export const R33 = rule({
  id: 'R33', name: 'Non-monthly bill coming', trigger: 'A yearly bill is due within 60 days and its category isn’t holding enough',
  defaults: { days: 60 }, labels: { days: 'Look ahead (days)' },
  evaluate(ctx, p) {
    const out: Insight[] = [];
    const to = addDays(ctx.today, p.days);
    for (const r of ctx.recurring) {
      if (!r.active || r.informational || r.schedule.type !== 'yearly') continue;
      const t = r.template as Tpl;
      if (t.kind !== 'expense' && t.kind !== 'debt_payment') continue;
      const due = occurrences(r.schedule, r.startDate, ctx.today, to)[0];
      const amount = templateAmount(r);
      if (!due || !amount) continue;
      // What the category holds: its rollover envelope if it has one, else this month's budget left.
      let held = 0;
      if (t.categoryId) {
        const roll = ctx.budgets.some((b) => b.categoryId === t.categoryId && b.rollover);
        if (roll) {
          const spent = new Map<string, number>();
          for (const x of ctx.past) { const s = spendOf(x); if (s?.categoryId === t.categoryId) spent.set(x.date.slice(0, 7), (spent.get(x.date.slice(0, 7)) ?? 0) + s.amount); }
          held = envelope(spent, (m) => ctx.budget(t.categoryId!, m), true, ctx.history.at(-1) ?? ctx.month, ctx.month).at(-1)!.available;
        } else held = Math.max(0, ctx.budget(t.categoryId) - (ctx.spent.get(t.categoryId) ?? 0));
      }
      if (held >= amount) continue;
      const months = Math.max(1, Math.ceil(diffDays(ctx.today, due) / 30.44));
      const short = amount - Math.max(0, held);
      out.push(make({
        ruleId: 'R33', severity: diffDays(ctx.today, due) <= 21 ? 'warning' : 'heads_up', title: `${r.name} (${crc(amount)}) is due ${ddmm(due)} and ${crc(short)} isn't set aside`,
        body: ctx.say(`Set aside ${crc(Math.ceil(short / months))} a month until then, or a target "have ${crc(amount)} by ${due.slice(0, 7)}" does it for you.`, `Spreading it over the next ${months} month${months > 1 ? 's' : ''} is ${crc(Math.ceil(short / months))} each — much gentler than all at once.`),
        why: { formula: 'bill amount − what its category holds', inputs: { bill: crc(amount), held: crc(Math.max(0, held)), due }, threshold: `due within ${p.days} days` },
        impactCRC: short, actWithinDays: diffDays(ctx.today, due), confidence: 0.85,
        action: { label: 'Set a target', kind: 'open', payload: { to: '/targets', categoryId: t.categoryId } },
        dedupeKey: `R33:${r.id}:${due}`,
      }));
    }
    return out;
  },
});

export const R34 = rule({
  id: 'R34', name: 'Seasonal bill jump', trigger: 'A fixed bill this month is 20 % above the same month last year',
  defaults: { rise: 0.2, min: 5_000_00 }, labels: { rise: 'Flag a rise above', min: 'Ignore bills under' },
  evaluate(ctx, p) {
    const out: Insight[] = [];
    const ly = shiftMonth(ctx.month, -12);
    const before = ctx.flows.get(ly)?.byCategory;
    if (!before) return [];
    for (const [id, now] of ctx.spent) {
      const c = ctx.cat.get(id);
      if (!c || c.group !== 'Fixed') continue;
      const was = before.get(id) ?? 0;
      if (was < p.min || now <= was * (1 + p.rise)) continue;
      out.push(make({
        ruleId: 'R34', severity: 'info', title: `${c.name} is ${pct(now / was - 1)} higher than ${ly}: ${crc(was)} → ${crc(now)}`,
        body: ctx.say('Seasons explain some of it (rainy-season power, school months). If not, check the bill or the plan.', 'Same month, different year: worth a quick look at the bill to see why.'),
        why: { formula: 'this month ÷ same month last year − 1', inputs: { lastYear: crc(was), now: crc(now) }, threshold: `> ${pct(p.rise)}` },
        impactCRC: now - was, actWithinDays: 30, confidence: 0.7,
        action: { label: 'See the movements', kind: 'open', payload: { to: `/transactions?month=${ctx.month}&cat=${id}`, categoryId: id } },
        dedupeKey: `R34:${id}:${ctx.month}`,
      }));
    }
    return out;
  },
});

export const R35 = rule({
  id: 'R35', name: 'Account not checked lately', trigger: 'No balance check-in for an account with activity in 30 days',
  defaults: { days: 30 }, labels: { days: 'Flag after (days)' },
  evaluate(ctx, p) {
    const snaps = ctx.snapshots ?? [];
    const stale = ctx.accounts.filter((a) => {
      if (a.archived || ['receivable', 'loan_fund'].includes(a.type) || ctx.unknownBalance.some((u) => u.id === a.id)) return false;
      const last = snaps.filter((s) => s.accountId === a.id).reduce((m, s) => (s.date > m ? s.date : m), a.openingDate);
      return diffDays(last, ctx.today) > p.days && ctx.past.some((t) => t.date > last && JSON.stringify(t).includes(`"${a.id}"`));
    });
    if (!stale.length) return [];
    return [make({
      ruleId: 'R35', severity: 'info', title: `${stale.length === 1 ? stale[0]!.name : `${stale.length} accounts`} not checked against the bank in ${p.days}+ days`,
      body: ctx.say('A 1-minute check-in catches a missed or double-logged movement before it snowballs.', 'Typing what the bank app shows keeps every number in here honest.'),
      why: { formula: 'days since the last balance check-in, for accounts with movements since', inputs: Object.fromEntries(stale.slice(0, 5).map((a) => [a.name, 'stale'])), threshold: `> ${p.days} days` },
      impactCRC: 0, actWithinDays: 7, confidence: 0.9,
      action: { label: 'Balance check-in', kind: 'open', payload: { to: '/check-in' } },
      dedupeKey: `R35:${ctx.month}:${stale.map((a) => a.id).join(',')}`,
    })];
  },
});

export const R37 = rule({
  id: 'R37', name: 'New big place', trigger: 'A first purchase at a place, more than 2× your usual ticket in that category',
  defaults: { times: 2, days: 14 }, labels: { times: 'Times the usual ticket', days: 'Look back (days)' },
  evaluate(ctx, p) {
    const out: Insight[] = [];
    const since = addDays(ctx.today, -p.days);
    const seen = new Set<string>();
    const tickets = new Map<string, number[]>();
    for (const t of ctx.past) {
      if (t.kind !== 'expense' || !t.description || t.date >= since) continue;
      seen.add(placeKey(t.description));
      const s = spendOf(t);
      if (s?.categoryId) tickets.set(s.categoryId, [...(tickets.get(s.categoryId) ?? []), s.amount]);
    }
    if (seen.size < 20) return []; // not enough history to know what's "new"
    for (const t of ctx.past) {
      if (t.kind !== 'expense' || !t.description || t.date < since) continue;
      const k = placeKey(t.description), s = spendOf(t);
      if (!s?.categoryId || seen.has(k) || k.length < 3) continue;
      const usual = median(tickets.get(s.categoryId) ?? []);
      if (usual <= 0 || s.amount <= usual * p.times) continue;
      seen.add(k);
      out.push(make({
        ruleId: 'R37', severity: 'info', title: `New place: ${t.description}, ${crc(s.amount)} (${(s.amount / usual).toFixed(1)}× your usual ${ctx.cat.get(s.categoryId)?.name ?? ''} ticket)`,
        body: ctx.say('First time here and on the big side. Right category? Planned?', 'A new place with a bigger ticket than usual. Just checking it’s in the right category.'),
        why: { formula: 'never seen this description before; amount ÷ median ticket in its category', inputs: { amount: crc(s.amount), usual: crc(usual) }, threshold: `> ${p.times}×` },
        impactCRC: s.amount - usual, actWithinDays: 7, confidence: 0.6,
        action: { label: 'Check it', kind: 'recategorize', payload: { transactionId: t.id } },
        dedupeKey: `R37:${t.id}`,
      }));
    }
    return out.slice(0, 3);
  },
});

export const R47 = rule({
  id: 'R47', name: 'Bills bunched up', trigger: 'More than 60 % of monthly bills fall in one quincena',
  defaults: { share: 0.6 }, labels: { share: 'Flag above (share in one half)' },
  evaluate(ctx, p) {
    let first = 0, second = 0;
    for (const r of ctx.recurring) {
      if (!r.active || r.informational || r.schedule.type !== 'monthly') continue;
      const t = r.template as Tpl;
      if (t.kind !== 'expense' && t.kind !== 'debt_payment') continue;
      const a = templateAmount(r);
      if (r.schedule.day <= 15) first += a; else second += a;
    }
    const total = first + second;
    if (total <= 0 || Math.max(first, second) / total <= p.share) return [];
    const heavy = first > second ? 'first' : 'second';
    return [make({
      ruleId: 'R47', severity: 'info', title: `${pct(Math.max(first, second) / total)} of your monthly bills land in the ${heavy} half of the month`,
      body: ctx.say(`Ask one or two billers to move the due date to the other quincena; each paycheck then carries about half.`, `Moving a due date or two evens out the two paychecks and makes each quincena calmer.`),
      why: { formula: 'monthly bills due on days 1–15 vs 16–31', inputs: { 'days 1–15': crc(first), 'days 16–31': crc(second) }, threshold: `> ${pct(p.share)} in one half` },
      impactCRC: 0, actWithinDays: 60, confidence: 0.8,
      action: { label: 'Open the calendar', kind: 'open', payload: { to: '/calendar' } },
      dedupeKey: `R47:${ctx.month.slice(0, 4)}`,
    })];
  },
});
