// @vitest-environment happy-dom
import type { Task } from '@pulse/api/types';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { expect, test } from 'vitest';
import { makeTask, renderApp, setUpApp } from '../testing.js';

setUpApp();

const { id } = makeTask();

function task(changes: Partial<Task>): Task {
  return { ...makeTask(), payload: { n: 1 }, result: null, events: [], ...changes };
}

test('shows the history of a task', async () => {
  const event = { from: null, attempt: 1, error: null };
  renderApp(`/tasks/${id}`, {
    [`GET /tasks/${id}`]: task({
      result: { ok: true },
      events: [
        { ...event, to: 'QUEUED', attempt: 0, at: '2026-01-01T10:00:00.000Z' },
        { ...event, to: 'RUNNING', at: '2026-01-01T10:00:00.200Z' },
        { ...event, to: 'RETRYING', error: 'no answer', at: '2026-01-01T10:00:05.200Z' },
      ],
    }),
  });
  const [, running, retrying] = await screen.findAllByRole('listitem');
  expect(running!.textContent).toBe('Runningattempt 1, after 200 ms');
  expect(retrying!.textContent).toBe('Retryingafter 5 sno answer');
  screen.getByText(/"ok": true/);
});

test('replays a dead-letter task, and shows its new state', async () => {
  let status: Task['status'] = 'DEAD_LETTER';
  renderApp(`/tasks/${id}`, {
    [`GET /tasks/${id}`]: () => task({ status }),
    [`POST /tasks/${id}/replay`]: () => {
      status = 'PENDING';
      return {};
    },
  });
  fireEvent.click(await screen.findByRole('button', { name: 'Replay' }));
  await screen.findByText('Pending');
  expect(screen.queryByRole('button', { name: 'Replay' })).toBeNull();
  screen.getByRole('button', { name: 'Cancel' });
});

test('explains why an action failed', async () => {
  renderApp(`/tasks/${id}`, { [`GET /tasks/${id}`]: task({ status: 'QUEUED' }) });
  fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
  await waitFor(() => within(screen.getByRole('alert')).getByText(/No POST/));
});

test('offers no action for a task that is being stopped', async () => {
  const current = task({ status: 'RUNNING', cancelRequestedAt: '2026-01-01T10:00:00.000Z' });
  renderApp(`/tasks/${id}`, { [`GET /tasks/${id}`]: () => current });
  await screen.findByText('Stopping…');
  expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
});
