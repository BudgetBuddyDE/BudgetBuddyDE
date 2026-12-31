import {backendSchema} from './schema';

export const budgetType = backendSchema.enum('budget_type', ['i', 'e']);

export const reportDeliveryStatus = backendSchema.enum('report_delivery_status', ['pending', 'sent', 'failed']);

export const executionPlanType = backendSchema.enum('execution_plan_type', [
  'daily',
  'weekly',
  'biweekly',
  'monthly',
  'quarterly',
  'yearly',
]);
