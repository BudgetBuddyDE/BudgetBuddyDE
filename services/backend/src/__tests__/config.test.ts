import {createServer} from 'node:http';
import {BackendConfig} from '@budgetbuddyde/core/config/BackendConfig';
import {EnvironmentNotSetError} from '@budgetbuddyde/core/error/EnvironmentNotSetError';
import cors from 'cors';
import {describe, expect, it} from 'vite-plus/test';
import {AppConfig} from '../config';

function createConfig(environment: NodeJS.ProcessEnv = {}): AppConfig {
  return AppConfig.fromEnvironment({
    DATABASE_URL: 'postgres://localhost/budgetbuddy',
    AUTH_SECRET: 'unit-test-secret-at-least-thirty-two-characters',
    RESEND_API_KEY: 're_test',
    ...environment,
  });
}

describe('AppConfig', () => {
  it('rejects untrusted browser origins during preflight requests', async () => {
    const config = createConfig({
      NODE_ENV: 'production',
      BASE_URL: 'https://api.example.test',
      TRUSTED_ORIGINS: 'https://app.example.test',
    });
    const corsMiddleware = cors(config.cors);
    const server = createServer((request, response) => corsMiddleware(request, response, () => response.end()));
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));

    try {
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('Expected an ephemeral TCP port');
      const response = await fetch(`http://127.0.0.1:${address.port}/api/transactions`, {
        method: 'OPTIONS',
        headers: {
          Origin: 'https://app.example.test',
          'Access-Control-Request-Method': 'GET',
          'Access-Control-Request-Headers': 'X-Api-Key',
        },
      });

      expect(response.status).toBe(204);
      expect(response.headers.get('access-control-allow-origin')).toBe('https://app.example.test');
      expect(response.headers.get('access-control-allow-headers')).toContain('X-Api-Key');

      const untrusted = await fetch(`http://127.0.0.1:${address.port}/api/transactions`, {
        method: 'OPTIONS',
        headers: {
          Origin: 'https://evil.example.test',
          'Access-Control-Request-Method': 'GET',
          'Access-Control-Request-Headers': 'X-Api-Key',
        },
      });
      expect(untrusted.headers.has('access-control-allow-origin')).toBe(false);
    } finally {
      await new Promise<void>((resolve, reject) => server.close(error => (error ? reject(error) : resolve())));
    }
  });

  it('extends BackendConfig and applies backend defaults', () => {
    const config = createConfig({PORT: '9010', TIMEZONE: 'UTC'});

    expect(config).toBeInstanceOf(BackendConfig);
    expect(config.port).toBe(9010);
    expect(config.timezone).toBe('UTC');
    expect(config.jobs.recurringPayments.timezone).toBe('UTC');
    expect(config.jobs.reportEmails.timezone).toBe('UTC');
    expect(config.jobs.reportEmails.schedule).toBe('0 2 * * *');
    expect(config.reports).toMatchObject({
      enabled: false,
      from: 'Acme <onboarding@resend.dev>',
      maxTransactions: 10_000,
      maxExecutions: 10_000,
      maxWorkbookBytes: 10 * 1024 * 1024,
      userBatchSize: 25,
      dataConcurrency: 4,
      workbookConcurrency: 2,
      deliveryConcurrency: 4,
      leaseTimeoutMinutes: 15,
      workerPoolSize: 2,
      workerQueueSize: 8,
      unsubscribeRateLimit: {
        enabled: false,
        keyPrefix: 'rate-limit:@budgetbuddyde/backend:report-unsubscribe:',
        options: expect.objectContaining({limit: 30, windowMs: 15 * 60 * 1000, statusCode: 429}),
      },
    });
    expect(config.auth.baseUrl).toBe('http://localhost:9010');
    expect(config.auth.redis).toEqual({url: undefined, database: 0});
    expect(config.auth.trustedOrigins).toEqual(['http://localhost:3000']);
  });

  it('builds production CORS origins from trimmed environment values', () => {
    const config = createConfig({
      NODE_ENV: 'production',
      BASE_URL: 'https://backend.budget-buddy.de',
      TRUSTED_ORIGINS: ' https://budget-buddy.de , https://demo.budget-buddy.de ',
      REDIS_URL: 'redis://localhost:6379',
    });

    expect(config.cors.origin).toEqual(['https://budget-buddy.de', 'https://demo.budget-buddy.de']);
    expect(config.rateLimit.enabled).toBe(true);
    expect(config.exportRateLimit.enabled).toBe(true);
  });

  it('uses Redis database zero and enables the cache when Redis is configured', () => {
    const config = createConfig({REDIS_URL: 'redis://localhost:6379', REDIS_DB: '0'});

    expect(config.redis).toEqual({url: 'redis://localhost:6379', database: 0});
    expect(config.cache.enabled).toBe(true);
    expect(config.getRequiredRedisConfig()).toEqual({url: 'redis://localhost:6379', database: 0});
  });

  it('keeps Redis optional until a Redis consumer requires it', () => {
    const config = createConfig();

    expect(config.redis.url).toBeUndefined();
    expect(config.cache.enabled).toBe(false);
    expect(
      createConfig({
        NODE_ENV: 'production',
        BASE_URL: 'https://backend.example',
        TRUSTED_ORIGINS: 'https://app.example',
      }).rateLimit.enabled,
    ).toBe(false);
    expect(() => config.getRequiredRedisConfig()).toThrow(EnvironmentNotSetError);
  });

  it('reports every missing object-storage setting when attachments require it', () => {
    const config = createConfig();

    expect(() => config.getRequiredObjectStorageConfig()).toThrow(
      'AWS_ENDPOINT_URL, AWS_S3_BUCKET_NAME, AWS_DEFAULT_REGION, AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY',
    );
  });

  it('returns complete object-storage settings only when all required values are configured', () => {
    const config = createConfig({
      AWS_ENDPOINT_URL: 'http://localhost:9001',
      AWS_S3_BUCKET_NAME: 'attachments',
      AWS_DEFAULT_REGION: 'eu-central-1',
      AWS_ACCESS_KEY_ID: 'access-key',
      AWS_SECRET_ACCESS_KEY: 'secret-key',
    });

    expect(config.getRequiredObjectStorageConfig()).toEqual({
      endpoint: 'http://localhost:9001',
      bucketName: 'attachments',
      region: 'eu-central-1',
      accessKeyId: 'access-key',
      secretAccessKey: 'secret-key',
      forcePathStyle: false,
    });
  });

  it('rejects blank required environment values', () => {
    expect(() => createConfig({DATABASE_URL: '  '})).toThrow(EnvironmentNotSetError);
  });

  it('parses report email configuration and validates limits', () => {
    const secret = 'dedicated-report-test-secret-0123456789';
    expect(() => createConfig({AUTH_SECRET: secret, REPORT_UNSUBSCRIBE_SECRET: secret})).toThrow('dedicated secret');
    expect(() =>
      createConfig({
        NODE_ENV: 'production',
        BASE_URL: 'http://api.example.org',
        TRUSTED_ORIGINS: 'https://app.example.org',
        REPORT_EMAILS_ENABLED: 'true',
        REPORT_UNSUBSCRIBE_SECRET: secret,
      }),
    ).toThrow('HTTPS');
    const config = createConfig({
      REPORT_EMAILS_ENABLED: 'true',
      REPORT_UNSUBSCRIBE_SECRET: 'unsubscribe-secret-unit-test-0123456789',
      REPORT_EMAIL_FROM: 'Reports <reports@example.test>',
      REPORT_MAX_TRANSACTIONS: '20',
      REPORT_MAX_EXECUTIONS: '30',
      REPORT_MAX_WORKBOOK_BYTES: '4096',
      REPORT_USER_BATCH_SIZE: '5',
      REPORT_DATA_CONCURRENCY: '6',
      REPORT_WORKBOOK_CONCURRENCY: '7',
      REPORT_DELIVERY_CONCURRENCY: '8',
      REPORT_LEASE_TIMEOUT_MINUTES: '9',
      REPORT_WORKER_POOL_SIZE: '3',
      REPORT_WORKER_QUEUE_SIZE: '4',
    });
    expect(config.reports).toEqual({
      enabled: true,
      from: 'Reports <reports@example.test>',
      unsubscribeSecret: 'unsubscribe-secret-unit-test-0123456789',
      maxTransactions: 20,
      maxExecutions: 30,
      maxWorkbookBytes: 4096,
      userBatchSize: 5,
      dataConcurrency: 6,
      workbookConcurrency: 7,
      deliveryConcurrency: 8,
      leaseTimeoutMinutes: 9,
      workerPoolSize: 3,
      workerQueueSize: 4,
      unsubscribeRateLimit: {
        enabled: false,
        keyPrefix: 'rate-limit:@budgetbuddyde/backend:report-unsubscribe:',
        options: expect.objectContaining({limit: 30, windowMs: 15 * 60 * 1000, statusCode: 429}),
      },
    });
    expect(() => createConfig({REPORT_EMAILS_ENABLED: 'true'})).toThrow(EnvironmentNotSetError);
    expect(() => createConfig({REPORT_UNSUBSCRIBE_SECRET: 'too-short'})).toThrow('32 printable ASCII');
    expect(() => createConfig({REPORT_UNSUBSCRIBE_SECRET: 'replace-with-a-dedicated-random-secret-123'})).toThrow(
      'example placeholder',
    );
    expect(() => createConfig({REPORT_MAX_TRANSACTIONS: '0'})).toThrow('positive integer');
    expect(() => createConfig({REPORT_MAX_TRANSACTIONS: 'abc'})).toThrow('positive integer');
    const production = createConfig({
      NODE_ENV: 'production',
      BASE_URL: 'https://api.example.test',
      TRUSTED_ORIGINS: 'https://app.example.test',
    });
    expect(production.reports.from).toBe('Reports <reports@mail.budget-buddy.de>');
    expect(production.reports.unsubscribeRateLimit.enabled).toBe(true);
  });
});

