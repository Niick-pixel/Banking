import { asCardPayment, misloggedCardPayments } from '../domain/cards';
import { strayDebtMoney } from '../domain/fundmoves';
/**
 * The only way the UI writes data. Every write is validated with Zod, recorded
 * in the audit log (so it can be undone), and goes through one place, where the
 * folder-vault persistence (desktop plan D1) will hook in.
 */
import { db, type AufwindDB } from './db';
import {
  AccountSchema, CategorySchema, ProductSchema, LendingSchema, type Product, type Lending, SelfLoanSchema, GoalSchema, BalanceSnapshotSchema, RecurringRuleSchema, InstallmentPlanSchema, PotSchema, TransactionSchema, DebtSchema,
  type Account, type Category, type SelfLoan, type Goal, type BalanceSnapshot, type RecurringRule, type InstallmentPlan, type Pot, type Transaction, type Debt, type ImportBatch,
} from '../domain/schemas';
import type { ImportPlan } from '../import/workbook';
import { dueCuotaTransactions } from '../domain/installments';
import { buildOccurrence, dueOccurrences, recurringTxId } from '../domain/recurring';
import { todayISO } from '../lib/dates';

export const newId = () => crypto.randomUUID();

type Table = 'transactions' | 'accounts' | 'pots' | 'categories' | 'installments' | 'debts' | 'selfLoans' | 'goals' | 'snapshots' | 'recurring' | 'products' | 'lendings';
const schemas = {
  transactions: TransactionSchema, accounts: AccountSchema, pots: PotSchema, categories: CategorySchema,
  installments: InstallmentPlanSchema, debts: DebtSchema, selfLoans: SelfLoanSchema, goals: GoalSchema, snapshots: BalanceSnapshotSchema, recurring: RecurringRuleSchema,
  products: ProductSchema, lendings: LendingSchema,
} as const;

async function audited<T extends { id: string }>(d: AufwindDB, table: Table, record: T): Promise<T> {
  const parsed = schemas[table].parse(record) as unknown as T;
  const before = await (d[table] as unknown as { get(id: string): Promise<T | undefined> }).get(parsed.id);
  await (d[table] as unknown as { put(v: T): Promise<unknown> }).put(parsed);
  await d.audit.add({ at: Date.now(), table, recordId: parsed.id, action: before ? 'update' : 'create', before, after: parsed });
  return parsed;
}

