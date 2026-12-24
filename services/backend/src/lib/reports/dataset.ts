import {createHash} from 'node:crypto';
import {
  attachments,
  budgets,
  categories,
  paymentMethods,
  recurringPaymentExecutions,
  transactionAttachments,
  transactions,
} from '@budgetbuddyde/db/backend';
import {and, eq, gte, inArray, lte, sql} from 'drizzle-orm';
import {db} from '../../db';
import {mapWithConcurrency} from '../concurrency';
import {parsePaymentSnapshot} from '../../utils/recurringPaymentSnapshot';
import type {
  IReportBudget,
  IReportDataset,
  IReportGroupTotal,
  IReportLimits,
  IReportPeriod,
  IReportRecurringPayment,
  IReportTransaction,
} from './types';
import {ReportError} from './types';

const round2 = (value: number): number => Math.round((value + Number.EPSILON) * 100) / 100;

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

export interface IReportRawTransaction {
  id: string;
  ownerId: string;
  processedAt: Date | string;
  receiver: string;
  transferAmount: number;
  information: string | null;
  categoryId: string;
  category?: {name: string} | null;
  paymentMethodId: string;
  paymentMethod?: {name: string} | null;
  attachmentCount?: number;
}

export interface IReportRawExecution {
  ownerId: string;
  transactionId: string | null;
  scheduledFor: string;
  executedAt: Date | string;
  content: string | null;
  transactionExists?: boolean;
}

export interface IReportRawBudget {
  id: string;
  ownerId: string;
  name: string;
  type: 'i' | 'e';
  budget: number;
  categories: readonly {categoryId: string}[];
}

export interface IBuildDatasetInput {
  ownerId: string;
  period: IReportPeriod;
  language: string;
  currency: string;
  timeZone: string;
  transactions: readonly IReportRawTransaction[];
  executions: readonly IReportRawExecution[];
  budgets: readonly IReportRawBudget[];
  categoryNames?: ReadonlyMap<string, string>;
  paymentMethodNames?: ReadonlyMap<string, string>;
}

