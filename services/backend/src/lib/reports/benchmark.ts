import {buildWorkbookBuffer} from './workbook';
import type {IReportDataset} from './types';

export interface IReportBenchmarkOptions {
  users: number;
  transactionsPerUser: number;
  limits?: {maxTransactions: number; maxExecutions: number; maxWorkbookBytes: number};
}

export interface IReportBenchmarkResult {
  reports: number;
  totalRows: number;
  durationMs: number;
  peakRssBytes: number;
  maxWorkbookBytes: number;
  averageWorkbookBytes: number;
}

const defaultLimits = {maxTransactions: 100_000, maxExecutions: 100_000, maxWorkbookBytes: 50 * 1024 * 1024};

/** Builds deterministic synthetic data for report load validation without real user data. */
export function createSyntheticReportDataset(
  index: number,
  transactionCount: number,
  periodKey = '2026-11',
): IReportDataset {
  const transactions = Array.from({length: transactionCount}, (_, item) => ({
    id: `00000000-0000-4000-8000-${String(index * 100_000 + item).padStart(12, '0')}`,
    processedAt: `2026-11-${String((item % 28) + 1).padStart(2, '0')}T10:00:00.000Z`,
    receiver: `Receiver ${item % 50}`,
    amount: item % 3 === 0 ? 1000 + item : -(5 + (item % 200) / 10),
    categoryId: `cat-${item % 10}`,
    categoryName: `Category ${item % 10}`,
    paymentMethodId: `pm-${item % 5}`,
    paymentMethodName: `Method ${item % 5}`,
    information: item % 4 === 0 ? `Information ${item}` : null,
    attachmentCount: item % 7 === 0 ? 2 : 0,
  }));
  const incomeTotal = transactions
    .filter(transaction => transaction.amount > 0)
    .reduce((sum, transaction) => sum + transaction.amount, 0);
  const expenseTotal = transactions
    .filter(transaction => transaction.amount < 0)
    .reduce((sum, transaction) => sum + Math.abs(transaction.amount), 0);
  const groups = (
    key: 'categoryId' | 'paymentMethodId',
    idPrefix: string,
    namePrefix: string,
    count: number,
  ) =>
    Array.from({length: count}, (_, groupIndex) => {
      const id = `${idPrefix}-${groupIndex}`;
      const items = transactions.filter(transaction => transaction[key] === id);
      const income = items.filter(item => item.amount > 0).reduce((sum, item) => sum + item.amount, 0);
      const expense = items.filter(item => item.amount < 0).reduce((sum, item) => sum + Math.abs(item.amount), 0);
      return {
        id,
        name: `${namePrefix} ${groupIndex}`,
        incomeTotal: income,
        expenseTotal: expense,
        netTotal: income - expense,
        transactionCount: items.length,
      };
    });
  return {
    version: 1,
    periodKey,
    periodStart: '2026-11-01',
    periodEnd: '2026-11-30',
    language: index % 2 === 0 ? 'en_US' : 'de_DE',
    currency: 'EUR',
    timeZone: 'Europe/Berlin',
    transactions,
    recurringPayments: [],
    budgets: [],
    categoryTotals: groups('categoryId', 'cat', 'Category', 10),
    paymentMethodTotals: groups('paymentMethodId', 'pm', 'Method', 5),
    overview: {
      transactionCount: transactions.length,
      incomeTotal,
      expenseTotal,
      netTotal: incomeTotal - expenseTotal,
      executionCount: 0,
      executionTotal: 0,
      budgetCount: 0,
      budgetsOverTarget: 0,
    },
  };
}

/** Runs a synthetic benchmark for workbook generation and records bounded resource metrics. */
export async function runReportBenchmark(options: IReportBenchmarkOptions): Promise<IReportBenchmarkResult> {
  const limits = options.limits ?? defaultLimits;
  const started = performance.now();
  let peakRssBytes = 0;
  let maxWorkbookBytes = 0;
  let totalWorkbookBytes = 0;
  let totalRows = 0;

  for (let index = 0; index < options.users; index += 1) {
    const dataset = createSyntheticReportDataset(index, options.transactionsPerUser);
    const workbook = await buildWorkbookBuffer(dataset, '2026-12-25T02:00:00.000Z', limits);
    maxWorkbookBytes = Math.max(maxWorkbookBytes, workbook.length);
    totalWorkbookBytes += workbook.length;
    totalRows += dataset.transactions.length;
    peakRssBytes = Math.max(peakRssBytes, process.memoryUsage().rss);
  }

  return {
    reports: options.users,
    totalRows,
    durationMs: Math.round(performance.now() - started),
    peakRssBytes,
    maxWorkbookBytes,
    averageWorkbookBytes: options.users === 0 ? 0 : Math.round(totalWorkbookBytes / options.users),
  };
}

if (require.main === module) {
  const users = Number(process.env.REPORT_BENCHMARK_USERS ?? 10);
  const transactionsPerUser = Number(process.env.REPORT_BENCHMARK_TRANSACTIONS ?? 1000);
  void runReportBenchmark({users, transactionsPerUser}).then(result => {
    console.log(JSON.stringify(result));
  });
}
