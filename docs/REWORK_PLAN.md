# Northstar Economy: the counting rework (v1.0 plan)

Written 2026-12-09, after v0.22.0. **Nothing here is built yet.** This file is the agreed starting point:
what the app is today, what's wrong, what you asked for, and the three-phase plan to fix it.

---

## 1. Where we are today (v0.22.0)

**Under the hood (stages 1–4, v0.18–v0.22)**
- Every movement is stored as balanced postings (double entry), so balances can always be rebuilt.
- A native background engine: tray icon, starts with Windows, keeps running when closed, wakes every 15 min,
  on wake from sleep and on a new day, and sends reminders as Windows notifications.
- Data lives in the app's own SQLite database (`northstar.db`), saved within a moment of each change,
  backed up daily (14 kept), health-checked on start.
- BAC email alerts → movements (Gmail, Sign in with Google or an app password). **Parked until after the rework.**

**Tabs and what they hold now**

| Tab | Today |
|---|---|
| Home | Cash flow, money health, needs attention, spend by category, upcoming bills, budget pace, latest movements, set aside & owed |
| Coach | Alerts by area, safe to spend, 60-day forecast, cooling-off ("should I buy this?") |
| Activity | Movements by month with filters, bulk edit, Tasa Cero section, bank-alert inbox |
| Budget | Year table by category group, monthly comparison, categories manager, "watch this month" |
| Reports | This week, where the money went, biggest changes, over budget, debts, calendar |
| Debts & cards | Debts, cards, payoff order, self-loans, family loan checklist, money I lent |
| Wealth | Net worth, accounts, funds, goals, month by month |
| Inventory | Products, stock, shipments, sales, margins, archive |

## 2. What's wrong (why the numbers can't be trusted)

1. **No single rule book.** Each tab computes its own totals in its own way. The same money is counted
   differently on Home, Budget, Reports and Coach, so they disagree.
2. **Entry decides nothing.** "Add a movement" lets almost anything be logged as an Expense. A transfer to your
   girlfriend, a payment of old card debt or a loan payment become "spending" depending on the category picked,
   and the app then tries to guess and repair it afterwards (auto-fixes), which only covers some cases.
3. **Your girlfriend's money is split across four tools** (a debt, a fund, "Savings – Hers" categories and the
   bill split) and none of them shows the whole picture, so "how much do I owe her?" has no clear answer.
4. **Paying old credit-card debt looks like spending**, which inflates your monthly average and hides your
   real cost of living.
5. **Budget mixes spending with money moves** ("Debt payments" sits in the same table as Living).
6. **Old data was logged under the old, loose rules**, so even correct formulas give wrong totals until the data is repaired.
7. Layout problems found in testing: cut-off sections, too much text.

## 3. What you asked for (2026-12-09)

- A **complete rework of how things are measured, counted and added** to the data.
- **Activity: each month in two columns**, entries separated by what they do. Paying old debt from credit cards
  must be kept apart from normal (average) expenses.
- **Add a movement: full rework.** Pick the kind of movement first, then a form made for that kind. Keep
  filling it in by hand. Fields still missing **glow**.
- Keep most features, but rework **how the sections connect** with each other.
- Fix the wrong formulas and wrong database data. "We are extending an easy app too much."

## 4. The fix list

From this message:
- **A. One rule book for counting** (section 5), used by every tab. No tab computes its own totals.
- **B. Activity in two columns per month**: *Living costs* | *Money moves*.
- **C. New Add-a-movement window**, by type, manual, glowing pending fields (section 6).

