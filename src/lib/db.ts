// db.ts — Dexie (IndexedDB) ledger store for Khata Bol
import Dexie, { type Table } from 'dexie';

export interface Customer {
  id?: number;
  name: string;
  balance: number;
  oldestDueAt: number | null;
  updatedAt: number;
}

export interface LedgerTransaction {
  id?: number;
  customerId: number | null;
  customerName: string | null;
  kind: 'sale' | 'payment';
  total: number;
  paid: number;
  credit: number;
  note: string | null;
  createdAt: number;
}

export interface TodaySummary {
  sales: number;
  cashReceived: number;
  newCredit: number;
  count: number;
}

export class KhataDatabase extends Dexie {
  customers!: Table<Customer, number>;
  transactions!: Table<LedgerTransaction, number>;

  constructor(name = 'khata-bol-db') {
    super(name);
    this.version(1).stores({
      customers: '++id, &name, balance, oldestDueAt, updatedAt',
      transactions: '++id, customerId, kind, createdAt',
    });
  }
}

export const db = new KhataDatabase();

async function findCustomerByName(
  database: KhataDatabase,
  rawName: string,
): Promise<Customer | undefined> {
  const target = rawName.trim().toLowerCase();
  if (!target) return undefined;
  const all = await database.customers.toArray();
  return all.find((c) => c.name.trim().toLowerCase() === target);
}

export interface AddSaleInput {
  customer: string | null;
  total: number;
  paid: number;
  credit: number;
  note?: string | null;
  createdAt?: number;
}

export interface MutationResult {
  customer: Customer | null;
  transactionId: number;
  newBalance: number;
}

export async function addSale(
  input: AddSaleInput,
  database: KhataDatabase = db,
): Promise<MutationResult> {
  const now = input.createdAt ?? Date.now();
  const cleanName = input.customer?.trim() || null;

  return database.transaction('rw', database.customers, database.transactions, async () => {
    let customerRecord: Customer | null = null;

    if (cleanName) {
      const existing = await findCustomerByName(database, cleanName);
      if (existing && existing.id !== undefined) {
        const nextBalance = Math.max(0, existing.balance + input.credit);
        const nextOldest =
          nextBalance > 0
            ? existing.oldestDueAt ?? (input.credit > 0 ? now : null)
            : null;
        await database.customers.update(existing.id, {
          balance: nextBalance,
          oldestDueAt: nextOldest,
          updatedAt: now,
        });
        customerRecord = {
          ...existing,
          balance: nextBalance,
          oldestDueAt: nextOldest,
          updatedAt: now,
        };
      } else {
        const nextBalance = Math.max(0, input.credit);
        const newCustomer: Customer = {
          name: cleanName,
          balance: nextBalance,
          oldestDueAt: nextBalance > 0 ? now : null,
          updatedAt: now,
        };
        const id = await database.customers.add(newCustomer);
        customerRecord = { ...newCustomer, id };
      }
    }

    const tx: LedgerTransaction = {
      customerId: customerRecord?.id ?? null,
      customerName: customerRecord?.name ?? cleanName,
      kind: 'sale',
      total: input.total,
      paid: input.paid,
      credit: input.credit,
      note: input.note ?? null,
      createdAt: now,
    };

    const transactionId = await database.transactions.add(tx);
    return {
      customer: customerRecord,
      transactionId,
      newBalance: customerRecord?.balance ?? 0,
    };
  });
}

export interface AddPaymentInput {
  customer: string | null;
  amount: number;
  note?: string | null;
  createdAt?: number;
}

export async function addPayment(
  input: AddPaymentInput,
  database: KhataDatabase = db,
): Promise<MutationResult> {
  const now = input.createdAt ?? Date.now();
  const cleanName = input.customer?.trim() || null;

  return database.transaction('rw', database.customers, database.transactions, async () => {
    let customerRecord: Customer | null = null;

    if (cleanName) {
      const existing = await findCustomerByName(database, cleanName);
      if (existing && existing.id !== undefined) {
        const nextBalance = Math.max(0, existing.balance - input.amount);
        const nextOldest = nextBalance > 0 ? existing.oldestDueAt : null;
        await database.customers.update(existing.id, {
          balance: nextBalance,
          oldestDueAt: nextOldest,
          updatedAt: now,
        });
        customerRecord = {
          ...existing,
          balance: nextBalance,
          oldestDueAt: nextOldest,
          updatedAt: now,
        };
      } else {
        const newCustomer: Customer = {
          name: cleanName,
          balance: 0,
          oldestDueAt: null,
          updatedAt: now,
        };
        const id = await database.customers.add(newCustomer);
        customerRecord = { ...newCustomer, id };
      }
    }

    const tx: LedgerTransaction = {
      customerId: customerRecord?.id ?? null,
      customerName: customerRecord?.name ?? cleanName,
      kind: 'payment',
      total: 0,
      paid: input.amount,
      credit: 0,
      note: input.note ?? null,
      createdAt: now,
    };

    const transactionId = await database.transactions.add(tx);
    return {
      customer: customerRecord,
      transactionId,
      newBalance: customerRecord?.balance ?? 0,
    };
  });
}

export async function getBalance(
  customerName: string,
  database: KhataDatabase = db,
): Promise<number> {
  const existing = await findCustomerByName(database, customerName);
  return existing?.balance ?? 0;
}

