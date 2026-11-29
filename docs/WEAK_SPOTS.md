# Weak spots: finding where you overspend (no AI)

A deterministic, explainable algorithm. Same data in, same answer out; every flag
says which rule fired and with what numbers. Code: `src/domain/weakspots.ts`,
keyword list: `src/domain/spendAreas.ts`, tests: `src/domain/weakspots.test.ts`.

## 1. Classify every expense into a spending *area*

An area is a type of purchase (Food delivery, Ride apps, Online shopping…), finer
than a budget category and independent of how you categorised it.

1. **Normalise** the description: lower case, strip accents (`café` → `cafe`),
   everything that is not a letter or digit becomes a space, collapse spaces.
2. **Your keywords first.** Your own rules (Weak spots → Keywords) are checked
   before the built-in list, so you can always override.
3. **Built-in keyword list.** Each area has keywords and phrases (`uber eats`,
   `rappi`, `pedidosya`; `uber`, `didi`, `indriver`; `amazon`, `temu`, `shein`…).
   A keyword matches on word boundaries (`bar` matches "Bar La Esquina", not
   "barberia"); a phrase must appear as consecutive words. When several match,
   the **longest** keyword wins (`uber eats` beats `uber`), so specific beats generic.
4. **Fallback: the category.** No keyword hit → the category name is matched
   against the same list (category "Groceries" → Groceries). Still nothing →
   area "Other · <category>".
5. Split expenses are classified per split line; Tasa Cero cuotas count in the
   month they are charged.

Each area has a **nature** that weights how much a rise matters:
essential 0.4 (groceries, fuel, pharmacy, utilities) · flexible 0.8 (clothes,
home, transport apps) · treat 1.0 (delivery, dining out, gaming, alcohol…).

## 2. Monthly matrix

For each area: amount and count for each of the last **6 complete months**,
plus the current month **projected** (spent so far × days in month ÷ day of
month) once at least 7 days have passed. Older history is ignored on purpose:
your habits change.

## 3. Signals per area

| Signal | Definition |
|---|---|
| normal | median of the 3 oldest months of the window (what you used to spend) |
| recent | mean of the 3 latest complete months |
| target | the budget of the area's category when it has one and that category maps only here; otherwise normal (essential areas get +10% slack) |
| excess | recent − target, if positive (₡ per month) |
| accumulated | Σ over the 6 months of max(0, month − target) |
| growth | (recent − normal) ÷ max(normal, ₡5,000) |
| months over | how many of the 6 months were above target |
| leakage | purchases under the small-ticket line (₡5,000) per month, and their sum |
| payday lift | share of the area's ₡ spent 0–3 days after a payday (15th, last day) ÷ the share those days are of the month (8/30) |
| weekend lift | share spent on Sat/Sun ÷ 2/7 |
| share | recent ÷ all spending recent |

## 4. Points (the score), each with its reason

| Rule | Points |
|---|---|
| excess ≥ ₡10,000/month and ≥ 15% over target | +3 |
| growth ≥ 25% | +2 |
| over target in ≥ 4 of 6 months | +2 |
| ≥ 8 small purchases a month | +1 |
| payday lift ≥ 1.5 or weekend lift ≥ 1.5 | +1 |
| share ≥ 15% of spending and not essential | +1 |

score = points × nature weight. **Weak spot** when score ≥ 3; **watch** when ≥ 1.5.
Ranked by score, then by excess ₡. Only rules that fired are shown, in words.

## 5. The whole picture

Per month: income − spending − savings = left over. The page shows how many of
the last 6 months were negative and the **accumulated shortfall**, plus total
over budget across categories, so "it accumulated" has a number.

## 6. What to do

For each weak spot: the cap that brings it back to target and what that saves per
month and per year; the top merchants/words inside it (what exactly you buy);
one-tap **set this cap as the category budget**, **see the movements**, and
**reassign** a merchant to another area by adding a keyword.