export async function saveTransaction(tx: Transaction, d = db) {
  return d.transaction('rw', d.transactions, d.audit, () => audited(d, 'transactions', { ...tx, updatedAt: Date.now() }));
}
export async function saveAccount(a: Account, d = db) {
  return d.transaction('rw', d.accounts, d.audit, () => audited(d, 'accounts', { ...a, updatedAt: Date.now() }));
}
export async function savePot(p: Pot, d = db) {
  return d.transaction('rw', d.pots, d.audit, () => audited(d, 'pots', { ...p, updatedAt: Date.now() }));
}
export async function saveCategory(c: Category, d = db) {
  return d.transaction('rw', d.categories, d.audit, () => audited(d, 'categories', { ...c, updatedAt: Date.now() }));
}
export async function saveSelfLoan(x: SelfLoan, d = db) {
  return d.transaction('rw', d.selfLoans, d.audit, () => audited(d, 'selfLoans', { ...x, updatedAt: Date.now() }));
}
export async function saveProduct(x: Product, d = db) {
  return d.transaction('rw', d.products, d.audit, () => audited(d, 'products', { ...x, updatedAt: Date.now() }));
}
/** Add (+) or take out (−) units without a sale: restock, damaged, gift, own use. */
export async function adjustStock(id: string, delta: number, d = db) {
  const p = await d.products.get(id);
  if (!p || !delta) return;
  return saveProduct(delta > 0 ? { ...p, stockIn: p.stockIn + delta } : { ...p, stockOut: p.stockOut - delta }, d);
}
export async function saveLending(x: Lending, d = db) {
  return d.transaction('rw', d.lendings, d.audit, () => audited(d, 'lendings', { ...x, updatedAt: Date.now() }));
}
export async function saveGoal(x: Goal, d = db) {
  return d.transaction('rw', d.goals, d.audit, () => audited(d, 'goals', { ...x, updatedAt: Date.now() }));
}
/** One statement balance per account per date (re-entering replaces it). */
export async function saveSnapshot(accountId: string, date: string, balance: number, d = db) {
  return d.transaction('rw', d.snapshots, d.audit, async () => {
    const existing = await d.snapshots.where('[accountId+date]').equals([accountId, date]).first();
    const now = Date.now();
    const rec: BalanceSnapshot = existing ? { ...existing, balance, source: 'statement', updatedAt: now } : { id: newId(), accountId, date, balance, source: 'statement', createdAt: now, updatedAt: now };
    return audited(d, 'snapshots', rec);
  });
}
export async function saveBudget(categoryId: string, month: string, amount: number, d = db) {
  return d.transaction('rw', d.budgets, async () => {
    const existing = await d.budgets.where('[categoryId+month]').equals([categoryId, month]).first();
    const now = Date.now();
    if (existing) { await d.budgets.put({ ...existing, amount, updatedAt: now }); return; }
    const rollover = (await d.budgets.where('categoryId').equals(categoryId).toArray()).some((b) => b.rollover);
    await d.budgets.add({ id: newId(), categoryId, month, amount, currency: 'CRC', rollover, createdAt: now, updatedAt: now });
  });
}
/** Turn rollover on or off for every budget of a category (the default and each month). */
export async function setRollover(categoryId: string, rollover: boolean, d = db) {
  return d.transaction('rw', d.budgets, async () => {
    const now = Date.now();
    await d.budgets.where('categoryId').equals(categoryId).modify((b) => { b.rollover = rollover; b.updatedAt = now; });
  });
}
export async function saveDebt(x: Debt, d = db) {
  return d.transaction('rw', d.debts, d.audit, () => audited(d, 'debts', { ...x, updatedAt: Date.now() }));
}
/**
 * Remove a debt. With `withPayments`, the payments and money received logged against it go too
 * (their money returns to the accounts it came from); otherwise they stay, unlinked.
 */
export async function deleteDebt(id: string, withPayments: boolean, d = db) {
  return d.transaction('rw', d.debts, d.transactions, d.audit, async () => {
    const before = await d.debts.get(id);
    if (!before) return;
    const linked = (await d.transactions.toArray()).filter((t) => (t.kind === 'debt_payment' || t.kind === 'debt_draw') && t.debtId === id);
    for (const t of linked) {
      if (withPayments) { await d.transactions.delete(t.id); await d.audit.add({ at: Date.now(), table: 'transactions', recordId: t.id, action: 'delete', before: t }); }
    }
    await d.debts.delete(id);
    await d.audit.add({ at: Date.now(), table: 'debts', recordId: id, action: 'delete', before });
  });
}

/** Create/update a Tasa Cero plan and post any cuotas already due. */
export async function saveInstallmentPlan(plan: InstallmentPlan, d = db) {
  return d.transaction('rw', d.installments, d.transactions, d.audit, async () => {
    const saved = await audited(d, 'installments', { ...plan, updatedAt: Date.now() });
    // Re-derive this plan's cuotas: remove ones beyond the (possibly edited) schedule, then post due ones.
    await d.transactions.where('installmentPlanId').equals(saved.id).delete();
    await d.transactions.bulkPut(dueCuotaTransactions(saved, todayISO(), Date.now()));
    return saved;
  });
}

/** Idempotent: run on app start. Deterministic ids mean a cuota can't be posted twice. */
export async function postDueCuotas(today = todayISO(), d = db) {
  const plans = await d.installments.where('status').equals('active').toArray();
  const due = plans.flatMap((p) => dueCuotaTransactions(p, today, Date.now()));
  const existing = new Set((await d.transactions.bulkGet(due.map((t) => t.id))).filter(Boolean).map((t) => t!.id));
  const missing = due.filter((t) => !existing.has(t.id));
  if (missing.length) await d.transactions.bulkAdd(missing);
  return missing.length;
}

export async function deleteTransaction(id: string, d = db) {
  return d.transaction('rw', d.transactions, d.audit, async () => {
    const before = await d.transactions.get(id);
    if (!before) return;
    await d.transactions.delete(id);
    await d.audit.add({ at: Date.now(), table: 'transactions', recordId: id, action: 'delete', before });
  });
}

