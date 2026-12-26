// oxlint-disable-next-line import-order/order -- install telemetry before loading instrumented modules
import {stopTelemetry} from './instrumentation';
import type {Server} from 'node:http';
import {toNodeHandler} from 'better-auth/node';
import cors from 'cors';
import express, {type Express, type Request, type Response} from 'express';
import rateLimit, {ipKeyGenerator} from 'express-rate-limit';
import {setGlobalErrorHandler} from 'express-zod-safe';
import cron from 'node-cron';
import RedisStore from 'rate-limit-redis';
import {auth} from './auth';
import {authExportHandler} from './authExport';
import {config} from './config';
import {checkConnection, pool} from './db';
import {closeRedis, getAuthRedisClient, getRedisClient} from './db/redis';
import {processRecurringPayments} from './jobs/processRecurringPayments';
import {processMonthlyReports} from './jobs/sendMonthlyReports';
import {logger} from './lib/logger';
import {closeReportWorkbookPool} from './lib/reports/workbookPool';
import {destroyS3Client} from './lib/s3';
import {cacheResponse, handleError, invalidateCache, logRequest, servedBy, setRequestContext} from './middleware';
import {ApiResponse, HTTPStatusCode} from './models';
import {enforceDelegation, mountMcpAccess} from './oauth/access';
import {connections} from './oauth/connections';
import {beginAuthorization} from './oauth/provider';
import {
  ApplicationRouter,
  AttachmentRouter,
  BudgetRouter,
  CategoryRouter,
  InsightsRouter,
  PaymentMethodRouter,
  PreferenceRouter,
  RecurringPaymentRouter,
  ReportRouter,
  TransactionRouter,
} from './router';

const HEALTH_CHECK_TIMEOUT_MS = 2000;

function withTimeout<T>(promise: Promise<T>, fallback: T, timeoutMs = HEALTH_CHECK_TIMEOUT_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([
    promise,
    new Promise<T>(resolve => {
      timer = setTimeout(() => resolve(fallback), timeoutMs);
    }),
  ]).finally(() => clearTimeout(timer));
}

async function healthHandler(_req: Request, res: Response) {
  const isDatabaseConnected = await withTimeout(checkConnection(), false);
  const redis = config.redis.url
    ? {status: getRedisClient().status as string, isReachable: getRedisClient().status === 'ready'}
    : {status: 'not_configured', isReachable: true};
  const authRedis = config.auth.redis.url
    ? {status: getAuthRedisClient().status as string, isReachable: getAuthRedisClient().status === 'ready'}
    : {status: 'not_configured', isReachable: true};
  const isHealthy = isDatabaseConnected && redis.isReachable && authRedis.isReachable;

  return ApiResponse.expressBuilder<{
    status: string;
    database: boolean;
    redis: {
      status: string;
      isReachable: boolean;
    };
    authRedis: {status: string; isReachable: boolean};
  }>(res)
    .withMessage('Status of the application')
    .withStatus(isHealthy ? HTTPStatusCode.OK : HTTPStatusCode.INTERNAL_SERVER_ERROR)
    .withData({
      status: isHealthy ? 'ok' : 'degraded',
      database: isDatabaseConnected,
      redis,
      authRedis,
    })
    .buildAndSend();
}

