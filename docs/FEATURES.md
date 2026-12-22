# Northstar Economy: every section, every scenario

This is the checklist each section is held to. Each line is something a person needs in a real situation.

Status marks:

- ✅ the app does it
- 🆕 added in v0.38
- ⏭ next, not built yet

One rule covers the whole app: **no page scrolls sideways, and the big pages (Home, Inventory, Funds, Debts) don't scroll at all**. Content fits the window; long lists page or live in their own box.

---

## 0. Rules that hold everywhere

| Scenario | What must happen | Status |
|---|---|---|
| I typed a wrong amount, date, account or category | Every movement opens from anywhere it's listed and can be edited or deleted | ✅ |
| A number on a card looks wrong | Each headline number says what it counts (tooltip or "Show the math") | ✅ most · ⏭ every KPI |
| Something's pending (badge, dot, alert) | A badge says what's waiting when you hover it, and the page it opens shows that thing first, with its action | 🆕 Activity badge |
| A button promises an action | It does that action in place: a form prefilled with what the app knows, or the change itself plus a "done" line. Navigation only for buttons labelled "Open / See" | 🆕 Coach |
| Two names for the same thing (Technology / Tecnologia) | Rename or merge in one step, with every row moved over | 🆕 Inventory categories · ✅ budget categories (Settings → Categories) |
| Phone (390 px) and desktop (1600 px) | Same actions on both; nothing cut off; no sideways scroll | 🆕 fixed: v0.37 squeezed every page into a 200 px column on the phone |
| Offline, or the other device changed something | The vault merges revisions and keeps backups; nothing is lost | ✅ |
| No signal on the phone | Every page opens offline; changes wait on the phone ("Offline · 3 changes waiting") and are saved the moment you're back | ✅ |
| Undo | Deleting a movement can be undone from the toast; archiving never deletes | ✅ movements · ⏭ undo for bulk actions |

---

## 1. Home (Dashboard)

| Scenario | Must have | Status |
|---|---|---|
| "How much can I spend today?" | Safe-to-spend, after bills, savings and her money | ✅ |
| "Where did this month go?" | Spending by group and top categories, each opening its movements | ✅ |
| "Am I on pace?" | Pace vs budget for the month, today marker | ✅ |
| Money that isn't mine sits in my account | Her money shown apart; never counted as spendable | ✅ |
| Something needs me | The top Coach card plus bills to confirm, each with its own button | ✅ Coach · 🆕 bills to confirm, through the Activity strip |
| Window too small | Cards reflow; no scroll | ✅ |

## 2. Coach

Every card has a primary action that **does** the thing. It also has "Show the math", snooze, "not useful" and "Got it".

| Rule | Situation | Primary action (what it does now) | Status |
|---|---|---|---|
| R1 overspend pace | A category spends faster than its budget | Set a daily cap, or see the movements | ✅ |
| R2 budget threshold | 80% / 100% of a budget used | Opens that category's movements | ✅ |
| R3 unusual movement | A purchase far above normal | Opens the movement to check or recategorize | ✅ |
| R4 impulse cluster | Several small buys at one store | Turns on cooling-off for that store | ✅ |
| R5 payday splurge | Spending spikes after payday | Shows safe-to-spend | ✅ |
| R6 safe-to-spend negative | Balance too old, or not enough left | Type today's balance in the card | ✅ |
| R7 cash-flow dip | The forecast goes below zero | Jumps to the forecast | ✅ |
| R8 missing bill (rule) | A recurring bill wasn't logged | **Confirm (with the real amount) or Skip, inside the card** | 🆕 |
| R8 missing bill (inferred) | A monthly fixed bill is missing this month | **Opens Add with the category and the usual amount filled in** | 🆕 |
| R9 savings at risk | The month's savings won't happen | Moves the money now | ✅ |
| R10 her fund used | Money left her fund | Asks why and logs it as borrowing | ✅ |
| R11 payoff slipping | The debt's end date moved later | **Raises that debt's monthly plan by the amount, in place** | 🆕 |
| R12 debt-service ratio | Debt payments take too much of income | Opens debt scenarios | ✅ (navigation) |
| R13 subscription found | Same charge 2+ months running | **Opens a new recurring bill with name, amount, category, account and day filled in; Save creates it** | 🆕 |
| R13 price rise | A subscription went up | Shows the movement | ✅ |
| R14 lifestyle creep | Groups grew month over month | Opens Reports | ✅ |
| R15 windfall | Big income landed | Previews and applies the split | ✅ |
| R16 emergency fund | Cushion below target | **Opens a monthly savings rule for the top-up, filled in** | 🆕 |
| R17 duplicates | Two identical movements | Compares them side by side, delete one | ✅ |
| R18 uncategorized | Movements without a category | Opens them filtered | ✅ |
| R20 sinking funds | Goals behind schedule | Opens Goals | ✅ |
| R22 / R23 weak spots | Spending you marked unneeded | Opens Weak spots | ✅ |
| A1 balance nudge | An account wasn't checked in a while | Type the balance in the card | ✅ |
| A2 pay yourself first | Payday, nothing saved yet | Moves it now | ✅ |
| A3 month-end sweep | Money left at month end | Sweeps it to savings | ✅ |

