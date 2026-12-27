# Reliability

What Pulse guarantees, how it recovers, and what your handlers need to do.

## The guarantee

**A task that was accepted runs at least once, or ends in `DEAD_LETTER` with a reason.** This holds if
workers, schedulers, the API or Redis crash. It relies on PostgreSQL keeping its data.

**A task can run more than once.** A worker may do the work and crash before saving the result. Pulse
cannot tell that apart from a crash before the work was done, so it runs the task again. No job system
can avoid this for work that has effects outside its own database.

## Writing safe handlers

- **Make them safe to repeat.** For a payment, pass the provider an idempotency key based on the task,
  so that a second call does not charge twice.
- **Stop when the context is cancelled.** That is how timeouts, cancellation and shutdown reach a
  handler. Go cannot stop a function by force, so a handler that ignores its context keeps running and
  keeps its slot.
- **Return `handler.Permanent(err)` when a retry cannot help,** such as for an invalid payload. The
  task then goes straight to `DEAD_LETTER`.

## What happens when something fails

| Failure                             | What Pulse does                                                                                         |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------- |
| A handler returns an error          | Retries after 1-2 seconds, then 2-4, doubling up to 10 minutes, until `maxAttempts` is reached          |
| A handler panics                    | Treats it as an error and logs the stack trace. The worker's other tasks are not affected               |
| A handler runs too long             | Cancels its context after `timeoutSeconds`, then treats it as an error                                  |
| A worker crashes                    | Its leases expire within 30 seconds, and the scheduler retries its tasks. The attempt counts            |
| A worker loses its connection       | It stops its tasks when their leases end. If it comes back late, its results are rejected               |
| A worker is told to shut down       | It finishes its running tasks. Any that take over 30 seconds are given back, and the attempt is not counted |
| The scheduler crashes               | Another scheduler continues, or tasks wait until it restarts                                            |
| Redis is down                       | Tasks wait in PostgreSQL. Running tasks carry on                                                        |
| Redis loses its data                | The scheduler sends the lost messages again after about a minute                                        |
| PostgreSQL is down                  | Everything waits. A running task whose result cannot be saved runs again later                          |

## How crash recovery works

1. A worker that starts a task gets a **lease**: the task is its own for the next 30 seconds.
2. The worker renews its leases every 5 seconds while the tasks run.
3. If the worker dies, nobody renews them. The scheduler checks every 2 seconds for expired leases, and
   moves those tasks to `RETRYING`, or to `DEAD_LETTER` if no attempts are left.
4. Each run has its own **attempt number**. A result is saved only if its number is still current, so a
   worker that comes back late cannot overwrite the work of the one that replaced it.

A crash counts as an attempt. Otherwise, a task that always crashes its worker would do so forever.

`npm run test:e2e` tests this with real processes: it kills a worker in the middle of a task, and checks
that another one finishes it.

## Cancelling a running task

`POST /tasks/:id/cancel` records the request and returns `202`. The worker sees it when it next renews
its leases, so the task stops within about 5 seconds. If the task finishes first, it is `COMPLETED`.

## Replaying a failed task

`GET /tasks?status=DEAD_LETTER` lists failed tasks, and `POST /tasks/:id/replay` runs one again with a
full set of attempts. `attempt` keeps counting up from where it was.

## Settings

| Variable                  | Default | Effect                                                                                  |
| ------------------------- | ------- | --------------------------------------------------------------------------------------- |
| `WORKER_LEASE_SECONDS`    | 30      | Lower values recover from crashes sooner, but tolerate shorter interruptions. Leases are renewed six times in this period |
| `WORKER_SHUTDOWN_SECONDS` | 30      | How long running tasks may continue after a worker is told to stop                       |
