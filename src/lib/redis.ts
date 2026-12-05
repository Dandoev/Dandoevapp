// ============================================================
// Redis Client Singleton (supports Upstash TLS rediss:// URLs)
// ============================================================
import Redis from 'ioredis';

const globalForRedis = globalThis as unknown as {
  redis: Redis | undefined;
};

function createRedisClient(): Redis {
  const url = process.env.REDIS_URL || 'redis://localhost:6379';
  return new Redis(url, {
    ...(url.startsWith('rediss://') ? { tls: {} } : {}),
    connectTimeout: 5000,
    maxRetriesPerRequest: 2,
    enableReadyCheck: false,
    retryStrategy(times: number) {
      if (times > 3) return null;
      return Math.min(times * 200, 2000);
    },
    lazyConnect: true,
  });
}

export const redis = globalForRedis.redis ?? createRedisClient();

if (process.env.NODE_ENV !== 'production') globalForRedis.redis = redis;

export default redis;
