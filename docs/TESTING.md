# Testing

Two kinds of tests, both run on every push (`.github/workflows/ci.yml`). Every fixture is fictional; this repository is public.

## Unit tests (Vitest), `src/**/*.test.ts`

```bash
npm test
```

They cover the money rules: they check results worked out by hand, not whatever the code happens to return. The domain modules covered are:

| Area | File |
|---|---|
| Ledger, journal, month totals, rule book | `ledger`, `journal`, `rules`, `rulebook` tests |
| Cards (old vs recent debt, payments, card stacking) | `cards*.test.ts`, `wealth.test.ts` |
| Net worth, emergency fund, people you owe, monthly summary | `wealth.test.ts` |
| CDP, programmed savings, future value, goals | `calculators.test.ts` |
| Data health, duplicates, saved reports, schemas, preferences, spending areas | `healthReports.test.ts` |
| Your rules, review queue, reconcile, statement import, Find & edit | `dataquality.test.ts` |
| Speed caches never go stale; the app and the Coach worker build identical inputs | `speed.test.ts` |

## Click-through tests (Playwright), `e2e/*.spec.ts`

```bash
npm run e2e
```

These run the real app in Chromium against the dev server, at a fixed date (2026-12-20). The data comes from `e2e/fixtures/seed.js` (a small, complete household) and `e2e/fixtures/history.js` (ten years, about 15,000 movements). The tests:

- **Every page opens:** each page in the navigation opens with no error.
- **Quick add:** a purchase entered through the form is saved with the right amount, category, account and date, and the search in Transactions finds it.
- **Coach:** alerts arrive from the background worker. Switching the Coach off and on updates the page live.
- **Long history:** Transactions draws 6 months, adds more as you scroll, and a new search draws from the newest months again.

When a test fails in CI, the run uploads a `playwright-report` artifact with screenshots and a trace. To replay one:

```bash
npx playwright show-trace <path-to-trace.zip>
```
