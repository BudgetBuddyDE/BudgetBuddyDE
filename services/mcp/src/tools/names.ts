export const mcpToolNames = [
  'get_attachment',
  'list_transaction_attachments',
  'list_budgets',
  'get_budget',
  'create_budget',
  'update_budget',
  'delete_budget',
  'list_categories',
  'get_category',
  'create_category',
  'update_category',
  'delete_category',
  'list_payment_methods',
  'get_payment_method',
  'create_payment_method',
  'update_payment_method',
  'delete_payment_method',
  'list_recurring_payments',
  'get_recurring_payment',
  'create_recurring_payment',
  'update_recurring_payment',
  'delete_recurring_payment',
  'list_recurring_payment_occurrences',
  'list_transactions',
  'get_transaction',
  'create_transaction',
  'update_transaction',
  'delete_transaction',
] as const;

const mcpToolNameSet = new Set<string>(mcpToolNames);

export function isMcpToolName(name: string): name is (typeof mcpToolNames)[number] {
  return mcpToolNameSet.has(name);
}
