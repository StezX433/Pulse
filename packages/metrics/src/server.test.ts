import type { AddressInfo } from 'node:net';
import { afterEach, expect, test } from 'vitest';
import { Counter, createRegistry, serveMetrics } from './index.js';

let stop = () => {};
afterEach(() => stop());

test('serves metrics, and nothing else', async () => {
  const registry = createRegistry();
  new Counter({ name: 'things_total', help: 'Things', registers: [registry] }).inc(3);
  const server = await serveMetrics(registry, { host: '127.0.0.1', port: 0 });
  stop = () => server.close();
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const response = await fetch(`${url}/metrics`);
  expect(response.headers.get('content-type')).toContain('text/plain');
  const text = await response.text();
  expect(text).toContain('things_total 3');
  expect(text).toContain('process_resident_memory_bytes');
  expect((await fetch(url)).status).toBe(404);
});
