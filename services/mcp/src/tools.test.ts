import {Api} from '@budgetbuddyde/api';
import type {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import type {CallToolResult} from '@modelcontextprotocol/sdk/types.js';
import {beforeEach, describe, expect, it, vi} from 'vite-plus/test';
import {z} from 'zod';
import {registerAllTools} from './tools';
import {mcpToolNames} from './tools/names';

vi.mock('./lib/logger', () => ({logger: {child: () => ({debug: vi.fn(), info: vi.fn(), warn: vi.fn()})}}));
const api = new Api('http://backend.test');
const send = vi.fn<typeof fetch>();
const id = '019a1010-1111-7111-8111-111111111111';
const timestamp = '2026-10-05T10:00:00.000Z';
const category = {id, ownerId: 'owner-a', name: 'Food', description: null, createdAt: timestamp, updatedAt: timestamp};
const paymentMethod = {...category, provider: 'Bank', address: 'Account'};
const transaction = {
  id,
  ownerId: 'owner-a',
  categoryId: id,
  paymentMethodId: id,
  processedAt: timestamp,
  receiver: 'Market',
  transferAmount: -25,
  information: null,
  createdAt: timestamp,
  updatedAt: timestamp,
};
const expandedTransaction = {
  id,
  ownerId: 'owner-a',
  processedAt: timestamp,
  receiver: 'Market',
  transferAmount: -25,
  information: null,
  createdAt: timestamp,
  updatedAt: timestamp,
  category,
  paymentMethod,
};
const recurringPayment = {
  ...transaction,
  processedAt: undefined,
  executionPlan: 'monthly',
  startsOn: '2026-10-05',
  paused: false,
};
const expandedRecurringPayment = {
  ...expandedTransaction,
  processedAt: undefined,
  executionPlan: 'monthly',
  startsOn: '2026-10-05',
  paused: false,
};
const budget = {...category, type: 'e', budget: 100, balance: 75, categories: []};
const attachment = {
  id,
  ownerId: 'owner-a',
  fileName: 'receipt.png',
  fileExtension: 'png',
  contentType: 'image/png',
  location: 'receipts/receipt.png',
  createdAt: timestamp,
  signedUrl: 'https://storage.example.com/receipt.png',
};

interface ToolCase {
  name: string;
  input: Record<string, unknown>;
  method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  path: string;
  query?: Record<string, string>;
  body?: Record<string, unknown>;
  data: unknown;
}
const cases: ToolCase[] = [];
function addCrud(
  singular: string,
  plural: string,
  payload: Record<string, unknown>,
  entity: unknown,
  expanded = entity,
  mutationData: unknown = [entity],
  deleteData: unknown = [entity],
): void {
  const query = {from: 0, to: 5};
  const path =
    singular === 'payment_method' ? 'paymentMethod' : singular === 'recurring_payment' ? 'recurringPayment' : singular;
  const item = path + '/' + id;
  cases.push(
    {name: `list_${plural}`, input: query, method: 'GET', path, query: {from: '0', to: '5'}, data: [expanded]},
    {name: `get_${singular}`, input: {id}, method: 'GET', path: item, data: expanded},
    {name: `create_${singular}`, input: payload, method: 'POST', path, body: payload, data: mutationData},
    {
      name: `update_${singular}`,
      input: {id, ...payload},
      method: 'PUT',
      path: item,
      body: payload,
      data: mutationData,
    },
    {name: `delete_${singular}`, input: {id}, method: 'DELETE', path: item, data: deleteData},
  );
}
addCrud('category', 'categories', {name: 'Food', description: null}, category);
addCrud(
  'payment_method',
  'payment_methods',
  {name: 'Bank', provider: 'Bank', address: 'Account', description: null},
  paymentMethod,
);
addCrud(
  'budget',
  'budgets',
  {name: 'Food', type: 'e', budget: 100, categories: [], description: null},
  budget,
  budget,
  budget,
  null,
);
addCrud(
  'transaction',
  'transactions',
  {
    categoryId: id,
    paymentMethodId: id,
    processedAt: timestamp,
    receiver: 'Market',
    transferAmount: -25,
    information: null,
  },
  transaction,
  expandedTransaction,
);

addCrud(
  'recurring_payment',
  'recurring_payments',
  {
    categoryId: id,
    paymentMethodId: id,
    receiver: 'Rent',
    transferAmount: -25,
    information: null,
    executionPlan: 'monthly',
    startsOn: '2026-10-05',
    paused: false,
  },
  recurringPayment,
  expandedRecurringPayment,
);
cases.push(
  {
    name: 'list_recurring_payment_occurrences',
    input: {dateFrom: '2026-10-01', dateTo: '2026-10-31', includePaused: true, from: 0, to: 5},
    method: 'GET',
    path: 'recurringPayment/occurrences',
    query: {$dateFrom: '2026-10-01', $dateTo: '2026-10-31', $includePaused: 'true', from: '0', to: '5'},
    data: [{scheduledFor: '2026-10-05', recurringPayment: expandedRecurringPayment}],
  },
  {
    name: 'get_attachment',
    input: {id, ttl: 120},
    method: 'GET',
    path: 'attachment/' + id,
    query: {ttl: '120'},
    data: attachment,
  },
  {
    name: 'list_transaction_attachments',
    input: {transactionId: id, from: 0, to: 5},
    method: 'GET',
    path: 'transaction/' + id + '/attachments',
    query: {from: '0', to: '5'},
    data: [attachment],
  },
);

interface RegisteredTool {
  config: {description: string; inputSchema: z.ZodType | z.ZodRawShape};
  callback: (input: Record<string, unknown>, extra: unknown) => Promise<CallToolResult>;
}
function register(userId: string): Map<string, RegisteredTool> {
  const tools = new Map<string, RegisteredTool>();
  const registerTool = vi.fn((name: string, config: RegisteredTool['config'], callback: RegisteredTool['callback']) => {
    expect(tools.has(name)).toBe(false);
    tools.set(name, {config, callback});
  });
  registerAllTools({registerTool} as unknown as McpServer, {
    api,
    request: {headers: {authorization: 'Bearer ' + userId, 'content-type': 'application/json'}},
  });
  return tools;
}
function inputSchema(tool: RegisteredTool): z.ZodType {
  return tool.config.inputSchema instanceof z.ZodType ? tool.config.inputSchema : z.object(tool.config.inputSchema);
}
function response(data: unknown) {
  return {status: 200, message: 'Success', data, totalCount: 1, from: 'db'};
}
function text(result: CallToolResult): string {
  const content = result.content[0];
  expect(content.type).toBe('text');
  return (content as {type: 'text'; text: string}).text;
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('fetch', send);
});
afterEach(() => vi.unstubAllGlobals());

