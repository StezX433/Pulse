// @vitest-environment happy-dom
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { expect, test } from 'vitest';
import { makeTask, renderApp, setUpApp } from '../testing.js';

setUpApp();

const responses = {
  'GET /tasks': (request: string) =>
    request.includes('cursor=')
      ? { items: [makeTask({ id: 'older-id', type: 'older' })], nextCursor: null }
      : { items: [makeTask({ status: 'RETRYING', attempt: 2 })], nextCursor: 'abc' },
};

test('lists tasks', async () => {
  renderApp('/tasks', responses);
  const row = (await screen.findByRole('link', { name: /echo/ })).closest('tr')!;
  within(row).getByText('Retrying');
  expect(within(row).getByRole('link').getAttribute('href')).toBe(`/tasks/${makeTask().id}`);
});

test('goes to older tasks and back', async () => {
  renderApp('/tasks', responses);
  fireEvent.click(await screen.findByRole('button', { name: 'Older' }));
  await screen.findByRole('link', { name: /older/ });
  fireEvent.click(screen.getByRole('button', { name: 'Newest' }));
  await screen.findByRole('link', { name: /echo/ });
});

test('filters, starting from the first page', async () => {
  const requests = renderApp('/tasks?cursor=abc', responses);
  fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'DEAD_LETTER' } });
  await waitFor(() => expect(requests).toContain('GET /tasks?status=DEAD_LETTER'));

  fireEvent.change(screen.getByLabelText('Type'), { target: { value: 'send-email' } });
  fireEvent.submit(screen.getByLabelText('Type'));
  await waitFor(() => expect(requests).toContain('GET /tasks?status=DEAD_LETTER&type=send-email'));
});
