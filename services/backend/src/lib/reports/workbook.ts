import ExcelJS from 'exceljs';
import type {IReportDataset, IReportLimits, IReportRecurringPayment} from './types';
import {ReportError} from './types';

interface IWorkbookLabels {
  overview: string;
  transactions: string;
  recurringPayments: string;
  budgets: string;
  categories: string;
  paymentMethods: string;
  readMe: string;
  reportTitle: string;
  period: string;
  generatedAt: string;
  timeZone: string;
  currency: string;
  language: string;
  transactionCount: string;
  incomeTotal: string;
  expenseTotal: string;
  netTotal: string;
  executionCount: string;
  executionTotal: string;
  budgetCount: string;
  budgetsOverTarget: string;
  legend: string;
  legendValue: string;
  date: string;
  type: string;
  receiver: string;
  amount: string;
  category: string;
  paymentMethod: string;
  information: string;
  attachments: string;
  transactionId: string;
  income: string;
  expense: string;
  scheduledFor: string;
  executedAt: string;
  status: string;
  booked: string;
  transactionDeleted: string;
  legacyRecord: string;
  deleted: string;
  name: string;
  budgetType: string;
  include: string;
  exclude: string;
  target: string;
  actual: string;
  remaining: string;
  usedPercent: string;
  budgetStatus: string;
  withinBudget: string;
  overBudget: string;
  expenseTotalGroup: string;
  netTotalGroup: string;
  transactionCountGroup: string;
  readMeLines: string[];
  settingsLink: string;
  currencyFormat: string;
  dateFormat: string;
}

const LABELS_EN: IWorkbookLabels = {
  overview: 'Overview',
  transactions: 'Transactions',
  recurringPayments: 'Recurring payments',
  budgets: 'Budgets',
  categories: 'Categories',
  paymentMethods: 'Payment methods',
  readMe: 'Read me',
  reportTitle: 'BudgetBuddy monthly report',
  period: 'Period',
  generatedAt: 'Generated at',
  timeZone: 'Time zone',
  currency: 'Currency',
  language: 'Language',
  transactionCount: 'Transaction count',
  incomeTotal: 'Income total',
  expenseTotal: 'Expense total',
  netTotal: 'Net total',
  executionCount: 'Executed recurring payments',
  executionTotal: 'Executed recurring payments total',
  budgetCount: 'Budget count',
  budgetsOverTarget: 'Budgets over target',
  legend: 'Legend',
  legendValue: 'Positive amounts are income, negative amounts are expenses.',
  date: 'Date',
  type: 'Type',
  receiver: 'Receiver',
  amount: 'Amount',
  category: 'Category',
  paymentMethod: 'Payment method',
  information: 'Information',
  attachments: 'Attachments',
  transactionId: 'Transaction ID',
  income: 'Income',
  expense: 'Expense',
  scheduledFor: 'Scheduled for',
  executedAt: 'Executed at',
  status: 'Status',
  booked: 'Booked',
  transactionDeleted: 'Transaction deleted',
  legacyRecord: 'Legacy record',
  deleted: '(deleted)',
  name: 'Name',
  budgetType: 'Type',
  include: 'Include',
  exclude: 'Exclude',
  target: 'Target',
  actual: 'Actual',
  remaining: 'Remaining',
  usedPercent: 'Used %',
  budgetStatus: 'Status',
  withinBudget: 'Within budget',
  overBudget: 'Over budget',
  expenseTotalGroup: 'Expense total',
  netTotalGroup: 'Net total',
  transactionCountGroup: 'Transaction count',
  settingsLink: 'Manage report settings',
  readMeLines: [
    'This workbook is a monthly BudgetBuddy report for the last completed calendar month.',
    'Income is defined as transactions with a positive amount. Expenses are transactions with a negative amount.',
    'Recurring-payment rows reflect automatic executions in the period.',
    'Attachment files and signed URLs are not included in this report.',
    'You can manage or disable report emails in the BudgetBuddy web app under Settings > Reports.',
  ],
  currencyFormat: '',
  dateFormat: '',
};

