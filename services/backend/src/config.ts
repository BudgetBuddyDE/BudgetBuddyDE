import {ATTACHMENT_CONTENT_TYPES} from '@budgetbuddyde/api/attachment';
import {
  BackendConfig,
  type BackendConfigOptions,
  getOptionalEnvironmentValue,
  getPort,
  getRedisDatabase,
  getRuntime,
  getTrustedOrigins,
  getTrustProxy,
} from '@budgetbuddyde/core/config/BackendConfig';
import {EnvironmentNotSetError} from '@budgetbuddyde/core/error/EnvironmentNotSetError';
import {getLogLevel, type LogThreshold} from '@budgetbuddyde/logger';
import type {CorsOptions} from 'cors';
import 'dotenv/config';
import type {Options as RateLimitOptions} from 'express-rate-limit';
import {name, version} from '../package.json';
import {HTTPStatusCode} from './models/HttpStatusCode';

function getRequiredEnvironmentValue(environment: NodeJS.ProcessEnv, name: string): string {
  const value = getOptionalEnvironmentValue(environment, name);
  if (value === undefined) throw new EnvironmentNotSetError(name);
  return value;
}

function getPositiveInteger(environment: NodeJS.ProcessEnv, name: string, fallback: number): number {
  const raw = getOptionalEnvironmentValue(environment, name);
  if (raw === undefined) return fallback;
  if (!/^\d+$/.test(raw)) throw new Error(`${name} must be a positive integer`);
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value <= 0) throw new Error(`${name} must be a positive integer`);
  return value;
}

/** Complete, centrally constructed runtime configuration for the backend service. */
export class AppConfig extends BackendConfig {
  public readonly auth: {
    baseUrl: string;
    secret: string;
    trustedOrigins: string[];
    disableCsrfCheck: boolean;
    disableSignUp: boolean;
    socialProviders: {
      github: {clientId?: string; clientSecret?: string};
      google: {clientId?: string; clientSecret?: string};
    };
    redis: {url?: string; database: number};
    rateLimit: AppConfig['rateLimit'];
    exportRateLimit: AppConfig['exportRateLimit'];
  };
  public readonly mcp: {resource: string; webOrigin: string; serviceSecret?: string};
  public readonly email: {resendApiKey: string};
  public readonly database: {
    connectionString: string;
    connectionTimeoutMillis: number;
    maxConnections: number;
  };
  public readonly redis: {
    url?: string;
    database: number;
  };
  public readonly objectStorage: {
    endpoint?: string;
    bucketName?: string;
    region?: string;
    accessKeyId?: string;
    secretAccessKey?: string;
    forcePathStyle: boolean;
  };
  public readonly log: {
    level: LogThreshold;
  };
  public readonly cors: CorsOptions;
  /** Express `trust proxy` setting for the deployment topology. */
  public readonly trustProxy: boolean | number | string;
  public readonly rateLimit: {
    enabled: boolean;
    keyPrefix: string;
    options: Partial<RateLimitOptions>;
  };
  public readonly exportRateLimit: {
    enabled: boolean;
    keyPrefix: string;
    options: Partial<RateLimitOptions>;
  };
  public readonly export: {
    /** Maximum size in bytes of a generated application export archive. */
    maxBytes: number;
    /** Maximum number of attachment objects downloaded from storage concurrently. */
    attachmentConcurrency: number;
  };
  public readonly pagination: {
    /** Upper bound for the `to - from` window accepted by list endpoints. */
    maxPageSize: number;
  };
  public readonly timezone: string;
  public readonly reports: {
    enabled: boolean;
    from: string;
    unsubscribeSecret?: string;
    maxTransactions: number;
    maxExecutions: number;
    maxWorkbookBytes: number;
    userBatchSize: number;
    dataConcurrency: number;
    workbookConcurrency: number;
    deliveryConcurrency: number;
    leaseTimeoutMinutes: number;
    workerPoolSize: number;
    workerQueueSize: number;
    unsubscribeRateLimit: {
      enabled: boolean;
      keyPrefix: string;
      options: Partial<RateLimitOptions>;
    };
  };
  public readonly jobs: {
    recurringPayments: {
      name: string;
      schedule: string;
      timezone: string;
    };
    reportEmails: {
      name: string;
      schedule: string;
      timezone: string;
    };
  };
  public readonly cache: {
    /** Globally enable or disable caching. When false, no caching occurs regardless of Redis availability. */
    enabled: boolean;
    keyPrefix: string;
    /** Per-route cache configuration. Only listed routes are cached. */
    routes: {
      /** Express path prefix to match, e.g. '/api/category' */
      path: string;
      /** Time-to-live in seconds */
      ttl: number;
      /** Optional custom prefix for the cache key. Defaults to `path`. */
      cacheKeyPrefix?: string;
    }[];
  };
  public readonly attachments: {
    cacheNamespace: string;
    signedUrlTtlSeconds: number;
    transactionPreviewLimit: number;
    allowedContentTypes: ReadonlySet<string>;
    octetStreamAllowedExtensions: ReadonlySet<string>;
    mimeTypeOverrides: Readonly<Record<string, string>>;
    upload: {
      maxFilesPerRequest: number;
      maxFileSizeBytes: number;
      /** Maximum combined size in bytes of a single multipart upload request. */
      maxRequestSizeBytes: number;
      /** Maximum number of files processed and uploaded concurrently. */
      processingConcurrency: number;
    };
    pagination: {
      defaultPageSize: number;
      maxPageSize: number;
    };
    imageOptimization: {
      maxDimensionPx: number;
      /** Rejects decoded images above this pixel count to prevent decompression bombs. */
      maxInputPixels: number;
      mimeTypes: ReadonlySet<string>;
      jpegQuality: number;
      pngCompressionLevel: number;
      webpQuality: number;
    };
  };

