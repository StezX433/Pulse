import type { Pool } from '@pulse/db';
import type { FastifyInstance } from 'fastify';
import { once } from 'node:events';
import type { WebSocket } from 'ws';
import { z } from 'zod';
import { isActiveApiKey } from '../auth/keys.js';
import type { Changes } from './changes.js';
import { throttle } from './throttle.js';

/** A single change is reported at once. When there are many, clients should not reload all the time. */
const SEND_INTERVAL_MS = 1_000;
const SIGN_IN_TIMEOUT_MS = 5_000;
const PING_INTERVAL_MS = 30_000;

/** Tells the client that its key was refused, so that it does not reconnect with the same one. */
const UNAUTHORIZED = 4401;

const signInSchema = z.object({ apiKey: z.string() });

/**
 * A WebSocket that sends {"type":"changed"} whenever tasks, workers or anything else may have changed.
 * It never says what changed: clients load that through the other endpoints.
 *
 * Browsers cannot set headers on a WebSocket, and a key in the URL would end up in logs. The client
 * therefore sends {"apiKey":"..."} as its first message, and gets {"type":"ready"} back.
 */
export function liveRoute(app: FastifyInstance, pool: Pool, changes: Changes) {
  const clients = new Set<WebSocket>();
  changes.listen(
    throttle(() => {
      for (const client of clients) client.send('{"type":"changed"}');
    }, SEND_INTERVAL_MS),
  );

  app.get('/live', { websocket: true }, async (socket) => {
    disconnectWhenUnresponsive(socket);
    if (!(await signIn(socket, pool))) {
      socket.close(UNAUTHORIZED, 'A valid API key is required');
      return;
    }
    if (socket.readyState !== socket.OPEN) return;
    clients.add(socket);
    socket.on('close', () => clients.delete(socket));
    socket.send('{"type":"ready"}');
  });
}

async function signIn(socket: WebSocket, pool: Pool): Promise<boolean> {
  let message: string;
  try {
    const signal = AbortSignal.timeout(SIGN_IN_TIMEOUT_MS);
    const [data] = (await once(socket, 'message', { signal })) as [Buffer];
    message = data.toString();
  } catch {
    return false;
  }
  const result = signInSchema.safeParse(parseJson(message));
  return result.success && (await isActiveApiKey(pool, result.data.apiKey));
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Finds clients that vanished without closing the connection. Browsers answer pings by themselves. */
function disconnectWhenUnresponsive(socket: WebSocket) {
  let responded = true;
  socket.on('pong', () => (responded = true));
  const timer = setInterval(() => {
    if (!responded) return socket.terminate();
    responded = false;
    socket.ping();
  }, PING_INTERVAL_MS);
  socket.on('close', () => clearInterval(timer));
}
