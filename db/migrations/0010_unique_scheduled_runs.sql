-- Each run of a schedule creates one task, whatever goes wrong. For example, if someone edits a
-- schedule just after it ran, and the API's clock is slightly behind, the same run comes up again.
create unique index tasks_scheduled_run_idx on tasks (schedule_id, scheduled_for);
