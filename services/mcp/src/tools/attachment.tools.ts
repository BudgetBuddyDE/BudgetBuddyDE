import {Attachment, SignedAttachmentUrlTTL} from '@budgetbuddyde/api/schemas';
import type {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {z} from 'zod';
import {callTool, type ToolContext} from './helpers';

export function registerAttachmentTools(server: McpServer, {api, request}: ToolContext): void {
  server.registerTool(
    'get_attachment',
    {
      description: 'Retrieve a single attachment by ID (returns the attachment metadata and a signed URL)',
      inputSchema: {
        id: Attachment.shape.id.describe('Attachment UUID (v7)'),
        ttl: SignedAttachmentUrlTTL.optional().describe('Signed URL TTL in seconds (60–3600, default: 900)'),
      },
    },
    async ({id, ttl}, _extra) => {
      return callTool('get_attachment', () => api.backend.attachment.getById(id, {ttl}, request));
    },
  );

  server.registerTool(
    'list_transaction_attachments',
    {
      description: 'List attachments for a specific transaction',
      inputSchema: {
        transactionId: z.string().uuid().describe('Transaction UUID'),
        from: z.number().optional().describe('Offset for pagination'),
        to: z.number().optional().describe('Limit for pagination'),
      },
    },
    async ({transactionId, ...query}, _extra) => {
      return callTool('list_transaction_attachments', () =>
        api.backend.transaction.getTransactionAttachments(transactionId, query, request),
      );
    },
  );
}
