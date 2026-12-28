# Pulse

A distributed job scheduler and workflow engine. Developers submit tasks through an API, and Pulse
schedules them, distributes them across workers, tracks their progress and recovers from failures.

![The Pulse dashboard with sample data, showing live task counts and two charts of the last day](docs/dashboard.png)

> **Status:** in development. Everything below works, except for the monitoring features, which are
> next.

## Why

Payments, reports, emails, file processing and data syncs are slow or failure-prone. Running them
inside the main application makes it slow and unreliable too. Pulse moves that work to separate
workers and takes care of retries, scheduling and recovery.

## Features

- **Tasks:** priorities, delayed starts, cancellation and idempotent submission
- **Reliability:** retries with backoff, worker heartbeats, crash recovery and a dead-letter queue
- **Schedules:** cron expressions with time zones and no duplicate runs
- **Workflows:** tasks with dependencies, run as a directed acyclic graph (DAG)
- **Dashboard:** live task status, run times, worker health, workflow graphs and replaying failed
  tasks
- **Monitoring (planned):** Prometheus metrics and Grafana dashboards

## Architecture

```mermaid
flowchart TD
    Client[Developer / Client] --> API[API<br/>Fastify]
    Dashboard[Dashboard<br/>React] <-->|HTTP and WebSocket| API
    API --> PG[(PostgreSQL)]
    Scheduler[Scheduler<br/>Node.js] <-->|due tasks| PG
    Scheduler -->|task IDs| Streams[Redis Streams]
    Streams --> W1[Go worker 1]
    Streams --> W2[Go worker 2]
    Streams --> W3[Go worker N]
    W1 & W2 & W3 <-->|claims, leases, results| PG
    W1 & W2 & W3 & Scheduler -->|something changed| PubSub[Redis Pub/Sub]
    PubSub --> API
```

PostgreSQL holds the state of every task. Redis only delivers messages, so a lost message can always
be recovered. See [Architecture decisions](docs/decisions.md) for the reasoning and trade-offs.

### Task states

```mermaid
stateDiagram-v2
    [*] --> PENDING
    [*] --> BLOCKED: has dependencies
    BLOCKED --> PENDING: dependencies completed
    BLOCKED --> SKIPPED: dependency failed
    BLOCKED --> DEAD_LETTER: needs a value that does not exist
    BLOCKED --> CANCELLED
    PENDING --> QUEUED
    PENDING --> CANCELLED
    QUEUED --> RUNNING
    QUEUED --> CANCELLED
    RUNNING --> COMPLETED
    RUNNING --> RETRYING: failed, attempts left
    RUNNING --> DEAD_LETTER: failed, no attempts left
    RUNNING --> CANCELLED
    RETRYING --> QUEUED
    RETRYING --> CANCELLED
    DEAD_LETTER --> PENDING: replayed
    SKIPPED --> BLOCKED: earlier step replayed
```

## Technology

| Component             | Technology                       |
| --------------------- | -------------------------------- |
| API and scheduler     | Node.js, TypeScript, Fastify     |
| Workers               | Go                               |
| Queue and live events | Redis Streams, Redis Pub/Sub     |
| Database              | PostgreSQL                       |
| Dashboard             | React, TypeScript, WebSockets    |
| Monitoring            | Prometheus, Grafana              |
| Testing               | Vitest, Go testing               |
| Deployment            | Docker                           |

## Running locally

You need Node.js 22.13 or later, Go 1.27.1 or later, and Docker.

```sh
cp .env.example .env
npm install
docker compose up -d --wait
npm run db:migrate
npm run keys -- create local     # prints an API key
```

Start each service in its own terminal. You can run several workers and schedulers.

```sh
npm run start:api
npm run start:scheduler
npm run start:worker
npm run start:web                # the dashboard, at http://localhost:5173
```

Sign in to the dashboard with your API key. Then submit a task, with your key in `PULSE_API_KEY`:

```sh
curl http://localhost:3000/tasks \
  -H "Authorization: Bearer $PULSE_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"type": "echo", "payload": {"message": "hello"}}'
```

| Endpoint                 | Purpose                                                              |
| ------------------------ | -------------------------------------------------------------------- |
| `POST /tasks`            | Create a task. Send an `Idempotency-Key` header to make retries safe |
| `GET /tasks`             | List tasks, filtered by `status`, `type`, `priority` or `scheduleId` |
| `GET /tasks/:id`         | Get a task and its history                                           |
| `POST /tasks/:id/cancel` | Cancel a task. One that is running stops within a few seconds        |
| `POST /tasks/:id/replay` | Run a `DEAD_LETTER` task again, with a full set of attempts          |
| `POST /schedules`        | Create a schedule, which creates a task on each run                  |
| `GET /schedules`         | List schedules                                                       |
| `GET /schedules/:id`     | Get a schedule                                                       |
| `PATCH /schedules/:id`   | Change a schedule. `task` is replaced as a whole                     |
| `DELETE /schedules/:id`  | Delete a schedule, but keep the tasks it created                     |
| `POST /schedules/:id/pause`, `/resume` | Stop and restart a schedule. Runs during a pause are not made up for |
| `POST /workflows`        | Create a workflow: steps that wait for each other                    |
| `GET /workflows`         | List workflows                                                       |
| `GET /workflows/:id`     | Get a workflow                                                       |
| `PUT /workflows/:id`     | Replace a workflow. Runs that already started are not affected       |
| `DELETE /workflows/:id`  | Delete a workflow, but keep its runs                                 |
| `POST /workflows/:id/runs` | Start a workflow, with an optional `input`                         |
| `GET /runs`              | List runs, filtered by `workflowId` or `status`                      |
| `POST /runs/:id/cancel`  | Cancel a run and every step that has not finished                    |
| `GET /runs/:id`          | Get a run and the state of its steps                                 |
| `GET /workers`           | List workers and whether they are online                             |
| `GET /stats/current`     | Count tasks by their current status                                  |
| `GET /stats/history`     | Outcomes and run times over a `range` of `1h`, `24h` or `7d`         |
| `GET /live`              | A WebSocket that says when to load data again                        |
| `GET /health`            | Check that the API can reach the database. Needs no API key          |

### Task types

| Type    | What it does                                                            |
| ------- | ----------------------------------------------------------------------- |
| `echo`  | Returns its payload                                                     |
| `sleep` | Waits for the number of seconds in the payload, such as `{"seconds": 5}` |
| `http`  | Sends an HTTP request, such as `{"url": "https://api.example.com/reports", "method": "POST", "body": {"id": 1}, "headers": {}}`. The host must be listed in `HTTP_ALLOWED_HOSTS`. Server errors are retried, but not requests that the server refuses |

Add your own in [`worker/internal/handler`](worker/internal/handler/builtin.go).

[Schedules](docs/schedules.md) explains cron expressions, time zones and missed runs.

[Workflows](docs/workflows.md) explains how to chain tasks and pass results between them.

Handlers can run more than once for the same task, so they must be safe to repeat. See
[Reliability](docs/reliability.md) for what Pulse guarantees and how it recovers from failures.

### Tests

Run `npm test` for the TypeScript services, `npm run test:worker` for the worker, and
`npm run test:e2e` for everything together. All of them need PostgreSQL and Redis running. They use
temporary databases, and Redis databases 13 to 15.

## License

[MIT](LICENSE)
