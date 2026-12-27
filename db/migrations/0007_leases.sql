-- A running task belongs to its worker until this time. The worker keeps extending it, so a lease
-- that has expired means the worker crashed or lost its connection.
alter table tasks add column lease_expires_at timestamptz;

-- Tasks left behind by crashes before leases existed.
update tasks set lease_expires_at = now() where status = 'RUNNING';

create index tasks_lease_idx on tasks (lease_expires_at) where status = 'RUNNING';
