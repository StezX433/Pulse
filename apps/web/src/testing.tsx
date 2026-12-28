import type { TaskSummary, Worker } from '@pulse/api/types';
import { cleanup, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, vi } from 'vitest';
import { App } from './app.js';

type ReplyFunction = (request: string) => object;

export const API_KEY = 'pulse_test';

/**
 * Runs the dashboard against made-up API responses. The keys of `responses` look like "GET /tasks",
 * and query parameters are ignored when finding a match. Returns the requests that were made.
 */
export function renderApp(
  path: string,
  responses: Record<string, object | ReplyFunction>,
): string[] {
  const requests: string[] = [];
  vi.stubGlobal('fetch', (url: string, { method, headers }: RequestInit) => {
    const request = `${method} ${url.replace(/^\/api/, '')}`;
    requests.push(request);
    if ((headers as Record<string, string>).authorization !== `Bearer ${API_KEY}`) {
      return Promise.resolve(jsonResponse({ error: { message: 'Unauthorized' } }, 401));
    }
    const response = responses[request.replace(/\?.*/, '')];
    if (!response) {
      return Promise.resolve(jsonResponse({ error: { message: `No ${request}` } }, 404));
    }
    return Promise.resolve(
      jsonResponse(
        typeof response === 'function' ? (response as ReplyFunction)(request) : response,
        200,
      ),
    );
  });
  render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );
  return requests;
}

function jsonResponse(body: object, status: number) {
  return new Response(JSON.stringify(body), { status });
}

/** Does nothing by itself. Tests call its handlers. */
export class FakeWebSocket {
  static all: FakeWebSocket[] = [];
  onopen: (() => void) | null = null;
  onmessage: (() => void) | null = null;
  onclose: (() => void) | null = null;
  readonly sent: string[] = [];

  constructor() {
    FakeWebSocket.all.push(this);
  }
  send(message: string) {
    this.sent.push(message);
  }
  close() {
    // The dashboard stops listening before it closes a connection.
  }
}

/** Call this in each test file. Starts every test signed in, unless told otherwise. */
export function setUpApp({ signedIn = true } = {}) {
  beforeEach(() => {
    localStorage.clear();
    FakeWebSocket.all = [];
    vi.stubGlobal('WebSocket', FakeWebSocket);
    if (signedIn) localStorage.setItem('pulse.apiKey', API_KEY);
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });
}

export function makeTask(changes: Partial<TaskSummary> = {}): TaskSummary {
  return {
    id: '7d9f2c1e-0000-4000-8000-000000000001',
    type: 'echo',
    priority: 'default',
    status: 'COMPLETED',
    runAt: '2026-01-01T10:00:00.000Z',
    attempt: 1,
    maxAttempts: 3,
    timeoutSeconds: 300,
    error: null,
    workerId: null,
    scheduleId: null,
    scheduledFor: null,
    workflowRunId: null,
    workflowStep: null,
    createdAt: '2026-01-01T10:00:00.000Z',
    updatedAt: '2026-01-01T10:00:00.000Z',
    queuedAt: null,
    startedAt: null,
    cancelRequestedAt: null,
    finishedAt: null,
    ...changes,
  };
}

export function makeWorker(changes: Partial<Worker> = {}): Worker {
  return {
    id: 'worker',
    status: 'online',
    concurrency: 10,
    runningTasks: 0,
    startedAt: '2026-01-01T10:00:00.000Z',
    lastSeenAt: '2026-01-01T10:00:00.000Z',
    stoppedAt: null,
    ...changes,
  };
}
