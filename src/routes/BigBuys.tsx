/**
 * Budget → Big buys: expensive things you want, each saved for apart in its own fund.
 * Set a price (and a date, if you want), put money in whenever you can, and when the
 * fund holds the price, "Bought it" records the purchase paid from that fund.
 */
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useLedger } from '../app/data';
import { Glass, Money, Pill } from '../design/components';
import { InfoTip } from '../design/components/InfoTip';
import { PageHeader, Sheet } from '../ui/Sheet';
import { GlassBtn } from '../design/liquid';
import { bigBuyStatus, contribution, purchase, sortBigBuys, type BigBuyStatus } from '../domain/bigbuys';
import { asSavings } from '../domain/fundmoves';
import type { FlowContext } from '../domain/ledger';
import type { Goal } from '../domain/schemas';
import { newId, saveGoal, savePot, saveTransaction } from '../db/repo';
import { formatMoney, parseAmountInput } from '../lib/money';
import { formatDateCR, todayISO } from '../lib/dates';

const KEEP_TYPES = new Set(['savings', 'goal_savings', 'checking', 'cash']);
const crc = (v: number) => formatMoney(v, 'CRC');

/** The big buys with what each fund holds now. Shared by this page and the Activity strip. */
export function useBigBuys() {
  const l = useLedger();
  const today = todayISO();
  return useMemo(() => {
    const saved = (g: Goal) => (g.potId ? l.balances.get(l.pot.get(g.potId)?.accountId ?? '')?.pots.get(g.potId) ?? 0 : 0);
    return sortBigBuys(l.goals.filter((g) => g.bigBuy && !g.archived).map((goal) => ({ goal, saved: saved(goal), status: bigBuyStatus(goal, saved(goal), today) })));
  }, [l, today]);
}

