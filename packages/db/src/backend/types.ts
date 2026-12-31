import {createInsertSchema, createSelectSchema, createUpdateSchema} from 'drizzle-zod';
import {z} from 'zod';
import {attachments, budgets, categories, paymentMethods, preferences, recurringPayments, transactions} from './tables';
import {createTableSchemas} from '../utils/createTableSchemas';

export {budgetType, executionPlanType, reportDeliveryStatus} from './enums';

export const CategorySchemas = createTableSchemas(categories);

export const PaymentMethodSchemas = createTableSchemas(paymentMethods);

export const PreferenceSchemas = createTableSchemas(preferences);

export const TransactionSchemas = createTableSchemas(transactions);

export const RecurringPaymentSchemas = createTableSchemas(recurringPayments);

export const AttachmentSchemas = createTableSchemas(attachments);

// REVISIT:
export const BudgetWithCategoriesSchema = {
  select: createSelectSchema(budgets),
  insert: createInsertSchema(budgets).extend({
    categories: z.array(z.string()),
  }),
  update: createUpdateSchema(budgets).extend({
    categories: z.array(z.string()),
  }),
};