/** Revert one audit entry (restores the previous version, or removes a created record). */
export async function undoAudit(entryId: number, d = db) {
  const e = await d.audit.get(entryId);
  if (!e) return;
  const t = d.table(e.table);
  await d.transaction('rw', t, d.audit, async () => {
    if (e.action === 'create') await t.delete(e.recordId);
    else await t.put(e.before);
    await d.audit.delete(entryId);
  });
}

export async function lastAuditId(d = db) {
  return (await d.audit.orderBy('at').last())?.id;
}

// ── Import batches ────────────────────────────────────────────────────────
export async function commitImport(plan: ImportPlan, d = db): Promise<ImportBatch> {
  const batchId = newId();
  const now = Date.now();
  const tagged = plan.transactions.map((t) => ({ ...t, importBatchId: batchId }));
  const snaps = plan.snapshots.map((s) => ({ ...s, importBatchId: batchId }));
  const existingAcc = new Set((await d.accounts.toArray()).map((a) => a.id));
  const existingCat = new Set((await d.categories.toArray()).map((c) => c.id));
  const newAccounts = plan.accounts.filter((a) => !existingAcc.has(a.id));
  const newCats = plan.categories.filter((c) => !existingCat.has(c.id));
  const created = {
    transactions: tagged.map((t) => t.id), accounts: newAccounts.map((a) => a.id), pots: plan.pots.map((p) => p.id),
    categories: newCats.map((c) => c.id), budgets: plan.budgets.map((b) => b.id), debts: plan.debts.map((x) => x.id),
    selfLoans: plan.selfLoans.map((x) => x.id), snapshots: snaps.map((s) => s.id),
  };
  const batch: ImportBatch = {
    id: batchId, fileName: plan.fileName, kind: 'workbook', importedAt: now, status: 'committed', created,
    counts: Object.fromEntries(Object.entries(created).map(([k, v]) => [k, v.length])), createdAt: now, updatedAt: now,
  };
  await d.transaction('rw', [d.transactions, d.accounts, d.pots, d.categories, d.budgets, d.debts, d.selfLoans, d.snapshots, d.importBatches], async () => {
    for (const t of tagged) TransactionSchema.parse(t);
    await d.accounts.bulkAdd(newAccounts);
    await d.pots.bulkAdd(plan.pots);
    await d.categories.bulkAdd(newCats);
    await d.budgets.bulkAdd(plan.budgets);
    await d.debts.bulkAdd(plan.debts);
    await d.selfLoans.bulkAdd(plan.selfLoans);
    await d.snapshots.bulkAdd(snaps);
    await d.transactions.bulkAdd(tagged);
    await d.importBatches.add(batch);
  });
  return batch;
}

export class UndoBlockedError extends Error {}

export async function undoImport(batchId: string, d = db) {
  const batch = await d.importBatches.get(batchId);
  if (!batch || batch.status === 'undone') return;
  const c = batch.created;
  await d.transaction('rw', [d.transactions, d.accounts, d.pots, d.categories, d.budgets, d.debts, d.selfLoans, d.snapshots, d.importBatches], async () => {
    // Refuse if movements you logged later depend on accounts/categories this batch created.
    const createdTx = new Set(c.transactions ?? []);
    const accs = new Set(c.accounts ?? []);
    const cats = new Set(c.categories ?? []);
    const dependents = (await d.transactions.toArray()).filter((t) => !createdTx.has(t.id) && (
      ('from' in t && accs.has(t.from.accountId)) || ('to' in t && accs.has(t.to.accountId)) ||
      ('categoryId' in t && t.categoryId && cats.has(t.categoryId))));
    if (dependents.length) throw new UndoBlockedError(`${dependents.length} movement(s) you added later use accounts or categories from this import. Move or delete them first.`);
    await d.transactions.bulkDelete(c.transactions ?? []);
    await d.snapshots.bulkDelete(c.snapshots ?? []);
    await d.selfLoans.bulkDelete(c.selfLoans ?? []);
    await d.debts.bulkDelete(c.debts ?? []);
    await d.budgets.bulkDelete(c.budgets ?? []);
    await d.categories.bulkDelete(c.categories ?? []);
    await d.pots.bulkDelete(c.pots ?? []);
    await d.accounts.bulkDelete(c.accounts ?? []);
    await d.importBatches.update(batchId, { status: 'undone', updatedAt: Date.now() });
  });
}

