import {RecurringPayment, CreateOrUpdateRecurringPaymentPayload} from '@budgetbuddyde/api/schemas';
import type {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {z} from 'zod';
import {callTool, type ToolContext} from './helpers';

const listRecurringPaymentsInput = z.object({
  from: z.number().optional().describe('Offset for pagination'),
  to: z.number().optional().describe('Limit for pagination'),
  search: z.string().optional().describe('Search term'),
});
const idInput = z.object({
  id: RecurringPayment.shape.id.describe('Recurring payment UUID'),
});
const listRecurringPaymentOccurrencesInput = z.object({
  dateFrom: z.iso.date().describe('First date to include (YYYY-MM-DD)'),
  dateTo: z.iso.date().describe('Last date to include (YYYY-MM-DD, at most 366 days from dateFrom)'),
  includePaused: z.boolean().optional().describe('Include paused recurring payments; defaults to false'),
  from: z.number().int().nonnegative().optional().describe('Offset for pagination'),
  to: z.number().int().nonnegative().optional().describe('Exclusive end offset for pagination (max. 100 rows)'),
});
const updateInput = CreateOrUpdateRecurringPaymentPayload.partial().extend({
  id: RecurringPayment.shape.id.describe('Recurring payment UUID'),
});

export function registerRecurringPaymentTools(server: McpServer, {api, request}: ToolContext): void {
  server.registerTool(
    'list_recurring_payments',
    {
      description: 'List recurring payments for the authenticated user',
      inputSchema: listRecurringPaymentsInput,
    },
    async (params, _extra) => {
      return callTool('list_recurring_payments', () => api.backend.recurringPayment.getAll(params, request));
    },
  );

  server.registerTool(
    'get_recurring_payment',
    {
      description: 'Get a single recurring payment by ID',
      inputSchema: idInput,
    },
    async ({id}, _extra) => {
      return callTool('get_recurring_payment', () => api.backend.recurringPayment.getById(id, request));
    },
  );

  server.registerTool(
    'list_recurring_payment_occurrences',
    {
      description: 'Project recurring payment occurrence dates for the authenticated user',
      inputSchema: listRecurringPaymentOccurrencesInput,
    },
    async ({dateFrom, dateTo, includePaused, from, to}, _extra) => {
      return callTool('list_recurring_payment_occurrences', () =>
        api.backend.recurringPayment.getOccurrences(
          {$dateFrom: dateFrom, $dateTo: dateTo, $includePaused: includePaused, from, to},
          request,
        ),
      );
    },
  );

  server.registerTool(
    'create_recurring_payment',
    {
      description: 'Create a recurring payment with an execution plan and first execution date',
      inputSchema: CreateOrUpdateRecurringPaymentPayload,
    },
    async (payload, _extra) => {
      return callTool('create_recurring_payment', () => api.backend.recurringPayment.create(payload, request));
    },
  );

  server.registerTool(
    'update_recurring_payment',
    {
      description: 'Update a recurring payment, including its execution plan or first execution date',
      inputSchema: updateInput,
    },
    async ({id, ...payload}, _extra) => {
      return callTool('update_recurring_payment', () => api.backend.recurringPayment.updateById(id, payload, request));
    },
  );

  server.registerTool(
    'delete_recurring_payment',
    {
      description: 'Delete a recurring payment by ID',
      inputSchema: idInput,
    },
    async ({id}, _extra) => {
      return callTool('delete_recurring_payment', () => api.backend.recurringPayment.deleteById(id, request));
    },
  );
}
