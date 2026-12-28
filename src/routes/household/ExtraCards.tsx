/**
 * Extension (additional) cards on a credit card, edited inside the card's form (v0.63, Household).
 * Each has its own last 4 digits and holder, shares the card's limit and statement, and may have a cap.
 */
import { useState } from 'react';
import type { Account } from '../../domain/schemas';
import { personLabel, type HouseholdPref, type Person } from '../../domain/household';
import { formatMoney, parseAmountInput } from '../../lib/money';
import './extraCards.css';

type Extra = NonNullable<Account['extraCards']>[number];

export function ExtraCardsEditor({ account, household, onChange }: { account: Account; household: HouseholdPref; onChange: (cards: Extra[] | undefined) => void }) {
  const cards = account.extraCards ?? [];
  const [draft, setDraft] = useState<{ last4: string; holder: Person; name: string; cap: string } | null>(null);
  const [err, setErr] = useState('');
  const set = (next: Extra[]) => onChange(next.length ? next : undefined);
  function add() {
    if (!draft) return;
    if (!/^\d{4}$/.test(draft.last4)) { setErr('Type the 4 digits the card ends in.'); return; }
    if (draft.last4 === account.cardLast4 || cards.some((c) => c.last4 === draft.last4)) { setErr('That card is already on this account.'); return; }
    const cap = draft.cap.trim() ? parseAmountInput(draft.cap, account.currency) : null;
    if (draft.cap.trim() && (cap === null || cap <= 0)) { setErr('Can’t read the cap: type an amount like 150k, or leave it empty.'); return; }
    set([...cards, { last4: draft.last4, holder: draft.holder, ...(draft.name.trim() ? { name: draft.name.trim() } : {}), ...(cap ? { monthlyCap: cap } : {}) }]);
    setDraft(null); setErr('');
  }
  return (
    <div className="field xc-box">
      <span className="xc-head"><b>Extension cards</b> <span className="small faint">Same limit and statement, their own last 4 digits. Their alerts land here and count as the holder’s.</span></span>
      {cards.length > 0 && (
        <ul className="xc-list">
          {cards.map((c) => (
            <li key={c.last4}>
              <span><b>••{c.last4}</b> {c.name && <span className="muted">{c.name}</span>}</span>
              <span className="small muted">{personLabel(c.holder, household)}{c.monthlyCap ? ` · cap ${formatMoney(c.monthlyCap, account.currency, { decimals: 0 })} per statement` : ''}</span>
              <button type="button" className="btn btn-ghost btn-sm" aria-label={`Remove card ending ${c.last4}`} onClick={() => set(cards.filter((x) => x.last4 !== c.last4))}>Remove</button>
            </li>
          ))}
        </ul>
      )}
      {draft ? (
        <div className="xc-form">
          <div className="grid2">
            <div className="field"><label htmlFor="xc-l4">Ends in</label><input id="xc-l4" className="input" inputMode="numeric" maxLength={4} placeholder="1234" value={draft.last4} onChange={(e) => setDraft({ ...draft, last4: e.target.value.replace(/\D/g, '') })} /></div>
            <div className="field"><label htmlFor="xc-h">Whose card</label>
              <select id="xc-h" className="input" value={draft.holder} onChange={(e) => setDraft({ ...draft, holder: e.target.value as Person })}>
                {(['hers', 'mine', 'shared'] as Person[]).map((p) => <option key={p} value={p}>{personLabel(p, household)}</option>)}
              </select></div>
          </div>
          <div className="grid2">
            <div className="field"><label htmlFor="xc-n">Name <span className="faint">(optional)</span></label><input id="xc-n" className="input" placeholder="Ana’s card" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></div>
            <div className="field"><label htmlFor="xc-c">Cap per statement <span className="faint">(optional)</span></label><input id="xc-c" className="input" inputMode="decimal" placeholder="150k" value={draft.cap} onChange={(e) => setDraft({ ...draft, cap: e.target.value })} /></div>
          </div>
          {err && <span className="small" role="alert" style={{ color: 'var(--expense)' }}>{err}</span>}
          <span style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setDraft(null); setErr(''); }}>Cancel</button>
            <button type="button" className="btn btn-sm" onClick={add}>Add card</button>
          </span>
        </div>
      ) : (
        <button type="button" className="btn btn-ghost btn-sm" style={{ justifySelf: 'start' }} onClick={() => setDraft({ last4: '', holder: 'hers', name: '', cap: '' })}>＋ Extension card</button>
      )}
    </div>
  );
}
