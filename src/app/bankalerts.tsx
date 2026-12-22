/**
 * BAC email alerts in the app: the engine (src-tauri/src/mail.rs) reads them from Gmail into the app
 * database; here each one becomes a movement (automatically when it's clear), or waits in the
 * "From your bank" inbox on Activity for one tap.
 */
import { useCallback, useEffect, useState } from 'react';
import { db } from '../db/db';
import { saveAccount, saveTransaction } from '../db/repo';
import { applyRules, type UserRule } from '../domain/userRules';
import { planAlert, merchantName, type AlertPlan, type BankAlert } from '../domain/bankalerts';
import { isSinpeMovil, SINPE_IN } from '../domain/sinpe';
import { todayISO } from '../lib/dates';
import type { Account, Transaction } from '../domain/schemas';
import { isTauri } from '../sync/backends';
import { formatMoney } from '../lib/money';
import { useLedger } from './data';
import { useQuickAdd } from './QuickAdd';
import { Glass, Pill } from '../design/components';
import { GlassBtn } from '../design/liquid';

const invoke = async <T,>(cmd: string, args?: Record<string, unknown>) => (await import('@tauri-apps/api/core')).invoke<T>(cmd, args);

export interface MailStatus {
  connected: boolean; user?: string | null; lastCheck?: number | null; lastError?: string | null; waiting: number; total: number; checking: boolean;
  /** How Gmail is reached. */
  auth: 'google' | 'password';
  /** "Sign in with Google" works (a Google client is built in or saved). */
  googleReady: boolean;
  googleBuiltIn: boolean;
  /** Your own client ID, when it isn't built in. */
  googleClientId?: string | null;
}

export const mailStatus = () => (isTauri() ? invoke<MailStatus>('mail_status').catch(() => null) : Promise.resolve(null));
export const mailConnect = (user: string, password: string) => invoke<number>('mail_connect', { user, password });
/** Opens the browser on Google's sign-in page and waits (up to 5 minutes) for you to allow access. */
export const mailGoogleSignIn = () => invoke<number>('mail_google_sign_in');
export const mailGoogleCancel = () => invoke<void>('mail_google_cancel');
export const mailGoogleClient = (id: string, secret: string) => invoke<void>('mail_google_client', { id, secret });
export const mailCheckNow = () => invoke<number>('mail_check_now');
export const mailDisconnect = () => invoke<void>('mail_disconnect');
const listAlerts = (status?: string) => invoke<BankAlert[]>('bank_alerts', { status: status ?? null });
const resolve = (id: string, status: 'logged' | 'duplicate' | 'dismissed' | 'new', txId?: string) => invoke<void>('bank_alert_resolve', { id, status, txId: txId ?? null });
const changed = () => window.dispatchEvent(new CustomEvent('northstar:bank-alerts'));

/**
 * Log what's clear, mark what you already logged, leave the rest for you. Runs on every engine
 * wake-up and whenever the engine finds new alerts.
 */
export async function processBankAlerts(): Promise<{ logged: number; duplicates: number; waiting: number }> {
  if (!isTauri()) return { logged: 0, duplicates: 0, waiting: 0 };
  const alerts = await listAlerts('new').catch(() => [] as BankAlert[]);
  if (!alerts.length) return { logged: 0, duplicates: 0, waiting: 0 };
  const [accounts, txs, categories, lendings, debts] = await Promise.all([db.accounts.toArray(), db.transactions.toArray(), db.categories.toArray(), db.lendings.toArray(), db.debts.toArray()]);
  const extras = { lendings, debts, today: todayISO() };
  // Your rules (Activity → Rules) run on logged alerts too; each logged alert waits in To review.
  const rules = (((await db.prefs.get('userRules'))?.value as UserRule[] | undefined) ?? []);
  let logged = 0, duplicates = 0, waiting = 0;
  // Oldest first, so the history that teaches categories grows in order.
  for (const a of [...alerts].reverse()) {
    const p = planAlert(a, accounts, txs, categories, Date.now(), extras);
    if (p.action === 'log') { const t = await saveTransaction(applyRules({ ...p.tx, reviewed: false }, rules, { onlyImport: true }).tx); txs.push(t); await resolve(a.id, 'logged', t.id); logged++; }
    else if (p.action === 'duplicate') { await resolve(a.id, 'duplicate', p.existing.id); duplicates++; }
    else waiting++;
  }
  if (logged || duplicates) {
    const parts = [logged && `${logged} logged for you`, duplicates && `${duplicates} you had already logged`].filter(Boolean).join(', ');
    window.dispatchEvent(new CustomEvent('northstar:toast', { detail: `From your BAC alerts: ${parts}.${waiting ? ` ${waiting} waiting on Activity.` : ''}` }));
  }
  changed();
  return { logged, duplicates, waiting };
}

