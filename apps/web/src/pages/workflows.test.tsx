// @vitest-environment happy-dom
import type { Run, RunStep } from '@pulse/api/types';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { expect, test } from 'vitest';
import { makeTask, renderApp, setUpApp } from '../testing.js';

setUpApp();

function step(key: string, status: RunStep['status'], ...dependsOn: string[]): RunStep {
  return { ...makeTask({ id: `task-${key}`, status }), workflowStep: key, dependsOn };
}

const run: Run = {
  id: 'run-1',
  workflowId: 'workflow-1',
  workflowName: 'Import',
  status: 'RUNNING',
  input: { file: 'sales.csv' },
  cancelRequestedAt: null,
  createdAt: '2026-01-01T10:00:00.000Z',
  finishedAt: null,
  tasks: [
    step('fetch', 'COMPLETED'),
    { ...step('parse', 'DEAD_LETTER', 'fetch'), error: 'bad file' },
    step('save', 'SKIPPED', 'fetch', 'parse'),
  ],
};
const responses = {
  'GET /workflows': { items: [{ id: 'workflow-1', name: 'Import' }] },
  'GET /runs': { items: [run], nextCursor: null },
  'GET /runs/run-1': run,
  'POST /runs/run-1/cancel': () => {
    run.cancelRequestedAt = '2026-01-01T10:00:01.000Z';
    return run;
  },
};

test('lists runs, and filters them by workflow', async () => {
  const requests = renderApp('/workflows', responses);
  await screen.findByRole('link', { name: /Import/ });
  await screen.findByRole('option', { name: 'Import' });
  fireEvent.change(screen.getByLabelText('Workflow'), { target: { value: 'workflow-1' } });
  await waitFor(() => expect(requests).toContain('GET /runs?workflowId=workflow-1'));
});

test('draws the steps of a run, and cancels it', async () => {
  renderApp('/runs/run-1', responses);
  const save = await screen.findByRole('link', { name: /save/ });
  expect(save.getAttribute('href')).toBe('/tasks/task-save');
  expect(save.textContent).toContain('Skipped');
  expect(save.textContent).toContain('after fetch, parse');
  expect(document.querySelectorAll('.graph path[d^="M"][d*="C"]')).toHaveLength(3);
  screen.getByText(/failed: bad file/);

  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  await screen.findByText('Stopping…');
});
