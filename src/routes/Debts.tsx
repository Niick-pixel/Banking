import { RepairBanner } from './RepairBanner';
import { Link } from 'react-router-dom';
import { peopleSummary } from '../domain/people';
import { isPersonDebt } from '../domain/rules';
import { useMemo, useState } from 'react';
import { DebtHistory, LoanPictureCard } from './DebtMoney';
import { useLedger } from '../app/data';
import { Glass, Money, Pill } from '../design/components';
import { PageHeader, Sheet } from '../ui/Sheet';
import { LendingPanel } from './Lending';
import { CardsWidget, useCards } from './CardsWidget';
import { InfoTip } from '../design/components/InfoTip';
import { debtStatus } from '../domain/ledger';
import { accelerate, amortize, debtServiceRatio, loanPicture, nextPaymentDate, payoffStrategy, scenarios, selfLoanProgress } from '../domain/debts';
import { commitmentForMonth } from '../domain/installments';
import { budgetFor } from '../domain/tracker';
import { deleteDebt, deleteTransaction, newId, saveDebt, saveSelfLoan } from '../db/repo';
import type { Debt, SelfLoan } from '../domain/schemas';
import { formatMoney, parseAmountInput } from '../lib/money';
import { formatDateCR, todayISO } from '../lib/dates';
import { PayDebtForm } from './PayDebt';

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const dateOrDash = (d?: string) => (d ? formatDateCR(d) : '—');

export function useAvgIncome() {
  const l = useLedger();
  return useMemo(() => {
    const months = [...l.flows.values()].filter((f) => f.income > 0);
    return months.length ? Math.round(months.reduce((s, f) => s + f.income, 0) / months.length) : 0;
  }, [l.flows]);
}

type SheetState = { kind: 'pay'; debt: Debt } | { kind: 'edit'; debt?: Debt } | { kind: 'confirm'; debt: Debt } | { kind: 'adjust'; debt: Debt; gap: number } | { kind: 'loan'; loan?: SelfLoan } | { kind: 'delete'; debt: Debt } | null;

