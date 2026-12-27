alter table schedules
  add column paused_at timestamptz,
  -- What to do about a run that is more than a minute late, for example after an outage.
  add column missed_runs text not null default 'run_once' check (missed_runs in ('run_once', 'skip'));