/** Builds the deterministic report dataset for one owner and period. */
export function buildReportDataset(input: IBuildDatasetInput): IReportDataset {
  const transactions: IReportTransaction[] = input.transactions
    .filter(
      transaction =>
        transaction.ownerId === input.ownerId &&
        new Date(transaction.processedAt).getTime() >= input.period.from.getTime() &&
        new Date(transaction.processedAt).getTime() <= input.period.to.getTime(),
    )
    .map(transaction => ({
      id: transaction.id,
      processedAt: toIso(transaction.processedAt),
      receiver: transaction.receiver,
      amount: round2(transaction.transferAmount),
      categoryId: transaction.categoryId,
      categoryName:
        transaction.category?.name ??
        input.categoryNames?.get(transaction.categoryId) ??
        transaction.categoryId,
      paymentMethodId: transaction.paymentMethodId,
      paymentMethodName:
        transaction.paymentMethod?.name ??
        input.paymentMethodNames?.get(transaction.paymentMethodId) ??
        transaction.paymentMethodId,
      information: transaction.information,
      attachmentCount: transaction.attachmentCount ?? 0,
    }))
    .sort(
      (left, right) =>
        left.processedAt.localeCompare(right.processedAt) ||
        left.receiver.localeCompare(right.receiver) ||
        left.id.localeCompare(right.id),
    );

  const recurringPayments: IReportRecurringPayment[] = input.executions
    .filter(
      execution =>
        execution.ownerId === input.ownerId &&
        execution.scheduledFor >= input.period.startDate &&
        execution.scheduledFor <= input.period.endDate,
    )
    .map(execution => {
      let snapshot: ReturnType<typeof parsePaymentSnapshot> | null = null;
      if (execution.content) {
        try {
          snapshot = parsePaymentSnapshot(execution.content);
        } catch {
          snapshot = null;
        }
      }
      const status: IReportRecurringPayment['status'] =
        snapshot === null ? 'legacy' : execution.transactionId && execution.transactionExists !== false ? 'booked' : 'transaction_deleted';
      return {
        transactionId: execution.transactionId,
        scheduledFor: execution.scheduledFor,
        executedAt: toIso(execution.executedAt),
        receiver: snapshot?.receiver ?? null,
        amount: snapshot ? round2(snapshot.transferAmount) : null,
        information: snapshot?.information ?? null,
        categoryId: snapshot?.categoryId ?? null,
        categoryName: snapshot ? (input.categoryNames?.get(snapshot.categoryId) ?? null) : null,
        paymentMethodId: snapshot?.paymentMethodId ?? null,
        paymentMethodName: snapshot
          ? (input.paymentMethodNames?.get(snapshot.paymentMethodId) ?? null)
          : null,
        status,
      };
    })
    .sort(
      (left, right) =>
        left.scheduledFor.localeCompare(right.scheduledFor) ||
        left.executedAt.localeCompare(right.executedAt) ||
        (left.transactionId ?? '').localeCompare(right.transactionId ?? ''),
    );

  const netExpensesByCategory = new Map<string, number>();
  let totalNetExpenses = 0;
  for (const transaction of transactions) {
    const netExpenses = -transaction.amount;
    netExpensesByCategory.set(
      transaction.categoryId,
      round2((netExpensesByCategory.get(transaction.categoryId) ?? 0) + netExpenses),
    );
    totalNetExpenses = round2(totalNetExpenses + netExpenses);
  }

  const budgets: IReportBudget[] = input.budgets
    .filter(budget => budget.ownerId === input.ownerId)
    .map(budget => {
      const categoryIds = [...new Set(budget.categories.map(category => category.categoryId))].sort();
      const target = round2(budget.budget);
      let actual = 0;
      if (categoryIds.length > 0) {
        const assignedNetExpenses = round2(
          categoryIds.reduce((sum, categoryId) => sum + (netExpensesByCategory.get(categoryId) ?? 0), 0),
        );
        actual = Math.max(
          0,
          round2(budget.type === 'i' ? assignedNetExpenses : totalNetExpenses - assignedNetExpenses),
        );
      }
      const remaining = round2(target - actual);
      return {
        id: budget.id,
        name: budget.name,
        type: budget.type,
        target,
        actual,
        remaining,
        usedPercent: target === 0 ? 0 : round2((actual / target) * 100),
        overBudget: actual > target,
        categoryIds,
      };
    })
    .sort((left, right) => left.name.localeCompare(right.name) || left.id.localeCompare(right.id));

  const groupTotals = (
    idKey: 'categoryId' | 'paymentMethodId',
    nameKey: 'categoryName' | 'paymentMethodName',
  ): IReportGroupTotal[] => {
    const groups = new Map<string, IReportGroupTotal>();
    for (const transaction of transactions) {
      const id = transaction[idKey];
      const group = groups.get(id) ?? {
        id,
        name: transaction[nameKey],
        incomeTotal: 0,
        expenseTotal: 0,
        netTotal: 0,
        transactionCount: 0,
      };
      if (transaction.amount >= 0) group.incomeTotal = round2(group.incomeTotal + transaction.amount);
      else group.expenseTotal = round2(group.expenseTotal + Math.abs(transaction.amount));
      group.netTotal = round2(group.netTotal + transaction.amount);
      group.transactionCount += 1;
      groups.set(id, group);
    }
    return [...groups.values()].sort((left, right) => left.name.localeCompare(right.name) || left.id.localeCompare(right.id));
  };

  const incomeTotal = round2(
    transactions.reduce((sum, transaction) => sum + (transaction.amount > 0 ? transaction.amount : 0), 0),
  );
  const expenseTotal = round2(
    transactions.reduce((sum, transaction) => sum + (transaction.amount < 0 ? Math.abs(transaction.amount) : 0), 0),
  );
  const executionTotal = round2(
    recurringPayments.reduce((sum, execution) => sum + (execution.amount ?? 0), 0),
  );

  return {
    version: 1,
    periodKey: input.period.key,
    periodStart: input.period.startDate,
    periodEnd: input.period.endDate,
    language: input.language,
    currency: input.currency,
    timeZone: input.timeZone,
    transactions,
    recurringPayments,
    budgets,
    categoryTotals: groupTotals('categoryId', 'categoryName'),
    paymentMethodTotals: groupTotals('paymentMethodId', 'paymentMethodName'),
    overview: {
      transactionCount: transactions.length,
      incomeTotal,
      expenseTotal,
      netTotal: round2(incomeTotal - expenseTotal),
      executionCount: recurringPayments.length,
      executionTotal,
      budgetCount: budgets.length,
      budgetsOverTarget: budgets.filter(budget => budget.overBudget).length,
    },
  };
}