Recommended earlier (#7, bank alerts, left out on purpose):
1. **"Her money" page**: one number, "You owe her ₡X", full history, three actions: *She gave me money*,
   *I paid her back*, *She pays half of this purchase*. Never spending, never income.
2. **No way to log a transfer to her as an expense**: it's its own type in the new window (part of C).
3. **Budget shows spending only**: debt payments, her money and savings get their own section below.
4. **"Where is my money"**: account balances split into *mine*, *hers (I'm holding it)* and *set aside*.
5. **Fix everything testing finds**: cut-offs, wrong numbers, confusing labels.
6. **"Report a problem" button**: copies version, database health, data checks and recent errors (no amounts,
   no names) to paste into a chat.

Added by this plan:
- **D. Data repair with your confirmation**: the old entries are re-read under the rule book. You see every
  change, grouped, with month totals before/after, and approve it. A backup is taken first; it can be undone.
- **E. Data checks that run all the time**: account balances add up, card balances match your check-ins,
  her balance matches its history, no movement is missing an account or type.
- **F. Every number is clickable** and opens the exact movements behind it.

## 5. The rule book: how every movement is counted

Every movement has exactly **one type**. The type alone decides where it counts. Categories only say
*what* it was (Supermarket, Gas…), never *how it counts*.

| Type | Examples | Counts as | Activity column | Changes |
|---|---|---|---|---|
| **Spent** | Supermarket, gas, Uber, a purchase on a card | Living cost (its category) | Living costs | Account or card balance |
| **Got paid** | Salary, a refund, a sale outside Inventory | Income | header | Account |
| **Paid a card** | Paying Visa from your bank account | Not spending. Split into *this period's purchases* and *old debt paid* | Money moves | Bank ↓, card debt ↓ |
| **Card interest & fees** | Interest, late fee, annual fee | Living cost, category "Cost of debt" | Living costs | Card debt ↑ |
| **Paid a loan** | A bank or family loan installment | Principal = debt paid (not spending); interest = Cost of debt | Money moves (+ interest in Living) | Loan ↓ |
| **Her money** | She gave me money / I paid her back / her half of a purchase | Never spending or income | Money moves | "Owed to her" ↑/↓ |
| **Lent money** | I lent someone money / they paid me back | Never spending or income | Money moves | "Owed to me" ↑/↓ |
| **Saved** | Into a fund / out of a fund | Saving (not spending) | Money moves | Fund ↑/↓ |
| **Moved between my accounts** | Bank → cash, CRC → USD | Nothing (neutral) | Money moves | Both accounts |
| **Bought stock / Sold stock** | A shipment / a sale | Resale investment / resale income (own line, not living) | Money moves | Inventory value |
| **Correction** | Balance check-in difference | Nothing; shown in Data checks | — | Account |

**Old card debt (proposed rule, to confirm):** a card payment first covers the purchases on the latest
statement (what "paying in full" would be). Anything above that pays down **older debt** and is shown as
**"Old debt paid"**. Card balances from before you started using the app count as old debt from day one.

**Metric dictionary**: each number is defined once and every tab uses this definition:

| Number | Definition |
|---|---|
| Income | Sum of *Got paid* |
| Living costs | Sum of *Spent* + card interest & fees + loan interest |
| Average living costs | Living costs of the last 3 full months (excluding the current month) |
| Old debt paid | Card payments above the statement purchases + loan principal |
| Owed to her | Everything she gave − everything paid back − her shares of purchases |
| Saved | Into funds − out of funds |
| Free cash | Income − living costs − saved − old debt paid − paid to her (net) − stock bought |
| Safe to spend (today) | Money in *mine* accounts − bills and cuotas due before payday − planned savings |
| Net worth | Accounts + stock at cost + owed to me − card debt − loans − owed to her |

## 6. The new Add-a-movement window

1. **Step 1, what happened?** Big tiles: *Spent* · *Got paid* · *Paid a card* · *Paid a loan* · *Her money* ·
   *Lent money* · *Saved* · *Moved between my accounts* · *Bought / sold stock*. Recent combinations appear as
   one-tap shortcuts (for example "Supermarket on Visa").
2. **Step 2, a form made for that type**, filled in by hand like today. Only the fields that type needs.
   Example: *Paid a card* asks which card, from which account, amount, date. No category, because it isn't spending.
3. **Pending fields glow** until filled. The Save button says what's missing ("Pick the card").
4. **A live preview** under the form says in plain words what it will do: "Visa debt goes down ₡80,000 ·
   ₡30,000 of it is old debt · not counted as spending".
5. **Kept**: itemized purchases (mark items as "not needed" for the Coach), split with her (now feeds *Her money*),
   Tasa Cero, USD with the BCCR rate, receipt-style detail view.

## 7. Each tab, reworked

How they connect: **Add → Activity → everything else.** Entries are made in one place, listed in Activity,
and every other tab reads the same metric dictionary. Every number links back to its movements in Activity.

**Home: "how am I doing right now?"**
- Safe to spend today (lives here only; Coach links to it, no duplicate).
- This month at a glance: Income | Living costs (vs your average) | Money moves (old debt paid, saved, to her).
- Where is my money: mine / hers / set aside.
- Coming up: bills, cuotas, card due dates (next 14 days).
- Needs attention: data checks and Coach's top alert.
- Removed: repeated charts already in Reports.

**Coach: "what should I change?"**
- Reads only *Living costs* (never debt, her money or savings), so its averages stop being inflated.
- Uses "not needed" items from itemized purchases as the main overspending signal.
- Each alert shows its numbers and links to the movements; one tap to set a budget or a plan.
- Keeps the cooling-off check and the 60-day forecast (the forecast uses the dictionary).

**Activity: "what happened?"**
- Each month has a header: Income · Living costs (vs average) · Old debt paid · Saved · Owed to her (change).
- **Two columns**: *Living costs* (grouped by category) | *Money moves* (card payments with the old-debt part,
  loans, her money, lending, savings, transfers, stock).
- Filters by type, account, category; search; bulk edit; Tasa Cero section kept.
- Data checks show inline on the movement that has the problem.

**Budget: "am I inside my limits?"**
- Budgets only for living categories; the year table only shows spending.
- Below it, a separate **Plans** section with progress bars: savings target, old-debt payoff target, paying her back.
- Free cash per month, using the dictionary.
- Categories manager kept (categories become *what* only; groups stay Fixed / Living / Discretionary).

**Reports: "how did the month go?"**
- A short plain-language summary per month: income, living vs average, biggest changes, old debt paid,
  owed to her, saved.
- Calendar kept. Excel export follows the rule book.
- Removed: overlapping cards that repeat Budget.

**Debts & cards: "what do I owe and how fast is it going down?"**
- Each card: balance, statement purchases vs **old debt**, interest paid, due date, check-in.
- Loans: balance, principal vs interest, payoff order (kept).
- **People**: *Her money* (one number, history, three actions) and *Money I lent*, on the same model.
- Self-loans and the family loan checklist merge into People/Plans (nothing lost).

**Wealth: "what do I have?"**
- Net worth from the dictionary, month by month.
- Where is my money (mine / hers / set aside), accounts, funds and goals.
- Funds become labels on real money ("set aside"), not separate counters, so they can't drift.

**Inventory: "is reselling worth it?"**
- Buying stock is *Bought stock* (resale investment), never a living cost; sales are resale income.
- Stock at cost counts in Wealth. Products, shipments, margins, ROI and archive kept.

## 8. Three phases

Each phase ends with a release, a short test list for you, and your OK on the numbers before the next starts.

### Phase 1: Foundation (the counting and the data)
1. The rule book in code: one place that decides the type and what it counts as. Every total comes from the
   metric dictionary (section 5), with tests for each definition.
2. New types where missing: card payment with the old-debt split, card interest & fees, her money, lent money,
   stock bought/sold.
3. **Data repair (D)**: re-read all past movements, show the review screen (grouped changes, month totals
   before/after, owed-to-her before/after), apply on your OK, backup first, undoable.
4. **Data checks (E)** running on every engine wake-up.
5. **New Add-a-movement window (C)**: entry is where bad data starts, so it goes first.
6. **Report a problem (#6)**.
- *Done when:* every month's totals are the same on every screen, "owed to her" matches the number you confirm,
  and no data check fails.

### Phase 2: Money tabs (where the money moves)
1. **Activity** with two columns and the month header (B).
2. **Her money** page and **People** in Debts & cards (#1, #2).
3. **Debts & cards**: cards with old debt vs statement purchases, loans.
4. **Budget**: spending only + Plans (#3).
5. **Where is my money** (#4).
- *Done when:* paying old card debt never appears in living costs, a transfer to her never appears as spending,
  and Budget's living total equals Activity's living column.

### Phase 3: Summary tabs and polish
1. **Home**, **Coach**, **Reports**, **Wealth**, **Inventory** rebuilt on the dictionary.
2. **Every number clickable (F)**.
3. **Fix everything from your testing (#5)**: cut-offs, text, layout at your screen size.
4. Remove what's left of the old auto-fixes and duplicated widgets.
- *Done when:* you've used it for two weeks of real life and nothing disagrees.

**After the rework:** bank alerts (#7) come back on top of the clean types.

## 9. Open questions (needed before or during Phase 1)

1. Confirm how your money with her works: she gives you money to keep / you owe her; you pay her back by
   transfer; her half of shared card purchases comes off what you owe. Anything else (do you ever lend *her* money)?
2. How much you owe her today, as you believe it, so the repair can show where every colón comes from.
3. A screenshot of how you logged the 100k transfer (which window, type and category).
4. The old-debt rule in section 5: is "anything above the statement purchases is old debt" how you think about it?
5. Your ranked list of frustrations from testing.