describe('integrated authentication configuration', () => {
  it('requires auth credentials and a public production URL', () => {
    for (const name of ['AUTH_SECRET', 'RESEND_API_KEY']) {
      expect(() => createConfig({[name]: ' '})).toThrow(EnvironmentNotSetError);
    }
    expect(() => createConfig({NODE_ENV: 'production'})).toThrow('TRUSTED_ORIGINS');
    expect(() => createConfig({NODE_ENV: 'production', TRUSTED_ORIGINS: 'https://app.example'})).toThrow('BASE_URL');
  });

  it('uses a complete URL unchanged and does not append a second port', () => {
    const config = createConfig({BASE_URL: 'http://localhost:9010/', PORT: '9999'});
    expect(config.auth.baseUrl).toBe('http://localhost:9010');
  });

  it.each([
    'ftp://backend.example',
    'https://backend.example/api/auth',
    'https://backend.example?query=1',
    'https://backend.example/#fragment',
    'https://user:password@backend.example',
  ])('rejects an invalid public origin %s', BASE_URL => {
    expect(() => createConfig({BASE_URL})).toThrow('BASE_URL must be an HTTP(S) origin');
  });

  it('keeps auth storage independent from domain Redis', () => {
    const config = createConfig({
      REDIS_URL: 'redis://domain:6379',
      REDIS_DB: '3',
      AUTH_REDIS_URL: 'redis://auth:6379',
      AUTH_REDIS_DB: '2',
    });
    expect(config.redis).toEqual({url: 'redis://domain:6379', database: 3});
    expect(config.auth.redis).toEqual({url: 'redis://auth:6379', database: 2});
    expect(createConfig({REDIS_URL: 'redis://domain:6379'}).auth.redis.url).toBeUndefined();
  });

  it('retains independent production rate limits with either Redis connection', () => {
    const config = createConfig({
      NODE_ENV: 'production',
      BASE_URL: 'https://backend.example',
      TRUSTED_ORIGINS: 'https://app.example',
      AUTH_REDIS_URL: 'redis://auth:6379',
    });
    expect(config.auth.rateLimit.enabled).toBe(true);
    expect(config.auth.rateLimit.options).toMatchObject({limit: 500, windowMs: 300000});
    expect(config.auth.exportRateLimit.options).toMatchObject({limit: 2, windowMs: 900000, passOnStoreError: false});
    expect(config.rateLimit.enabled).toBe(false);
    expect(config.rateLimit.options.limit).toBe(300);
  });

  it('reads auth switches and trims social credentials', () => {
    const config = createConfig({
      DISABLE_SIGNUP: 'true',
      DISABLE_CSRF_CHECK: 'true',
      GITHUB_CLIENT_ID: ' github-id ',
      GITHUB_CLIENT_SECRET: ' github-secret ',
      GOOGLE_CLIENT_ID: ' google-id ',
      GOOGLE_CLIENT_SECRET: ' google-secret ',
    });
    expect(config.auth).toMatchObject({
      disableSignUp: true,
      disableCsrfCheck: true,
      socialProviders: {
        github: {clientId: 'github-id', clientSecret: 'github-secret'},
        google: {clientId: 'google-id', clientSecret: 'google-secret'},
      },
    });
    expect(config.cors.allowedHeaders).toContain('X-Api-Key');
  });
});
