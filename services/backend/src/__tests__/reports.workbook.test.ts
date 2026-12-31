import ExcelJS from 'exceljs';
import {describe, expect, it} from 'vite-plus/test';
import type {IReportDataset} from '../lib/reports/types';
import {buildWorkbookBuffer, sanitizeSpreadsheetText} from '../lib/reports/workbook';

const limits = {maxTransactions: 10_000, maxExecutions: 10_000, maxWorkbookBytes: 10 * 1024 * 1024};

function fixture(overrides: Partial<IReportDataset> = {}): IReportDataset {
  return {
    version: 1,
    periodKey: '2026-11',
    periodStart: '2026-11-01',
    periodEnd: '2026-11-30',
    language: 'en_US',
    currency: 'EUR',
    timeZone: 'Europe/Berlin',
    transactions: [
      {
        id: 'tx-1',
        processedAt: '2026-11-05T10:00:00.000Z',
        receiver: '=SUM(A1)',
        amount: -12.5,
        categoryId: 'cat-1',
        categoryName: 'Food',
        paymentMethodId: 'pm-1',
        paymentMethodName: 'Card',
        information: '+cmd',
        attachmentCount: 2,
      },
    ],
    recurringPayments: [
      {
        transactionId: 'tx-1',
        scheduledFor: '2026-11-02',
        executedAt: '2026-11-02T08:00:00.000Z',
        receiver: 'Rent',
        amount: -500,
        information: null,
        categoryId: 'cat-1',
        categoryName: 'Food',
        paymentMethodId: 'pm-1',
        paymentMethodName: 'Card',
        status: 'booked',
      },
      {
        transactionId: null,
        scheduledFor: '2026-11-03',
        executedAt: '2026-11-03T08:00:00.000Z',
        receiver: 'Gym',
        amount: -20,
        information: null,
        categoryId: null,
        categoryName: null,
        paymentMethodId: 'pm-2',
        paymentMethodName: null,
        status: 'transaction_deleted',
      },
      {
        transactionId: null,
        scheduledFor: '2026-11-04',
        executedAt: '2026-11-04T08:00:00.000Z',
        receiver: null,
        amount: null,
        information: null,
        categoryId: null,
        categoryName: null,
        paymentMethodId: null,
        paymentMethodName: null,
        status: 'legacy',
      },
    ],
    budgets: [
      {
        id: 'budget-1',
        name: 'Food',
        type: 'i',
        target: 100,
        actual: 25,
        remaining: 75,
        usedPercent: 25,
        overBudget: false,
        categoryIds: ['cat-1'],
      },
      {
        id: 'budget-2',
        name: 'Other',
        type: 'e',
        target: 10,
        actual: 20,
        remaining: -10,
        usedPercent: 200,
        overBudget: true,
        categoryIds: [],
      },
    ],
    categoryTotals: [
      {id: 'cat-1', name: 'Food', incomeTotal: 0, expenseTotal: 12.5, netTotal: -12.5, transactionCount: 1},
    ],
    paymentMethodTotals: [
      {id: 'pm-1', name: 'Card', incomeTotal: 0, expenseTotal: 12.5, netTotal: -12.5, transactionCount: 1},
    ],
    overview: {
      transactionCount: 1,
      incomeTotal: 0,
      expenseTotal: 12.5,
      netTotal: -12.5,
      executionCount: 3,
      executionTotal: -520,
      budgetCount: 2,
      budgetsOverTarget: 1,
    },
    ...overrides,
  };
}

