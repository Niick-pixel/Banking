/**
 * Balance check-in: every quincena, type what Banca en Línea shows for each card
 * and account. The app saves it as a statement balance and helps you make the
 * ledger match: log the gap as spending, or adjust the balance.
 */
import { useEffect, useMemo, useState } from 'react';
import { useLedger } from '../app/data';
import { rateWithInfo } from '../app/fx';
import { rateLabel } from '../fx/rateLabel';
import { Glass, Pill } from '../design/components';
import { PageHeader, Sheet } from '../ui/Sheet';
import { checkInStatus, pairGaps, quincenaStart, statementBalance, type GapMove } from '../domain/checkin';
import { SAVINGS_ACCOUNT_TYPES } from '../domain/ledger';
import { savingsCategoryFor } from '../domain/fundmoves';
import { describeSchedule, templateAmount } from '../domain/recurring';
import { Link } from 'react-router-dom';
import { TransactionSchema, type Account } from '../domain/schemas';
import { deleteTransactions, newId, saveAccount, saveSnapshot, saveTransaction } from '../db/repo';
import { findGapCauses, type Clue } from '../domain/gapfinder';
import { formatMoney, parseAmountInput } from '../lib/money';
import { formatDateCR, todayISO } from '../lib/dates';
import { GlassBtn } from '../design/liquid';
import { PaydayChecklist, usePaydayRoutine } from '../app/PaydayRoutine';

type Fix = 'spend' | 'adjust' | 'leave';
interface Result { account: Account; statement: number; ledger: number; diff: number; fix: Fix; categoryId: string; done?: boolean }
interface Move extends GapMove { use: boolean; done?: boolean }

