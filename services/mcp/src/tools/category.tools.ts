import {Category, CreateOrUpdateCategoryPayload} from '@budgetbuddyde/api/schemas';
import type {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {z} from 'zod';
import {callTool, type ToolContext} from './helpers';

const listCategoriesInput = z.object({
  from: z.number().optional().describe('Offset for pagination'),
  to: z.number().optional().describe('Limit for pagination'),
  search: z.string().optional().describe('Search term to filter categories by name or description'),
});
const idInput = z.object({
  id: Category.shape.id.describe('Category UUID'),
});
const updateInput = CreateOrUpdateCategoryPayload.partial().extend({
  id: Category.shape.id.describe('Category UUID'),
});

export function registerCategoryTools(server: McpServer, {api, request}: ToolContext): void {
  server.registerTool(
    'list_categories',
    {
      description: 'List all categories for the authenticated user',
      inputSchema: listCategoriesInput,
    },
    async (params, _extra) => {
      return callTool('list_categories', () => api.backend.category.getAll(params, request));
    },
  );

  server.registerTool(
    'get_category',
    {
      description: 'Get a single category by ID',
      inputSchema: idInput,
    },
    async ({id}, _extra) => {
      return callTool('get_category', () => api.backend.category.getById(id, request));
    },
  );

  server.registerTool(
    'create_category',
    {
      description: 'Create a new category',
      inputSchema: CreateOrUpdateCategoryPayload,
    },
    async (payload, _extra) => {
      return callTool('create_category', () => api.backend.category.create(payload, request));
    },
  );

  server.registerTool(
    'update_category',
    {
      description: 'Update an existing category',
      inputSchema: updateInput,
    },
    async ({id, ...payload}, _extra) => {
      return callTool('update_category', () => api.backend.category.updateById(id, payload, request));
    },
  );

  server.registerTool(
    'delete_category',
    {
      description: 'Delete a category by ID',
      inputSchema: idInput,
    },
    async ({id}, _extra) => {
      return callTool('delete_category', () => api.backend.category.deleteById(id, request));
    },
  );
}
