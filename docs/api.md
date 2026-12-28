# API reference

The API speaks JSON. Send an API key with every request, except to `/health` and `/live`:

```
Authorization: Bearer <your key>
```

Every key can see and change everything. [Creating a key](../README.md#quickstart) prints it once; only a
hash is stored.

## Tasks

| Endpoint                 | Purpose                                                       |
| ------------------------ | ------------------------------------------------------------- |
| `POST /tasks`            | Create a task                                                 |
| `GET /tasks`             | [List](#lists) tasks. Filters: `status`, `type`, `priority`, `scheduleId` |
| `GET /tasks/:id`         | Get a task, with its payload, result and history (`events`)   |
| `POST /tasks/:id/cancel` | Cancel a task that has not finished                           |
| `POST /tasks/:id/replay` | Run a `DEAD_LETTER` task again, with a full set of attempts   |

### Creating a task

```json
POST /tasks
{
  "type": "http",
  "payload": { "url": "https://api.example.com/reports", "method": "POST" },
  "priority": "high",
  "runAt": "2027-01-15T09:00:00+05:30"
}
```

| Field            | Required | Default   | Meaning                                              |
| ---------------- | -------- | --------- | ---------------------------------------------------- |
| `type`           | Yes      |           | Which [handler](../README.md#task-types) runs it     |
| `payload`        |          | `{}`      | An object for the handler                            |
| `priority`       |          | `default` | `high`, `default` or `low`                           |
| `runAt`          |          | now       | When to run it, with a time zone                     |
| `maxAttempts`    |          | 3         | How often to try, from 1 to 20                       |
| `timeoutSeconds` |          | 300       | How long one attempt may take, up to 86,400 (a day)  |

The response is `201` and the task.

**Safe retries:** if you send an `Idempotency-Key` header, repeating the request does not create a second
task. It returns `200` and the task from the first time. Using the same key for a different request is
refused with `422`.

### Cancelling a task

The response is `200` if the task is cancelled, or `202` if it is running. Its worker then stops it within
about 5 seconds. A task that finishes before that is saved as `COMPLETED`.

## Schedules

| Endpoint                     | Purpose                                                        |
| ---------------------------- | -------------------------------------------------------------- |
| `POST /schedules`            | Create a schedule                                              |
| `GET /schedules`             | Get all schedules                                              |
| `GET /schedules/:id`         | Get a schedule                                                 |
| `PATCH /schedules/:id`       | Change some of its fields. `task` is replaced as a whole       |
| `DELETE /schedules/:id`      | Delete a schedule, but keep the tasks it created               |
| `POST /schedules/:id/pause`  | Stop creating tasks                                            |
| `POST /schedules/:id/resume` | Continue. Runs during the pause are not made up for            |

| Field        | Required | Default    | Meaning                                                       |
| ------------ | -------- | ---------- | ------------------------------------------------------------- |
| `name`       | Yes      |            | A unique name                                                 |
| `cron`       | Yes      |            | When to run, such as `0 9 * * *`                              |
| `timezone`   |          | `UTC`      | Such as `Asia/Kolkata`                                        |
| `missedRuns` |          | `run_once` | `run_once` or `skip`: what to do about runs that were missed  |
| `task`       | Yes      |            | The task to create. Same fields as above, except `runAt`      |

See [Schedules](schedules.md) for examples and details.

## Workflows

| Endpoint                   | Purpose                                                          |
| -------------------------- | ---------------------------------------------------------------- |
| `POST /workflows`          | Create a workflow                                                |
| `GET /workflows`           | Get all workflows                                                |
| `GET /workflows/:id`       | Get a workflow                                                   |
| `PUT /workflows/:id`       | Replace a workflow. Runs that already started are not affected   |
| `DELETE /workflows/:id`    | Delete a workflow, but keep its runs                             |
| `POST /workflows/:id/runs` | Start a run, with an optional `input` object                     |
| `GET /runs`                | [List](#lists) runs. Filters: `workflowId`, `status`             |
| `GET /runs/:id`            | Get a run and its steps (`tasks`)                                |
| `POST /runs/:id/cancel`    | Cancel a run and every step that has not finished                |

A workflow has a unique `name` and 1 to 200 `steps`. Each step takes the fields of a task, except `runAt`,
plus a `key` and the keys it waits for in `dependsOn`. See [Workflows](workflows.md) for examples, passing
values between steps, and what happens when a step fails.

## Workers and statistics

| Endpoint             | Purpose                                                                |
| -------------------- | ---------------------------------------------------------------------- |
| `GET /workers`       | Workers that are `online`, and those that went `offline` or `stopped` in the last day |
| `GET /stats/current` | How many tasks have each status now. Finished ones are left out, except `DEAD_LETTER` |
| `GET /stats/history` | Outcomes, run times and waiting times. `range` is `1h` (default), `24h` or `7d` |
| `GET /health`        | `200` if the API can reach the database, otherwise `503`               |

## Live updates

`GET /live` is a WebSocket that says when something has changed, so that you know when to load data again.

1. Connect, and send `{"apiKey": "<your key>"}` within 5 seconds.
2. The API answers `{"type": "ready"}`. If the key is not valid, it closes the connection with code 4401.
3. After changes, at most once a second, it sends `{"type": "changed"}`.

Messages can be lost, so also load data again from time to time.

## Lists

`GET /tasks` and `GET /runs` return the newest first, in pages:

```json
{ "items": [], "nextCursor": "0198c7a2-…" }
```

`limit` sets the size of a page, from 1 to 100 (default 50). To get the next page, send `nextCursor` as
`cursor`. It is `null` on the last page. Lists leave out the payload and result of tasks.

## Errors

```json
{
  "error": {
    "code": "invalid_request",
    "message": "The request is not valid",
    "issues": [{ "path": "maxAttempts", "message": "Too big: expected number to be <=20" }]
  }
}
```

Use `code` in your programs, because messages can change. `issues` is only there for `invalid_request`.

| Status | Meaning                                                                             |
| ------ | ----------------------------------------------------------------------------------- |
| `400`  | The request is not valid, or a workflow is missing a value in its `input`           |
| `401`  | There is no API key, or it is wrong                                                 |
| `404`  | It does not exist                                                                   |
| `409`  | The current status does not allow it, or the name is taken                          |
| `413`  | The request is larger than 1 MB                                                     |
| `422`  | The idempotency key was used for a different request                                |
| `500`  | Something went wrong in Pulse. Its log says what                                    |
