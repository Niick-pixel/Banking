/**
 * Six sections instead of fifteen pages. Each section groups related pages as
 * tabs; Settings lives on its own at the bottom left. URLs stay the same, so old
 * links, the command palette and the guided tour keep working.
 */
import { ArrowLeftRight, BarChart3, Compass, CreditCard, LayoutDashboard, Package, PieChart, TrendingUp, type LucideIcon } from 'lucide-react';

export interface Page { to: string; label: string }
export interface Section { id: string; label: string; icon: LucideIcon; pages: Page[]; blurb: string }

export const SECTIONS: Section[] = [
  { id: 'home', label: 'Home', icon: LayoutDashboard, blurb: 'Your month at a glance', pages: [{ to: '/', label: 'Overview' }] },
  { id: 'coach', label: 'Coach', icon: Compass, blurb: 'Alerts, safe-to-spend, forecast and cooling-off, in one window', pages: [{ to: '/coach', label: 'Coach' }, { to: '/coach/checkup', label: 'Checkup' }, { to: '/coach/challenges', label: 'Challenges' }, { to: '/coach/journal', label: 'Journal' }] },
  { id: 'activity', label: 'Activity', icon: ArrowLeftRight, blurb: 'Every movement, Tasa Cero, what to review (with your rules, statement import and recurring since last time), search with bulk edit, and the bills calendar', pages: [{ to: '/transactions', label: 'Transactions' }, { to: '/tasa-cero', label: 'Tasa Cero' }, { to: '/review-queue', label: 'To review' }, { to: '/find', label: 'Find & edit' }, { to: '/calendar', label: 'Calendar' }] },
  { id: 'budget', label: 'Plan', icon: PieChart, blurb: 'Budget vs actual, targets and rollover, where you overspend, big buys you save for apart, and your savings goals', pages: [{ to: '/tracker', label: 'Budget' }, { to: '/targets', label: 'Targets' }, { to: '/weak-spots', label: 'Weak spots' }, { to: '/big-buys', label: 'Big buys' }, { to: '/goals', label: 'Savings & goals' }, { to: '/plan/windfall', label: 'Aguinaldo' }, { to: '/plan/yearly', label: 'Yearly costs' }, { to: '/plan/household', label: 'Household' }, { to: '/plan/what-if', label: 'What if' }] },
  { id: 'reports', label: 'Reports', icon: BarChart3, blurb: 'Cash flow, spending, income and net worth over time, statements, your own reports and dashboards, and monthly reviews', pages: [{ to: '/reports', label: 'Summary' }, { to: '/reports/cash-flow', label: 'Cash flow' }, { to: '/reports/spending', label: 'Spending' }, { to: '/reports/income', label: 'Income' }, { to: '/reports/net-worth', label: 'Net worth' }, { to: '/reports/statements', label: 'Statements' }, { to: '/reports/custom', label: 'My reports' }, { to: '/reports/review', label: 'Review' }, { to: '/reports/year', label: 'Year in review' }, { to: '/reports/subscriptions', label: 'Subscriptions' }, { to: '/reports/prices', label: 'Price book' }] },
  { id: 'debts', label: 'Debts & cards', icon: CreditCard, blurb: 'What you owe, your payoff plan, what others owe you, funds, check-ins and statement reconcile', pages: [{ to: '/debts', label: 'Debts & lending' }, { to: '/debts/plan', label: 'Payoff plan' }, { to: '/funds', label: 'Funds' }, { to: '/check-in', label: 'Balance check-in' }] },
  { id: 'wealth', label: 'Wealth', icon: TrendingUp, blurb: 'Net worth and accounts, crossover, calculators, pension & FCL, and warranties', pages: [{ to: '/net-worth', label: 'Wealth' }, { to: '/crossover', label: 'Crossover' }, { to: '/wealth/dollars', label: 'Dollars' }, { to: '/calculators', label: 'Calculators' }, { to: '/wealth/pension', label: 'Pension & FCL' }, { to: '/wealth/warranties', label: 'Warranties' }] },
  { id: 'inventory', label: 'Inventory', icon: Package, blurb: 'Products, stock and sales', pages: [{ to: '/inventory', label: 'Products' }, { to: '/inventory/sales', label: 'Sales report' }, { to: '/inventory/investment', label: 'Investment' }] },
];

/** Pages that live inside another page now (a view switch top right): which tab to highlight. */
const ALIASES: Record<string, string> = { '/categories': '/tracker', '/accounts': '/net-worth', '/net-worth/months': '/net-worth', '/review': '/', '/people': '/debts', '/reconcile': '/check-in', '/import/statement': '/review-queue', '/since-last-time': '/review-queue', '/rules': '/review-queue' };


export const SETTINGS_PATHS = ['/settings', '/import'];

export const canonicalPath = (path: string) => { const raw = path.replace(/\/$/, '') || '/'; return ALIASES[raw] ?? raw; };

export function sectionFor(path: string): Section | null {
  const raw = path.replace(/\/$/, '') || '/';
  const p = ALIASES[raw] ?? raw;
  return SECTIONS.find((s) => s.pages.some((pg) => pg.to === p)) ?? null;
}

/** Flat list for the command palette. */
export const ALL_PAGES = [
  ...SECTIONS.flatMap((s) => s.pages.map((p) => ({ to: p.to, label: s.pages.length > 1 ? `${p.label}` : s.label, section: s.label, ready: true }))),
  { to: '/settings', label: 'Settings', section: 'Settings', ready: true },
  { to: '/import', label: 'Import workbook', section: 'Settings', ready: true },
  { to: '/import/statement', label: 'Import a bank statement (CSV / OFX)', section: 'Activity', ready: true },
  { to: '/since-last-time', label: 'Since last time (recurring)', section: 'Activity', ready: true },
  { to: '/rules', label: 'Rules (automatic categories and tags)', section: 'Activity', ready: true },
  { to: '/reconcile', label: 'Reconcile a statement', section: 'Debts & cards', ready: true },
];
