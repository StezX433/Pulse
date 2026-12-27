-- Only a hash is stored, so a leaked database does not reveal usable keys. Keys are long and random,
-- so a fast hash is enough.
create table api_keys (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  key_hash bytea not null unique,
  created_at timestamptz not null default now(),
  revoked_at timestamptz
);
