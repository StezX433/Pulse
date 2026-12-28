import type { Task, TaskEvent } from '@pulse/api/types';
import { canTransition } from '@pulse/shared';
import { Link, useParams } from 'react-router';
import { useGet } from '../api/hooks.js';
import { ActionButton } from '../components/action-button.js';
import { Facts, Json } from '../components/facts.js';
import { Loaded } from '../components/query-state.js';
import { StatusBadge } from '../components/status.js';
import { RunTime } from '../components/task-table.js';
import { Time } from '../components/time.js';
import { formatDuration } from '../format.js';

export function TaskPage() {
  const { id } = useParams();
  const task = useGet<Task>(`/tasks/${id}`);
  return <Loaded query={task}>{(data) => <TaskDetails task={data} />}</Loaded>;
}

function TaskDetails({ task }: { task: Task }) {
  const isStopping = task.status === 'RUNNING' && task.cancelRequestedAt !== null;
  return (
    <>
      <div className="title">
        <h1>{task.type}</h1>
        <StatusBadge status={task.status} />
        {isStopping && <span className="hint">Stopping…</span>}
        {canTransition(task.status, 'CANCELLED') && !isStopping && (
          <ActionButton label="Cancel" path={`/tasks/${task.id}/cancel`} />
        )}
        {task.status === 'DEAD_LETTER' && (
          <ActionButton label="Replay" path={`/tasks/${task.id}/replay`} />
        )}
      </div>
      {task.error && <p className="notice">{task.error}</p>}
      <Facts
        items={{
          ID: <code>{task.id}</code>,
          Priority: task.priority,
          Attempts: `${task.attempt} (limit ${task.maxAttempts})`,
          'Time limit': formatDuration(task.timeoutSeconds * 1000),
          'Run time': <RunTime task={task} />,
          Created: <Time value={task.createdAt} />,
          'Runs next': isWaiting(task) ? <Time value={task.runAt} /> : null,
          Worker: task.workerId,
          Schedule: task.scheduleId && (
            <Link to={`/tasks?scheduleId=${task.scheduleId}`}>Tasks from the same schedule</Link>
          ),
          Workflow: task.workflowRunId && (
            <Link to={`/runs/${task.workflowRunId}`}>Step “{task.workflowStep}” of a run</Link>
          ),
        }}
      />
      <div className="columns">
        <section className="card">
          <h2>History</h2>
          <Timeline events={task.events} />
        </section>
        <div className="content">
          <Json title="Payload" value={task.payload} />
          {task.status === 'COMPLETED' && <Json title="Result" value={task.result} />}
        </div>
      </div>
    </>
  );
}

function isWaiting({ status }: Task): boolean {
  return status === 'PENDING' || status === 'RETRYING';
}

/** Every status the task has had, and how long after the one before. */
function Timeline({ events }: { events: TaskEvent[] }) {
  return (
    <ol className="timeline">
      {events.map((event, index) => (
        <li key={index}>
          <StatusBadge status={event.to} />
          <span className="hint">
            {event.to === 'RUNNING' && `attempt ${event.attempt}, `}
            {index === 0 ? (
              <Time value={event.at} />
            ) : (
              `after ${timeBetween(events[index - 1]!, event)}`
            )}
          </span>
          {event.error && <p className="error">{event.error}</p>}
        </li>
      ))}
    </ol>
  );
}

function timeBetween(earlier: TaskEvent, later: TaskEvent): string {
  return formatDuration(Math.max(0, Date.parse(later.at) - Date.parse(earlier.at)));
}
