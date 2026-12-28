-- How long a worker may be silent before it counts as offline. Workers can be configured differently.
alter table workers add column lease interval not null default '30 seconds';
