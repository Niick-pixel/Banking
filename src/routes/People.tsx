/**
 * Her money: one clear number per person you owe, the full history behind it, and the three things that
 * change it. Never spending, never income (rule book type "person").
 */
import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useLedger } from '../app/data';
import { useQuickAdd } from '../app/QuickAdd';
import { Glass, Money, Pill } from '../design/components';
import { InfoTip } from '../design/components/InfoTip';
import { PageHeader, Empty } from '../ui/Sheet';
import { peopleSummary, type PersonSummary } from '../domain/people';
import type { Transaction } from '../domain/schemas';
import { formatDateCR } from '../lib/dates';
import { formatMoney } from '../lib/money';

interface HistoryRow { tx: Transaction; what: string; owedChange: number; asideChange: number; owedAfter: number; asideAfter: number }

/** Every movement that changed what you owe her or what's set aside for her, oldest first, with running totals. */
function history(p: PersonSummary, txs: Transaction[]): HistoryRow[] {
  const fund = p.debt.fundPotId;
  const rel = txs.filter((t) => ((t.kind === 'debt_payment' || t.kind === 'debt_draw') && t.debtId === p.debt.id)
    || (fund && (('from' in t && t.from.potId === fund) || ('to' in t && t.to.potId === fund))))
    .sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt);
  let owed = p.debt.originalAmount, aside = 0;
  const rows: HistoryRow[] = [];
  for (const t of rel) {
    let owedChange = 0, asideChange = 0, what = '';
    if (t.kind === 'debt_draw') { owedChange = t.amount; what = 'She gave me money'; }
    else if (t.kind === 'debt_payment') {
      owedChange = -(t.amount - t.interestPortion);
      what = t.tags.includes('split') ? 'Her part of a purchase' : 'I paid her back';
      if (fund && t.from.potId === fund) asideChange = -t.amount;
    } else {
      if ('to' in t && t.to.potId === fund) { asideChange = t.amount as number; what = 'Set aside for her'; }
      if ('from' in t && t.from.potId === fund) { asideChange = -(t.amount as number); what = 'Taken from her fund'; }
    }
    owed += owedChange; aside += asideChange;
    rows.push({ tx: t, what, owedChange, asideChange, owedAfter: owed, asideAfter: aside });
  }
  return rows.reverse();
}

export default function People() {
  const l = useLedger();
  const qa = useQuickAdd();
  const people = useMemo(() => peopleSummary(l.debts, l.transactions, l.pots, l.balances), [l.debts, l.transactions, l.pots, l.balances]);
  if (l.ready && !people.length) {
    return (<>
      <PageHeader title="Her money" />
      <Empty title="Nobody you owe personally">
        <p className="muted" style={{ margin: 0 }}>Add a debt of kind "Family / friend" in Debts & cards to follow money you owe a person.</p>
        <Link className="btn" to="/debts">Open Debts & cards</Link>
      </Empty>
    </>);
  }
  return (
    <div className="fit">
      <PageHeader title="Her money" sub="What you owe her, what's already set aside, and every movement behind it. Never spending, never income." />
      <div className="scroll-box fill stack" tabIndex={0}>
        {people.map((p) => <PersonCard key={p.debt.id} p={p} rows={history(p, l.transactions)} qa={qa} fundName={p.debt.fundPotId ? l.pot.get(p.debt.fundPotId)?.name : undefined} />)}
      </div>
    </div>
  );
}

function PersonCard({ p, rows, qa, fundName }: { p: PersonSummary; rows: HistoryRow[]; qa: ReturnType<typeof useQuickAdd>; fundName?: string }) {
  const l = useLedger();
  const fund = p.debt.fundPotId ? l.pot.get(p.debt.fundPotId) : undefined;
  return (
    <Glass strong style={{ display: 'grid', gap: 16 }}>
      <div className="person-head">
        <div>
          <div className="small muted">Still to pay {p.name} <InfoTip text="What you owe her minus what's already set aside for her. That's what you still have to find." /></div>
          <Money amount={p.stillToPay} size={34} weight={780} tone="debt" />
          <div className="small muted">You owe {formatMoney(p.owed, 'CRC')}{p.setAside > 0 && <> · {formatMoney(p.setAside, 'CRC')} already set aside{fundName ? ` in ${fundName}` : ''}</>}</div>
        </div>
        <div className="person-actions">
          <button className="btn" onClick={() => qa.open(undefined, 'person', undefined, { personDir: 'gave', debtId: p.debt.id })}>She gave me money</button>
          <button className="btn btn-primary" onClick={() => qa.open(undefined, 'person', undefined, { personDir: 'paid', debtId: p.debt.id })}>I paid her back</button>
          <button className="btn" onClick={() => qa.open(undefined, 'expense')} title="Log the purchase, then 'Part of it was for…' → Owe less">She pays half of a purchase</button>
          {fund && <button className="btn btn-ghost" onClick={() => qa.open(undefined, 'savings')}>Set aside for her</button>}
        </div>
      </div>
      <dl className="person-stats">
        <div><dt>Started at</dt><dd className="money">{formatMoney(p.debt.originalAmount, 'CRC')}</dd></div>
        <div><dt>She gave me since</dt><dd className="money">+{formatMoney(p.received, 'CRC')}</dd></div>
        <div><dt>Paid back</dt><dd className="money">−{formatMoney(p.paid, 'CRC')}</dd>{p.shares > 0 && <span className="small faint">{formatMoney(p.shares, 'CRC')} as her parts of purchases</span>}</div>
        <div><dt>Owe now</dt><dd className="money"><b>{formatMoney(p.owed, 'CRC')}</b></dd></div>
      </dl>
      <div>
        <b>History</b> <span className="small faint">newest first · tap one to edit it</span>
        {rows.length === 0 ? <p className="small muted">Nothing logged yet.</p> : (
          <table className="table person-history">
            <thead><tr><th>Date</th><th>What</th><th className="num">Owed</th><th className="num">Owed after</th>{fund && <th className="num">Set aside after</th>}</tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.tx.id} onClick={() => qa.open(r.tx)} style={{ cursor: 'pointer' }}>
                <td>{formatDateCR(r.tx.date)}</td>
                <td>{r.what}{r.tx.description && <span className="small faint"> · {r.tx.description}</span>}</td>
                <td className="num">{r.owedChange ? <span style={{ color: r.owedChange > 0 ? 'var(--expense)' : 'var(--income)' }}>{r.owedChange > 0 ? '+' : '−'}{formatMoney(Math.abs(r.owedChange), 'CRC')}</span> : <Pill>{r.asideChange > 0 ? `+${formatMoney(r.asideChange, 'CRC')} aside` : `${formatMoney(r.asideChange, 'CRC')} aside`}</Pill>}</td>
                <td className="num money">{formatMoney(r.owedAfter, 'CRC')}</td>
                {fund && <td className="num money">{formatMoney(r.asideAfter, 'CRC')}</td>}
              </tr>
            ))}</tbody>
          </table>
        )}
        {rows.length > 0 && rows[0]!.owedAfter !== p.owed && <p className="small" style={{ color: 'var(--debt)' }}>The history adds up to {formatMoney(rows[0]!.owedAfter, 'CRC')}; the {formatMoney(Math.abs(rows[0]!.owedAfter - p.owed), 'CRC')} difference comes from balance corrections or interest on the debt (Debts & cards).</p>}
      </div>
    </Glass>
  );
}
