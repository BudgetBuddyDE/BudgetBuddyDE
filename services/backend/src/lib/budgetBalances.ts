import {transactions} from '@budgetbuddyde/db/backend';
import {startOfMonth, endOfMonth} from 'date-fns';
import {fromZonedTime, toZonedTime} from 'date-fns-tz';
import {and, eq, gte, lte, sql} from 'drizzle-orm';
import {config} from '../config';
import {db} from '../db';

type TBudgetBalanceTarget = {
  type: 'i' | 'e';
  categories: readonly {categoryId: string}[];
};

export function currentMonthPeriod() {
  const today = toZonedTime(new Date(), config.timezone);
  return {
    from: fromZonedTime(startOfMonth(today), config.timezone),
    to: fromZonedTime(endOfMonth(today), config.timezone),
  };
}

/** Aggregate once per owner and month. An empty exclusion list keeps the entire total. */
export async function calculateBudgetBalances(
  ownerId: string,
  budgets: readonly TBudgetBalanceTarget[],
  period = currentMonthPeriod(),
): Promise<number[]> {
  if (budgets.length === 0) return [];

  const rows = await db
    .select({
      categoryId: transactions.categoryId,
      balance: sql<number>`COALESCE(SUM(${transactions.transferAmount}), 0)`.as('balance'),
    })
    .from(transactions)
    .where(
      and(
        eq(transactions.ownerId, ownerId),
        gte(transactions.processedAt, period.from),
        lte(transactions.processedAt, period.to),
      ),
    )
    .groupBy(transactions.categoryId);

  const netExpensesByCategory = new Map<string, number>();
  let totalNetExpenses = 0;
  for (const row of rows) {
    if (row.categoryId === null) continue;
    const netExpenses = -row.balance;
    netExpensesByCategory.set(row.categoryId, netExpenses);
    totalNetExpenses += netExpenses;
  }

  return budgets.map(budget => {
    const categories = budget.categories.map(category => category.categoryId);

    const assignedNetExpenses = categories.reduce(
      (sum, categoryId) => sum + (netExpensesByCategory.get(categoryId) ?? 0),
      0,
    );
    return Math.max(0, budget.type === 'i' ? assignedNetExpenses : totalNetExpenses - assignedNetExpenses);
  });
}
