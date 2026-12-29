import fs from 'node:fs';
import {stripVTControlCharacters} from 'node:util';
import {logs} from '@opentelemetry/api';
import {afterEach, describe, expect, it, vi} from 'vite-plus/test';
import {createServiceLogger, pseudonym} from './node';

describe('account pseudonyms', () => {
  it('separates users and key generations without exposing the account', () => {
    const key = 'x'.repeat(32);
    const id = pseudonym('test-account', key);
    expect(id).toMatch(/^usr_[a-f0-9]{64}$/);
    expect(pseudonym('test-account', key)).toBe(id);
    expect(pseudonym('test-account', 'y'.repeat(32))).not.toBe(id);
    expect(pseudonym('another-account', key)).not.toBe(id);
    expect(pseudonym('test-account', 'short')).toBeUndefined();
    expect(pseudonym('', key)).toBeUndefined();
  });
});

describe('service outputs', () => {
  afterEach(() => vi.restoreAllMocks());

  it('formats the local error, stack and cause but exports only the restricted event', () => {
    const emit = vi.fn();
    vi.spyOn(logs, 'getLogger').mockReturnValue({emit});
    const chunks: string[] = [];
    vi.spyOn(fs, 'writeSync').mockImplementation((_fd, chunk) => {
      chunks.push(String(chunk));
      return chunk.length;
    });
    const logger = createServiceLogger({service: 'test', version: '1', runtime: 'development'}, 'debug');
    const cause = Object.assign(new Error('Connection refused'), {code: 'ECONNREFUSED'});
    const error = new Error('demo', {cause});
    logger.error('Error handling /error route: %o', error, {module: 'server', operation: 'connect', retryCount: 3});
    logger.info('Listening on %d', 9000);
    logger.info('HTTP 500: Pr\u00fcfung! %s', 'Redis');
    logger.error(error);
    logger.child({module: 'auth'}).error('Authentication failed', new Error('PRIVATE'));
    logger
      .child({module: 'auth'})
      .error('Better Auth: Session lookup failed', new Error('PRIVATE', {cause: new Error('PRIVATE')}), {
        authStage: 'better-auth',
        authReason: 'service_unavailable',
        authLevel: 'error',
      });
    logger.error('Request failed', Object.assign(new Error('PRIVATE'), {body: 'PRIVATE', type: 'entity.parse.failed'}));
    logger.debug('Options %o', {active: true, nested: {token: 'PRIVATE', transaction: {name: 'PRIVATE'}}});
    const stdout = stripVTControlCharacters(chunks.join(''));
    expect(stdout).toContain('Error handling /error route: Error: demo');
    expect(stdout).toContain('node.spec.ts:');
    expect(stdout).toContain('Connection refused');
    expect(stdout).toContain('Better Auth: Session lookup failed');
    expect(stdout).toContain('authReason: "service_unavailable"');
    expect(stdout).toContain('"type": "Error"');
    expect(stdout).not.toContain('"type": "Object"');
    expect(stdout).toContain('ECONNREFUSED');
    expect(stdout).toContain('Listening on 9000');
    expect(stdout).toContain('HTTP 500: Pr\u00fcfung! Redis');
    expect(stdout).toContain('"active":true');
    expect(stdout).toContain('retryCount: 3');
    expect(stdout).not.toContain('PRIVATE');
    expect(emit.mock.calls[0][0]).toMatchObject({
      body: 'Error handling /error route',
      attributes: {module: 'server', error_type: 'Error'},
    });
    expect(JSON.stringify(emit.mock.calls)).not.toMatch(
      /demo|refused|ECONNREFUSED|9000|Redis|PRIVATE|node.spec|active|retryCount|connect/,
    );
  });

  it('keeps production JSON structured, rejects field spoofing and respects silent', () => {
    const records = capture();
    const service = {service: 'test', version: '1', runtime: 'production'};
    const logger = createServiceLogger(service);
    const error = Object.assign(new Error('PRIVATE'), {code: 'ECONNREFUSED', cause: new Error('PRIVATE')});
    logger.error('Error handling /error route: %o', error, {module: 'server', safeMessage: true, err: 'PRIVATE'});
    logger.error('Failed %s %O', 'PRIVATE', {active: 'PRIVATE'});
    logger.error(error);
    createServiceLogger(service, 'silent').error('Skipped');
    expect(records).toHaveLength(3);
    expect(records[0]).toMatchObject({
      msg: 'Error handling /error route',
      err: {type: 'Error', code: 'ECONNREFUSED'},
      module: 'server',
    });
    expect(JSON.stringify(records)).not.toMatch(/PRIVATE|stack|cause|node.spec/);
  });

  function capture() {
    const records: Record<string, unknown>[] = [];
    vi.spyOn(process.stdout, 'write').mockImplementation(chunk => {
      records.push(JSON.parse(String(chunk)));
      return true;
    });
    return records;
  }

  it('forwards validated auth fields and drops arbitrary or sensitive values', () => {
    const records = capture();
    const logger = createServiceLogger({service: 'test', version: '1', runtime: 'production'}, 'debug');
    logger.info('MCP auth exchange completed', {
      authStage: 'exchange',
      authMethod: 'oauth',
      authScheme: 'dpop',
      authOutcome: 'succeeded',
      authReason: 'invalid_credential',
      authLevel: 'info',
      scopeCount: 3,
      missingScopeCount: 1,
      upstreamStatus: 200,
      delegationTtlSeconds: 30,
      requiredScope: 'mcp:tools mcp:read',
      scopes: 'mcp:tools mcp:read offline_access',
      arbitrary: 'private',
      cookie: 'private-cookie',
    });
    logger.info('Invalid auth values', {
      authStage: 'private-stage',
      authMethod: 'private-method',
      scopeCount: Number.NaN,
      requiredScope: 'private-scope',
      scopes: 'mcp:tools private-scope',
    });
    expect(records[0]).toMatchObject({
      authStage: 'exchange',
      authMethod: 'oauth',
      authScheme: 'dpop',
      authOutcome: 'succeeded',
      authReason: 'invalid_credential',
      authLevel: 'info',
      scopeCount: 3,
      missingScopeCount: 1,
      upstreamStatus: 200,
      delegationTtlSeconds: 30,
      requiredScope: 'mcp:tools mcp:read',
      scopes: 'mcp:tools mcp:read offline_access',
      msg: 'MCP auth exchange completed',
    });
    expect(records[0]).not.toHaveProperty('arbitrary');
    expect(records[0]).not.toHaveProperty('cookie');
    expect(records[1]).not.toHaveProperty('authStage');
    expect(records[1]).not.toHaveProperty('authMethod');
    expect(records[1]).not.toHaveProperty('scopeCount');
    expect(records[1]).not.toHaveProperty('requiredScope');
    expect(records[1]).not.toHaveProperty('scopes');
  });

  it('forwards allowlisted report job metadata and drops arbitrary fields', () => {
    const records = capture();
    const logger = createServiceLogger({service: 'test', version: '1', runtime: 'production'}, 'debug');
    logger.info('Report delivery completed', {
      deliveryId: '11111111-1111-4111-8111-111111111111',
      periodKey: '2026-11',
      status: 'sent',
      errorCode: 'EMAIL_DELIVERY_FAILED',
      transactionCount: 12,
      executionCount: 3,
      durationMs: 45,
      ownerId: 'raw-user-id',
      email: 'ada@example.com',
      amount: 123.45,
    });
    expect(records[0]).toMatchObject({
      deliveryId: '11111111-1111-4111-8111-111111111111',
      periodKey: '2026-11',
      status: 'sent',
      errorCode: 'EMAIL_DELIVERY_FAILED',
      transactionCount: 12,
      executionCount: 3,
      durationMs: 45,
    });
    expect(records[0]).not.toHaveProperty('ownerId');
    expect(records[0]).not.toHaveProperty('email');
    expect(records[0]).not.toHaveProperty('amount');
    vi.restoreAllMocks();
  });

  it('sanitizes the error message and forwards the upstream status', () => {
    const records = capture();
    const logger = createServiceLogger({service: 'test', version: '1', runtime: 'production'}, 'debug');
    logger.warn('Report delivery failed', {
      errorCode: 'EMAIL_DELIVERY_FAILED',
      errorMessage: 'Invalid from address\nContact ada@example.com\t' + 'x'.repeat(400),
      upstreamStatus: 403,
    });
    expect(records[0]).toMatchObject({errorCode: 'EMAIL_DELIVERY_FAILED', upstreamStatus: 403});
    expect(records[0]?.errorMessage).toMatch(/^Invalid from address Contact \[REDACTED\] x+\.\.\.$/);
    expect(String(records[0]?.errorMessage)).toHaveLength(300);
    expect(records[0]?.errorMessage).not.toContain('ada@example.com');
    vi.restoreAllMocks();
  });
});