export default function BigBuys() {
  const l = useLedger();
  const items = useBigBuys();
  const [edit, setEdit] = useState<Goal | 'new' | null>(null);
  const [fund, setFund] = useState<Goal | null>(null);
  const [buy, setBuy] = useState<Goal | null>(null);
  const wishes = items.filter((x) => !x.status.bought);
  const bought = items.filter((x) => x.status.bought);
  const totalSaved = wishes.reduce((s, x) => s + x.saved, 0);
  const totalPrice = wishes.reduce((s, x) => s + x.goal.target, 0);
  const perQ = wishes.reduce((s, x) => s + (x.status.perQuincena ?? 0), 0);

  return (
    <div className="fit">
      <PageHeader title="Big buys" sub="Expensive things you want, each saved for apart in its own fund, never mixed with your other savings.">
        <GlassBtn className="btn btn-primary" onClick={() => setEdit('new')}>+ Big buy</GlassBtn>
      </PageHeader>

      {items.length === 0 ? (
        <Glass strong pad={24} className="bb-empty">
          <h2 className="card-h" style={{ marginTop: 0 }}>Save for something big, on purpose</h2>
          <p className="muted" style={{ margin: '0 0 14px' }}>A laptop, a trip, a phone, a bike. Add it with its price and, if you want, a date. It gets its own fund, so the money
            stays apart from your emergency fund and other savings, and you see exactly how much to set aside each quincena to get there.</p>
          <GlassBtn className="btn btn-primary" onClick={() => setEdit('new')}>+ Add your first big buy</GlassBtn>
        </Glass>
      ) : (
        <div className="fill bb-page">
          {wishes.length > 0 && (
            <div className="bb-summary">
              <span><span className="stat-label">Set apart</span><b className="money">{crc(totalSaved)} <span className="small faint">of {crc(totalPrice)}</span></b></span>
              <span><span className="stat-label">Still to save</span><b className="money">{crc(Math.max(0, totalPrice - totalSaved))}</b></span>
              {perQ > 0 && <span><span className="stat-label">Per quincena <InfoTip text="What to put in each quincena (the 15th and the 30th) to have every big buy with a date on time." /></span><b className="money" style={{ color: 'var(--savings)' }}>{crc(perQ)}</b></span>}
            </div>
          )}
          <div className="bb-grid">
            {wishes.map(({ goal, saved, status }) => (
              <BigBuyCard key={goal.id} goal={goal} saved={saved} s={status} onFund={() => setFund(goal)} onBuy={() => setBuy(goal)} onEdit={() => setEdit(goal)} />
            ))}
          </div>
          <Glass pad={18} className="bb-how">
            <h2 className="card-h" style={{ margin: 0 }}>How it works</h2>
            <ol>
              <li><b>Its own fund.</b> Each big buy gets a fund inside the account you pick, so the money is set apart: it is not free to spend and not your emergency fund.</li>
              <li><b>Put money in.</b> From spending money it counts as saved this month. From another fund it is only moved, never counted twice.</li>
              <li><b>Bought it.</b> When the fund holds the price, record the purchase: it is paid from the fund, so your month's budget is not hit.</li>
            </ol>
          </Glass>
          {bought.length > 0 && (
            <Glass pad={16} className="bb-bought">
              <h2 className="card-h" style={{ margin: '0 0 8px' }}>Bought</h2>
              {bought.map(({ goal }) => (
                <div key={goal.id} className="bb-bought-row">
                  <b>{goal.name}</b><span className="small faint">{goal.boughtAt ? formatDateCR(goal.boughtAt) : ''}</span>
                  <span className="money">{crc(goal.target)}</span>
                  <GlassBtn className="btn btn-sm btn-ghost" onClick={() => void saveGoal({ ...goal, archived: true })}>Hide</GlassBtn>
                </div>
              ))}
            </Glass>
          )}
        </div>
      )}

      <Sheet open={!!edit} onClose={() => setEdit(null)} title={edit === 'new' ? 'New big buy' : 'Edit big buy'}>
        {edit && <EditForm goal={edit === 'new' ? null : edit} onDone={() => setEdit(null)} />}
      </Sheet>
      <Sheet open={!!fund} onClose={() => setFund(null)} title={fund ? `Put money into ${fund.name}` : ''}>
        {fund && <FundForm goal={fund} onDone={() => setFund(null)} />}
      </Sheet>
      <Sheet open={!!buy} onClose={() => setBuy(null)} title={buy ? `Bought ${buy.name}` : ''}>
        {buy && <BuyForm goal={buy} onDone={() => setBuy(null)} />}
      </Sheet>
      {!l.accounts.length && <p className="small muted">Add an account first: the fund lives inside one of your accounts.</p>}
    </div>
  );
}

function BigBuyCard({ goal, saved, s, onFund, onBuy, onEdit }: { goal: Goal; saved: number; s: BigBuyStatus; onFund: () => void; onBuy: () => void; onEdit: () => void }) {
  const l = useLedger();
  const where = l.account.get(l.pot.get(goal.potId ?? '')?.accountId ?? '')?.name;
  return (
    <Glass strong pad={18} className="bb-card">
      <div className="bb-top">
        <h3>{goal.name}</h3>
        {s.canBuy ? <Pill tone="income">Ready to buy</Pill> : goal.targetDate ? <Pill tone={s.monthsLeft === 0 ? 'debt' : 'neutral'}>by {formatDateCR(goal.targetDate)}</Pill> : null}
      </div>
      {goal.note && <p className="small muted bb-note">{goal.note}</p>}
      <div className="bb-amounts">
        <Money amount={saved} size={26} weight={800} />
        <span className="small faint">of {crc(goal.target)}</span>
        <span className="bb-pct">{Math.round(s.pct * 100)}%</span>
      </div>
      <div className="bb-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(s.pct * 100)} aria-label={`${goal.name} saved`}>
        <span style={{ width: `${s.pct * 100}%` }} />
      </div>
      <p className="small bb-plan">
        {s.canBuy ? 'The full price is set apart. Buy it whenever you want.'
          : s.perQuincena !== undefined && s.monthsLeft ? <>Put <b className="money">{crc(s.perQuincena)}</b> each quincena ({crc(s.requiredMonthly ?? 0)} a month) to have it on time. {crc(s.remaining)} to go.</>
          : s.monthsLeft === 0 ? <>The date has come: {crc(s.remaining)} still missing.</>
          : <>{crc(s.remaining)} to go. Add a date to see how much to set aside each quincena.</>}
      </p>
      <div className="bb-actions">
        <GlassBtn className="btn btn-sm btn-primary" onClick={onFund}>Put money in</GlassBtn>
        <GlassBtn className="btn btn-sm" onClick={onBuy} disabled={saved <= 0}>Bought it</GlassBtn>
        <GlassBtn className="btn btn-sm btn-ghost" onClick={onEdit}>Edit</GlassBtn>
        {where && <span className="small faint bb-where">Fund in {where}</span>}
      </div>
    </Glass>
  );
}

