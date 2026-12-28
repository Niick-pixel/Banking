/**
 * Home, bottom row: the latest movements, what's set aside vs what you owe (funds and family debts),
 * and how the month's budget is pacing against the calendar.
 */
import { Link } from 'react-router-dom';
import { useLedger } from '../app/data';
import { useQuickAdd } from '../app/QuickAdd';
import { debtStatus } from '../domain/ledger';
import { budgetFor } from '../domain/tracker';
import { SPEND_GROUPS } from '../domain/spending';
import type { Transaction } from '../domain/schemas';
import { formatMoney } from '../lib/money';
import { formatDateCR, todayISO } from '../lib/dates';
import { useT, type Key } from '../i18n';

const crc = (n: number) => formatMoney(n, 'CRC', { decimals: 0 });
const KIND: Record<Transaction['kind'], Key> = { income: 'hm.k.income', expense: 'hm.k.expense', transfer: 'hm.k.transfer', savings: 'hm.k.savings', debt_payment: 'hm.k.debtPayment', debt_draw: 'hm.k.debtDraw', adjustment: 'hm.k.adjustment' };

/** Signed effect on your money: + in, − out, 0 for moves between your own places. */
function sign(t: Transaction): number {
  if (t.kind === 'income') return t.amount;
  if (t.kind === 'expense' || t.kind === 'debt_payment') return -t.amount;
  return 0;
}

