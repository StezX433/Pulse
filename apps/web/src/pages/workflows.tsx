import type { Page, RunSummary, Workflow } from '@pulse/api/types';
import { Link, useSearchParams } from 'react-router';
import { useGet } from '../api/hooks.js';
import { SelectFilter } from '../components/filters.js';
import { Pager } from '../components/pager.js';
import { Loaded } from '../components/query-state.js';
import { StatusBadge, statusLabel } from '../components/status.js';
import { TableCard } from '../components/task-table.js';
import { Elapsed, Time } from '../components/time.js';

const RUN_STATUSES = [
  'RUNNING',
  'COMPLETED',
  'FAILED',
  'CANCELLED',
] satisfies RunSummary['status'][];
const STATUS_OPTIONS = RUN_STATUSES.map((value) => ({ value, label: statusLabel(value) }));

export function WorkflowsPage() {
  const [parameters] = useSearchParams();
  const workflows = useGet<{ items: Workflow[] }>('/workflows');
  const runs = useGet<Page<RunSummary>>(`/runs?${parameters}`);

  return (
    <>
      <h1>Workflow runs</h1>
      <div className="filters">
        <SelectFilter
          label="Workflow"
          name="workflowId"
          options={(workflows.data?.items ?? []).map(({ id, name }) => ({
            value: id,
            label: name,
          }))}
        />
        <SelectFilter label="Status" name="status" options={STATUS_OPTIONS} />
      </div>
      <Loaded query={runs}>
        {({ items, nextCursor }) => (
          <>
            <TableCard
              isEmpty={items.length === 0}
              emptyText="No runs match. Start one with POST /workflows/:id/runs."
            >
              <thead>
                <tr>
                  <th>Run</th>
                  <th>Status</th>
                  <th className="number">Total time</th>
                  <th>Started</th>
                </tr>
              </thead>
              <tbody>
                {items.map((run) => (
                  <tr key={run.id}>
                    <td>
                      <Link to={`/runs/${run.id}`}>
                        {run.workflowName} <code>{run.id.slice(0, 8)}</code>
                      </Link>
                    </td>
                    <td>
                      <StatusBadge status={run.status} />
                    </td>
                    <td className="number">
                      <Elapsed from={run.createdAt} to={run.finishedAt} />
                    </td>
                    <td>
                      <Time value={run.createdAt} />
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
