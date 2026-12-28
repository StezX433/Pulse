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

/** Call this in each test file. Starts every test signed in, unless told otherwise. */
export function setUpApp({ signedIn = true } = {}) {
  beforeEach(() => {
    localStorage.clear();
    if (signedIn) localStorage.setItem('pulse.apiKey', API_KEY);
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });
}