| **R24 underfunded target** | A target needs more than this month's budget | Opens Targets | 🆕 v0.42 |
| **R25 Cost to Be Me** | All targets together need more than your usual income | Opens Targets | 🆕 v0.42 |
| **R26 Age of Money falling** | Money is spent sooner after it arrives than before | Shows Age of Money | 🆕 v0.42 |
| **R27 short runway** | Cash covers only a few weeks of essentials | Opens Goals | 🆕 v0.42 |
| **R28 card use** | A card is past 30 % (warning past 70 %) of its limit | Pays the card | 🆕 v0.42 |
| **R29 card payment not covered** | The card's payment is larger than the cash on its due date | Shows the forecast | 🆕 v0.42 |
| **R30 interest charged** | Interest showed up on a card or loan | Shows the charges | 🆕 v0.42 |
| **R31 Tasa Cero load** | Installments take a large share of income | Opens Tasa Cero | 🆕 v0.42 |
| **R32 rollover debt** | A rollover category keeps carrying a negative | Opens Targets | 🆕 v0.42 |
| **R33 / R34 yearly and seasonal bills** | A non-monthly bill is coming, or a bill jumps every year at this time | Sets a target, or opens the calendar | 🆕 v0.42 |
| **R35 account not checked** | A spending account hasn't had a balance check in weeks | Balance check-in | 🆕 v0.42 |
| **R37 new big place** | First large spend at a new store | Check it | 🆕 v0.42 |
| **R38 weekend pattern / R39 small leaks** | Weekends cost far more than weekdays; many small buys add up | **Starts a challenge built from the alert** | 🆕 v0.42 |
| **R40 lean month / R41 savings sliding** | Next month has more bills than usual; savings rate falls 3 months running | Shows the plan / income vs spending | 🆕 v0.42 |
| **R42 goal slipping** | At the recent pace, a goal misses its date | Opens Goals | 🆕 v0.42 |
| **R43 lent money overdue** | Someone is past the date to pay you back | Opens People | 🆕 v0.42 |
| **R44 dollar exposure** | A large share of what you owe is in dollars | Opens Debts | 🆕 v0.42 |
| **R45 aguinaldo plan** | December's bonus is coming (or arrived) with no plan | Shows the plan | 🆕 v0.42 |
| **R46 budget never used** | A budget sat at ₡0 spent for 3 months | Opens Budget | 🆕 v0.42 |
| **R47 bills bunched up** | Most fixed bills fall in the same week | Opens the calendar | 🆕 v0.42 |
| **R48 emergency fund not refilled** | The fund was used and nothing has gone back in | Sets a refill plan | 🆕 v0.42 |
| **R49 low-margin sale** | An inventory sale barely covered its cost | Opens the product | 🆕 v0.42 |
| **R50 challenge check-in** | A running challenge is behind pace, or was won | Opens Challenges | 🆕 v0.42 |

All new rules have on/off and thresholds in Settings → Coach → Rules, plain-words text, and "Show the math".

### 2.1 Checkup, challenges, journal (v0.42)