  constructor({
    auth,
    email,
    mcp,
    database,
    redis,
    objectStorage,
    log,
    cors,
    trustProxy,
    rateLimit,
    exportRateLimit,
    export: exportConfig,
    pagination,
    timezone,
    reports,
    jobs,
    cache,
    attachments,
    ...backendConfig
  }: BackendConfigOptions &
    Pick<
      AppConfig,
      | 'auth'
      | 'mcp'
      | 'email'
      | 'database'
      | 'redis'
      | 'objectStorage'
      | 'log'
      | 'cors'
      | 'trustProxy'
      | 'rateLimit'
      | 'exportRateLimit'
      | 'export'
      | 'pagination'
      | 'timezone'
      | 'reports'
      | 'jobs'
      | 'cache'
      | 'attachments'
    >) {
    super(backendConfig);
    this.auth = auth;
    this.email = email;
    this.mcp = mcp;
    this.database = database;
    this.redis = redis;
    this.objectStorage = objectStorage;
    this.log = log;
    this.cors = cors;
    this.trustProxy = trustProxy;
    this.rateLimit = rateLimit;
    this.exportRateLimit = exportRateLimit;
    this.export = exportConfig;
    this.pagination = pagination;
    this.timezone = timezone;
    this.reports = reports;
    this.jobs = jobs;
    this.cache = cache;
    this.attachments = attachments;
  }

