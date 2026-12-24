/**
 * Plan → Aguinaldo: give a windfall (aguinaldo, a bonus, a sale) a job in one tap. Pick the money that came
 * in, see a split across cards and loans (highest rate first, then family loans), the emergency cushion,
 * your goals and a capped fun share, adjust any line, read what each does in plain words, then "Do it"
 * records every payment and fund move at once, with Undo. Math in domain/windfallplan.ts.
 */
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useLedger } from '../../app/data';
import { usePref } from '../../app/prefs';
import { Glass, Pill } from '../../design/components';
import { InfoTip } from '../../design/components/InfoTip';
import { GlassBtn } from '../../design/liquid';
import { PageHeader, Toast } from '../../ui/Sheet';
import { deleteTransactions, newId, saveTransactions } from '../../db/repo';
import { debtStatus } from '../../domain/ledger';
import { WINDFALL_RE } from '../../coach/context';
import { assigned, defaultCandidate, effectOf, proposeSplit, setLine, windfallCandidates, windfallMoves, type WindfallLine } from '../../domain/windfallplan';
import type { Side } from '../../domain/schemas';
import { formatMoney, parseAmountInput } from '../../lib/money';
import { formatDateCR, todayISO } from '../../lib/dates';
import { Stat } from '../reports/kit';
import './plan-extra.css';

const crc = (n: number) => formatMoney(Math.round(n), 'CRC', { decimals: 0 });
const SOURCE_TYPES = new Set(['checking', 'savings', 'cash', 'goal_savings']);
const KEEP_TYPES = new Set(['savings', 'goal_savings', 'checking', 'cash']);
const KIND_LABEL: Record<WindfallLine['kind'], string> = { card: 'Card', debt: 'Loan', family: 'Family loan', cushion: 'Cushion', goal: 'Goal', fun: 'Fun' };
const sideKey = (s?: Side) => (s ? `${s.accountId}|${s.potId ?? ''}` : '');
const keySide = (k: string): Side | undefined => { if (!k) return undefined; const [a, p] = k.split('|'); return p ? { accountId: a!, potId: p } : { accountId: a! }; };

