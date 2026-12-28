/**
 * Plan → Household (v0.63): two people, one set of money. Living costs per person this month, extension
 * cards against their caps, spending money, and a fair settle-up for shared costs. The math is in
 * domain/household.ts on the same rows as Home's "Living costs" (entriesOf), so the three people add up to it.
 * Neutral words only: "yours", "theirs", "shared"; never who "overspent".
 */
import { useId, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useLedger } from '../../app/data';
import { usePref } from '../../app/prefs';
import { Glass } from '../../design/components';
import { ChipGroup } from '../../design/components/ChipGroup';
import { InfoTip } from '../../design/components/InfoTip';
import { GlassBtn } from '../../design/liquid';
import { PageHeader } from '../../ui/Sheet';
import { entriesOf } from '../../domain/reportQuery';
import { capUse, devicePerson, PEOPLE, personLabel, setDevicePerson, settleUp, spendingByPerson, type Person } from '../../domain/household';
import { formatMoney, parseAmountInput } from '../../lib/money';
import { todayISO } from '../../lib/dates';
import './plan-extra.css';

const MONTH = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const crc = (n: number) => formatMoney(Math.round(n), 'CRC', { decimals: 0 });
const shiftMonth = (m: string, by: number) => { const d = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5)) - 1 + by, 1)); return d.toISOString().slice(0, 7); };
const ddmm = (d: string) => d.split('-').reverse().slice(0, 2).join('/');

