/** All credit cards together, as debt: total owed, each card, due dates, limit used. Pay or edit from here. */
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useLedger } from '../app/data';
import { Glass, Pill } from '../design/components';
import { InfoTip } from '../design/components/InfoTip';
import { Sheet } from '../ui/Sheet';
import { asCardPayment, isCardPaymentCategory, cardsSummary, misloggedCardPayments, type CardStatus } from '../domain/cards';
import type { Account } from '../domain/schemas';
import { newId, saveAccount, saveTransaction } from '../db/repo';
import { formatMoney, parseAmountInput } from '../lib/money';
import { formatDateCR, todayISO } from '../lib/dates';

export function useCards() {
  const l = useLedger();
  return useMemo(() => cardsSummary(l.accounts, l.balances, l.snapshots, todayISO()), [l.accounts, l.balances, l.snapshots]);
}

const dueText = (c: CardStatus) => (c.daysToDue === undefined ? 'no due day set' : c.daysToDue === 0 ? 'due today' : c.daysToDue === 1 ? 'due tomorrow' : `due ${formatDateCR(c.nextDue!).slice(0, 5)} · in ${c.daysToDue} days`);

export function CardsWidget({ compact }: { compact?: boolean }) {
  const s = useCards();
  const l = useLedger();
  const [pay, setPay] = useState<CardStatus | null>(null);
  const [edit, setEdit] = useState<Account | null>(null);
  if (!s.cards.length) {
    return (
      <Glass strong pad={18} style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
        <span style={{ flex: 1, minWidth: 240 }}><b>Credit cards</b> <span className="muted">· none yet. Add them in Balance check-in to see what you owe on all of them together.</span></span>
        <Link className="btn btn-sm" to="/check-in">Add cards</Link>
      </Glass>
    );
  }
  const max = Math.max(1, ...s.cards.map((c) => c.owed));
  return (
    <Glass strong pad={compact ? 0 : 20} style={{ display: 'grid', gap: 12, background: compact ? 'transparent' : undefined, border: compact ? 0 : undefined, boxShadow: compact ? 'none' : undefined }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <h2 className="card-h" style={{ margin: 0 }}>Credit cards <InfoTip text="What you owe on all your cards together, from your last balance check-in plus anything logged on the cards since. Paying a card moves money from checking to the card: it lowers the debt and isn't counted as spending again (the purchases already were)." /></h2>
          <div className="money" style={{ fontSize: compact ? 24 : 30, fontWeight: 780, color: 'var(--debt)' }}>{formatMoney(s.totalOwed, 'CRC')}</div>
          <div className="small muted">owed on {s.cards.length} card{s.cards.length > 1 ? 's' : ''}{s.utilization !== undefined ? ` · ${Math.round(s.utilization * 100)}% of limits used` : ''}</div>
        </div>
        {s.nextDue && <Pill tone={s.nextDue.daysToDue! <= 3 ? 'expense' : 'debt'}>Next: {s.nextDue.account.name} {dueText(s.nextDue)}</Pill>}
      </div>
      {!compact && <CardPaymentFix />}
      <ul className="card-list">
        {s.cards.map((c) => (
          <li key={c.account.id}>
            <div className="card-row-top">
              <b>{c.account.name}</b>
              <b className="money">{formatMoney(c.owed, c.account.currency)}</b>
            </div>
            <div className="bar" aria-hidden><span style={{ width: `${(c.limit ? Math.min(1, c.utilization!) : c.owed / max) * 100}%`, background: c.utilization !== undefined && c.utilization > 0.7 ? 'var(--expense)' : 'var(--debt)' }} /></div>
            {(() => { const n = l.cards.now.get(c.account.id); return n && n.owed > 0 ? (
              <div className="card-split small" aria-label="What you owe, split">
                <span title="Past its due date: this is what charges interest. Payments pay it first."><i className="dot old" />Old debt <b className="money">{formatMoney(n.old, c.account.currency)}</b></span>
                <span><i className="dot new" />Recent purchases <b className="money">{formatMoney(n.recent, c.account.currency)}</b>{n.nextDue ? <span className="faint"> · due {formatDateCR(n.nextDue.date).slice(0, 5)}</span> : null}</span>
              </div>
            ) : null; })()}
            <div className="card-row-sub small">
              <span className="muted">{dueText(c)}{c.limit ? ` · ${Math.round(c.utilization! * 100)}% of ${formatMoney(c.limit, c.account.currency, { decimals: 0 })}` : ''}{c.lastCheckIn ? ` · checked ${formatDateCR(c.lastCheckIn).slice(0, 5)}` : ''}</span>
              {!compact && <span style={{ display: 'flex', gap: 6 }}>
                <button className="btn btn-sm btn-ghost" onClick={() => setEdit(c.account)}>Edit</button>
                <button className="btn btn-sm" disabled={c.owed <= 0} onClick={() => setPay(c)}>Pay</button>
              </span>}
            </div>
          </li>
        ))}
      </ul>
      {!compact && <p className="small muted" style={{ margin: 0 }}>Keep these right with a <Link to="/check-in">balance check-in</Link> each quincena.{s.totalLimit === 0 ? ' Add each card\'s credit limit (Edit) to see how much of it you use: banks look at that, and under 30% is healthy.' : ''}</p>}
      <Sheet open={!!pay} onClose={() => setPay(null)} title={pay ? `Pay ${pay.account.name}` : ''}>{pay && <PayCardForm card={pay} onDone={() => setPay(null)} />}</Sheet>
      <Sheet open={!!edit} onClose={() => setEdit(null)} title={edit ? `Edit ${edit.name}` : ''}>{edit && <EditCardForm card={edit} onDone={() => setEdit(null)} />}</Sheet>
    </Glass>
  );
}

function PayCardForm({ card, onDone }: { card: CardStatus; onDone: () => void }) {
  const l = useLedger();
  const sources = l.accounts.filter((a) => !a.archived && a.type !== 'credit_card' && a.currency === card.account.currency);
  const [from, setFrom] = useState(sources.find((a) => a.type === 'checking')?.id ?? sources[0]?.id ?? '');
  const [raw, setRaw] = useState(String(card.owed / 100));
  const [date, setDate] = useState(todayISO());
  const [err, setErr] = useState('');
  async function save() {
    const amount = parseAmountInput(raw, card.account.currency);
    if (!amount) return setErr('Enter an amount');
    if (!from) return setErr('Pick where the money comes from');
    const now = Date.now();
    await saveTransaction({ id: newId(), kind: 'transfer', date, dateEstimated: false, currency: card.account.currency, from: { accountId: from }, to: { accountId: card.account.id }, amount, categoryId: l.categories.find((c) => !c.archived && isCardPaymentCategory(c))?.id, description: `Payment to ${card.account.name}`, tags: ['card-payment'], notes: '', createdAt: now, updatedAt: now });
    onDone();
  }
  return (
    <form onSubmit={(e) => { e.preventDefault(); void save(); }} style={{ display: 'grid', gap: 12 }}>
      <p className="muted small" style={{ margin: 0 }}>Owed now: <b className="money">{formatMoney(card.owed, card.account.currency)}</b></p>
      <div className="field"><label htmlFor="pc-a">Amount paid</label><input id="pc-a" data-autofocus className="input input-amount" inputMode="decimal" value={raw} onChange={(e) => setRaw(e.target.value)} /></div>
      <div className="grid2">
        <div className="field"><label htmlFor="pc-f">Paid from</label><select id="pc-f" className="input" value={from} onChange={(e) => setFrom(e.target.value)}>{sources.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></div>
        <div className="field"><label htmlFor="pc-d">Date</label><input id="pc-d" type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} /></div>
      </div>
      <p className="small muted" style={{ margin: 0 }}>This moves money from {l.account.get(from)?.name ?? 'checking'} to the card: the card's debt goes down and it isn't counted as spending, because the purchases on the card already were (or will be, through the check-in).</p>
      {err && <p role="alert" style={{ color: 'var(--expense)', margin: 0 }}>{err}</p>}
      <div style={{ display: 'flex', justifyContent: 'flex-end' }}><button className="btn btn-primary" type="submit">Record payment</button></div>
    </form>
  );
}

function EditCardForm({ card, onDone }: { card: Account; onDone: () => void }) {
  const [a, setA] = useState(card);
  const [limit, setLimit] = useState(card.cardLimit ? String(card.cardLimit / 100) : '');
  const [rate, setRate] = useState(card.cardAnnualRateBps !== undefined ? String(card.cardAnnualRateBps / 100) : '');
  const [err, setErr] = useState('');
  const day = (v: string) => { const n = Number(v); return n >= 1 && n <= 31 ? n : undefined; };
  async function save() {
    const lim = limit.trim() ? parseAmountInput(limit, card.currency) : undefined;
    if (lim === null) return setErr("Can't read the limit");
    const r = rate.trim() ? Number(rate.replace(',', '.')) : undefined;
    if (r !== undefined && (Number.isNaN(r) || r < 0 || r > 200)) return setErr('The rate is a yearly percentage, e.g. 48');
    await saveAccount({ ...a, cardLimit: lim ?? undefined, cardAnnualRateBps: r === undefined ? undefined : Math.round(r * 100) });
    onDone();
  }
  return (
    <form onSubmit={(e) => { e.preventDefault(); void save(); }} style={{ display: 'grid', gap: 12 }}>
      <div className="field"><label htmlFor="ec-n">Name</label><input id="ec-n" data-autofocus className="input" value={a.name} onChange={(e) => setA({ ...a, name: e.target.value })} /></div>
      <div className="grid2">
        <div className="field"><label htmlFor="ec-l">Credit limit</label><input id="ec-l" className="input" inputMode="decimal" value={limit} onChange={(e) => setLimit(e.target.value)} placeholder="optional, e.g. 500k" /></div>
        <div className="field"><label htmlFor="ec-r">Interest, % a year</label><input id="ec-r" className="input" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} placeholder="optional, e.g. 48" /></div>
      </div>
      <div className="grid2">
        <div className="field"><label htmlFor="ec-s">Statement closes on day</label><input id="ec-s" className="input" inputMode="numeric" value={a.cardStatementDay ?? ''} onChange={(e) => setA({ ...a, cardStatementDay: day(e.target.value) })} /></div>
        <div className="field"><label htmlFor="ec-d">Payment due on day</label><input id="ec-d" className="input" inputMode="numeric" value={a.cardDueDay ?? ''} onChange={(e) => setA({ ...a, cardDueDay: day(e.target.value) })} /></div>
      </div>
<div className="field"><label htmlFor="ec-l4">Card ends in (4 digits)</label><input id="ec-l4" className="input" inputMode="numeric" maxLength={4} placeholder="e.g. 1234, to match BAC alerts" value={a.cardLast4 ?? ''} onChange={(e) => { const v = e.target.value.replace(/\D/g, '').slice(0, 4); setA({ ...a, cardLast4: v.length === 4 ? v : undefined }); }} /></div>
      <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}><input type="checkbox" checked={a.archived} onChange={(e) => setA({ ...a, archived: e.target.checked })} /> Closed / archive this card</label>
      {err && <p role="alert" style={{ color: 'var(--expense)', margin: 0 }}>{err}</p>}
      <div style={{ display: 'flex', justifyContent: 'flex-end' }}><button className="btn btn-primary" type="submit">Save</button></div>
    </form>
  );
}

