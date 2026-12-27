create table tasks (
  id uuid primary key default gen_random_uuid(),
  type text not null,
  payload jsonb not null default '{}',
  priority text not null default 'default' check (priority in ('high', 'default', 'low')),
  status text not null default 'PENDING' check (
    status in (
      'BLOCKED', 'PENDING', 'QUEUED', 'RUNNING', 'RETRYING',
      'COMPLETED', 'DEAD_LETTER', 'CANCELLED', 'SKIPPED'
    )
  ),
  run_at timestamptz not null default now(),
  attempt int not null default 0 check (attempt >= 0),
  max_attempts int not null default 3 check (max_attempts >= 1),
  timeout_seconds int not null default 300 check (timeout_seconds >= 1),
  result jsonb,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  queued_at timestamptz,
  started_at timestamptz,
  finished_at timestamptz
);

-- Finds tasks that are due.
create index tasks_due_idx on tasks (run_at) where status in ('PENDING', 'RETRYING');

-- Lists tasks, newest first, with or without a status filter.
create index tasks_created_idx on tasks (created_at desc, id desc);
create index tasks_status_created_idx on tasks (status, created_at desc, id desc);

create table task_events (
  id bigint generated always as identity primary key,
  task_id uuid not null references tasks (id) on delete cascade,
  from_status text,
  to_status text not null,
  attempt int not null,
  error text,
  created_at timestamptz not null default now()
);

create index task_events_task_idx on task_events (task_id, id);

-- Both the TypeScript services and the Go workers change task status. Recording history here means
-- neither of them can forget to.
create function set_task_updated_at() returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end
$$;

create trigger tasks_set_updated_at before update on tasks
for each row execute function set_task_updated_at();

create function record_task_event() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    insert into task_events (task_id, to_status, attempt)
    values (new.id, new.status, new.attempt);
  else
    insert into task_events (task_id, from_status, to_status, attempt, error)
    values (new.id, old.status, new.status, new.attempt, new.error);
  end if;
  return null;
end
$$;

create trigger tasks_record_insert after insert on tasks
for each row execute function record_task_event();

create trigger tasks_record_status_change after update on tasks
for each row when (old.status is distinct from new.status)
execute function record_task_event();