export function RecentMovements({ month }: { month: string }) {
  const l = useLedger();
  const qa = useQuickAdd();
  const tr = useT();
  const list = l.transactions.filter((t) => t.date.startsWith(month) && t.kind !== 'adjustment').sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt).slice(0, 6);
  return (
    <section className="home-card lg-card span-4" aria-label={tr('hm.latest')}>
      <div className="head"><h2>{tr('hm.latest')}</h2><Link to={`/transactions?month=${month}`}>{tr('home.viewAll')}</Link></div>
      {list.length === 0 ? <p className="muted small" style={{ margin: 0 }}>{tr('hm.nothingLogged')}</p> : (
        <ul className="h-recent">
          {list.map((t) => {
            const v = sign(t);
            const cat = 'categoryId' in t && t.categoryId ? l.category.get(t.categoryId)?.name : undefined;
            const what = t.description || cat || tr(KIND[t.kind]);
            const sub = t.kind === 'savings' ? (t.direction === 'deposit' ? tr('hm.k.savings') : tr('hm.takenOut')) : t.tags.includes('investment') ? tr('hm.resale') : cat && t.description ? cat : tr(KIND[t.kind]);
            const amt = 'amount' in t ? t.amount : 0;
            return (
              <li key={t.id}>
                <button type="button" onClick={() => qa.open(t)} title={tr('hm.openMovement')}>
                  <span className="d">{formatDateCR(t.date).slice(0, 5)}</span>
                  <span className="w"><b>{what}</b><small>{sub}</small></span>
                  <span className={`a ${v > 0 ? 'in' : v < 0 ? 'out' : ''}`}>{v > 0 ? '+' : v < 0 ? '−' : ''}{crc(amt)}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export function FundsAndDebts() {
  const l = useLedger();
  const tr = useT();
  const potBal = (id: string, acc: string) => l.balances.get(acc)?.pots.get(id) ?? 0;
  const pots = l.pots.filter((p) => !p.archived);
  const debts = l.debts.filter((d) => d.status !== 'paid' && d.kind !== 'credit_card').map((d) => {
    const st = debtStatus(d, l.transactions);
    const fund = d.fundPotId ? l.pot.get(d.fundPotId) : undefined;
    const saved = fund ? Math.max(0, potBal(fund.id, fund.accountId)) : 0;
    return { d, owed: Math.max(0, st.balance), saved, fund, paidPct: d.originalAmount ? 1 - Math.max(0, st.balance) / d.originalAmount : 0 };
  }).filter((x) => x.owed > 0).slice(0, 2);
  const lent = l.lendings.filter((x) => x.status === 'open');
  return (
    <section className="home-card lg-card span-6 h-wide" aria-label={tr('hm.fundsAria')}>
      <div className="head"><h2>{tr('hm.setAside')}</h2><Link to="/funds">{tr('hm.funds')}</Link></div>
      <div className="h-wide-body">
      {pots.length > 0 && (
        <div className="h-funds">
          {pots.slice(0, 3).map((p) => (
            <div key={p.id} className="lg-inset"><small><i style={{ background: `var(--${p.owner})` }} />{p.name}</small><b>{crc(potBal(p.id, p.accountId))}</b></div>
          ))}
        </div>
      )}
      {debts.length === 0 && !pots.length && <p className="muted small" style={{ margin: 0 }}>{tr('hm.noFunds')}</p>}
      <div className="h-debts">
      {debts.map(({ d, owed, saved, fund, paidPct }) => {
        const covered = owed ? Math.min(1, saved / owed) : 1;
        return (
          <Link key={d.id} to="/funds" className="h-debt lg-inset">
            <span className="h-debt-top"><b>{d.creditor.split(/\s[-–]\s/)[0]}</b><span className="small muted">{tr.rich('hm.owe', { amt: <b className="money">{crc(owed)}</b> })}</span></span>
            <span className="h-debt-bar" aria-hidden><span className="paid" style={{ width: `${paidPct * 100}%` }} /><span className="saved" style={{ width: `${(1 - paidPct) * covered * 100}%` }} /></span>
            <span className="small muted">{tr('hm.pctPaid', { pct: Math.round(paidPct * 100) })}{fund ? <> · {tr('hm.savedIn', { amt: crc(saved), fund: fund.name, pct: Math.round(covered * 100) })}</> : null}</span>
          </Link>
        );
      })}
      {lent.length > 0 && <Link to="/debts" className="small muted" style={{ textDecoration: 'none' }}>{tr.n('hm.oweYou', lent.length)}</Link>}
      </div>
      </div>
    </section>
  );
}

export function BudgetPace({ month }: { month: string }) {
  const l = useLedger();
  const tr = useT();
  const today = todayISO();
  const [y, m] = month.split('-').map(Number) as [number, number];
  const dim = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const day = month === today.slice(0, 7) ? Number(today.slice(8, 10)) : month < today.slice(0, 7) ? dim : 0;
  const f = l.flows.get(month);
  const cats = l.categories.filter((c) => !c.archived && SPEND_GROUPS.includes(c.group as (typeof SPEND_GROUPS)[number]));
  const rows = cats.map((c) => ({ c, b: budgetFor(l.budgets, c.id, month), v: Math.max(0, f?.byCategory.get(c.id) ?? 0) })).filter((x) => x.b > 0);
  const budget = rows.reduce((s, x) => s + x.b, 0), spent = rows.reduce((s, x) => s + x.v, 0);
  const timePct = dim ? day / dim : 0, usePct = budget ? spent / budget : 0;
  const watch = rows.map((x) => ({ ...x, pct: x.v / x.b })).sort((a, b) => b.pct - a.pct).slice(0, 3);
  const ahead = usePct - timePct;
  const invest = f?.invested ?? 0;
  return (
    <section className="home-card lg-card span-6 h-wide" aria-label={tr('hm.pace')}>
      <div className="head"><h2>{tr('hm.pace')}</h2><Link to="/tracker">{tr('page./tracker')}</Link></div>
      {!budget ? <p className="muted small" style={{ margin: 0 }}>{tr('hm.setBudgets')}</p> : (<div className="h-wide-body">
        <div className="h-pace" role="img" aria-label={tr('hm.paceAria', { u: Math.round(usePct * 100), m: Math.round(timePct * 100) })}>
          <div className="h-pace-bar"><span style={{ width: `${Math.min(1, usePct) * 100}%` }} className={usePct > 1 ? 'over' : ''} /><i style={{ left: `${timePct * 100}%` }} /></div>
          <div className="h-pace-nums small"><span title={`${Math.round(usePct * 100)}%`}>{tr.rich('hm.ofBudgetUsed', { pct: <b>{usePct * 100 > 999 ? '>999%' : `${Math.round(usePct * 100)}%`}</b> })}</span><span className="muted">{tr('hm.dayOf', { day, dim, pct: Math.round(timePct * 100) })}</span></div>
          <p className="small" style={{ margin: 0 }}>{ahead > 0.08 ? tr.rich('hm.ahead', { b: <b>{tr('hm.aheadB')}</b>, n: Math.round(ahead * 100) }) : ahead < -0.08 ? tr.rich('hm.behind', { b: <b>{tr('hm.behindB')}</b>, amt: crc(budget - spent), n: dim - day }) : tr('hm.onPace', { amt: crc(Math.max(0, budget - spent)), n: dim - day })}</p>
        </div>
        <ul className="h-watchlist">
          {watch.map((x) => (
            <li key={x.c.id}><Link to={`/transactions?month=${month}&cat=${x.c.id}`} title={x.c.name}>{x.c.name}</Link>
              <span className="h-mini"><span style={{ width: `${Math.min(1, x.pct) * 100}%` }} className={x.pct > 1 ? 'over' : x.pct > timePct + 0.1 ? 'warn' : ''} /></span>
              <span className="small" title={`${Math.round(x.pct * 100)}%`}>{x.pct * 100 > 999 ? '>999%' : `${Math.round(x.pct * 100)}%`}</span></li>
          ))}
        </ul>
      </div>)}
      {invest > 0 && <Link to="/inventory" className="small muted" style={{ textDecoration: 'none' }}>{tr('hm.invested', { amt: crc(invest) })}</Link>}
    </section>
  );
}