/** Listen for the engine's "new alerts" signal. */
export function useBankAlertSync() {
  useEffect(() => {
    if (!isTauri()) return;
    let off: (() => void) | undefined;
    void import('@tauri-apps/api/event').then(async ({ listen }) => { off = await listen('engine:bank-alerts', () => void processBankAlerts()); });
    return () => off?.();
  }, []);
}

export function useWaitingAlerts(): [BankAlert[], () => void] {
  const [list, setList] = useState<BankAlert[]>([]);
  const refresh = useCallback(() => { if (isTauri()) void listAlerts('new').then(setList).catch(() => setList([])); }, []);
  useEffect(() => { refresh(); window.addEventListener('northstar:bank-alerts', refresh); return () => window.removeEventListener('northstar:bank-alerts', refresh); }, [refresh]);
  return [list, refresh];
}

const when = (at: string) => `${at.slice(8, 10)}/${at.slice(5, 7)} ${at.slice(11, 16)}`;

/** The "From your bank" inbox on Activity. Shows nothing when there's nothing waiting. */
export function BankInbox() {
  const [alerts] = useWaitingAlerts();
  const l = useLedger();
  const qa = useQuickAdd();
  const [busy, setBusy] = useState<string | null>(null);
  const [picks, setPicks] = useState<Record<string, string>>({});
  if (!alerts.length) return null;
  const spendCats = l.categories.filter((c) => !c.archived && ['Fixed', 'Living', 'Discretionary'].includes(c.group));
  const cards = l.accounts.filter((a) => !a.archived && (a.type === 'credit_card' || a.type === 'checking'));
  const sinpeTargets = l.accounts.filter((a) => !a.archived && (a.type === 'checking' || a.type === 'savings'));
  const extras = { lendings: l.lendings, debts: l.debts, today: todayISO() };
  const logOption = (a: BankAlert, tx: Transaction) => act(a.id, async () => { const t = await saveTransaction({ ...tx, reviewed: false, updatedAt: Date.now() } as Transaction); await resolve(a.id, 'logged', t.id); });
  const act = async (id: string, fn: () => Promise<unknown>) => { setBusy(id); try { await fn(); } finally { setBusy(null); changed(); } };

  return (
    <Glass pad={16} className="bank-inbox" aria-label="From your bank">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
        <b>From your bank <Pill tone="neutral">{alerts.length}</Pill></b>
        <span className="small muted">BAC email alerts that need a look (cards and SINPE Móvil). Once you choose, the same card and place are automatic next time.</span>
      </div>
      <ul className="bank-list">
        {alerts.map((a) => {
          const p: AlertPlan = planAlert(a, l.accounts, l.transactions, l.categories, Date.now(), extras);
          const draft = p.action === 'review' ? p.draft : undefined;
          const sinpe = isSinpeMovil(a);
          const pick = p.action === 'choose' ? (picks[a.id] ?? p.suggested ?? '') : '';
          return (
            <li key={a.id} className="bank-item">
              <div className="bank-main">
                <b>{sinpe ? (a.kind === SINPE_IN ? 'SINPE Móvil received' : 'SINPE Móvil sent') : merchantName(a.merchant)}</b>
                <span className="small muted">{sinpe ? `${a.merchant ? `“${a.merchant}”` : 'No memo'} · ${when(a.at)}` : `${a.brand} ••${a.last4} · ${when(a.at)}${a.kind && a.kind !== 'COMPRA' ? ` · ${a.kind}` : ''}`}</span>
                <span className="small">{p.why}</span>
              </div>
              <b className="money bank-amt">{formatMoney(a.amount, a.currency === 'USD' ? 'USD' : 'CRC')}</b>
              <div className="bank-actions">
                {sinpe && p.action === 'review' && !p.account && (
                  <select className="input input-inline" aria-label="Account your SINPE Móvil number is linked to" defaultValue="" disabled={busy === a.id}
                    onChange={(e) => { const acc = sinpeTargets.find((c) => c.id === e.target.value); if (acc) void act(a.id, async () => { await saveAccount({ ...acc, sinpeMovil: true, updatedAt: Date.now() } as Account); await processBankAlerts(); }); }}>
                    <option value="" disabled>My SINPE Móvil goes to…</option>
                    {sinpeTargets.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.currency})</option>)}
                  </select>
                )}
                {p.action === 'choose' && (
                  <>
                    <select className="input input-inline" aria-label={`What the SINPE Móvil of ${formatMoney(a.amount, a.currency === 'USD' ? 'USD' : 'CRC')} was`} value={pick} disabled={busy === a.id}
                      onChange={(e) => setPicks((m) => ({ ...m, [a.id]: e.target.value }))}>
                      <option value="" disabled>This was…</option>
                      {p.options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
                    </select>
                    <GlassBtn className="btn btn-sm" disabled={!pick || busy === a.id} onClick={() => { const o = p.options.find((x) => x.id === pick); if (o) void logOption(a, o.tx); }}>Log it</GlassBtn>
                  </>
                )}
                {p.action === 'review' && !p.account && a.last4 && (
                  <select className="input input-inline" aria-label={`Account for ${a.brand} ending ${a.last4}`} defaultValue="" disabled={busy === a.id}
                    onChange={(e) => { const acc = cards.find((c) => c.id === e.target.value); if (acc) void act(a.id, async () => { await saveAccount({ ...acc, cardLast4: a.last4, updatedAt: Date.now() } as Account); await processBankAlerts(); }); }}>
                    <option value="" disabled>This card is…</option>
                    {cards.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.currency})</option>)}
                  </select>
                )}
                {draft && (
                  <select className="input input-inline" aria-label={`Category for ${merchantName(a.merchant)}`} defaultValue={draft.kind === 'expense' ? draft.categoryId ?? '' : ''} disabled={busy === a.id}
                    onChange={(e) => { const categoryId = e.target.value; if (categoryId) void act(a.id, async () => { const t = await saveTransaction({ ...draft, categoryId, updatedAt: Date.now() } as Transaction); await resolve(a.id, 'logged', t.id); }); }}>
                    <option value="" disabled>Category…</option>
                    {spendCats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                )}
                {p.action === 'review' && p.account && !draft && (
                  <GlassBtn className="btn btn-sm" disabled={busy === a.id} onClick={() => { qa.open(); void resolve(a.id, 'dismissed').then(changed); }}>Log it myself</GlassBtn>
                )}
                <button className="btn btn-sm btn-ghost" disabled={busy === a.id} onClick={() => void act(a.id, () => resolve(a.id, 'duplicate'))}>Already logged</button>
                <button className="btn btn-sm btn-ghost" disabled={busy === a.id} onClick={() => void act(a.id, () => resolve(a.id, 'dismissed'))}>Ignore</button>
              </div>
            </li>
          );
        })}
      </ul>
    </Glass>
  );
}
