export type TReportStatus = 'booked' | 'transaction_deleted' | 'legacy';

export interface IReportPeriod {
  /** First day of the month in the report timezone, `YYYY-MM-DD`. */
  startDate: string;
  /** Last day of the month in the report timezone, `YYYY-MM-DD`. */
  endDate: string;
  /** Inclusive start instant. */
  from: Date;
  /** Inclusive end instant. */
  to: Date;
  /** Month key, `YYYY-MM`. */
  key: string;
}

export interface IReportTransaction {
  id: string;
  processedAt: string;
  receiver: string;
  amount: number;
  categoryId: string;
  categoryName: string;
  paymentMethodId: string;
  paymentMethodName: string;
  information: string | null;
  attachmentCount: number;
}

export interface IReportRecurringPayment {
  /** Stable hidden identity for deterministic ordering and hashing; not written to the workbook. */
  identity?: string;
  transactionId: string | null;
  scheduledFor: string;
  executedAt: string;
  receiver: string | null;
  amount: number | null;
  information: string | null;
  categoryId: string | null;
  categoryName: string | null;
  paymentMethodId: string | null;
  paymentMethodName: string | null;
  status: TReportStatus;
}

export interface IReportBudget {
  id: string;
  name: string;
  type: 'i' | 'e';
  target: number;
  actual: number;
  remaining: number;
  usedPercent: number;
  overBudget: boolean;
  categoryIds: string[];
}

export interface IReportGroupTotal {
  id: string;
  name: string;
  incomeTotal: number;
  expenseTotal: number;
  netTotal: number;
  transactionCount: number;
}

export interface IReportOverview {
  transactionCount: number;
  incomeTotal: number;
  expenseTotal: number;
  netTotal: number;
  executionCount: number;
  executionTotal: number;
  budgetCount: number;
  budgetsOverTarget: number;
}

export interface IReportDataset {
  version: 1;
  periodKey: string;
  periodStart: string;
  periodEnd: string;
  language: string;
  currency: string;
  timeZone: string;
  transactions: IReportTransaction[];
  recurringPayments: IReportRecurringPayment[];
  budgets: IReportBudget[];
  categoryTotals: IReportGroupTotal[];
  paymentMethodTotals: IReportGroupTotal[];
  overview: IReportOverview;
}

export type TReportErrorCode =
  | 'TRANSACTION_LIMIT_EXCEEDED'
  | 'EXECUTION_LIMIT_EXCEEDED'
  | 'WORKBOOK_SIZE_LIMIT_EXCEEDED'
  | 'WORKBOOK_GENERATION_FAILED'
  | 'RATE_LIMITED'
  | 'EMAIL_DELIVERY_FAILED'
  | 'DISABLED'
  | 'UNSUBSCRIBED';

/** Error whose code is safe to persist and log without internal details. */
export class ReportError extends Error {
  public readonly code: TReportErrorCode;

  constructor(code: TReportErrorCode, message = code) {
    super(message);
    this.name = 'ReportError';
    this.code = code;
  }
}

export interface IReportLimits {
  maxTransactions: number;
  maxExecutions: number;
  maxWorkbookBytes: number;
}