// ── Recurring ─────────────────────────────────────────────────────────────
export async function saveRecurring(r: RecurringRule, d = db) {
  // Validate the template by building a sample occurrence before saving.
  buildOccurrence(r, r.startDate, Date.now());
  return d.transaction('rw', d.recurring, d.audit, () => audited(d, 'recurring', { ...r, updatedAt: Date.now() }));
}

/** Post every auto-post occurrence that's due. Idempotent: ids are deterministic and lastHandledDate moves forward. */
export async function postDueRecurring(today = todayISO(), d = db): Promise<number> {
  const rules = (await d.recurring.toArray()).filter((r) => r.active && r.mode === 'auto_post');
  if (!rules.length) return 0;
  const posted = new Set((await d.transactions.where('recurringId').anyOf(rules.map((r) => r.id)).primaryKeys()).map(String));
  let n = 0;
  for (const r of rules) {
    const due = dueOccurrences(r, today, posted);
    if (!due.length) continue;
    const now = Date.now();
    await d.transaction('rw', d.transactions, d.recurring, async () => {
      await d.transactions.bulkPut(due.map((date) => buildOccurrence(r, date, now)));
      await d.recurring.put({ ...r, lastHandledDate: due.at(-1), updatedAt: now });
    });
    n += due.length;
  }
  return n;
}

/** Reminder confirmed (optionally with the real amount): post it. */
export async function confirmOccurrence(r: RecurringRule, date: string, amount?: number, d = db) {
  return saveTransaction(buildOccurrence(r, date, Date.now(), amount), d);
}

export async function skipOccurrence(r: RecurringRule, date: string, d = db) {
  return saveRecurring({ ...r, skipped: [...new Set([...(r.skipped ?? []), date])] }, d);
}

/**
 * Merge one category into another: every movement (and split, recurring rule and
 * debt) that used `fromId` now uses `toId`; its budget moves over if `toId` has none;
 * `fromId` is archived. Each movement change is audited, so it can be undone.
 */
export async function mergeCategory(fromId: string, toId: string, d = db) {
  if (fromId === toId) return 0;
  const now = Date.now();
  let moved = 0;
  const txs = await d.transactions.toArray();
  for (const t of txs) {
    const uses = ('categoryId' in t && t.categoryId === fromId) || (t.kind === 'expense' && t.splits?.some((s) => s.categoryId === fromId));
    if (!uses) continue;
    const next = { ...t, ...('categoryId' in t && t.categoryId === fromId ? { categoryId: toId } : {}) } as Transaction;
    if (next.kind === 'expense' && next.splits) next.splits = next.splits.map((s) => (s.categoryId === fromId ? { ...s, categoryId: toId } : s));
    await saveTransaction(next, d);
    moved++;
  }
  for (const r of await d.recurring.toArray()) {
    const tpl = r.template as { categoryId?: string };
    if (tpl.categoryId === fromId) await d.recurring.put({ ...r, template: { ...r.template, categoryId: toId } as typeof r.template, updatedAt: now });
  }
  for (const x of await d.debts.toArray()) if (x.categoryId === fromId) await d.debts.put({ ...x, categoryId: toId, updatedAt: now });
  const budgets = await d.budgets.where('categoryId').equals(fromId).toArray();
  const targetMonths = new Set((await d.budgets.where('categoryId').equals(toId).toArray()).map((b) => b.month));
  for (const b of budgets) {
    if (!targetMonths.has(b.month)) await d.budgets.put({ ...b, categoryId: toId, updatedAt: now });
    else await d.budgets.delete(b.id);
  }
  const from = await d.categories.get(fromId);
  if (from) await saveCategory({ ...from, archived: true }, d);
  return moved;
}

/**
 * Earlier versions suggested "My savings" on payday (15th and month end). BAC takes
 * Ahorro Objetivo on the 1st and 16th, so move such rules there. Runs once per rule.
 */
