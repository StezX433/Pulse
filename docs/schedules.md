# Schedules

A schedule creates a task each time its cron expression matches. This one creates a report every day at
9:00 in India:

```json
POST /schedules
{
  "name": "Daily finance report",
  "cron": "0 9 * * *",
  "timezone": "Asia/Kolkata",
  "task": {
    "type": "report",
    "payload": { "kind": "finance" },
    "priority": "high"
  }
}
```

`task` accepts the same fields as `POST /tasks`, except `runAt`.

## Cron expressions

The five fields are minute, hour, day of the month, month and day of the week.

| Expression             | Runs                                      |
| ---------------------- | ----------------------------------------- |
| `*/15 * * * *`         | Every 15 minutes                          |
| `0 9 * * MON-FRI`      | At 9:00 on weekdays                       |
| `0 0 L * *`            | At midnight on the last day of the month  |
| `@daily`               | At midnight. Also `@hourly`, `@weekly`, `@monthly` and `@yearly` |

If both the day of the month and the day of the week are set, a day needs to match only one of them. This
is how standard cron works.

Without a `timezone`, times are in UTC.

## When clocks change

- **Clocks go forward:** a job at 2:30 still runs on the day that 2:30 does not exist. It runs at 3:00.
- **Clocks go back:** a job at 1:30 runs once on the day that 1:30 happens twice.
- Jobs that run every hour, or every few minutes, keep an even pace.

## Missed runs

A run is missed if it is more than a minute late, for example because no scheduler was running.
`missedRuns` decides what happens next:

- `run_once` (the default) creates **one** task, however many runs were missed.
- `skip` creates none, and waits for the next run.

Runs that were due while a schedule was paused are never made up for.

## No duplicates

Each run creates one task, even with several schedulers. A schedule is locked while its task is created,
both changes are saved together, and the database rejects a second task for the same run.

Like any other task, a scheduled one [can run more than once](reliability.md#the-guarantee) if a worker
crashes.

## Finding the tasks

`GET /tasks?scheduleId=<id>` lists the tasks a schedule created. `scheduledFor` is the time the run was
due. After missed runs, it is the time of the first one.
