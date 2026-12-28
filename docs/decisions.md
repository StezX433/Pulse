
# Architecture decisions

Each entry records a choice, why it was made, and what it costs.

## 1. PostgreSQL is the source of truth

**Decision.** Task state lives in PostgreSQL. Redis Streams only delivers task IDs to workers.

**Why.** A write to both PostgreSQL and Redis cannot be atomic. If a process crashes between the
two, one of them is wrong. Making PostgreSQL authoritative means a lost Redis message can always be
rebuilt.

**Cost.** The scheduler must look for tasks stuck in `QUEUED` and send them again, so duplicate
messages are possible. Decision 2 makes them harmless.

## 2. Workers claim a task in PostgreSQL before running it

**Decision.** A worker runs a task only after a conditional update moves it to `RUNNING` and
increments its attempt number.

**Why.** If the same message is delivered twice, only one worker's update succeeds.

**Cost.** One extra database round trip per task.

## 3. Delivery is at least once

**Decision.** Pulse guarantees that a task runs at least once, not exactly once.

**Why.** A worker can finish the work and crash before recording the result. No queue can tell that
apart from a crash before the work was done.

**Cost.** Handlers must be idempotent. A payment handler, for example, should pass an idempotency
key to the payment provider.

## 4. Leases detect dead workers, attempt numbers reject late results

**Decision.** A running task holds a lease that its worker renews. When a lease expires, another
worker may take over. Results are saved only if their attempt number is still current.

**Why.** A worker that is paused or cut off from the network looks the same as a dead one. It may
return after its task has been handed over, and must not overwrite the newer attempt.

**Cost.** Recovery waits for the lease to expire.

## 5. One stream per priority

**Decision.** Use separate `high`, `default` and `low` streams, read with weights.

**Why.** Redis Streams are strictly ordered and have no priorities. Weighted reads stop a steady
flow of high-priority tasks from starving the low-priority stream.

**Cost.** Priority is a preference, not a strict ordering.

## 6. Delayed tasks wait in PostgreSQL

**Decision.** Future tasks and retries are stored with a `run_at` time. The scheduler queues them
when they are due.

**Why.** Redis Streams cannot delay a message. This also gives first runs, retries and scheduled
runs a single path into the queue.

**Cost.** Start times are only as precise as the scheduler's polling interval.

## 7. Redis Streams instead of BullMQ

**Decision.** Use Redis Streams with consumer groups directly.

**Why.** Workers are written in Go, and BullMQ is designed mainly for Node.js workers. Consumer
groups provide acknowledgement and recovery of abandoned messages in any language.

**Cost.** Retries, delays and priorities have to be built here.

## 8. The scheduler is a separate service

**Decision.** The scheduler runs as its own process rather than inside the API.

**Why.** The two can be restarted and scaled independently. Several schedulers can run at once:
row locks (`FOR UPDATE SKIP LOCKED`) and a unique constraint on each scheduled run prevent
duplicates.

**Cost.** One more service to deploy.

## 9. Live updates say that something changed, not what

**Decision.** After changing a task, a service publishes an empty message on Redis Pub/Sub. The API
passes it on to dashboards over WebSocket, at most once a second. Dashboards then load what they
show through the normal endpoints.

**Why.** Pub/Sub messages can be lost, and can arrive after newer data. If they carried task states,
a dashboard could end up showing a wrong one. A lost hint only causes a delay, because dashboards also
refresh every 10 seconds. Thousands of changes a second cost each dashboard one refresh.

**Cost.** Dashboards sometimes load data that has not changed.
