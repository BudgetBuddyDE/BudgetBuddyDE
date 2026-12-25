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
import {and, eq, gte, inArray, lte, or, sql} from 'drizzle-orm';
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
  TReportErrorCode,
} from './types';
import {ReportError} from './types';

const round2 = (value: number): number => Math.round((value + Number.EPSILON) * 100) / 100;

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function ownedRelationName(
  relation: {name: string; ownerId?: string} | null | undefined,
  ownerId: string,
): string | undefined {
  return relation?.ownerId === ownerId ? relation.name : undefined;
}

function compareNullableString(left: string | null, right: string | null): number {
  if (left === right) return 0;
  if (left === null) return -1;
  if (right === null) return 1;
  return left.localeCompare(right);
}

function compareNullableNumber(left: number | null, right: number | null): number {
  if (left === right) return 0;
  if (left === null) return -1;
  if (right === null) return 1;
  return left < right ? -1 : 1;
}

export interface IReportRawTransaction {
  id: string;
  ownerId: string;
  processedAt: Date | string;
  receiver: string;
  transferAmount: number;
  information: string | null;
  categoryId: string;
  category?: {name: string; ownerId?: string} | null;
  paymentMethodId: string;
  paymentMethod?: {name: string; ownerId?: string} | null;
  attachmentCount?: number;
}

export interface IReportRawExecution {
  ownerId: string;
  recurringPaymentId?: string;
  contentHash?: string;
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
        input.categoryNames?.get(transaction.categoryId) ??
        ownedRelationName(transaction.category, transaction.ownerId) ??
        transaction.categoryId,
      paymentMethodId: transaction.paymentMethodId,
      paymentMethodName:
        input.paymentMethodNames?.get(transaction.paymentMethodId) ??
        ownedRelationName(transaction.paymentMethod, transaction.ownerId) ??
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
          const parsed = parsePaymentSnapshot(execution.content);
          if (parsed.ownerId === execution.ownerId && parsed.scheduledFor === execution.scheduledFor) {
            snapshot = parsed;
          }
        } catch {
          snapshot = null;
        }
      }
      const status: IReportRecurringPayment['status'] =
        snapshot === null
          ? 'legacy'
          : execution.transactionId && execution.transactionExists !== false
            ? 'booked'
            : 'transaction_deleted';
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
        compareNullableString(left.transactionId, right.transactionId) ||
        compareNullableString(left.receiver, right.receiver) ||
        compareNullableNumber(left.amount, right.amount) ||
        compareNullableString(left.information, right.information) ||
        compareNullableString(left.categoryId, right.categoryId) ||
        compareNullableString(left.categoryName, right.categoryName) ||
        compareNullableString(left.paymentMethodId, right.paymentMethodId) ||
        compareNullableString(left.paymentMethodName, right.paymentMethodName) ||
        left.status.localeCompare(right.status),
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
      const categoryIds = [
        ...new Set(
          budget.categories
            .map(category => category.categoryId)
            .filter(categoryId => !input.categoryNames || input.categoryNames.has(categoryId)),
        ),
      ].sort();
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
  failures: Map<string, TReportErrorCode>;
}

export interface IReportDatasetBatch {
  datasets: Map<string, IReportDataset>;
  failures: Map<string, TReportErrorCode>;
}

function groupByOwner<T extends {ownerId: string}>(items: readonly T[]): Map<string, T[]> {
  const grouped = new Map<string, T[]>();
  for (const item of items) {
    const list = grouped.get(item.ownerId) ?? [];
    list.push(item);
    grouped.set(item.ownerId, list);
  }
  return grouped;
}

function transactionsInOwnerPeriods(users: readonly IReportUserContext[]) {
  return or(
    ...users.map(user =>
      and(
        eq(transactions.ownerId, user.ownerId),
        gte(transactions.processedAt, user.period.from),
        lte(transactions.processedAt, user.period.to),
      ),
    ),
  );
}

