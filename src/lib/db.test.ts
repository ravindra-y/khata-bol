// db.test.ts — Vitest suite for Dexie ledger operations
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  KhataDatabase,
  addPayment,
  addSale,
  exportCsv,
  getBalance,
  listCustomers,
  loadDemoData,
  oldestDue,
  todaySummary,
} from './db';

describe('db ledger', () => {
  let testDb: KhataDatabase;

  beforeEach(() => {
    testDb = new KhataDatabase(`khata-test-${Math.random().toString(36).slice(2)}`);
  });

  afterEach(async () => {
    await testDb.delete();
  });

  it('addSale updates balance and tracks oldestDue', async () => {
    const t1 = Date.now() - 5 * 86_400_000;
    const t2 = Date.now() - 2 * 86_400_000;

    await addSale({ customer: 'Ramesh', total: 340, paid: 100, credit: 240, note: 'daal', createdAt: t1 }, testDb);
    await addSale({ customer: 'Sunita', total: 500, paid: 0, credit: 500, note: null, createdAt: t2 }, testDb);

    expect(await getBalance('Ramesh', testDb)).toBe(240);
    expect(await getBalance('Sunita', testDb)).toBe(500);

    const list = await listCustomers(testDb);
    expect(list.map((c) => c.name)).toEqual(['Ramesh', 'Sunita']);

    const oldest = await oldestDue(testDb);
    expect(oldest?.name).toBe('Ramesh');
  });

  it('addPayment reduces balance and clears oldestDueAt when settled', async () => {
    await addSale({ customer: 'Mohan', total: 300, paid: 100, credit: 200 }, testDb);
    await addPayment({ customer: 'Mohan', amount: 150 }, testDb);
    expect(await getBalance('Mohan', testDb)).toBe(50);

    await addPayment({ customer: 'Mohan', amount: 50 }, testDb);
    expect(await getBalance('Mohan', testDb)).toBe(0);
    expect(await oldestDue(testDb)).toBeNull();
  });

  it('todaySummary aggregates only today transactions', async () => {
    const now = new Date(2026, 10, 29, 14, 0, 0).getTime();
    const yesterday = now - 86_400_000;

    await addSale({ customer: 'A', total: 500, paid: 200, credit: 300, createdAt: yesterday }, testDb);
    await addSale({ customer: 'B', total: 340, paid: 100, credit: 240, createdAt: now }, testDb);
    await addPayment({ customer: 'A', amount: 150, createdAt: now }, testDb);

    const sum = await todaySummary(now, testDb);
    expect(sum.sales).toBe(340);
    expect(sum.cashReceived).toBe(250);
    expect(sum.newCredit).toBe(240);
    expect(sum.count).toBe(2);
  });

  it('exportCsv formats header and rows cleanly', async () => {
    await addSale({ customer: 'Ramesh', total: 100, paid: 40, credit: 60, note: 'cheeni' }, testDb);
    const csv = await exportCsv(testDb);
    const lines = csv.split('\n');
    expect(lines[0]).toBe('id,date,customer,kind,total,paid,credit,note');
    expect(lines[1]).toContain('Ramesh,sale,100,40,60,cheeni');
  });

  it('loadDemoData seeds 5 customers including Devanagari and transactions over 30 days', async () => {
    const now = new Date(2026, 10, 29, 15, 0, 0).getTime();
    await loadDemoData(testDb, now);

    const customers = await listCustomers(testDb);
    expect(customers).toHaveLength(5);
    expect(customers.some((c) => c.name === 'सुनीता')).toBe(true);
    expect(customers[0].name).toBe('Sharma');

    const sum = await todaySummary(now, testDb);
    expect(sum.count).toBeGreaterThan(0);
  });
});