export default function Windfall() {
  const l = useLedger();
  const today = todayISO();
  const [coachPrefs] = usePref('coach');
  const [efTarget] = usePref('efTargetMonths');
  const [toast, setToast] = useState<{ msg: string; ids?: string[] } | null>(null);

  // ── What came in ──
  const cands = useMemo(() => windfallCandidates(l.transactions, today, (t) => WINDFALL_RE.test(`${l.category.get(t.categoryId)?.name ?? ''} ${t.description}`)), [l.transactions, l.category, today]);
  const sources = l.accounts.filter((a) => !a.archived && a.currency === 'CRC' && SOURCE_TYPES.has(a.type));
  const [pick, setPick] = useState<string>(''); // a candidate's tx id, or 'manual'
  const first = defaultCandidate(cands);
  const chosen = pick === 'manual' ? undefined : cands.find((c) => c.txId === pick) ?? first;
  const [manualRaw, setManualRaw] = useState('');
  const [manualAcc, setManualAcc] = useState('');
  const amount = chosen ? chosen.amount : parseAmountInput(manualRaw, 'CRC') ?? 0;
  const fromAccountId = chosen ? chosen.accountId : manualAcc || sources.find((a) => a.type === 'checking')?.id || sources[0]?.id || '';
  const linkId = chosen ? `windfall:${chosen.txId}` : '';
  const doneBefore = linkId ? l.transactions.filter((t) => t.linkId === linkId) : [];

  // ── The places it can go ──
  const essentials = useMemo(() => {
    const mk = today.slice(0, 7);
    const months = [1, 2, 3].map((k) => { const d = new Date(`${mk}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() - k); return d.toISOString().slice(0, 7); });
    const vals = months.map((m) => l.flows.get(m)).filter(Boolean).map((f) => [...f!.byCategory].filter(([id]) => ['Fixed', 'Living'].includes(l.category.get(id)?.group ?? '')).reduce((s, [, v]) => s + Math.max(0, v), 0));
    return vals.length ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length) : 0;
  }, [l.flows, l.category, today]);
  const placeBal = (s?: Side) => (!s ? 0 : s.potId ? l.balances.get(s.accountId)?.pots.get(s.potId) ?? 0 : l.balances.get(s.accountId)?.total ?? 0);
  const fundPlaces = useMemo(() => l.accounts.filter((a) => !a.archived && a.currency === 'CRC' && KEEP_TYPES.has(a.type)).flatMap((a) => [
    ...(a.type === 'savings' || a.type === 'goal_savings' ? [{ key: `${a.id}|`, label: a.name }] : []),
    ...l.pots.filter((p) => p.accountId === a.id && !p.archived).map((p) => ({ key: `${a.id}|${p.id}`, label: `${a.name} · ${p.name}` })),
  ]), [l.accounts, l.pots]);
  const guessCushion = () => {
    const pots = l.pots.filter((p) => !p.archived && fundPlaces.some((f) => f.key === `${p.accountId}|${p.id}`));
    const p = pots.find((x) => /emergenc|cushion|colch|imprevist/i.test(x.name)) ?? pots.find((x) => x.owner === 'mine' && !/big buy/i.test(x.name));
    return p ? `${p.accountId}|${p.id}` : fundPlaces[0]?.key ?? '';
  };
  const [cushionKey, setCushionKey] = useState('');
  const cKey = cushionKey || guessCushion();
  const cushionSide = keySide(cKey);

  const input = useMemo(() => {
    const debts = [
      ...l.debts.filter((d) => d.status === 'active' && d.currency === 'CRC').map((d) => ({ id: d.id, name: d.creditor, kind: d.kind === 'family' ? 'family' as const : 'debt' as const, balance: Math.max(0, debtStatus(d, l.transactions).balance), annualRateBps: d.annualRateBps, debt: d })),
      ...l.accounts.filter((a) => a.type === 'credit_card' && !a.archived && a.currency === 'CRC').map((a) => ({ id: a.id, name: a.name, kind: 'card' as const, balance: Math.max(0, -(l.balances.get(a.id)?.total ?? 0)), annualRateBps: a.cardAnnualRateBps ?? 0 })),
    ].filter((d) => d.balance > 0);
    const goals = l.goals.filter((g) => !g.archived && !g.boughtAt && g.currency === 'CRC' && (g.potId || g.accountId)).flatMap((g) => {
      const to: Side | undefined = g.potId ? (l.pot.get(g.potId) ? { accountId: l.pot.get(g.potId)!.accountId, potId: g.potId } : undefined) : { accountId: g.accountId! };
      if (!to || sideKey(to) === cKey) return [];
      return [{ id: g.id, name: g.name, target: g.target, saved: placeBal(to), to, targetDate: g.targetDate }];
    });
    return { amount, debts, goals, funPct: coachPrefs.windfallFreeMaxPct, cushion: { label: 'Emergency cushion', balance: placeBal(cushionSide), monthlyEssentials: essentials, targetMonths: efTarget, to: cushionSide } };
  }, [l, amount, cKey, essentials, efTarget, coachPrefs.windfallFreeMaxPct]); // eslint-disable-line react-hooks/exhaustive-deps

  const proposal = useMemo(() => proposeSplit(input), [input]);
  const [lines, setLines] = useState<WindfallLine[]>(proposal);
  useEffect(() => setLines(proposal), [proposal]);
  const given = assigned(lines);
  const left = amount - given;
  const fun = lines.find((x) => x.kind === 'fun')?.amount ?? 0;
  const ectx = { monthlyEssentials: essentials, total: amount, funPct: input.funPct };
  const change = (id: string, v: number) => setLines((ls) => setLine(ls, id, v, amount));

  async function doIt() {
    const { txs, skipped } = windfallMoves(lines, { fromAccountId, date: today, now: Date.now(), linkId: linkId || `windfall:${newId()}`, newId, categories: l.categories, pots: l.pots, flowCtx: l.flowCtx, debts: l.debts });
    if (!txs.length) { setToast({ msg: skipped.length ? `Nothing recorded: ${skipped[0]!.line.label}: ${skipped[0]!.why}` : 'Nothing to record: give some of it a job first.' }); return; }
    try {
      await saveTransactions(txs);
      const moved = txs.reduce((s, t) => s + ('amount' in t ? t.amount : 0), 0);
      setToast({ msg: `Done: ${txs.length} movement${txs.length > 1 ? 's' : ''}, ${crc(moved)} given a job${skipped.length ? ` (${skipped.length} skipped)` : ''}.`, ids: txs.map((t) => t.id) });
    } catch (e) { setToast({ msg: `Couldn't record it: ${e instanceof Error ? e.message : String(e)}` }); }
  }

  const fromName = l.account.get(fromAccountId)?.name ?? 'the account';

  return (
    <div className="fit">
      <PageHeader title="Aguinaldo" sub="Give your aguinaldo, a bonus or a sale a job before it melts: debts, cushion, goals, and some fun." />
      <div className="scroll-box fill" tabIndex={0} aria-label="Aguinaldo split">
        <div className="rq-page">
          <div className="wf-top">
            <Glass strong pad={16} className="rep-card">
              <h2 className="card-h" style={{ margin: 0 }}>The money</h2>
              {cands.length > 0 && (
                <div className="wf-cands" role="radiogroup" aria-label="Money that came in">
                  {cands.slice(0, 4).map((c) => (
                    <button key={c.txId} type="button" role="radio" aria-checked={chosen?.txId === c.txId} className={`wf-cand ${chosen?.txId === c.txId ? 'on' : ''}`} onClick={() => setPick(c.txId)}>
                      <b className="money">{crc(c.amount)}</b>
                      <span className="small faint">{c.description || 'Income'} · {formatDateCR(c.date)}</span>
                    </button>
                  ))}
                  <button type="button" role="radio" aria-checked={pick === 'manual' || !chosen} className={`wf-cand ${!chosen ? 'on' : ''}`} onClick={() => setPick('manual')}>
                    <b>Another amount</b><span className="small faint">type it in</span>
                  </button>
                </div>
              )}
              {!chosen && (
                <div className="grid2">
                  <div className="field"><label htmlFor="wf-amt">Amount</label><input id="wf-amt" className="input input-amount" inputMode="decimal" placeholder="750k" value={manualRaw} onChange={(e) => setManualRaw(e.target.value)} /></div>
                  <div className="field"><label htmlFor="wf-acc">It's in</label>
                    <select id="wf-acc" className="input" value={fromAccountId} onChange={(e) => setManualAcc(e.target.value)}>{sources.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></div>
                </div>
              )}
              {chosen && <p className="small muted" style={{ margin: 0 }}>Came into <b>{fromName}</b> on {formatDateCR(chosen.date)}. Payments and moves go out of there.</p>}
              <div className="field"><label htmlFor="wf-cush">Your cushion is kept in <InfoTip text="The fund or savings account that holds your emergency money. The cushion line moves money there, and 'months' is what it holds divided by what your essentials (Fixed + Living) cost a month, on average over the last 3 months." /></label>
                <select id="wf-cush" className="input" value={cKey} onChange={(e) => setCushionKey(e.target.value)}>
                  {!fundPlaces.length && <option value="">No savings fund yet</option>}
                  {fundPlaces.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
                </select></div>
              {doneBefore.length > 0 && <p className="small wf-note" role="status">You already split this one on {formatDateCR(doneBefore[0]!.date)} ({doneBefore.length} movements). Doing it again would pay twice.</p>}
            </Glass>

            <Glass strong pad={16} className="rep-card">
              <div className="rq-stats">
                <Stat label="Windfall" value={crc(amount)} note={chosen?.named ? 'Named like an aguinaldo or bonus' : chosen ? 'Larger than your usual income' : 'Typed in'} />
                <Stat label="Given a job" value={crc(given)} note={`${lines.filter((x) => x.amount > 0).length} lines`} />
                <Stat label="Left" value={crc(left)} tone={left > 0 ? 'rgb(var(--amber))' : undefined} note={left > 0 ? `Stays in ${fromName}` : 'Every colón has a job'} />
                <Stat label="Fun money" value={crc(fun)} note={`Cap ${Math.round(input.funPct * 100)}% (Settings → Coach)`} />
              </div>
              <ul className="wf-effects" aria-label="What it does">
                {lines.filter((x) => x.amount > 0).map((x) => { const e = effectOf(x, ectx); return <li key={x.id} className={`tone-${e.tone}`}><b>{x.label}</b> {e.text}</li>; })}
                {amount > 0 && given === 0 && <li>Nothing given a job yet.</li>}
                {amount === 0 && <li>Pick the money that came in, or type an amount.</li>}
              </ul>
            </Glass>
          </div>

          <Glass strong pad={16} className="rep-card">
            <div className="rep-head">
              <h2 className="card-h" style={{ margin: 0 }}>The split <InfoTip text="First the fun share is set apart, at your cap. Then cards and loans with interest get paid, highest rate first, then family loans. Then the cushion is filled up to your emergency-fund target (Settings), then your goals and big buys, soonest date first. Anything left after every need goes to the cushion, like the Coach's splitter. Change any line: the total never goes above the windfall." /></h2>
              <GlassBtn className="btn btn-sm btn-ghost" onClick={() => setLines(proposal)}>Back to the proposal</GlassBtn>
            </div>
            {amount <= 0 ? <p className="small muted" style={{ margin: 0 }}>No amount yet.</p> : (
              <div className="wf-rows">
                {lines.map((x) => <SplitRow key={x.id} line={x} total={amount} onChange={(v) => change(x.id, v)} effect={effectOf(x, ectx)} />)}
              </div>
            )}
            <div className="wf-foot">
              <span className="small">{left > 0 ? <><b className="money">{crc(left)}</b> left without a job: it stays in {fromName}.</> : <>All {crc(amount)} has a job.</>}</span>
              <span className="small faint">Fun money stays in {fromName}: nothing to record.</span>
              <GlassBtn className="btn btn-primary" disabled={amount <= 0 || given - fun <= 0} onClick={() => void doIt()}>Do it</GlassBtn>
            </div>
            {!input.debts.length && !input.goals.length && <p className="small faint" style={{ margin: 0 }}>No debts or goals to fund. Add goals or big buys on <Link to="/goals">Savings & goals</Link> or <Link to="/big-buys">Big buys</Link>.</p>}
          </Glass>
        </div>
      </div>
      {toast && <Toast message={toast.msg} action={toast.ids ? 'Undo' : undefined} onAction={() => toast.ids && void deleteTransactions(toast.ids)} onDone={() => setToast(null)} />}
    </div>
  );
}

function SplitRow({ line, total, onChange, effect }: { line: WindfallLine; total: number; onChange: (v: number) => void; effect: { text: string; tone: string } }) {
  const [raw, setRaw] = useState<string | null>(null);
  const max = Math.min(line.max, total);
  const sub = line.kind === 'card' || line.kind === 'debt' || line.kind === 'family'
    ? `${crc(line.balance ?? 0)} owed${line.rateBps ? ` · ${line.rateGuessed ? 'about ' : ''}${(line.rateBps / 100).toFixed(line.rateBps % 100 ? 1 : 0)}% a year${line.rateGuessed ? ' (a usual card rate; add yours on the card)' : ''}` : line.kind === 'family' ? ' · no interest' : ''}`
    : line.kind === 'cushion' ? (line.need > 0 ? `${crc(line.need)} short of your target` : 'At your target')
    : line.kind === 'goal' ? `${crc(line.saved ?? 0)} of ${crc(line.target ?? 0)}`
    : 'Spend it on whatever you like';
  const commit = () => { if (raw === null) return; const v = parseAmountInput(raw, 'CRC'); onChange(v ?? 0); setRaw(null); };
  return (
    <div className={`wf-row k-${line.kind}`}>
      <span className="wf-name"><b>{line.label}</b><span className="small faint"><Pill tone={line.kind === 'fun' ? 'neutral' : line.kind === 'cushion' || line.kind === 'goal' ? 'savings' : 'debt'}>{KIND_LABEL[line.kind]}</Pill> {sub}</span></span>
      <input type="range" className="wf-slider" min={0} max={Math.max(1, max)} step={Math.max(1, Math.min(1_000_00, max))} value={line.amount} aria-label={`${line.label}: amount`} onChange={(e) => { const v = Number(e.target.value); onChange(v > max - 1_000_00 ? max : v); }} disabled={max <= 0} />
      <input className="input wf-amt" inputMode="decimal" aria-label={`${line.label}: amount in colones`} value={raw ?? String(Math.round(line.amount / 100))} onChange={(e) => setRaw(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') commit(); }} />
      <span className={`small wf-eff tone-${effect.tone}`}>{effect.text}</span>
    </div>
  );
}
