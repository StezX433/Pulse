import { CHANGES_CHANNEL } from '@pulse/shared';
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

/** Tells dashboards to load the new state. They also refresh from time to time, so errors are ignored. */
export async function announceChange(redis: Redis): Promise<void> {
  await redis.publish(CHANGES_CHANNEL, '').catch(() => undefined);
}
