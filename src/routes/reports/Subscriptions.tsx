/**
 * Reports → Subscriptions: every charge that comes back each month or year (found in the history), what it
 * costs a month and a year in colones, the next renewal, price rises, and a "Still using it?" switch per row
 * (stored in the `subscriptions` preference) so the ones you don't use add up to what you could save.
 * Math in domain/subscriptions.ts.
 */
import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useLedger } from '../../app/data';
import { usePref } from '../../app/prefs';
import { Glass, Pill } from '../../design/components';
import { InfoTip } from '../../design/components/InfoTip';
import { PageHeader } from '../../ui/Sheet';
import { detectSubscriptions, summarize, whenText, type Subscription } from '../../domain/subscriptions';
import { formatMoney } from '../../lib/money';
import { formatDateCR, todayISO } from '../../lib/dates';
import { crc, Stat } from './kit';
import './subs.css';

const own = (s: Subscription, n: number) => (s.currency === 'CRC' ? crc(n) : formatMoney(n, s.currency as 'USD'));
const inDays = (d: number) => (d === 0 ? 'today' : d === 1 ? 'tomorrow' : `in ${d} days`);

export default function Subscriptions() {
  const l = useLedger();
  const today = todayISO();
  const [pref, setPref] = usePref('subscriptions');
  const subs = useMemo(() => detectSubscriptions(l.transactions, { today, toCRC: l.toCRC, recurring: l.recurring, categories: l.categories }), [l.transactions, l.toCRC, l.recurring, l.categories, today]);
  const sum = useMemo(() => summarize(subs, pref.notUsing, today), [subs, pref.notUsing, today]);
  const off = new Set(pref.notUsing);
  const renewSum = sum.renewals.reduce((s, x) => s + x.priceCRC, 0);
  const toggle = (k: string, using: boolean) => void setPref({ ...pref, notUsing: using ? pref.notUsing.filter((x) => x !== k) : [...new Set([...pref.notUsing, k])] });

  return (
    <div className="fit">
      <PageHeader title="Subscriptions" sub="Everything that charges you every month or every year, what it costs, and what you could stop paying." />
      <div className="scroll-box fill" tabIndex={0} aria-label="Subscriptions">
        <div className="rq-page">
          <Glass strong pad={16} className="rq-stats">
            <Stat label="Per month" value={crc(sum.perMonth)} note={`${subs.length} subscription${subs.length === 1 ? '' : 's'}`} />
            <Stat label="Per year" value={crc(sum.perYear)} note={<>Yearly ones counted once <InfoTip text="Monthly ones count 12 times a year, yearly ones once. Per month is the year's total divided by 12. Dollar charges are in colones at today's rate." /></>} />
            <Stat label="Renewing in 30 days" value={crc(renewSum)} note={`${sum.renewals.length} charge${sum.renewals.length === 1 ? '' : 's'}`} />
            <Stat label="You could save" value={crc(sum.couldSave)} tone={sum.couldSave ? 'var(--income)' : undefined}
              note={sum.notUsingCount ? `a year, from ${sum.notUsingCount} you don't use` : 'Untick "Still using it?" on any you don\'t use'} />
          </Glass>

          <div className="sw-two">
            <Glass strong pad={16} className="rep-card">
              <div className="rep-head"><h2 className="card-h">Every subscription, next charge first</h2><span className="small faint">Prices in colones</span></div>
              {!subs.length ? <p className="small muted" style={{ margin: 0 }}>Nothing found yet. A subscription shows here once the same charge has come back three months in a row (or twice, a year apart).</p> : (
                <div className="sw-rows" role="table" aria-label="Subscriptions">
                  <div className="sw-row sw-headrow" role="row"><span role="columnheader">Subscription</span><span role="columnheader">Next charge</span><span role="columnheader" className="r">Price</span><span role="columnheader" className="r">A year</span><span role="columnheader" className="r">Still using it?</span></div>
                  {subs.map((s) => <SubRow key={s.key} s={s} today={today} using={!off.has(s.key)} onToggle={(u) => toggle(s.key, u)} />)}
                </div>
              )}
            </Glass>
            <Glass strong pad={16} className="rep-card sw-side">
              <h2 className="card-h" style={{ margin: 0 }}>Renewing in the next 30 days</h2>
              {!sum.renewals.length ? <p className="small muted" style={{ margin: 0 }}>Nothing renews in the next 30 days.</p> : (
                <ul className="sw-list">{sum.renewals.map((s) => (
                  <li key={s.key} className={off.has(s.key) ? 'idle' : ''}><span><b>{s.name}</b><br /><span className="small faint">{formatDateCR(s.next)} · {inDays(s.daysToNext)}{s.cadence === 'yearly' ? ' · yearly' : ''}</span></span><b className="money">{crc(s.priceCRC)}</b></li>))}</ul>
              )}
              <h2 className="card-h" style={{ margin: '6px 0 0' }}>Price rises in the last 12 months</h2>
              {!sum.increases.length ? <p className="small muted" style={{ margin: 0 }}>No price went up in the last 12 months.</p> : (
                <ul className="sw-list">{sum.increases.map((s) => (
                  <li key={s.key}><span><b>{s.name}</b><br /><span className="small faint">{own(s, s.increase!.from)} → {own(s, s.increase!.to)} {whenText(s.increase!.date, today)}</span></span>
                    <span className="r"><b className="money sw-up">+{crc(s.increase!.yearlyCRC)}</b><br /><span className="small faint">a year</span></span></li>))}</ul>
              )}
              <details className="sw-how">
                <summary className="small">How this is worked out</summary>
                <ul className="small muted">
                  <li><b>A subscription</b> is the same description (case, accents and reference numbers ignored) charged every 25 to 36 days, three times or more in a row, or about a year apart.</li>
                  <li><b>The price</b> has to stay about the same (within 10%); the last charge may differ, which is how a price rise shows. Dollar charges are compared in dollars.</li>
                  <li><b>Left out:</b> stopped ones (no charge for 45 days, or 13 months for yearly ones), Tasa Cero cuotas, and rent, loans and groceries (by their category).</li>
                  <li><b>Next charge</b> is a month (or a year) after the last one, on the same day.</li>
                  <li>Want one in your bills and the forecast? Add it in <Link to="/bills">Bills</Link>.</li>
                </ul>
              </details>
            </Glass>
          </div>
        </div>
      </div>
    </div>
  );
}

