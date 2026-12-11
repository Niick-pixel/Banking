/**
 * DATA REPAIR: re-reads past movements under the rule book and proposes fixes for the ones that were
 * logged the old, loose way. Nothing changes until you approve it (Settings → Data → Check and repair).
 *
 * Each proposal replaces one movement with a corrected version of itself (same id, so nothing is
 * duplicated and it can be undone by putting the original back).
 */
import type { Account, Category, Debt, Pot, Transaction } from './schemas';
import { asCardPayment, misloggedCardPayments } from './cards';
import { asSavings, strayDebtMoney, uncountedFundMoves } from './fundmoves';
import { debtStatus, monthlyFlows, type FlowContext, type MonthFlow } from './ledger';
import { isPersonDebt } from './rules';
import { personName } from './people';

export type RepairGroup = 'person-spent' | 'loan-spent' | 'card-spent' | 'person-income' | 'hers-fund' | 'fund-transfer';

export const GROUP_INFO: Record<RepairGroup, { title: string; explain: string }> = {
  'person-spent': {
    title: 'Paying someone back, logged as spending',
    explain: 'Logged as an Expense in their loan category. It becomes a payment to them: what you owe goes down and it stops counting as living costs.',
  },
  'loan-spent': {
    title: 'Loan payments logged as spending',
    explain: 'Logged as an Expense in the loan’s category. It becomes a loan payment: the loan goes down and it stops counting as living costs.',
  },
  'card-spent': {
    title: 'Card payments logged as spending',
    explain: 'A card payment logged as an Expense counted as spending (and, on the card itself, even raised the debt). It becomes a payment from your account to the card.',
  },
  'person-income': {
    title: 'Money from someone you owe, logged as income',
    explain: 'If this was them handing you money (to keep, or a loan), it isn’t income: it raises what you owe them. Only tick the ones that were.',
  },
  'hers-fund': {
    title: 'Saved for someone, but not into their fund',
    explain: 'Saved under their savings category but into another place, so “already set aside” never grew. It moves into their fund.',
  },
  'fund-transfer': {
    title: 'Moves into or out of savings that counted as nothing',
    explain: 'Recorded as plain transfers, so they were neither saving nor spending. They become savings deposits or withdrawals.',
  },
};

export interface Proposal {
  key: string;
  group: RepairGroup;
  before: Transaction;
  after: Transaction;
  /** Ticked by default (the app is sure); unticked ones need your eye. */
  confident: boolean;
  /** Plain words: what it was and what it becomes. */
  change: string;
}

export interface RepairInput {
  accounts: Account[]; pots: Pot[]; categories: Category[]; transactions: Transaction[]; debts: Debt[];
}

const amountOf = (t: Transaction) => (t.kind === 'adjustment' ? t.signedAmount : t.amount);

