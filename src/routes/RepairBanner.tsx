/**
 * One place for fixes: when movements are counted the wrong way, this banner sends you to
 * Check and repair (/repair), where you see every change before it is saved. It replaces the
 * old per-page fix buttons, so no screen changes your data on its own anymore.
 */
import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useLedger } from '../app/data';
import { repairProposals } from '../domain/repair';

export function RepairBanner({ only }: { only?: string[] }) {
  const l = useLedger();
  const proposals = useMemo(() => (l.ready ? repairProposals({ accounts: l.accounts, pots: l.pots, categories: l.categories, transactions: l.transactions, debts: l.debts }, l.flowCtx) : []), [l]);
  const sure = proposals.filter((p) => p.confident && (!only || only.includes(p.group)));
  if (!sure.length) return null;
  return (
    <div className="glass repair-banner" role="region" aria-label="Movements to repair">
      <span><b>{sure.length} movement{sure.length > 1 ? 's are' : ' is'} counted the wrong way</b> <span className="small muted">(logged before the new rules). Nothing changes until you approve it.</span></span>
      <Link to="/repair" className="btn btn-sm btn-primary">Review and repair</Link>
    </div>
  );
}