const LABELS_DE: IWorkbookLabels = {
  ...LABELS_EN,
  overview: 'Übersicht',
  transactions: 'Transaktionen',
  recurringPayments: 'Wiederkehrende Zahlungen',
  budgets: 'Budgets',
  categories: 'Kategorien',
  paymentMethods: 'Zahlungsmethoden',
  readMe: 'Anleitung',
  reportTitle: 'BudgetBuddy Monatsbericht',
  period: 'Zeitraum',
  generatedAt: 'Erstellt am',
  timeZone: 'Zeitzone',
  currency: 'Währung',
  language: 'Sprache',
  transactionCount: 'Anzahl Transaktionen',
  incomeTotal: 'Summe Einnahmen',
  expenseTotal: 'Summe Ausgaben',
  netTotal: 'Summe Saldo',
  executionCount: 'Ausgeführte wiederkehrende Zahlungen',
  executionTotal: 'Summe ausgeführte wiederkehrende Zahlungen',
  budgetCount: 'Anzahl Budgets',
  budgetsOverTarget: 'Budgets über Ziel',
  legend: 'Legende',
  legendValue: 'Positive Beträge sind Einnahmen, negative Beträge sind Ausgaben.',
  date: 'Datum',
  type: 'Typ',
  receiver: 'Empfänger',
  amount: 'Betrag',
  category: 'Kategorie',
  paymentMethod: 'Zahlungsmethode',
  information: 'Information',
  attachments: 'Anhänge',
  transactionId: 'Transaktions-ID',
  income: 'Einnahme',
  expense: 'Ausgabe',
  scheduledFor: 'Geplant für',
  executedAt: 'Ausgeführt am',
  status: 'Status',
  booked: 'Gebucht',
  transactionDeleted: 'Transaktion gelöscht',
  legacyRecord: 'Altbestand',
  deleted: '(gelöscht)',
  name: 'Name',
  budgetType: 'Typ',
  include: 'Einschließen',
  exclude: 'Ausschließen',
  target: 'Ziel',
  actual: 'Ist',
  remaining: 'Verbleibend',
  usedPercent: 'Verwendet %',
  budgetStatus: 'Status',
  withinBudget: 'Im Budget',
  overBudget: 'Über Budget',
  expenseTotalGroup: 'Summe Ausgaben',
  netTotalGroup: 'Summe Saldo',
  transactionCountGroup: 'Anzahl Transaktionen',
  settingsLink: 'Berichtseinstellungen verwalten',
  readMeLines: [
    'Diese Arbeitsmappe ist ein monatlicher BudgetBuddy-Bericht für den letzten vollständigen Kalendermonat.',
    'Einnahmen sind Transaktionen mit positivem Betrag. Ausgaben sind Transaktionen mit negativem Betrag.',
    'Zeilen wiederkehrender Zahlungen zeigen automatische Ausführungen im Zeitraum.',
    'Anhangsdateien und signierte URLs sind nicht enthalten.',
    'E-Mail-Berichte kannst du in der BudgetBuddy Web-App unter Einstellungen > Berichte verwalten oder deaktivieren.',
  ],
};

const formulaPrefix = /^[\t\r\n ]*[=+\-@]/;

/** Prevents spreadsheet applications from executing text cells as formulas. */
export function sanitizeSpreadsheetText(value: string): string {
  return formulaPrefix.test(value) ? `'${value}` : value;
}

function textCell(value: string | null | undefined): string {
  return value === null || value === undefined ? '' : sanitizeSpreadsheetText(value);
}

function labelsFor(language: string): IWorkbookLabels {
  return language === 'de_DE' ? LABELS_DE : LABELS_EN;
}

function localeFor(language: string): string {
  return language === 'de_DE' ? 'de-DE' : 'en-US';
}

function formatDate(value: string, language: string, timeZone: string, includeTime = false): string {
  return new Intl.DateTimeFormat(localeFor(language), {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    ...(includeTime ? {hour: '2-digit', minute: '2-digit'} : {}),
  }).format(new Date(value));
}

function formatDateOnly(value: string, language: string): string {
  return formatDate(`${value}T12:00:00.000Z`, language, 'UTC');
}

function styleHeader(sheet: ExcelJS.Worksheet, columnCount: number): void {
  const row = sheet.getRow(1);
  row.font = {bold: true, color: {argb: 'FFFFFFFF'}};
  row.fill = {type: 'pattern', pattern: 'solid', fgColor: {argb: 'FF1F4E78'}};
  row.alignment = {vertical: 'middle', wrapText: true};
  sheet.views = [{state: 'frozen', ySplit: 1}];
  sheet.autoFilter = {
    from: {row: 1, column: 1},
    to: {row: 1, column: columnCount},
  };
}

function styleMoneyColumn(sheet: ExcelJS.Worksheet, column: number, rowCount: number, format: string): void {
  for (let row = 2; row <= rowCount; row += 1) {
    sheet.getCell(row, column).numFmt = format;
  }
}

function addTableSheet(
  workbook: ExcelJS.Workbook,
  name: string,
  columns: Array<{header: string; key: string; width: number; wrap?: boolean}>,
  rows: Array<Record<string, unknown>>,
): ExcelJS.Worksheet {
  const sheet = workbook.addWorksheet(name);
  sheet.columns = columns;
  for (const row of rows) sheet.addRow(row);
  styleHeader(sheet, columns.length);
  columns.forEach((column, index) => {
    const sheetColumn = sheet.getColumn(index + 1);
    sheetColumn.width = column.width;
    if (column.wrap) sheetColumn.alignment = {wrapText: true, vertical: 'top'};
  });
  return sheet;
}

