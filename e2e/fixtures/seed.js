// Fictional sample data, seeded into the dev app's database through its own repo functions.
async () => {
  const r = await import('/src/db/repo.ts');
  const { TransactionSchema, ProductSchema } = await import('/src/domain/schemas.ts');
  const now = Date.now(), T = { createdAt: now, updatedAt: now };
  const c = (n) => n * 100;
  const cats = [['inc','Salary','Income'],['rent','House rent','Fixed'],['subs','Entertainment & Subscriptions','Fixed'],['net','Internet','Fixed'],['groc','Groceries','Living'],['food','Food / Dining out','Living'],['loan','Loan repayment','Debt Service'],['svm','Savings - Mine','Savings'],['svh','Savings - Hers','Savings'],['stock','Stock','Investment']];
  for (const [id, name, group] of cats) await r.saveCategory({ id, name, group, discretionary: false, sortOrder: 0, archived: false, ...T });
  const acc = (id, name, type, opening) => r.saveAccount({ id, name, institution: 'Bank', type, currency: 'CRC', openingBalance: c(opening), openingDate: '2026-09-01', isLiquid: type !== 'receivable', archived: false, ...T });
  await acc('chk', 'Everyday (checking)', 'checking', 900000); await acc('sav', 'Savings', 'savings', 0); await acc('card', 'Visa card', 'credit_card', 0); await acc('rec', 'Money I lent', 'receivable', 0);
  await r.savePot({ id: 'hers', accountId: 'sav', name: 'Her money', owner: 'hers', purpose: '', archived: false, ...T });
  await r.savePot({ id: 'mine', accountId: 'sav', name: 'My savings', owner: 'mine', purpose: '', archived: false, ...T });
  await r.saveDebt({ id: 'gf', creditor: 'Sam', kind: 'family', currency: 'CRC', originalAmount: c(494920), annualRateBps: 800, startDate: '2026-09-01', status: 'active', checklist: {}, notes: '', adjustments: [], fundPotId: 'hers', categoryId: 'loan', plannedMonthlyPayment: c(50000), ...T });
  let n = 0; const tx = (t) => r.saveTransaction(TransactionSchema.parse({ id: `s${++n}`, currency: 'CRC', tags: [], notes: '', description: '', dateEstimated: false, ...T, ...t }));
  for (const m of ['09','10','11','12']) {
    await tx({ kind: 'income', date: `2026-${m}-01`, to: { accountId: 'chk' }, amount: c(650000), categoryId: 'inc', description: 'Salary' });
    await tx({ kind: 'expense', date: `2026-${m}-02`, from: { accountId: 'chk' }, amount: c(250000), categoryId: 'rent', description: 'Rent' });
    await tx({ kind: 'expense', date: `2026-${m}-08`, from: { accountId: 'card' }, amount: c(5900), categoryId: 'subs', description: 'Spotify Premium' });
    await tx({ kind: 'expense', date: `2026-${m}-10`, from: { accountId: 'chk' }, amount: c(42000 + Number(m) * 900), categoryId: 'groc', description: 'Supermarket' });
    await tx({ kind: 'savings', direction: 'deposit', date: `2026-${m}-03`, from: { accountId: 'chk' }, to: { accountId: 'sav', potId: 'mine' }, amount: c(30000), categoryId: 'svm', description: 'Save' });
  }
  await tx({ kind: 'savings', direction: 'deposit', date: '2026-11-15', from: { accountId: 'chk' }, to: { accountId: 'sav', potId: 'hers' }, amount: c(90000), categoryId: 'svh', description: 'For Sam' });
  for (const [d, a] of [['2026-12-01', 40000], ['2026-12-05', 40000], ['2026-12-12', 20000]]) await tx({ kind: 'savings', direction: 'deposit', date: d, from: { accountId: 'chk' }, to: { accountId: 'sav', potId: 'hers' }, amount: c(a), categoryId: 'svh', description: 'For Sam' });
  await tx({ kind: 'debt_payment', date: '2026-12-14', from: { accountId: 'sav', potId: 'hers' }, amount: c(100000), debtId: 'gf', categoryId: 'loan', interestPortion: 0, description: 'Paid Sam' });
  await tx({ kind: 'debt_payment', date: '2026-10-14', from: { accountId: 'chk' }, amount: c(48637), debtId: 'gf', categoryId: 'loan', interestPortion: 0, description: 'Paid Sam' });
  await r.saveLending({ id: 'l1', person: 'Sam', description: 'Concert tickets', currency: 'CRC', lentOn: '2026-11-25', status: 'open', notes: '', ...T });
  await tx({ kind: 'transfer', date: '2026-11-25', from: { accountId: 'chk' }, to: { accountId: 'rec' }, amount: c(32080), lendingId: 'l1', tags: ['lending'], description: 'Lent to Sam' });
  await r.saveRecurring({ id: 'rr1', name: 'Internet', template: { kind: 'expense', description: 'Internet', from: { accountId: 'chk' }, amount: c(24900), categoryId: 'net' }, schedule: { type: 'monthly', day: 5 }, mode: 'remind', startDate: '2026-11-01', skipped: [], informational: false, active: true, ...T });
  const names = ['USB-C cable', 'Wireless mouse', 'Laptop stand', 'Phone case', 'Screen protector', 'Bluetooth speaker', 'Power bank 20000 mAh', 'Mechanical keyboard', 'HDMI adapter', 'Webcam 1080p', 'Earbuds', 'Smartwatch band', 'Ring light', 'Tripod', 'SD card 128 GB', 'Desk mat', 'Cable organizer', 'Car charger', 'Wall charger 65 W', 'Gaming headset', 'Mouse pad XL', 'Laptop sleeve 14"', 'Monitor arm', 'LED strip 5 m', 'Smart plug', 'Router Wi-Fi 6', 'Hub 7 ports', 'Microphone USB', 'Phone holder', 'Stylus pen'];
  for (let i = 0; i < names.length; i++) {
    const cost = 2000 + i * 650;
    await r.saveProduct(ProductSchema.parse({ id: `p${i}`, code: `A${String(i + 1).padStart(3, '0')}`, name: names[i], category: i % 3 === 0 ? 'Tecnologia' : i % 3 === 1 ? 'Technology' : 'Accessories', unitCost: c(cost), shipping: c(400), price: c(Math.round(cost * 1.7 / 100) * 100), stockIn: (i * 7) % 9, notes: i % 4 === 0 ? 'Bought in the December batch from the usual supplier' : '', ...(i === 2 ? { marginMin: 0.4, marginMax: 0.6 } : {}), ...T }));
  }
  // Phase 3 fixtures (fictional): an investment account fed monthly, budgets with rollover, a bank loan, a card rate.
  await acc('inv', 'Index fund', 'investment', 1500000);
  for (const m of ['09','10','11','12']) await tx({ kind: 'transfer', date: `2026-${m}-03`, from: { accountId: 'chk' }, to: { accountId: 'inv' }, amount: c(60000), description: 'Monthly investing' });
  await r.saveBudget('groc', '*', c(60000)); await r.saveBudget('food', '*', c(40000)); await r.saveBudget('subs', '*', c(6000));
  await r.setRollover('groc', true);
  await r.saveDebt({ id: 'car', creditor: 'Car loan', kind: 'bank', currency: 'CRC', originalAmount: c(3200000), annualRateBps: 1150, startDate: '2026-09-01', status: 'active', checklist: {}, notes: '', adjustments: [], plannedMonthlyPayment: c(95000), ...T });
  await tx({ kind: 'expense', date: '2026-12-10', from: { accountId: 'card' }, amount: c(180000), categoryId: 'food', description: 'Holiday dinner' });
  return 'ok';
}
