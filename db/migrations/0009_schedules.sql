create table schedules (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  cron text not null,
  timezone text not null,

  -- The task to create on each run. Same meaning as the columns of "tasks".
  task_type text not null,
  payload jsonb not null,
  priority text not null check (priority in ('high', 'default', 'low')),
  max_attempts int not null check (max_attempts >= 1),
  timeout_seconds int not null check (timeout_seconds >= 1),

  -- Null if the cron expression has no more runs.
  next_run_at timestamptz,
  last_run_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index schedules_due_idx on schedules (next_run_at);

create trigger schedules_set_updated_at before update on schedules
for each row execute function set_task_updated_at();

-- scheduled_for is when the run was due, which can be earlier than when the task was created.
alter table tasks
  add column schedule_id uuid references schedules (id) on delete set null,
  add column scheduled_for timestamptz;

create index tasks_schedule_idx on tasks (schedule_id, created_at desc, id desc);
