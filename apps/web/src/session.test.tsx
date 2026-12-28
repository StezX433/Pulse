// @vitest-environment happy-dom
import { fireEvent, screen } from '@testing-library/react';
import { expect, test } from 'vitest';
import { API_KEY, renderApp, setUpApp } from './testing.js';

setUpApp({ signedIn: false });

const responses = { 'GET /stats/current': { RUNNING: 3 } };

function signIn(apiKey: string) {
  fireEvent.change(screen.getByLabelText('API key'), { target: { value: apiKey } });
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
}

test('refuses a wrong key', async () => {
  renderApp('/', responses);
  signIn('wrong');
  expect((await screen.findByRole('alert')).textContent).toBe('This API key is not valid');
  expect(localStorage.length).toBe(0);
});

test('signs in with a valid key, remembers it, and forgets it on sign-out', async () => {
  renderApp('/', responses);
  signIn(` ${API_KEY} `);
  await screen.findByRole('heading', { name: 'Overview' });
  expect(localStorage.getItem('pulse.apiKey')).toBe(API_KEY);

  fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
  screen.getByLabelText('API key');
  expect(localStorage.length).toBe(0);
});

test('asks for a new key once the old one is refused', async () => {
  localStorage.setItem('pulse.apiKey', 'revoked');
  renderApp('/', responses);
  expect((await screen.findByRole('alert')).textContent).toBe('Your API key no longer works');
  expect(localStorage.length).toBe(0);
});
