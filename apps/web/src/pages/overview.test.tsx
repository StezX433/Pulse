// @vitest-environment happy-dom
import type { CurrentTasks, History, Worker } from '@pulse/api/types';
import { fireEvent, screen, within } from '@testing-library/react';
import { expect, test } from 'vitest';
import { renderApp, setUpApp } from '../testing.js';

setUpApp();

const period = { completed: 0, failed: 0, retried: 0, runMs: null, waitMs: null };
const history: History = {
  totals: {
    completed: 12_345,
    failed: 6,
    retried: 7,
    runMs: { p50: 1500, p95: 9000 },
    waitMs: null,
  },
  buckets: [
    { ...period, start: '2026-01-01T10:00:00.000Z' },
    {
      ...period,
      start: '2026-01-01T10:01:00.000Z',
      completed: 42,
      failed: 1,
      runMs: { p50: 100, p95: 250 },
    },
  ],
};
const current: CurrentTasks = {
  BLOCKED: 3,
  PENDING: 1,
  QUEUED: 8,
  RUNNING: 5,
  RETRYING: 2,
  DEAD_LETTER: 4,
};
const worker = (id: string, status: Worker['status']): Worker => ({
  id,
  status,
  concurrency: 10,
  runningTasks: 0,
  startedAt: '2026-01-01T10:00:00.000Z',
  lastSeenAt: '2026-01-01T10:00:00.000Z',
  stoppedAt: null,
});
const responses = {
  'GET /stats/current': current,
  'GET /stats/history': history,
  'GET /workers': { items: [worker('a', 'online'), worker('b', 'online'), worker('c', 'offline')] },
};

function tile(region: string, label: string) {
  const heading = within(screen.getByRole('region', { name: region })).getByText(label);
  return heading.parentElement!.textContent;
}

test('shows current state and performance', async () => {
  renderApp('/', responses);
  await screen.findByRole('region', { name: 'Last hour' });
  await screen.findByText('can run 20 tasks at once');
  expect(tile('Right now', 'Active workers')).toContain('2');
  expect(tile('Right now', 'Waiting')).toBe('Waiting62 to retry, 3 for other steps');
  expect(tile('Last hour', 'Completed')).toBe('Completed12.3K');
  expect(tile('Last hour', 'Median run time')).toBe('Median run time1.5 s95% under 9 s');
  expect(tile('Last hour', 'Median wait in queue')).toContain('no tasks yet');
});

test('shows chart data as a table', async () => {
  renderApp('/', responses);
  const chart = await screen.findByRole('figure', { name: 'Finished tasks' });
  fireEvent.click(within(chart).getByRole('button', { name: 'Show table' }));
  const [, newest] = within(chart).getAllByRole('row');
  expect(
    within(newest!)
      .getAllByRole('cell')
      .slice(1)
      .map((cell) => cell.textContent),
  ).toEqual(['42', '1']);
});

test('changes the time range', async () => {
  const requests = renderApp('/', responses);
  fireEvent.click(screen.getByRole('button', { name: 'Last 7 days' }));
  await screen.findByRole('region', { name: 'Last 7 days' });
  expect(requests).toContain('GET /stats/history?range=7d');
});

test('explains errors', async () => {
  renderApp('/', { 'GET /workers': { items: [] } });
  expect((await screen.findAllByRole('alert'))[0]!.textContent).toBe('No GET /stats/current');
});
