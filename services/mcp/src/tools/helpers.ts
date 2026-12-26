import {STATUS_CODES} from 'node:http';
import {type Api, BackendError, type TResult} from '@budgetbuddyde/api';
import {operation as span} from '@budgetbuddyde/logger/node';
import type {CallToolResult} from '@modelcontextprotocol/sdk/types.js';
import {ZodError} from 'zod';
import {logger} from '../lib/logger';

const toolLogger = logger.child({module: 'mcp.tools'});

export interface ToolContext {
  api: Api;
  request: RequestInit;
}

export async function callTool<T>(name: string, operation: () => Promise<TResult<T>>): Promise<CallToolResult> {
  return span('mcp.tool.' + name, async () => {
    try {
      const [data, error] = await operation();
      if (error) throw error;
      toolLogger.info('Tool completed', {tool: name});
      return {content: [{type: 'text', text: JSON.stringify(data, null, 2)}]};
    } catch (error) {
      const status =
        error instanceof BackendError
          ? error.statusCode
          : error instanceof Error && error.cause instanceof ZodError
            ? 400
            : 500;
      toolLogger.warn('Tool failed', error instanceof Error ? error : new Error('Unknown tool error'), {
        tool: name,
        responseCode: status,
      });
      return {isError: true, content: [{type: 'text', text: 'Error: ' + (STATUS_CODES[status] ?? 'Request failed')}]};
    }
  });
}
