import type { TaskSummary } from '@pulse/api/types';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { StatusBadge } from './status.js';
import { Elapsed, Time } from './time.js';

interface TaskTableProps {
  tasks: TaskSummary[];
}

export function TaskTable({ tasks }: TaskTableProps) {
  return (
    <TableCard isEmpty={tasks.length === 0} emptyText="No tasks match">
      <thead>
        <tr>
          <th>Task</th>
          <th>Status</th>
          <th>Priority</th>
          <th className="number">Attempts</th>
          <th className="number">Run time</th>
          <th>Created</th>
        </tr>
      </thead>
      <tbody>
        {tasks.map((task) => (
          <tr key={task.id}>
            <td>
              <TaskLink task={task} />
            </td>
            <td>
              <StatusBadge status={task.status} />
            </td>
            <td>{task.priority}</td>
            <td className="number">{task.attempt}</td>
            <td className="number">
              <RunTime task={task} />
            </td>
            <td>
              <Time value={task.createdAt} />
            </td>
          </tr>
        ))}
      </tbody>
    </TableCard>
  );
}

/** Only the start of an ID, which is enough to tell tasks apart. */
export function TaskLink({ task }: { task: Pick<TaskSummary, 'id' | 'type'> }) {
  return (
    <Link to={`/tasks/${task.id}`}>
      {task.type} <code>{task.id.slice(0, 8)}</code>
    </Link>
  );
}

/** How long the latest attempt took. Unknown between a failed attempt and the next one. */
export function RunTime({ task }: { task: TaskSummary }) {
  const isRunning = task.status === 'RUNNING';
  if (!isRunning && task.finishedAt === null) return '–';
  return <Elapsed from={task.startedAt} to={task.finishedAt} />;
}

interface TableCardProps {
  isEmpty: boolean;
  emptyText: string;
  children: ReactNode;
}

/** A table that scrolls sideways on narrow screens. */
export function TableCard({ isEmpty, emptyText, children }: TableCardProps) {
  if (isEmpty) return <p className="card empty">{emptyText}</p>;
  return (
    <div className="card table">
      <table>{children}</table>
    </div>
  );
}
