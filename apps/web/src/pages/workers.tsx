import type { Worker } from '@pulse/api/types';
import { useGet } from '../api/hooks.js';
import { Loaded } from '../components/query-state.js';
import { StatusBadge } from '../components/status.js';
import { TableCard } from '../components/task-table.js';
import { Elapsed, Time } from '../components/time.js';

/** Heartbeats are not announced as changes, so this page loads them more often than others. */
const REFRESH_MS = 5_000;

export function WorkersPage() {
  const workers = useGet<{ items: Worker[] }>('/workers', { refreshMs: REFRESH_MS });
  return (
    <>
      <h1>Workers</h1>
      <Loaded query={workers}>
        {({ items }) => (
          <>
            <TableCard
              isEmpty={items.length === 0}
              emptyText="No worker has run in the last day. Start one with “npm run start:worker”."
            >
              <thead>
                <tr>
                  <th>Worker</th>
                  <th>Status</th>
                  <th>Running tasks</th>
                  <th>Last heartbeat</th>
                  <th className="number">Ran for</th>
                </tr>
              </thead>
              <tbody>
                {items.map((worker) => (
                  <tr key={worker.id}>
                    <td>
                      <code>{worker.id}</code>
                    </td>
                    <td>
                      <StatusBadge status={worker.status} />
                    </td>
                    <td>{worker.status === 'online' ? <Load worker={worker} /> : '–'}</td>
                    <td>
                      <Time value={worker.lastSeenAt} />
                    </td>
                    <td className="number">
                      <Elapsed
                        from={worker.startedAt}
                        to={worker.status === 'online' ? null : worker.lastSeenAt}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </TableCard>
            <p className="hint">
              A worker is offline if it stopped without shutting down. Its tasks are given to other
              workers.
            </p>
          </>
        )}
      </Loaded>
    </>
  );
}

function Load({ worker: { runningTasks, concurrency } }: { worker: Worker }) {
  return (
    <span className="load">
      <meter value={runningTasks} max={concurrency} aria-label="Share of slots in use" />
      {runningTasks} of {concurrency}
    </span>
  );
}
