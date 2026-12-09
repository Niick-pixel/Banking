/** The budget category resale purchases go to: your first "Resale investment" category, else "Resale stock" is created once. */
import { saveCategory, newId } from '../db/repo';
import type { Category } from '../domain/schemas';

export async function ensureInvestmentCategory(categories: Category[], preferId?: string): Promise<Category> {
  const pick = categories.find((c) => c.id === preferId && c.group === 'Investment' && !c.archived) ?? categories.find((c) => c.group === 'Investment' && !c.archived);
  if (pick) return pick;
  const now = Date.now();
  return saveCategory({ id: newId(), name: 'Resale stock', group: 'Investment', discretionary: false, sortOrder: 1, archived: false, createdAt: now, updatedAt: now } as Category);
}
