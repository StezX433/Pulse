import type { CurrentTasks, History, Worker } from '@pulse/api/types';
import type { ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { useGet } from '../api/hooks.js';
import { ColumnChart } from '../charts/column-chart.js';
import { DurationChart } from '../charts/line-chart.js';
import { Loaded } from '../components/query-state.js';
import { formatCount, formatDuration } from '../format.js';

const RANGES = { '1h': 'Last hour', '24h': 'Last 24 hours', '7d': 'Last 7 days' };
type Range = keyof typeof RANGES;

export function OverviewPage() {
  return (
    <>
      <h1>Overview</h1>
      <CurrentState />
      <Performance />
    </>
  );
}

function CurrentState() {
  const tasks = useGet<CurrentTasks>('/stats/current');
  const workers = useGet<{ items: Worker[] }>('/workers');
  const online = workers.data?.items.filter(({ status }) => status === 'online');
  const slots = online?.reduce((sum, { concurrency }) => sum + concurrency, 0);

  return (
    <Loaded query={tasks}>
      {(counts) => (
        <section className="tiles" aria-label="Right now">
          <Tile
            label="Active workers"
            value={online ? formatCount(online.length) : '–'}
            detail={slots === undefined ? undefined : `can run ${formatCount(slots)} tasks at once`}
          />
          <Tile label="Running" value={formatCount(counts.RUNNING)} />
          <Tile label="In the queue" value={formatCount(counts.QUEUED)} detail="ready to run" />
          <Tile
            label="Waiting"
            value={formatCount(counts.PENDING + counts.RETRYING + counts.BLOCKED)}
            detail={`${formatCount(counts.RETRYING)} to retry, ${formatCount(counts.BLOCKED)} for other steps`}
          />
          <Tile
            label="Dead letter"
            value={formatCount(counts.DEAD_LETTER)}
            detail="gave up, need attention"
          />
        </section>
      )}
    </Loaded>
  );
}

function Performance() {
  const [parameters, setParameters] = useSearchParams();
  const selected = parameters.get('range');
  const range: Range = selected !== null && selected in RANGES ? (selected as Range) : '1h';
  // Long ranges are slower to compute, and a single task hardly changes them.
  const isShort = range === '1h';
  const history = useGet<History>(`/stats/history?range=${range}`, {
    live: isShort,
    refreshMs: isShort ? 10_000 : 30_000,
  });

  return (
    <>
      <div className="segments" role="group" aria-label="Time range">
        {(Object.keys(RANGES) as Range[]).map((key) => (
          <button
            key={key}
            aria-pressed={key === range}
            onClick={() => setParameters({ range: key }, { replace: true })}
          >
            {RANGES[key]}
          </button>
        ))}
      </div>
      <Loaded query={history}>
        {({ totals, buckets }) => (
          <>
            <section className="tiles" aria-label={RANGES[range]}>
              <Tile label="Completed" value={formatCount(totals.completed)} />
              <Tile label="Failed" value={formatCount(totals.failed)} detail="out of attempts" />
              <Tile
                label="Retries"
                value={formatCount(totals.retried)}
                detail="after a failed attempt"
              />
              <DurationTile label="Median run time" times={totals.runMs} />
              <DurationTile label="Median wait in queue" times={totals.waitMs} />
            </section>
            <div className="charts">
              <ColumnChart
                title="Finished tasks"
                rows={buckets}
                series={[
                  { label: 'Completed', color: 'var(--series-1)', value: (row) => row.completed },
                  { label: 'Failed', color: 'var(--critical)', value: (row) => row.failed },
                ]}
              />
              <DurationChart
                title="Run time"
                rows={buckets}
                series={[
                  {
                    label: '95th percentile',
                    color: 'var(--series-2)',
                    value: (row) => row.runMs?.p95 ?? null,
                  },
                  {
                    label: 'Median',
                    color: 'var(--series-1)',
                    value: (row) => row.runMs?.p50 ?? null,
                  },
                ]}
              />
            </div>
          </>
        )}
      </Loaded>
    </>
  );
}

function DurationTile({ label, times }: { label: string; times: History['totals']['runMs'] }) {
  return (
    <Tile
      label={label}
      value={times ? formatDuration(times.p50) : '–'}
      detail={times ? `95% under ${formatDuration(times.p95)}` : 'no tasks yet'}
    />
  );
}

interface TileProps {
  label: string;
  value: ReactNode;
  detail?: string | undefined;
}

function Tile({ label, value, detail }: TileProps) {
  return (
    <div className="card tile">
      <h2>{label}</h2>
      <p className="value">{value}</p>
      {detail && <p className="hint">{detail}</p>}
    </div>
  );
}
