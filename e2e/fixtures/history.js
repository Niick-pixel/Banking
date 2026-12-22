// Ten years of fictional spending (about 15,000 movements), written straight into the database.
(async () => {
  const { db } = await import('/src/db/db.ts'); const { TransactionSchema } = await import('/src/domain/schemas.ts');
  const now = Date.now(); const rows = []; const cats = ['groc', 'food', 'subs', 'net'];
  let d = new Date('2017-01-01');
  for (let i = 0; i < 15000; i++) { d = new Date(d.getTime() + 2.1e7); const iso = d.toISOString().slice(0, 10); if (iso > '2026-12-20') break;
    rows.push(TransactionSchema.parse({ id: 'z' + i, kind: 'expense', date: iso, from: { accountId: i % 3 ? 'chk' : 'card' }, amount: 50000 + (i * 7919) % 2000000, categoryId: cats[i % 4], currency: 'CRC', tags: [], notes: '', description: 'SHOP ' + (i % 90), dateEstimated: false, createdAt: now, updatedAt: now })); }
  for (let y = 2017; y <= 2026; y++) for (let m = 1; m <= 12; m++) rows.push(TransactionSchema.parse({ id: `zi${y}${m}`, kind: 'income', date: `${y}-${String(m).padStart(2, '0')}-01`, to: { accountId: 'chk' }, amount: 120000000, categoryId: 'inc', currency: 'CRC', tags: [], notes: '', description: 'Salary', dateEstimated: false, createdAt: now, updatedAt: now }));
  await db.transactions.bulkPut(rows); return db.transactions.count();
})()
