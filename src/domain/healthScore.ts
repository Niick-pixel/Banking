/**
 * Money health: one 0–100 score for the Home page, built from four parts you can act on.
 *
 *   Saving       30 pts  savings rate this month vs your target (full marks at the target)
 *   Budgets      25 pts  share of budgeted categories that are not over budget
 *   Cushion      25 pts  emergency fund months vs your target (liquid months)
 *   Cards        20 pts  credit-card utilisation: full marks ≤ 10 %, zero at ≥ 90 %
 *
 * A part with no data (no income yet, no budgets, no essentials, no card limits) is left
 * out and the others are rescaled, so the score never punishes what you haven't set up.
 */
export interface HealthInputs {
  savingsRate?: number;       // 0–1, undefined when there's no income yet
  savingsTarget: number;      // 0–1
  budgetsTotal: number;       // budgeted categories with a budget this month
  budgetsOver: number;        // of those, how many are over
  efMonths?: number;          // liquid months of essentials
  efTarget: number;           // months
  cardUtilization?: number;   // 0–1 across cards with a limit
}
export interface HealthPart { id: 'saving' | 'budgets' | 'cushion' | 'cards'; label: string; score: number; max: number }
export interface MoneyHealth { score: number; label: 'Good' | 'Fair' | 'Needs work'; parts: HealthPart[] }

const clamp = (x: number) => Math.max(0, Math.min(1, x));

export function moneyHealth(i: HealthInputs): MoneyHealth {
  const parts: HealthPart[] = [];
  if (i.savingsRate !== undefined && i.savingsTarget > 0) parts.push({ id: 'saving', label: 'Saving', max: 30, score: 30 * clamp(i.savingsRate / i.savingsTarget) });
  if (i.budgetsTotal > 0) parts.push({ id: 'budgets', label: 'Budgets', max: 25, score: 25 * clamp(1 - i.budgetsOver / i.budgetsTotal) });
  if (i.efMonths !== undefined && i.efTarget > 0) parts.push({ id: 'cushion', label: 'Cushion', max: 25, score: 25 * clamp(i.efMonths / i.efTarget) });
  if (i.cardUtilization !== undefined) parts.push({ id: 'cards', label: 'Cards', max: 20, score: 20 * clamp((0.9 - i.cardUtilization) / 0.8) });
  const max = parts.reduce((s, p) => s + p.max, 0);
  const score = max ? Math.round((parts.reduce((s, p) => s + p.score, 0) / max) * 100) : 0;
  return { score, label: score >= 70 ? 'Good' : score >= 45 ? 'Fair' : 'Needs work', parts };
}

/** Monday of the week that holds `iso` (UTC dates). */
const weekStartCache = new Map<string, string>();
export function weekStart(iso: string): string {
  let w = weekStartCache.get(iso);
  if (w === undefined) {
    const d = new Date(`${iso}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
    w = d.toISOString().slice(0, 10);
    if (weekStartCache.size > 50_000) weekStartCache.clear();
    weekStartCache.set(iso, w);
  }
  return w;
}