export async function fixPaydaySavingsRules(d = db): Promise<number> {
  let n = 0;
  for (const r of await d.recurring.toArray()) {
    const t = r.template as { kind?: string; description?: string; tags?: string[] };
    if (r.schedule.type !== 'quincena' || t.kind !== 'savings' || t.description !== 'Automatic savings' || r.informational) continue;
    await saveRecurring({ ...r, name: r.name === 'My savings' ? 'Ahorro Objetivo' : r.name, schedule: { type: 'days', days: [1, 16] }, template: { ...r.template, description: 'Ahorro Objetivo', tags: [...new Set([...(t.tags ?? []), 'auto-savings'])] } }, d);
    n++;
  }
  return n;
}

/**
 * Card payments that were logged as an Expense become real payments by themselves (on app start and hourly):
 * paid from the account you usually pay cards from (else your checking account), to the card.
 * Left for you to decide (Debts page) only when the app can't tell which account or which card.
 * Confirmed fees/interest carry the tag 'card-charge' and are never touched. Audited, so each can be undone.
 */
/**
 * Money logged as an Expense under a loan's own category ("Loan repayment - Girlfriend") is paying that
 * loan back. It becomes a debt payment, so the debt goes down and it stops counting as spending.
 */
export async function autoFixDebtPayments(d = db): Promise<number> {
  const [txs, debts, pots, categories, accounts] = await Promise.all([d.transactions.toArray(), d.debts.toArray(), d.pots.toArray(), d.categories.toArray(), d.accounts.toArray()]);
  const items = strayDebtMoney(txs, debts, pots, categories, accounts).filter((s) => s.why === 'spent' && s.asPayment);
  for (const s of items) await saveTransaction(s.asPayment!, d);
  return items.length;
}

export async function autoFixCardPayments(d = db): Promise<number> {
  const [txs, accounts, categories] = await Promise.all([d.transactions.toArray(), d.accounts.toArray(), d.categories.toArray()]);
  const items = misloggedCardPayments(txs, accounts, categories);
  if (!items.length) return 0;
  const open = accounts.filter((a) => !a.archived);
  const usual = new Map<string, number>();
  for (const t of txs) if (t.kind === 'transfer' && t.tags.includes('card-payment')) usual.set(t.from.accountId, (usual.get(t.from.accountId) ?? 0) + 1);
  const payerFor = (currency: string) => [...usual].sort((a, b) => b[1] - a[1]).map(([id]) => open.find((a) => a.id === id && a.currency === currency && a.type !== 'credit_card')).find(Boolean)
    ?? open.find((a) => a.type === 'checking' && a.currency === currency);
  let n = 0;
  for (const i of items) {
    const cards = open.filter((a) => a.type === 'credit_card');
    const card = i.onCard ? open.find((a) => a.id === i.cardId) : cards.length === 1 ? cards[0] : undefined;
    const from = i.onCard ? payerFor(card?.currency ?? i.tx.currency)?.id : i.fromId;
    if (!card || !from) continue;
    await saveTransaction(asCardPayment(i.tx, from, card.id), d);
    n++;
  }
  return n;
}

// ── Data repair (docs/REWORK_PLAN.md, Phase 1) ──────────────────────────────

export interface RepairRecord { at: number; count: number; befores: Transaction[] }
const REPAIR_KEY = 'repair:last';

/**
 * Apply the repairs you approved: a database backup first (desktop app), then each movement is replaced
 * by its corrected version, all in one database transaction. The originals are kept so it can be undone.
 */
export async function applyRepair(chosen: { before: Transaction; after: Transaction }[], d = db): Promise<RepairRecord> {
  try {
    const { isTauri } = await import('../sync/backends');
    if (isTauri()) { const { backupNow } = await import('./native'); await backupNow(todayISO()); }
  } catch { /* a backup failure shouldn't block the repair; the daily backup still exists */ }
  const rec: RepairRecord = { at: Date.now(), count: chosen.length, befores: chosen.map((c) => c.before) };
  await d.transaction('rw', d.transactions, d.audit, d.settings, async () => {
    for (const c of chosen) await audited(d, 'transactions', { ...c.after, updatedAt: Date.now() });
    await d.settings.put({ key: REPAIR_KEY, value: rec });
  });
  return rec;
}

