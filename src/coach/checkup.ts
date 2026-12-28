/**
 * Checkup (v0.42): a quarterly health check filled in from your data. Ten pillars, each scored 0–10
 * against a published threshold, with the next step for each. The total is 0–100. Pure: give it the
 * Coach's context, get the pillars back.
 */
import { priv } from '../lib/money';
import { lendingStatus } from '../domain/lending';
import type { Ctx } from './context';
import { aomOf, liquidNow, monthlyEssentials } from './rules/r24-planning';
import { R42 } from './rules/r42-goals-people';

export type PillarId = 'cushion' | 'savings' | 'debt' | 'cards' | 'aom' | 'budget' | 'autopilot' | 'fresh' | 'goals' | 'people';
export interface Pillar { id: PillarId; label: string; score: number | null; value: string; threshold: string; next: { label: string; to: string }; why: string }
export interface CheckupResult { pillars: Pillar[]; total: number; quarter: string }
export interface CheckupRecord { quarter: string; date: string; total: number; pillars: Partial<Record<PillarId, number | null>> }

const clamp10 = (x: number) => Math.max(0, Math.min(10, Math.round(x * 10) / 10));
/** Linear score: `good` or better → 10, `bad` or worse → 0. Works either direction. */
export const scale = (v: number, bad: number, good: number) => clamp10(((v - bad) / (good - bad)) * 10);
const pc = (x: number) => `${Math.round(x * 100)}%`;
const crc = (n: number) => priv(`₡${Math.round(n / 100).toLocaleString('en-US')}`);
export const quarterOf = (iso: string) => `${iso.slice(0, 4)}-Q${Math.floor((Number(iso.slice(5, 7)) - 1) / 3) + 1}`;

