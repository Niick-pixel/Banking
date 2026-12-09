/** Where is my money: what you hold, split into mine / hers (I'm holding it) / set aside. */
import { useMemo, useState } from 'react';
import { useLedger } from '../app/data';
import { Glass } from '../design/components';
import { InfoTip } from '../design/components/InfoTip';
import { whereIsMyMoney } from '../domain/views';
import { formatMoney } from '../lib/money';

export function useWhereMoney() {
  const l = useLedger();
  return useMemo(() => whereIsMyMoney(l.accounts, l.pots, l.balances, l.toCRC), [l.accounts, l.pots, l.balances, l.toCRC]);
}

export function WhereMoney() {
  const w = useWhereMoney();
  const [open, setOpen] = useState(false);
  const all = w.total.mine + w.total.hers + w.total.setAside;
  if (!all) return null;
  const pct = (v: number) => `${Math.max(0, (v / all) * 100)}%`;
  const parts = [
    { key: 'mine', label: 'Mine', v: w.total.mine, color: 'var(--income)', tip: 'Free to use: not set aside in any fund.' },
    { key: 'hers', label: 'Hers (I’m holding it)', v: w.total.hers, color: 'var(--hers)', tip: 'In funds that belong to her. It sits in your accounts but isn’t yours to spend.' },
    { key: 'aside', label: 'Set aside', v: w.total.setAside, color: 'var(--savings)', tip: 'In your own funds: goals, emergency, plans.' },
  ];
  return (
    <Glass pad={14} className="where-money">
      <div className="where-head">
        <b>Where is my money</b>
        <span className="small muted">{formatMoney(all, 'CRC')} in your accounts</span>
        <button className="btn btn-sm btn-ghost" style={{ marginLeft: 'auto' }} aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Hide accounts' : 'By account'}</button>
      </div>
      <div className="where-bar" role="img" aria-label={parts.map((p) => `${p.label} ${formatMoney(p.v, 'CRC')}`).join(', ')}>
        {parts.map((p) => p.v > 0 && <span key={p.key} style={{ width: pct(p.v), background: p.color }} />)}
      </div>
      <div className="where-legend">
        {parts.map((p) => <span key={p.key}><i style={{ background: p.color }} />{p.label} <b className="money">{formatMoney(p.v, 'CRC')}</b><InfoTip text={p.tip} /></span>)}
      </div>
      {open && (
        <table className="table where-table">
          <thead><tr><th>Account</th><th className="num">Mine</th><th className="num">Hers</th><th className="num">Set aside</th><th className="num">Total</th></tr></thead>
          <tbody>{w.accounts.map((r) => (
            <tr key={r.account.id}><td>{r.account.name}</td><td className="num money">{formatMoney(r.mine, 'CRC')}</td><td className="num money">{r.hers ? formatMoney(r.hers, 'CRC') : '—'}</td><td className="num money">{r.setAside ? formatMoney(r.setAside, 'CRC') : '—'}</td><td className="num money"><b>{formatMoney(r.total, 'CRC')}</b></td></tr>
          ))}</tbody>
        </table>
      )}
    </Glass>
  );
}
