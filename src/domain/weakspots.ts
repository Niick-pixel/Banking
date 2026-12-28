/**
 * Weak spots: where you overspend, found by plain rules (no AI). See docs/WEAK_SPOTS.md.
 * Pure: transactions + categories + budgets in, ranked areas with their reasons out.
 */
import { priv } from '../lib/money';
import type { Budget, Category, Transaction } from './schemas';
import { AREAS, AREA_BY_ID, NATURE_WEIGHT, type Area, type Nature } from './spendAreas';
import { budgetFor } from './tracker';

export interface UserKeyword { keyword: string; areaId: string }
export interface Classified { areaId: string; label: string; nature: Nature; matched?: string; custom: boolean }

/** "Café Britt — S.J." → "cafe britt s j" */
export function normalize(s: string): string {
  return s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
}
const hit = (text: string, kw: string) => kw && ` ${text} `.includes(` ${kw} `);

/** Longest matching keyword wins; your keywords are checked first. */
export interface CustomArea { id: string; label: string; nature: Nature }
/** Where a keyword can send purchases: a built-in area, one of your categories ("cat:<id>") or an area you made ("custom:<slug>"). */
export function areaInfo(id: string, ctx: { categories?: Category[]; customAreas?: CustomArea[] } = {}): { label: string; nature: Nature } {
  const a = AREA_BY_ID.get(id);
  if (a) return a;
  const c = id.startsWith('cat:') ? ctx.categories?.find((x) => x.id === id.slice(4)) : undefined;
  if (c) return { label: c.name, nature: c.group === 'Fixed' ? 'essential' : c.discretionary || c.group === 'Discretionary' ? 'treat' : 'flexible' };
  const u = ctx.customAreas?.find((x) => x.id === id);
  if (u) return u;
  return { label: id.replace(/^custom:/, ''), nature: 'flexible' };
}

// Purchases repeat (the same shops every week), so each description + category is classified once. The cache is
// tied to the exact keyword, category and custom-area lists in use, so editing any of them starts afresh.
const NONE = {};
const classifyCache = new WeakMap<object, WeakMap<object, WeakMap<object, Map<string, Classified>>>>();
function cacheFor(user: UserKeyword[], ctx: { categories?: Category[]; customAreas?: CustomArea[] }): Map<string, Classified> {
  const k1 = user.length ? user : NONE, k2 = ctx.categories ?? NONE, k3 = ctx.customAreas ?? NONE;
  let a = classifyCache.get(k1); if (!a) classifyCache.set(k1, (a = new WeakMap()));
  let b = a.get(k2); if (!b) a.set(k2, (b = new WeakMap()));
  let c = b.get(k3); if (!c) b.set(k3, (c = new Map()));
  if (c.size > 20_000) c.clear();
  return c;
}

export function classify(description: string, category: Category | undefined, user: UserKeyword[] = [], ctx: { categories?: Category[]; customAreas?: CustomArea[] } = {}): Classified {
  const cache = cacheFor(user, ctx);
  const key = `${description}\u0000${category ? `${category.id}\u0001${category.name}\u0001${category.group}\u0001${category.discretionary ? 1 : 0}` : ''}`;
  const hitC = cache.get(key);
  if (hitC) return hitC;
  const res = classifyUncached(description, category, user, ctx);
  cache.set(key, res);
  return res;
}

function classifyUncached(description: string, category: Category | undefined, user: UserKeyword[], ctx: { categories?: Category[]; customAreas?: CustomArea[] }): Classified {
  const text = normalize(description);
  const pick = (t: string) => {
    let best: { area: Area; kw: string } | null = null;
    for (const a of AREAS) for (const kw of a.keywords) if (hit(t, kw) && (!best || kw.length > best.kw.length)) best = { area: a, kw };
    return best;
  };
  let userBest: UserKeyword | null = null;
  for (const u of user) { const k = normalize(u.keyword); if (hit(text, k) && (!userBest || k.length > normalize(userBest.keyword).length)) userBest = u; }
  if (userBest) {
    const a = areaInfo(userBest.areaId, ctx);
    return { areaId: userBest.areaId, label: a.label, nature: a.nature, matched: normalize(userBest.keyword), custom: true };
  }
  const d = text ? pick(text) : null;
  if (d) return { areaId: d.area.id, label: d.area.label, nature: d.area.nature, matched: d.kw, custom: false };
  const c = category ? pick(normalize(category.name)) : null;
  if (c) return { areaId: c.area.id, label: c.area.label, nature: c.area.nature, custom: false };
  const name = category?.name ?? 'No category';
  return { areaId: `cat:${category?.id ?? 'none'}`, label: name, nature: category?.discretionary || category?.group === 'Discretionary' ? 'treat' : category?.group === 'Fixed' ? 'essential' : 'flexible', custom: false };
}

