import {EventEmitter} from 'node:events';
import {identify} from '@budgetbuddyde/logger/node';
import type {Request, Response} from 'express';
import {logRequest} from './logRequest.middleware';
import {callTool} from '../tools/helpers';

vi.mock('../config', () => ({
  config: {service: 'mcp', version: '1', runtime: 'production', log: {level: 'debug'}},
}));

// Pino selects its stdout destination when the service logger is created.
const records = vi.hoisted(() => {
  const records: Record<string, unknown>[] = [];
  vi.spyOn(process.stdout, 'write').mockImplementation(chunk => {
    records.push(JSON.parse(String(chunk)));
    return true;
  });
  return records;
});
afterAll(() => vi.restoreAllMocks());
beforeEach(() => {
  records.length = 0;
});

function begin(statusCode: number, id?: string, next = () => {}) {
  const req = {method: 'POST', path: '/mcp', headers: {'x-request-id': id, authorization: 'private-token'}};
  const res = Object.assign(new EventEmitter(), {statusCode, setHeader: vi.fn()});
  logRequest(req as unknown as Request, res as unknown as Response, next);
  return res;
}

it.each([
  [200, 20],
  [302, 20],
  [401, 40],
  [503, 50],
])('logs HTTP %i exactly once', (responseCode, level) => {
  const now = vi.spyOn(performance, 'now').mockReturnValueOnce(10).mockReturnValue(52.5);
  const res = begin(responseCode, 'abc_123-X');
  expect(res.setHeader).toHaveBeenCalledWith('X-Request-Id', 'abc_123-X');
  res.emit('finish');
  res.emit('close');
  now.mockRestore();
  expect(records).toEqual([
    expect.objectContaining({
      level,
      responseCode,
      requestId: 'abc_123-X',
      module: 'request',
      method: 'POST',
      route: '/mcp',
      durationMs: 42.5,
      msg: 'Request completed',
    }),
  ]);
});

it.each([undefined, 'bad/id', 'x'.repeat(65)])('replaces %s and records an abort once', id => {
  const res = begin(200, id);
  res.emit('close');
  res.emit('finish');
  const requestId = res.setHeader.mock.calls[0][1];
  expect(requestId).toMatch(/^[a-f0-9-]{36}$/);
  expect(records).toEqual([expect.objectContaining({requestId, responseCode: 499, level: 40, msg: 'Request aborted'})]);
});

it('isolates concurrent tool and request logs and omits credentials and results', async () => {
  await Promise.all(
    ['a', 'b'].map(async id => {
      let tool;
      const res = begin(200, id, () => {
        identify('usr_' + id.repeat(64));
        tool = callTool('example_tool', async () => ['private-balance', null]);
      });
      await tool;
      res.emit('finish');
    }),
  );
  for (const id of ['a', 'b']) {
    const context = {requestId: id, user_pseudonym: 'usr_' + id.repeat(64)};
    expect(records).toContainEqual(expect.objectContaining({...context, module: 'mcp.tools', tool: 'example_tool'}));
    expect(records).toContainEqual(expect.objectContaining({...context, module: 'request'}));
  }
  expect(JSON.stringify(records)).not.toContain('private-');
});

it('logs a failed tool without exporting the exception message or cause', async () => {
  await callTool('example_tool', async () => {
    throw new TypeError('private-value', {cause: new Error('private-cause')});
  });
  expect(records).toEqual([expect.objectContaining({msg: 'Tool failed', responseCode: 500, err: {type: 'TypeError'}})]);
  expect(JSON.stringify(records)).not.toMatch(/private-|stack/);
});
