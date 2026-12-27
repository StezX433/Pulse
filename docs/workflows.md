# Workflows

A workflow is a set of steps that wait for each other. Each step is a task, with the same retries,
timeouts and priorities as any other.

[`examples/file-report.json`](../examples/file-report.json) describes this one:

```mermaid
flowchart LR
    download --> validate
    validate --> process-sales --> report
    validate --> process-refunds --> report
    report --> notify
```

Its steps use the built-in `echo` and `sleep` handlers in place of real work, so you can run it as is.

## Running it

```sh
# Create the workflow. The response includes its ID.
curl http://localhost:3000/workflows \
  -H "Authorization: Bearer $PULSE_API_KEY" -H "Content-Type: application/json" \
  -d @examples/file-report.json

# Start a run. The response includes the ID of the run.
curl http://localhost:3000/workflows/<workflow id>/runs \
  -H "Authorization: Bearer $PULSE_API_KEY" -H "Content-Type: application/json" \
  -d '{"input": {"file": "sales.csv", "email": "team@example.com"}}'

# Watch it.
curl http://localhost:3000/runs/<run id> -H "Authorization: Bearer $PULSE_API_KEY"
```

## Steps

A step takes the same fields as a task, except `runAt`, plus:

- `key`: its name within the workflow.
- `dependsOn`: the keys of the steps it waits for. Steps that wait for nothing start right away, and steps
  that do not depend on each other run at the same time.

Steps cannot wait for each other in a circle. Pulse checks this when you create the workflow.

## Passing values between steps

In a payload, `{ "$from": "download.path" }` is replaced by the `path` field of the result of `download`.

| Reference                       | Value                                       |
| ------------------------------- | ------------------------------------------- |
| `{ "$from": "download" }`       | The whole result of `download`              |
| `{ "$from": "download.files.0" }` | The first item of its `files` list        |
| `{ "$from": "input.email" }`    | `email` from the input of the run           |

A step can only use results of steps it waits for, directly or through others. If a value is missing from
the input, the run is refused. If it is missing from a result, the step that needs it fails.

## When a step fails

A step fails for good when its retries run out. Then:

1. Steps that depend on it, directly or through others, are `SKIPPED`.
2. Other steps still run.
3. When nothing is left to do, the run is `FAILED`.

Once the cause is fixed, `POST /tasks/:id/replay` on the failed step continues the run from there. Steps
that had completed do not run again.

## Runs

| Status      | Meaning                                                    |
| ----------- | ---------------------------------------------------------- |
| `RUNNING`   | Some steps have not finished                               |
| `COMPLETED` | Every step completed                                       |
| `FAILED`    | At least one step did not complete                         |
| `CANCELLED` | Someone cancelled the run before every step had completed  |

A run copies the steps when it starts, so changing or deleting the workflow does not affect it.

`POST /runs/:id/cancel` cancels every step that has not finished. Steps that are running stop within about
5 seconds.