| Need | What it does | Status |
|---|---|---|
| **"How healthy is my money, really?"** | **Coach → Checkup: ten pillars (cushion, savings rate, debt payments, card use, Age of Money, budgets kept, bills on autopilot, data up to date, goals on track, people money), each 0–10 against a stated bar, with the next step. Total 0–100, saved once per quarter with a trend chart** | 🆕 v0.42 |
| **"Help me change one habit"** | **Coach → Challenges: skip a category, weekly limit, no-spend days, no small buys, weekend limit. Counted from your movements (nothing to tick), with streak, pace and days left. Ideas come from your last 90 days. A won challenge credits what you didn't spend vs your usual to Money not wasted** | 🆕 v0.42 |
| **"Does the Coach actually help?"** | **Coach → Journal: every alert shown and what happened (acted on, dismissed, snoozed, not useful, fixed on its own), and a per-rule table of how often each one helps** | 🆕 v0.42 |

⏭ Next: R12 "Open debt scenarios" should open the scenario panel of the costliest debt, already expanded. R36 (To review piling up) arrived in v0.43.

## 3. Activity

### 3.1 Transactions

| Scenario | Must have | Status |
|---|---|---|
| Log anything | Add: expense, income, refund, transfer, card payment, savings, debt payment, her money, sale, stock, lend | ✅ |
| Find one movement | Search, filter by month, category, group, account, kind | ✅ |
| **The tab shows a number** | **"Bills to confirm" strip at the top: amount box, Confirm, Skip, Edit bill; the badge explains itself on hover** | 🆕 |
| Fix many at once | Multi-select: recategorize, delete | ✅ |
| A refund to a credit card | Refund kind lowers spending and what the card owes | ✅ v0.36 |
| Dollars | Entered in USD with the day's BCCR rate or my own | ✅ |

### 3.2 Data quality and automation (v0.43)

