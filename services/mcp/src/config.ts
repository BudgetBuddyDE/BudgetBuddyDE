import {
  getOptionalEnvironmentValue,
  getPort,
  getRedisDatabase,
  getRuntime,
  getTrustProxy,
  getTrustedOrigins,
} from '@budgetbuddyde/core/config/BackendConfig';
import {getLogLevel} from '@budgetbuddyde/logger';
import {createServiceLogger} from '@budgetbuddyde/logger/node';
import 'dotenv/config';
import {Redis} from 'ioredis';
import {name, version} from '../package.json';

export function loadConfig(env: NodeJS.ProcessEnv) {
  const runtime = getRuntime(env.NODE_ENV);
  const port = getPort(env.PORT, 8070);
  const production = runtime === 'production';
  function endpoint(key: string, fallback: string, path = '') {
    const url = new URL(getOptionalEnvironmentValue(env, key) ?? fallback);
    if (
      url.href !== url.origin + (path || '/') ||
      (url.protocol !== 'https:' &&
        !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))
    )
      throw new Error('Invalid ' + key);
    return url.origin + path;
  }
  const serviceSecret = getOptionalEnvironmentValue(env, 'MCP_SERVICE_SECRET');
  if (!serviceSecret || !/^[!-~]{32,}$/.test(serviceSecret))
    throw new Error('Set MCP_SERVICE_SECRET to at least 32 printable ASCII characters');
  const backend = endpoint('BACKEND_SERVICE_HOST', production ? '' : 'http://localhost:9000');
  const resource = endpoint(
    'MCP_PUBLIC_URL',
    production ? 'https://mcp.budget-buddy.de/mcp' : 'http://localhost:' + port + '/mcp',
    '/mcp',
  );
  const issuer = endpoint('BACKEND_PUBLIC_URL', backend) + '/api/auth';
  const trustedOrigins = getTrustedOrigins(env.TRUSTED_ORIGINS);
  return {
    runtime,
    port,
    service: name,
    version,
    backend,
    resource,
    issuer,
    serviceSecret,
    trustProxy: getTrustProxy(env.TRUST_PROXY, runtime),
    trustedOrigins: trustedOrigins.length || production ? trustedOrigins : ['http://localhost:3000'],
    redis: {url: getOptionalEnvironmentValue(env, 'REDIS_URL'), database: getRedisDatabase(env.REDIS_DB, 1)},
    rateLimit: {enabled: production, windowMs: 60000, limit: 120},
  };
}

export const config = loadConfig(process.env);
export const logger = createServiceLogger(
  {service: name, version, runtime: config.runtime},
  getLogLevel(process.env.LOG_LEVEL),
);
let redis: Redis | undefined;
export function getRedisClient() {
  if (!config.redis.url) throw new Error('No Redis configured');
  if (!redis) {
    redis = new Redis(config.redis.url, {
      db: config.redis.database,
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
    });
    redis.on('error', () => logger.error('MCP Redis unavailable'));
  }
  return redis;
}
export async function connectRedis() {
  if (!config.redis.url) return;
  const client = getRedisClient();
  if (client.status === 'ready') return;
  logger.info('Connecting to Redis');
  await client.connect();
  logger.info('Redis connection established');
}
export function closeRedis() {
  redis?.disconnect();
  redis = undefined;
}