export default function Debts() {
  const l = useLedger();
  const today = todayISO();
  const avgIncome = useAvgIncome();
  const [sheet, setSheet] = useState<SheetState>(null);
  const [budgetRaw, setBudgetRaw] = useState('');

  const cards = useCards();
  const people = peopleSummary(l.debts, l.transactions, l.pots, l.balances);
  const active = l.debts.filter((d) => d.status !== 'paid');
  const status = new Map(l.debts.map((d) => [d.id, debtStatus(d, l.transactions)]));
  const totalOwed = active.reduce((s, d) => s + Math.max(0, status.get(d.id)!.balance), 0);
  const [y, m] = today.split('-').map(Number) as [number, number];
  const cuotas = commitmentForMonth(l.installments, y, m);
  const planned = active.reduce((s, d) => s + (status.get(d.id)!.balance > 0 ? d.plannedMonthlyPayment ?? 0 : 0), 0);
  const rentCat = l.categories.find((c) => /rent|alquiler/i.test(c.name));
  const rent = rentCat ? budgetFor(l.budgets, rentCat.id, today.slice(0, 7)) : 0;
  const dsti = debtServiceRatio(planned + cuotas, rent, avgIncome);
  const payoffs = active.map((d) => {
    const st = status.get(d.id)!;
    return d.plannedMonthlyPayment && st.balance > 0 ? amortize(st.balance, d.annualRateBps, d.plannedMonthlyPayment, nextPaymentDate(d, today)) : null;
  });
  // Same "paid off by" as each loan card and the Funds page: money already saved in a loan's fund is covered.
  const pics = active.map((d) => { const f = d.fundPotId ? l.pot.get(d.fundPotId) : undefined; return loanPicture(d, l.transactions, f ? l.balances.get(f.accountId)?.pots.get(f.id) ?? 0 : 0, today); });
  const debtFreeBy = pics.every((p) => !p.never && (p.owed === 0 || p.payoffDate)) ? pics.map((p) => p.payoffDate).filter(Boolean).sort().at(-1) : undefined;
  const loans = selfLoanProgress(l.selfLoans ?? [], l.transactions, l.categories);
  // Cards join the plan with their rate (if set) and an estimated minimum payment: 5% of the balance, at least ₡10,000.
  const cardMin = (owed: number) => Math.min(owed, Math.max(Math.round(owed * 0.05), 1_000_000));
  const cardDebts = cards.cards.filter((c) => c.owed > 0 && c.account.currency === 'CRC').map((c) => ({ id: c.account.id, balance: c.owed, annualRateBps: c.account.cardAnnualRateBps ?? 0, minPayment: cardMin(c.owed) }));
  const strategyDebts = [...active.filter((d) => status.get(d.id)!.balance > 0).map((d) => ({ id: d.id, balance: status.get(d.id)!.balance, annualRateBps: d.annualRateBps, minPayment: d.plannedMonthlyPayment ?? 0 })), ...cardDebts];
  const nameOf = (id: string) => l.debts.find((d) => d.id === id)?.creditor ?? l.account.get(id)?.name ?? '';
  const stratBudget = parseAmountInput(budgetRaw, 'CRC') ?? planned + cardDebts.reduce((s, c) => s + c.minPayment, 0);

  return (
    <div className="fit">
      <PageHeader title="Debts" sub="Credit cards on the left, the money you owe on the right, money you lent at the bottom.">
        <button className="btn" onClick={() => setSheet({ kind: 'loan' })}>+ Self-loan</button>
      </PageHeader>

      <RepairBanner />
      <div className="debts-kpis">
        <Glass pad={16}><div className="small muted">Total owed <InfoTip text="Your loans plus everything owed on your credit cards." /></div><Money amount={totalOwed + cards.totalOwed} size={26} weight={750} tone="debt" />
          {cards.totalOwed > 0 && <div className="small muted">{formatMoney(totalOwed, 'CRC')} loans + {formatMoney(cards.totalOwed, 'CRC')} cards</div>}</Glass>
        <Glass pad={16}><div className="small muted">Monthly debt service</div><Money amount={planned + cuotas} size={26} weight={750} />
          <div className="small muted">{formatMoney(planned, 'CRC')} planned{cuotas ? ` + ${formatMoney(cuotas, 'CRC')} Tasa Cero` : ''}</div></Glass>
        <Glass pad={16}><div className="small muted">Of your income</div>
          <div style={{ fontSize: 26, fontWeight: 750 }} className="money">{avgIncome ? pct(dsti.ratio) : '—'}</div>
          {avgIncome > 0 && <div className="small"><Pill tone={dsti.level === 'high' ? 'expense' : dsti.level === 'warn' ? 'debt' : 'income'}>{dsti.level === 'ok' ? 'Healthy' : dsti.level === 'warn' ? 'Above 20%' : 'Above 36% with rent'}</Pill> <span className="muted">{pct(dsti.withRent)} incl. rent</span></div>}</Glass>
        <Glass pad={16}><div className="small muted">Debt-free by</div><div style={{ fontSize: 26, fontWeight: 750 }}>{totalOwed === 0 ? 'Now 🎉' : dateOrDash(debtFreeBy)}</div>
          {totalOwed > 0 && !debtFreeBy && <div className="small muted">Set a monthly payment on each debt</div>}</Glass>
      </div>

      <div className="debts-grid fill">
      <div className="scroll-box debts-col" tabIndex={0} aria-label="Credit cards">
        <CardsWidget />
        {strategyDebts.length >= 2 && (
          <Glass strong style={{ display: 'grid', gap: 12 }}>
            <h2 style={{ margin: 0, fontSize: 18 }}>Several debts: which first?</h2>
            <div className="field" style={{ maxWidth: 280 }}><label htmlFor="st-b">Total I can pay per month</label>
              <input id="st-b" className="input" inputMode="decimal" placeholder={formatMoney(planned, 'CRC')} value={budgetRaw} onChange={(e) => setBudgetRaw(e.target.value)} /></div>
            <table className="table"><thead><tr><th>Strategy</th><th>Pays first</th><th className="num">Months</th><th className="num">Total interest</th></tr></thead>
              <tbody>{(['avalanche', 'snowball'] as const).map((k) => { const r = payoffStrategy(strategyDebts, stratBudget, k); return (
                <tr key={k}><td>{k === 'avalanche' ? 'Avalanche (highest rate first)' : 'Snowball (smallest balance first)'}</td>
                  <td>{nameOf(r.order[0] ?? '')}</td>
                  <td className="num">{r.never ? 'never' : r.months}</td><td className="num">{r.never ? '—' : formatMoney(r.totalInterest, 'CRC')}</td></tr>); })}</tbody></table>
            <p className="small muted" style={{ margin: 0 }}>Avalanche always costs the least interest. Snowball clears a debt sooner, which some people find motivating.{cardDebts.length ? ` Credit cards are included with an estimated minimum payment (5% of the balance, at least ₡10,000)${cards.cards.some((c) => c.owed > 0 && c.account.cardAnnualRateBps === undefined) ? '; add each card\'s interest rate (Edit on the card) for a real comparison' : ''}.` : ''}</p>
          </Glass>
        )}
      </div>

      <div className="scroll-box debts-col" tabIndex={0} aria-label="Money I owe">
        <div className="debts-col-head">
          <h2 className="card-h" style={{ margin: 0 }}>Money I owe <InfoTip text="Loans and people you owe. Edit one to change its amount, rate or monthly payment; delete one you added by mistake; mark it paid off when it ends." /></h2>
          <span className="money" style={{ marginLeft: 'auto', fontWeight: 700, color: 'var(--debt)' }}>{formatMoney(totalOwed, 'CRC')}</span>
          <button className="btn btn-sm btn-primary" onClick={() => setSheet({ kind: 'edit' })}>+ Debt</button>
        </div>
        {people.map((p) => (
          <Glass key={p.debt.id} pad={16} className="person-link-card">
            <Link to="/people" className="person-link" style={{ display: 'flex', gap: 12, alignItems: 'center', textDecoration: 'none', color: 'inherit' }}>
              <span style={{ flex: 1 }}><b>{p.name}</b><div className="small muted">You owe {formatMoney(p.owed, 'CRC')}{p.setAside ? ` · ${formatMoney(p.setAside, 'CRC')} set aside` : ''}</div></span>
              <span style={{ textAlign: 'right' }}><span className="small muted">Still to pay</span><br /><Money amount={p.stillToPay} tone="debt" size={20} weight={750} /></span>
              <span aria-hidden>›</span>
            </Link>
            <div className="debt-actions">
              <button className="btn btn-sm btn-ghost" onClick={() => setSheet({ kind: 'edit', debt: p.debt })}>Edit</button>
              <button className="btn btn-sm btn-ghost" onClick={() => setSheet({ kind: 'delete', debt: p.debt })}>Delete</button>
            </div>
          </Glass>
        ))}
        {active.map((d, i) => isPersonDebt(d) ? null : <DebtCard key={d.id} debt={d} payoff={payoffs[i] ?? null} avgIncome={avgIncome} onSheet={setSheet} />)}
        {active.length === 0 && <Glass><p className="muted" style={{ margin: 0 }}>You don't owe anyone. Use "+ Debt" to add a loan.</p></Glass>}

        {loans.length > 0 && <Glass strong style={{ display: 'grid', gap: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}><h2 style={{ margin: 0, fontSize: 18 }}>Self-loans to replenish</h2><button className="btn btn-sm" style={{ marginLeft: 'auto' }} onClick={() => setSheet({ kind: 'loan' })}>+ Self-loan</button></div>
          <p className="small muted" style={{ margin: 0 }}>Money borrowed from your own savings. Not counted as debt in net worth, because the savings balance already shows it's gone. Deposits in a "Replenish" savings category count toward the oldest open loan first.</p>
          <table className="table"><thead><tr><th>What</th><th className="num">Borrowed</th><th className="num">Put back</th><th className="num">To replenish</th><th>Plan</th><th /></tr></thead>
            <tbody>{loans.map((p) => (
              <tr key={p.loan.id}>
                <td>{p.loan.description}{p.loan.borrowedOn && <div className="small muted">{formatDateCR(p.loan.borrowedOn)}</div>}</td>
                <td className="num">{formatMoney(p.loan.amount, 'CRC')}</td><td className="num">{formatMoney(p.putBack, 'CRC')}</td>
                <td className="num">{p.done ? <Pill tone="income">✓ Replenished</Pill> : <b className="money">{formatMoney(p.remaining, 'CRC')}</b>}</td>
                <td className="small">{p.loan.plannedSource}{p.loan.plannedDate && ` · ${formatDateCR(p.loan.plannedDate)}`}</td>
                <td><button className="btn btn-sm" onClick={() => setSheet({ kind: 'loan', loan: p.loan })}>Edit</button></td>
              </tr>))}</tbody></table>
        </Glass>}

        {l.debts.some((d) => d.status === 'paid') && (
          <Glass style={{ display: 'grid', gap: 6 }}><b>Paid off</b>
            {l.debts.filter((d) => d.status === 'paid').map((d) => (
              <div key={d.id} className="sum-row"><span>{d.creditor}</span><span className="small faint">{formatMoney(d.originalAmount, 'CRC')}</span>
                <span className="debt-actions"><button className="btn btn-sm btn-ghost" onClick={() => setSheet({ kind: 'edit', debt: d })}>Edit</button><button className="btn btn-sm btn-ghost" onClick={() => setSheet({ kind: 'delete', debt: d })}>Delete</button></span></div>
            ))}
          </Glass>
        )}
      </div>
      </div>
      <div className="debts-lent"><LendingPanel compact /></div>

      <Sheet open={!!sheet} onClose={() => setSheet(null)} title={!sheet ? '' : sheet.kind === 'pay' ? `Pay ${sheet.debt.creditor}` : sheet.kind === 'edit' ? (sheet.debt ? 'Edit debt' : 'New debt') : sheet.kind === 'confirm' ? 'Confirm balance' : sheet.kind === 'adjust' ? 'Adjust balance' : sheet.kind === 'delete' ? `Delete ${sheet.debt.creditor}?` : sheet.loan ? 'Edit self-loan' : 'New self-loan'}>
        {sheet?.kind === 'pay' && <PayDebtForm debt={sheet.debt} onDone={() => setSheet(null)} />}
        {sheet?.kind === 'edit' && <DebtForm debt={sheet.debt} onDone={() => setSheet(null)} />}
        {sheet?.kind === 'confirm' && <ConfirmForm debt={sheet.debt} onDone={() => setSheet(null)} />}
        {sheet?.kind === 'adjust' && <AdjustForm debt={sheet.debt} gap={sheet.gap} onDone={() => setSheet(null)} />}
        {sheet?.kind === 'delete' && <DeleteDebt debt={sheet.debt} onDone={() => setSheet(null)} />}
        {sheet?.kind === 'loan' && <SelfLoanForm loan={sheet.loan} onDone={() => setSheet(null)} />}
      </Sheet>
    </div>
  );
}

/** Every payment logged against this debt, so a wrong or test one can be found and removed. */
function PaymentsLogged({ debt }: { debt: Debt }) {
  const l = useLedger();
  type Row = { id: string; date: string; label: string; from: string; amount: number; del: () => void };
  const rows: Row[] = [
    ...l.transactions.flatMap((t): Row[] => t.kind === 'debt_payment' && t.debtId === debt.id ? [{
      id: t.id, date: t.date, label: t.description || 'Payment', amount: t.amount,
      from: `${l.account.get(t.from.accountId)?.name ?? ''}${t.from.potId ? ` · ${l.pot.get(t.from.potId)?.name ?? ''}` : ''}`,
      del: () => { void deleteTransaction(t.id); },
    }] : []),
    ...(debt.adjustments ?? []).map((x) => ({ id: x.id, date: x.date, label: x.note || 'Paid before tracking', from: 'no money moved in the app', amount: x.amount,
      del: () => { void saveDebt({ ...debt, adjustments: (debt.adjustments ?? []).filter((y) => y.id !== x.id) }); } })),
  ].sort((a, b) => b.date.localeCompare(a.date));
  if (!rows.length) return <p className="small muted" style={{ margin: 0 }}>No payments logged yet, so you owe the full {formatMoney(debt.originalAmount, 'CRC')}.</p>;
  const total = rows.reduce((s0, r) => s0 + r.amount, 0);
  return (
    <details className="debt-pays">
      <summary><b>Payments logged</b> <span className="small muted">{rows.length} · {formatMoney(total, 'CRC')} paid · tap to check them</span></summary>
      <p className="small muted" style={{ margin: '6px 0' }}>Still owed = {formatMoney(debt.originalAmount, 'CRC')} borrowed − what these payments paid off{debt.annualRateBps ? ' (the interest part of each payment does not lower it)' : ''}. If one never happened (a test, a duplicate), delete it: the debt and the account or fund it came from go back.</p>
      <ul>{rows.map((r) => (
        <li key={r.id}>
          <span className="small faint">{formatDateCR(r.date)}</span>
          <span style={{ flex: 1, minWidth: 0 }}>{r.label}<span className="small faint"> · {r.from}</span></span>
          <b className="money">{formatMoney(r.amount, 'CRC')}</b>
          <button className="btn btn-sm btn-ghost" onClick={() => { if (confirm(`Delete this ${formatMoney(r.amount, 'CRC')} payment from ${formatDateCR(r.date)}? Only if the money was never sent.`)) r.del(); }}>Didn't happen · delete</button>
        </li>
      ))}</ul>
    </details>
  );
}

function DebtCard({ debt, payoff, avgIncome, onSheet }: { debt: Debt; payoff: ReturnType<typeof amortize> | null; avgIncome: number; onSheet: (s: SheetState) => void }) {
  const l = useLedger();
  const today = todayISO();
  const st = debtStatus(debt, l.transactions);
  const [showScen, setShowScen] = useState(false);
  const [extraRaw, setExtraRaw] = useState('');
  const extra = parseAmountInput(extraRaw, 'CRC');
  const first = nextPaymentDate(debt, today);
  const acc = extra && debt.plannedMonthlyPayment && st.balance > 0 ? accelerate(st.balance, debt.annualRateBps, debt.plannedMonthlyPayment, extra, first) : null;
  const done = Math.max(0, Math.min(1, 1 - st.balance / debt.originalAmount));
  const fund = debt.fundPotId ? l.pot.get(debt.fundPotId) : undefined;
  const fundBal = fund ? l.balances.get(fund.accountId)?.pots.get(fund.id) ?? 0 : 0;
  // The classic mix-up: the balance you confirmed already subtracts what's saved in the fund.
  const savedCountedAsPaid = !!fund && !!debt.confirmedBalance && st.gapVsConfirmed < 0 && Math.abs(-st.gapVsConfirmed - fundBal) <= 100;
  const ck = debt.checklist ?? {};
  const toggle = (k: 'writtenAgreement' | 'transferOnly') => void saveDebt({ ...debt, checklist: { ...ck, [k]: !ck[k] } });

  return (
    <Glass strong style={{ display: 'grid', gap: 12 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', alignItems: 'flex-start' }}>
        <div>
          <div style={{ fontWeight: 750, fontSize: 18 }}>{debt.creditor}</div>
          <div className="small muted">{{ family: 'Family', bank: 'Bank', credit_card: 'Credit card', financing: 'Financing' }[debt.kind]} · {(debt.annualRateBps / 100).toFixed(2)}% a year{debt.annualRateBps === 0 && ' (no interest)'} · original {formatMoney(debt.originalAmount, 'CRC')}</div>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="btn btn-primary btn-sm" title="Log money you actually sent. It lowers what you owe and takes the money out of your account or fund." onClick={() => onSheet({ kind: 'pay', debt })}>I paid…</button>
          <button className="btn btn-sm" onClick={() => onSheet({ kind: 'confirm', debt })}>Confirm balance</button>
          <button className="btn btn-sm btn-ghost" onClick={() => onSheet({ kind: 'edit', debt })}>Edit</button>
          <button className="btn btn-sm btn-ghost" onClick={() => onSheet({ kind: 'delete', debt })}>Delete</button>
        </div>
      </div>

      <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, flexWrap: 'wrap' }}>
        <Money amount={st.balance} size={34} weight={800} tone="debt" />
        <span className="muted small">still owed · {Math.round(done * 100)}% paid</span>
      </div>
      <LoanPictureCard debt={debt} />

      {savedCountedAsPaid ? (
        <div className="glass" style={{ padding: 14, borderColor: 'var(--debt)', display: 'grid', gap: 8 }}>
          <span>You confirmed <b>{formatMoney(debt.confirmedBalance!.amount, 'CRC')}</b>, which is what's left <b>after</b> the {formatMoney(-st.gapVsConfirmed, 'CRC')} saved in {fund!.name}. Saved isn't paid yet: did you already give that money to {debt.creditor.split(/\s[-–]\s/)[0]}?</span>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button className="btn btn-sm btn-primary" onClick={() => onSheet({ kind: 'pay', debt })}>Yes, I gave it: pay from {fund!.name}</button>
            <button className="btn btn-sm" onClick={() => void saveDebt({ ...debt, confirmedBalance: { date: today, amount: st.balance } })}>No, it's still saved: I owe {formatMoney(st.balance, 'CRC')}</button>
          </div>
        </div>
      ) : st.gapVsConfirmed !== 0 && debt.confirmedBalance && (
        <div className="glass" style={{ padding: 14, borderColor: 'var(--debt)', display: 'grid', gap: 8 }}>
          <span>You confirmed <b>{formatMoney(debt.confirmedBalance.amount, 'CRC')}</b> on {formatDateCR(debt.confirmedBalance.date)}, but the ledger says <b>{formatMoney(debt.confirmedBalance.amount - st.gapVsConfirmed, 'CRC')}</b>. {formatMoney(Math.abs(st.gapVsConfirmed), 'CRC')} {st.gapVsConfirmed < 0 ? 'of payments is missing' : 'more is owed than the ledger shows'}.</span>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button className="btn btn-sm" onClick={() => onSheet({ kind: 'pay', debt })}>Log the missing payment</button>
            <button className="btn btn-sm" onClick={() => onSheet({ kind: 'adjust', debt, gap: st.gapVsConfirmed })}>It was paid before tracking (no money moved now)</button>
            <button className="btn btn-sm btn-ghost" onClick={() => void saveDebt({ ...debt, confirmedBalance: { date: today, amount: st.balance } })}>The app is right: I owe {formatMoney(st.balance, 'CRC')}</button>
          </div>
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 }} className="small">
        <div><div className="muted">Next payment</div><b>{formatDateCR(first)}</b></div>
        <div><div className="muted">Interest still to pay</div><b className="money">{payoff && !payoff.never ? formatMoney(payoff.totalInterest, 'CRC') : '—'}</b></div>
      </div>

      {fund && <DebtHistory debt={debt} limit={4} />}
      <PaymentsLogged debt={debt} />

      {st.balance > 0 && (
        <details open={showScen} onToggle={(e) => setShowScen((e.target as HTMLDetailsElement).open)}>
          <summary style={{ cursor: 'pointer', fontWeight: 650 }}>How fast can I pay it off? (scenarios & extra payments)</summary>
          <div style={{ display: 'grid', gap: 12, marginTop: 10 }}>
            <div style={{ overflowX: 'auto' }}>
              <table className="table">
                <thead><tr><th>Term</th><th className="num">Monthly</th><th className="num">Total repaid</th><th className="num">Interest</th><th className="num">% of income</th><th>Verdict</th></tr></thead>
                <tbody>{scenarios(st.balance, debt.annualRateBps, avgIncome, first).map((s) => (
                  <tr key={s.months}><td>{s.months} months</td><td className="num">{formatMoney(s.payment, 'CRC')}</td><td className="num">{formatMoney(s.totalRepaid, 'CRC')}</td><td className="num">{formatMoney(s.interest, 'CRC')}</td>
                    <td className="num">{avgIncome ? pct(s.pctOfIncome) : '—'}</td><td>{avgIncome ? <Pill tone={s.verdict === 'Too tight' ? 'expense' : s.verdict === 'Aggressive' ? 'debt' : 'income'}>{s.verdict}</Pill> : '—'}</td></tr>))}</tbody>
              </table>
            </div>
            {debt.plannedMonthlyPayment ? (
              <div style={{ display: 'flex', gap: 12, alignItems: 'end', flexWrap: 'wrap' }}>
                <div className="field" style={{ width: 200 }}><label htmlFor={`x-${debt.id}`}>Extra per month</label><input id={`x-${debt.id}`} className="input" inputMode="decimal" placeholder="e.g. 20k" value={extraRaw} onChange={(e) => setExtraRaw(e.target.value)} /></div>
                {acc && !acc.faster.never && <p style={{ margin: 0 }}>Paying {formatMoney(debt.plannedMonthlyPayment + extra!, 'CRC')} a month clears it by <b>{dateOrDash(acc.faster.payoffDate)}</b>: <b>{acc.monthsSaved}</b> month(s) sooner{acc.interestSaved > 0 && <>, saving <b className="money">{formatMoney(acc.interestSaved, 'CRC')}</b> in interest</>}.</p>}
              </div>
            ) : <p className="small muted" style={{ margin: 0 }}>Set a monthly payment (Edit) to use the accelerator.</p>}
          </div>
        </details>
      )}

      {debt.kind === 'family' && (
        <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }} className="small" role="group" aria-label="Family loan checklist">
          <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}><input type="checkbox" checked={!!ck.writtenAgreement} onChange={() => toggle('writtenAgreement')} /> Written agreement</label>
          <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}><input type="checkbox" checked={!!ck.transferOnly} onChange={() => toggle('transferOnly')} /> Pay only by transfer (leaves a record)</label>
          <span>{ck.fixedPaymentDay ? `✓ Fixed payment day: ${ck.fixedPaymentDay}` : <span className="muted">No fixed payment day (set it in Edit)</span>}</span>
        </div>
      )}
    </Glass>
  );
}