export function repairProposals(inp: RepairInput, ctx: FlowContext): Proposal[] {
  const out: Proposal[] = [];
  const seen = new Set<string>();
  const push = (p: Omit<Proposal, 'key'>) => {
    if (seen.has(p.before.id)) return;
    seen.add(p.before.id);
    out.push({ ...p, key: `${p.group}:${p.before.id}` });
  };

  // 1. Paying people / loans back, logged as spending.
  for (const s of strayDebtMoney(inp.transactions, inp.debts, inp.pots, inp.categories, inp.accounts)) {
    if (s.why === 'spent' && s.asPayment) {
      const person = isPersonDebt(s.debt);
      push({ group: person ? 'person-spent' : 'loan-spent', before: s.tx, after: s.asPayment, confident: true, change: person ? `Spent → paid back to ${personName(s.debt)}` : `Spent → payment on ${s.debt.creditor}` });
    }
  }

  // 2. Card payments logged as spending: find who paid (the account you usually pay cards from).
  const open = inp.accounts.filter((a) => !a.archived);
  const usual = new Map<string, number>();
  for (const t of inp.transactions) if (t.kind === 'transfer' && open.find((a) => a.id === t.to.accountId)?.type === 'credit_card') usual.set(t.from.accountId, (usual.get(t.from.accountId) ?? 0) + 1);
  const payerFor = (currency: string) => [...usual].sort((a, b) => b[1] - a[1]).map(([id]) => open.find((a) => a.id === id && a.currency === currency && a.type !== 'credit_card')).find(Boolean)
    ?? open.find((a) => a.type === 'checking' && a.currency === currency);
  const cards = open.filter((a) => a.type === 'credit_card');
  for (const m of misloggedCardPayments(inp.transactions, inp.accounts, inp.categories)) {
    const card = m.onCard ? open.find((a) => a.id === m.cardId) : cards.length === 1 ? cards[0] : undefined;
    const from = m.onCard ? payerFor(card?.currency ?? m.tx.currency)?.id : m.fromId;
    if (!card || !from) continue;
    push({ group: 'card-spent', before: m.tx, after: asCardPayment(m.tx, from, card.id), confident: true, change: `Spent → payment to ${card.name}` });
  }

  // 3. Saved for someone but not into their fund.
  for (const s of strayDebtMoney(inp.transactions, inp.debts, inp.pots, inp.categories, inp.accounts)) {
    if (s.why === 'not-in-fund' && s.asSaving) push({ group: 'hers-fund', before: s.tx, after: s.asSaving, confident: true, change: `Saved → into ${personName(s.debt)}’s fund` });
  }

  // 4. Plain transfers into / out of savings.
  for (const t of uncountedFundMoves(inp.transactions, ctx)) {
    const after = asSavings(t, ctx, inp.categories, inp.pots);
    if (after) push({ group: 'fund-transfer', before: t, after, confident: true, change: after.direction === 'deposit' ? 'Transfer → saved' : 'Transfer → taken out of savings' });
  }

  // 5. Income that mentions someone you owe: maybe they gave you money. Never ticked by default.
  for (const d of inp.debts.filter((x) => isPersonDebt(x) && x.status !== 'paid')) {
    const words = [personName(d), d.creditor].map((w) => w.toLowerCase()).filter((w) => w.length > 2);
    const cat = new Map(inp.categories.map((c) => [c.id, c.name.toLowerCase()]));
    for (const t of inp.transactions) {
      if (t.kind !== 'income' || t.date < d.startDate || t.productId || t.tags.includes('sale') || t.tags.includes('refund')) continue;
      const text = `${t.description} ${cat.get(t.categoryId) ?? ''}`.toLowerCase();
      if (!words.some((w) => text.includes(w))) continue;
      push({
        group: 'person-income', before: t, confident: false, change: `Income → money from ${personName(d)} (you owe it back)`,
        after: { id: t.id, kind: 'debt_draw', date: t.date, dateEstimated: t.dateEstimated, currency: t.currency, fx: t.fx, description: t.description, tags: t.tags, notes: t.notes, to: t.to, amount: t.amount, debtId: d.id, linkId: t.linkId, importBatchId: t.importBatchId, createdAt: t.createdAt, updatedAt: Date.now() },
      });
    }
  }

  return out.sort((a, b) => b.before.date.localeCompare(a.before.date));
}

/** The movements with the chosen proposals applied. */
export function applied(txs: Transaction[], chosen: Proposal[]): Transaction[] {
  const by = new Map(chosen.map((p) => [p.before.id, p.after]));
  return txs.map((t) => by.get(t.id) ?? t);
}

export interface MonthImpact {
  month: string;
  before: Pick<MonthFlow, 'income' | 'expenses' | 'oldDebtPaid' | 'peoplePaid' | 'saved' | 'freeCash'>;
  after: MonthImpact['before'];
}

export interface RepairImpact {
  months: MonthImpact[];
  people: { name: string; before: number; after: number }[];
}

const pick = (f?: MonthFlow) => ({ income: f?.income ?? 0, expenses: f?.expenses ?? 0, oldDebtPaid: f?.oldDebtPaid ?? 0, peoplePaid: f?.peoplePaid ?? 0, saved: f?.saved ?? 0, freeCash: f?.freeCash ?? 0 });

/** What changes, month by month, and what you owe each person, before vs after. */
export function repairImpact(inp: RepairInput, chosen: Proposal[], ctx: FlowContext): RepairImpact {
  const after = applied(inp.transactions, chosen);
  const fb = monthlyFlows(inp.transactions, { ...ctx, allTransactions: inp.transactions });
  const fa = monthlyFlows(after, { ...ctx, allTransactions: after });
  const months = [...new Set([...fb.keys(), ...fa.keys()])].sort().reverse()
    .map((m) => ({ month: m, before: pick(fb.get(m)), after: pick(fa.get(m)) }))
    .filter((r) => (Object.keys(r.before) as (keyof MonthImpact['before'])[]).some((k) => r.before[k] !== r.after[k]));
  const people = inp.debts.filter((d) => isPersonDebt(d) && d.status !== 'paid').map((d) => ({ name: personName(d), before: debtStatus(d, inp.transactions).balance, after: debtStatus(d, after).balance }));
  return { months, people };
}

export { amountOf as proposalAmount };
