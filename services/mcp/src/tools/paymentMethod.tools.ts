import {PaymentMethod, CreateOrUpdatePaymentMethodPayload} from '@budgetbuddyde/api/schemas';
import type {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {z} from 'zod';
import {callTool, type ToolContext} from './helpers';

const listPaymentMethodsInput = z.object({
  from: z.number().optional().describe('Offset for pagination'),
  to: z.number().optional().describe('Limit for pagination'),
  search: z.string().optional().describe('Search term'),
});
const idInput = z.object({
  id: PaymentMethod.shape.id.describe('Payment method UUID'),
});
const updateInput = CreateOrUpdatePaymentMethodPayload.partial().extend({
  id: PaymentMethod.shape.id.describe('Payment method UUID'),
});

export function registerPaymentMethodTools(server: McpServer, {api, request}: ToolContext): void {
  server.registerTool(
    'list_payment_methods',
    {
      description: 'List all payment methods for the authenticated user',
      inputSchema: listPaymentMethodsInput,
    },
    async (params, _extra) => {
      return callTool('list_payment_methods', () => api.backend.paymentMethod.getAll(params, request));
    },
  );

  server.registerTool(
    'get_payment_method',
    {
      description: 'Get a single payment method by ID',
      inputSchema: idInput,
    },
    async ({id}, _extra) => {
      return callTool('get_payment_method', () => api.backend.paymentMethod.getById(id, request));
    },
  );

  server.registerTool(
    'create_payment_method',
    {
      description: 'Create a new payment method',
      inputSchema: CreateOrUpdatePaymentMethodPayload,
    },
    async (payload, _extra) => {
      return callTool('create_payment_method', () => api.backend.paymentMethod.create(payload, request));
    },
  );

  server.registerTool(
    'update_payment_method',
    {
      description: 'Update an existing payment method',
      inputSchema: updateInput,
    },
    async ({id, ...payload}, _extra) => {
      return callTool('update_payment_method', () => api.backend.paymentMethod.updateById(id, payload, request));
    },
  );

  server.registerTool(
    'delete_payment_method',
    {
      description: 'Delete a payment method by ID',
      inputSchema: idInput,
    },
    async ({id}, _extra) => {
      return callTool('delete_payment_method', () => api.backend.paymentMethod.deleteById(id, request));
    },
  );
}