/** Delete a debt, or (kinder to your history) mark it paid off. */
function DeleteDebt({ debt, onDone }: { debt: Debt; onDone: () => void }) {
  const l = useLedger();
  const linked = l.transactions.filter((t) => (t.kind === 'debt_payment' || t.kind === 'debt_draw') && t.debtId === debt.id);
  const sum = linked.reduce((s0, t) => s0 + (t.kind === 'debt_payment' || t.kind === 'debt_draw' ? t.amount : 0), 0);
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      {linked.length === 0
        ? <p style={{ margin: 0 }}>Nothing is logged against <b>{debt.creditor}</b>, so deleting it changes no balance.</p>
        : <p style={{ margin: 0 }}><b>{debt.creditor}</b> has {linked.length} movement(s) logged against it ({formatMoney(sum, 'CRC')}). If the debt really existed and just ended, <b>mark it paid off</b>: it leaves your active debts and its history stays. Delete only a debt added by mistake: its movements go too, and their money returns to the accounts they came from.</p>}
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
        {debt.status !== 'paid' && <button className="btn" onClick={() => void saveDebt({ ...debt, status: 'paid' }).then(onDone)}>Mark paid off</button>}
        <button className="btn" style={{ color: 'var(--expense)' }} onClick={() => void deleteDebt(debt.id, true).then(onDone)}>{linked.length ? `Delete it and its ${linked.length} movement(s)` : 'Delete'}</button>
      </div>
    </div>
  );
}