/** Builds the Express application without starting the HTTP listener. */
export function createApp(): Express {
  const app = express();

  app.set('trust proxy', config.trustProxy);
  app.use(cors(config.cors));
  // Public auth routes must keep the raw request stream and bypass domain authentication/cache.
  app.use(logRequest);
  app.use(servedBy);
  const authRedisStore = (prefix: string) =>
    new RedisStore({
      prefix,
      // biome-ignore lint/suspicious/noExplicitAny: RedisStore requires a RedisReply return type.
      sendCommand: (...args: string[]) =>
        (config.auth.redis.url ? getAuthRedisClient() : getRedisClient()).call(
          ...(args as [string, ...string[]]),
        ) as any,
    });
  if (config.auth.rateLimit.enabled) {
    app.use(
      '/api/auth',
      rateLimit({...config.auth.rateLimit.options, store: authRedisStore(config.auth.rateLimit.keyPrefix)}),
    );
  }
  if (config.auth.exportRateLimit.enabled) {
    app.use(
      '/api/auth/export',
      rateLimit({
        ...config.auth.exportRateLimit.options,
        keyGenerator: req => ipKeyGenerator(req.ip ?? 'unknown'),
        store: authRedisStore(config.auth.exportRateLimit.keyPrefix),
        handler: (_req, res) => {
          ApiResponse.expressBuilder(res)
            .withStatus(HTTPStatusCode.TOO_MANY_REQUESTS)
            .withMessage('Too many export requests. Please try again later.')
            .buildAndSend();
        },
      }),
    );
  }
  app.get('/api/auth/export', authExportHandler);
  app.use('/api/auth/mcp', connections());
  app.use('/api/auth', beginAuthorization);
  const authHandler = toNodeHandler(auth);
  app.all('/api/auth/{*splat}', authHandler);
  app.get('/.well-known/oauth-authorization-server/api/auth', authHandler);
  const authLimit = config.auth.rateLimit;
  mountMcpAccess(
    app,
    authLimit.enabled
      ? {
          exchange: authRedisStore(authLimit.keyPrefix + 'mcp-exchange:'),
          delegation: authRedisStore(authLimit.keyPrefix + 'mcp-delegation:'),
        }
      : undefined,
  );
  if (config.rateLimit.enabled) {
    app.use(
      rateLimit({
        ...config.rateLimit.options,
        keyGenerator: req =>
          req.context?.mcpScopes ? 'mcp:' + req.context.user?.id : ipKeyGenerator(req.ip ?? 'unknown'),
        store: new RedisStore({
          prefix: config.rateLimit.keyPrefix,
          // biome-ignore lint/suspicious/noExplicitAny: ioredis returns unknown, rate-limit-redis expects RedisReply
          sendCommand: (...args: string[]) => getRedisClient().call(...(args as [string, ...string[]])) as any,
        }),
      }),
    );
    logger.info('Rate limiting is enabled.');
  } else logger.warn('Rate limiting is disabled. Make sure to enable it in production to prevent abuse.');

  const reportUnsubscribeLimit = config.reports?.unsubscribeRateLimit;
  if (reportUnsubscribeLimit?.enabled) {
    app.use(
      '/api/report/unsubscribe',
      rateLimit({
        ...reportUnsubscribeLimit.options,
        keyGenerator: req => ipKeyGenerator(req.ip ?? 'unknown'),
        ...(config.redis.url
          ? {
              store: new RedisStore({
                prefix: reportUnsubscribeLimit.keyPrefix,
                // biome-ignore lint/suspicious/noExplicitAny: ioredis returns unknown, rate-limit-redis expects RedisReply
                sendCommand: (...args: string[]) => getRedisClient().call(...(args as [string, ...string[]])) as any,
              }),
            }
          : {}),
        handler: (_req, res) => {
          ApiResponse.expressBuilder(res)
            .withStatus(HTTPStatusCode.TOO_MANY_REQUESTS)
            .withMessage('Too many unsubscribe requests. Please try again later.')
            .buildAndSend();
        },
      }),
    );
  }

  // Public one-click unsubscribe route stays outside domain authentication and response caching.
  app.use('/api/report', ReportRouter);

  app.head('/health', (_req, res) => {
    res.status(HTTPStatusCode.OK).end();
  });
  app.get('/health', healthHandler);

  app.use(setRequestContext);
  app.use(express.json());
  app.use(enforceDelegation);
  app.use(cacheResponse);
  app.use(invalidateCache);

  // Set a global error handler for validation errors
  setGlobalErrorHandler((errors, _req, res) => {
    ApiResponse.builder()
      .withStatus(HTTPStatusCode.BAD_REQUEST)
      .withMessage('Validation Error')
      .withData(errors)
      .buildAndSend(res);
  });

  app.get('/api/me', async (req, res) => {
    ApiResponse.builder<typeof req.context>().withData(req.context).buildAndSend(res);
  });
  app.delete('/api/me', async (req, res) => {
    const userId = req.context.user?.id;
    if (!userId) {
      ApiResponse.builder().withStatus(HTTPStatusCode.UNAUTHORIZED).withMessage('Unauthorized').buildAndSend(res);
      return;
    }
    ApiResponse.builder().withStatus(HTTPStatusCode.NOT_IMPLEMENTED).withMessage('Not implemented').buildAndSend(res);
  });
  app.use('/api/application', ApplicationRouter);
  app.use('/api/category', CategoryRouter);
  app.use('/api/paymentMethod', PaymentMethodRouter);
  app.use('/api/preference', PreferenceRouter);
  app.use('/api/transaction', TransactionRouter);
  app.use('/api/recurringPayment', RecurringPaymentRouter);
  app.use('/api/budget', BudgetRouter);
  app.use('/api/insights', InsightsRouter);
  app.use('/api/attachment', AttachmentRouter);

  // Final 404 for unmatched API routes
  app.use('/api', (_req, res) => {
    ApiResponse.builder().withStatus(HTTPStatusCode.NOT_FOUND).withMessage('Not Found').buildAndSend(res);
  });

  // Mount an global error handler
  app.use(handleError);

  return app;
}

