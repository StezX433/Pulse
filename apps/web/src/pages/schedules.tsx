import type { Schedule } from '@pulse/api/types';
import { Link } from 'react-router';
import { useGet } from '../api/hooks.js';
import { ActionButton } from '../components/action-button.js';
import { Loaded } from '../components/query-state.js';
import { StatusBadge } from '../components/status.js';
import { TableCard } from '../components/task-table.js';
import { Time } from '../components/time.js';

export function SchedulesPage() {
  const schedules = useGet<{ items: Schedule[] }>('/schedules');
  return (
    <>
      <h1>Schedules</h1>
      <Loaded query={schedules}>
        {({ items }) => (
          <TableCard
            isEmpty={items.length === 0}
            emptyText="There are no schedules. Create one with POST /schedules."
          >
            <thead>
              <tr>
                <th>Name</th>
                <th>Status</th>
                <th>When</th>
                <th>Task type</th>
                <th>Last run</th>
                <th>Next run</th>
                <th>
                  <span className="visually-hidden">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {items.map((schedule) => (
                <ScheduleRow key={schedule.id} schedule={schedule} />
              ))}
            </tbody>
          </TableCard>
        )}
      </Loaded>
    </>
  );
}

function ScheduleRow({ schedule }: { schedule: Schedule }) {
  const isPaused = schedule.pausedAt !== null;
  return (
    <tr>
      <td>
        <Link to={`/tasks?scheduleId=${schedule.id}`} title="Show its tasks">
          {schedule.name}
        </Link>
      </td>
      <td>
        <StatusBadge status={isPaused ? 'paused' : 'active'} />
      </td>
      <td>
        <code>{schedule.cron}</code> <span className="hint">{schedule.timezone}</span>
      </td>
      <td>{schedule.task.type}</td>
      <td>
        <Time value={schedule.lastRunAt} />
      </td>
      <td>
        <Time value={schedule.nextRunAt} />
      </td>
      <td className="number">
        {/* The key forgets an old error once the action changes. */}
        <ActionButton
          key={String(isPaused)}
          label={isPaused ? 'Resume' : 'Pause'}
          path={`/schedules/${schedule.id}/${isPaused ? 'resume' : 'pause'}`}
        />
      </td>
    </tr>
  );
}
