/**
 * What happened to the money you meant for someone you owe.
 * - DebtHistory: one timeline of everything toward the debt: saved into the fund, paid, shared purchases.
 */
import { useMemo, useState } from 'react';
import { useLedger } from '../app/data';
import { useQuickAdd } from '../app/QuickAdd';
import { debtTimeline, strayDebtMoney } from '../domain/fundmoves';
import type { Debt } from '../domain/schemas';
import { formatMoney } from '../lib/money';
import { formatDateCR, todayISO } from '../lib/dates';
import { loanPicture } from '../domain/debts';

const firstName = (d: Debt) => d.creditor.split(/\s[-–]\s/)[0]!.trim();

export function useStrayDebtMoney(debt?: Debt) {
  const l = useLedger();
  return useMemo(() => {
    const all = strayDebtMoney(l.transactions, l.debts, l.pots, l.categories, l.accounts);
    return debt ? all.filter((s) => s.debt.id === debt.id) : all;
  }, [l, debt]);
}

const TYPE = { saved: 'Saved for it', paid: 'Paid', shared: 'Shared purchase', out: 'Taken out of fund' } as const;

/** One timeline of everything toward the debt, newest first. Tap a row to open it. */
export function DebtHistory({ debt, limit = 6 }: { debt: Debt; limit?: number }) {
  const l = useLedger();
  const qa = useQuickAdd();
  const [all, setAll] = useState(false);
  const rows = useMemo(() => debtTimeline(debt, l.transactions), [debt, l.transactions]);
  if (!rows.length) return null;
  const sum = (k: keyof typeof TYPE) => rows.filter((r) => r.type === k).reduce((s, r) => s + r.tx.amount, 0);
  const saved = sum('saved') - sum('out'), paid = sum('paid'), shared = sum('shared');
  const fund = debt.fundPotId ? l.pot.get(debt.fundPotId) : undefined;
  const shown = all ? rows : rows.slice(0, limit);
  return (
    <div className="fund-offs small debt-history">
      <div className="debt-history-sum">
        {fund && <span><i className="dh-dot saved" /> Saved in {fund.name} <b className="money">{formatMoney(saved, 'CRC')}</b></span>}
        <span><i className="dh-dot paid" /> Paid <b className="money">{formatMoney(paid, 'CRC')}</b></span>
        {shared > 0 && <span><i className="dh-dot shared" /> Shared purchases <b className="money">{formatMoney(shared, 'CRC')}</b></span>}
      </div>
      <ul>
        {shown.map((r) => (
          <li key={r.tx.id}>
            <span className="muted">{formatDateCR(r.tx.date).slice(0, 5)}</span>
            <button type="button" className="dh-row" onClick={() => qa.open(r.tx)} title="Open this movement">
              <i className={`dh-dot ${r.type}`} /> <span className="dh-type">{TYPE[r.type]}</span>{r.tx.description && <span className="faint"> · {r.tx.description}</span>}
            </button>
            <b className="money" style={{ color: r.type === 'saved' ? 'rgb(var(--win))' : undefined }}>{r.type === 'saved' ? '+' : '−'}{formatMoney(r.tx.amount, 'CRC')}</b>
          </li>
        ))}
      </ul>
      {rows.length > limit && <button type="button" className="btn btn-ghost btn-sm" style={{ justifySelf: 'start' }} onClick={() => setAll(!all)}>{all ? 'Show less' : `Show all ${rows.length}`}</button>}
    </div>
  );
}

export function useLoanPicture(debt: Debt) {
  const l = useLedger();
  const fund = debt.fundPotId ? l.pot.get(debt.fundPotId) : undefined;
  const fundBal = fund ? l.balances.get(fund.accountId)?.pots.get(fund.id) ?? 0 : 0;
  return { fund, pic: loanPicture(debt, l.transactions, fundBal, todayISO()) };
}

/**
 * The one picture of a loan, shown the same on Debts and on Funds:
 * borrowed = paid + saved for it + left to save, one bar, one monthly plan, one "paid off by".
 */
export function LoanPictureCard({ debt }: { debt: Debt }) {
  const { fund, pic } = useLoanPicture(debt);
  const who = firstName(debt);
  const owner = fund?.owner === 'mine' ? 'mine' : 'hers';
  return (
    <div className="loanpic">
      <div className="loanpic-bar" role="img" aria-label={`Of ${formatMoney(pic.borrowed, 'CRC')}: ${formatMoney(pic.paid, 'CRC')} paid, ${formatMoney(pic.saved, 'CRC')} saved, ${formatMoney(pic.leftToSave, 'CRC')} left to save`}>
        <span className="lp-paid" style={{ width: `${pic.shares.paid * 100}%` }} />
        <span className="lp-saved" style={{ width: `${pic.shares.saved * 100}%`, background: `var(--chart-${owner})` }} />
      </div>
      <div className="loanpic-stats small">
        <div><span className="lp-dot lp-paid" />Paid to {who}<b className="money">{formatMoney(pic.paid, 'CRC')}</b></div>
        <div><span className="lp-dot" style={{ background: `var(--chart-${owner})` }} />Saved for {who}{fund ? ` · in ${fund.name.replace(/\s*\(.*\)\s*$/, '')}` : ''}<b className="money" style={{ color: `var(--${owner})` }}>{formatMoney(pic.saved, 'CRC')}</b></div>
        <div><span className="lp-dot lp-left" />Left to save<b className="money">{formatMoney(pic.leftToSave, 'CRC')}</b></div>
        <div>Monthly plan<b className="money">{pic.monthly ? formatMoney(pic.monthly, 'CRC') : 'not set'}</b></div>
        <div>Paid off by<b>{pic.owed === 0 ? 'done 🎉' : pic.never ? 'never: plan ≤ interest' : pic.payoffDate ? formatDateCR(pic.payoffDate) : '—'}</b></div>
      </div>
      <p className="small muted" style={{ margin: 0 }}>
        You still owe {who} <b>{formatMoney(pic.owed, 'CRC')}</b>
        {fund ? <>: <b>{formatMoney(pic.saved, 'CRC')}</b> is already saved in {fund.name} (yours to hand over, not to spend) and <b>{formatMoney(pic.leftToSave, 'CRC')}</b> is left to save</> : null}.
        {' '}Saving for {who} doesn't lower what you owe; giving it to {who} ("Pay from {fund?.name ?? 'the fund'}") does, and it isn't counted as spending twice.
      </p>
    </div>
  );
}
