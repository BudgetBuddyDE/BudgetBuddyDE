import {mcpScopes} from '@budgetbuddyde/api';
import cors from 'cors';
import express from 'express';
import {config, logger, getRedisClient, closeRedis} from './config';
import {closeMcpServers, createMcpRouter, validateMcpOrigin} from './router';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);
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
    createMcpRouter(),
  );
  return app;
}

if (require.main === module) {
  if (config.redis.url) getRedisClient();
  const server = createApp().listen(config.port, () => logger.info('MCP listening on port %d', config.port));
  const stop = async () => {
    server.close();
    await closeMcpServers();
    server.closeAllConnections();
    closeRedis();
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}