/**
 * Card payments that were logged as an Expense. On the card itself that charges it again (the debt goes up);
 * from checking, the money leaves but the card never goes down. One tap turns each into a real payment.
 */
export function CardPaymentFix() {
  const l = useLedger();
  const items = useMemo(() => misloggedCardPayments(l.transactions, l.accounts, l.categories), [l.transactions, l.accounts, l.categories]);
  const order = ['checking', 'savings', 'cash'];
  const sources = l.accounts.filter((a) => !a.archived && order.includes(a.type)).sort((a, b) => order.indexOf(a.type) - order.indexOf(b.type));
  const cards = l.accounts.filter((a) => !a.archived && a.type === 'credit_card');
  const [picked, setPayFrom] = useState('');
  const payFrom = picked || sources[0]?.id || '';
  const [cardFor, setCardFor] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  if (!items.length || !cards.length) return null;
  const onCard = items.filter((i) => i.onCard);
  const added = onCard.reduce((s, i) => s + i.tx.amount, 0);
  const target = (i: (typeof items)[number]) => ({ from: i.onCard ? payFrom : i.fromId!, card: i.cardId ?? cardFor[i.tx.id] ?? (cards.length === 1 ? cards[0]!.id : '') });
  const fix = async (list: typeof items) => {
    setBusy(true);
    try {
      for (const i of list) { const t = target(i); if (t.from && t.card) await saveTransaction(asCardPayment(i.tx, t.from, t.card)); }
    } finally { setBusy(false); }
    window.dispatchEvent(new CustomEvent('northstar:toast', { detail: `${list.length === 1 ? 'Payment' : `${list.length} payments`} fixed: the card${list.length === 1 ? '' : 's'} now go${list.length === 1 ? 'es' : ''} down instead of up.` }));
  };
  const keep = async (i: (typeof items)[number]) => { await saveTransaction({ ...i.tx, tags: [...i.tx.tags, 'card-charge'], updatedAt: Date.now() }); };
  const ready = items.filter((i) => { const t = target(i); return t.from && t.card; });
  return (
    <div className="stray" role="region" aria-label="Card payments logged as spending">
      <div className="stray-head">
        <b>{items.length} card payment{items.length > 1 ? 's' : ''} logged as spending{added ? <>: {formatMoney(added, 'CRC')} was <u>added</u> to your cards instead of paid off</> : null}</b>
        {ready.length > 1 && <button className="btn btn-primary btn-sm" disabled={busy} onClick={() => void fix(ready)}>Fix all {ready.length}</button>}
      </div>
      <p className="small muted" style={{ margin: 0 }}>An expense <b>on a card</b> is a new charge, so it raises what you owe. A payment is money going <b>from your account to the card</b>: the card goes down. It stays on your <b>Credit card payment</b> budget line, it just isn't added to total spending a second time (the purchases were counted when you made them).
        {onCard.length > 0 && <> Paid from <select className="input input-inline" aria-label="Paid from" value={payFrom} onChange={(e) => setPayFrom(e.target.value)}>{sources.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>.</>}
      </p>
      <ul>
        {items.map((i) => (
          <li key={i.tx.id}>
            <span className="small faint">{formatDateCR(i.tx.date).slice(0, 5)}</span>
            <span className="stray-what"><span>{i.tx.description || 'Card payment'}</span><span className="small faint"> · {i.onCard ? `charged to ${l.account.get(i.cardId!)?.name}` : `from ${l.account.get(i.fromId!)?.name}, card not lowered`}</span></span>
            <b className="money">{formatMoney(i.tx.amount, 'CRC')}</b>
            <span className="stray-acts">
              {!i.onCard && cards.length > 1 && <select className="input input-inline" aria-label="Which card" value={cardFor[i.tx.id] ?? ''} onChange={(e) => setCardFor({ ...cardFor, [i.tx.id]: e.target.value })}><option value="">Which card?</option>{cards.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>}
              <button className="btn btn-sm btn-primary" disabled={busy || !target(i).card || !target(i).from} onClick={() => void fix([i])}>It was a payment</button>
              <button className="btn btn-sm btn-ghost" disabled={busy} title="A fee, interest or a purchase: keep it as a charge on the card" onClick={() => void keep(i)}>It was a fee</button>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
