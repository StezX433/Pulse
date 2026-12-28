import { createClient } from 'redis';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { startTestApi, type TestApi } from '../testing.js';
import { createChanges } from './changes.js';
import { throttle } from './throttle.js';

const REDIS_URL = process.env.TEST_REDIS_URL ?? 'redis://127.0.0.1:6379/15';

describe('GET /live', () => {
  let api: TestApi;
  let url: string;

  beforeAll(async () => {
    api = await startTestApi();
    await api.app.listen({ port: 0, host: '127.0.0.1' });
    const { port } = api.app.server.address() as AddressInfo;
    url = `ws://127.0.0.1:${port}/live`;
  });
  afterAll(() => api.stop());

  async function connect(firstMessage?: string) {
    const socket = new WebSocket(url);
    const messages: unknown[] = [];
    socket.addEventListener('message', ({ data }) => messages.push(JSON.parse(data as string)));
    const closed = once(socket, 'close') as Promise<[{ code: number }]>;
    await once(socket, 'open');
    if (firstMessage !== undefined) socket.send(firstMessage);
    return { socket, messages, closed };
  }
  const signIn = (apiKey: string) => connect(JSON.stringify({ apiKey }));

  test('reports changes made through the API, but not reads', async () => {
    const { socket, messages } = await signIn(api.apiKey);
    await vi.waitFor(() => expect(messages).toEqual([{ type: 'ready' }]));

    await api.call({ url: '/tasks' });
    await api.call({ method: 'POST', url: '/tasks', payload: { type: 'NOT VALID' } });
    await sleep(300);
    expect(messages).toHaveLength(1);

    await api.call({ method: 'POST', url: '/tasks', payload: { type: 'echo' } });
    await vi.waitFor(() => expect(messages).toEqual([{ type: 'ready' }, { type: 'changed' }]));
    socket.close();
  });

  test.each([
    ['a wrong key', '{"apiKey":"pk_wrong"}'],
    ['a message without a key', '{}'],
    ['a message that is not JSON', 'hello'],
  ])('refuses %s', async (_name, message) => {
    const { messages, closed } = await connect(message);
    const [{ code }] = await closed;
    expect(code).toBe(4401);
    expect(messages).toEqual([]);
  });

  test('sends nothing before the client signs in', async () => {
    const { socket, messages } = await connect();
    await api.call({ method: 'POST', url: '/tasks', payload: { type: 'echo' } });
    await sleep(300);
    expect(messages).toEqual([]);
    socket.close();
  });
});

describe('createChanges', () => {
  test('receives changes from other services, and sends its own', async () => {
    const other = createClient({ url: REDIS_URL });
    await other.connect();
    const changes = createChanges(REDIS_URL, () => undefined);
    try {
      const listener = vi.fn();
      changes.listen(listener);
      await vi.waitFor(async () => {
        await other.publish('pulse:changes', '');
        expect(listener).toHaveBeenCalled();
      });

      listener.mockClear();
      changes.announce();
      await vi.waitFor(() => expect(listener).toHaveBeenCalled());
    } finally {
      changes.close();
      other.destroy();
    }
  });

  test('does not fail while Redis is unreachable', async () => {
    const onError = vi.fn();
    const changes = createChanges('redis://127.0.0.1:1', onError);
    changes.listen(() => undefined);
    changes.announce();
    await vi.waitFor(() => expect(onError).toHaveBeenCalled());
    changes.close();
  });
});

test('throttle combines calls, and never drops the last one', () => {
  vi.useFakeTimers();
  try {
    const action = vi.fn();
    const run = throttle(action, 100);
    for (let i = 0; i < 5; i++) run();
    expect(action).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(100);
    expect(action).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(500);
    expect(action).toHaveBeenCalledTimes(2);
    run();
    expect(action).toHaveBeenCalledTimes(3);
  } finally {
    vi.useRealTimers();
  }
});
