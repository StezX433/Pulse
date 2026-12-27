-- Finds queued tasks whose message may have been lost.
create index tasks_queued_idx on tasks (queued_at) where status = 'QUEUED';
