/**
 * What the number on the Activity tab counts: recurring bills set to "Remind me to confirm" whose day came
 * and went. They don't post by themselves, so each waits here with its real amount, Confirm and Skip.
 */
import { useState } from 'react';
import { BellRing } from 'lucide-react';
import { usePendingReminders } from '../app/useRecurring';
import { Glass } from '../design/components';
import { Sheet } from '../ui/Sheet';
import { PendingRow, RecurringForm } from './Bills';
import type { RecurringRule } from '../domain/schemas';

export function BillsToConfirm() {
  const pending = usePendingReminders();
  const [all, setAll] = useState(false);
  const [edit, setEdit] = useState<RecurringRule | null>(null);
  if (!pending.length) return null;
  const shown = all ? pending : pending.slice(0, 3);
  return (
    <Glass strong pad={12} className="bills-confirm" role="region" aria-label="Bills to confirm">
      <div className="bills-confirm-head">
        <BellRing size={16} aria-hidden style={{ color: 'var(--debt)' }} />
        <b>{pending.length} bill{pending.length === 1 ? '' : 's'} to confirm</b>
        <span className="small muted">This is the number on the Activity tab: bills set to remind you instead of posting by themselves. Check the real amount, then Confirm (it's logged) or Skip (not this time).</span>
      </div>
      {shown.map((p) => (
        <div key={`${p.rule.id}${p.date}`} className="bills-confirm-row">
          <PendingRow p={p} />
          <button type="button" className="btn btn-sm btn-ghost" title="Change the bill itself: amount, day, account, or make it post automatically" onClick={() => setEdit(p.rule)}>Edit bill</button>
        </div>
      ))}
      {pending.length > 3 && <button type="button" className="btn btn-sm btn-ghost" style={{ justifySelf: 'start' }} onClick={() => setAll((x) => !x)}>{all ? 'Show fewer' : `Show all ${pending.length}`}</button>}
      <Sheet open={!!edit} onClose={() => setEdit(null)} title={edit ? `Edit ${edit.name}` : ''}>
        {edit && <RecurringForm rule={edit} onDone={() => setEdit(null)} />}
      </Sheet>
    </Glass>
  );
}
