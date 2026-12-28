-- Finds recent events, for statistics. Events are added in time order, which suits a BRIN index: it is
-- tiny, and costs almost nothing to maintain on a table that grows this fast.
create index task_events_created_idx on task_events
  using brin (created_at) with (pages_per_range = 32, autosummarize = on);
