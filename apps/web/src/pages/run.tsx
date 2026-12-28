import type { Run } from '@pulse/api/types';
import { Link, useParams } from 'react-router';
import { useGet } from '../api/hooks.js';
import { ActionButton } from '../components/action-button.js';
import { Facts, Json } from '../components/facts.js';
import { Loaded } from '../components/query-state.js';
import { StatusBadge } from '../components/status.js';
import { Elapsed, Time } from '../components/time.js';
import { RunGraph } from '../graph/run-graph.js';

export function RunPage() {
  const { id } = useParams();
  const run = useGet<Run>(`/runs/${id}`);
  return <Loaded query={run}>{(data) => <RunDetails run={data} />}</Loaded>;
}

function RunDetails({ run }: { run: Run }) {
  const isRunning = run.status === 'RUNNING';
  const isStopping = isRunning && run.cancelRequestedAt !== null;
  const failed = run.tasks.filter(({ status }) => status === 'DEAD_LETTER');
  return (
    <>
      <div className="title">
        <h1>{run.workflowName}</h1>
        <StatusBadge status={run.status} />
        {isStopping && <span className="hint">Stopping…</span>}
        {isRunning && !isStopping && (
          <ActionButton label="Cancel" path={`/runs/${run.id}/cancel`} />
        )}
      </div>
      {failed.map((step) => (
        <p key={step.id} className="notice">
          <Link to={`/tasks/${step.id}`}>{step.workflowStep}</Link> failed: {step.error}
        </p>
      ))}
      <RunGraph steps={run.tasks} />
      <Facts
        items={{
          ID: <code>{run.id}</code>,
          Started: <Time value={run.createdAt} />,
          'Total time': <Elapsed from={run.createdAt} to={run.finishedAt} />,
        }}
      />
      <Json title="Input" value={run.input} />
    </>
  );
}