export default function CheckIn() {
  const l = useLedger();
  const today = todayISO();
  const rows = useMemo(() => checkInStatus(l.accounts, l.snapshots, today), [l.accounts, l.snapshots, today]);
  const [main, setMain] = useState<Record<string, string>>({});
  const [usd, setUsd] = useState<Record<string, string>>({});
  const [rateRaw, setRateRaw] = useState('');
  const [rateNote, setRateNote] = useState('');
  const [results, setResults] = useState<Result[] | null>(null);
  const [moves, setMoves] = useState<Move[]>([]);
  const [err, setErr] = useState('');
  const [addCard, setAddCard] = useState(false);
  const hasCards = rows.some((r) => r.account.type === 'credit_card');

  useEffect(() => {
    if (!hasCards) return;
    const failed = "Couldn't get today's rate. Type it.";
    void rateWithInfo(today).then((q) => { if (q) { setRateRaw(String(q.rate / 100)); setRateNote(rateLabel(q.info, today)); } else setRateNote(failed); }).catch(() => setRateNote(failed));
  }, [hasCards, today]);

  const rate = parseAmountInput(rateRaw, 'CRC');
  const ledgerNow = l.balances; // the same balance every other screen shows
  const spendCats = l.categories.filter((c) => !c.archived && ['Living', 'Discretionary', 'Fixed'].includes(c.group));
  const otherCat = spendCats.find((c) => /^other/i.test(c.name))?.id ?? spendCats[0]?.id ?? '';

  const preview = (a: Account) => {
    const m = parseAmountInput(main[a.id] ?? '', a.currency);
    const u = a.type === 'credit_card' && a.currency === 'CRC' ? parseAmountInput(usd[a.id] ?? '', 'USD') ?? 0 : 0;
    if (m === null && !u) return null;
    if (u && !rate) return null;
    return statementBalance(a, m ?? 0, u, rate);
  };

  async function save() {
    setErr('');
    const out: Result[] = [];
    for (const r of rows) {
      const stmt = preview(r.account);
      if (stmt === null) continue;
      const ledger = ledgerNow.get(r.account.id)?.total ?? 0;
      await saveSnapshot(r.account.id, today, stmt);
      const diff = stmt - ledger;
      out.push({ account: r.account, statement: stmt, ledger, diff, fix: 'leave', categoryId: otherCat });
    }
    if (!out.length) return setErr('Type at least one balance.');
    // Money that moved between your own accounts: one transfer, not income on one side and a loss on the other.
    const found = pairGaps(out);
    for (const m of found) for (const x of out) {
      if (x.account.id === m.toId) x.diff -= m.amount;
      if (x.account.id === m.fromId) x.diff += m.amount;
    }
    setMoves(found.map((m) => ({ ...m, use: true })));
    setResults(out);
    setMain({}); setUsd({});
  }

  async function apply() {
    if (!results) return;
    const now = Date.now();
    const saveCat = savingsCategoryFor(l.categories)?.id;
    for (const m of moves) {
      if (!m.use || m.done) continue;
      const fromA = l.account.get(m.fromId)!, toA = l.account.get(m.toId)!;
      const inS = SAVINGS_ACCOUNT_TYPES.has(toA.type), outS = SAVINGS_ACCOUNT_TYPES.has(fromA.type);
      const base = { id: newId(), date: today, dateEstimated: false, currency: toA.currency, tags: ['check-in'], notes: '', createdAt: now, updatedAt: now, from: { accountId: m.fromId }, to: { accountId: m.toId }, amount: m.amount, description: `${fromA.name} → ${toA.name} (balance check-in)` };
      await saveTransaction(TransactionSchema.parse(inS !== outS && saveCat ? { ...base, kind: 'savings', direction: inS ? 'deposit' : 'withdrawal', categoryId: saveCat } : { ...base, kind: 'transfer' }));
    }
    setMoves(moves.map((m) => ({ ...m, done: true })));
    for (const r of results) {
      if (r.done || r.diff === 0 || r.fix === 'leave') continue;
      const base = { id: newId(), date: today, dateEstimated: false, currency: r.account.currency, tags: ['check-in'], notes: '', createdAt: now, updatedAt: now };
      if (r.fix === 'spend' && r.diff < 0) {
        await saveTransaction(TransactionSchema.parse({ ...base, kind: 'expense', from: { accountId: r.account.id }, amount: -r.diff, categoryId: r.categoryId || undefined, description: 'Not logged yet (balance check-in)' }));
      } else {
        await saveTransaction(TransactionSchema.parse({ ...base, kind: 'adjustment', side: { accountId: r.account.id }, signedAmount: r.diff, reason: 'Balance check-in: match the bank', description: 'Balance check-in adjustment' }));
      }
    }
    setResults(results.map((r) => ({ ...r, done: true })));
  }

  const due = rows.filter((r) => r.due).length;
  const payday = usePaydayRoutine();
  return (
    <>
      <PageHeader title="Balance check-in" sub={`Every quincena, type what your bank shows. ${due ? `${due} to check this quincena (since ${formatDateCR(quincenaStart(today))}).` : 'All checked this quincena.'}`}>
        <Link className="btn" to="/reconcile">Reconcile a statement</Link>
        <GlassBtn className="btn" onClick={() => setAddCard(true)}>+ Add a card</GlassBtn>
      </PageHeader>
      {!rows.some((r) => r.account.type === 'credit_card') && (
        <Glass pad={18} style={{ marginBottom: 16, display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
          <span style={{ flex: 1, minWidth: 260 }}><b>No credit cards yet.</b> <span className="muted">Add each card (AMEX, Visa, Mastercard…) with what you owe today; from then on you just update it here every quincena.</span></span>
          <GlassBtn className="btn btn-primary" onClick={() => setAddCard(true)}>+ Add a card</GlassBtn>
        </Glass>
      )}
      {payday && (
        <Glass pad={18} id="payday" style={{ marginBottom: 16, display: 'grid', gap: 10 }} role="region" aria-label="Payday routine">
          <div style={{ display: 'flex', gap: 10, alignItems: 'baseline', flexWrap: 'wrap' }}>
            <h2 style={{ margin: 0, fontSize: 18 }}>Payday routine</h2>
            <span className="small muted">Payday {formatDateCR(payday.payday)} · {payday.done} of {payday.steps.length} done</span>
            {payday.done === payday.steps.length && <Pill tone="income">✓ All done for this quincena</Pill>}
          </div>
          <PaydayChecklist r={payday} />
          <span className="small muted">Ticks are kept for this payday only; the next quincena starts fresh. Turn it off in Settings → Notifications.</span>
        </Glass>
      )}
      <Sheet open={addCard} onClose={() => setAddCard(false)} title="Add a credit card">
        {addCard && <AddCardForm rate={rate} onDone={() => setAddCard(false)} />}
      </Sheet>

      {results && (
        <Glass strong pad={20} style={{ marginBottom: 16, display: 'grid', gap: 12 }} role="region" aria-label="Check-in results">
          <h2 style={{ margin: 0, fontSize: 18 }}>Saved. Here's how the app compares</h2>
          {moves.length > 0 && (
            <div className="checkin-moves">
              <b>Money that moved between your accounts</b>
              <span className="small muted">One account has more than the app thinks and another has less by the same money, so it went from one to the other (like BAC moving your automatic savings). Logged as one move, nothing is invented: no income, no spending.</span>
              {moves.map((m, i) => {
                const toA = l.account.get(m.toId)!, fromA = l.account.get(m.fromId)!;
                const kind = SAVINGS_ACCOUNT_TYPES.has(toA.type) !== SAVINGS_ACCOUNT_TYPES.has(fromA.type) ? (SAVINGS_ACCOUNT_TYPES.has(toA.type) ? 'saved' : 'taken out of savings') : 'transfer';
                return (
                  <label key={i} className="checkin-move">
                    <input type="checkbox" checked={m.use} disabled={m.done} onChange={(e) => setMoves(moves.map((x, j) => (j === i ? { ...x, use: e.target.checked } : x)))} />
                    <span><b className="money">{formatMoney(m.amount, toA.currency)}</b> from <b>{fromA.name}</b> to <b>{toA.name}</b> <span className="small muted">· {kind}</span></span>
                    {m.done && <Pill tone="income">logged</Pill>}
                  </label>
                );
              })}
            </div>
          )}
          {results.map((r, i) => (
            <div key={r.account.id} className="checkin-result">
              <div><b>{r.account.name}</b><div className="small muted">Bank {formatMoney(r.statement, r.account.currency)} · app {formatMoney(r.ledger, r.account.currency)}</div></div>
              {r.diff === 0 ? <Pill tone="income">✓ matches</Pill> : r.done ? <Pill tone="neutral">{r.fix === 'leave' ? 'left as is' : 'fixed'}</Pill> : (
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                  <Pill tone="debt">off by {formatMoney(r.diff, r.account.currency, { signed: true })}</Pill>
                  <GapClues account={r.account} gap={r.diff} rate={rate} onFixed={(closed) => setResults(results.map((x, j) => (j === i ? { ...x, diff: x.diff - closed, ...(x.diff - closed === 0 ? { done: true, fix: 'leave' as Fix } : {}) } : x)))} />
                  <select className="input" style={{ height: 38, width: 'auto' }} aria-label={`What to do about ${r.account.name}`} value={r.fix}
                    onChange={(e) => setResults(results.map((x, j) => (j === i ? { ...x, fix: e.target.value as Fix } : x)))}>
                    {r.diff < 0 && <option value="spend">Log the gap as spending (if it's a purchase you forgot)</option>}
                    <option value="adjust">Correct the balance (not income, not spending)</option>
                    <option value="leave">Find the cause first (nothing is added)</option>
                  </select>
                  {r.fix === 'spend' && (
                    <select className="input" style={{ height: 38, width: 'auto' }} aria-label="Category" value={r.categoryId}
                      onChange={(e) => setResults(results.map((x, j) => (j === i ? { ...x, categoryId: e.target.value } : x)))}>
                      {spendCats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select>
                  )}
                </div>
              )}
            </div>
          ))}
          {(results.some((r) => !r.done && r.diff !== 0) || moves.some((m) => !m.done)) && <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <GlassBtn className="btn" onClick={() => setResults(null)}>Done</GlassBtn>
            <GlassBtn className="btn btn-primary" onClick={() => void apply()}>Apply</GlassBtn></div>}
          {results.every((r) => r.done || r.diff === 0) && moves.every((m) => m.done) && <div style={{ display: 'flex', justifyContent: 'flex-end' }}><GlassBtn className="btn" onClick={() => setResults(null)}>Close</GlassBtn></div>}
        </Glass>
      )}

      <Glass strong pad={20} style={{ display: 'grid', gap: 14 }}>
        <form onSubmit={(e) => { e.preventDefault(); void save(); }} style={{ display: 'grid', gap: 14 }}>
          {hasCards && (
            <div className="field" style={{ maxWidth: 360 }}><label htmlFor="ci-rate">Dollar rate for card balances in USD</label>
              <input id="ci-rate" className="input" inputMode="decimal" value={rateRaw} onChange={(e) => { setRateRaw(e.target.value); setRateNote('Typed by you'); }} placeholder="e.g. 505.20" />
              {rateNote && <span className="small muted">{rateNote}</span>}</div>
          )}
          <div className="checkin-grid" role="table" aria-label="Balances">
            <div className="checkin-head" role="row"><span role="columnheader">Account</span><span role="columnheader">In the app</span><span role="columnheader">Bank shows</span><span role="columnheader">Last check-in</span></div>
            {rows.map(({ account: a, last, due: isDue }) => {
              const card = a.type === 'credit_card';
              const p = preview(a);
              const ledger = ledgerNow.get(a.id)?.total ?? 0;
              return (
                <div key={a.id} className="checkin-row" role="row">
                  <div role="cell"><b>{a.name}</b><div className="small muted">{card ? 'Credit card · type what you owe' : a.type.replace('_', ' ')}</div>{SAVINGS_ACCOUNT_TYPES.has(a.type) && <AutoNote accountId={a.id} goal={a.type === 'goal_savings'} />}</div>
                  <div role="cell" className="money">{formatMoney(ledger, a.currency)}</div>
                  <div role="cell" style={{ display: 'grid', gap: 6 }}>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <input className="input" inputMode="decimal" aria-label={`${a.name} balance in ${a.currency}`} placeholder={last ? `last ${(Math.abs(last.balance) / 100).toLocaleString('en-US')}` : a.currency === 'CRC' ? '98,198.45' : '$'} value={main[a.id] ?? ''} onChange={(e) => setMain({ ...main, [a.id]: e.target.value })} />
                      <GlassBtn type="button" className="btn btn-sm" title="The bank shows the same as the app" onClick={() => setMain({ ...main, [a.id]: String(Math.abs(ledger) / 100) })}>Matches</GlassBtn>
                    </div>
                    {card && a.currency === 'CRC' && <input className="input" inputMode="decimal" aria-label={`${a.name} dollar part`} placeholder="+ $ part, e.g. 275.30" value={usd[a.id] ?? ''} onChange={(e) => setUsd({ ...usd, [a.id]: e.target.value })} />}
                    {p !== null && <span className="small">{p === ledger ? <Pill tone="income">✓ matches</Pill> : <span className="muted">Difference {formatMoney(p - ledger, a.currency, { signed: true })}</span>}</span>}
                  </div>
                  <div role="cell" className="small">{last ? <>{formatDateCR(last.date)}<div className="muted">{formatMoney(last.balance, a.currency)}</div></> : <span className="muted">Never</span>}
                    {isDue && <div><Pill tone="debt">due</Pill></div>}</div>
                </div>
              );
            })}
          </div>
          <p className="small muted" style={{ margin: 0 }}>Leave a box empty to skip that account. Cards: the colón and dollar parts are added together at the rate above, because your dollar purchases are already logged in colones.</p>
          {err && <p role="alert" style={{ color: 'var(--expense)', margin: 0 }}>{err}</p>}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, alignItems: 'center' }}>
            <span className="small faint" style={{ marginRight: 'auto' }}>{rows.filter((r) => preview(r.account) !== null).length} of {rows.length} filled · empty rows are skipped</span>
            <GlassBtn type="button" className="btn" title="Fill every empty row with the app's balance: for accounts you checked and that haven't changed" onClick={() => setMain(Object.fromEntries(rows.map((r) => [r.account.id, main[r.account.id] || String(Math.abs(ledgerNow.get(r.account.id)?.total ?? 0) / 100)])))}>Rest match the app</GlassBtn>
            <GlassBtn className="btn btn-primary" type="submit">Save check-in</GlassBtn>
          </div>
        </form>
      </Glass>
    </>
  );
}

/** A card account that starts today with what you owe now, so nothing before today needs fixing. */
function AddCardForm({ rate: pageRate, onDone }: { rate: number | null; onDone: () => void }) {
  const [rateRaw, setRateRaw] = useState(pageRate ? String(pageRate / 100) : '');
  const [rateNote, setRateNote] = useState(pageRate ? 'from the check-in page' : '');
  useEffect(() => {
    if (pageRate) return;
    const failed = "Couldn't get today's rate. Type it (colones per dollar).";
    setRateNote('Getting the rate for today…');
    void rateWithInfo(todayISO()).then((q) => { if (q) { setRateRaw((r) => r || String(q.rate / 100)); setRateNote(rateLabel(q.info, todayISO())); } else setRateNote(failed); })
      .catch(() => setRateNote(failed));
  }, [pageRate]);
  const rate = parseAmountInput(rateRaw, 'CRC');
  const [name, setName] = useState('');
  const [owedRaw, setOwedRaw] = useState('');
  const [usdRaw, setUsdRaw] = useState('');
  const [due, setDue] = useState('');
  const [stmt, setStmt] = useState('');
  const [err, setErr] = useState('');
  async function save() {
    const n = name.trim();
    if (!n) return setErr('Name the card, e.g. "BAC Visa ··1234"');
    const owed = owedRaw.trim() ? parseAmountInput(owedRaw, 'CRC') : 0;
    const usdPart = usdRaw.trim() ? parseAmountInput(usdRaw, 'USD') : 0;
    if (owed === null || usdPart === null) return setErr("Can't read an amount");
    if (usdPart && !rate) return setErr('Type the dollar rate below (colones per dollar), e.g. 505');
    const now = Date.now();
    const id = newId();
    const day = (v: string) => { const d = Number(v); return d >= 1 && d <= 31 ? d : undefined; };
    const account: Account = { id, name: n, institution: 'BAC Credomatic', type: 'credit_card', currency: 'CRC', openingBalance: 0, openingDate: todayISO(), isLiquid: false, archived: false, cardDueDay: day(due), cardStatementDay: day(stmt), createdAt: now, updatedAt: now };
    account.openingBalance = statementBalance(account, owed, usdPart, rate);
    await saveAccount(account);
    await saveSnapshot(id, todayISO(), account.openingBalance);
    onDone();
  }
  return (
    <form onSubmit={(e) => { e.preventDefault(); void save(); }} style={{ display: 'grid', gap: 12 }}>
      <div className="field"><label htmlFor="ac-n">Card</label><input id="ac-n" data-autofocus className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="BAC Visa ··1234" /></div>
      <div className="grid2">
        <div className="field"><label htmlFor="ac-o">Owed in colones today</label><input id="ac-o" className="input" inputMode="decimal" value={owedRaw} onChange={(e) => setOwedRaw(e.target.value)} placeholder="98,198.45" /></div>
        <div className="field"><label htmlFor="ac-u">Owed in dollars</label><input id="ac-u" className="input" inputMode="decimal" value={usdRaw} onChange={(e) => setUsdRaw(e.target.value)} placeholder="275.30" /></div>
      </div>
      {usdRaw.trim() !== '' && (
        <div className="field"><label htmlFor="ac-r">Dollar rate (colones per $)</label><input id="ac-r" className="input" inputMode="decimal" value={rateRaw} onChange={(e) => { setRateRaw(e.target.value); setRateNote('Typed by you'); }} placeholder="505.20" />
          <span className="small muted">{rateNote}{rate && parseAmountInput(usdRaw, 'USD') ? ` · $${usdRaw} ≈ ${formatMoney(Math.round((parseAmountInput(usdRaw, 'USD')! * rate) / 100), 'CRC')}` : ''}</span></div>
      )}
      <div className="grid2">
        <div className="field"><label htmlFor="ac-s">Statement closes on day</label><input id="ac-s" className="input" inputMode="numeric" value={stmt} onChange={(e) => setStmt(e.target.value)} placeholder="optional" /></div>
        <div className="field"><label htmlFor="ac-d">Payment due on day</label><input id="ac-d" className="input" inputMode="numeric" value={due} onChange={(e) => setDue(e.target.value)} placeholder="optional, shows on the calendar" /></div>
      </div>
      <p className="small muted" style={{ margin: 0 }}>The card starts today with this balance. Expenses you log on it from now on raise it; payments lower it. The due day puts it on your calendar and in the bell a week ahead.</p>
      {err && <p role="alert" style={{ color: 'var(--expense)', margin: 0 }}>{err}</p>}
      <div style={{ display: 'flex', justifyContent: 'flex-end' }}><GlassBtn className="btn btn-primary" type="submit">Add card</GlassBtn></div>
    </form>
  );
}

/** Savings the bank moves by itself: say whether the app keeps this balance up to date on its own. */
function AutoNote({ accountId, goal }: { accountId: string; goal: boolean }) {
  const l = useLedger();
  const rules = l.recurring.filter((r) => r.active && (r.template as { to?: { accountId: string } }).to?.accountId === accountId);
  if (rules.length) return <div className="small" style={{ color: 'var(--income)' }}>Automatic: {rules.map((r) => `${formatMoney(templateAmount(r), 'CRC', { decimals: 0 })} ${describeSchedule(r.schedule).toLowerCase()}`).join(' + ')}</div>;
  if (!goal) return null;
  return <div className="small"><Link to="/goals">Not automatic yet: set it up</Link> so this updates on its own</div>;
}

/**
 * Why an account is off: the gap finder's clues, each with how much of the gap it explains and, where it's safe,
 * a fix that changes the movements themselves (never a made-up correction): count movements dated before the
 * account's start, undo an old check-in correction, delete a copy. Everything else opens the movements to look at.
 */
function GapClues({ account, gap, rate, onFixed }: { account: Account; gap: number; rate: number | null; onFixed: (closed: number) => void }) {
  const l = useLedger();
  const [busy, setBusy] = useState('');
  const fmt = (v: number) => formatMoney(v, account.currency, { signed: true });
  const clues = useMemo(() => findGapCauses({ account, accounts: l.accounts, txs: l.transactions, snapshots: l.snapshots, gap, today: todayISO(), rate, fmt: (v) => formatMoney(v, account.currency) }),
    [account, l.accounts, l.transactions, l.snapshots, gap, rate]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!clues.length) return <span className="small muted" style={{ flexBasis: '100%' }}>Nothing in your movements explains it: likely something the bank has that isn't logged yet. Compare with the statement in <Link to="/reconcile">Reconcile</Link>.</span>;
  const act = async (c: Clue) => {
    setBusy(c.txIds.join());
    try {
      if (c.kind === 'before-start') {
        const first = l.transactions.filter((t) => c.txIds.includes(t.id)).map((t) => t.date).sort()[0]!;
        await saveAccount({ ...account, openingDate: first, updatedAt: Date.now() });
      } else if (c.kind === 'past-fix') await deleteTransactions(c.txIds);
      else if (c.kind === 'duplicate') await deleteTransactions([c.txIds[1]!]);
      onFixed(c.amount);
    } finally { setBusy(''); }
  };
  const label: Partial<Record<Clue['kind'], string>> = { 'before-start': 'Count them in this balance', 'past-fix': 'Undo that correction', duplicate: 'Delete the copy' };
  return (
    <div className="gap-clues" role="list" aria-label={`Why ${account.name} may be off`}>
      <span className="label">Why it may be off</span>
      {clues.map((c, k) => (
        <div key={k} role="listitem" className={`gap-clue${c.exact ? ' exact' : ''}`}>
          <span className="gap-clue-amt money">{fmt(c.amount)}{c.exact && <span className="gap-clue-tag">the whole gap</span>}</span>
          <span className="small">{c.text}</span>
          <span className="gap-clue-acts">
            <Link className="btn btn-sm btn-ghost" to={`/transactions?ids=${c.txIds.join(',')}`}>See {c.txIds.length === 1 ? 'it' : `the ${c.txIds.length}`}</Link>
            {label[c.kind] && <button type="button" className="btn btn-sm" disabled={!!busy} onClick={() => void act(c)}>{label[c.kind]}</button>}
          </span>
        </div>
      ))}
    </div>
  );
}
