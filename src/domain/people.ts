/**
 * People you owe (your girlfriend): one clear set of numbers per person, from the rule book.
 *
 *   owed       what you owe them: what you started owing + what they gave you since − what you paid back
 *              (transfers, their shares of purchases) − corrections
 *   setAside   money already put aside for them in their fund (still yours until you hand it over)
 *   stillToPay owed − setAside: what you still have to find
 */
import type { Debt, Pot, Transaction } from './schemas';
import { debtStatus, type AccountBalance } from './ledger';
import { isPersonDebt } from './rules';

export interface PersonSummary {
  debt: Debt;
  /** Short name: "Girlfriend" from "Girlfriend - iPhone + Macbook payoff". */
  name: string;
  owed: number;
  setAside: number;
  stillToPay: number;
  /** Paid back so far (principal: transfers + their shares of purchases). */
  paid: number;
  /** Their shares of shared purchases (part of `paid`). */
  shares: number;
  /** Money they gave you after the start (raised `owed`). */
  received: number;
}

export const personName = (d: Pick<Debt, 'creditor'>) => d.creditor.split(/\s[-–]\s/)[0]!.trim();

export function peopleSummary(debts: Debt[], txs: Transaction[], pots: Pot[], balances: Map<string, AccountBalance>): PersonSummary[] {
  return debts.filter((d) => isPersonDebt(d) && d.status !== 'paid').map((d) => {
    const s = debtStatus(d, txs);
    const fund = d.fundPotId ? pots.find((p) => p.id === d.fundPotId) : undefined;
    const setAside = fund ? Math.max(0, balances.get(fund.accountId)?.pots.get(fund.id) ?? 0) : 0;
    const owed = Math.max(0, s.balance);
    let shares = 0;
    for (const t of txs) if (t.kind === 'debt_payment' && t.debtId === d.id && t.tags.includes('split')) shares += t.amount - t.interestPortion;
    return { debt: d, name: personName(d), owed, setAside: Math.min(setAside, owed), stillToPay: Math.max(0, owed - setAside), paid: s.principalPaid, shares, received: s.drawn };
  });
}