// ── Dates ───────────────────────────────────────────────────────────────────
const SPEND_GROUPS = new Set(['Fixed', 'Living', 'Discretionary']);
const shift = (mk: string, d: number) => { const [y, m] = mk.split('-').map(Number) as [number, number]; const i = y * 12 + m - 1 + d; return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`; };
const dim = (mk: string) => { const [y, m] = mk.split('-').map(Number) as [number, number]; return new Date(Date.UTC(y, m, 0)).getUTCDate(); };
/** 0–3 days after a payday (15th, last day of the month). */
export function afterPayday(iso: string): boolean {
  const d = Number(iso.slice(8)), n = dim(iso.slice(0, 7));
  return (d >= 15 && d <= 18) || d === n || d <= 3;
}
export const isWeekend = (iso: string) => { const w = new Date(`${iso}T12:00:00Z`).getUTCDay(); return w === 0 || w === 6; };
const median = (xs: number[]) => { if (!xs.length) return 0; const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2; };
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

// ── Analysis ────────────────────────────────────────────────────────────────
export interface WeakOptions { months?: number; smallTicket?: number; minExcess?: number }
export interface Reason { rule: 'excess' | 'growth' | 'consistent' | 'leakage' | 'impulse' | 'share'; points: number; text: string }
export interface AreaResult {
  areaId: string; label: string; nature: Nature;
  months: { month: string; amount: number; count: number; projected?: boolean }[];
  normal: number; recent: number; target: number; targetFrom: 'budget' | 'normal';
  excess: number; accumulated: number; growth: number; monthsOver: number;
  smallPerMonth: number; smallSum: number; perMonth: number; avgTicket: number;
  paydayLift: number; weekendLift: number; share: number;
  points: number; score: number; level: 'weak' | 'watch' | 'ok'; reasons: Reason[];
  categoryIds: string[]; top: { name: string; amount: number; count: number }[];
  /** Share of this area paid with a credit card. */
  cardShare: number;
  saveYear: number;
}
export interface WeakReport {
  window: string[]; current?: string; areas: AreaResult[];
  deficitMonths: number; shortfall: number; overBudget: number; spendingPerMonth: number; incomePerMonth: number;
  unclassified: { name: string; amount: number; count: number }[];
  /** Items you flagged "didn't need it" when you broke a purchase down. */
  unneeded: { months: { month: string; amount: number }[]; perMonth: number; thisMonth: number; top: { name: string; amount: number; count: number }[] };
}

type MonthFlow = { income: number; freeCash: number };

export function weakSpots(input: {
  transactions: Transaction[]; categories: Category[]; budgets: Budget[]; today: string;
  flows?: Map<string, MonthFlow>; keywords?: UserKeyword[]; customAreas?: CustomArea[];
  /** Account types, to tell what went on a credit card. */
  accountType?: (id: string) => string | undefined;
}, opt: WeakOptions = {}): WeakReport {
  const N = opt.months ?? 6, small = opt.smallTicket ?? 500_000, minExcess = opt.minExcess ?? 1_000_000;
  const cur = input.today.slice(0, 7);
  const window = Array.from({ length: N }, (_, i) => shift(cur, i - N)); // oldest → newest complete month
  const day = Number(input.today.slice(8));
  const useCurrent = day >= 7;
  const scale = dim(cur) / day;
  const cat = new Map(input.categories.map((c) => [c.id, c]));
  const inWin = new Set(window);

  type Acc = { cls: Classified; byMonth: Map<string, { amount: number; count: number }>; cats: Set<string>; small: number; smallSum: number; payday: number; weekend: number; total: number; onCard: number; words: Map<string, { amount: number; count: number }> };
  const acc = new Map<string, Acc>();
  const unclassified = new Map<string, { amount: number; count: number }>();
  const unneededBy = new Map<string, number>();
  const unneededItems = new Map<string, { name: string; amount: number; count: number }>();
  const add = (t: Transaction, categoryId: string | undefined, amount: number, item?: string) => {
    const c = categoryId ? cat.get(categoryId) : undefined;
    if (!c || !SPEND_GROUPS.has(c.group)) return;
    const mk = t.date.slice(0, 7);
    if (!inWin.has(mk) && !(useCurrent && mk === cur)) return;
    const cls = classify(item || t.description, c, input.keywords, { categories: input.categories, customAreas: input.customAreas });
    let a = acc.get(cls.areaId);
    if (!a) { a = { cls, byMonth: new Map(), cats: new Set(), small: 0, smallSum: 0, payday: 0, weekend: 0, total: 0, onCard: 0, words: new Map() }; acc.set(cls.areaId, a); }
    const m = a.byMonth.get(mk) ?? { amount: 0, count: 0 };
    m.amount += amount; m.count++; a.byMonth.set(mk, m);
    a.cats.add(c.id);
    if (mk === cur) return; // signals below use complete months only
    a.total += amount;
    if (t.kind === 'expense' && input.accountType?.(t.from.accountId) === 'credit_card') a.onCard += amount;
    if (amount < small) { a.small++; a.smallSum += amount; }
    if (afterPayday(t.date)) a.payday += amount;
    if (isWeekend(t.date)) a.weekend += amount;
    const raw = (item || t.description || c.name).trim().replace(/\s+·\s+cuota.*$/i, '');
    // Lump rows from the workbook ("July total — migrated …") aren't a merchant.
    const lump = /\b(total|totals)\b.*\b(migrated|migrado|imported)\b|^(january|february|march|april|may|june|july|august|september|october|november|december)\s+total\b/i.test(raw);
    const name = lump ? 'Monthly totals (imported)' : raw;
    const w = a.words.get(name.toLowerCase()) ?? { amount: 0, count: 0, name } as { amount: number; count: number; name?: string };
    w.amount += amount; w.count++; a.words.set(name.toLowerCase(), w);
    if (!cls.matched && t.description.trim() && !lump) {
      const u = unclassified.get(name) ?? { amount: 0, count: 0 }; u.amount += amount; u.count++; unclassified.set(name, u);
    }
  };
  for (const t of input.transactions) {
    if (t.kind !== 'expense' || t.currency !== 'CRC') continue;
    if (t.splits?.length) for (const s of t.splits) {
      add(t, s.categoryId, s.amount, s.note);
      if (s.unneeded) {
        const mk = t.date.slice(0, 7);
        if (!inWin.has(mk) && mk !== cur) continue;
        const name = (s.note || t.description || 'item').trim();
        const u = unneededBy.get(mk) ?? 0; unneededBy.set(mk, u + s.amount);
        if (mk !== cur) { const w = unneededItems.get(name.toLowerCase()) ?? { name, amount: 0, count: 0 }; w.amount += s.amount; w.count++; unneededItems.set(name.toLowerCase(), w); }
      }
    }
    else add(t, t.categoryId, t.amount);
  }

  // Total spending per month (all areas) for the share signal.
  const totalBy = new Map<string, number>();
  for (const a of acc.values()) for (const [mk, m] of a.byMonth) if (inWin.has(mk)) totalBy.set(mk, (totalBy.get(mk) ?? 0) + m.amount);
  const recentMonths = window.slice(-3);
  const recentTotal = mean(recentMonths.map((m) => totalBy.get(m) ?? 0));

  const areas: AreaResult[] = [...acc.values()].map((a) => {
    const series = window.map((mk) => a.byMonth.get(mk)?.amount ?? 0);
    const counts = window.map((mk) => a.byMonth.get(mk)?.count ?? 0);
    const normal = median(series.slice(0, Math.ceil(N / 2)));
    const recent = mean(series.slice(-3));
    // Target: the category budget when this area is a single budgeted category; else your old normal.
    const only = a.cats.size === 1 ? [...a.cats][0]! : undefined;
    const budget = only ? mean(recentMonths.map((m) => budgetFor(input.budgets, only, m))) : 0;
    const targetFrom: 'budget' | 'normal' = budget > 0 ? 'budget' : 'normal';
    const target = budget > 0 ? budget : normal * (a.cls.nature === 'essential' ? 1.1 : 1);
    const excess = Math.max(0, recent - target);
    const accumulated = series.reduce((s, v) => s + Math.max(0, v - target), 0);
    const growth = (recent - normal) / Math.max(normal, 500_000);
    const monthsOver = target > 0 ? series.filter((v) => v > target * 1.02).length : 0;
    const smallPerMonth = a.small / N, perMonth = mean(counts);
    const paydayLift = a.total ? (a.payday / a.total) / (8 / 30) : 0;
    const weekendLift = a.total ? (a.weekend / a.total) / (2 / 7) : 0;
    const share = recentTotal ? recent / recentTotal : 0;

    const reasons: Reason[] = [];
    const fmt = (n: number) => priv(`₡${Math.round(n / 100).toLocaleString('en-US')}`);
    if (excess >= minExcess && excess >= target * 0.15) reasons.push({ rule: 'excess', points: 3, text: target < 100_000 ? `${fmt(recent)}/month lately, where you used to spend nothing` : `${fmt(recent)}/month lately vs ${targetFrom === 'budget' ? 'a budget of' : 'your usual'} ${fmt(target)}: ${fmt(excess)} over each month` });
    if (growth >= 0.25 && recent - normal >= minExcess / 2) reasons.push({ rule: 'growth', points: 2, text: normal < 100_000 ? `New: almost nothing here three months ago, now ${fmt(recent)}/month` : `Up ${Math.round(growth * 100)}% from ${fmt(normal)}/month three months ago` });
    if (monthsOver >= Math.ceil(N * 2 / 3) && target > 0) reasons.push({ rule: 'consistent', points: 2, text: `Over ${targetFrom === 'budget' ? 'budget' : 'your usual'} in ${monthsOver} of the last ${N} months` });
    if (smallPerMonth >= 8) reasons.push({ rule: 'leakage', points: 1, text: `${Math.round(smallPerMonth)} small buys a month (under ${fmt(small)}) adding up to ${fmt(a.smallSum / N)}/month` });
    if (a.total >= minExcess && (paydayLift >= 1.5 || weekendLift >= 1.5)) reasons.push({ rule: 'impulse', points: 1, text: paydayLift >= weekendLift ? `${Math.round((a.payday / a.total) * 100)}% of it goes out in the 3 days after payday` : `${Math.round((a.weekend / a.total) * 100)}% of it is on weekends` });
    if (share >= 0.15 && a.cls.nature !== 'essential') reasons.push({ rule: 'share', points: 1, text: `${Math.round(share * 100)}% of everything you spend` });
    const points = reasons.reduce((s, r) => s + r.points, 0);
    const score = points * NATURE_WEIGHT[a.cls.nature];
    const months: AreaResult['months'] = window.map((mk, i) => ({ month: mk, amount: series[i]!, count: counts[i]! }));
    if (useCurrent && a.byMonth.get(cur)) months.push({ month: cur, amount: Math.round(a.byMonth.get(cur)!.amount * scale), count: a.byMonth.get(cur)!.count, projected: true });
    const top = [...a.words.values()].map((w) => ({ name: (w as { name?: string }).name ?? '', amount: w.amount / N, count: w.count })).sort((x, y) => y.amount - x.amount).slice(0, 5);
    return {
      areaId: a.cls.areaId, label: a.cls.label, nature: a.cls.nature, months, normal, recent, target, targetFrom, excess, accumulated, growth, monthsOver,
      smallPerMonth, smallSum: a.smallSum / N, perMonth, avgTicket: perMonth ? recent / Math.max(1, mean(counts.slice(-3))) : 0,
      paydayLift, weekendLift, share, points, score, level: score >= 3 ? 'weak' : score >= 1.5 ? 'watch' : 'ok', reasons,
      categoryIds: [...a.cats], top, saveYear: excess * 12, cardShare: a.total ? a.onCard / a.total : 0,
    } satisfies AreaResult;
  }).filter((x) => x.months.some((m) => m.amount > 0))
    .sort((a, b) => b.score - a.score || b.excess - a.excess || b.recent - a.recent);

  // The whole picture: months spent past income, and how much over budget overall.
  let deficitMonths = 0, shortfall = 0;
  for (const mk of window) { const f = input.flows?.get(mk); if (f && f.freeCash < 0) { deficitMonths++; shortfall += -f.freeCash; } }
  let overBudget = 0;
  for (const c of input.categories) if (SPEND_GROUPS.has(c.group)) for (const mk of window) {
    const b = budgetFor(input.budgets, c.id, mk);
    if (!b) continue;
    const spent = input.transactions.filter((t) => t.kind === 'expense' && t.date.startsWith(mk)).reduce((s, t) => s + (t.kind === 'expense' ? (t.splits?.length ? t.splits.filter((x) => x.categoryId === c.id).reduce((q, x) => q + x.amount, 0) : t.categoryId === c.id ? t.amount : 0) : 0), 0);
    overBudget += Math.max(0, spent - b);
  }
  const incomes = window.map((mk) => input.flows?.get(mk)?.income ?? 0).filter((x) => x > 0);
  return {
    window, current: useCurrent ? cur : undefined, areas, deficitMonths, shortfall, overBudget,
    spendingPerMonth: mean(window.map((m) => totalBy.get(m) ?? 0)), incomePerMonth: mean(incomes),
    unneeded: {
      months: window.map((m) => ({ month: m, amount: unneededBy.get(m) ?? 0 })),
      perMonth: mean(window.map((m) => unneededBy.get(m) ?? 0)),
      thisMonth: unneededBy.get(cur) ?? 0,
      top: [...unneededItems.values()].sort((a, b) => b.amount - a.amount).slice(0, 6),
    },
    unclassified: [...unclassified].map(([name, v]) => ({ name, ...v, amount: v.amount / N })).sort((a, b) => b.amount - a.amount).slice(0, 12),
  };
}
