create table workflows (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  -- The steps: what each one runs, and which others it waits for.
  steps jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger workflows_set_updated_at before update on workflows
for each row execute function set_task_updated_at();

-- One execution of a workflow. Its steps are copied to "tasks" when it starts, so later changes to
-- the workflow do not affect it.
create table workflow_runs (
  id uuid primary key default gen_random_uuid(),
  workflow_id uuid references workflows (id) on delete set null,
  workflow_name text not null,
  input jsonb not null default '{}',
  status text not null default 'RUNNING'
    check (status in ('RUNNING', 'COMPLETED', 'FAILED', 'CANCELLED')),
  cancel_requested_at timestamptz,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);

create index workflow_runs_created_idx on workflow_runs (created_at desc, id desc);
create index workflow_runs_workflow_idx on workflow_runs (workflow_id, created_at desc, id desc);

alter table tasks
  add column workflow_run_id uuid references workflow_runs (id) on delete cascade,
  add column workflow_step text,
  -- The step's place in the definition, for display.
  add column workflow_position int,
  -- When the scheduler last looked at what this task's outcome means for the rest of its run.
  add column advanced_at timestamptz,
  add constraint tasks_workflow_step_check check ((workflow_run_id is null) = (workflow_step is null));

create unique index tasks_workflow_step_idx on tasks (workflow_run_id, workflow_step);

-- Finds outcomes that the scheduler has not looked at yet.
create index tasks_to_advance_idx on tasks (finished_at)
  where workflow_run_id is not null and advanced_at is null
    and status in ('COMPLETED', 'DEAD_LETTER', 'CANCELLED', 'SKIPPED');

create table task_dependencies (
  task_id uuid not null references tasks (id) on delete cascade,
  depends_on_id uuid not null references tasks (id) on delete cascade,
  primary key (task_id, depends_on_id)
);

create index task_dependencies_reverse_idx on task_dependencies (depends_on_id);