export function checkup(ctx: Ctx): CheckupResult {
  const months = ctx.history.slice(0, 3);
  const flows = months.map((m) => ctx.flows.get(m)).filter((f): f is NonNullable<typeof f> => !!f);
  const P: Pillar[] = [];

  // 1. Cushion: months of essentials in liquid money.
  const ess = monthlyEssentials(ctx), liquid = liquidNow(ctx);
  const cushion = ess > 0 ? liquid / ess : null;
  P.push({ id: 'cushion', label: 'Cushion', score: cushion === null ? null : scale(cushion, 0, ctx.efTargetMonths), value: cushion === null ? '—' : `${cushion.toFixed(1)} months`, threshold: `10 at ${ctx.efTargetMonths}+ months of essentials`, next: { label: 'Emergency fund goal', to: '/goals' }, why: `Checking + savings + cash ${crc(liquid)} ÷ essentials ${crc(ess)}/month` });

  // 2. Savings rate (3 months).
  const inc = flows.reduce((s, f) => s + f.income, 0), saved = flows.reduce((s, f) => s + f.saved, 0);
  const rate = inc > 0 ? saved / inc : null;
  P.push({ id: 'savings', label: 'Savings rate', score: rate === null ? null : scale(rate, 0, ctx.savingsRateTarget), value: rate === null ? '—' : pc(rate), threshold: `10 at ${pc(ctx.savingsRateTarget)}+ of income`, next: { label: 'Income vs spending', to: '/reports/cash-flow' }, why: 'Saved ÷ income, last 3 complete months' });

  // 3. Debt service.
  const service = flows.reduce((s, f) => s + f.debtService, 0);
  const ds = inc > 0 ? service / inc : null;
  P.push({ id: 'debt', label: 'Debt payments', score: ds === null ? null : scale(ds, 0.4, 0.1), value: ds === null ? '—' : `${pc(ds)} of income`, threshold: '10 at ≤ 10 %, 0 at ≥ 40 %', next: { label: 'Payoff plan', to: '/debts/plan' }, why: 'Debt payments ÷ income, last 3 months' });

  // 4. Card use.
  const cards = ctx.accounts.filter((a) => a.type === 'credit_card' && !a.archived && a.cardLimit);
  const util = cards.length ? cards.reduce((s, a) => s + Math.max(0, -(ctx.known.get(a.id) ?? ctx.balances.get(a.id)?.total ?? 0)), 0) / cards.reduce((s, a) => s + a.cardLimit!, 0) : null;
  P.push({ id: 'cards', label: 'Card use', score: util === null ? (ctx.accounts.some((a) => a.type === 'credit_card') ? null : 10) : scale(util, 0.9, 0.1), value: util === null ? (ctx.accounts.some((a) => a.type === 'credit_card') ? 'Add card limits' : 'No cards') : `${pc(util)} of limits`, threshold: '10 at ≤ 10 %, 0 at ≥ 90 %', next: { label: 'Debts & cards', to: '/debts' }, why: 'Owed on cards ÷ their limits' });

  // 5. Age of Money.
  const a = aomOf(ctx);
  P.push({ id: 'aom', label: 'Age of Money', score: a.days === null ? null : scale(a.days, 0, 30), value: a.days === null ? '—' : `${a.days} days`, threshold: '10 at 30+ days', next: { label: 'Targets', to: '/targets' }, why: 'Average age of the last 10 outflows, oldest money first' });

  // 6. Budget hit rate (category-months within budget).
  let budgeted = 0, hit = 0;
  for (const m of months) for (const c of ctx.categories) {
    if (c.archived || !['Fixed', 'Living', 'Discretionary'].includes(c.group)) continue;
    const b = ctx.budget(c.id, m);
    if (b <= 0) continue;
    budgeted++; if ((ctx.flows.get(m)?.byCategory.get(c.id) ?? 0) <= b) hit++;
  }
  P.push({ id: 'budget', label: 'Budgets kept', score: budgeted ? scale(hit / budgeted, 0.4, 0.9) : null, value: budgeted ? `${hit} of ${budgeted}` : 'No budgets', threshold: '10 at 90 %+ of category-months within budget', next: { label: 'Budget vs actual', to: '/reports/statements' }, why: 'Each budgeted category in each of the last 3 months' });

  // 7. Bills on autopilot: fixed categories you pay that have a recurring rule.
  const fixed = new Set<string>();
  for (const f of flows) for (const [id, v] of f.byCategory) if (v > 0 && ctx.cat.get(id)?.group === 'Fixed') fixed.add(id);
  const ruled = new Set(ctx.recurring.filter((r) => r.active).map((r) => (r.template as { categoryId?: string }).categoryId).filter(Boolean) as string[]);
  const covered = [...fixed].filter((id) => ruled.has(id)).length;
  P.push({ id: 'autopilot', label: 'Bills on autopilot', score: fixed.size ? scale(covered / fixed.size, 0, 0.8) : null, value: fixed.size ? `${covered} of ${fixed.size}` : '—', threshold: '10 at 80 %+ of fixed bills set as recurring', next: { label: 'Calendar', to: '/calendar' }, why: 'Fixed categories you paid in 3 months that have a recurring bill' });

  // 8. Data freshness.
  const spend = ctx.accounts.filter((x) => !x.archived && ['checking', 'cash'].includes(x.type));
  const lastCheck = spend.map((x) => (ctx.snapshots ?? []).filter((s) => s.accountId === x.id).reduce((m, s) => (s.date > m ? s.date : m), '')).filter(Boolean).sort()[0];
  const days = lastCheck ? Math.round((Date.parse(ctx.today) - Date.parse(lastCheck)) / 86_400_000) : 999;
  const uncat = ctx.past.filter((t) => t.date >= `${months.at(-1) ?? ctx.month}-01` && (t.kind === 'expense' || t.kind === 'income') && !t.categoryId).length;
  P.push({ id: 'fresh', label: 'Data up to date', score: clamp10(scale(days, 45, 7) - Math.min(4, uncat / 5)), value: `${lastCheck ? `checked ${days} days ago` : 'never checked'}${uncat ? ` · ${uncat} uncategorized` : ''}`, threshold: '10 when checked within 7 days and nothing uncategorized', next: { label: 'Balance check-in', to: '/check-in' }, why: 'Oldest last check-in of your spending accounts; movements with no category' });

  // 9. Goals on track.
  const dated = ctx.goals.filter((g) => !g.archived && !g.boughtAt && g.targetDate && g.targetDate > ctx.today && (g.potId || g.accountId));
  const slipping = R42.evaluate(ctx, { ...R42.defaults, on: true } as Parameters<typeof R42.evaluate>[1]).length;
  P.push({ id: 'goals', label: 'Goals on track', score: dated.length ? scale(1 - slipping / dated.length, 0, 1) : null, value: dated.length ? `${dated.length - slipping} of ${dated.length}` : 'No dated goals', threshold: '10 when every dated goal is on pace', next: { label: 'Goals', to: '/goals' }, why: 'At the last 3 months’ pace, does each goal arrive by its date?' });

  // 10. People money: lent money overdue, family debts paid.
  const rec = ctx.accounts.find((x) => x.type === 'receivable')?.id;
  const overdue = (ctx.lendings ?? []).filter((l) => l.status === 'open' && lendingStatus(l, ctx.past, rec, ctx.today).overdue).length;
  const fam = ctx.debts.filter((d) => d.status === 'active' && d.kind === 'family');
  const paidFam = fam.filter((d) => ctx.past.some((t) => t.kind === 'debt_payment' && t.debtId === d.id && t.date >= `${months.at(-1) ?? ctx.month}-01`)).length;
  const peopleScore = clamp10(10 - overdue * 3 - (fam.length - paidFam) * 3);
  P.push({ id: 'people', label: 'People money', score: peopleScore, value: `${overdue ? `${overdue} overdue` : 'none overdue'}${fam.length ? ` · ${paidFam} of ${fam.length} family debts paid lately` : ''}`, threshold: '10 with nothing overdue and family debts being paid', next: { label: 'Debts & lending', to: '/debts' }, why: 'Lent money past due; family debts with a payment in 3 months' });

  const scored = P.filter((p) => p.score !== null);
  const total = scored.length ? Math.round((scored.reduce((s, p) => s + p.score!, 0) / scored.length) * 10) : 0;
  return { pillars: P, total, quarter: quarterOf(ctx.today) };
}

export const toRecord = (r: CheckupResult, date: string): CheckupRecord => ({ quarter: r.quarter, date, total: r.total, pillars: Object.fromEntries(r.pillars.map((p) => [p.id, p.score])) });
