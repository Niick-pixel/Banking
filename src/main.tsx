import { StrictMode, lazy, type ComponentType, type LazyExoticComponent, type ReactElement } from 'react';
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
import './design/lg/glass-cards.css'; // the kit's card glass (.lg-card, .lg-inset), after its glass.css and the app's card styles
import './design/lg/adapter.css'; // last: where the kit's glass replaces the app's old glass
import { ThemeProvider } from './app/theme';
import Shell from './app/Shell';
import { PrivacyKey } from './app/Privacy';
import { WindowFrame } from './app/WindowFrame';
import { QuickAddProvider } from './app/QuickAdd';
import Dashboard from './routes/Dashboard';
import { CoachProvider } from './app/coach';
import { bootSync } from './sync';
import { bootNative } from './db/native';
import { db } from './db/db';
import { LockGate } from './app/LockGate';
import { installErrorLog } from './app/report';
installErrorLog();

// Pages load the first time you open them, so the app starts faster; once the app is idle the rest are
// fetched in the background, so switching to a page you haven't opened yet doesn't wait (or flash).
const loaders: (() => Promise<unknown>)[] = [];
const lz = <T extends ComponentType>(load: () => Promise<{ default: T }>) => { loaders.push(load); return lazy(load); };
const DesignPage = lz(() => import('./routes/DesignPage'));
const Transactions = lz(() => import('./routes/Transactions'));
const Import = lz(() => import('./routes/Import'));
const TasaCero = lz(() => import('./routes/TasaCero'));
const Settings = lz(() => import('./routes/Settings'));
const Tracker = lz(() => import('./routes/Tracker'));
const Debts = lz(() => import('./routes/Debts'));
const Pots = lz(() => import('./routes/Pots'));
const CheckIn = lz(() => import('./routes/CheckIn'));
const Goals = lz(() => import('./routes/Goals'));
const Calculators = lz(() => import('./routes/Calculators'));
const ReportsSummary = lz(() => import('./routes/ReportsSummary'));
const CashFlowReport = lz(() => import('./routes/reports/CashFlow'));
const SpendingReport = lz(() => import('./routes/reports/Spending'));
const IncomeReport = lz(() => import('./routes/reports/Income'));
const NetWorthReport = lz(() => import('./routes/reports/NetWorthReport'));
const StatementsReport = lz(() => import('./routes/reports/Statements'));
const MyReports = lz(() => import('./routes/reports/MyReports'));
const MonthlyReview = lz(() => import('./routes/reports/MonthlyReview'));
const YearInReview = lz(() => import('./routes/reports/YearInReview'));
const Targets = lz(() => import('./routes/plan/Targets'));
const DebtPlan = lz(() => import('./routes/plan/DebtPlan'));
const Crossover = lz(() => import('./routes/plan/Crossover'));
const Bills = lz(() => import('./routes/Bills'));
const Coach = lz(() => import('./routes/Coach'));
const Checkup = lz(() => import('./routes/coach/Checkup'));
const Challenges = lz(() => import('./routes/coach/Challenges'));
const CoachJournal = lz(() => import('./routes/coach/Journal'));
const ReviewQueue = lz(() => import('./routes/data/ReviewQueue'));
const Finder = lz(() => import('./routes/data/Finder'));
const UserRules = lz(() => import('./routes/data/Rules'));
const SinceLastRun = lz(() => import('./routes/data/SinceLastRun'));
const ImportStatement = lz(() => import('./routes/data/ImportStatement'));
const Reconcile = lz(() => import('./routes/data/Reconcile'));
const Review = lz(() => import('./routes/Review'));
const Inventory = lz(() => import('./routes/Inventory'));
const WeakSpots = lz(() => import('./routes/WeakSpots'));
const BigBuys = lz(() => import('./routes/BigBuys'));
const Limits = lz(() => import('./routes/Limits'));
const More = lz(() => import('./routes/Limits').then((m) => ({ default: m.More })));
const WealthHub = lz(() => import('./routes/WealthHub'));
const Repair = lz(() => import('./routes/Repair'));
const People = lz(() => import('./routes/People'));
// One loading boundary, in the shell, around the page (Shell.tsx). Not one per page: React shows a new boundary's
// blank placeholder even during a navigation, which flashed on every first visit. With the boundary already on
// screen, React keeps the current page until the next one is ready.
const lazyEl = (el: ReactElement) => el;
const page = (C: LazyExoticComponent<ComponentType>) => <C />;

const router = createBrowserRouter([
  {
    element: <PrivacyKey><CoachProvider><QuickAddProvider><Shell /></QuickAddProvider></CoachProvider></PrivacyKey>,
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
      { path: '/reports/year', element: page(YearInReview) },
      { path: '/reports/subscriptions', element: page(lz(() => import('./routes/reports/Subscriptions'))) }, { path: '/reports/prices', element: page(lz(() => import('./routes/reports/PriceBook'))) },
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
      { path: '/plan/windfall', element: page(lz(() => import('./routes/plan/Windfall'))) },
      { path: '/plan/yearly', element: page(lz(() => import('./routes/plan/YearlyCosts'))) },
      { path: '/plan/household', element: page(lz(() => import('./routes/plan/Household'))) },
      { path: '/plan/what-if', element: page(lz(() => import('./routes/plan/WhatIf'))) }, { path: '/wealth/dollars', element: page(lz(() => import('./routes/Dollars'))) },
      { path: '/wealth/pension', element: page(lz(() => import('./routes/wealth/Pension'))) },
      { path: '/wealth/warranties', element: page(lz(() => import('./routes/wealth/Warranties'))) },
      { path: '/household', element: <Navigate to="/plan/household" replace /> },
      { path: '/calculators', element: page(Calculators) },
      { path: '*', element: <Navigate to="/" replace /> },
    ],
  },
], { basename: import.meta.env.BASE_URL.replace(/\/$/, '') || '/' });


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

// Fetch the remaining pages one at a time while the app is idle (a few ms each, from disk in the desktop app).
const idle = (fn: () => void) => ('requestIdleCallback' in window ? requestIdleCallback(fn, { timeout: 2000 }) : setTimeout(fn, 200));
const preload = () => { const next = loaders.shift(); if (next) void next().catch(() => {}).finally(() => idle(preload)); };
setTimeout(() => idle(preload), 1500);

void ready.finally(() => createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider>
      <WindowFrame />
      <LockGate>
        <RouterProvider router={router} />
      </LockGate>
    </ThemeProvider>
  </StrictMode>,
));