const scheduledJobs: Array<ReturnType<typeof cron.schedule>> = [];
let activeReportJob: Promise<void> | undefined;

function runReportJob(): void {
  if (activeReportJob) {
    logger.warn('Skipping monthly report job; previous run is still active', {
      job: config.jobs.reportEmails?.name,
      status: 'skipped',
    });
    return;
  }
  activeReportJob = Promise.resolve()
    .then(async () => {
      await processMonthlyReports();
    })
    .catch(() => {
      logger.error('Monthly report job failed', {status: 'failed', errorCode: 'JOB_FAILED'});
    })
    .finally(() => {
      activeReportJob = undefined;
    });
}

async function stopServer(server: Server, signal: NodeJS.Signals): Promise<void> {
  logger.info('Received %s, shutting down gracefully', signal);
  for (const job of scheduledJobs.splice(0)) job.stop();
  const pendingReportJob = activeReportJob;
  const closed = new Promise<void>(resolve => server.close(() => resolve()));
  await closed;
  if (pendingReportJob) await pendingReportJob;
  await Promise.allSettled([pool.end(), closeRedis(), closeReportWorkbookPool()]);
  destroyS3Client();
  logger.info('Shutdown complete');
  await stopTelemetry?.();
  process.exit(0);
}

/** Starts the HTTP listener, scheduled jobs, and graceful shutdown handling. */
export function startServer(): Server {
  const app = createApp();
  const server = app.listen(config.port, () => {
    const options = {
      'Application Name': config.service,
      'Application Version': config.version,
      'Runtime Environment': config.runtime,
      'Node Version': process.version,
      'Log Level': config.log.level,
      'Server Port': config.port,
      'Trusted Origins': JSON.stringify(config.cors.origin),
    };
    logger.info('%s is available under http://localhost:%d', config.service, config.port, {...options});

    const recurringPaymentsJob = config.jobs.recurringPayments;
    scheduledJobs.push(
      cron.schedule(recurringPaymentsJob.schedule, processRecurringPayments, {
        name: recurringPaymentsJob.name,
        timezone: recurringPaymentsJob.timezone,
      }),
    );
    logger.info(
      'Scheduled job "%s" with schedule "%s" (%s timezone)',
      recurringPaymentsJob.name,
      recurringPaymentsJob.schedule,
      recurringPaymentsJob.timezone,
      {
        job: recurringPaymentsJob.name,
        schedule: recurringPaymentsJob.schedule,
        timezone: recurringPaymentsJob.timezone,
      },
    );

    if (config.reports?.enabled && config.jobs.reportEmails) {
      const reportEmailsJob = config.jobs.reportEmails;
      scheduledJobs.push(
        cron.schedule(reportEmailsJob.schedule, runReportJob, {
          name: reportEmailsJob.name,
          timezone: reportEmailsJob.timezone,
        }),
      );
      logger.info(
        'Scheduled job "%s" with schedule "%s" (%s timezone)',
        reportEmailsJob.name,
        reportEmailsJob.schedule,
        reportEmailsJob.timezone,
        {
          job: reportEmailsJob.name,
          schedule: reportEmailsJob.schedule,
          timezone: reportEmailsJob.timezone,
        },
      );
    }
  });

  const shutdown = (signal: NodeJS.Signals) => {
    void stopServer(server, signal);
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);

  return server;
}

if (require.main === module) {
  startServer();
}
