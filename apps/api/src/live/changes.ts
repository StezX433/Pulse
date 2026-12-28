import { CHANGES_CHANNEL } from '@pulse/shared';
import { createClient } from 'redis';

/** Says when something that dashboards show has changed, in any Pulse service. */
export interface Changes {
  announce: () => void;
  /** Calls `listener` after each change. There is only one listener. */
  listen: (listener: () => void) => void;
  close: () => void;
}

/**
 * Sends and receives changes through Redis. This is best effort: while Redis is down, the API keeps
 * working and dashboards refresh less often.
 */
export function createChanges(redisUrl: string, onError: (error: Error) => void): Changes {
  // A connection that is subscribed cannot publish, so two are needed. Both reconnect by themselves.
  const publisher = createClient({ url: redisUrl, disableOfflineQueue: true });
  const subscriber = createClient({ url: redisUrl });
  publisher.on('error', onError);
  subscriber.on('error', onError);
  publisher.connect().catch(() => undefined);
  subscriber.connect().catch(() => undefined);

  return {
    announce: () => {
      publisher.publish(CHANGES_CHANNEL, '').catch(() => undefined);
    },
    listen: (listener) => {
      subscriber.subscribe(CHANGES_CHANNEL, listener).catch(() => undefined);
    },
    close: () => {
      publisher.destroy();
      subscriber.destroy();
    },
  };
}
