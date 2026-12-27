# Pulse

A distributed job scheduler and workflow engine. Developers submit tasks through an API, and Pulse
schedules them, distributes them across workers, tracks their progress and recovers from failures.

> **Status:** early development. The sections below describe the design; features are being added
> phase by phase.

## Why

Payments, reports, emails, file processing and data syncs are slow or failure-prone. Running them
inside the main application makes it slow and unreliable too. Pulse moves that work to separate
workers and takes care of retries, scheduling and recovery.

## Planned features

- **Tasks:** priorities, delayed starts, cancellation and idempotent submission
- **Reliability:** retries with backoff, worker heartbeats, crash recovery and a dead-letter queue
- **Schedules:** cron expressions with time zones and no duplicate runs
- **Workflows:** tasks with dependencies, run as a directed acyclic graph (DAG)
- **Dashboard:** live task status, worker health and workflow graphs
- **Monitoring:** Prometheus metrics and Grafana dashboards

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
    W1 & W2 & W3 -->|task events| PubSub[Redis Pub/Sub]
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

You need Node.js 22.13 or later and Docker. So far only the task API is available: tasks are stored,
but nothing runs them yet.

```sh
cp .env.example .env
npm install
docker compose up -d --wait
npm run db:migrate
npm run keys -- create local     # prints an API key
npm run start:api
```

Then, in another terminal, with your key in `PULSE_API_KEY`:

```sh
curl http://localhost:3000/tasks \
  -H "Authorization: Bearer $PULSE_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"type": "echo", "payload": {"message": "hello"}}'
```

| Endpoint                 | Purpose                                                              |
| ------------------------ | -------------------------------------------------------------------- |
| `POST /tasks`            | Create a task. Send an `Idempotency-Key` header to make retries safe |
| `GET /tasks`             | List tasks, filtered by `status`, `type` or `priority`               |
| `GET /tasks/:id`         | Get a task and its history                                           |
| `POST /tasks/:id/cancel` | Cancel a task that has not started                                   |
| `GET /health`            | Check that the API can reach the database. Needs no API key          |

Run the tests with `npm test`. They need PostgreSQL running, and use temporary databases.

## License

[MIT](LICENSE)
