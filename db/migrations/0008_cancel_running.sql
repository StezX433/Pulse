-- Asks the worker to stop a running task. It sees the request when it next renews its lease.
alter table tasks add column cancel_requested_at timestamptz;

create or replace function status_after_failure(task tasks, is_permanent boolean)
returns text language sql immutable as $$
  select case
    when task.cancel_requested_at is not null then 'CANCELLED'
    when is_permanent or task.attempt - task.uncounted_attempts >= task.max_attempts
      then 'DEAD_LETTER'
    else 'RETRYING'
  end
$$;