function SubRow({ s, today, using, onToggle }: { s: Subscription; today: string; using: boolean; onToggle: (using: boolean) => void }) {
  const inc = s.increase;
  return (
    <div className={`sw-row ${using ? '' : 'idle'}`} role="row">
      <span role="cell" className="sw-name"><b title={s.name}>{s.name}</b>
        <span className="small faint">{s.cadence === 'monthly' ? 'Monthly' : 'Yearly'} · {s.charges.length} charges since {formatDateCR(s.charges[0]!.date)}{s.tracked ? ' · in your bills' : ''}</span>
        {inc && <span className="small sw-up">Went up {own(s, inc.diff)} {whenText(inc.date, today)}</span>}
      </span>
      <span role="cell" className="small"><span>{formatDateCR(s.next)}</span><br /><span className="faint">{inDays(s.daysToNext)}</span></span>
      <span role="cell" className="r"><span className="money">{crc(s.priceCRC)}</span>{s.currency !== 'CRC' && <><br /><span className="small faint">{own(s, s.price)}</span></>}</span>
      <span role="cell" className="r money">{crc(s.yearlyCRC)}</span>
      <span role="cell" className="r">
        <label className="sw-use"><input type="checkbox" checked={using} onChange={(e) => onToggle(e.target.checked)} aria-label={`Still using ${s.name}`} /> {using ? 'Yes' : <Pill tone="income">No · save {crc(s.yearlyCRC)}</Pill>}</label>
      </span>
    </div>
  );
}