  /** Builds the backend configuration from a process environment. */
  static fromEnvironment(environment: NodeJS.ProcessEnv = process.env): AppConfig {
    const runtime = getRuntime(environment.NODE_ENV);
    const service = name;
    const timezone = getOptionalEnvironmentValue(environment, 'TIMEZONE') ?? 'Europe/Berlin';
    const redisUrl = getOptionalEnvironmentValue(environment, 'REDIS_URL');
    const authRedisUrl = getOptionalEnvironmentValue(environment, 'AUTH_REDIS_URL');
    const trustedOrigins = getTrustedOrigins(environment.TRUSTED_ORIGINS);
    const port = getPort(environment.PORT, 9000);
    if (runtime === 'production' && trustedOrigins.length === 0) {
      throw new EnvironmentNotSetError('TRUSTED_ORIGINS');
    }
    const baseUrl =
      runtime === 'production'
        ? getRequiredEnvironmentValue(environment, 'BASE_URL')
        : (getOptionalEnvironmentValue(environment, 'BASE_URL') ?? `http://localhost:${port}`);
    const publicUrl = new URL(baseUrl);
    if (
      !['http:', 'https:'].includes(publicUrl.protocol) ||
      publicUrl.pathname !== '/' ||
      publicUrl.search ||
      publicUrl.hash ||
      publicUrl.username ||
      publicUrl.password
    ) {
      throw new Error('BASE_URL must be an HTTP(S) origin without credentials, a path, query, or fragment.');
    }

    const resource = new URL(
      getOptionalEnvironmentValue(environment, 'MCP_PUBLIC_URL') ??
        (runtime === 'production' ? 'https://mcp.budget-buddy.de/mcp' : 'http://localhost:8070/mcp'),
    );
    if (
      resource.href !== resource.origin + '/mcp' ||
      (resource.protocol !== 'https:' &&
        !(
          runtime !== 'production' &&
          resource.protocol === 'http:' &&
          ['localhost', '127.0.0.1', '[::1]'].includes(resource.hostname)
        ))
    )
      throw new Error('Invalid MCP_PUBLIC_URL');
    const serviceSecret = getOptionalEnvironmentValue(environment, 'MCP_SERVICE_SECRET');
    if (serviceSecret && !/^[!-~]{32,}$/.test(serviceSecret))
      throw new Error('MCP_SERVICE_SECRET must contain at least 32 printable ASCII characters');
    const reportEmailsEnabled = getOptionalEnvironmentValue(environment, 'REPORT_EMAILS_ENABLED') === 'true';
    const reportUnsubscribeSecret = getOptionalEnvironmentValue(environment, 'REPORT_UNSUBSCRIBE_SECRET');
    if (
      reportUnsubscribeSecret &&
      [environment.AUTH_SECRET?.trim(), serviceSecret, environment.RESEND_API_KEY?.trim()].includes(
        reportUnsubscribeSecret,
      )
    ) {
      throw new Error('REPORT_UNSUBSCRIBE_SECRET must be a dedicated secret');
    }
    if (
      runtime === 'production' &&
      reportEmailsEnabled &&
      (publicUrl.protocol !== 'https:' || !trustedOrigins[0]?.startsWith('https://'))
    ) {
      throw new Error('Report links require HTTPS for BASE_URL and the web app origin');
    }
    if (
      reportUnsubscribeSecret &&
      (!/^[!-~]{32,}$/.test(reportUnsubscribeSecret) ||
        /(replace[-_ ]?with|change[-_ ]?me|example|placeholder)/i.test(reportUnsubscribeSecret))
    ) {
      throw new Error(
        'REPORT_UNSUBSCRIBE_SECRET must contain at least 32 printable ASCII characters and must not be an example placeholder',
      );
    }
    if (reportEmailsEnabled && !reportUnsubscribeSecret) throw new EnvironmentNotSetError('REPORT_UNSUBSCRIBE_SECRET');
    const reportEmailFrom =
      getOptionalEnvironmentValue(environment, 'REPORT_EMAIL_FROM') ??
      (runtime === 'production' ? 'Reports <reports@mail.budget-buddy.de>' : 'Acme <onboarding@resend.dev>');
    const reportsConfig: AppConfig['reports'] = {
      enabled: reportEmailsEnabled,
      from: reportEmailFrom,
      unsubscribeSecret: reportUnsubscribeSecret,
      maxTransactions: getPositiveInteger(environment, 'REPORT_MAX_TRANSACTIONS', 10_000),
      maxExecutions: getPositiveInteger(environment, 'REPORT_MAX_EXECUTIONS', 10_000),
      maxWorkbookBytes: getPositiveInteger(environment, 'REPORT_MAX_WORKBOOK_BYTES', 10 * 1024 * 1024),
      userBatchSize: getPositiveInteger(environment, 'REPORT_USER_BATCH_SIZE', 25),
      dataConcurrency: getPositiveInteger(environment, 'REPORT_DATA_CONCURRENCY', 4),
      workbookConcurrency: getPositiveInteger(environment, 'REPORT_WORKBOOK_CONCURRENCY', 2),
      deliveryConcurrency: getPositiveInteger(environment, 'REPORT_DELIVERY_CONCURRENCY', 4),
      leaseTimeoutMinutes: getPositiveInteger(environment, 'REPORT_LEASE_TIMEOUT_MINUTES', 15),
      workerPoolSize: getPositiveInteger(environment, 'REPORT_WORKER_POOL_SIZE', 2),
      workerQueueSize: getPositiveInteger(environment, 'REPORT_WORKER_QUEUE_SIZE', 8),
      unsubscribeRateLimit: {
        enabled: runtime === 'production',
        keyPrefix: `rate-limit:${service}:report-unsubscribe:`,
        options: {
          windowMs: 15 * 60 * 1000,
          limit: 30,
          standardHeaders: 'draft-7',
          legacyHeaders: false,
          passOnStoreError: false,
          statusCode: HTTPStatusCode.TOO_MANY_REQUESTS,
        },
      },
    };
    return new AppConfig({
      service,
      version,
      port,
      runtime,
      auth: {
        baseUrl: publicUrl.origin,
        secret: getRequiredEnvironmentValue(environment, 'AUTH_SECRET'),
        trustedOrigins: trustedOrigins.length > 0 ? trustedOrigins : ['http://localhost:3000'],
        disableCsrfCheck: environment.DISABLE_CSRF_CHECK === 'true',
        disableSignUp: environment.DISABLE_SIGNUP === 'true',
        socialProviders: {
          github: {
            clientId: getOptionalEnvironmentValue(environment, 'GITHUB_CLIENT_ID'),
            clientSecret: getOptionalEnvironmentValue(environment, 'GITHUB_CLIENT_SECRET'),
          },
          google: {
            clientId: getOptionalEnvironmentValue(environment, 'GOOGLE_CLIENT_ID'),
            clientSecret: getOptionalEnvironmentValue(environment, 'GOOGLE_CLIENT_SECRET'),
          },
        },
        redis: {url: authRedisUrl, database: getRedisDatabase(environment.AUTH_REDIS_DB, 0)},
        rateLimit: {
          enabled: runtime === 'production' && (redisUrl !== undefined || authRedisUrl !== undefined),
          keyPrefix: `rate-limit:${service}:auth:`,
          options: {
            windowMs: 5 * 60 * 1000,
            limit: 500,
            standardHeaders: 'draft-7',
            legacyHeaders: false,
            passOnStoreError: true,
            statusCode: HTTPStatusCode.TOO_MANY_REQUESTS,
          },
        },
        exportRateLimit: {
          enabled: runtime === 'production' && (redisUrl !== undefined || authRedisUrl !== undefined),
          keyPrefix: `rate-limit:${service}:auth-export:`,
          options: {
            windowMs: 15 * 60 * 1000,
            limit: 2,
            standardHeaders: 'draft-7',
            legacyHeaders: false,
            passOnStoreError: false,
            statusCode: HTTPStatusCode.TOO_MANY_REQUESTS,
          },
        },
      },
      mcp: {resource: resource.href, webOrigin: trustedOrigins[0] ?? 'http://localhost:3000', serviceSecret},
      email: {resendApiKey: getRequiredEnvironmentValue(environment, 'RESEND_API_KEY')},
      database: {
        connectionString: getRequiredEnvironmentValue(environment, 'DATABASE_URL'),
        connectionTimeoutMillis: 5000,
        maxConnections: 20,
      },
      redis: {
        url: redisUrl,
        database: getRedisDatabase(environment.REDIS_DB, 1),
      },
      objectStorage: {
        endpoint: getOptionalEnvironmentValue(environment, 'AWS_ENDPOINT_URL'),
        bucketName: getOptionalEnvironmentValue(environment, 'AWS_S3_BUCKET_NAME'),
        region: getOptionalEnvironmentValue(environment, 'AWS_DEFAULT_REGION'),
        accessKeyId: getOptionalEnvironmentValue(environment, 'AWS_ACCESS_KEY_ID'),
        secretAccessKey: getOptionalEnvironmentValue(environment, 'AWS_SECRET_ACCESS_KEY'),
        forcePathStyle: false,
      },
      log: {
        level: getLogLevel(environment.LOG_LEVEL),
      },
      cors: {
        origin:
          runtime === 'production'
            ? getTrustedOrigins(environment.TRUSTED_ORIGINS)
            : [/^(http|https):\/\/localhost(:\d+)?$/],
        methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
        allowedHeaders: [
          'Content-Type',
          'Authorization',
          'X-User-Id',
          'X-Api-Key',
          'MCP-Protocol-Version',
          'Mcp-Session-Id',
          'Last-Event-ID',
        ],
        exposedHeaders: ['MCP-Protocol-Version', 'Mcp-Session-Id'],
        credentials: true,
      },
      trustProxy: getTrustProxy(environment.TRUST_PROXY, runtime),
      rateLimit: {
        enabled: runtime === 'production' && redisUrl !== undefined,
        keyPrefix: `rate-limit:${service}:`,
        options: {
          windowMs: 5 * 60 * 1000,
          limit: 300,
          standardHeaders: 'draft-7',
          legacyHeaders: false,
          passOnStoreError: true,
          statusCode: HTTPStatusCode.TOO_MANY_REQUESTS,
        },
      },
      exportRateLimit: {
        enabled: runtime === 'production' && redisUrl !== undefined,
        keyPrefix: `rate-limit:${service}:application-export:`,
        options: {
          windowMs: 15 * 60 * 1000,
          limit: 4,
          standardHeaders: 'draft-7',
          legacyHeaders: false,
          passOnStoreError: false,
          statusCode: HTTPStatusCode.TOO_MANY_REQUESTS,
        },
      },
      pagination: {
        maxPageSize: 100,
      },
      export: {
        maxBytes: 100 * 1024 * 1024,
        attachmentConcurrency: 4,
      },
      timezone,
      reports: reportsConfig,
      jobs: {
        recurringPayments: {
          name: 'process-recurring-payments',
          schedule: '30 1 * * *',
          timezone,
        },
        reportEmails: {
          name: 'send-monthly-reports',
          schedule: '0 2 * * *',
          timezone,
        },
      },
      cache: {
        enabled: redisUrl !== undefined,
        keyPrefix: 'cache',
        routes: [
          {path: '/api/category', ttl: 300},
          {path: '/api/paymentMethod', ttl: 300},
          {path: '/api/preference', ttl: 300},
          {path: '/api/transaction', ttl: 60},
          {path: '/api/recurringPayment', ttl: 300},
          {path: '/api/budget', ttl: 300},
          {path: '/api/insights', ttl: 120},
        ],
      },
      attachments: {
        cacheNamespace: 'attachments',
        signedUrlTtlSeconds: 900,
        transactionPreviewLimit: 3,
        allowedContentTypes: new Set<string>(ATTACHMENT_CONTENT_TYPES),
        octetStreamAllowedExtensions: new Set(['heic', 'heif']),
        mimeTypeOverrides: {
          heic: 'image/heic',
          heif: 'image/heif',
        },
        upload: {
          maxFilesPerRequest: 10,
          maxFileSizeBytes: 20 * 1024 * 1024,
          maxRequestSizeBytes: 50 * 1024 * 1024,
          processingConcurrency: 4,
        },
        pagination: {
          defaultPageSize: 24,
          maxPageSize: 100,
        },
        imageOptimization: {
          maxDimensionPx: 1920,
          maxInputPixels: 100_000_000,
          mimeTypes: new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']),
          jpegQuality: 82,
          pngCompressionLevel: 9,
          webpQuality: 82,
        },
      },
    });
  }

