// @vitest-environment happy-dom
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { expect, test } from 'vitest';
import { makeTask, renderApp, setUpApp } from '../testing.js';

setUpApp();

test('lists failed tasks with their errors, and replays one', async () => {
  let items = ['a', 'b'].map((id) =>
    makeTask({ id, type: `task-${id}`, status: 'DEAD_LETTER', error: `error ${id}` }),
  );
  const requests = renderApp('/dead-letter?cursor=x', {
    'GET /tasks': () => ({ items, nextCursor: null }),
    'GET /stats/current': () => ({ DEAD_LETTER: items.length }),
    'POST /tasks/a/replay': () => {
      items = items.filter(({ id }) => id !== 'a');
      return {};
    },
  });
  const row = (await screen.findByText('error a')).closest('tr')!;
  expect(requests).toContain('GET /tasks?cursor=x&status=DEAD_LETTER');
  await screen.findByRole('link', { name: 'Dead letter 2' });

  fireEvent.click(within(row).getByRole('button', { name: 'Replay' }));
  await waitFor(() => expect(screen.queryByText('error a')).toBeNull());
  screen.getByText('error b');
  await screen.findByRole('link', { name: 'Dead letter 1' });
});