function DebtForm({ debt, onDone }: { debt?: Debt; onDone: () => void }) {
  const l = useLedger();
  const now = Date.now();
  const [d, setD] = useState<Debt>(debt ?? { id: newId(), creditor: '', kind: 'family', currency: 'CRC', originalAmount: 0, annualRateBps: 0, startDate: todayISO(), status: 'active', checklist: {}, notes: '', adjustments: [], createdAt: now, updatedAt: now });
  const [orig, setOrig] = useState(d.originalAmount ? String(d.originalAmount / 100) : '');
  const [rate, setRate] = useState(String(d.annualRateBps / 100));
  const [pay, setPay] = useState(d.plannedMonthlyPayment ? String(d.plannedMonthlyPayment / 100) : '');
  const [err, setErr] = useState('');
  async function save() {
    const o = parseAmountInput(orig, 'CRC');
    if (!o) return setErr('Enter the original amount');
    const r = Number(rate.replace(',', '.'));
    if (!Number.isFinite(r) || r < 0) return setErr('Rate must be a number like 8 or 0');
    const p = pay.trim() ? parseAmountInput(pay, 'CRC') : undefined;
    if (p === null) return setErr('Can’t read the monthly payment');
    try { await saveDebt({ ...d, originalAmount: o, annualRateBps: Math.round(r * 100), plannedMonthlyPayment: p ?? undefined }); onDone(); } catch (e) { setErr(String(e)); }
  }
  return (
    <form onSubmit={(e) => { e.preventDefault(); void save(); }} style={{ display: 'grid', gap: 12 }}>
      <div className="field"><label htmlFor="df-c">Owed to</label><input id="df-c" className="input" required value={d.creditor} onChange={(e) => setD({ ...d, creditor: e.target.value })} /></div>
      <div className="grid2">
        <div className="field"><label htmlFor="df-k">Kind</label><select id="df-k" className="input" value={d.kind} onChange={(e) => setD({ ...d, kind: e.target.value as Debt['kind'] })}><option value="family">Family / friend</option><option value="bank">Bank loan</option><option value="credit_card">Credit card</option><option value="financing">Store financing</option></select></div>
        <div className="field"><label htmlFor="df-s">Started</label><input id="df-s" className="input" type="date" value={d.startDate} onChange={(e) => setD({ ...d, startDate: e.target.value })} /></div>
      </div>
      <div className="grid2">
        <div className="field"><label htmlFor="df-o">Original amount</label><input id="df-o" className="input" inputMode="decimal" value={orig} onChange={(e) => setOrig(e.target.value)} /></div>
        <div className="field"><label htmlFor="df-r">Annual rate %</label><input id="df-r" className="input" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} /></div>
      </div>
      <div className="grid2">
        <div className="field"><label htmlFor="df-p">Planned monthly payment</label><input id="df-p" className="input" inputMode="decimal" value={pay} onChange={(e) => setPay(e.target.value)} /></div>
        <div className="field"><label htmlFor="df-day">Fixed payment day</label><input id="df-day" className="input" type="number" min={1} max={31} value={d.checklist?.fixedPaymentDay ?? ''} onChange={(e) => setD({ ...d, checklist: { ...d.checklist, fixedPaymentDay: e.target.value ? Number(e.target.value) : undefined } })} /></div>
      </div>
      <div className="field"><label htmlFor="df-f">Money set aside for it in</label>
        <select id="df-f" className="input" value={d.fundPotId ?? ''} onChange={(e) => setD({ ...d, fundPotId: e.target.value || undefined })}><option value="">No fund</option>{l.pots.map((p) => <option key={p.id} value={p.id}>{l.account.get(p.accountId)?.name} · {p.name}</option>)}</select></div>
      <div className="field"><label htmlFor="df-cat">Payment category</label>
        <select id="df-cat" className="input" value={d.categoryId ?? ''} onChange={(e) => setD({ ...d, categoryId: e.target.value || undefined })}><option value="">Default</option>{l.categories.filter((c) => c.group === 'Debt Service').map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
      <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}><input type="checkbox" checked={d.status === 'paid'} onChange={(e) => setD({ ...d, status: e.target.checked ? 'paid' : 'active' })} /> Paid off (hide from active debts)</label>
      {err && <p role="alert" style={{ color: 'var(--expense)', margin: 0 }}>{err}</p>}
      <div style={{ display: 'flex', justifyContent: 'flex-end' }}><button className="btn btn-primary" type="submit">Save</button></div>
    </form>
  );
}