| Need | What it does | Status |
|---|---|---|
| **"What came in on its own?"** | **Activity → To review: movements from statement imports, bank alerts and anything uncategorized, oldest first. Change the category, mark it right, or delete a double (with Undo). Fixing one offers “Make a rule”, which also fixes the twins waiting** | 🆕 v0.43 |
| **"Do this every time"** | **Rules (from To review): triggers on description (has the word / contains / starts / ends / is / pattern), notes, amount, account, type, weekday, category, tag; all or any; actions set category, add tag, rename, add note, “didn't need it”, split by %, mark reviewed. Run top to bottom, a rule can stop the rest, running twice equals running once. Live preview, then apply to past movements with a tick list** | 🆕 v0.43 |
| **"Import my bank's file"** | **Import a statement: CSV from any bank (separator, header row, columns, date order, decimals detected and editable; save the mapping, picked by file name next time) or OFX/QFX. Same file twice adds nothing; rows you typed in by hand are matched (same amount, within 3 days); card payments are left out. Rules run on the new rows; everything waits in To review; one Undo per import** | 🆕 v0.43 |
| **"Which bills happened since I last looked?"** | **Since last time: every recurring item since your last visit and the next 7 days — waiting, posted for you, skipped. Post with the real amount, post on another day, skip, take back, or post all** | 🆕 v0.43 |
| **"Does the app match my statement?"** | **Reconcile (from Balance check-in): tick the lines on the statement; it can only finish when the cleared balance equals the statement. Then those lines are cleared, the account is confirmed through that date (earlier lines lock in), and the statement balance is kept** | 🆕 v0.43 |
| **Find and fix many** | **Activity → Find & edit: text, dates, amount range, accounts, categories, tags, type and flags (to review, not cleared, no category, didn't need it, imported); save a search by name; bulk set category, add tag, mark reviewed, “didn't need it”, delete** | 🆕 v0.43 |
| Bank alerts | Logged alerts go through your rules and wait in To review | 🆕 v0.43 |
| SINPE Móvil money in | The BAC email (amount, memo, reference) becomes a repayment of money you lent, money from someone you owe, or income. It's logged by itself only when the memo names the one person who owes exactly that amount; otherwise one tap on the likeliest answer | 🆕 v0.47 |
| SINPE-TP (bus and train by card) | Fares are filed as transport; after a few, automatically | 🆕 v0.47 |
| BAC's new address | Alerts from baccredomatic.cr (used since mid-2026) are read again; the engine had been missing them | 🛠 v0.47 |

### 3.2 Calendar / bills

| Scenario | Must have | Status |
|---|---|---|
| What's due this month | Month grid, left to pay, in / out / saved | ✅ |
| A bill that reminds instead of posting | To-confirm list with the real amount | ✅ |
| The app noticed a repeating charge | Suggestions, one tap to add | ✅ |
| A bill changed price or ended | Edit the rule, end date, pause | ✅ |

### 3.3 Tasa Cero / big buys

Installment plans and their monthly charges, and big-purchase savings pots that really take the money from the chosen account. ✅

## 4. Budget (Plan tab)

The Plan tab holds Budget, Targets, Weak spots, Big buys and Savings & goals. The bills calendar lives under Activity.

| Scenario | Must have | Status |
|---|---|---|
| Set a month's budget | Per category, copy last month | ✅ |
| Overspent one category | Move budget from another category | ✅ |
| Spending I regret | Weak spots, "didn't need it" items | ✅ |
| Save for something big | Big buys with its own money pot | ✅ |
| Phone check | Limits page: what's left per category and per card | ✅ v0.37 |
| **"What do I need to put aside this month?"** | **Targets per category: set aside ₡X each week / month / year, refill up to ₡X, or have ₡X by a month. Below-target list with Fund (sets this month's budget to the need) and Fund all** | 🆕 v0.41 |
| Leftovers should carry over | Rollover per category: what's left carries into next month, overspending carries as a negative | 🆕 v0.41 |
| "Can my income carry my plans?" | Cost to Be Me: what all targets need this month vs your usual income (median of the last 3 months) | 🆕 v0.41 |
| "Am I living paycheck to paycheck?" | Age of Money: days a colón rests in cash accounts before it's spent (oldest money first, average of the last 10 outflows), with a 12-month trend; runway in days of essentials | 🆕 v0.41 |

## 5. Reports

Summary by month and year, income vs living vs moves, and a calendar view. No empty corner. ✅

Every report below shares one period picker (this month, last 3/6/12 months, year to date, last year, all time, or custom months, remembered) and has CSV and Print / PDF. They all read the same rows as Home and Budget, so totals agree to the colón.

| Scenario | Must have | Status |
|---|---|---|
| **"Where did my money go this month?"** | **Cash flow: a Sankey from income sources to living groups, saved, debt paid, lent and left over; both sides add up; click a box to see its movements. On a phone it becomes two lists** | 🆕 |
| "Am I living within my means?" | Income vs living costs per month with the savings rate line | 🆕 |
| **"What do I spend on?"** | **Spending breakdown: donut and ranked list, click down group → category → place → movements, with change vs the period before** | 🆕 |
| "Which categories are growing?" | Trends: stacked by category or group with a 3-month average | 🆕 |
| "Where do I spend most often?" | Places: visits, total, average ticket, last visit | 🆕 |
| "Which days are expensive?" | Spending calendar (heatmap of 26 weeks) with no-spend days | 🆕 |
| "How steady is my income?" | Income by source per month; steadiness (MAD ÷ median) per source | 🆕 |
| **"Why did my net worth move?"** | **Net worth trend or stacked by account; each month split into earned − spent vs other changes** | 🆕 |

| **"Am I actually richer than last month?"** | **Statements: income statement and cash-flow statement (period vs the one before), balance sheet (start vs end of the period, grouped and expandable)** | 🆕 |
| "Do my books add up?" | Trial balance: every account, category and debt as debit/credit per currency; a ✓ when debits = credits | 🆕 |
| **"Which budgets do I keep breaking?"** | **Budget vs actual grid: each budgeted category month by month, green / amber / red, months within plan and average overrun, worst first** | 🆕 |
| **"I want my own report"** | **My reports: pick measure, split, totals or month by month, chart (bars, line, area, donut, table), period (moving or fixed), top N, legend, labels and filters (category, group, place, account, tag, description, amount). Live preview, CSV, saved and synced** | 🆕 |
| "One screen with what I care about" | Dashboards: as many as you like, cards in three sizes, reorder, copy a built-in report to edit it | 🆕 |
| **"Monthly check-in"** | **Review: 8 steps (money in & out, plan vs actual, where it went, trend, wins, debts & net worth, coming up, one commitment). Stop anytime and resume on any device; finished months get a ✓** | 🆕 |
| "How was my year?" | Year in review: totals, best and hardest month, biggest costs vs last year, top places, income sources, net worth change, one goal for next year | 🆕 |

⏭ Planning (targets, rollover, Age of Money, payoff plan, crossover) shipped in v0.41: see Budget, Debts and Wealth. Coach 2.0 (26 new rules, checkup, challenges, journal) shipped in v0.42. Data quality and automation (rules, To review, statement import, reconcile, since last time, find & edit) shipped in v0.43: see Activity.

## 6. Debts & lending

### 6.1 Money I owe

| Scenario | Must have | Status |
|---|---|---|
| **"How much do I really still owe?"** | **The big number is still to pay (owed − money already set aside). The subline shows the full owed and the set-aside amount** | 🆕 |
| A loan with interest | Rate, plan, payoff date, scenarios with extra payments | ✅ |
| The bank's statement says a different balance | Confirm the balance; the gap is shown and can be fixed | ✅ |
| Part of a debt was forgiven or added | Adjustments (no money moves) | ✅ |
| **I owe her, and she owes me** | **Settle the two against each other (see 6.2)** | 🆕 |
| A debt is finished | Mark it paid; it moves to history | ✅ |
| **"When will I be debt-free?"** | **Payoff plan: every loan and card in one plan; highest rate first or smallest first, extra per month on top of the minimums; debt-free date, interest, order with payoff dates, balance chart, compared with minimums only** | 🆕 v0.41 |

### 6.2 Money I lent

| Scenario | Must have | Status |
|---|---|---|
| I lend money | From an account, or "before I used the app" | ✅ |
| They pay me back, in parts | Repayments into any account; the loan closes when it reaches zero | ✅ |
| They won't pay it back | Forgive: it stops counting as mine | ✅ |
| **They pay me by owing me less, or I pay them by lowering what I owe** | **"Settle against what I owe": it lowers the debt to that person by the loan amount, in one movement, with no cash moved; the loan closes as "Settled"** | 🆕 |
| **I already lowered the debt by hand** | **"I already took it off the debt": it closes the loan without touching the debt again (no double count)** | 🆕 |
| Only part settles | Any amount up to what's owed; the rest stays open | 🆕 |
| I settled by mistake | Reopen; the settle movement is in Activity, where it can be deleted | ✅ |
| Overdue | Due date and an overdue pill | ✅ |

### 6.3 Funds

| Scenario | Must have | Status |
|---|---|---|
| **"How much is in her fund each month?"** | **The chart shows what each fund held at the end of each month. The tooltip and table show what went in and what came out** | 🆕 (was net change, so Dec showed ₡0 for a fund holding ₡90,000) |
| Move money between funds | Move between funds | ✅ |
| Pay her back from her fund | Pay from fund, per debt | ✅ |
| Money for a debt that didn't count | Stray-payment fixer | ✅ |

### 6.4 Balance check-in

Type today's real balances; the app shows the gap and what explains it. ✅

## 7. Wealth

| Scenario | Must have | Status |
|---|---|---|
| Net worth now and over time | Assets − debts, by month | ✅ |
| Goals | Target, date, monthly needed | ✅ |
| "What if" | Calculators: loan, savings, compound interest | ✅ |
| **"When could my investments pay my costs?"** | **Crossover point: living costs (Hampel-filtered median of 12 months, growing with inflation) vs what invested accounts could pay at a withdrawal rate; your number, progress, and what ₡50 000 more a month changes** | 🆕 v0.41 |
| Money lent counts as mine | Yes, until repaid or forgiven; a settled loan swaps for less debt | ✅ / 🆕 |

## 8. Inventory

| Scenario | Must have | Status |
|---|---|---|
| **Wide table** | **Never scrolls sideways: each column has a minimum width; in a narrower window the least-needed columns step aside (notes first) with a note saying so. Icon actions, long text cut with "…" (full text on hover). Phone: product, price, %, qty** | 🆕 |
| **Long list** | **Doesn't scroll: pages of rows that fit the panel, with ‹ › and a count** | 🆕 |
| **A product needs its own margin** | **Per-product min–max margin (e.g. "20-35"), blank = store default. Its price range and its margin colour use it** | 🆕 |
| **Duplicate categories** | **Rename a category; picking an existing name merges them** | 🆕 |
| Edit like Excel | Click a cell, Enter saves, Esc cancels | ✅ |
| Sell, restock, archive | Per row | ✅ |
| Import my Excel | Merge by code and name | ✅ |
| Sales report / investment per SKU | ✅ | ✅ |

## 9. Settings

Data folder or OneDrive, password, wallpapers, categories, Coach thresholds, payroll, backups. ✅

⏭ Next: "Export everything" as Excel.

## 10. Phone (Limits / More)

Safe to spend, budget left per category, card room, quick Add, every page reachable from More. ✅ v0.37
