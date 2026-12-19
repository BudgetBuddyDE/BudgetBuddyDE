import {STATUS_CODES} from 'node:http';
import {type Api, BackendError, type TResult} from '@budgetbuddyde/api';
import type {CallToolResult} from '@modelcontextprotocol/sdk/types.js';
import {ZodError} from 'zod';

export interface ToolContext {
  api: Api;
  request: RequestInit;
}

export async function callTool<T>(operation: () => Promise<TResult<T>>): Promise<CallToolResult> {
  try {
    const [data, error] = await operation();
    if (error) throw error;
    return {content: [{type: 'text', text: JSON.stringify(data, null, 2)}]};
  } catch (error) {
    const status =
      error instanceof BackendError
        ? error.statusCode
        : error instanceof Error && error.cause instanceof ZodError
          ? 400
          : 500;
    return {isError: true, content: [{type: 'text', text: 'Error: ' + (STATUS_CODES[status] ?? 'Request failed')}]};
  }
}