describe('report workbook', () => {
  it('escapes formula-like text', () => {
    expect(sanitizeSpreadsheetText('=1+1')).toBe("'=1+1");
    expect(sanitizeSpreadsheetText(' +cmd')).toBe("' +cmd");
    expect(sanitizeSpreadsheetText('@foo')).toBe("'@foo");
    expect(sanitizeSpreadsheetText('-1')).toBe("'-1");
    expect(sanitizeSpreadsheetText('Plain')).toBe('Plain');
  });

  it('writes all sheets with numeric amounts, hidden transaction IDs and escaping', async () => {
    const buffer = await buildWorkbookBuffer(
      fixture(),
      '2026-12-25T02:00:00.000Z',
      limits,
      'https://app.example/settings/reports',
    );
    expect(buffer.length).toBeGreaterThan(1000);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer as never);
    expect(workbook.worksheets.map(sheet => sheet.name)).toEqual([
      'Overview',
      'Transactions',
      'Recurring payments',
      'Budgets',
      'Categories',
      'Payment methods',
      'Read me',
    ]);
    const transactions = workbook.getWorksheet('Transactions')!;
    expect(transactions.getRow(1).getCell(1).value).toBe('Date');
    expect(transactions.getRow(2).getCell(1).value).toBe('11/05/2026');
    expect(transactions.getRow(2).getCell(2).value).toBe('Expense');
    expect(transactions.getRow(2).getCell(3).value).toBe("'=SUM(A1)");
    expect(transactions.getRow(2).getCell(4).value).toBe(-12.5);
    expect(transactions.getRow(2).getCell(7).value).toBe("'+cmd");
    expect(transactions.getRow(2).getCell(8).value).toBe(2);
    expect(transactions.getColumn(9).hidden).toBe(true);
    expect(transactions.views[0]).toMatchObject({state: 'frozen', ySplit: 1});
    expect(transactions.autoFilter).toBeTruthy();

    const recurring = workbook.getWorksheet('Recurring payments')!;
    expect(recurring.getRow(2).getCell(9).value).toBe('Booked');
    expect(recurring.getRow(3).getCell(6).value).toBe('(deleted)');
    expect(recurring.getRow(3).getCell(7).value).toBe('(deleted) pm-2');
    expect(recurring.getRow(3).getCell(9).value).toBe('Transaction deleted');
    expect(recurring.getRow(4).getCell(9).value).toBe('Legacy record');

    const budgets = workbook.getWorksheet('Budgets')!;
    expect(budgets.getRow(2).getCell(2).value).toBe('Include');
    expect(budgets.getRow(3).getCell(2).value).toBe('Exclude');
    expect(budgets.getRow(2).getCell(6).numFmt).toBe('0.00"%"');
    expect(budgets.getRow(3).getCell(7).value).toBe('Over budget');

    const categories = workbook.getWorksheet('Categories')!;
    expect(categories.getRow(2).getCell(2).value).toBe(0);
    expect(categories.getRow(2).getCell(3).value).toBe(12.5);
    const methods = workbook.getWorksheet('Payment methods')!;
    expect(methods.getRow(2).getCell(1).value).toBe('Card');

    const overview = workbook.getWorksheet('Overview')!;
    expect(overview.getRow(2).getCell(2).value).toBe('11/01/2026 - 11/30/2026');
    expect(overview.getRow(7).getCell(2).value).toBe(1);
    expect(overview.getRow(8).getCell(2).value).toBe(0);

    const readMe = workbook.getWorksheet('Read me')!;
    expect(readMe.getRow(1).getCell(1).value).toBe('BudgetBuddy monthly report');
    expect(readMe.getRow(4).getCell(1).value).toBe('Manage report settings: https://app.example/settings/reports');
    expect(readMe.rowCount).toBeGreaterThanOrEqual(9);
  });

  it('localizes German sheet names and metadata', async () => {
    const buffer = await buildWorkbookBuffer(fixture({language: 'de_DE'}), '2026-12-25T02:00:00.000Z', limits);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer as never);
    expect(workbook.worksheets.map(sheet => sheet.name)).toEqual([
      'Übersicht',
      'Transaktionen',
      'Wiederkehrende Zahlungen',
      'Budgets',
      'Kategorien',
      'Zahlungsmethoden',
      'Anleitung',
    ]);
    expect(workbook.getWorksheet('Transaktionen')!.getRow(2).getCell(1).value).toBe('05.11.2026');
    expect(workbook.getWorksheet('Transaktionen')!.getRow(2).getCell(2).value).toBe('Ausgabe');
    expect(workbook.getWorksheet('Übersicht')!.getRow(2).getCell(2).value).toBe('01.11.2026 - 30.11.2026');
  });

  it('enforces row and workbook size limits', async () => {
    const dataset = fixture();
    await expect(
      buildWorkbookBuffer(dataset, '2026-12-25T02:00:00.000Z', {...limits, maxTransactions: 0}),
    ).rejects.toMatchObject({code: 'TRANSACTION_LIMIT_EXCEEDED'});
    await expect(
      buildWorkbookBuffer(dataset, '2026-12-25T02:00:00.000Z', {...limits, maxExecutions: 1}),
    ).rejects.toMatchObject({code: 'EXECUTION_LIMIT_EXCEEDED'});
    await expect(
      buildWorkbookBuffer(dataset, '2026-12-25T02:00:00.000Z', {...limits, maxWorkbookBytes: 1}),
    ).rejects.toMatchObject({code: 'WORKBOOK_SIZE_LIMIT_EXCEEDED'});
  });

  it('handles an empty report dataset', async () => {
    const buffer = await buildWorkbookBuffer(
      fixture({
        transactions: [],
        recurringPayments: [],
        budgets: [],
        categoryTotals: [],
        paymentMethodTotals: [],
        overview: {
          transactionCount: 0,
          incomeTotal: 0,
          expenseTotal: 0,
          netTotal: 0,
          executionCount: 0,
          executionTotal: 0,
          budgetCount: 0,
          budgetsOverTarget: 0,
        },
      }),
      '2026-12-25T02:00:00.000Z',
      limits,
    );
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer as never);
    expect(workbook.getWorksheet('Transactions')!.rowCount).toBe(1);
  });
});
