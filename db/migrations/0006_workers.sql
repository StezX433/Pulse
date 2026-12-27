create table workers (
  -- Unique to each run of a worker process.
  id text primary key,
  concurrency int not null,
  running_tasks int not null default 0,
  started_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  -- Set when a worker shuts down normally. A crashed worker only stops being seen.
  stopped_at timestamptz
);

-- The worker that ran the latest attempt. Not a foreign key, because old workers are removed.
alter table tasks add column worker_id text;
