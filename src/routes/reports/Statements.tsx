/**
 * Statements (v0.40): the accountant's view of the same journal. Balance sheet (start vs end of the
 * period), income statement and cash-flow statement (period vs the one before), trial balance (the
 * books balance), and budget vs actual month by month.
 */
import { useMemo, useState, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { Glass, Pill, Segmented } from '../../design/components';
import { InfoTip } from '../../design/components/InfoTip';
import { balanceSheet } from '../../domain/networth';
import { csvMoney, monthsBetween, previousRange, shiftMk, sumFlows } from '../../domain/reportQuery';
import { balanceSheetStatement, bookLabel, budgetGrid, cashFlowStatement, incomeStatement, trialBalanceStatement, type Line } from '../../domain/statements';
import { formatMoney } from '../../lib/money';
import { crc, Empty, mLabel, mLong, pct, rangeText, ReportHeader, short, useReport } from './kit';

type View = 'balance' | 'income' | 'cash' | 'trial' | 'budget';
const SPEND = ['Fixed', 'Living', 'Discretionary', 'Debt Service'];
const monthEnd = (mk: string) => { const d = new Date(Date.UTC(Number(mk.slice(0, 4)), Number(mk.slice(5)), 0)); return d.toISOString().slice(0, 10); };

export default function Statements() {
  const rep = useReport('this-month');
  const { l, range, entries, labels, today } = rep;
  const [view, setView] = useState<View>('income');
  const prev = previousRange(range);
  const startMk = shiftMk(range.from, -1);
  const inp = { accounts: l.accounts, snapshots: l.snapshots, transactions: l.transactions, debts: l.debts, installments: l.installments, toCRC: l.toCRC };
  const sheetAt = (mk: string) => { const b = balanceSheet(inp, Number(mk.slice(0, 4)), Number(mk.slice(5)), today); return b ? balanceSheetStatement(b, l.accounts, l.debts, l.toCRC) : null; };

  const bsEnd = useMemo(() => sheetAt(range.to), [l, range.to, today]); // eslint-disable-line react-hooks/exhaustive-deps
  const bsStart = useMemo(() => sheetAt(startMk), [l, startMk, today]); // eslint-disable-line react-hooks/exhaustive-deps
  const isNow = useMemo(() => incomeStatement(entries, range, labels), [entries, range, labels]);
  const isPrev = useMemo(() => incomeStatement(entries, prev, labels), [entries, prev.from, prev.to, labels]); // eslint-disable-line react-hooks/exhaustive-deps
  const cfNow = useMemo(() => cashFlowStatement(sumFlows(l.flows, range)), [l.flows, range]);
  const cfPrev = useMemo(() => cashFlowStatement(sumFlows(l.flows, prev)), [l.flows, prev.from, prev.to]); // eslint-disable-line react-hooks/exhaustive-deps
  const asOf = range.to === today.slice(0, 7) ? today : monthEnd(range.to);
  const tb = useMemo(() => trialBalanceStatement(l.accounts, l.transactions, l.debts, l.flowCtx, asOf), [l.accounts, l.transactions, l.debts, l.flowCtx, asOf]);
  const grid = useMemo(() => budgetGrid(entries, l.budgets, range, labels, (id) => SPEND.includes(l.category.get(id)?.group ?? '')), [entries, l.budgets, range, labels, l.category]);
  const months = monthsBetween(range.from, range.to);
  const names = { account: (id: string) => l.account.get(id)?.name, category: (id: string) => l.category.get(id)?.name, debt: (id: string) => l.debts.find((d) => d.id === id)?.creditor };

  const flat = (ls: Line[], other?: Line[], depth = 0): (string | number)[][] => ls.flatMap((x) => {
    const o = other?.find((y) => y.key === x.key);
    return [[`${'  '.repeat(depth)}${x.label}`, csvMoney(x.amount), o ? csvMoney(o.amount) : ''], ...(x.children ? flat(x.children, o?.children, depth + 1) : [])];
  });
  const csv = (): (string | number)[][] => {
    if (view === 'balance') return [['Balance sheet', `End of ${mLong(startMk)}`, `End of ${mLong(range.to)}`], ['Own'], ...flat(bsEnd?.assets ?? [], bsStart?.assets).map((r) => [r[0]!, r[2]!, r[1]!]), ['Owe'], ...flat(bsEnd?.liabilities ?? [], bsStart?.liabilities).map((r) => [r[0]!, r[2]!, r[1]!]), ['Net worth', csvMoney(bsStart?.equity ?? 0), csvMoney(bsEnd?.equity ?? 0)]];
    if (view === 'income') return [['Income statement', rangeText(range), rangeText(prev)], ['Income'], ...flat(isNow.income, isPrev.income), ['Total income', csvMoney(isNow.totalIncome), csvMoney(isPrev.totalIncome)], ['Living costs'], ...flat(isNow.living, isPrev.living), ['Total living costs', csvMoney(isNow.totalLiving), csvMoney(isPrev.totalLiving)], ['Earned − spent', csvMoney(isNow.net), csvMoney(isPrev.net)]];
    if (view === 'cash') return [['Cash-flow statement', rangeText(range), rangeText(prev)], ...cfNow.sections.flatMap((s) => [[s.label], ...s.lines.map((x) => [`  ${x.label}`, csvMoney(x.amount), csvMoney(cfPrev.sections.find((p) => p.key === s.key)?.lines.find((y) => y.key === x.key)?.amount ?? 0)])]), ['Left over', csvMoney(cfNow.leftOver), csvMoney(cfPrev.leftOver)]];
    if (view === 'trial') return [['Trial balance', asOf], ['Book', 'Type', 'Currency', 'Debit', 'Credit'], ...tb.rows.map((r) => [bookLabel(r.key, names), r.book, r.currency, csvMoney(r.debit), csvMoney(r.credit)]), ...Object.entries(tb.totals).map(([c, t]) => ['Total', '', c, csvMoney(t.debit), csvMoney(t.credit)])];
    return [['Category', 'Group', 'Months within budget', 'Average overrun', ...months.flatMap((m) => [`${m} actual`, `${m} budget`])], ...grid.map((r) => [r.name, r.group, `${r.hit}/${r.budgeted}`, csvMoney(r.avgOver), ...r.cells.flatMap((c) => [csvMoney(c.actual), csvMoney(c.budget)])])];
  };

  const sub: Record<View, string> = {
    balance: `What you owned and owed at the end of ${mLong(startMk)} and of ${mLong(range.to)}`,
    income: `What came in and what you consumed · ${rangeText(range)} vs ${rangeText(prev)}`,
    cash: `How earned − spent became what was left · ${rangeText(range)} vs ${rangeText(prev)}`,
    trial: `Every book's balance on ${asOf}: debits must equal credits`,
    budget: `Each budget month by month · ${rangeText(range)}`,
  };

  return (
    <div className="fit">
      <ReportHeader title="Statements" sub={sub[view]} rep={rep} csv={csv} />
      <div className="no-print" style={{ display: 'flex', overflowX: 'auto' }}>
        <Segmented label="Statement" value={view} onChange={setView} options={[
          { value: 'income', label: 'Income statement' }, { value: 'balance', label: 'Balance sheet' }, { value: 'cash', label: 'Cash flow' },
          { value: 'budget', label: 'Budget vs actual' }, { value: 'trial', label: 'Trial balance' }]} />
      </div>
      <div className="scroll-box fill print-area" tabIndex={0} aria-label="Statement">
        <div className="rq-page">
          {view === 'income' && (
            <Glass strong pad={16} className="rep-card">
              <div className="rep-head"><h2 className="card-h">Income statement <InfoTip text="Income by source minus living costs (purchases, bills, interest and fees; refunds lower them) by group and category. Saving, paying debt principal and lending aren't here: they move money, they don't consume it (see Cash flow)." /></h2></div>
              <StatementTable cols={[rangeText(range), rangeText(prev)]}>
                <Section label="Income" />
                {isNow.income.map((x) => <Row key={x.key} line={x} other={isPrev.income.find((y) => y.key === x.key)} />)}
                <Total label="Total income" a={isNow.totalIncome} b={isPrev.totalIncome} good="up" />
                <Section label="Living costs" />
                {isNow.living.map((x) => <Row key={x.key} line={x} other={isPrev.living.find((y) => y.key === x.key)} invert />)}
                <Total label="Total living costs" a={isNow.totalLiving} b={isPrev.totalLiving} good="down" />
                <Total label="Earned − spent" a={isNow.net} b={isPrev.net} good="up" strong />
              </StatementTable>
              {isNow.interest > 0 && <p className="small muted" style={{ margin: 0 }}>Interest and fees in living costs: <b className="money">{crc(isNow.interest)}</b> ({pct(isNow.interest / (isNow.totalIncome || 1))} of income).</p>}
            </Glass>
          )}

          {view === 'balance' && (
            <Glass strong pad={16} className="rep-card">
              <div className="rep-head"><h2 className="card-h">Balance sheet <InfoTip text="Month-end balances: a statement balance you entered wins over the ledger. Dollar accounts are in colones at today's rate. A card you owe on is a liability; a card in credit is an asset. Net worth = own − owe." /></h2></div>
              {!bsEnd ? <Empty>No accounts at the end of {mLong(range.to)}.</Empty> : (
                <StatementTable cols={[`End of ${mLabel(range.to)}`, `End of ${mLabel(startMk)}`]}>
                  <Section label="What you own" />
                  {bsEnd.assets.map((x) => <Row key={x.key} line={x} other={bsStart?.assets.find((y) => y.key === x.key)} />)}
                  <Total label="Total owned" a={bsEnd.totalAssets} b={bsStart?.totalAssets ?? 0} good="up" />
                  <Section label="What you owe" />
                  {bsEnd.liabilities.map((x) => <Row key={x.key} line={x} other={bsStart?.liabilities.find((y) => y.key === x.key)} invert />)}
                  <Total label="Total owed" a={bsEnd.totalLiabilities} b={bsStart?.totalLiabilities ?? 0} good="down" />
                  <Total label="Net worth" a={bsEnd.equity} b={bsStart?.equity ?? 0} good="up" strong />
                </StatementTable>
              )}
            </Glass>
          )}

          {view === 'cash' && (
            <Glass strong pad={16} className="rep-card">
              <div className="rep-head"><h2 className="card-h">Cash-flow statement <InfoTip text="Starts from what you earned minus what you consumed, then subtracts what went to savings, stock, debt and lending (and adds money that came in from loans or people). The bottom line is the same 'left over' as Home." /></h2></div>
              <StatementTable cols={[rangeText(range), rangeText(prev)]}>
                {cfNow.sections.map((s) => (
                  <SectionBlock key={s.key} label={s.label} lines={s.lines} other={cfPrev.sections.find((p) => p.key === s.key)?.lines} total={s.total} otherTotal={cfPrev.sections.find((p) => p.key === s.key)?.total ?? 0} />
                ))}
                <Total label="Left over" a={cfNow.leftOver} b={cfPrev.leftOver} good="up" strong />
              </StatementTable>
            </Glass>
          )}

          {view === 'budget' && (
            <Glass strong pad={16} className="rep-card">
              <div className="rep-head"><h2 className="card-h">Budget vs actual <InfoTip text="Each category with a budget, month by month: what you spent as a share of its budget. Green ≤ 90 %, amber up to 100 %, red over. Within = months at or under budget out of months budgeted. Worst first." /></h2></div>
              {!grid.length ? <Empty>No budgets in {rangeText(range)}. Set them in Budget.</Empty> : (
                <div className="rq-table-wrap">
                  <table className="rq-table rq-grid">
                    <thead><tr><th>Category</th>{months.map((m) => <th key={m} className="r">{mLabel(m)}</th>)}<th className="r">Within</th><th className="r">Avg over</th></tr></thead>
                    <tbody>{grid.map((r) => (
                      <tr key={r.categoryId}>
                        <td><b>{r.name}</b><div className="small faint">{r.group}</div></td>
                        {r.cells.map((c) => (
                          <td key={c.month} className={`r bg ${c.ratio === null ? '' : c.ratio <= 0.9 ? 'ok' : c.ratio <= 1 ? 'warn' : 'over'}`} title={`${mLong(c.month)}: ${crc(c.actual)} of ${crc(c.budget)}`}>
                            {c.ratio === null ? <span className="faint">—</span> : pct(c.ratio)}
                          </td>
                        ))}
                        <td className="r">{r.hit}/{r.budgeted}</td>
                        <td className="r money">{r.avgOver ? short(r.avgOver) : '—'}</td>
                      </tr>
                    ))}</tbody>
                  </table>
                </div>
              )}
            </Glass>
          )}

          {view === 'trial' && (
            <Glass strong pad={16} className="rep-card">
              <div className="rep-head"><h2 className="card-h">Trial balance <InfoTip text="Double-entry check: every movement posts equal amounts to two or more books, so across all books debits (positive balances) equal credits (negative), in each currency. Accounts and expenses are debits; what you owe, income and opening balances are credits. A mismatch would mean broken data." /></h2>
                <Pill tone={tb.balanced ? 'income' : 'expense'}>{tb.balanced ? 'Balanced' : 'Out of balance'}</Pill></div>
              <div className="rq-table-wrap">
                <table className="rq-table">
                  <thead><tr><th>Book</th><th>Type</th><th className="r">Debit</th><th className="r">Credit</th></tr></thead>
                  <tbody>
                    {tb.rows.map((r) => (
                      <tr key={`${r.key}|${r.currency}`}>
                        <td>{bookLabel(r.key, names)}{r.currency !== 'CRC' && <span className="small faint"> · {r.currency}</span>}</td>
                        <td className="small faint">{r.book}</td>
                        <td className="r money">{r.debit ? formatMoney(r.debit, r.currency as 'CRC') : ''}</td>
                        <td className="r money">{r.credit ? formatMoney(r.credit, r.currency as 'CRC') : ''}</td>
                      </tr>
                    ))}
                    {Object.entries(tb.totals).map(([c, t]) => (
                      <tr key={c} className="rq-total"><td><b>Total {c}</b></td><td /><td className="r money"><b>{formatMoney(t.debit, c as 'CRC')}</b></td><td className="r money"><b>{formatMoney(t.credit, c as 'CRC')}</b></td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Glass>
          )}
        </div>
      </div>
    </div>
  );
}

function StatementTable({ cols, children }: { cols: [string, string]; children: ReactNode }) {
  return (
    <div className="rq-table-wrap">
      <table className="rq-table rq-stmt">
        <thead><tr><th /><th className="r">{cols[0]}</th><th className="r">{cols[1]}</th><th className="r">Change</th></tr></thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

const Section = ({ label }: { label: string }) => <tr className="rq-sec"><td colSpan={4}>{label}</td></tr>;

function Delta({ a, b, good }: { a: number; b: number; good: 'up' | 'down' }) {
  const d = a - b;
  if (Math.abs(d) < 100) return <span className="faint">—</span>;
  const better = good === 'up' ? d > 0 : d < 0;
  return <span style={{ color: better ? 'var(--income)' : 'var(--expense)' }}>{d > 0 ? '+' : '−'}{short(Math.abs(d))}</span>;
}

/** A line with optional children (click to open). `invert`: a rise is bad (costs, debts). */
function Row({ line, other, invert, depth = 0 }: { line: Line; other?: Line; invert?: boolean; depth?: number }) {
  const [open, setOpen] = useState(false);
  const kids = line.children?.length ? line.children : null;
  return (
    <>
      <tr className={depth ? 'rq-child' : ''}>
        <td style={{ paddingLeft: 8 + depth * 18 }}>
          {kids ? <button type="button" className="rq-toggle" aria-expanded={open} onClick={() => setOpen(!open)}><ChevronRight size={13} aria-hidden style={{ transform: open ? 'rotate(90deg)' : undefined }} />{line.label}</button> : line.label}
        </td>
        <td className="r money">{crc(line.amount)}</td>
        <td className="r money faint">{other ? crc(other.amount) : '—'}</td>
        <td className="r money"><Delta a={line.amount} b={other?.amount ?? 0} good={invert ? 'down' : 'up'} /></td>
      </tr>
      {open && kids?.map((c) => <Row key={c.key} line={c} other={other?.children?.find((y) => y.key === c.key)} invert={invert} depth={depth + 1} />)}
    </>
  );
}

function Total({ label, a, b, good, strong }: { label: string; a: number; b: number; good: 'up' | 'down'; strong?: boolean }) {
  return (
    <tr className={`rq-total ${strong ? 'strong' : ''}`}>
      <td><b>{label}</b></td><td className="r money"><b>{crc(a)}</b></td><td className="r money faint">{crc(b)}</td><td className="r money"><Delta a={a} b={b} good={good} /></td>
    </tr>
  );
}

function SectionBlock({ label, lines, other, total, otherTotal }: { label: string; lines: Line[]; other?: Line[]; total: number; otherTotal: number }) {
  return (
    <>
      <Section label={label} />
      {lines.map((x) => <Row key={x.key} line={x} other={other?.find((y) => y.key === x.key)} />)}
      {lines.length > 1 && <Total label={`Net ${label.toLowerCase()}`} a={total} b={otherTotal} good="up" />}
    </>
  );
}
