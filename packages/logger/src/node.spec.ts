import {describe, expect, it, vi} from 'vite-plus/test';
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

describe('safe auth log fields', () => {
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
    vi.restoreAllMocks();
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
    expect(records[0]?.errorMessage).toMatch(/^Invalid from address Contact \[REDACTED_EMAIL\] x+\.\.\.$/);
    expect(String(records[0]?.errorMessage)).toHaveLength(300);
    expect(records[0]?.errorMessage).not.toContain('ada@example.com');
    vi.restoreAllMocks();
  });
});