describe('MCP SDK tool contracts', () => {
  it('registers exactly the 28 public tool names without duplicates', () => {
    const tools = register('owner-a');
    expect(tools.size).toBe(28);
    expect([...tools.keys()].sort()).toEqual(cases.map(test => test.name).sort());
    expect([...tools.keys()].sort()).toEqual([...mcpToolNames].sort());
  });

  describe.each(cases)('$name', test => {
    it('exposes a serializable input schema and validates inputs before invocation', () => {
      const tool = register('owner-a').get(test.name)!;
      expect(tool.config.description).toBeTruthy();
      expect(z.toJSONSchema(inputSchema(tool)).type).toBe('object');
      expect(inputSchema(tool).safeParse(test.input).success).toBe(true);
      const invalid = {
        ...test.input,
        id: 'invalid-id',
        transactionId: 'invalid-id',
        name: 42,
        from: 'invalid-offset',
        dateFrom: 'invalid-date',
        transferAmount: 'invalid-amount',
      };
      expect(inputSchema(tool).safeParse(invalid).success).toBe(false);
      expect(send).not.toHaveBeenCalled();
    });

    it('sends authenticated SDK requests and preserves public response data', async () => {
      send.mockImplementation(async () => Response.json(response(test.data)));
      const tools = ['alice', 'bob'].map(owner => register(owner).get(test.name)!);
      expect(tools[0].config.inputSchema).toBe(tools[1].config.inputSchema);
      const results = await Promise.all(
        tools.map(tool => tool.callback(inputSchema(tool).parse(test.input) as Record<string, unknown>, {})),
      );
      expect(send).toHaveBeenCalledTimes(2);
      for (const [index, result] of results.entries()) {
        const [url, options] = send.mock.calls[index];
        const headers = new Headers(options?.headers);
        expect(headers.get('Authorization')).toBe('Bearer ' + ['alice', 'bob'][index]);
        const endpoint = new URL(String(url));
        expect(endpoint.origin + endpoint.pathname).toBe('http://backend.test/api/' + test.path);
        expect([...endpoint.searchParams].sort()).toEqual(Object.entries(test.query ?? {}).sort());
        expect(options?.method).toBe(test.method);
        if (test.body) {
          expect(headers.get('content-type')).toBe('application/json');
          expect(JSON.parse(String(options?.body))).toEqual(test.body);
        } else expect(options?.body).toBeUndefined();
        expect(result.isError).toBeUndefined();
        expect(JSON.parse(text(result))).toEqual(JSON.parse(JSON.stringify(response(test.data))));
      }
    });
    it('keeps private error details out of the tool response', async () => {
      send.mockResolvedValueOnce(new Response('private', {status: 404, statusText: 'private'}));
      const result = await register('a').get(test.name)!.callback(test.input, {});
      expect(result.isError).toBe(true);
      expect(text(result)).toBe('Error: Not Found');
    });
  });
  it('keeps ISO filters across timezone boundaries', async () => {
    send.mockResolvedValueOnce(Response.json(response([])));
    await register('a')
      .get('list_transactions')!
      .callback({$dateFrom: '2026-10-25T22:30:00Z', $dateTo: '2026-10-31'}, {});
    const params = new URL(String(send.mock.calls[0][0])).searchParams;
    expect(params.get('$dateFrom')).toBe('2026-10-25T22:30:00Z');
    expect(params.get('$dateTo')).toBe('2026-10-31');
  });
  it('rejects invalid successful responses and hides network failures', async () => {
    const tool = register('a').get('get_category')!;
    send.mockResolvedValueOnce(Response.json(response({id: 'invalid'})));
    expect(text(await tool.callback({id}, {}))).toBe('Error: Bad Request');
    send.mockRejectedValueOnce(new Error('secret'));
    expect(text(await tool.callback({id}, {}))).toBe('Error: Internal Server Error');
  });
});
