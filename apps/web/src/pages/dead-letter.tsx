import type { Page, TaskSummary } from '@pulse/api/types';
import { useSearchParams } from 'react-router';
import { useGet } from '../api/hooks.js';
import { ActionButton } from '../components/action-button.js';
import { TypeFilter } from '../components/filters.js';
import { Pager } from '../components/pager.js';
import { Loaded } from '../components/query-state.js';
import { TableCard, TaskLink } from '../components/task-table.js';
import { Time } from '../components/time.js';

export function DeadLetterPage() {
  const [parameters] = useSearchParams();
  const query = new URLSearchParams(parameters);
  query.set('status', 'DEAD_LETTER');
  const tasks = useGet<Page<TaskSummary>>(`/tasks?${query}`);

  return (
    <>
      <div>
        <h1>Dead letter</h1>
        <p className="hint">
          Tasks that Pulse gave up on. Once the cause is fixed, replay them to run them again with a
          full set of attempts.
        </p>
      </div>
      <div className="filters">
        <TypeFilter />
      </div>
      <Loaded query={tasks}>
        {({ items, nextCursor }) => (
          <>
            <TableCard isEmpty={items.length === 0} emptyText="No failed tasks">
              <thead>
                <tr>
                  <th>Task</th>
                  <th>Last error</th>
                  <th className="number">Attempts</th>
                  <th>Failed</th>
                  <th>
                    <span className="visually-hidden">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {items.map((task) => (
                  <tr key={task.id}>
                    <td>
                      <TaskLink task={task} />
                    </td>
                    <td className="long-text">{task.error}</td>
                    <td className="number">{task.attempt}</td>
                    <td>
                      <Time value={task.finishedAt} />
                    </td>
                    <td className="number">
                      <ActionButton label="Replay" path={`/tasks/${task.id}/replay`} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </TableCard>
            <Pager nextCursor={nextCursor} />
          </>
        )}
      </Loaded>
    </>
  );
}