function EditForm({ goal, onDone }: { goal: Goal | null; onDone: () => void }) {
  const l = useLedger();
  const keepIn = l.accounts.filter((a) => !a.archived && a.currency === 'CRC' && KEEP_TYPES.has(a.type));
  const defAcc = keepIn.find((a) => a.type === 'savings' || a.type === 'goal_savings') ?? keepIn[0];
  const [name, setName] = useState(goal?.name ?? '');
  const [price, setPrice] = useState(goal ? String(goal.target / 100) : '');
  const [date, setDate] = useState(goal?.targetDate ?? '');
  const [note, setNote] = useState(goal?.note ?? '');
  const [acc, setAcc] = useState(goal ? l.pot.get(goal.potId ?? '')?.accountId ?? '' : defAcc?.id ?? '');
  const [err, setErr] = useState('');
  async function save() {
    const target = parseAmountInput(price, 'CRC');
    if (!name.trim()) return setErr('Give it a name');
    if (!target) return setErr('Enter the price');
    if (date && date <= todayISO()) return setErr('Pick a date in the future, or leave it empty');
    const now = Date.now();
    let potId = goal?.potId;
    if (!potId) {
      if (!acc) return setErr('Pick where the money is kept');
      potId = newId();
      await savePot({ id: potId, accountId: acc, name: `Big buy · ${name.trim()}`, owner: 'mine', purpose: `Saving apart for ${name.trim()}`, archived: false, createdAt: now, updatedAt: now });
    } else {
      const pot = l.pot.get(potId);
      if (pot && pot.name !== `Big buy · ${name.trim()}`) await savePot({ ...pot, name: `Big buy · ${name.trim()}` });
    }
    await saveGoal({
      id: goal?.id ?? newId(), name: name.trim(), currency: 'CRC', target, targetDate: date || undefined, potId, accountId: undefined,
      archived: false, bigBuy: true, note: note.trim() || undefined, boughtAt: goal?.boughtAt, boughtTxId: goal?.boughtTxId,
      createdAt: goal?.createdAt ?? now, updatedAt: now,
    });
    onDone();
  }
  async function remove() {
    if (!goal) return;
    const pot = l.pot.get(goal.potId ?? '');
    const bal = pot ? l.balances.get(pot.accountId)?.pots.get(pot.id) ?? 0 : 0;
    if (bal > 0 && !window.confirm(`Its fund still holds ${crc(bal)}. Remove the big buy anyway? The money stays in the account, it just isn't set apart any more.`)) return;
    await saveGoal({ ...goal, archived: true });
    if (pot && bal === 0) await savePot({ ...pot, archived: true });
    onDone();
  }
  return (
    <form onSubmit={(e) => { e.preventDefault(); void save(); }} style={{ display: 'grid', gap: 12 }}>
      <div className="field"><label htmlFor="bb-n">What is it</label><input id="bb-n" data-autofocus className="input" placeholder="Laptop, trip to Japan, new phone…" value={name} onChange={(e) => setName(e.target.value)} /></div>
      <div className="grid2">
        <div className="field"><label htmlFor="bb-p">Price</label><input id="bb-p" className="input input-amount" inputMode="decimal" placeholder="650k" value={price} onChange={(e) => setPrice(e.target.value)} /></div>
        <div className="field"><label htmlFor="bb-d">Want it by <span className="small faint">optional</span></label><input id="bb-d" type="date" className="input" value={date} min={todayISO()} onChange={(e) => setDate(e.target.value)} /></div>
      </div>
      {!goal && (
        <div className="field"><label htmlFor="bb-a">Keep the money in <InfoTip text="The account that holds this big buy's own fund. The money stays in that account but is set apart, so it never counts as free to spend or as your emergency fund." /></label>
          <select id="bb-a" className="input" value={acc} onChange={(e) => setAcc(e.target.value)}>{keepIn.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></div>
      )}
      <div className="field"><label htmlFor="bb-note">Note <span className="small faint">optional</span></label><input id="bb-note" className="input" placeholder="Model, store, link…" value={note} onChange={(e) => setNote(e.target.value)} /></div>
      {err && <p className="small" style={{ color: 'var(--expense)', margin: 0 }}>{err}</p>}
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
        {goal && <GlassBtn type="button" className="btn btn-ghost" style={{ marginRight: 'auto' }} onClick={() => void remove()}>Remove</GlassBtn>}
        <GlassBtn type="submit" className="btn btn-primary">{goal ? 'Save' : 'Add big buy'}</GlassBtn>
      </div>
    </form>
  );
}

function FundForm({ goal, onDone }: { goal: Goal; onDone: () => void }) {
  const l = useLedger();
  const pot = l.pot.get(goal.potId ?? '');
  const ctx: FlowContext = { accountType: (id) => l.account.get(id)?.type };
  const saved = pot ? l.balances.get(pot.accountId)?.pots.get(pot.id) ?? 0 : 0;
  const s = bigBuyStatus(goal, saved, todayISO());
  // Any CRC place with money: an account's free money, or another fund (not this one).
  const places = l.accounts.filter((a) => !a.archived && a.currency === 'CRC' && KEEP_TYPES.has(a.type)).flatMap((a) => {
    const b = l.balances.get(a.id);
    const free = (b?.total ?? 0) - [...(b?.pots.values() ?? [])].reduce((x, y) => x + y, 0);
    return [{ key: `${a.id}|`, label: `${a.name} · free money (${crc(free)})` },
      ...l.pots.filter((p) => p.accountId === a.id && !p.archived && p.id !== goal.potId).map((p) => ({ key: `${a.id}|${p.id}`, label: `${a.name} · ${p.name} (${crc(b?.pots.get(p.id) ?? 0)})` }))];
  });
  const [from, setFrom] = useState(places.find((p) => l.account.get(p.key.split('|')[0]!)?.type === 'checking')?.key ?? places[0]?.key ?? '');
  const [raw, setRaw] = useState(s.perQuincena ? String(Math.min(s.perQuincena, s.remaining) / 100) : '');
  const [err, setErr] = useState('');
  async function save() {
    const amount = parseAmountInput(raw, 'CRC');
    if (!amount) return setErr('Enter an amount');
    if (!pot) return setErr('This big buy lost its fund. Edit it and save again.');
    const [fa, fp] = from.split('|');
    const tx = contribution(goal, fa!, fp || undefined, pot.accountId, amount, { id: newId(), date: todayISO(), now: Date.now() });
    if (tx.from.accountId === tx.to.accountId && tx.from.potId === tx.to.potId) return setErr('Pick another place');
    const sav = asSavings(tx, ctx, l.categories, l.pots);
    await saveTransaction(sav ?? tx);
    onDone();
  }
  return (
    <form onSubmit={(e) => { e.preventDefault(); void save(); }} style={{ display: 'grid', gap: 12 }}>
      <p className="small muted" style={{ margin: 0 }}>{crc(saved)} of {crc(goal.target)} set apart. {s.remaining ? `${crc(s.remaining)} to go.` : 'Fully saved.'}</p>
      <div className="field"><label htmlFor="bf-a">Amount</label><input id="bf-a" data-autofocus className="input input-amount" inputMode="decimal" value={raw} onChange={(e) => setRaw(e.target.value)} placeholder="25k" /></div>
      <div className="field"><label htmlFor="bf-f">From <InfoTip text="From spending money it counts as saved this month. From another fund it is only moved: it was already counted as saved." /></label>
        <select id="bf-f" className="input" value={from} onChange={(e) => setFrom(e.target.value)}>{places.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}</select></div>
      {err && <p className="small" style={{ color: 'var(--expense)', margin: 0 }}>{err}</p>}
      <div style={{ display: 'flex', justifyContent: 'flex-end' }}><GlassBtn type="submit" className="btn btn-primary">Set it apart</GlassBtn></div>
    </form>
  );
}

function BuyForm({ goal, onDone }: { goal: Goal; onDone: () => void }) {
  const l = useLedger();
  const pot = l.pot.get(goal.potId ?? '');
  const saved = pot ? l.balances.get(pot.accountId)?.pots.get(pot.id) ?? 0 : 0;
  const cats = l.categories.filter((c) => !c.archived && ['Living', 'Discretionary', 'Fixed'].includes(c.group));
  const [raw, setRaw] = useState(String(Math.min(goal.target, saved) / 100));
  const [cat, setCat] = useState(cats.find((c) => /personal/i.test(c.name))?.id ?? cats[0]?.id ?? '');
  const [err, setErr] = useState('');
  async function save() {
    const amount = parseAmountInput(raw, 'CRC');
    if (!amount) return setErr('Enter what you paid');
    if (!pot) return setErr('This big buy lost its fund.');
    if (amount > saved) return setErr(`The fund holds ${crc(saved)}. Put the rest in first, or enter what came from the fund.`);
    if (!cat) return setErr('Pick a category');
    const tx = purchase(goal, pot.accountId, amount, cat, { id: newId(), date: todayISO(), now: Date.now() });
    await saveTransaction(tx);
    await saveGoal({ ...goal, boughtAt: todayISO(), boughtTxId: tx.id });
    onDone();
  }
  return (
    <form onSubmit={(e) => { e.preventDefault(); void save(); }} style={{ display: 'grid', gap: 12 }}>
      <p className="small muted" style={{ margin: 0 }}>Records the purchase paid from its fund ({crc(saved)} set apart). Anything left over stays in the fund; move it back from Funds whenever you want.</p>
      <div className="grid2">
        <div className="field"><label htmlFor="bq-a">Paid</label><input id="bq-a" data-autofocus className="input input-amount" inputMode="decimal" value={raw} onChange={(e) => setRaw(e.target.value)} /></div>
        <div className="field"><label htmlFor="bq-c">Category</label><select id="bq-c" className="input" value={cat} onChange={(e) => setCat(e.target.value)}>{cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
      </div>
      {err && <p className="small" style={{ color: 'var(--expense)', margin: 0 }}>{err}</p>}
      <div style={{ display: 'flex', justifyContent: 'flex-end' }}><GlassBtn type="submit" className="btn btn-primary">Bought it 🎉</GlassBtn></div>
    </form>
  );
}

/** Activity → a slim strip with the big buys you are saving for. */
export function BigBuysStrip() {
  const items = useBigBuys().filter((x) => !x.status.bought);
  if (!items.length) return null;
  return (
    <div className="tc-strip bb-strip" role="region" aria-label="Big buys">
      <span className="tc-head"><b>Big buys</b> <span className="small faint">saved apart, in their own funds</span></span>
      <div className="tc-plans">
        {items.slice(0, 4).map(({ goal, saved, status }) => (
          <Link key={goal.id} to="/big-buys" className="tc-plan" title="Open Big buys">
            <b>{goal.name}</b>
            <span className="small faint">{crc(saved)} of {crc(goal.target)}</span>
            <span className="bb-bar bb-bar-sm" aria-hidden><span style={{ width: `${status.pct * 100}%` }} /></span>
          </Link>
        ))}
        {items.length > 4 && <Link to="/big-buys" className="tc-plan tc-more">+{items.length - 4} more</Link>}
      </div>
    </div>
  );
}