function executionsInOwnerPeriods(users: readonly IReportUserContext[]) {
  return or(
    ...users.map(user =>
      and(
        eq(recurringPaymentExecutions.ownerId, user.ownerId),
        gte(recurringPaymentExecutions.scheduledFor, user.period.startDate),
        lte(recurringPaymentExecutions.scheduledFor, user.period.endDate),
      ),
    ),
  );
}

/** Loads bounded source data for a batch of users with a count preflight per owner. */
export async function loadBatchSourceData(
  users: readonly IReportUserContext[],
  limits: Pick<IReportLimits, 'maxTransactions' | 'maxExecutions'>,
): Promise<IBatchSourceData> {
  const result: IBatchSourceData = {
    transactions: [],
    executions: [],
    budgets: [],
    categoryNamesByOwner: new Map(),
    paymentMethodNamesByOwner: new Map(),
    failures: new Map(),
  };
  if (users.length === 0) return result;

  return db.transaction(
    async tx => {
      const transactionCountRows = await tx
          .select({
            ownerId: transactions.ownerId,
            count: sql<number>`count(*)`.as('count'),
          })
          .from(transactions)
          .where(transactionsInOwnerPeriods(users))
          .groupBy(transactions.ownerId);
      const executionCountRows = await tx
          .select({
            ownerId: recurringPaymentExecutions.ownerId,
            count: sql<number>`count(*)`.as('count'),
          })
          .from(recurringPaymentExecutions)
          .where(executionsInOwnerPeriods(users))
          .groupBy(recurringPaymentExecutions.ownerId);

      for (const row of transactionCountRows) {
        if (Number(row.count) > limits.maxTransactions) {
          result.failures.set(row.ownerId, 'TRANSACTION_LIMIT_EXCEEDED');
        }
      }
      for (const row of executionCountRows) {
        if (!result.failures.has(row.ownerId) && Number(row.count) > limits.maxExecutions) {
          result.failures.set(row.ownerId, 'EXECUTION_LIMIT_EXCEEDED');
        }
      }

      const activeUsers = users.filter(user => !result.failures.has(user.ownerId));
      if (activeUsers.length === 0) return result;

      const ownerIds = [...new Set(activeUsers.map(user => user.ownerId))];
      const activeOwnerIds = new Set(ownerIds);
      const transactionScope = transactionsInOwnerPeriods(activeUsers);
      const executionScope = executionsInOwnerPeriods(activeUsers);

      // A repeatable-read transaction uses a single PostgreSQL connection.
      const transactionRows = await tx.query.transactions.findMany({where:transactionScope});
      const executionRows = await tx.query.recurringPaymentExecutions.findMany({where:executionScope});
      const budgetRows = await tx.query.budgets.findMany({where:inArray(budgets.ownerId,ownerIds),with:{categories:true},columns:{id:true,ownerId:true,type:true,name:true,budget:true}});
      const columns = {id:true,ownerId:true,name:true} as const;
      const categoryRows = await tx.query.categories.findMany({where:inArray(categories.ownerId,ownerIds),columns});
      const paymentMethodRows = await tx.query.paymentMethods.findMany({where:inArray(paymentMethods.ownerId,ownerIds),columns});
      const attachmentCounts = await tx.select({transactionId:transactionAttachments.transactionId,ownerId:transactions.ownerId,count:sql<number>`count(*)`.as('count')})
        .from(transactionAttachments)
        .innerJoin(attachments,eq(transactionAttachments.attachmentId,attachments.id))
        .innerJoin(transactions,eq(transactionAttachments.transactionId,transactions.id))
        .where(and(transactionScope,eq(attachments.ownerId,transactions.ownerId)))
        .groupBy(transactionAttachments.transactionId,transactions.ownerId);

      const executionTransactionIdsByOwner = new Map<string, Set<string>>();
      for (const row of executionRows) {
        if (!row.transactionId || !activeOwnerIds.has(row.ownerId)) continue;
        const ids = executionTransactionIdsByOwner.get(row.ownerId) ?? new Set<string>();
        ids.add(row.transactionId);
        executionTransactionIdsByOwner.set(row.ownerId, ids);
      }
      const existingTransactionKeys = new Set<string>();
      const transactionLookupConditions = ownerIds.flatMap(ownerId => {
        const ids = [...(executionTransactionIdsByOwner.get(ownerId) ?? [])];
        return ids.length > 0
          ? [and(eq(transactions.ownerId, ownerId), sql`${transactions.id} = any(${sql.param(ids)}::uuid[])`)]
          : [];
      });
      if (transactionLookupConditions.length > 0) {
        const existingTransactions = await tx
          .select({id: transactions.id, ownerId: transactions.ownerId})
          .from(transactions)
          .where(or(...transactionLookupConditions));
        for (const row of existingTransactions) {
          existingTransactionKeys.add(`${row.ownerId}:${row.id}`);
        }
      }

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
        transactionId: row.transactionId && existingTransactionKeys.has(`${row.ownerId}:${row.transactionId}`) ? row.transactionId : null,
        scheduledFor: row.scheduledFor,
        executedAt: row.executedAt,
        content: row.content,
        transactionExists:
          row.transactionId !== null && existingTransactionKeys.has(`${row.ownerId}:${row.transactionId}`),
      }));

      const categoryIdsByOwner = new Map<string, Set<string>>();
      for (const category of categoryRows) {
        const ids = categoryIdsByOwner.get(category.ownerId) ?? new Set<string>();
        ids.add(category.id);
        categoryIdsByOwner.set(category.ownerId, ids);
        const names = result.categoryNamesByOwner.get(category.ownerId) ?? new Map<string, string>();
        names.set(category.id, category.name);
        result.categoryNamesByOwner.set(category.ownerId, names);
      }
      for (const paymentMethod of paymentMethodRows) {
        const names = result.paymentMethodNamesByOwner.get(paymentMethod.ownerId) ?? new Map<string, string>();
        names.set(paymentMethod.id, paymentMethod.name);
        result.paymentMethodNamesByOwner.set(paymentMethod.ownerId, names);
      }
      result.budgets = budgetRows.map(row => {
        const ownedCategoryIds = categoryIdsByOwner.get(row.ownerId);
        return {
          id: row.id,
          ownerId: row.ownerId,
          name: row.name,
          type: row.type,
          budget: row.budget,
          categories: row.categories
            .filter(category => ownedCategoryIds?.has(category.categoryId) ?? false)
            .map(category => ({categoryId: category.categoryId})),
        };
      });
      return result;
    },
    {isolationLevel: 'repeatable read', accessMode: 'read only'},
  );
}

