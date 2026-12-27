-- "attempt" counts every run and never goes down, so that it can tell an old run from the current
-- one. Runs that should not use up max_attempts are counted here as well.
alter table tasks
  add column uncounted_attempts int not null default 0 check (uncounted_attempts >= 0);

-- Decides what happens to a task when its current attempt fails. Shared by every service.
create function status_after_failure(task tasks, is_permanent boolean)
returns text language sql immutable as $$
  select case
    when is_permanent or task.attempt - task.uncounted_attempts >= task.max_attempts
      then 'DEAD_LETTER'
    else 'RETRYING'
  end
$$;

-- A task keeps its last error while it waits to be retried. Record it only for the failure itself.
create or replace function record_task_event() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    insert into task_events (task_id, to_status, attempt)
    values (new.id, new.status, new.attempt);
  else
    insert into task_events (task_id, from_status, to_status, attempt, error)
    values (
      new.id, old.status, new.status, new.attempt,
      case when new.status in ('RETRYING', 'DEAD_LETTER') then new.error end
    );
  end if;
  return null;
end
$$;