export default function Household() {
  const l = useLedger();
  const [h, setH] = usePref('household');
  const today = todayISO();
  const [month, setMonth] = useState(today.slice(0, 7));
  const [device, setDevice] = useState<Person>(devicePerson);
  const entries = useMemo(() => entriesOf(l.transactions, l.flowCtx), [l.transactions, l.flowCtx]);
  const byId = useMemo(() => new Map(l.transactions.map((t) => [t.id, t])), [l.transactions]);
  const spend = useMemo(() => spendingByPerson(entries, byId, l.accounts, month), [entries, byId, l.accounts, month]);
  const caps = useMemo(() => capUse(l.accounts, l.transactions, today), [l.accounts, l.transactions, today]);
  const settle = useMemo(() => settleUp(entries, byId, l.accounts, month, h), [entries, byId, l.accounts, month, h]);
  const extras = l.accounts.filter((a) => !a.archived && a.extraCards?.length);
  const name = (p: Person) => personLabel(p, h);
  const total = PEOPLE.reduce((s, p) => s + spend[p].total, 0);
  const settled = h.settled?.[month];

  const nav = (
    <span className="hh-month no-print">
      <GlassBtn className="btn btn-sm btn-ghost" aria-label="Previous month" onClick={() => setMonth(shiftMonth(month, -1))}><ChevronLeft size={15} /></GlassBtn>
      <b>{MONTH[Number(month.slice(5)) - 1]} {month.slice(0, 4)}</b>
      <GlassBtn className="btn btn-sm btn-ghost" aria-label="Next month" disabled={month >= today.slice(0, 7)} onClick={() => setMonth(shiftMonth(month, 1))}><ChevronRight size={15} /></GlassBtn>
    </span>
  );

  if (!h.enabled) return (
    <div className="page-stack">
      <PageHeader title="Household" sub="Two people, one set of money: who spent what, extension cards, and a fair split of shared costs." />
      <Glass strong pad={20} className="rep-card hh-intro">
        <h2 className="card-h" style={{ margin: 0 }}>Turn on Household</h2>
        <ul className="hh-list">
          <li><b>Extension cards.</b> Add the extra card’s last 4 digits under your card (Accounts, or Debts → Cards). Its alerts land on the same card and count as its holder’s.</li>
          <li><b>Who, on every movement.</b> Yours, theirs or shared: filled in from the card, the account, or the phone it was added on.</li>
          <li><b>Spending per person</b>, a cap for an extension card (Coach tells you at 80 %), and spending money for each of you.</li>
          <li><b>Settle-up.</b> Shared costs split the way you agree (50/50 or another share), against who actually paid.</li>
        </ul>
        <div className="hh-row">
          <div className="field" style={{ minWidth: 220 }}><label htmlFor="hh-name">Your partner’s name</label>
            <input id="hh-name" className="input" placeholder="Partner" value={h.partnerName} onChange={(e) => void setH({ ...h, partnerName: e.target.value })} /></div>
          <GlassBtn className="btn btn-primary" onClick={() => void setH({ ...h, enabled: true })}>Turn on Household</GlassBtn>
        </div>
        <p className="small muted" style={{ margin: 0 }}>Nothing changes for movements you already have: they stay yours until you say otherwise. You can turn it off again in this page.</p>
      </Glass>
    </div>
  );

  return (
    <div className="page-stack">
      <PageHeader title="Household" sub={`You and ${name('hers')}: living costs per person, extension cards and settle-up.`} />
      <div className="scroll-box fill hh-scroll" tabIndex={0} aria-label="Household">
        <div className="hh-page">
          {nav}
          <div className="kpi-row">
            {PEOPLE.map((p) => {
              const allow = p === 'shared' ? 0 : h.allowance[p];
              return (
                <section key={p} className="home-card lg-card kpi">
                  <div className="kpi-top"><span className="kpi-label">{p === 'shared' ? 'Shared' : p === 'mine' ? 'Yours' : name('hers')}</span></div>
                  <div className="kpi-val money">{crc(spend[p].total)}</div>
                  <div className="kpi-sub">{allow ? <>{crc(Math.max(0, allow - spend[p].total))} of {crc(allow)} spending money left</> : <>{spend[p].count} movement{spend[p].count === 1 ? '' : 's'} · {total ? Math.round(spend[p].total / total * 100) : 0}% of living costs</>}</div>
                </section>
              );
            })}
            <section className="home-card lg-card kpi">
              <div className="kpi-top"><span className="kpi-label">Settle-up</span><InfoTip text="Each of you is responsible for your own costs and your share of the shared ones. What each actually paid is counted by the card used (an extension card is its holder's) or the account's owner; a shared account counts half each." /></div>
              <div className="kpi-val money">{settle.balance === 0 ? 'Even' : crc(Math.abs(settle.balance))}</div>
              <div className="kpi-sub">{settle.balance > 0 ? `${name('hers')} → you` : settle.balance < 0 ? `You → ${name('hers')}` : 'Nothing to move'}{settled !== undefined && ' · settled'}</div>
            </section>
          </div>

          <div className="home-row">
            <Glass strong pad={16} className="rep-card span-8" aria-label="Where it went">
              <div className="head"><h2 className="card-h" style={{ margin: 0 }}>Where it went</h2><Link className="link-sm" to="/transactions">Movements</Link></div>
              <PersonCats spend={spend} name={name} month={month} cat={(id) => l.category.get(id)?.name ?? 'Other'} />
            </Glass>
            <Glass strong pad={16} className="rep-card span-4" aria-label="Settle-up">
              <h2 className="card-h" style={{ margin: 0 }}>Settle-up · {MONTH[Number(month.slice(5)) - 1]}</h2>
              <dl className="hh-dl">
                <dt>Shared costs</dt><dd className="money">{crc(settle.shared)}</dd>
                <dt>Your part</dt><dd className="money">{crc(settle.owes.mine)}</dd>
                <dt>{name('hers')}’s part</dt><dd className="money">{crc(settle.owes.hers)}</dd>
                <dt>You paid</dt><dd className="money">{crc(settle.paid.mine)}</dd>
                <dt>{name('hers')} paid</dt><dd className="money">{crc(settle.paid.hers)}</dd>
              </dl>
              <p className="hh-result">{settle.balance === 0 ? 'You’re even this month.' : settle.balance > 0 ? <>{name('hers')} sends you <b>{crc(settle.balance)}</b> to be even.</> : <>You send {name('hers')} <b>{crc(-settle.balance)}</b> to be even.</>}</p>
              {settle.balance !== 0 && (settled === undefined
                ? <GlassBtn className="btn btn-sm" onClick={() => void setH({ ...h, settled: { ...h.settled, [month]: settle.balance } })}>Mark as settled</GlassBtn>
                : <span className="small muted">Marked settled ({crc(Math.abs(settled))}). <button type="button" className="btn-link" onClick={() => { const s = { ...h.settled }; delete s[month]; void setH({ ...h, settled: s }); }}>Undo</button></span>)}
              <span className="small faint">Move the money by SINPE Móvil; log it as a transfer if it goes between your own accounts.</span>
            </Glass>
          </div>

          <div className="home-row">
            <Glass strong pad={16} className="rep-card span-6" aria-label="Extension cards">
              <h2 className="card-h" style={{ margin: 0 }}>Extension cards</h2>
              {extras.length === 0 ? <p className="small muted" style={{ margin: 0 }}>None yet. Open a card in <Link to="/accounts">Accounts</Link> or <Link to="/debts">Debts → Cards</Link> and add “Extension card”.</p> : (
                <div className="hh-rows">
                  {extras.flatMap((a) => a.extraCards!.map((c) => {
                    const u = caps.find((x) => x.account.id === a.id && x.last4 === c.last4);
                    const tone = u ? (u.pct >= 1 ? 'over' : u.pct >= 0.8 ? 'near' : '') : '';
                    return (
                      <div key={`${a.id}-${c.last4}`} className="hh-cardrow">
                        <span className="hh-cardname"><b>{c.name || `Card ${c.last4}`}</b><span className="small muted">••{c.last4} · {name(c.holder)} · on {a.name}</span></span>
                        {u ? <>
                          <span className="hh-track" aria-hidden><i className={tone} style={{ width: `${Math.min(100, u.pct * 100)}%` }} /></span>
                          <span className="small money" title={`${ddmm(u.from)} → ${ddmm(u.to)}`}>{formatMoney(u.used, a.currency, { decimals: 0 })} / {formatMoney(u.cap, a.currency, { decimals: 0 })}</span>
                        </> : <span className="small faint" style={{ gridColumn: 'span 2' }}>No cap</span>}
                      </div>
                    );
                  }))}
                </div>
              )}
            </Glass>
            <Glass strong pad={16} className="rep-card span-6" aria-label="Settings">
              <h2 className="card-h" style={{ margin: 0 }}>How you split</h2>
              <div className="hh-row">
                <div className="field" style={{ minWidth: 160 }}><label htmlFor="hh-n2">Partner’s name</label><input id="hh-n2" className="input" placeholder="Partner" value={h.partnerName} onChange={(e) => void setH({ ...h, partnerName: e.target.value })} /></div>
                <div className="field" style={{ minWidth: 150 }}><label htmlFor="hh-share">Your share of shared costs</label>
                  <select id="hh-share" className="input" value={h.myShare} onChange={(e) => void setH({ ...h, myShare: Number(e.target.value) })}>
                    {[30, 40, 50, 60, 70].map((n) => <option key={n} value={n}>{n}% you · {100 - n}% {name('hers')}</option>)}
                  </select></div>
              </div>
              <label className="hh-check"><input type="checkbox" checked={h.settlePersonal} onChange={(e) => void setH({ ...h, settlePersonal: e.target.checked })} /> Also count personal costs one of you paid for the other</label>
              <div className="hh-row">
                <Allowance label="Your spending money" value={h.allowance.mine} onChange={(v) => void setH({ ...h, allowance: { ...h.allowance, mine: v } })} />
                <Allowance label={`${name('hers')}’s spending money`} value={h.allowance.hers} onChange={(v) => void setH({ ...h, allowance: { ...h.allowance, hers: v } })} />
              </div>
              <ChipGroup<Person> inline size="sm" label="This device is used by" value={device} onChange={(v) => { const p = v ?? 'mine'; setDevicePerson(p); setDevice(p); }}
                options={(['mine', 'hers'] as Person[]).map((p) => ({ value: p, label: p === 'mine' ? 'You' : name('hers') }))} />
              <span className="small faint">New movements added on this device start as that person’s. On {name('hers')}’s phone: open the app, sign in to the same sync folder (Settings → Sync), and pick “{name('hers')}” here.</span>
              <button type="button" className="btn-link small" style={{ justifySelf: 'start' }} onClick={() => void setH({ ...h, enabled: false })}>Turn off Household</button>
            </Glass>
          </div>
        </div>
      </div>
    </div>
  );
}