/** Loads and builds deterministic datasets for a batch of users, grouping source rows once per owner. */
export async function loadReportDatasets(
  users: readonly IReportUserContext[],
  limits: Pick<IReportLimits, 'maxTransactions' | 'maxExecutions'>,
  concurrency = 4,
): Promise<IReportDatasetBatch> {
  const source = await loadBatchSourceData(users, limits);
  const activeUsers = users.filter(user => !source.failures.has(user.ownerId));
  const transactionsByOwner = groupByOwner(source.transactions);
  const executionsByOwner = groupByOwner(source.executions);
  const budgetsByOwner = groupByOwner(source.budgets);
  const prepared = await mapWithConcurrency(activeUsers, concurrency, async user => ({
    ownerId: user.ownerId,
    dataset: buildReportDataset({
      ownerId: user.ownerId,
      period: user.period,
      language: user.language,
      currency: user.currency,
      timeZone: user.timeZone,
      transactions: transactionsByOwner.get(user.ownerId) ?? [],
      executions: executionsByOwner.get(user.ownerId) ?? [],
      budgets: budgetsByOwner.get(user.ownerId) ?? [],
      categoryNames: source.categoryNamesByOwner.get(user.ownerId),
      paymentMethodNames: source.paymentMethodNamesByOwner.get(user.ownerId),
    }),
  }));
  return {
    datasets: new Map(prepared.map(entry => [entry.ownerId, entry.dataset])),
    failures: source.failures,
  };
}