function ConfirmForm({ debt, onDone }: { debt: Debt; onDone: () => void }) {
  const [raw, setRaw] = useState(debt.confirmedBalance ? String(debt.confirmedBalance.amount / 100) : '');
  const [date, setDate] = useState(todayISO());
  return (
    <form onSubmit={(e) => { e.preventDefault(); const a = parseAmountInput(raw, 'CRC'); if (a !== null) void saveDebt({ ...debt, confirmedBalance: { date, amount: a } }).then(onDone); }} style={{ display: 'grid', gap: 12 }}>
      <p className="small muted" style={{ margin: 0 }}>What does {debt.creditor} (or the statement) say you owe? The app compares this with your logged payments and flags any gap.</p>
      <div className="grid2">
        <div className="field"><label htmlFor="cf-a">Balance owed</label><input id="cf-a" data-autofocus className="input" inputMode="decimal" value={raw} onChange={(e) => setRaw(e.target.value)} /></div>
        <div className="field"><label htmlFor="cf-d">As of</label><input id="cf-d" className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></div>
      </div>
      <div style={{ display: 'flex', justifyContent: 'flex-end' }}><button className="btn btn-primary" type="submit">Confirm</button></div>
    </form>
  );
}

function AdjustForm({ debt, gap, onDone }: { debt: Debt; gap: number; onDone: () => void }) {
  const [note, setNote] = useState('Paid before tracking started');
  const amount = -gap; // positive reduces the debt
  return (
    <form onSubmit={(e) => { e.preventDefault(); void saveDebt({ ...debt, adjustments: [...(debt.adjustments ?? []), { id: newId(), date: debt.confirmedBalance?.date ?? todayISO(), amount, note }] }).then(onDone); }} style={{ display: 'grid', gap: 12 }}>
      <p style={{ margin: 0 }}>This {amount > 0 ? 'lowers' : 'raises'} the debt by <b>{formatMoney(Math.abs(amount), 'CRC')}</b> without touching any account, income or expenses. Use it only for payments made before you started tracking, or for amounts that were forgiven or added.</p>
      <div className="field"><label htmlFor="ad-n">Reason</label><input id="ad-n" className="input" value={note} onChange={(e) => setNote(e.target.value)} /></div>
      <div style={{ display: 'flex', justifyContent: 'flex-end' }}><button className="btn btn-primary" type="submit">Adjust</button></div>
    </form>
  );
}

