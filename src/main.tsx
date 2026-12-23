import { StrictMode, Suspense, lazy, type ComponentType, type LazyExoticComponent, type ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, Navigate, RouterProvider } from 'react-router-dom';
import './design/lg/glass.css'; // the liquid glass kit, first: the app's own shapes and spacing win over its defaults
import './design/tokens.css';
import './app/shell.css';
import './design/themes.css';
import '@fontsource-variable/plus-jakarta-sans';
import './design/studio.css';
import './design/animations.css';
import './design/glass.css';
import './design/layout.css'; // v0.50 centered layout and the Home / Calendar grids
import './design/phone.css';
import './design/lg/adapter.css'; // last: where the kit's glass replaces the app's old glass
import { ThemeProvider } from './app/theme';
import { viewTransition } from './design/motion';
import Shell from './app/Shell';
import { QuickAddProvider } from './app/QuickAdd';
import Dashboard from './routes/Dashboard';
import { CoachProvider } from './app/coach';
import { bootSync } from './sync';
import { bootNative } from './db/native';
import { db } from './db/db';
import { LockGate } from './app/LockGate';
import { installErrorLog } from './app/report';
installErrorLog();

// Pages load the first time you open them, so the app starts faster.
const DesignPage = lazy(() => import('./routes/DesignPage'));
const Transactions = lazy(() => import('./routes/Transactions'));
const Import = lazy(() => import('./routes/Import'));
const TasaCero = lazy(() => import('./routes/TasaCero'));
const Settings = lazy(() => import('./routes/Settings'));
const Tracker = lazy(() => import('./routes/Tracker'));
const Debts = lazy(() => import('./routes/Debts'));
const Pots = lazy(() => import('./routes/Pots'));
const CheckIn = lazy(() => import('./routes/CheckIn'));
const Goals = lazy(() => import('./routes/Goals'));
const Calculators = lazy(() => import('./routes/Calculators'));
const ReportsSummary = lazy(() => import('./routes/ReportsSummary'));
const CashFlowReport = lazy(() => import('./routes/reports/CashFlow'));
const SpendingReport = lazy(() => import('./routes/reports/Spending'));
const IncomeReport = lazy(() => import('./routes/reports/Income'));
const NetWorthReport = lazy(() => import('./routes/reports/NetWorthReport'));
const StatementsReport = lazy(() => import('./routes/reports/Statements'));
const MyReports = lazy(() => import('./routes/reports/MyReports'));
const MonthlyReview = lazy(() => import('./routes/reports/MonthlyReview'));
const Targets = lazy(() => import('./routes/plan/Targets'));
const DebtPlan = lazy(() => import('./routes/plan/DebtPlan'));
const Crossover = lazy(() => import('./routes/plan/Crossover'));
const Bills = lazy(() => import('./routes/Bills'));
const Coach = lazy(() => import('./routes/Coach'));
const Checkup = lazy(() => import('./routes/coach/Checkup'));
const Challenges = lazy(() => import('./routes/coach/Challenges'));
const CoachJournal = lazy(() => import('./routes/coach/Journal'));
const ReviewQueue = lazy(() => import('./routes/data/ReviewQueue'));
const Finder = lazy(() => import('./routes/data/Finder'));
const UserRules = lazy(() => import('./routes/data/Rules'));
const SinceLastRun = lazy(() => import('./routes/data/SinceLastRun'));
const ImportStatement = lazy(() => import('./routes/data/ImportStatement'));
const Reconcile = lazy(() => import('./routes/data/Reconcile'));
const Review = lazy(() => import('./routes/Review'));
const Inventory = lazy(() => import('./routes/Inventory'));
const WeakSpots = lazy(() => import('./routes/WeakSpots'));
const BigBuys = lazy(() => import('./routes/BigBuys'));
const Limits = lazy(() => import('./routes/Limits'));
const More = lazy(() => import('./routes/Limits').then((m) => ({ default: m.More })));
const WealthHub = lazy(() => import('./routes/WealthHub'));
const Repair = lazy(() => import('./routes/Repair'));
const People = lazy(() => import('./routes/People'));
const lazyEl = (el: ReactElement) => <Suspense fallback={<div className="page-loading" aria-busy="true" />}>{el}</Suspense>;
const page = (C: LazyExoticComponent<ComponentType>) => <Suspense fallback={<div className="page-loading" aria-busy="true" />}><C /></Suspense>;

