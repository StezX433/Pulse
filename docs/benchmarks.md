# Benchmarks

Measured with [`scripts/load-test.js`](../scripts/load-test.js), which creates tasks through the API and
waits until all of them have finished.

**Setup:** everything ran in Docker on one laptop with 16 CPU threads and 8 GB of memory for Docker,
including the load test, the databases, Prometheus and Grafana. There was one API, one scheduler, and
workers that run 10 tasks at a time each. On separate servers, the numbers will be different.

## How much Pulse can handle

10,000 `echo` tasks, which do no work, created by 50 clients at the same time with 3 workers:

| Measurement                | Result                               |
| -------------------------- | ------------------------------------ |
| Completed                  | 10,000 of 10,000, each run once      |
| Created                    | 1,316 tasks per second               |
| API response time          | median 35 ms, 95% 59 ms, 99% 67 ms   |
| Finished                   | 1,257 tasks per second               |
| From created to finished   | median 458 ms, 95% 630 ms, 99% 695 ms |

This is the middle one of three runs. The others finished 1,208 and 1,310 tasks per second.

Tasks finished almost as fast as they were created, so the limit here is how fast one API accepts them, not
the workers. Most of the time from created to finished is spent waiting for the scheduler, which looks for
new tasks every 500 ms. `DISPATCH_INTERVAL_MS` changes that.

## Adding workers

Tasks that take 100 ms, so that the workers are the limit:

| Workers | Tasks  | Finished per second | Highest possible | Share reached |
| ------- | ------ | ------------------- | ---------------- | ------------- |
| 1       | 2,500  | 91                  | 100              | 91%           |
| 3       | 6,000  | 272                 | 300              | 91%           |
| 6       | 12,000 | 544                 | 600              | 91%           |

Each number comes from one run. The highest possible is 10 tasks at a time per worker, 10 times a second.
Twice as many workers did twice as much.

## Killing a worker

6,000 tasks of 100 ms with 3 workers, one of which was killed after 10 seconds:

- All 6,000 tasks completed.
- 10 of them ran a second time: the ones that the worker was running when it was killed.
- It took 41.7 seconds instead of 22.1. The other two workers took over the queue at once, but those 10
  tasks had to wait until the lease of the killed worker ran out, which takes 30 seconds.
  `WORKER_LEASE_SECONDS` changes that.

## Running it yourself

Start [everything in Docker](../README.md#quickstart) and create an API key. Then, with the key in
`PULSE_API_KEY`:

```sh
node scripts/load-test.js                                  # 10,000 tasks that do nothing
node scripts/load-test.js --tasks 6000 --task-ms 100       # tasks that take 100 ms
```

To change the number of workers, add `--scale worker=6` to the `docker compose up` command.