function SelfLoanForm({ loan, onDone }: { loan?: SelfLoan; onDone: () => void }) {
  const l = useLedger();
  const now = Date.now();
  const [s, setS] = useState<SelfLoan>(loan ?? { id: newId(), description: '', currency: 'CRC', amount: 0, plannedSource: '', status: 'open', notes: '', createdAt: now, updatedAt: now });
  const [raw, setRaw] = useState(s.amount ? String(s.amount / 100) : '');
  const [err, setErr] = useState('');
  async function save() {
    const a = parseAmountInput(raw, 'CRC');
    if (!a) return setErr('Enter how much you took');
    try { await saveSelfLoan({ ...s, amount: a }); onDone(); } catch (e) { setErr(String(e)); }
  }
  return (
    <form onSubmit={(e) => { e.preventDefault(); void save(); }} style={{ display: 'grid', gap: 12 }}>
      <div className="field"><label htmlFor="sl-d">What was it for?</label><input id="sl-d" data-autofocus className="input" required value={s.description} onChange={(e) => setS({ ...s, description: e.target.value })} /></div>
      <div className="grid2">
        <div className="field"><label htmlFor="sl-a">Amount taken</label><input id="sl-a" className="input" inputMode="decimal" value={raw} onChange={(e) => setRaw(e.target.value)} /></div>
        <div className="field"><label htmlFor="sl-b">Taken on</label><input id="sl-b" className="input" type="date" value={s.borrowedOn ?? ''} onChange={(e) => setS({ ...s, borrowedOn: e.target.value || undefined })} /></div>
      </div>
      <div className="field"><label htmlFor="sl-f">From account</label><select id="sl-f" className="input" value={s.fromAccountId ?? ''} onChange={(e) => setS({ ...s, fromAccountId: e.target.value || undefined })}><option value="">—</option>{l.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></div>
      <div className="grid2">
        <div className="field"><label htmlFor="sl-p">Planned source</label><input id="sl-p" className="input" placeholder="Quinquenio, aguinaldo…" value={s.plannedSource} onChange={(e) => setS({ ...s, plannedSource: e.target.value })} /></div>
        <div className="field"><label htmlFor="sl-pd">Planned date</label><input id="sl-pd" className="input" type="date" value={s.plannedDate ?? ''} onChange={(e) => setS({ ...s, plannedDate: e.target.value || undefined })} /></div>
      </div>
      <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}><input type="checkbox" checked={s.status === 'replenished'} onChange={(e) => setS({ ...s, status: e.target.checked ? 'replenished' : 'open' })} /> Already put back in full</label>
      {err && <p role="alert" style={{ color: 'var(--expense)', margin: 0 }}>{err}</p>}
      <div style={{ display: 'flex', justifyContent: 'flex-end' }}><button className="btn btn-primary" type="submit">Save</button></div>
    </form>
  );
}