export async function listCustomers(
  database: KhataDatabase = db,
): Promise<Customer[]> {
  const all = await database.customers.toArray();
  return all.sort((a, b) => {
    const aHasDue = a.balance > 0 && a.oldestDueAt !== null;
    const bHasDue = b.balance > 0 && b.oldestDueAt !== null;

    if (aHasDue && bHasDue) {
      return (a.oldestDueAt as number) - (b.oldestDueAt as number);
    }
    if (aHasDue) return -1;
    if (bHasDue) return 1;
    if (a.balance !== b.balance) return b.balance - a.balance;
    return b.updatedAt - a.updatedAt;
  });
}

export async function oldestDue(
  database: KhataDatabase = db,
): Promise<Customer | null> {
  const sorted = await listCustomers(database);
  return sorted.find((c) => c.balance > 0) ?? null;
}

export async function todaySummary(
  nowTs: number = Date.now(),
  database: KhataDatabase = db,
): Promise<TodaySummary> {
  const d = new Date(nowTs);
  const start = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const end = start + 24 * 60 * 60 * 1000;

  const txs = await database.transactions
    .where('createdAt')
    .between(start, end, true, false)
    .toArray();

  let sales = 0;
  let cashReceived = 0;
  let newCredit = 0;

  for (const tx of txs) {
    if (tx.kind === 'sale') {
      sales += tx.total;
      newCredit += tx.credit;
    }
    cashReceived += tx.paid;
  }

  return {
    sales,
    cashReceived,
    newCredit,
    count: txs.length,
  };
}

function escapeCsvCell(value: string | number | null): string {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export async function exportCsv(database: KhataDatabase = db): Promise<string> {
  const txs = await database.transactions.orderBy('createdAt').toArray();
  const header = 'id,date,customer,kind,total,paid,credit,note';
  const rows = txs.map((tx) =>
    [
      escapeCsvCell(tx.id ?? ''),
      escapeCsvCell(new Date(tx.createdAt).toISOString()),
      escapeCsvCell(tx.customerName ?? 'Cash'),
      escapeCsvCell(tx.kind),
      escapeCsvCell(tx.total),
      escapeCsvCell(tx.paid),
      escapeCsvCell(tx.credit),
      escapeCsvCell(tx.note),
    ].join(','),
  );
  return [header, ...rows].join('\n');
}

export async function loadDemoData(
  database: KhataDatabase = db,
  nowTs: number = Date.now(),
): Promise<void> {
  const DAY = 24 * 60 * 60 * 1000;

  await database.transaction('rw', database.customers, database.transactions, async () => {
    await database.transactions.clear();
    await database.customers.clear();

    const demoEntries: Array<{
      name: string;
      events: Array<
        | { kind: 'sale'; total: number; paid: number; credit: number; note: string | null; daysAgo: number }
        | { kind: 'payment'; amount: number; note: string | null; daysAgo: number }
      >;
    }> = [
      {
        name: 'Sharma',
        events: [
          { kind: 'sale', total: 850, paid: 250, credit: 600, note: 'atta', daysAgo: 29 },
          { kind: 'sale', total: 600, paid: 0, credit: 600, note: 'tel', daysAgo: 12 },
        ],
      },
      {
        name: 'Ramesh',
        events: [
          { kind: 'sale', total: 540, paid: 200, credit: 340, note: 'daal', daysAgo: 22 },
          { kind: 'payment', amount: 100, note: null, daysAgo: 10 },
          { kind: 'sale', total: 300, paid: 100, credit: 200, note: 'cheeni', daysAgo: 0 },
        ],
      },
      {
        name: 'सुनीता',
        events: [
          { kind: 'sale', total: 750, paid: 100, credit: 650, note: 'चावल', daysAgo: 17 },
          { kind: 'payment', amount: 200, note: null, daysAgo: 5 },
        ],
      },
      {
        name: 'मोहन',
        events: [
          { kind: 'sale', total: 450, paid: 200, credit: 250, note: 'चाय', daysAgo: 7 },
        ],
      },
      {
        name: 'Priya',
        events: [
          { kind: 'sale', total: 320, paid: 120, credit: 200, note: 'sabzi', daysAgo: 14 },
          { kind: 'payment', amount: 200, note: null, daysAgo: 3 },
          { kind: 'sale', total: 150, paid: 150, credit: 0, note: 'cheeni', daysAgo: 0 },
        ],
      },
    ];

    for (const entry of demoEntries) {
      let balance = 0;
      let oldest: number | null = null;
      let updatedAt = nowTs;

      const sortedEvents = [...entry.events].sort((a, b) => b.daysAgo - a.daysAgo);
      const customerId = await database.customers.add({
        name: entry.name,
        balance: 0,
        oldestDueAt: null,
        updatedAt: nowTs,
      });

      for (const ev of sortedEvents) {
        const ts = nowTs - ev.daysAgo * DAY;
        updatedAt = ts;
        if (ev.kind === 'sale') {
          balance = Math.max(0, balance + ev.credit);
          if (balance > 0 && oldest === null) oldest = ts;
          await database.transactions.add({
            customerId,
            customerName: entry.name,
            kind: 'sale',
            total: ev.total,
            paid: ev.paid,
            credit: ev.credit,
            note: ev.note,
            createdAt: ts,
          });
        } else {
          balance = Math.max(0, balance - ev.amount);
          if (balance === 0) oldest = null;
          await database.transactions.add({
            customerId,
            customerName: entry.name,
            kind: 'payment',
            total: 0,
            paid: ev.amount,
            credit: 0,
            note: ev.note,
            createdAt: ts,
          });
        }
      }

      await database.customers.update(customerId, {
        balance,
        oldestDueAt: oldest,
        updatedAt,
      });
    }
  });
}
