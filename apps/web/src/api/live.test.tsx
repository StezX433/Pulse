// @vitest-environment happy-dom
import { act, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { API_KEY, FakeWebSocket, renderApp, setUpApp } from '../testing.js';

setUpApp();
beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }));
afterEach(() => vi.useRealTimers());

let running = 1;
const responses = { 'GET /stats/current': () => ({ RUNNING: running }) };
const runningTile = () => screen.getByText('Running').parentElement!.textContent;

test('loads data again when something changed', async () => {
  running = 1;
  renderApp('/', responses);
  await waitFor(() => expect(runningTile()).toBe('Running1'));
  const [socket] = FakeWebSocket.all;
  act(() => socket!.onopen!());
  expect(socket!.sent).toEqual([JSON.stringify({ apiKey: API_KEY })]);

  act(() => socket!.onmessage!());
  screen.getByText('Live');
  running = 2;
  act(() => socket!.onmessage!());
  await waitFor(() => expect(runningTile()).toBe('Running2'));
});

test('reconnects, waiting longer each time', () => {
  renderApp('/', responses);
  act(() => FakeWebSocket.all[0]!.onclose!());
  screen.getByText('Connecting…');
  act(() => {
    vi.advanceTimersByTime(1000);
  });
  expect(FakeWebSocket.all).toHaveLength(2);

  act(() => FakeWebSocket.all[1]!.onclose!());
  act(() => {
    vi.advanceTimersByTime(1000);
  });
  expect(FakeWebSocket.all).toHaveLength(2);
  act(() => {
    vi.advanceTimersByTime(1000);
  });
  expect(FakeWebSocket.all).toHaveLength(3);

  act(() => FakeWebSocket.all[2]!.onmessage!());
  screen.getByText('Live');
});
