# Pulse

A distributed job scheduler and workflow engine. Developers submit tasks through an API, and Pulse
schedules them, distributes them across workers, tracks their progress and recovers from failures.

![The Pulse dashboard: live task counts, a workflow whose steps run one after another, and a task that a second worker finished after the first one was killed](docs/demo.gif)

- **Fast:** about 1,250 tasks per second on one laptop
- **Scales:** six workers did six times as much as one
- **Survives crashes:** 6,000 of 6,000 tasks completed although one of three workers was killed

[Benchmarks](docs/benchmarks.md) shows how these were measured.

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
- **Monitoring:** Prometheus metrics, alerts and a Grafana dashboard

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
    Prometheus[Prometheus<br/>and Grafana] -.->|metrics| API & Scheduler & W1 & W2 & W3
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

## Quickstart

You only need Docker.

```sh
docker compose --profile full up --build --wait
docker compose exec api node apps/api/dist/auth/cli.js create local     # prints an API key
```

Open the dashboard at <http://localhost:8080> and sign in with the key. Then submit a task, with the key in
`PULSE_API_KEY`, and watch it appear:

```sh
curl http://localhost:3000/tasks \
  -H "Authorization: Bearer $PULSE_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"type": "echo", "payload": {"message": "hello"}}'
```

This starts three workers. Set `WORKERS` to change that. Grafana is at <http://localhost:3001>.

To stop everything, run `docker compose --profile full down`. Your data is kept, unless you add `-v`.

All ports only accept connections from your own computer, and the passwords are defaults for local use.
Before running Pulse on a server, change them and put HTTPS in front of the dashboard and API.

## Documentation

- [API reference](docs/api.md): every endpoint, field and error
- [Schedules](docs/schedules.md): cron expressions, time zones and missed runs
- [Workflows](docs/workflows.md): chaining tasks and passing results between them
- [Reliability](docs/reliability.md): what Pulse guarantees and how it recovers from failures
- [Monitoring](docs/monitoring.md): metrics, alerts and the Grafana dashboard
- [Benchmarks](docs/benchmarks.md): how fast it is, and how that was measured
- [Architecture decisions](docs/decisions.md): why it is built this way, and what that costs

## Development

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

If you ran the quickstart, stop it first, because both use the same ports.

### Task types

| Type    | What it does                                                            |
| ------- | ----------------------------------------------------------------------- |
| `echo`  | Returns its payload                                                     |
| `sleep` | Waits for the number of seconds in the payload, such as `{"seconds": 5}` |
| `http`  | Sends an HTTP request, such as `{"url": "https://api.example.com/reports", "method": "POST", "body": {"id": 1}, "headers": {}}`. The host must be listed in `HTTP_ALLOWED_HOSTS`. Server errors are retried, but not requests that the server refuses |

Add your own in [`worker/internal/handler`](worker/internal/handler/builtin.go).

Handlers can run more than once for the same task, so they must be safe to repeat. See
[Reliability](docs/reliability.md) for what Pulse guarantees and how it recovers from failures.

### Tests

Run `npm test` for the TypeScript services, `npm run test:worker` for the worker, and
`npm run test:e2e` for everything together. They need PostgreSQL and Redis running, and use temporary
databases and Redis databases 13 to 15. `npm run test:alerts` tests the alerts, and only needs Docker.

Stop Pulse first, and run one at a time: some tests listen for live updates, which everything on the same
Redis server receives.

## License

[MIT](LICENSE)
