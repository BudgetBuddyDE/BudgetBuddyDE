// oxlint-disable-next-line import-order/order -- install telemetry before loading instrumented modules
import {stopTelemetry} from './instrumentation';
import {once} from 'node:events';
import {mcpScopes} from '@budgetbuddyde/api';
import cors from 'cors';
import express from 'express';
import {config} from './config';
import {closeRedis, connectRedis, getRedisClient} from './db/redis';
import {logger} from './lib/logger';
import {logRequest} from './middleware/logRequest.middleware';
import {closeMcpServers, createMcpRouter, validateMcpOrigin} from './router';

export async function createApp() {
  await connectRedis();
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);
  app.use(logRequest);
  app.get('/health', (_req, res) => {
    const healthy = !config.redis.url || getRedisClient().status === 'ready';
    res.status(healthy ? 200 : 503).json({status: healthy ? 'ok' : 'degraded'});
  });
  app.get(
    ['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp'],
    cors(),
    (_req, res) => {
      res.json({
        resource: config.resource,
        authorization_servers: [config.issuer],
        scopes_supported: mcpScopes.filter(s => s !== 'offline_access'),
        bearer_methods_supported: ['header'],
      });
    },
  );
  app.use(
    '/mcp',
    validateMcpOrigin,
    cors({origin: config.trustedOrigins, exposedHeaders: ['WWW-Authenticate', 'MCP-Protocol-Version', 'Retry-After']}),
    await createMcpRouter(),
  );
  return app;
}

async function startServer() {
  const timeout = AbortSignal.timeout(15_000);
  const app = await Promise.race([
    createApp(),
    new Promise<never>((_, reject) => timeout.addEventListener('abort', () => reject(timeout.reason), {once: true})),
  ]);
  const server = app.listen(config.port);
  await once(server, 'listening');
  if (config.rateLimit.enabled) logger.info('Rate limiting is enabled.');
  else logger.warn('Rate limiting is disabled.');
  logger.info('MCP service is available', {
    port: config.port,
    nodeVersion: process.version,
    logLevel: config.log.level,
  });
  let stopping = false;
  const stop = async (signal: NodeJS.Signals) => {
    if (stopping) return;
    stopping = true;
    logger.info(
      signal === 'SIGINT' ? 'Received SIGINT. Shutting down gracefully' : 'Received SIGTERM. Shutting down gracefully',
    );
    const closed = once(server, 'close');
    server.close();
    await closeMcpServers();
    server.closeAllConnections();
    await closed;
    closeRedis();
    logger.info('Shutdown complete');
    await stopTelemetry?.();
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}

if (require.main === module) {
  void startServer().catch(async error => {
    process.exitCode = 1;
    logger.error(
      error instanceof DOMException && error.name === 'TimeoutError' ? 'MCP startup timed out' : 'MCP startup failed',
      error instanceof Error ? error : new Error('Unknown startup error'),
      {module: 'mcp'},
    );
    closeRedis();
    await stopTelemetry?.();
  });
}
