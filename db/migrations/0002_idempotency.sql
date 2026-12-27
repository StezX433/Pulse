-- The hash tells a repeated request apart from a different one that reuses the same key.
alter table tasks
  add column idempotency_key text unique,
  add column request_hash bytea;