function budgetRecurringLabel(
  labels: IWorkbookLabels,
  name: string | null,
  id: string | null,
): string {
  if (name) return name;
  return id ? `${labels.deleted} ${id}` : labels.deleted;
}

function recurringStatusLabel(labels: IWorkbookLabels, status: IReportRecurringPayment['status']): string {
  if (status === 'booked') return labels.booked;
  if (status === 'transaction_deleted') return labels.transactionDeleted;
  return labels.legacyRecord;
}

/** Generates the localized Excel workbook and enforces the configured size limit. */
export async function buildWorkbookBuffer(
  dataset: IReportDataset,
  generatedAt: string,
  limits: IReportLimits,
  settingsUrl = 'https://app.budget-buddy.de/settings/reports',
): Promise<Buffer> {
  if (dataset.transactions.length > limits.maxTransactions) {
    throw new ReportError('TRANSACTION_LIMIT_EXCEEDED');
  }
  if (dataset.recurringPayments.length > limits.maxExecutions) {
    throw new ReportError('EXECUTION_LIMIT_EXCEEDED');
  }
  const labels = labelsFor(dataset.language);
  const moneyFormat = `#,##0.00 "${dataset.currency.replaceAll('"', '')}"`;
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'BudgetBuddy';

  const overview = workbook.addWorksheet(labels.overview);
  overview.columns = [
    {key: 'label', width: 42},
    {key: 'value', width: 44},
  ];
  overview.addRow([labels.reportTitle, '']);
  overview.addRow([labels.period, `${formatDateOnly(dataset.periodStart, dataset.language)} - ${formatDateOnly(dataset.periodEnd, dataset.language)}`]);
  overview.addRow([labels.generatedAt, formatDate(generatedAt, dataset.language, dataset.timeZone, true)]);
  overview.addRow([labels.timeZone, textCell(dataset.timeZone)]);
  overview.addRow([labels.currency, textCell(dataset.currency)]);
  overview.addRow([labels.language, textCell(dataset.language)]);
  overview.addRow([labels.transactionCount, dataset.overview.transactionCount]);
  overview.addRow([labels.incomeTotal, dataset.overview.incomeTotal]);
  overview.addRow([labels.expenseTotal, dataset.overview.expenseTotal]);
  overview.addRow([labels.netTotal, dataset.overview.netTotal]);
  overview.addRow([labels.executionCount, dataset.overview.executionCount]);
  overview.addRow([labels.executionTotal, dataset.overview.executionTotal]);
  overview.addRow([labels.budgetCount, dataset.overview.budgetCount]);
  overview.addRow([labels.budgetsOverTarget, dataset.overview.budgetsOverTarget]);
  overview.addRow([labels.legend, labels.legendValue]);
  overview.getRow(1).font = {bold: true};
  for (let row = 1; row <= overview.rowCount; row += 1) {
    overview.getCell(row, 1).font = {bold: true};
  }
  for (const row of [8, 9, 10, 12]) overview.getCell(row, 2).numFmt = moneyFormat;
  overview.getColumn(2).alignment = {wrapText: true, vertical: 'top'};

  const transactionSheet = addTableSheet(
    workbook,
    labels.transactions,
    [
      {header: labels.date, key: 'date', width: 14},
      {header: labels.type, key: 'type', width: 12},
      {header: labels.receiver, key: 'receiver', width: 28},
      {header: labels.amount, key: 'amount', width: 16},
      {header: labels.category, key: 'category', width: 22},
      {header: labels.paymentMethod, key: 'paymentMethod', width: 22},
      {header: labels.information, key: 'information', width: 42, wrap: true},
      {header: labels.attachments, key: 'attachments', width: 14},
      {header: labels.transactionId, key: 'transactionId', width: 38},
    ],
    dataset.transactions.map(transaction => ({
      date: formatDate(transaction.processedAt, dataset.language, dataset.timeZone),
      type: transaction.amount >= 0 ? labels.income : labels.expense,
      receiver: textCell(transaction.receiver),
      amount: transaction.amount,
      category: textCell(transaction.categoryName),
      paymentMethod: textCell(transaction.paymentMethodName),
      information: textCell(transaction.information),
      attachments: transaction.attachmentCount,
      transactionId: textCell(transaction.id),
    })),
  );
  styleMoneyColumn(transactionSheet, 4, transactionSheet.rowCount, moneyFormat);
  transactionSheet.getColumn(9).hidden = true;

  const recurringSheet = addTableSheet(
    workbook,
    labels.recurringPayments,
    [
      {header: labels.scheduledFor, key: 'scheduledFor', width: 14},
      {header: labels.executedAt, key: 'executedAt', width: 22},
      {header: labels.receiver, key: 'receiver', width: 28},
      {header: labels.amount, key: 'amount', width: 16},
      {header: labels.information, key: 'information', width: 42, wrap: true},
      {header: labels.category, key: 'category', width: 26},
      {header: labels.paymentMethod, key: 'paymentMethod', width: 26},
      {header: labels.transactionId, key: 'transactionId', width: 38},
      {header: labels.status, key: 'status', width: 24},
    ],
    dataset.recurringPayments.map(execution => ({
      scheduledFor: formatDateOnly(execution.scheduledFor, dataset.language),
      executedAt: formatDate(execution.executedAt, dataset.language, dataset.timeZone, true),
      receiver: textCell(execution.receiver),
      amount: execution.amount ?? '',
      information: textCell(execution.information),
      category: textCell(budgetRecurringLabel(labels, execution.categoryName, execution.categoryId)),
      paymentMethod: textCell(
        budgetRecurringLabel(labels, execution.paymentMethodName, execution.paymentMethodId),
      ),
      transactionId: textCell(execution.transactionId),
      status: recurringStatusLabel(labels, execution.status),
    })),
  );
  styleMoneyColumn(recurringSheet, 4, recurringSheet.rowCount, moneyFormat);

  const budgetSheet = addTableSheet(
    workbook,
    labels.budgets,
    [
      {header: labels.name, key: 'name', width: 28},
      {header: labels.budgetType, key: 'type', width: 14},
      {header: labels.target, key: 'target', width: 16},
      {header: labels.actual, key: 'actual', width: 16},
      {header: labels.remaining, key: 'remaining', width: 16},
      {header: labels.usedPercent, key: 'usedPercent', width: 14},
      {header: labels.budgetStatus, key: 'status', width: 20},
    ],
    dataset.budgets.map(budget => ({
      name: textCell(budget.name),
      type: budget.type === 'i' ? labels.include : labels.exclude,
      target: budget.target,
      actual: budget.actual,
      remaining: budget.remaining,
      usedPercent: budget.usedPercent,
      status: budget.overBudget ? labels.overBudget : labels.withinBudget,
    })),
  );
  for (const column of [3, 4, 5]) styleMoneyColumn(budgetSheet, column, budgetSheet.rowCount, moneyFormat);
  for (let row = 2; row <= budgetSheet.rowCount; row += 1) {
    budgetSheet.getCell(row, 6).numFmt = '0.00"%"';
  }

  for (const [name, totals] of [
    [labels.categories, dataset.categoryTotals],
    [labels.paymentMethods, dataset.paymentMethodTotals],
  ] as const) {
    const sheet = addTableSheet(
      workbook,
      name,
      [
        {header: labels.name, key: 'name', width: 28},
        {header: labels.incomeTotal, key: 'incomeTotal', width: 16},
        {header: labels.expenseTotalGroup, key: 'expenseTotal', width: 16},
        {header: labels.netTotalGroup, key: 'netTotal', width: 16},
        {header: labels.transactionCountGroup, key: 'transactionCount', width: 20},
      ],
      totals.map(total => ({
        name: textCell(total.name),
        incomeTotal: total.incomeTotal,
        expenseTotal: total.expenseTotal,
        netTotal: total.netTotal,
        transactionCount: total.transactionCount,
      })),
    );
    for (const column of [2, 3, 4]) styleMoneyColumn(sheet, column, sheet.rowCount, moneyFormat);
  }

  const readMe = workbook.addWorksheet(labels.readMe);
  readMe.columns = [{key: 'text', width: 110}];
  readMe.addRow([labels.reportTitle]);
  readMe.addRow([`${labels.period}: ${formatDateOnly(dataset.periodStart, dataset.language)} - ${formatDateOnly(dataset.periodEnd, dataset.language)}`]);
  readMe.addRow([`${labels.generatedAt}: ${formatDate(generatedAt, dataset.language, dataset.timeZone, true)}`]);
  readMe.addRow([`${labels.settingsLink}: ${settingsUrl}`]);
  for (const line of labels.readMeLines) readMe.addRow([line]);
  readMe.getRow(1).font = {bold: true};
  readMe.getColumn(1).alignment = {wrapText: true, vertical: 'top'};

  const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
  if (buffer.length > limits.maxWorkbookBytes) {
    throw new ReportError('WORKBOOK_SIZE_LIMIT_EXCEEDED');
  }
  return buffer;
}