const router = createBrowserRouter([
  {
    element: <CoachProvider><QuickAddProvider><Shell /></QuickAddProvider></CoachProvider>,
    children: [
      { path: '/', element: <Dashboard /> },
      { path: '/reports', element: page(ReportsSummary) },
      { path: '/reports/cash-flow', element: page(CashFlowReport) },
      { path: '/reports/spending', element: page(SpendingReport) },
      { path: '/reports/income', element: page(IncomeReport) },
      { path: '/reports/net-worth', element: page(NetWorthReport) },
      { path: '/reports/statements', element: page(StatementsReport) },
      { path: '/reports/custom', element: page(MyReports) },
      { path: '/reports/review', element: page(MonthlyReview) },
      { path: '/review', element: page(Review) },
      { path: '/repair', element: page(Repair) },
      { path: '/people', element: page(People) },
      { path: '/bills', element: <Navigate to="/calendar" replace /> },
      { path: '/calendar', element: lazyEl(<Bills mode="calendar" />) },
      { path: '/inventory', element: page(Inventory) },
      { path: '/inventory/sales', element: lazyEl(<Inventory view="report" />) },
      { path: '/inventory/investment', element: lazyEl(<Inventory view="invest" />) },
      { path: '/weak-spots', element: page(WeakSpots) },
      { path: '/big-buys', element: page(BigBuys) },
      { path: '/limits', element: page(Limits) },
      { path: '/more', element: page(More) },
      { path: '/reports/card', element: <Navigate to="/reports" replace /> },
      { path: '/reports/history', element: <Navigate to="/reports" replace /> },
      { path: '/coach', element: page(Coach) },
      { path: '/coach/checkup', element: page(Checkup) },
      { path: '/coach/challenges', element: page(Challenges) },
      { path: '/coach/journal', element: page(CoachJournal) },
      { path: '/coach/:page', element: <Navigate to="/coach" replace /> },
      { path: '/review-queue', element: page(ReviewQueue) },
      { path: '/find', element: page(Finder) },
      { path: '/rules', element: page(UserRules) },
      { path: '/since-last-time', element: page(SinceLastRun) },
      { path: '/import/statement', element: page(ImportStatement) },
      { path: '/reconcile', element: page(Reconcile) },
      { path: '/design', element: page(DesignPage) },
      { path: '/transactions', element: page(Transactions) },
      { path: '/accounts', element: lazyEl(<WealthHub initial="accounts" />) },
      { path: '/import', element: page(Import) },
      { path: '/tasa-cero', element: page(TasaCero) },
      { path: '/settings', element: page(Settings) },
      { path: '/tracker', element: page(Tracker) },
      { path: '/targets', element: page(Targets) },
      { path: '/debts/plan', element: page(DebtPlan) },
      { path: '/crossover', element: page(Crossover) },
      { path: '/debts', element: page(Debts) },
      { path: '/funds', element: page(Pots) },
      { path: '/check-in', element: page(CheckIn) },
      { path: '/categories', element: lazyEl(<Tracker initial="categories" />) },
      { path: '/pots', element: <Navigate to="/funds" replace /> },
      { path: '/net-worth', element: page(WealthHub) },
      { path: '/net-worth/months', element: lazyEl(<WealthHub initial="months" />) },
      { path: '/goals', element: page(Goals) },
      { path: '/calculators', element: page(Calculators) },
      { path: '*', element: <Navigate to="/" replace /> },
    ],
  },
], { basename: import.meta.env.BASE_URL.replace(/\/$/, '') || '/' });

// Page and tab changes crossfade (View Transitions) with Liquid glass: every in-app link click is
// routed through one transition. Links still run their own onClick; only the navigation moves here.
const BASE = import.meta.env.BASE_URL.replace(/\/$/, '');
document.addEventListener('click', (e) => {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  if (!('startViewTransition' in document) || document.documentElement.getAttribute('data-backdrop') !== 'glass') return;
  const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
  if (!a || a.target || a.hasAttribute('download') || a.origin !== location.origin) return;
  const path = a.pathname.startsWith(BASE) ? a.pathname.slice(BASE.length) || '/' : a.pathname;
  const to = path + a.search + a.hash;
  if (a.pathname + a.search + a.hash === location.pathname + location.search + location.hash) return;
  e.preventDefault();
  viewTransition(() => router.navigate(to, { flushSync: true }));
}, true);

// Desktop: the app's own database (SQLite, in the Rust engine) is brought in line first.
const ready = bootNative(db).catch(() => {});
void ready.then(() => bootSync());

// Installed web app (iPhone "Add to Home Screen", Android, desktop Chrome/Edge): work offline.
// After an update, a page still running the old version may ask for a file the new version replaced:
// reload once (the new version is already stored) instead of showing a broken page.
window.addEventListener('vite:preloadError', (e) => {
  if (sessionStorage.getItem('northstar.reloadedForUpdate')) return;
  sessionStorage.setItem('northstar.reloadedForUpdate', '1');
  e.preventDefault();
  window.location.reload();
});
if (import.meta.env.PROD && 'serviceWorker' in navigator && !('__TAURI_INTERNALS__' in window)) {
  window.addEventListener('load', () => void navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`, { scope: import.meta.env.BASE_URL }));
}

void ready.finally(() => createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider>
      <LockGate>
        <RouterProvider router={router} />
      </LockGate>
    </ThemeProvider>
  </StrictMode>,
));
