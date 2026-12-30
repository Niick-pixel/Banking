import { debtStatus } from '../domain/ledger';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Sheet, Toast } from '../ui/Sheet';
import { Segmented } from '../design/components';
import { useLedger, suggestCategories, type Ledger } from './data';
import { convert, formatMoney, parseAmountInput, type Minor } from '../lib/money';
import { rateForDay } from './fx';
import { crossesSavings, debtCategory, ownerOfCategory, savingsCategoryFor } from '../domain/fundmoves';
import { useCoach } from './coach';
import { ChipGroup } from '../design/components/ChipGroup';
import { InfoTip } from '../design/components/InfoTip';
import { hoursOfWork } from '../coach/forecast';
import { guessCategory } from '../coach/autocat';
import type { RateSource } from '../fx/rates';
import { cuotaFirstDefault, todayISO } from '../lib/dates';
import { TransactionSchema, type FxInfo, type Side, type Transaction } from '../domain/schemas';
import { ensureLentAccount } from '../routes/Lending';
import { deleteTransactions, lastAuditId, newId, saveLending, saveCategory, saveInstallmentPlan, saveProduct, saveTransaction, undoAudit } from '../db/repo';
import { restock, stockOf, unitsSold } from '../domain/inventory';
import { ProductSchema, type Category } from '../domain/schemas';
import { ensureInvestmentCategory } from './investment';
import { isCardPaymentCategory } from '../domain/cards';
import { cardDebtSplit, COLUMN, isPersonDebt, type MoveType } from '../domain/rules';
import { GlassBtn } from '../design/liquid';
import { useLocation, useSearchParams } from 'react-router-dom';
import { ClipboardPaste, X } from 'lucide-react';
import { parseAlertText, patternLabel, planPaste, type PasteFill } from '../domain/pastealert';
import { usePref } from './prefs';
import { devicePerson, personLabel, type Person } from '../domain/household';
import { t, useT, type Key } from '../i18n';

/** The account that holds money put into stock to resell (an investment): created once. */
/** The Income category store sales go to: yours if you have one ("Sales", "Ventas"…), else "Store sales" is created once. */
async function salesCategory(categories: Category[]): Promise<Category> {
  const found = categories.find((c) => c.group === 'Income' && !c.archived && /sales|ventas|store|tienda/i.test(c.name));
  if (found) return found;
  const now = Date.now();
  return saveCategory({ id: newId(), name: 'Store sales', group: 'Income', discretionary: false, sortOrder: 99, archived: false, createdAt: now, updatedAt: now } as Category);
}

export type Kind = 'expense' | 'refund' | 'income' | 'sale' | 'investment' | 'transfer' | 'savings' | 'debt_payment' | 'card_payment' | 'tasa_cero' | 'person';
/** Sale of something that isn't in the inventory (a one-off thing you sold). */
const OTHER = 'other';
/** What a new movement starts with when the caller already knows it (e.g. a Coach card: the bill's category and usual amount). */
export interface Preset { personDir?: 'gave' | 'paid'; debtId?: string; categoryId?: string; amount?: number; description?: string; /** Open the paste box (true), or fill from this shared text. */ paste?: true | string }
interface Ctx { open: (tx?: Transaction, kind?: Kind, productId?: string, preset?: Preset) => void }
const QuickAddCtx = createContext<Ctx>({ open: () => {} });
export const useQuickAdd = () => useContext(QuickAddCtx);

const sideKey = (s?: Side) => (s ? `${s.accountId}|${s.potId ?? ''}` : '');
const keySide = (k: string): Side | undefined => {
  if (!k) return undefined;
  const [accountId, potId] = k.split('|');
  return potId ? { accountId: accountId!, potId } : { accountId: accountId! };
};

export function places(l: Ledger) {
  const out: { key: string; label: string; savings: boolean }[] = [];
  for (const a of l.accounts.filter((x) => !x.archived)) {
    const isSav = !['checking', 'cash', 'credit_card'].includes(a.type);
    out.push({ key: sideKey({ accountId: a.id }), label: a.name, savings: isSav });
    for (const p of l.pots.filter((p) => p.accountId === a.id && !p.archived)) {
      out.push({ key: sideKey({ accountId: a.id, potId: p.id }), label: `${a.name} · ${p.name}`, savings: true });
    }
  }
  return out;
}

export function QuickAddProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<{ open: boolean; edit?: Transaction; kind?: Kind; productId?: string; preset?: Preset; n: number }>({ open: false, n: 0 });
  const open = useCallback((tx?: Transaction, kind?: Kind, productId?: string, preset?: Preset) => setState((x) => ({ open: true, edit: tx, kind, productId, preset, n: x.n + 1 })), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest('input, textarea, select, [contenteditable]') || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'n' || e.key === 'N') { e.preventDefault(); open(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);
  // Started from a phone shortcut (?add=1, ?add=paste) or shared to the app (Share → Northstar: ?text=…):
  // open Add once, then take the request out of the address so a reload doesn't open it again.
  const [params, setParams] = useSearchParams();
  const { pathname } = useLocation();
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const add = params.get('add');
    const shared = pathname === '/' ? [params.get('title'), params.get('text'), params.get('url')].filter(Boolean).join('\n').trim() : '';
    if (!add && !shared) return;
    open(undefined, undefined, undefined, shared ? { paste: shared } : add === 'paste' ? { paste: true } : undefined);
    const next = new URLSearchParams(params);
    for (const k of ['add', ...(shared ? ['title', 'text', 'url'] : [])]) next.delete(k);
    setParams(next, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <QuickAddCtx.Provider value={{ open }}>
      {children}
      <QuickAddForm key={state.n} open={state.open} edit={state.edit} startKind={state.kind} startProduct={state.productId} preset={state.preset} onDone={() => setState((x) => ({ ...x, open: false }))} />
    </QuickAddCtx.Provider>
  );
}

