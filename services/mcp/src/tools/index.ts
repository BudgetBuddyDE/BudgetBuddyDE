import type {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {registerAttachmentTools} from './attachment.tools';
import {registerBudgetTools} from './budget.tools';
import {registerCategoryTools} from './category.tools';
import type {ToolContext} from './helpers';
import {registerPaymentMethodTools} from './paymentMethod.tools';
import {registerRecurringPaymentTools} from './recurringPayment.tools';
import {registerTransactionTools} from './transaction.tools';

export function registerAllTools(server: McpServer, context: ToolContext): void {
  registerCategoryTools(server, context);
  registerPaymentMethodTools(server, context);
  registerTransactionTools(server, context);
  registerRecurringPaymentTools(server, context);
  registerBudgetTools(server, context);
  registerAttachmentTools(server, context);
}
