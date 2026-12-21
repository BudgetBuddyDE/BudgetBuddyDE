import {Budget, CreateOrUpdateBudgetPayload} from '@budgetbuddyde/api/schemas';
import type {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {z} from 'zod';
import {callTool, type ToolContext} from './helpers';

const listBudgetsInput = z.object({
  from: z.number().optional().describe('Offset for pagination'),
  to: z.number().optional().describe('Limit for pagination'),
});
const idInput = z.object({
  id: Budget.shape.id.describe('Budget UUID'),
});
const updateInput = CreateOrUpdateBudgetPayload.partial().extend({
  id: Budget.shape.id.describe('Budget UUID'),
});

export function registerBudgetTools(server: McpServer, {api, request}: ToolContext): void {
  server.registerTool(
    'list_budgets',
    {
      description: 'List all budgets for the authenticated user',
      inputSchema: listBudgetsInput,
    },
    async (params, _extra) => {
      return callTool('list_budgets', () => api.backend.budget.getAll(params, request));
    },
  );

  server.registerTool(
    'get_budget',
    {
      description: 'Get a single budget by ID',
      inputSchema: idInput,
    },
    async ({id}, _extra) => {
      return callTool('get_budget', () => api.backend.budget.getById(id, request));
    },
  );

  server.registerTool(
    'create_budget',
    {
      description: 'Create a new budget',
      inputSchema: CreateOrUpdateBudgetPayload,
    },
    async (payload, _extra) => {
      return callTool('create_budget', () => api.backend.budget.create(payload, request));
    },
  );

  server.registerTool(
    'update_budget',
    {
      description: 'Update an existing budget',
      inputSchema: updateInput,
    },
    async ({id, ...payload}, _extra) => {
      return callTool('update_budget', () => api.backend.budget.updateById(id, payload, request));
    },
  );

  server.registerTool(
    'delete_budget',
    {
      description: 'Delete a budget by ID',
      inputSchema: idInput,
    },
    async ({id}, _extra) => {
      return callTool('delete_budget', () => api.backend.budget.deleteById(id, request));
    },
  );
}
