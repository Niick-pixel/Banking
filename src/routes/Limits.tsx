/**
 * Limits: the phone's main screen. What you can still spend, at a glance:
 *   - safe to spend until the next payday (Coach)
 *   - what's left in each budget line this month (same numbers as Budget)
 *   - how much credit is left on each card (same numbers as Debts & cards)
 * Plus one big button to log a movement.
 */
import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { useLedger } from '../app/data';
import { useCoach } from '../app/coach';
import { useQuickAdd } from '../app/QuickAdd';
import { useCards } from './CardsWidget';
import { budgetFor } from '../domain/tracker';
import { formatMoney } from '../lib/money';
import { todayISO } from '../lib/dates';
import { SECTIONS } from '../app/nav';
import { pageLabel, secLabel, useT } from '../i18n';

const GROUPS = ['Fixed', 'Living', 'Discretionary'] as const;

export interface LimitRow { id: string; name: string; group: string; budget: number; spent: number; left: number; pct: number }

/** Budget lines of this month with a budget, most urgent first (least left, as a share of the budget). */
export function budgetLimits(l: Pick<ReturnType<typeof useLedger>, 'categories' | 'budgets' | 'flows'>, month: string): LimitRow[] {
  const f = l.flows.get(month);
  return l.categories
    .filter((c) => !c.archived && (GROUPS as readonly string[]).includes(c.group))
    .map((c) => {
      const budget = budgetFor(l.budgets, c.id, month);
      const spent = Math.max(0, f?.byCategory.get(c.id) ?? 0);
      return { id: c.id, name: c.name, group: c.group, budget, spent, left: budget - spent, pct: budget ? spent / budget : 0 };
    })
    .filter((r) => r.budget > 0)
    .sort((a, b) => b.pct - a.pct);
}

const short = (n: number, cur = 'CRC') => formatMoney(n, cur as 'CRC', { decimals: 0 });
const tone = (pct: number) => (pct >= 1 ? 'over' : pct >= 0.8 ? 'warn' : 'ok');

export default function Limits() {
  const l = useLedger();
  const coach = useCoach();
  const qa = useQuickAdd();
  const cards = useCards();
  const today = todayISO();
  const month = today.slice(0, 7);
  const rows = useMemo(() => budgetLimits(l, month), [l, month]);
  const safe = coach?.run?.safe;
  const totalLeft = rows.reduce((s, r) => s + Math.max(0, r.left), 0);
  const day = Number(today.slice(8, 10));
  const days = new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate();
  const withLimit = cards.cards.filter((c) => c.limit);

  return (
    <div className="limits">
      <section className="glass lim-hero">
        <span className="lim-k">Safe to spend{safe ? ` until ${safe.until.slice(8, 10)}/${safe.until.slice(5, 7)}` : ''}</span>
        <b className={`lim-big money ${safe && safe.value < 0 ? 'neg' : ''}`}>{safe ? short(safe.value) : '—'}</b>
        <span className="lim-sub">Budget left this month <b className="money">{short(totalLeft)}</b> · day {day} of {days}</span>
        <button className="btn btn-primary lim-add" onClick={() => qa.open()}><Plus size={20} aria-hidden /> Add a movement</button>
      </section>

      <section className="glass lim-card">
        <header><h2>Budget left</h2><Link to="/tracker" className="small">Budget →</Link></header>
        {!rows.length && <p className="small muted">No budgets yet. Set them in Budget.</p>}
        <ul className="lim-list">
          {rows.map((r) => (
            <li key={r.id} className={`lim-row ${tone(r.pct)}`}>
              <div className="lim-line"><span className="lim-name">{r.name}</span><b className="money">{r.left >= 0 ? short(r.left) : `−${short(-r.left)}`}</b></div>
              <div className="lim-bar" aria-hidden><span style={{ width: `${Math.min(100, r.pct * 100)}%` }} /><i style={{ left: `${(day / days) * 100}%` }} /></div>
              <div className="lim-foot small faint"><span>{short(r.spent)} of {short(r.budget)}</span><span>{r.left >= 0 ? 'left' : 'over'}</span></div>
            </li>
          ))}
        </ul>
      </section>

      <section className="glass lim-card">
        <header><h2>Cards</h2><Link to="/debts" className="small">Debts & cards →</Link></header>
        {!cards.cards.length && <p className="small muted">No credit cards.</p>}
        <ul className="lim-list">
          {cards.cards.map((c) => {
            const cur = c.account.currency;
            const left = c.limit ? c.limit - c.owed : undefined;
            const pct = c.utilization ?? 0;
            return (
              <li key={c.account.id} className={`lim-row ${c.limit ? tone(pct) : ''}`}>
                <div className="lim-line"><span className="lim-name">{c.account.name}</span><b className="money">{left !== undefined ? short(left, cur) : short(c.owed, cur)}</b></div>
                {c.limit && <div className="lim-bar" aria-hidden><span style={{ width: `${Math.min(100, pct * 100)}%` }} /></div>}
                <div className="lim-foot small faint">
                  <span>{c.limit ? `Owe ${short(c.owed, cur)} of ${short(c.limit, cur)}` : 'Owed · add a limit in Accounts to see what is left'}</span>
                  <span>{c.limit ? 'available' : ''}{c.daysToDue !== undefined && c.owed > 0 ? ` · due in ${c.daysToDue}d` : ''}</span>
                </div>
              </li>
            );
          })}
        </ul>
        {withLimit.length > 0 && cards.totalLimit > 0 && <p className="small faint lim-total">All cards in colones: {short(cards.totalLimit - cards.totalOwed)} available of {short(cards.totalLimit)}</p>}
      </section>
    </div>
  );
}

/** Phone "More": every section and page, as big buttons. */
export function More() {
  const t = useT();
  return (
    <div className="limits">
      {SECTIONS.map((s) => {
        const Icon = s.icon;
        return (
          <section key={s.id} className="glass lim-card">
            <header><h2 style={{ display: 'flex', gap: 8, alignItems: 'center' }}><Icon size={18} aria-hidden />{secLabel(s)}</h2></header>
            <div className="more-links">{s.pages.map((p) => <Link key={p.to} to={p.to} className="btn">{pageLabel(p)}</Link>)}</div>
          </section>
        );
      })}
      <section className="glass lim-card"><div className="more-links"><Link to="/settings" className="btn">{t('shell.settings')}</Link></div></section>
    </div>
  );
}
