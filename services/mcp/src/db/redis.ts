import {Redis} from 'ioredis';
import {config} from '../config';
import {logger} from '../lib/logger';

const redisLogger = logger.child({module: 'redis'});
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
    redis.on('error', error => redisLogger.error('MCP Redis unavailable', error));
  }
  return redis;
}
export async function connectRedis() {
  if (!config.redis.url) return;
  const client = getRedisClient();
  if (client.status === 'ready') return;
  redisLogger.info('Connecting to Redis');
  await client.connect();
  redisLogger.info('Redis connection established');
}
export function closeRedis() {
  redis?.disconnect();
  redis = undefined;
}