  /** Returns the configured Redis connection or raises a configuration error. */
  getRequiredRedisConfig(): RequiredRedisConfig {
    if (this.redis.url === undefined) {
      throw new EnvironmentNotSetError('REDIS_URL');
    }

    return {url: this.redis.url, database: this.redis.database};
  }

  /** Returns complete object-storage settings or identifies every missing value. */
  getRequiredObjectStorageConfig(): RequiredObjectStorageConfig {
    const environmentVariables = {
      AWS_ENDPOINT_URL: this.objectStorage.endpoint,
      AWS_S3_BUCKET_NAME: this.objectStorage.bucketName,
      AWS_DEFAULT_REGION: this.objectStorage.region,
      AWS_ACCESS_KEY_ID: this.objectStorage.accessKeyId,
      AWS_SECRET_ACCESS_KEY: this.objectStorage.secretAccessKey,
    };
    const missing = Object.entries(environmentVariables)
      .filter(([, value]) => value === undefined)
      .map(([name]) => name);

    if (missing.length > 0) {
      throw new Error(`Object storage is not configured. Set ${missing.join(', ')}.`);
    }

    return {
      endpoint: this.objectStorage.endpoint as string,
      bucketName: this.objectStorage.bucketName as string,
      region: this.objectStorage.region as string,
      accessKeyId: this.objectStorage.accessKeyId as string,
      secretAccessKey: this.objectStorage.secretAccessKey as string,
      forcePathStyle: this.objectStorage.forcePathStyle,
    };
  }
}

export type CacheRouteConfig = AppConfig['cache']['routes'][number];
type ObjectStorageConfig = AppConfig['objectStorage'];
type RequiredObjectStorageConfig = Required<ObjectStorageConfig>;
type RedisConfig = AppConfig['redis'];
type RequiredRedisConfig = Required<RedisConfig>;

export const config = AppConfig.fromEnvironment();