function PersonCats({ spend, name, cat, month }: { spend: ReturnType<typeof spendingByPerson>; name: (p: Person) => string; cat: (id: string) => string; month: string }) {
  const rows = PEOPLE.map((p) => ({ p, top: [...spend[p].byCategory].sort((a, b) => b[1] - a[1]).slice(0, 4), total: spend[p].total }));
  if (rows.every((r) => !r.total)) return <p className="small muted" style={{ margin: 0 }}>No living costs this month yet.</p>;
  return (
    <div className="hh-cats">
      {rows.map((r) => (
        <div key={r.p} className="hh-catcol">
          <b>{r.p === 'mine' ? 'Yours' : r.p === 'shared' ? 'Shared' : name(r.p)}</b>
          {r.top.length === 0 ? <span className="small faint">Nothing</span> : r.top.map(([id, v]) => (
            <span key={id} className="hh-catline"><Link to={`/transactions?cat=${id}&who=${r.p}&month=${month}`}>{cat(id)}</Link><span className="money">{crc(v)}</span></span>
          ))}
        </div>
      ))}
    </div>
  );
}

function Allowance({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  const [raw, setRaw] = useState(value ? String(value / 100) : '');
  const id = useId();
  return (
    <div className="field" style={{ minWidth: 150 }}><label htmlFor={id}>{label} <span className="faint">(a month)</span></label>
      <input id={id} className="input" inputMode="decimal" placeholder="none" value={raw} onChange={(e) => setRaw(e.target.value)}
        onBlur={() => { const v = raw.trim() ? parseAmountInput(raw, 'CRC') : 0; if (v !== null && v >= 0) onChange(v); }} /></div>
  );
}

