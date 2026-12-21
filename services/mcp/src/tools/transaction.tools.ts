import {Transaction, CreateOrUpdateTransactionPayload} from '@budgetbuddyde/api/schemas';
import type {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {z} from 'zod';
import {callTool, type ToolContext} from './helpers';

// MCP input schemas must be representable as JSON Schema; Date instances are not.
const McpTransactionPayload = CreateOrUpdateTransactionPayload.omit({processedAt: true}).extend({
  processedAt: z.iso.datetime().describe('Transaction date as an ISO 8601 string'),
});

const listTransactionsInput = z.object({
  from: z.number().optional().describe('Offset for pagination'),
  to: z.number().optional().describe('Limit for pagination'),
  search: z.string().optional().describe('Search term'),
  $dateFrom: z.string().optional().describe('ISO date string – filter transactions on or after this date'),
  $dateTo: z.string().optional().describe('ISO date string – filter transactions on or before this date'),
});
const idInput = z.object({
  id: Transaction.shape.id.describe('Transaction UUID'),
});
const updateInput = McpTransactionPayload.partial().extend({
  id: Transaction.shape.id.describe('Transaction UUID'),
});

export function registerTransactionTools(server: McpServer, {api, request}: ToolContext): void {
  server.registerTool(
    'list_transactions',
    {
      description: 'List transactions for the authenticated user (paginated, filterable)',
      inputSchema: listTransactionsInput,
    },
    async ({$dateFrom, $dateTo, ...rest}, _extra) => {
      const query = {...rest, $dateFrom, $dateTo};

      return callTool('list_transactions', () => api.backend.transaction.getAll(query, request));
    },
  );

  server.registerTool(
    'get_transaction',
    {
      description: 'Get a single transaction by ID',
      inputSchema: idInput,
    },
    async ({id}, _extra) => {
      return callTool('get_transaction', () => api.backend.transaction.getById(id, request));
    },
  );

  server.registerTool(
    'create_transaction',
    {
      description: 'Create a new transaction',
      inputSchema: McpTransactionPayload,
    },
    async (payload, _extra) => {
      return callTool('create_transaction', () => api.backend.transaction.create(payload, request));
    },
  );

  server.registerTool(
    'update_transaction',
    {
      description: 'Update an existing transaction',
      inputSchema: updateInput,
    },
    async ({id, ...payload}, _extra) => {
      return callTool('update_transaction', () => api.backend.transaction.updateById(id, payload, request));
    },
  );

  server.registerTool(
    'delete_transaction',
    {
      description: 'Delete a transaction by ID',
      inputSchema: idInput,
    },
    async ({id}, _extra) => {
      return callTool('delete_transaction', () => api.backend.transaction.deleteById(id, request));
    },
  );
}