export async function lastRepair(d = db): Promise<RepairRecord | undefined> {
  return (await d.settings.get(REPAIR_KEY))?.value as RepairRecord | undefined;
}

/** Put every movement of the last repair back exactly as it was. */
export async function undoRepair(d = db): Promise<number> {
  const rec = await lastRepair(d);
  if (!rec) return 0;
  await d.transaction('rw', d.transactions, d.audit, d.settings, async () => {
    for (const t of rec.befores) await audited(d, 'transactions', { ...t, updatedAt: Date.now() });
    await d.settings.delete(REPAIR_KEY);
  });
  return rec.befores.length;
}

// ── Data quality (v0.43) ──────────────────────────────────────────────────
/** Save many edited movements at once (bulk edit, rules applied to the past, review). Each change is audited. */
export async function saveTransactions(txs: Transaction[], d = db): Promise<number> {
  if (!txs.length) return 0;
  const now = Date.now();
  await d.transaction('rw', d.transactions, d.audit, async () => { for (const t of txs) await audited(d, 'transactions', { ...t, updatedAt: now }); });
  return txs.length;
}

/** Delete many movements (bulk edit). Each deletion is audited. */
export async function deleteTransactions(ids: string[], d = db): Promise<number> {
  for (const id of ids) await deleteTransaction(id, d);
  return ids.length;
}

/**
 * Finish a reconcile: the ticked movements become cleared, the account is confirmed up to the
 * statement date, and the statement balance is kept as a snapshot. Refuses if the numbers don't match.
 */
export async function finishReconcile(acc: Account, tickedIds: string[], statementDate: string, statementBalance: number, clearedBalance: number, d = db) {
  if (clearedBalance !== statementBalance) throw new Error('The cleared balance must equal the statement before it can be finished.');
  const now = Date.now();
  await d.transaction('rw', [d.transactions, d.accounts, d.snapshots, d.audit], async () => {
    for (const id of tickedIds) {
      const t = await d.transactions.get(id);
      if (t && !t.cleared) await audited(d, 'transactions', { ...t, cleared: true, updatedAt: now });
    }
    await audited(d, 'accounts', { ...acc, reconciledThrough: statementDate, updatedAt: now });
  });
  await saveSnapshot(acc.id, statementDate, statementBalance, d);
}

/** Bank statement import: the new movements (and the statement's closing balance) as one batch you can undo. */
export async function commitStatement(fileName: string, txs: Transaction[], balance: { accountId: string; date: string; amount: number } | undefined, d = db): Promise<ImportBatch> {
  const batchId = newId();
  const now = Date.now();
  const tagged = txs.map((t) => TransactionSchema.parse({ ...t, importBatchId: batchId }));
  const snaps: BalanceSnapshot[] = balance ? [{ id: newId(), accountId: balance.accountId, date: balance.date, balance: balance.amount, source: 'import', importBatchId: batchId, createdAt: now, updatedAt: now }] : [];
  const created = { transactions: tagged.map((t) => t.id), snapshots: snaps.map((s) => s.id) };
  const batch: ImportBatch = { id: batchId, fileName, kind: 'statement', importedAt: now, status: 'committed', created, counts: { transactions: tagged.length, snapshots: snaps.length }, createdAt: now, updatedAt: now };
  await d.transaction('rw', [d.transactions, d.snapshots, d.importBatches], async () => {
    await d.transactions.bulkAdd(tagged);
    if (snaps.length) await d.snapshots.bulkAdd(snaps);
    await d.importBatches.add(batch);
  });
  return batch;
}

/** Post a recurring occurrence on another day (postpone or bring forward). It still counts as that occurrence. */
export async function postOccurrenceOn(r: RecurringRule, date: string, on: string, amount?: number, d = db) {
  return saveTransaction({ ...buildOccurrence(r, date, Date.now(), amount), date: on }, d);
}

/** Take back a posted occurrence: delete it and remember it as skipped, so it isn't posted again. */
export async function unpostOccurrence(r: RecurringRule, date: string, d = db) {
  await deleteTransaction(recurringTxId(r.id, date), d);
  await skipOccurrence(r, date, d);
}