/** Produces canonical JSON with recursively sorted object keys. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(item => canonicalJson(item)).join(',')}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record)
    .sort()
    .map(key => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
    .join(',')}}`;
}

export function computeContentHash(dataset: IReportDataset): string {
  return createHash('sha256').update(canonicalJson(dataset), 'utf8').digest('hex');
}

export function assertDatasetWithinLimits(dataset: IReportDataset, limits: IReportLimits): void {
  if (dataset.transactions.length > limits.maxTransactions) {
    throw new ReportError('TRANSACTION_LIMIT_EXCEEDED');
  }
  if (dataset.recurringPayments.length > limits.maxExecutions) {
    throw new ReportError('EXECUTION_LIMIT_EXCEEDED');
  }
}

export interface IReportUserContext {
  ownerId: string;
  language: string;
  currency: string;
  timeZone: string;
  period: IReportPeriod;
}

export interface IBatchSourceData {
  transactions: IReportRawTransaction[];
  executions: IReportRawExecution[];
  budgets: IReportRawBudget[];
  categoryNamesByOwner: Map<string, Map<string, string>>;
  paymentMethodNamesByOwner: Map<string, Map<string, string>>;
}

/** Loads all source data for a batch of users in set-based, owner-filtered queries. */
export async function loadBatchSourceData(users: readonly IReportUserContext[]): Promise<IBatchSourceData> {
  const result: IBatchSourceData = {
    transactions: [],
    executions: [],
    budgets: [],
    categoryNamesByOwner: new Map(),
    paymentMethodNamesByOwner: new Map(),
  };
  if (users.length === 0) return result;

  const ownerIds = [...new Set(users.map(user => user.ownerId))];
  const minFrom = new Date(Math.min(...users.map(user => user.period.from.getTime())));
  const maxTo = new Date(Math.max(...users.map(user => user.period.to.getTime())));
  const minStart = users.map(user => user.period.startDate).sort()[0];
  const maxEnd = users.map(user => user.period.endDate).sort().at(-1) as string;

  const [transactionRows, executionRows, budgetRows, categoryRows, paymentMethodRows, attachmentCounts] =
    await Promise.all([
      db.query.transactions.findMany({
        where: and(
          inArray(transactions.ownerId, ownerIds),
          gte(transactions.processedAt, minFrom),
          lte(transactions.processedAt, maxTo),
        ),
        with: {category: true, paymentMethod: true},
      }),
      db.query.recurringPaymentExecutions.findMany({
        where: and(
          inArray(recurringPaymentExecutions.ownerId, ownerIds),
          gte(recurringPaymentExecutions.scheduledFor, minStart),
          lte(recurringPaymentExecutions.scheduledFor, maxEnd),
        ),
        with: {transaction: {columns: {id: true}}},
      }),
      db.query.budgets.findMany({
        where: inArray(budgets.ownerId, ownerIds),
        with: {categories: true},
      }),
      db.query.categories.findMany({where: inArray(categories.ownerId, ownerIds)}),
      db.query.paymentMethods.findMany({where: inArray(paymentMethods.ownerId, ownerIds)}),
      db
        .select({
          transactionId: transactionAttachments.transactionId,
          ownerId: attachments.ownerId,
          count: sql<number>`count(*)`.as('count'),
        })
        .from(transactionAttachments)
        .innerJoin(attachments, eq(transactionAttachments.attachmentId, attachments.id))
        .innerJoin(transactions, eq(transactionAttachments.transactionId, transactions.id))
        .where(
          and(
            inArray(transactions.ownerId, ownerIds),
            inArray(attachments.ownerId, ownerIds),
            gte(transactions.processedAt, minFrom),
            lte(transactions.processedAt, maxTo),
          ),
        )
        .groupBy(transactionAttachments.transactionId, attachments.ownerId),
    ]);

  const attachmentCountByTransaction = new Map<string, number>();
  for (const row of attachmentCounts) {
    if (row.transactionId) {
      attachmentCountByTransaction.set(`${row.ownerId}:${row.transactionId}`, Number(row.count));
    }
  }

  result.transactions = transactionRows.map(row => ({
    ...row,
    attachmentCount: attachmentCountByTransaction.get(`${row.ownerId}:${row.id}`) ?? 0,
  }));
  result.executions = executionRows.map(row => ({
    ownerId: row.ownerId,
    transactionId: row.transactionId,
    scheduledFor: row.scheduledFor,
    executedAt: row.executedAt,
    content: row.content,
    transactionExists: row.transactionId !== null && row.transaction !== null,
  }));
  result.budgets = budgetRows.map(row => ({
    id: row.id,
    ownerId: row.ownerId,
    name: row.name,
    type: row.type,
    budget: row.budget,
    categories: row.categories.map(category => ({categoryId: category.categoryId})),
  }));
  for (const category of categoryRows) {
    const names = result.categoryNamesByOwner.get(category.ownerId) ?? new Map<string, string>();
    names.set(category.id, category.name);
    result.categoryNamesByOwner.set(category.ownerId, names);
  }
  for (const paymentMethod of paymentMethodRows) {
    const names = result.paymentMethodNamesByOwner.get(paymentMethod.ownerId) ?? new Map<string, string>();
    names.set(paymentMethod.id, paymentMethod.name);
    result.paymentMethodNamesByOwner.set(paymentMethod.ownerId, names);
  }
  return result;
}

/** Loads and builds deterministic datasets for a batch of users. */
export async function loadReportDatasets(
  users: readonly IReportUserContext[],
  concurrency = 4,
): Promise<Map<string, IReportDataset>> {
  const source = await loadBatchSourceData(users);
  const prepared = await mapWithConcurrency(users, concurrency, async user => ({
    ownerId: user.ownerId,
    dataset: buildReportDataset({
      ownerId: user.ownerId,
      period: user.period,
      language: user.language,
      currency: user.currency,
      timeZone: user.timeZone,
      transactions: source.transactions,
      executions: source.executions,
      budgets: source.budgets,
      categoryNames: source.categoryNamesByOwner.get(user.ownerId),
      paymentMethodNames: source.paymentMethodNamesByOwner.get(user.ownerId),
    }),
  }));
  return new Map(prepared.map(entry => [entry.ownerId, entry.dataset]));
}
