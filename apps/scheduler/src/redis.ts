import { createClient } from 'redis';

export type Redis = ReturnType<typeof createRedis>;

export function createRedis(url: string, onError: (error: Error) => void) {
  const redis = createClient({
    url,
    // Fail at once while Redis is down, instead of holding commands until it returns.
    disableOfflineQueue: true,
  });
  redis.on('error', onError);
  return redis;
}
