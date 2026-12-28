// Measures how fast Pulse runs tasks. Needs a running Pulse and an API key:
//
//   PULSE_API_KEY=... node scripts/load-test.js --tasks 10000
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';

const { values } = parseArgs({
  options: {
    url: { type: 'string', default: process.env.PULSE_URL ?? 'http://127.0.0.1:3000' },
    /** How many tasks to create. */
    tasks: { type: 'string', default: '10000' },
    /** How many requests to have open at the same time. */
    clients: { type: 'string', default: '50' },
    /** How long each task takes. With 0, only Pulse itself is measured. */
    'task-ms': { type: 'string', default: '0' },
    /** Prints one line of JSON instead of a report. */
    json: { type: 'boolean', default: false },
  },
});
const taskCount = Number(values.tasks);
const clientCount = Number(values.clients);
const taskMs = Number(values['task-ms']);
const apiKey = process.env.PULSE_API_KEY;
if (!apiKey) fail('Set PULSE_API_KEY to an API key');
if (!(taskCount > 0 && clientCount > 0 && taskMs >= 0)) fail('Options must be positive numbers');

const TIMEOUT_MS = 10 * 60_000;
const task = taskMs > 0 ? { type: 'sleep', payload: { seconds: taskMs / 1000 } } : { type: 'echo' };

const responseTimes = [];
const ids = new Set();
const startedAt = performance.now();
let remaining = taskCount;
await Promise.all(
  Array.from({ length: Math.min(clientCount, taskCount) }, async () => {
    while (remaining-- > 0) {
      const start = performance.now();
      const { id } = await request('POST', '/tasks', task);
      responseTimes.push(performance.now() - start);
      ids.add(id);
    }
  }),
);
const createSeconds = (performance.now() - startedAt) / 1000;

const tasks = await waitForTasks();
const time = (value) => Date.parse(value);
const minMax = (list) =>
  list.reduce(
    ([min, max], value) => [Math.min(min, value), Math.max(max, value)],
    [Infinity, -Infinity],
  );
const [firstCreated] = minMax(tasks.map(({ createdAt }) => time(createdAt)));
const [, lastFinished] = minMax(tasks.map(({ finishedAt }) => time(finishedAt)));

const result = {
  tasks: taskCount,
  taskMs,
  completed: tasks.filter(({ status }) => status === 'COMPLETED').length,
  ranMoreThanOnce: tasks.filter(({ attempt }) => attempt > 1).length,
  workers: new Set(tasks.map(({ workerId }) => workerId)).size,
  createdPerSecond: Math.round(taskCount / createSeconds),
  createMs: percentiles(responseTimes),
  finishedPerSecond: Math.round((taskCount / (lastFinished - firstCreated)) * 1000),
  totalSeconds: (lastFinished - firstCreated) / 1000,
  createdToFinishedMs: percentiles(
    tasks.map(({ createdAt, finishedAt }) => time(finishedAt) - time(createdAt)),
  ),
};
if (values.json) {
  console.log(JSON.stringify(result));
} else {
  const show = ({ p50, p95, p99 }) => `median ${p50} ms, 95% ${p95} ms, 99% ${p99} ms`;
  console.log(`Completed            ${result.completed} of ${taskCount} tasks, by ${result.workers} workers
Ran more than once   ${result.ranMoreThanOnce}
Created              ${result.createdPerSecond} per second
API response time    ${show(result.createMs)}
Finished             ${result.finishedPerSecond} per second, ${result.totalSeconds} s in total
Created to finished  ${show(result.createdToFinishedMs)}`);
}
if (result.completed !== taskCount) process.exitCode = 1;

/** Waits until all tasks have finished, and returns them. */
async function waitForTasks() {
  const finished = ['COMPLETED', 'DEAD_LETTER', 'CANCELLED'];
  for (const deadline = Date.now() + TIMEOUT_MS; Date.now() < deadline; await sleep(250)) {
    const found = [];
    let cursor;
    do {
      const query = new URLSearchParams({
        type: task.type,
        limit: '100',
        ...(cursor && { cursor }),
      });
      const page = await request('GET', `/tasks?${query}`);
      const ours = page.items.filter(({ id }) => ids.has(id));
      // Stops early, to put as little load as possible on the system that is being measured.
      if (ours.some(({ status }) => !finished.includes(status))) break;
      found.push(...ours);
      cursor = page.nextCursor;
      if (found.length === taskCount) return found;
    } while (cursor);
  }
  return fail('Some tasks did not finish in time');
}

async function request(method, path, body) {
  const response = await fetch(values.url + path, {
    method,
    headers: {
      authorization: `Bearer ${apiKey}`,
      ...(body && { 'content-type': 'application/json' }),
    },
    ...(body && { body: JSON.stringify(body) }),
  });
  if (!response.ok) fail(`${method} ${path}: ${response.status} ${await response.text()}`);
  return response.json();
}

function percentiles(list) {
  const sorted = list.toSorted((a, b) => a - b);
  const at = (share) => Math.round(sorted[Math.ceil(sorted.length * share) - 1]);
  return { p50: at(0.5), p95: at(0.95), p99: at(0.99) };
}

function fail(message) {
  console.error(message);
  process.exit(1);
}