function QuickAddForm({ open, edit, startKind, startProduct, preset, onDone }: { open: boolean; edit?: Transaction; startKind?: Kind; startProduct?: string; preset?: Preset; onDone: () => void }) {
  const l = useLedger();
  const tr = useT();
  const plc = useMemo(() => places(l), [l]);
  const spending = plc.find((p) => !p.savings && l.account.get(p.key.split('|')[0]!)?.type === 'checking')?.key ?? plc.find((p) => !p.savings)?.key ?? plc[0]?.key ?? '';

  const initKind: Kind = edit?.kind === 'transfer' && edit.tags.includes('card-payment') ? 'card_payment' : edit?.kind === 'income' && edit.tags.includes('refund') ? 'refund' : edit?.kind === 'income' && (edit.productId || edit.tags.includes('sale')) ? 'sale' : (edit?.kind === 'transfer' || edit?.kind === 'expense') && edit.tags.includes('investment') ? 'investment' : edit?.kind === 'debt_draw' || (edit?.kind === 'debt_payment' && isPersonDebt(l.debts.find((d) => d.id === edit.debtId))) ? 'person' : edit && edit.kind !== 'adjustment' ? edit.kind : startKind ?? (startProduct ? 'sale' : 'expense');
  const [kind, setKind] = useState<Kind>(initKind);
  // Her money (anyone you owe personally): she gave you money (you owe more) or you paid her back (you owe less).
  const [personDir, setPersonDir] = useState<'gave' | 'paid' | ''>(edit?.kind === 'debt_draw' ? 'gave' : edit && initKind === 'person' ? 'paid' : preset?.personDir ?? '');
  // A new movement starts with nothing chosen, and every question can be answered in any order: the date, the amount,
  // the account or the category first. Picking a category before the kind picks the kind it belongs to.
  const [kindSet, setKindSet] = useState(!!edit || !!startKind || !!startProduct);
  const pickKind = (v: Kind) => { setKindSet(true); setKind(v); };
  const formRef = useRef<HTMLFormElement>(null);
  // A purchase split with someone has a partner movement (their part) with the same linkId: reopen it with the split
  // filled in and the whole amount, so saving again updates that partner instead of adding another one.
  const partner = useMemo(() => (edit?.kind === 'expense' && edit.linkId ? l.transactions.find((t) => t.linkId === edit.linkId && t.id !== edit.id && t.tags.includes('split')) : undefined), [edit, l.transactions]);
  const [amountRaw, setAmountRaw] = useState(edit && 'amount' in edit ? String((edit.amount + (partner && 'amount' in partner ? partner.amount : 0)) / 100) : preset?.amount ? String(preset.amount / 100) : '');
  const [description, setDescription] = useState(edit?.description ?? preset?.description ?? '');
  // Household (v0.63): who it's for. New movements start as this device's person; an alert's card sets its holder.
  const [household] = usePref('household');
  const [who, setWho] = useState<Person | undefined>(edit ? edit.who : household.enabled ? devicePerson() : undefined);
  const cardLast4 = useRef<string | undefined>(edit?.cardLast4);
  const [categoryId, setCategoryId] = useState(!edit && preset?.categoryId ? preset.categoryId : edit && 'categoryId' in edit ? edit.categoryId ?? (edit.kind === 'expense' ? edit.splits?.find((x) => !x.note && !x.unneeded)?.categoryId ?? edit.splits?.[0]?.categoryId ?? '' : '') : '');
  const [date, setDate] = useState(edit?.date ?? '');
  const [direction, setDirection] = useState<'deposit' | 'withdrawal'>(edit?.kind === 'savings' ? edit.direction : 'deposit');
  const [from, setFrom] = useState(edit && 'from' in edit ? sideKey(edit.from) : '');
  const [to, setTo] = useState(edit && 'to' in edit ? sideKey(edit.to) : '');
  // Sale: a product from the inventory. Only products in stock are offered (the one being edited counts its own units back).
  const [productId, setProductId] = useState(edit?.productId ?? (edit?.tags.includes('sale') ? OTHER : startProduct ?? ''));
  const other = productId === OTHER;
  // Split: part of this purchase was for someone else (e.g. your girlfriend pays half by owing you less).
  const [splitWith, setSplitWith] = useState(() => (partner?.kind === 'debt_payment' ? `debt:${partner.debtId}` : partner?.kind === 'transfer' && partner.lendingId ? `lend:${l.lendings.find((x) => x.id === partner.lendingId)?.person ?? ''}` : ''));
  const [shareRaw, setShareRaw] = useState(partner && 'amount' in partner ? String(partner.amount / 100) : '');
  const [newPerson, setNewPerson] = useState('');
  // Itemized purchase: lines with their own category, and a "didn't need it" flag for the weak-spots analysis.
  type Item = { id: string; name: string; raw: string; cat: string; unneeded: boolean };
  const initItems = (): Item[] => edit?.kind === 'expense' && edit.splits?.some((x) => x.note || x.unneeded) ? edit.splits.filter((x) => x.note || x.unneeded).map((x) => ({ id: newId(), name: x.note ?? '', raw: String(x.amount / 100), cat: x.categoryId, unneeded: !!x.unneeded })) : [];
  const [items, setItems] = useState<Item[]>(initItems);
  const [showItems, setShowItems] = useState(items.length > 0);
  const setItem = (id: string, patch: Partial<Item>) => setItems((xs) => xs.map((x) => (x.id === id ? { ...x, ...patch } : x)));
  const [invProduct, setInvProduct] = useState(edit?.tags.includes('investment') ? edit.productId ?? '' : '');
  const share = parseAmountInput(shareRaw, 'CRC') ?? 0;
  const itemAmt = (i: { raw: string }) => parseAmountInput(i.raw, 'CRC') ?? 0;
  const liveItems = kind === 'expense' && showItems ? items.filter((i) => itemAmt(i) > 0) : [];
  const itemsTotal = liveItems.reduce((s0, i) => s0 + itemAmt(i), 0);
  const unneededTotal = liveItems.filter((i) => i.unneeded).reduce((s0, i) => s0 + itemAmt(i), 0);
  const splitDebts = l.debts.filter((d) => d.status !== 'paid' && d.kind === 'family');
  const splitPeople = [...new Set(l.lendings.filter((x) => x.status === 'open').map((x) => x.person.trim()))];
  const [invQty, setInvQty] = useState(edit?.tags.includes('investment') ? edit.qty ?? 1 : 1);
  const invCats = l.categories.filter((c) => c.group === 'Investment' && !c.archived);
  const [qty, setQty] = useState(edit?.qty ?? 1);
  const [debtId, setDebtId] = useState(edit?.kind === 'debt_payment' || edit?.kind === 'debt_draw' ? edit.debtId : preset?.debtId ?? '');
  const [error, setError] = useState('');
  const [flash, setFlash] = useState(false);
  const [months, setMonths] = useState(6);
  const [firstCharge, setFirstCharge] = useState(cuotaFirstDefault(todayISO()));
  const [toast, setToast] = useState<{ msg: string; auditId?: number } | null>(null);
  /** Shown by the app after this window closes, so the confirmation isn't lost. */
  const announce = (msg: string) => window.dispatchEvent(new CustomEvent('northstar:toast', { detail: msg }));
  const amountRef = useRef<HTMLInputElement>(null);
  const coach = useCoach();

  // Dollar expenses: type dollars, convert at the rate of the expense's day.
  const [cur, setCur] = useState<'CRC' | 'USD'>(edit?.fx ? 'USD' : 'CRC');
  const [usdRaw, setUsdRaw] = useState(edit?.fx ? String(edit.fx.amount / 100) : '');
  const [rateRaw, setRateRaw] = useState(edit?.fx ? String(edit.fx.rate / 100) : '');
  const [quote, setQuote] = useState<{ source: RateSource; rateDate: string; side: 'sell' | 'buy' } | null>(edit?.fx ? { source: edit.fx.source, rateDate: edit.fx.rateDate, side: edit.fx.side } : null);
  const [rateState, setRateState] = useState<'idle' | 'loading' | 'none'>('idle');
  const usdMode = cur === 'USD' && kind === 'expense';
  const usd = parseAmountInput(usdRaw, 'USD');
  const rate = parseAmountInput(rateRaw, 'CRC');
  const converted = usd && rate ? convert(usd, 'USD', 'CRC', rate) : null;
  useEffect(() => {
    if (!usdMode || !date) return;
    if (edit?.fx && edit.date === date && rateRaw) return; // keep the saved rate when editing
    let cancelled = false;
    setRateState('loading');
    void rateForDay(date).then((q) => {
      if (cancelled) return;
      if (q) { setRateRaw(String(q.rate / 100)); setQuote({ source: q.source, rateDate: q.rateDate, side: q.side }); setRateState('idle'); }
      else { setQuote(null); setRateState('none'); }
    }).catch(() => { if (!cancelled) { setQuote(null); setRateState('none'); } });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [usdMode, date]);

  const amount = usdMode ? converted : parseAmountInput(amountRaw, 'CRC');
  const wantGroups: Record<Kind, string[]> = {
    expense: ['Fixed', 'Living', 'Discretionary', 'Debt Service'], tasa_cero: ['Fixed', 'Living', 'Discretionary'], refund: ['Fixed', 'Living', 'Discretionary'], income: ['Income'], sale: [], investment: [], transfer: [], savings: ['Savings'], debt_payment: ['Debt Service'], card_payment: [], person: [],
  };
  // Before the kind is chosen, spending and income categories are both offered.
  const cats = l.categories.filter((c) => !c.archived && (kindSet ? wantGroups[kind] : [...wantGroups.expense, 'Income']).includes(c.group));
  /** A category picked before the kind: the kind follows from it (income, a card or loan payment, else spending). */
  const pickCategory = (id: string) => {
    if (!kindSet && id) {
      const c = l.category.get(id);
      const k: Kind = c?.group === 'Income' ? 'income' : c && isCardPaymentCategory(c) ? 'card_payment' : c?.group === 'Debt Service' ? 'debt_payment' : 'expense';
      if (k !== kind) keepPlaces.current = id;
      pickKind(k);
    }
    setCategoryId(id); setAutoPicked(false);
  };
  const txKind: Transaction['kind'] = kind === 'person' ? (personDir === 'gave' ? 'debt_draw' : 'debt_payment') : kind === 'tasa_cero' ? 'expense' : kind === 'sale' || kind === 'refund' ? 'income' : kind === 'investment' ? 'expense' : kind === 'card_payment' ? 'transfer' : kind;
  const sold = useMemo(() => unitsSold(l.transactions), [l.transactions]);
  const onHand = (pid: string) => { const p = l.products.find((x) => x.id === pid); return p ? stockOf(p, sold) + (edit?.productId === pid ? edit.qty ?? 1 : 0) : 0; };
  const inStock = l.products.filter((p) => !p.archived && onHand(p.id) > 0).sort((a, b) => a.name.localeCompare(b.name));
  const product = l.products.find((p) => p.id === productId);
  // Picking a product (or changing how many) fills the amount and description; you can still type another price.
  const lastFill = useRef<string>('');
  useEffect(() => {
    if (kind !== 'sale' || !product) return;
    const sig = `${product.id}:${qty}`;
    if (edit && !lastFill.current) { lastFill.current = sig; return; }
    if (lastFill.current === sig) return;
    lastFill.current = sig;
    setAmountRaw(String((product.price * qty) / 100));
    setDescription((d) => (!d || l.products.some((p) => p.name === d) ? product.name : d));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, productId, qty]);
  // Learned from your history: ≥ 90% sure → picked for you; 60–90% → suggested first.
  const guess = useMemo(() => (description.trim().length >= 3 ? guessCategory(l.transactions, description, txKind) : null), [l.transactions, description, txKind]);
  // Suggestions only: you pick the category yourself.
  const [, setAutoPicked] = useState(false);
  const suggested = suggestCategories(l.transactions, description, txKind).filter((id) => cats.some((c) => c.id === id)).slice(0, 5);

  // A transfer between spending money and a fund/savings account is really saving: offer to record it as such.
  const keepPlaces = useRef<string | null>(null);
  const pendingFill = useRef<{ from: string; to: string; cat: string } | null>(null);
  /** The time, reference and bank of a pasted alert, kept in the movement's notes. */
  const pasteNotes = useRef('');
  const splitKey = (k: string) => { const [a, p] = k.split('|'); return p ? { accountId: a!, potId: p } : { accountId: a! }; };
  const crosses = kind === 'transfer' && from && to && from !== to ? crossesSavings(splitKey(from), splitKey(to), { accountType: (id) => l.account.get(id)?.type }) : null;
  function recordAsSavings() {
    if (!crosses) return;
    const fundSide = splitKey(crosses === 'deposit' ? to : from);
    keepPlaces.current = savingsCategoryFor(l.categories, l.pots.find((p) => p.id === fundSide.potId)?.owner)?.id ?? '';
    if (direction === crosses) { setKind('savings'); } else { setDirection(crosses); setKind('savings'); }
  }

  // An expense under a loan's own category ("Loan repayment - Girlfriend") is almost always one of two things:
  // money set aside to pay them later, or a payment to them. As spending it would count for neither.
  const debtForCat = kind === 'expense' && categoryId && !(edit?.kind === 'expense' && edit.installmentPlanId) ? l.debts.find((d) => d.status !== 'paid' && debtCategory(d, l.categories)?.id === categoryId) : undefined;
  const debtFund = debtForCat?.fundPotId ? l.pot.get(debtForCat.fundPotId) : undefined;
  function debtAsSaving() {
    if (!debtFund) return;
    const cat = savingsCategoryFor(l.categories, debtFund.owner);
    if (!cat) return;
    if (l.account.get(from.split('|')[0]!)?.type === 'credit_card') setFrom(spending);
    setTo(`${debtFund.accountId}|${debtFund.id}`);
    keepPlaces.current = cat.id;
    setDirection('deposit'); setKind('savings');
  }
  function debtAsPayment() {
    if (!debtForCat) return;
    keepPlaces.current = categoryId;
    setDebtId(debtForCat.id); setKind('debt_payment');
  }

  // Debt payment: the debt decides the budget line (no second question that could disagree with it),
  // and money already saved for it in its fund is offered as where it comes from.
  const paying = kind === 'debt_payment' || (kind === 'person' && personDir === 'paid');
  const payDebt = paying ? l.debts.find((d) => d.id === debtId) : undefined;
  const payDebtCat = payDebt ? (debtCategory(payDebt, l.categories)?.id ?? payDebt.categoryId ?? l.categories.find((c) => c.group === 'Debt Service' && !c.archived && !isCardPaymentCategory(c))?.id ?? '') : '';
  const payFund = payDebt?.fundPotId ? l.pot.get(payDebt.fundPotId) : undefined;
  const payFundBal = payFund ? l.balances.get(payFund.accountId)?.pots.get(payFund.id) ?? 0 : 0;
  // "Credit card payment" as an expense charges the card again (on the card) or never lowers it (from checking).
  const cardPayCat = kind === 'expense' && isCardPaymentCategory(l.category.get(categoryId));
  const cardAccounts = l.accounts.filter((a) => !a.archived && a.type === 'credit_card');
  const fromIsCard = l.account.get(from.split('|')[0]!)?.type === 'credit_card';
  // Picking "Credit card payment" on an Expense makes it a card payment by itself: the card you picked
  // (if any) becomes where the money goes, and you say which account paid it. No later fixing needed.
  const feeOnCard = useRef(edit?.kind === 'expense' && edit.tags.includes('card-charge'));
  useEffect(() => {
    if (!cardPayCat || !cardAccounts.length || feeOnCard.current) return;
    const card = fromIsCard ? from.split('|')[0]! : cardAccounts.length === 1 ? cardAccounts[0]!.id : '';
    setTo(card ? `${card}|` : '');
    setFrom(fromIsCard ? '' : from);
    keepPlaces.current = categoryId;
    setKind('card_payment');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cardPayCat, from]);
  /** It really was a fee or interest charged by the card: keep it an expense on the card. */
  function asCardFee() {
    feeOnCard.current = true;
    const card = to.split('|')[0];
    keepPlaces.current = l.categories.find((c) => !c.archived && isCardPaymentCategory(c))?.id ?? '';
    setKind('expense');
    if (card) setTimeout(() => setFrom(`${card}|`));
  }

  // Savings: the category says whose money it is, so put it into that fund (Mine / Hers) when the account has funds.
  const lastCat = useRef(categoryId);
  useEffect(() => {
    if (kind !== 'savings' || !categoryId) return;
    const owner = ownerOfCategory(l.category.get(categoryId));
    const sideKeyNow = direction === 'deposit' ? to : from;
    const acc = sideKeyNow.split('|')[0];
    // That fund in the same account. Only when the category itself changed may it jump to that owner's fund in another account:
    // if you picked the account yourself, it stays.
    const catChanged = lastCat.current !== categoryId;
    lastCat.current = categoryId;
    const pot = owner ? l.pots.find((p) => p.accountId === acc && p.owner === owner && !p.archived) ?? (catChanged ? l.pots.find((p) => p.owner === owner && !p.archived) : undefined) : undefined;
    if (!pot) return;
    const k = `${pot.accountId}|${pot.id}`;
    if (direction === 'deposit' && to !== k) setTo(k);
    if (direction === 'withdrawal' && from !== k) setFrom(k);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, categoryId, direction, to.split('|')[0], from.split('|')[0]]);

  // Keep from/to sensible when switching kind.
  useEffect(() => {
    if (edit) return;
    // Filled from a pasted alert: the kind changed with it, so its places and category stay.
    if (pendingFill.current) { const f = pendingFill.current; pendingFill.current = null; setFrom(f.from); setTo(f.to); setCategoryId(f.cat); if (kind !== 'person') setPersonDir(''); return; }
    if (keepPlaces.current !== null) { setCategoryId(keepPlaces.current); keepPlaces.current = null; return; }
    // What you already answered stays when it still fits: the account you paid from (not a fund inside it) and a
    // category of the new kind. Where it goes (to) is asked again.
    if (from.includes('|') && from.split('|')[1]) setFrom('');
    setTo('');
    if (categoryId && !wantGroups[kind].includes(l.category.get(categoryId)?.group ?? '')) setCategoryId('');
    if (kind !== 'person') setPersonDir('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, direction]);

  async function submit(again: boolean) {
    setError('');
    if (usdMode && !usd) { setError(tr('qa.err.usd')); amountRef.current?.focus(); return; }
    if (usdMode && !rate) { setError(tr('qa.err.rate')); return; }
    if (kind === 'sale' && !product && !other) { setError(tr('qa.err.product')); return; }
    if ((kind === 'sale' && other || kind === 'investment') && !description.trim()) { setError(kind === 'investment' ? tr('qa.err.whatBought') : tr('qa.err.whatSold')); return; }
    if (kind === 'sale' && product && qty > onHand(productId)) { setError(tr('qa.err.onlyStock', { n: onHand(productId), name: product!.name })); return; }
    if (!amount) { setError(tr('qa.err.amount')); amountRef.current?.focus(); return; }
    if (kind === 'tasa_cero') {
      const card = l.account.get(from.split('|')[0]!);
      if (card?.type !== 'credit_card') { setError(tr('qa.err.card')); return; }
      if (!categoryId) { setError(tr('qa.err.category')); return; }
      const now0 = Date.now();
      await saveInstallmentPlan({ id: newId(), cardAccountId: card.id, description: description.trim() || l.category.get(categoryId)?.name || 'Tasa Cero purchase', merchant: '', categoryId, currency: 'CRC', total: amount, months, purchaseDate: date, firstChargeDate: firstCharge, status: 'active', notes: '', createdAt: now0, updatedAt: now0 });
      if (again) { setAmountRaw(''); setDescription(''); setCategoryId(''); setToast({ msg: tr('qa.tasaSaved', { n: months, amt: formatMoney(Math.round(amount / months), 'CRC') }) }); amountRef.current?.focus(); }
      else onDone();
      return;
    }
    const fx: FxInfo | undefined = usdMode && usd && rate ? {
      currency: 'USD', amount: usd, rate,
      rateDate: quote && quote.source !== 'manual' ? quote.rateDate : date,
      source: quote?.source ?? 'manual', side: quote?.side ?? 'sell',
    } : undefined;
    // Spending cap set from a Coach alert: confirm before going over today's cap.
    const cap = kind === 'expense' && categoryId ? coach?.state.caps.find((c) => c.categoryId === categoryId && c.month === date.slice(0, 7)) : undefined;
    if (cap && !edit) {
      const todaySpent = l.transactions.filter((t) => t.kind === 'expense' && t.categoryId === categoryId && t.date === date).reduce((s, t) => s + (t.kind === 'expense' ? t.amount : 0), 0);
      const over = todaySpent + amount - cap.dailyCap;
      if (over > 0 && !confirm(tr('qa.capConfirm', { over: formatMoney(over as Minor, 'CRC', { decimals: 0 }), cap: formatMoney(cap.dailyCap as Minor, 'CRC', { decimals: 0 }), cat: l.category.get(categoryId)?.name ?? '' }))) return;
    }
    const now = Date.now();
    const base = {
      id: edit?.id ?? newId(), date, dateEstimated: edit && edit.date === date ? edit.dateEstimated : false, currency: 'CRC' as const,
      description: description.trim(), tags: kind === 'expense' && feeOnCard.current ? [...new Set([...(edit?.tags ?? []).filter((x) => x !== 'card-payment'), 'card-charge'])] : kind === 'card_payment' ? (edit?.tags ?? []).filter((x) => x !== 'card-charge') : edit?.tags ?? [], notes: edit?.notes ?? pasteNotes.current, importBatchId: edit?.importBatchId,
      createdAt: edit?.createdAt ?? now, updatedAt: now, fx,
      ...(who && (household.enabled || edit?.who) ? { who } : {}),
      ...(cardLast4.current ? { cardLast4: cardLast4.current } : {}),
    };
    const f = keySide(from), t = keySide(to);
    let tx: unknown;
    switch (kind) {
      case 'expense': {
        const mine = splitWith && share ? amount - share : amount;
        const rest = mine - itemsTotal;
        const splits = liveItems.length ? [...liveItems.map((i) => ({ categoryId: i.cat || categoryId, amount: itemAmt(i), note: i.name.trim() || undefined, unneeded: i.unneeded || undefined })), ...(rest > 0 ? [{ categoryId, amount: rest }] : [])] : undefined;
        tx = { ...base, kind, from: f, amount: mine, ...(splits ? { splits, categoryId: undefined } : { categoryId: categoryId || undefined }), linkId: splitWith && share ? (edit?.linkId ?? newId()) : edit?.linkId };
        break;
      }
      case 'income': tx = { ...base, kind, to: f, amount, categoryId }; break;
      // Money back for a purchase: lands where you paid (a card owes less) and comes off that category's spending.
      case 'refund': tx = { ...base, kind: 'income', to: f, amount, categoryId, tags: [...new Set([...base.tags, 'refund'])] }; break;
      case 'sale': tx = other ? { ...base, kind: 'income', to: f, amount, categoryId: (await salesCategory(l.categories)).id, tags: [...new Set([...base.tags, 'sale'])] } : { ...base, kind: 'income', to: f, amount, categoryId: (await salesCategory(l.categories)).id, productId, qty, costEach: edit?.productId === productId && edit?.costEach !== undefined ? edit.costEach : product ? product.unitCost + product.shipping : undefined, description: base.description || product?.name || '' }; break;
      case 'card_payment':
      case 'transfer': { const toCard = !!t && l.account.get(t.accountId)?.type === 'credit_card'; const payCat = toCard ? (isCardPaymentCategory(l.category.get(categoryId)) ? categoryId : l.categories.find((c) => !c.archived && isCardPaymentCategory(c))?.id) : undefined; tx = { ...base, kind: 'transfer', from: f, to: t, amount, ...(payCat ? { categoryId: payCat } : {}), tags: toCard ? [...new Set([...base.tags, 'card-payment'])] : base.tags }; break; }
      case 'investment': {
        // Buying stock to resell: budgeted under Resale investment, never spending. Linked to the product (SKU)
        // so Inventory → Report can set what it cost against what it sold for.
        const cat = await ensureInvestmentCategory(l.categories, categoryId);
        const linked = invProduct && invQty > 0 ? { productId: invProduct, qty: invQty, costEach: Math.round(amount / invQty) } : { productId: undefined, qty: undefined, costEach: undefined };
        tx = { ...base, kind: 'expense', from: f, amount, categoryId: cat.id, ...linked, tags: [...new Set([...base.tags.filter((x) => x !== 'inventory'), 'investment', ...(invProduct ? ['inventory'] : [])])] };
        if (!(edit?.tags.includes('investment') && edit.productId === invProduct) && invProduct && invQty > 0) {
          const p = l.products.find((x) => x.id === invProduct);
          if (p) await saveProduct(ProductSchema.parse(restock(p, stockOf(p, sold), { date, qty: invQty, unitCost: Math.round(amount / invQty), shipping: 0 }, 'average')));
        }
        break;
      }
      case 'savings': tx = { ...base, kind, direction, from: f, to: t, amount, categoryId }; break;
      case 'debt_payment': tx = { ...base, kind, from: f, amount, debtId, categoryId: payDebtCat || categoryId, interestPortion: 0 }; break;
      case 'person': tx = personDir === 'gave'
        ? { ...base, kind: 'debt_draw', to: f, amount, debtId }
        : { ...base, kind: 'debt_payment', from: f, amount, debtId, categoryId: payDebtCat || undefined, interestPortion: 0 }; break;
    }
    // All of it was for them: there's no purchase of yours left, only their part (a debt payment or money lent).
    const whole = kind === 'expense' && !!splitWith && !!share && share >= (amount ?? 0);
    if (kind === 'expense' && splitWith && share && amount && share > amount) { setError(tr('qa.err.share')); return; }
    if (whole && liveItems.length) { setError(tr('qa.err.wholeItems')); return; }
    const parsed = TransactionSchema.safeParse(whole ? { ...(tx as object), amount: share } : tx);
    if (!parsed.success) {
      const msg = parsed.error.issues.map((i) => (i.path.join('.') === 'categoryId' ? tr('qa.err.category') : i.path[0] === 'debtId' ? tr('qa.err.debt') : i.message)).join(' · ');
      setError(msg); return;
    }
    if (kind === 'expense' && liveItems.length) {
      const mine = splitWith && share ? amount - share : amount;
      if (itemsTotal > mine) { setError(tr('qa.err.itemsOver', { items: formatMoney(itemsTotal, 'CRC'), total: formatMoney(mine, 'CRC') })); return; }
      if (liveItems.some((i) => !i.cat) && !categoryId) { setError(tr('qa.err.catItems')); return; }
      if (itemsTotal < mine && !categoryId) { setError(tr('qa.err.catRest')); return; }
    }
    if (splitWith && share && kind === 'expense') {
      if (splitWith === 'lend:new' && !newPerson.trim()) { setError(tr('qa.err.who')); return; }
    }
    if (!whole) await saveTransaction(parsed.data);
    else if (edit && edit.kind === 'expense' && partner) await deleteTransactions([edit.id]); // it was split: the partner takes over
    // The split was taken off (or it isn't a purchase any more): their old part goes too.
    if (partner && !(kind === 'expense' && splitWith && share)) await deleteTransactions([partner.id]);
    if (kind === 'expense' && splitWith && share && f) {
      const t0 = parsed.data;
      const what = description.trim() || l.category.get(categoryId)?.name || 'shared purchase';
      const now2 = Date.now();
      // Editing: update their existing part rather than add a second one. All of it for them on a purchase that wasn't
      // split yet: the purchase itself becomes their part (same id), so nothing is left behind.
      const id = partner?.id ?? (whole && edit?.kind === 'expense' ? edit.id : newId());
      const common = { id, date, dateEstimated: false, currency: 'CRC' as const, tags: whole ? ['split', 'for-them'] : ['split'], notes: whole ? base.notes : '', linkId: t0.linkId ?? newId(),
        ...(whole ? { fx: base.fx, ...(base.cardLast4 ? { cardLast4: base.cardLast4 } : {}) } : {}), createdAt: partner?.createdAt ?? now2, updatedAt: now2 };
      if (splitWith.startsWith('debt:')) {
        // Their half pays down what you owe them: a debt payment made with this same card/account.
        const d = l.debts.find((x) => x.id === splitWith.slice(5))!;
        const cat = debtCategory(d, l.categories)?.id ?? d.categoryId ?? l.categories.find((c) => c.group === 'Debt Service' && !c.archived && !isCardPaymentCategory(c))?.id;
        await saveTransaction(TransactionSchema.parse({ ...common, kind: 'debt_payment', from: f, amount: share, debtId: d.id, categoryId: cat, interestPortion: 0, description: whole ? what : `${d.creditor.split(/\s[-–]\s/)[0]}'s part: ${what}` }));
        const before = debtStatus(d, l.transactions.filter((t) => !(edit?.linkId && t.linkId === edit.linkId && t.id !== edit.id))).balance;
        announce(`${formatMoney(share, 'CRC')} taken off what you owe ${d.creditor.split(/\s[-–]\s/)[0]}. You now owe ${formatMoney(Math.max(0, before - share), 'CRC')}.`);
      } else {
        // They'll pay you back: it goes to Money I lent.
        const person = splitWith === 'lend:new' ? newPerson.trim() : splitWith.slice(5);
        const rec = await ensureLentAccount(l.accounts);
        let lending = l.lendings.find((x) => x.status === 'open' && x.person.trim().toLowerCase() === person.toLowerCase());
        if (!lending) { lending = { id: newId(), person, description: 'Shared purchases', currency: 'CRC', lentOn: date, status: 'open', notes: '', createdAt: now2, updatedAt: now2 }; await saveLending(lending); }
        await saveTransaction(TransactionSchema.parse({ ...common, kind: 'transfer', from: f, to: { accountId: rec.id }, amount: share, lendingId: lending.id, description: whole ? what : `${person}'s part: ${what}` }));
        announce(`${formatMoney(share, 'CRC')} added to what ${person} owes you (Money I lent).`);
      }
    }
    const auditId = await lastAuditId();
    if (again) {
      setAmountRaw(''); setUsdRaw(''); setDescription(''); setCategoryId(''); setProductId(''); setQty(1); lastFill.current = ''; setSplitWith(''); setShareRaw(''); setItems([]); setShowItems(false);
      pasteNotes.current = ''; setPasted(null);
      setToast({ msg: tr('qa.saved', { amt: `${formatMoney(amount, 'CRC')}${fx ? ` (${formatMoney(fx.amount as Minor, 'USD')})` : ''}` }), auditId });
      amountRef.current?.focus();
    } else onDone();
  }

  // What's still unanswered, in the order you'd answer it.
  const needsCategory = kind !== 'transfer' && kind !== 'expense' && kind !== 'sale' && kind !== 'investment' && kind !== 'debt_payment' && kind !== 'card_payment' && kind !== 'person';
  const missing = [
    !kindSet ? tr('qa.m.kind') : null,
    !date ? tr('qa.m.date') : null,
    !amount ? (usdMode ? tr('qa.m.amountUsd') : tr('qa.m.amount')) : null,
    !description.trim() ? tr('qa.m.description') : null,
    kind === 'person' && !personDir ? tr('qa.m.whatHappened') : null,
    kind === 'person' && !debtId ? tr('qa.m.who') : null,
    !from ? (kind === 'income' || kind === 'sale' || kind === 'refund' || (kind === 'person' && personDir === 'gave') ? tr('qa.m.landed') : kind === 'tasa_cero' ? tr('qa.m.card') : tr('qa.m.cameFrom')) : null,
    usdMode && !rate ? tr('qa.m.rate') : null,
    kind !== 'transfer' && kind !== 'sale' && kind !== 'investment' && kind !== 'person' && !categoryId && !(kind === 'expense' && liveItems.length && liveItems.every((i) => i.cat) && amount && itemsTotal >= amount - (splitWith ? share : 0)) && !(kind === 'expense' && splitWith && amount && share >= amount) && (needsCategory || kind === 'expense') ? tr('qa.m.category') : null,
    kind === 'sale' && !product && !other ? tr('qa.m.product') : null,
    kind === 'debt_payment' && !debtId ? tr('qa.m.debt') : null,
    kind === 'tasa_cero' && l.account.get(from.split('|')[0]!)?.type !== 'credit_card' ? tr('qa.m.card') : null,
    (kind === 'transfer' || kind === 'savings') && (!to || to === from) ? tr('qa.m.goes') : null,
    kind === 'card_payment' && !to ? tr('qa.m.whichCard') : null,
  ].filter(Boolean) as string[];
  /** Light orange glow on every question still unanswered (once the kind is chosen). */
  const need = (unanswered: boolean) => (kindSet && unanswered ? ' qa-need' : '');
  const catMissing = missing.includes(tr('qa.m.category'));
  const tryCommit = (again: boolean) => {
    if (missing.length) { setFlash(true); setTimeout(() => setFlash(false), 1900); setError(''); return; }
    void submit(again);
  };
  const dirty = !!(amountRaw || usdRaw || description || (categoryId && !edit));
  const dayChip = (n: number) => { const d = new Date(Date.parse(`${todayISO()}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10); return d; };
  const dateChoice = !date ? null : date === dayChip(0) ? 'today' : date === dayChip(1) ? 'yesterday' : date === dayChip(2) ? 'two' : 'other';
  const RANK: Record<string, number> = { checking: 0, cash: 1, credit_card: 2, savings: 3, goal_savings: 3, loan_fund: 4, association_voluntary: 5, association_cesantia: 6, investment: 7 };
  const accounts = plc.filter((p) => !p.key.split('|')[1]).sort((a, b) => (RANK[l.account.get(a.key.split('|')[0]!)?.type ?? ''] ?? 9) - (RANK[l.account.get(b.key.split('|')[0]!)?.type ?? ''] ?? 9) || a.label.localeCompare(b.label));
  const placeLabel = (p: (typeof plc)[number]) => p.label.replace(/\s*\((checking|savings|obrero \+ patronal)\)/i, '').replace(/^Association\s*-\s*/i, 'Assoc. ').replace(/Investments \/ Trading/i, 'Investments');
  const ORDER = ['Income', 'Fixed', 'Living', 'Discretionary', 'Debt Service', 'Savings'];
  const groups = [...new Set(cats.map((c) => c.group))].sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b));
  const similar = description.trim().length >= 3 ? l.transactions.filter((t) => t.kind === kind && t.description.toLowerCase().includes(description.trim().toLowerCase()) && t.id !== edit?.id) : [];
  const simAvg = similar.length ? Math.round(similar.reduce((s0, t) => s0 + ('amount' in t ? t.amount : 0), 0) / similar.length) : 0;
  type KindOpt = { value: Kind; label: string; tone: 'loss' | 'win' | 'save' | 'accent' | 'amber' };
  // Grouped by what the money does, so the four groups match the two columns of Activity.
  const KIND_GROUPS: { label: string; info: string; options: KindOpt[] }[] = [
    { label: tr('qa.g.out'), info: tr('qa.g.outInfo'), options: [{ value: 'expense', label: tr('qa.k.expense'), tone: 'loss' }, { value: 'tasa_cero', label: tr('qa.k.tasaCero'), tone: 'loss' }] },
    { label: tr('qa.g.in'), info: tr('qa.g.inInfo'), options: [{ value: 'income', label: tr('qa.k.income'), tone: 'win' }, { value: 'sale', label: tr('qa.k.sale'), tone: 'win' }, { value: 'refund', label: tr('qa.k.refund'), tone: 'win' }] },
    { label: tr('qa.g.owe'), info: tr('qa.g.oweInfo'), options: [{ value: 'card_payment', label: tr('qa.k.card'), tone: 'amber' }, { value: 'debt_payment', label: tr('qa.k.loan'), tone: 'amber' }, ...(l.debts.some((d) => isPersonDebt(d) && d.status !== 'paid') ? [{ value: 'person' as Kind, label: tr('qa.k.person'), tone: 'amber' as const }] : [])] },
    { label: tr('qa.g.own'), info: tr('qa.g.ownInfo'), options: [{ value: 'savings', label: tr('qa.k.savings'), tone: 'save' }, { value: 'transfer', label: tr('qa.k.transfer'), tone: 'accent' }, { value: 'investment', label: tr('qa.k.investment'), tone: 'save' }] },
  ];
  const KINDS: KindOpt[] = KIND_GROUPS.flatMap((g) => g.options).concat(kind === 'person' && !KIND_GROUPS[2]!.options.some((o) => o.value === 'person') ? [{ value: 'person', label: tr('qa.k.person'), tone: 'amber' }] : []);
  const kindLabel = KINDS.find((k) => k.value === kind)!.label;

  // Which accounts make sense on each side, per kind. Others are hidden (not disabled), and the label says why.
  const accOf = (k: string) => k.split('|')[0] ?? '';
  const typeOf = (k: string) => l.account.get(accOf(k))?.type ?? 'checking';
  type AT = NonNullable<ReturnType<typeof typeOf>>;
  const SPENDING: AT[] = ['checking', 'cash', 'credit_card'];
  const SAVINGS: AT[] = ['savings', 'goal_savings', 'loan_fund', 'association_voluntary', 'association_cesantia', 'investment'];
  const ALL: AT[] = [...SPENDING, ...SAVINGS];
  const fromTypes: AT[] = kind === 'tasa_cero' ? ['credit_card'] : kind === 'expense' || kind === 'refund' ? SPENDING : kind === 'income' || kind === 'sale' ? ['checking', 'cash', ...SAVINGS] : kind === 'investment' ? ['checking', 'cash', 'credit_card', ...SAVINGS] : kind === 'debt_payment' || kind === 'card_payment' || kind === 'person' ? ['checking', 'cash', ...SAVINGS]
    : kind === 'savings' ? (direction === 'deposit' ? ['checking', 'cash'] : SAVINGS) : ALL;
  const toTypes: AT[] = kind === 'card_payment' ? ['credit_card'] : kind === 'savings' ? (direction === 'deposit' ? SAVINGS : ['checking', 'cash']) : ALL;
  const hasTo = kind === 'transfer' || kind === 'savings' || kind === 'card_payment';
  const fromLabel = kind === 'refund' ? tr('qa.f.backTo') : kind === 'income' || kind === 'sale' || (kind === 'person' && personDir === 'gave') ? tr('qa.f.into') : kind === 'tasa_cero' ? tr('qa.f.card') : kind === 'savings' && direction === 'withdrawal' ? tr('qa.f.takeFrom') : tr('qa.f.from');
  const fromInfo = kind === 'refund' ? tr('qa.fi.refund') : kind === 'investment' ? tr('qa.fi.investment') : kind === 'income' || kind === 'sale' ? tr('qa.fi.income') : kind === 'tasa_cero' ? tr('qa.fi.tasa') : tr('qa.fi.from');
  const fromNote = kind === 'tasa_cero' ? tr('qa.n.onlyCards') : kind === 'expense' ? tr('qa.n.savingsUse') : kind === 'savings' ? (direction === 'deposit' ? tr('qa.n.onlyEveryday') : tr('qa.n.onlySavings')) : undefined;
  const toNote = kind === 'savings' ? (direction === 'deposit' ? tr('qa.n.onlySavings') : tr('qa.n.onlyEveryday')) : undefined;
  const fromFunds = (kind === 'savings' && direction === 'withdrawal') || kind === 'transfer' || kind === 'debt_payment' || kind === 'person' || (kind === 'income' && l.pots.some((p) => p.accountId === accOf(from)))
    ? l.pots.filter((p) => p.accountId === accOf(from) && !p.archived) : [];
  const toFunds = hasTo ? l.pots.filter((p) => p.accountId === accOf(to) && !p.archived) : [];

  // What this will do, by the same rule book Activity and Budget use.
  const toAcc = l.account.get(accOf(to));
  const moveType: MoveType | null = !kindSet ? null
    : kind === 'expense' ? (feeOnCard.current ? 'cost_of_debt' : 'spent')
    : kind === 'refund' ? 'refund' : kind === 'tasa_cero' ? 'spent' : kind === 'income' || kind === 'sale' ? 'income' : kind === 'investment' ? 'stock'
    : kind === 'savings' ? 'saved' : kind === 'card_payment' ? 'card_payment' : kind === 'person' ? 'person'
    : kind === 'debt_payment' ? (isPersonDebt(payDebt) ? 'person' : 'loan')
    : toAcc?.type === 'credit_card' ? 'card_payment' : toAcc?.type === 'receivable' ? 'lent' : crosses ? 'saved' : 'between';
  const cardSplit = useMemo(() => {
    if (moveType !== 'card_payment' || !amount || !date || !toAcc || toAcc.type !== 'credit_card') return null;
    const draft = { id: '__draft', kind: 'transfer', date, currency: 'CRC', from: keySide(from) ?? { accountId: '__x' }, to: { accountId: toAcc.id }, amount, tags: ['card-payment'], description: '', notes: '', dateEstimated: false, createdAt: 0, updatedAt: 0 } as unknown as Transaction;
    return cardDebtSplit(l.accounts, [...l.transactions.filter((t) => t.id !== edit?.id), draft]).byTx.get('__draft') ?? null;
  }, [moveType, amount, date, toAcc, from, l.accounts, l.transactions, edit?.id]);
  const effect = !moveType ? '' : ({
    living: kind === 'refund' ? (l.account.get(accOf(from))?.type === 'credit_card' ? tr('qa.e.refundCard') : tr('qa.e.refund')) : kind === 'tasa_cero' ? tr('qa.e.tasa') : tr('qa.e.living'),
    income: tr('qa.e.income'),
    moves: moveType === 'card_payment' ? tr('qa.e.card')
      : moveType === 'person' ? (personDir === 'gave' ? tr('qa.e.personGave') : tr('qa.e.personPaid'))
      : moveType === 'loan' ? tr('qa.e.loan')
      : moveType === 'saved' ? (direction === 'withdrawal' ? tr('qa.e.takeOut') : tr('qa.e.saved'))
      : moveType === 'lent' ? tr('qa.e.lent')
      : moveType === 'stock' ? tr('qa.e.stock') : tr('qa.e.between'),
    none: tr('qa.e.none'),
  })[COLUMN[moveType]];
  // All of it was for someone else: none of it is your spending.
  const allTheirs = kind === 'expense' && !!splitWith && !!amount && share >= amount;
  const effectNow = allTheirs ? (splitWith.startsWith('debt:') ? tr('qa.e.allOffDebt', { who: l.debts.find((d) => `debt:${d.id}` === splitWith)?.creditor.split(/\s[-–]\s/)[0] ?? '' }) : tr('qa.e.allLent')) : effect;

  // Paste a bank or SINPE Móvil alert: it fills the form, never saves. Nothing readable: the form stays as it was.
  const [pasteBox, setPasteBox] = useState<{ text: string; msg: string } | null>(preset?.paste === true ? { text: '', msg: '' } : null);
  const [pasted, setPasted] = useState<(PasteFill & { converted: boolean }) | null>(null);
  const pasteRef = useRef<HTMLTextAreaElement>(null);
  const canRead = typeof navigator !== 'undefined' && !!navigator.clipboard?.readText;
  function applyFill(f: PasteFill) {
    const k: Kind = f.formKind;
    const fromKey = f.accountId ? sideKey({ accountId: f.accountId }) : '';
    const toKey = f.toAccountId ? sideKey({ accountId: f.toAccountId }) : '';
    // Dollars: an expense keeps them (converted at that day's rate); the other kinds take colones, at today's rate.
    const converted = f.currency === 'USD' && k !== 'expense';
    if (f.currency === 'USD' && k === 'expense') { setCur('USD'); setUsdRaw(String(f.amount / 100)); }
    else { setCur('CRC'); setAmountRaw(String(Math.round(converted ? l.toCRC(f.amount, 'USD') : f.amount) / 100)); }
    if (f.description) setDescription(f.description);
    setDate(f.date);
    pasteNotes.current = f.notes;
    cardLast4.current = f.cardLast4;
    if (f.holder && household.enabled) setWho(f.holder);
    setKindSet(true);
    if (k === kind) { if (fromKey) setFrom(fromKey); if (toKey) setTo(toKey); if (f.categoryId) setCategoryId(f.categoryId); }
    else { pendingFill.current = { from: fromKey, to: toKey, cat: f.categoryId ?? '' }; setKind(k); }
    setPasted({ ...f, converted });
    setError('');
  }
  function readAlert(text: string) {
    const p = parseAlertText(text, todayISO());
    if (!p) {
      setPasteBox({ text, msg: text.trim() ? tr('qa.p.noAmount') : tr('qa.p.first') });
      setTimeout(() => pasteRef.current?.focus());
      return;
    }
    applyFill(planPaste(p, { accounts: l.accounts, categories: l.categories, transactions: l.transactions, today: todayISO() }));
    setPasteBox(null);
  }
  async function pasteFromClipboard() {
    let text = '';
    try { text = canRead ? await navigator.clipboard.readText() : ''; } catch { text = ''; }
    if (text.trim()) readAlert(text);
    else { setPasteBox({ text: '', msg: '' }); setTimeout(() => pasteRef.current?.focus()); }
  }
  // Shared to the app: read it as soon as the window opens.
  useEffect(() => {
    if (typeof preset?.paste === 'string' && l.ready) readAlert(preset.paste);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [l.ready]);
  const pasteUi = pasteBox ? (
    <div className="qa-paste" role="group" aria-label={tr('qa.p.aria')}>
      <label htmlFor="qa-paste-text" className="small">
        <b>{tr('qa.p.title')}</b> <span className="faint">· {tr('qa.p.hint')}</span>
      </label>
      <textarea id="qa-paste-text" ref={pasteRef} className="input" rows={3} value={pasteBox.text} placeholder={tr('qa.p.placeholder')}
        onChange={(e) => setPasteBox({ text: e.target.value, msg: '' })}
        onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); readAlert(pasteBox.text); } }} />
      <div className="qa-paste-row">
        {pasteBox.msg && <span className="small" role="alert" style={{ color: 'var(--expense)' }}>{pasteBox.msg}</span>}
        <span style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
          {canRead && <button type="button" className="btn btn-sm btn-ghost" onClick={() => void pasteFromClipboard()}>{tr('qa.p.read')}</button>}
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => setPasteBox(null)}>{tr('common.cancel')}</button>
          <button type="button" className="btn btn-sm" onClick={() => readAlert(pasteBox.text)}>{tr('qa.p.fill')}</button>
        </span>
      </div>
    </div>
  ) : pasted ? (
    <div className="qa-paste qa-pasted" role="status">
      <span className="small">
        {tr.rich('qa.p.filled', { what: <b>{patternLabel(pasted.alert)}</b> })} <span className="faint">· {tr('qa.p.sure', { pct: Math.round(pasted.confidence * 100) })}</span>
        {pasted.missing.length ? <> · {tr('qa.p.notIn', { list: pasted.missing.join(', ') })}</> : null}
        {pasted.converted ? <> · {tr('qa.p.converted')}</> : null}
        {tr('qa.p.check')}
        {pasted.duplicate && <> <b style={{ color: 'var(--expense)' }}>{tr('qa.p.already')}</b> {tr('qa.p.dup', { what: pasted.duplicate.description, d: pasted.duplicate.date.split('-').reverse().join('/') })}</>}
      </span>
      <button type="button" className="btn btn-sm btn-ghost" aria-label={tr('qa.p.hide')} onClick={() => setPasted(null)}><X size={14} /></button>
    </div>
  ) : null;

  const strip = l.accounts.length ? (<>{pasteUi}
    <div className={`qa-strip${need(!date)}`}>
      <ChipGroup<string> inline size="sm" compact label={tr('qa.date')} value={dateChoice} required onChange={(v) => { if (v === 'today') setDate(dayChip(0)); else if (v === 'yesterday') setDate(dayChip(1)); else if (v === 'two') setDate(dayChip(2)); }}
        options={[{ value: 'today', label: tr('common.today') }, { value: 'yesterday', label: tr('qa.yesterday') }, { value: 'two', label: tr('qa.twoDays') }, ...(dateChoice === 'other' && date ? [{ value: 'other', label: date.split('-').reverse().join('/') }] : [])]} />
      <input className="input qa-date" type="date" aria-label={tr('qa.otherDate')} value={date} onChange={(e) => e.target.value && setDate(e.target.value)} />
    </div>
  </>) : undefined;

  const footer = (
    <>
      <span className={`status ${missing.length ? 'todo' : ''}`} role="status">
        {error ? <span style={{ color: 'var(--expense)' }}>{error}</span>
          : !kindSet ? <>{tr('qa.startKind')}</>
          : missing.length ? <>{tr('qa.stillToAnswer', { list: `${missing.slice(0, 3).join(', ')}${missing.length > 3 ? `, +${missing.length - 3}` : ''}` })}</>
          : <>{tr('qa.ready', { kind: kindLabel.toLowerCase(), amt: formatMoney(amount!, 'CRC') })}{categoryId ? ` · ${l.category.get(categoryId)?.name}` : ''}.</>}
      </span>
      {!edit && <GlassBtn type="button" className="btn" onClick={() => tryCommit(true)}>{tr('qa.saveAnother')} <kbd>⇧↵</kbd></GlassBtn>}
      <GlassBtn type="button" className="btn btn-primary" aria-disabled={missing.length > 0} onClick={() => tryCommit(false)}>{edit ? tr('qa.saveChanges') : tr('qa.save')} <kbd style={{ color: 'inherit', borderColor: 'currentColor', background: 'transparent', opacity: .8 }}>↵</kbd></GlassBtn>
    </>
  );

  return (
    <Sheet open={open} onClose={onDone} wide xl dirty={dirty} title={edit ? tr('qa.editTitle') : tr('qa.title')} caption={kindSet ? kindLabel : tr('qa.pickKind')}
      actions={<>{!edit && l.accounts.length > 0 && <button type="button" className="btn btn-sm qa-paste-btn" onClick={() => void pasteFromClipboard()} title={tr('qa.p.btnTitle')}><ClipboardPaste size={14} /> {tr('qa.p.btn')}</button>}<span className="small faint key-hint" style={{ display: 'flex', gap: 6, alignItems: 'center' }}><kbd>Tab</kbd> {tr('qa.kNext')} <kbd>1–9</kbd> {tr('qa.kPick')} <kbd>Esc</kbd> {tr('qa.kClose')}</span></>}
      strip={strip} footer={footer}>
      {!l.accounts.length ? <p className="muted">{tr('qa.noAccounts')}</p> : (
      <form ref={formRef} className={`qa-grid ${kind === 'expense' && showItems ? 'has-items' : ''}`} onSubmit={(e) => { e.preventDefault(); tryCommit(false); }}
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return;
          if (e.shiftKey && !edit) { e.preventDefault(); tryCommit(true); return; }
          // Enter confirms from anywhere (Space toggles a chip).
          if ((e.target as HTMLElement).tagName === 'BUTTON') { e.preventDefault(); tryCommit(false); }
        }}>
        {/* Column 1: what and how much */}
        <div className="qa-col">
          <div className={`qa-kind qa-kind-groups${!kindSet ? ' qa-need' : ''}`} role="group" aria-label={tr('qa.kindAria')}>
            {KIND_GROUPS.map((g) => (
              <ChipGroup<Kind> key={g.label} size="sm" label={g.label} info={g.info} value={kindSet && g.options.some((o) => o.value === kind) ? kind : null} onChange={(v) => v && pickKind(v)} options={g.options} />
            ))}
          </div>
          {kind === 'person' && <ChipGroup<'gave' | 'paid'> label={tr('qa.whatHappened')} required className={need(!personDir).trim()} value={personDir || null} onChange={(v) => v && setPersonDir(v)}
            info={tr('qa.personInfo')}
            options={[{ value: 'gave', label: tr('qa.gave'), tone: 'loss' }, { value: 'paid', label: tr('qa.paidBack'), tone: 'win' }]} />}
          {kind === 'savings' && <ChipGroup<'deposit' | 'withdrawal'> label={tr('qa.direction')} compact value={direction} onChange={(v) => v && setDirection(v)} options={[{ value: 'deposit', label: tr('qa.putIn'), tone: 'win' }, { value: 'withdrawal', label: tr('qa.takeOut'), tone: 'loss' }]} />}
          <div className={`field ${flash && !amount ? 'missing-flash' : ''}${need(!amount)}`}>
            <label htmlFor="qa-amount">{usdMode ? tr('qa.amountUsd') : tr('qa.amount')} {!amount && <span className="req">{tr('common.required')}</span>}<InfoTip text={tr('qa.amountInfo')} />
              {kind === 'expense' && <span style={{ marginLeft: 'auto' }}><CurrencySwitch value={cur} onChange={setCur} /></span>}</label>
            {usdMode ? (
              <input id="qa-amount" ref={amountRef} className="input input-amount" inputMode="decimal" autoComplete="off" placeholder="19.99"
                value={usdRaw} onChange={(e) => setUsdRaw(e.target.value)} aria-invalid={!!usdRaw && !usd} />
            ) : (
              <input id="qa-amount" ref={amountRef} className="input input-amount" inputMode="decimal" autoComplete="off" placeholder={tr('qa.amountPh')}
                value={amountRaw} onChange={(e) => setAmountRaw(e.target.value)} aria-invalid={!!amountRaw && !amount} aria-describedby="qa-amt-hint" />
            )}
            <span id="qa-amt-hint" className="small" style={{ color: (usdMode ? usdRaw && !usd : amountRaw && !amount) ? 'var(--expense)' : 'var(--text-faint)' }}>
              {usdMode ? (converted ? <>= {formatMoney(converted, 'CRC', { decimals: 2 })} <span className="derived">· {tr('qa.derived')}</span></> : tr('qa.inDollars'))
                : amount ? formatMoney(amount as Minor, 'CRC', { decimals: amount % 100 ? 2 : 0 }) : amountRaw ? tr('qa.cantRead') : tr('qa.inColones')}
            </span>
          </div>
          {usdMode && (
            <div className={`field ${flash && !rate ? 'missing-flash' : ''}`}>
              <label htmlFor="qa-rate">{tr('qa.rateLabel')} <InfoTip text={tr('qa.rateInfo')} /></label>
              <input id="qa-rate" className="input" inputMode="decimal" value={rateRaw} placeholder={rateState === 'loading' ? tr('qa.gettingRate') : '506.43'}
                onChange={(e) => { setRateRaw(e.target.value); setRateState('idle'); setQuote({ source: 'manual', rateDate: date, side: quote?.side ?? 'sell' }); }} />
              <span className="small faint">{rateState === 'loading' ? tr('qa.gettingRateDay') : rateState === 'none' && !rateRaw ? tr('qa.noRate')
                : quote ? (quote.source === 'manual' ? tr('qa.typedByYou') : <span className="guess">{tr('qa.rateOf', { src: quote.source === 'BCCR' ? `BCCR ${quote.side === 'sell' ? tr('qa.sell') : tr('qa.buy')}` : tr('qa.market'), d: quote.rateDate.split('-').reverse().join('/') })}</span>) : ''}</span>
            </div>
          )}
          <div className={`field${need(!description.trim())}`}>
            <label htmlFor="qa-desc">{tr('qa.description')} {!description.trim() && <span className="req">{tr('common.required')}</span>}<InfoTip text={tr('qa.descInfo')} /></label>
            <input id="qa-desc" required className="input" value={description} onChange={(e) => setDescription(e.target.value)} placeholder={tr('qa.descPh')} />
          </div>
          {household.enabled && (kind === 'expense' || kind === 'refund' || kind === 'income') && (
            <ChipGroup<Person> inline size="sm" label={tr('qa.who')} value={who ?? 'mine'} onChange={(v) => setWho(v ?? undefined)}
              options={(['mine', 'hers', 'shared'] as Person[]).map((p) => ({ value: p, label: personLabel(p, household) }))} />
          )}
          {kind === 'expense' && !showItems && (
            <GlassBtn type="button" className="btn btn-sm qa-items-toggle" onClick={() => { setShowItems(true); if (!items.length) setItems([{ id: newId(), name: '', raw: '', cat: '', unneeded: true }]); }}>＋ {tr('qa.breakDown')} <span className="small faint">{tr('qa.breakDownHint')}</span></GlassBtn>
          )}
          <div className="qa-context group">
            <span className="label">{tr('qa.context')}</span>
            {similar.length ? <span className="small">{tr.rich(similar.length > 1 ? 'qa.before.other' : 'qa.before.one', { what: description.trim(), n: <b>{similar.length}</b> })} · {tr('qa.avgLast', { avg: formatMoney(simAvg, 'CRC'), d: similar[0]!.date.split('-').reverse().join('/') })} <span className="n">n {similar.length}</span></span>
              : <span className="small faint">{tr('qa.typeDesc')}</span>}
            {(() => {
              const c = l.category.get(categoryId);
              const run = coach?.run;
              if (kind !== 'expense' || !amount || !run || !c || amount < run.ctx.prefs.hoursNoteMin) return null;
              const h = hoursOfWork(run.ctx, amount);
              const cap = coach.state.caps.find((x) => x.categoryId === categoryId && x.month === date.slice(0, 7));
              return <span className="small">≈ {tr('qa.hours', { n: h.toFixed(1) })} <span className="derived">· {tr('qa.derived')}</span>{cap ? ` · ${tr('qa.yourCap', { amt: formatMoney(cap.dailyCap as Minor, 'CRC', { decimals: 0 }) })}` : ''}</span>;
            })()}
          </div>
        </div>

        {/* Column 2: category */}
        <div className={`qa-col qa-cats ${flash && !categoryId && kind !== 'transfer' ? 'missing-flash' : ''}`}>
          {kind === 'sale' ? (
            <div className="qa-sale">
              <div className="chipgroup-head">
                <span className="chipgroup-label">{tr('qa.product')}</span>
                {!product && !other && <span className="req">{tr('common.required')}</span>}
                <InfoTip text={tr('qa.productInfo')} />
                <span className="chipgroup-aside">{tr('qa.inStock', { n: inStock.length })}</span>
              </div>
              {(
                <div className="qa-cat-box scroll-box" role="radiogroup" aria-label={tr('qa.product')}>
                  <button type="button" role="radio" aria-checked={other} className={`qa-prod ${other ? 'on' : ''}`} onClick={() => setProductId(OTHER)}>
                    <span className="qa-prod-name">{tr('qa.notInInv')}</span>
                    <span className="small faint">{tr('qa.notInInvHint')}</span>
                  </button>
                  {[...inStock, ...(product && !inStock.includes(product) ? [product] : [])].map((p) => (
                    <button key={p.id} type="button" role="radio" aria-checked={productId === p.id} className={`qa-prod ${productId === p.id ? 'on' : ''}`} onClick={() => { setProductId(p.id); setQty((q) => Math.min(q, Math.max(1, onHand(p.id)))); }}>
                      <span className="qa-prod-name">{p.name}</span>
                      <span className="small faint">{p.code ? `${p.code} · ` : ''}{tr('qa.inStock', { n: onHand(p.id) })}</span>
                      <b className="money">{formatMoney(p.price, p.currency)}</b>
                    </button>
                  ))}
                </div>
              )}
              {product && (
                <div className="qa-qty">
                  <span className="label">{tr('qa.howMany')}</span>
                  <GlassBtn type="button" className="btn btn-sm" aria-label="One less" disabled={qty <= 1} onClick={() => setQty((q) => Math.max(1, q - 1))}>−</GlassBtn>
                  <b aria-live="polite">{qty}</b>
                  <GlassBtn type="button" className="btn btn-sm" aria-label="One more" disabled={qty >= onHand(productId)} onClick={() => setQty((q) => Math.min(onHand(productId), q + 1))}>+</GlassBtn>
                  <span className="small faint">{tr('qa.ofInStock', { n: onHand(productId) })}</span>
                </div>
              )}
            </div>
          ) : kind === 'investment' ? (
            <div className="qa-sale">
              <div className="qa-note group"><span className="label">{tr('hm.resale')}</span><span className="small">{tr('qa.invNote')}</span></div>
              {invCats.length > 1 && <ChipGroup<string> size="sm" label={tr('qa.budgetLine')} value={categoryId || invCats[0]!.id} onChange={(v) => v && setCategoryId(v)} options={invCats.map((c) => ({ value: c.id, label: c.name }))} />}
              {l.products.some((p) => !p.archived) && (<>
                <ChipGroup<string> size="sm" label={tr('qa.productSku')} value={invProduct || null} allowNone onChange={(v) => setInvProduct(v ?? '')} info={tr('qa.productSkuInfo')}
                  options={l.products.filter((p) => !p.archived || p.id === invProduct).map((p) => ({ value: p.id, label: p.code ? `${p.code} · ${p.name}` : p.name }))} />
                {invProduct && <div className="qa-qty"><span className="label">{tr('qa.units')}</span><GlassBtn type="button" className="btn btn-sm" aria-label="One less" disabled={invQty <= 1} onClick={() => setInvQty((q) => Math.max(1, q - 1))}>−</GlassBtn><b aria-live="polite">{invQty}</b><GlassBtn type="button" className="btn btn-sm" aria-label="One more" onClick={() => setInvQty((q) => q + 1)}>+</GlassBtn>{amount ? <span className="small faint">{tr('qa.each', { amt: formatMoney(Math.round(amount / invQty), 'CRC') })}</span> : null}</div>}
              </>)}
            </div>
          ) : kind === 'card_payment' ? (
            <div className="qa-note group"><span className="label">{tr('qa.catCardPay')}</span>
              <span className="small">{tr.rich('qa.cardPayNote', { down: <b>{tr('qa.down')}</b> })}</span>
              <button type="button" className="btn btn-sm btn-ghost" style={{ justifySelf: 'start' }} onClick={asCardFee}>{tr('qa.wasFee')}</button>
            </div>
          ) : kind === 'person' ? (
            <div className="qa-note group"><span className="label">{tr('qa.herMoneyLabel')}</span>
              <span className="small">{personDir === 'gave' ? tr('qa.herGave') : personDir === 'paid' ? tr('qa.herPaid') : tr('qa.sayFirst')}</span>
              {payDebt && payFund && personDir === 'paid' && <span className="small">{tr.rich('qa.savedForHer', { fund: <b>{payFund.name}</b>, amt: formatMoney(payFundBal, 'CRC') })}</span>}
            </div>
          ) : kind === 'debt_payment' ? (
            <div className="qa-note group"><span className="label">{tr('qa.catFromDebt')}</span>
              <span className="small">{payDebt ? tr.rich('qa.goesOn', { cat: <b>{l.category.get(payDebtCat)?.name ?? tr('qa.debtPayments')}</b>, who: payDebt.creditor }) : tr('qa.pickDebt')}</span>
              {payDebt && payFund && <span className="small">{tr.rich('qa.savedForIt', { fund: <b>{payFund.name}</b>, amt: formatMoney(payFundBal, 'CRC') })}</span>}
            </div>
          ) : kind === 'transfer' ? (
            <div className="qa-note group"><span className="label">{tr('qa.catDerived')}</span><span className="small">{tr('qa.transferNote')}</span>
              {crosses && <><span className="small">{crosses === 'deposit' ? tr('qa.crossIn') : tr('qa.crossOut')}</span><GlassBtn type="button" className="btn btn-sm" style={{ justifySelf: 'start' }} onClick={recordAsSavings}>{tr('qa.recordSavings')}</GlassBtn></>}
            </div>
          ) : (<>
            {debtForCat && (() => {
              const who = debtForCat.creditor.split(/\s[-–]\s/)[0]!.trim();
              return (
                <div className="qa-note group qa-debt-guard" role="note">
                  <span className="label">{tr('qa.thisIsFor', { who })}</span>
                  <span className="small">{tr('qa.guard', { who })}{debtFund ? <> {tr('qa.guardFund', { fund: debtFund.name })}</> : null}. {tr('qa.whatIsIt')}</span>
                  <span style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    {debtFund && <GlassBtn type="button" className="btn btn-sm btn-primary" onClick={debtAsSaving}>{tr('qa.savedFor', { who, fund: debtFund.name })}</GlassBtn>}
                    <GlassBtn type="button" className="btn btn-sm" onClick={debtAsPayment}>{tr('qa.iPaid', { who })}</GlassBtn>
                  </span>
                </div>
              );
            })()}
            <div className="chipgroup-head">
              <span className="chipgroup-label">{tr('qa.category')}</span>
              {!categoryId && <span className="req">{tr('common.required')}</span>}
              <InfoTip text={tr('qa.catInfo')} />
              {guess && guess.mode !== 'ask' && cats.some((c) => c.id === guess.categoryId) && <span className="chipgroup-aside guess">{tr('qa.suggested')} · {Math.round(guess.confidence * 100)}% · n {guess.similar}</span>}
            </div>
            <div className={`qa-cat-box scroll-box${need(catMissing)}`}>
              {suggested.length > 0 && <ChipGroup<string> size="sm" label={tr('qa.usually')} value={categoryId || null} onChange={(v) => pickCategory(v ?? '')} allowNone
                options={suggested.map((id) => ({ value: id, label: l.category.get(id)?.name ?? '' }))} />}
              {groups.map((g) => (
                <ChipGroup<string> key={g} size="sm" label={GROUP_KEY[g] ? tr(GROUP_KEY[g]!) : g} value={categoryId || null} onChange={(v) => pickCategory(v ?? '')} allowNone
                  options={cats.filter((c) => c.group === g).map((c) => ({ value: c.id, label: c.name }))} />
              ))}
            </div>
          </>)}
        </div>

        {/* Column 3: where it goes */}
        <div className="qa-col">
          <ChipGroup<string> size="sm" className={need(!from).trim()} required label={fromLabel} value={accOf(from) ? `${accOf(from)}|` : null} onChange={(v) => v && setFrom(v)} flash={flash}
            info={fromInfo} hiddenNote={fromNote}
            options={accounts.map((p) => ({ value: p.key, label: placeLabel(p), hidden: !fromTypes.includes(typeOf(p.key)) }))} />
          {fromFunds.length > 0 && (
            <ChipGroup<string> size="sm" label={direction === 'deposit' && kind === 'savings' ? tr('qa.fromFund') : kind === 'income' ? tr('qa.intoFund') : tr('qa.fromFund')} value={from} onChange={(v) => v && setFrom(v)}
              info={tr('qa.fundInfo')}
              options={[{ value: `${accOf(from)}|`, label: tr('qa.unassigned') }, ...fromFunds.map((p) => ({ value: `${p.accountId}|${p.id}`, label: p.name }))]} />
          )}
          {hasTo && (<>
            <ChipGroup<string> size="sm" className={need(!to || to === from).trim()} label={kind === 'card_payment' ? tr('qa.cardPaid') : kind === 'savings' && direction === 'withdrawal' ? tr('qa.backInto') : tr('qa.to')} value={accOf(to) ? `${accOf(to)}|` : null} onChange={(v) => v && setTo(v)} flash={flash}
              required info={tr('qa.toInfo')} hiddenNote={toNote}
              options={accounts.map((p) => ({ value: p.key, label: placeLabel(p), hidden: !toTypes.includes(typeOf(p.key)) || (kind === 'transfer' && accOf(p.key) === accOf(from) && !fromFunds.length) }))} />
            {toFunds.length > 0 && (
              <ChipGroup<string> size="sm" label={tr('qa.intoFund')} value={to} onChange={(v) => v && setTo(v)}
                info={tr('qa.intoFundInfo')}
                options={[{ value: `${accOf(to)}|`, label: tr('qa.unassigned') }, ...toFunds.map((p) => ({ value: `${p.accountId}|${p.id}`, label: p.name }))]} />
            )}
          </>)}
          {kind === 'debt_payment' && (
            <ChipGroup<string> size="sm" className={need(!debtId).trim()} label={tr('qa.whichDebt')} required value={debtId || null} onChange={(v) => setDebtId(v ?? '')} flash={flash}
              info={tr('qa.whichDebtInfo')}
              options={l.debts.filter((d) => d.status !== 'paid' && (!isPersonDebt(d) || d.id === debtId)).map((d) => ({ value: d.id, label: d.creditor }))} hiddenNote={tr('qa.whichDebtNote')} />
          )}
          {kind === 'person' && (
            <ChipGroup<string> size="sm" className={need(!debtId).trim()} label={tr('qa.who')} required value={debtId || null} onChange={(v) => setDebtId(v ?? '')} flash={flash}
              options={l.debts.filter((d) => isPersonDebt(d) && (d.status !== 'paid' || d.id === debtId)).map((d) => ({ value: d.id, label: d.creditor.split(/\s[-–]\s/)[0]! }))} />
          )}
          {paying && payFund && payFundBal > 0 && from !== `${payFund.accountId}|${payFund.id}` && (
            <GlassBtn type="button" className="btn btn-sm" style={{ justifySelf: 'start' }} onClick={() => setFrom(`${payFund.accountId}|${payFund.id}`)}>{tr('qa.payFrom', { fund: payFund.name, amt: formatMoney(payFundBal, 'CRC') })}</GlassBtn>
          )}
          {kind === 'tasa_cero' && (<>
            <ChipGroup<number> size="sm" label={tr('qa.cuotas')} value={months} onChange={(v) => v && setMonths(v)} info={tr('qa.cuotasInfo')}
              options={[3, 6, 10, 12, 18, 24, 36, 48].map((n) => ({ value: n, label: String(n) }))} />
            <div className="field">
              <label htmlFor="qa-first">{tr('qa.firstCuota')} <InfoTip text={tr('qa.firstCuotaInfo')} /></label>
              <input id="qa-first" className="input" type="date" value={firstCharge} onChange={(e) => e.target.value && setFirstCharge(e.target.value)} />
            </div>
            {!accounts.some((p) => l.account.get(p.key.split('|')[0]!)?.type === 'credit_card') && <p className="small" style={{ margin: 0, color: 'var(--debt)' }}>{tr('qa.addCardFirst')}</p>}
          </>)}
          {kind === 'expense' && (
            <div className="qa-split group">
              <ChipGroup<string> size="sm" label={tr('qa.partFor')} value={splitWith || null} allowNone onChange={(v) => { setSplitWith(v ?? ''); if (v && !shareRaw && amount) setShareRaw(String(Math.round(amount / 2) / 100)); }}
                info={tr('qa.partForInfo')}
                options={[...splitDebts.map((d) => ({ value: `debt:${d.id}`, label: tr('qa.oweLess', { who: d.creditor.split(/\s[-–]\s/)[0]! }) })), ...splitPeople.map((p) => ({ value: `lend:${p}`, label: tr('qa.owesMe', { who: p }) })), { value: 'lend:new', label: tr('qa.someoneElse') }]} />
              {splitWith && (
                <div className="qa-split-row">
                  {splitWith === 'lend:new' && <input className="input" aria-label={tr('qa.who')} placeholder={tr('qa.name')} value={newPerson} onChange={(e) => setNewPerson(e.target.value)} />}
                  <label className="small" htmlFor="qa-share">{tr('qa.theirPart')}</label>
                  <input id="qa-share" className="input" inputMode="decimal" value={shareRaw} onChange={(e) => setShareRaw(e.target.value)} placeholder={tr('qa.half')} />
                  <button type="button" className="btn btn-sm btn-ghost" disabled={!amount} onClick={() => amount && setShareRaw(String(Math.round(amount / 2) / 100))}>½</button>
                  {amount && share ? <span className="small faint">{tr('qa.you', { amt: formatMoney(amount - share, 'CRC') })}</span> : null}
                </div>
              )}
            </div>
          )}
          <div className="qa-summary group fill">
            <span className="label">{tr('qa.thisMovement')}</span>
            <span className="qa-big money" style={{ color: kind === 'income' || kind === 'sale' || kind === 'refund' ? 'var(--income)' : kind === 'expense' ? 'var(--expense)' : kind === 'savings' ? 'var(--savings)' : kind === 'debt_payment' ? 'var(--debt)' : 'var(--text)' }}>{amount ? formatMoney(amount, 'CRC') : '₡—'}</span>
            {effectNow && <span className={`qa-effect col-${allTheirs ? 'moves' : COLUMN[moveType!]}`}>{effectNow}</span>}
            {cardSplit && (cardSplit.old + cardSplit.preApp > 0 ? <span className="small">{tr.rich('qa.paysOld', { amt: <b className="money">{formatMoney(cardSplit.old + cardSplit.preApp, 'CRC')}</b> })}{cardSplit.recent ? <>{tr.rich('qa.thenRecent', { amt: <b className="money">{formatMoney(cardSplit.recent, 'CRC')}</b> })}</> : null}. {tr('qa.apart')}</span>
              : <span className="small">{tr('qa.allRecent')}</span>)}
            <span className="small faint">{kindLabel}{date ? ` · ${date.split('-').reverse().join('/')}` : ''} · {plc.find((p) => p.key === from)?.label ?? '—'}{hasTo && to ? ` → ${plc.find((p) => p.key === to)?.label}` : ''}</span>
            {kind === 'expense' && amount && (splitWith && share || liveItems.length) ? (
              <dl className="qa-breakdown small">
                <div><dt>{tr('qa.chargedTo', { acc: plc.find((p) => p.key === from)?.label ?? tr('qa.theAccount') })}</dt><dd className="money">{formatMoney(amount, 'CRC')}</dd></div>
                {splitWith && share ? <div className="sub"><dt>{splitWith.startsWith('debt:') ? `Their part · off what you owe ${l.debts.find((d) => `debt:${d.id}` === splitWith)?.creditor.split(/\s[-–]\s/)[0] ?? ''}` : `Their part · ${splitWith === 'lend:new' ? newPerson || 'someone' : splitWith.slice(5)} owes you`}</dt><dd className="money">−{formatMoney(share, 'CRC')}</dd></div> : null}
                <div className="tot"><dt>{tr('qa.yourSpending')}</dt><dd className="money">{formatMoney(amount - (splitWith ? share : 0), 'CRC')}</dd></div>
                {liveItems.map((i) => <div key={i.id} className={`sub ${i.unneeded ? 'bad' : ''}`}><dt>{i.name || tr('qa.item')}{i.unneeded ? ` · ${tr('qa.didntNeedLc')}` : ''}{i.cat && i.cat !== categoryId ? ` · ${l.category.get(i.cat)?.name}` : ''}</dt><dd className="money">{formatMoney(itemAmt(i), 'CRC')}</dd></div>)}
                {liveItems.length > 0 && <div className="sub"><dt>{tr('qa.rest')} · {l.category.get(categoryId)?.name ?? tr('qa.pickCatLc')}</dt><dd className="money">{formatMoney(Math.max(0, amount - (splitWith ? share : 0) - itemsTotal), 'CRC')}</dd></div>}
                {unneededTotal > 0 && <div className="bad"><dt>{tr('qa.didntNeed')}</dt><dd className="money">{formatMoney(unneededTotal, 'CRC')}</dd></div>}
              </dl>
            ) : null}
            <span className="small faint">{kind === 'investment' ? `${tr('hm.resale')}${invProduct ? ` · ${invQty} × ${l.products.find((p) => p.id === invProduct)?.name ?? ''}` : ''} · ${tr('qa.notSpending')}` : kind === 'sale' ? (product ? `${qty} × ${product.name}` : other ? tr('qa.notInInv') : tr('qa.noProduct')) : (kind === 'debt_payment' ? payDebtCat : categoryId) ? l.category.get(kind === 'debt_payment' && payDebtCat ? payDebtCat : categoryId)?.name : kind === 'transfer' || kind === 'person' ? tr('qa.noCatNeeded') : tr('qa.noCatYet')}</span>
            {kind === 'sale' && product && amount ? <span className="small">{tr('qa.profit')} <b className="money" style={{ color: 'var(--income)' }}>{formatMoney(amount - (product.unitCost + product.shipping) * qty, 'CRC')}</b> <span className="derived">· {tr('qa.profitHow')}</span></span> : null}
            {kind === 'tasa_cero' && amount ? <span className="small">{tr.rich('qa.cuotasOf', { n: months, amt: <b className="money">{formatMoney(Math.round(amount / months), 'CRC')}</b> })} <span className="derived">· {tr('qa.derived')}</span>, {firstCharge.split('-').reverse().join('/')} {tr('qa.toDate')} {(() => { const [y, m, d] = firstCharge.split('-').map(Number) as [number, number, number]; const i = y * 12 + m - 1 + months - 1; return `${String(d).padStart(2, '0')}/${String((i % 12) + 1).padStart(2, '0')}/${Math.floor(i / 12)}`; })()}</span> : null}
          </div>
        </div>
        {kind === 'expense' && showItems && (
          <div className="qa-items group" role="group" aria-label={tr('qa.itemsAria')}>
            <div className="qa-items-head">
              <div className="qa-items-title">
                <span className="label">{tr('qa.items')}</span>
                <span className="small faint">{tr('qa.itemsHint', { cat: l.category.get(categoryId)?.name ?? tr('qa.mainCat') })}</span>
              </div>
              <div className="qa-items-sums" aria-live="polite">
                <span className="qa-sum"><span className="lg-soft">{tr('qa.items')}</span><b className="money">{formatMoney(itemsTotal, 'CRC')}</b></span>
                {unneededTotal > 0 && <span className="qa-sum bad"><span>{tr('qa.didntNeed')}</span><b className="money">{formatMoney(unneededTotal, 'CRC')}</b></span>}
                {amount ? <span className="qa-sum"><span className="lg-soft">{tr('qa.rest')} · {l.category.get(categoryId)?.name ?? '—'}</span><b className="money">{formatMoney(Math.max(0, amount - (splitWith ? share : 0) - itemsTotal), 'CRC')}</b></span> : null}
              </div>
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => { setItems([]); setShowItems(false); }}>{tr('qa.removeBreakdown')}</button>
            </div>
            <div className="qa-item qa-item-cols small lg-soft" aria-hidden>
              <span>{tr('qa.item')}</span><span className="num">{tr('qa.amountCol')}</span><span>{tr('qa.category')}</span><span>{tr('qa.didntNeedIt')}</span><span />
            </div>
            <div className="qa-items-rows">
              {items.map((i, k) => (
                <div key={i.id} className={`qa-item ${i.unneeded ? 'unneeded' : ''}`}>
                  <input className="input" aria-label={tr('qa.itemN', { n: k + 1 })} placeholder={tr('qa.itemPh')} value={i.name} onChange={(e) => setItem(i.id, { name: e.target.value })} />
                  <input className="input num" aria-label={tr('qa.itemAmt', { n: k + 1 })} placeholder="₡0" inputMode="decimal" value={i.raw} onChange={(e) => setItem(i.id, { raw: e.target.value })} />
                  <select className="input" aria-label={tr('qa.itemCat', { n: k + 1 })} value={i.cat} onChange={(e) => setItem(i.id, { cat: e.target.value })}>
                    <option value="">{l.category.get(categoryId)?.name ? tr('qa.same', { cat: l.category.get(categoryId)!.name }) : tr('qa.categoryDots')}</option>
                    {cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                  <button type="button" role="switch" aria-checked={i.unneeded} className={`qa-item-flag${i.unneeded ? ' on' : ''}`} onClick={() => setItem(i.id, { unneeded: !i.unneeded })}>
                    <span className="qa-flag-dot" aria-hidden />{i.unneeded ? tr('qa.didntNeedIt') : tr('qa.neededIt')}
                  </button>
                  <button type="button" className="qa-item-x" aria-label={tr('qa.removeItem', { n: k + 1 })} onClick={() => setItems((xs) => xs.filter((x) => x.id !== i.id))}><X size={14} /></button>
                </div>
              ))}
            </div>
            <div className="qa-items-foot">
              <GlassBtn type="button" className="btn btn-sm" onClick={() => setItems((xs) => [...xs, { id: newId(), name: '', raw: '', cat: '', unneeded: true }])}>＋ {tr('qa.addItem')}</GlassBtn>
              {!amount && itemsTotal > 0 && <button type="button" className="btn btn-sm btn-ghost" onClick={() => setAmountRaw(String(itemsTotal / 100))}>{tr('qa.useItemsTotal')}</button>}
            </div>
          </div>
        )}
        <button type="submit" hidden aria-hidden tabIndex={-1} />
        {toast && <Toast message={toast.msg} action={toast.auditId ? tr('common.undo') : undefined} onAction={() => toast.auditId && void undoAudit(toast.auditId)} onDone={() => setToast(null)} />}
      </form>)}
    </Sheet>
  );
}

/** The category groups' names (the groups themselves stay in English in the data). */
const GROUP_KEY: Record<string, Key> = { Income: 'qa.grp.income', Fixed: 'qa.grp.fixed', Living: 'qa.grp.living', Discretionary: 'qa.grp.discretionary', 'Debt Service': 'qa.debtPayments', Savings: 'qa.grp.savings' };

function CurrencySwitch({ value, onChange }: { value: 'CRC' | 'USD'; onChange: (v: 'CRC' | 'USD') => void }) {
  return <Segmented<'CRC' | 'USD'> label={t('qa.currency')} value={value} onChange={onChange} options={[{ value: 'CRC', label: '₡' }, { value: 'USD', label: '$' }]} />;
}
