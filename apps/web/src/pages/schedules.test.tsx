// @vitest-environment happy-dom
import type { Schedule } from '@pulse/api/types';
import { fireEvent, screen } from '@testing-library/react';
import { expect, test } from 'vitest';
import { renderApp, setUpApp } from '../testing.js';

setUpApp();

test('lists schedules, and pauses and resumes them', async () => {
  const schedule: Schedule = {
    id: 'nightly',
    name: 'Nightly report',
    cron: '0 2 * * *',
    timezone: 'Asia/Kolkata',
    missedRuns: 'run_once',
    pausedAt: null,
    task: { type: 'report', payload: {}, priority: 'default', maxAttempts: 3, timeoutSeconds: 300 },
    nextRunAt: '2026-01-02T20:30:00.000Z',
    lastRunAt: null,
    createdAt: '2026-01-01T10:00:00.000Z',
    updatedAt: '2026-01-01T10:00:00.000Z',
  };
  renderApp('/schedules', {
    'GET /schedules': { items: [schedule] },
    'POST /schedules/nightly/pause': () => {
      schedule.pausedAt = '2026-01-01T11:00:00.000Z';
      return schedule;
    },
    'POST /schedules/nightly/resume': () => {
      schedule.pausedAt = null;
      return schedule;
    },
  });
  const link = await screen.findByRole('link', { name: 'Nightly report' });
  expect(link.getAttribute('href')).toBe('/tasks?scheduleId=nightly');
  screen.getByText('Asia/Kolkata');

  fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
  await screen.findByText('Paused');
  fireEvent.click(screen.getByRole('button', { name: 'Resume' }));
  await screen.findByText('Active');
});
