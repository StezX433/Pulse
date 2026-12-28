// @vitest-environment happy-dom
import { screen, within } from '@testing-library/react';
import { expect, test } from 'vitest';
import { makeWorker, renderApp, setUpApp } from '../testing.js';

setUpApp();

test('shows the health and load of workers', async () => {
  renderApp('/workers', {
    'GET /workers': {
      items: [
        makeWorker({ id: 'busy', runningTasks: 4 }),
        makeWorker({ id: 'crashed', status: 'offline' }),
      ],
    },
  });
  const busy = (await screen.findByText('busy')).closest('tr')!;
  within(busy).getByText('Online');
  within(busy).getByText('4 of 10');
  const crashed = screen.getByText('crashed').closest('tr')!;
  within(crashed).getByText('Offline');
  expect(within(crashed).queryByRole('meter')).toBeNull();
});

test('says how to start a worker if there is none', async () => {
  renderApp('/workers', { 'GET /workers': { items: [] } });
  await screen.findByText(/npm run start:worker/);
});
