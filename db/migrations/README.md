# Migrations

Plain SQL files, applied in name order by `npm run db:migrate`. Each file runs once, inside its own
transaction.

- Name files `NNNN_description.sql`, for example `0001_tasks.sql`.
- Never edit a migration that has been merged. Add a new one instead; the runner refuses to continue
  if an applied file has changed.
