# Monitoring

`docker compose --profile full up` also starts Prometheus, which collects metrics from every service, and
Grafana, which shows them.

- **Grafana:** <http://localhost:3001>. Viewing needs no account. To make changes, sign in as `admin` with
  the password `pulse`, or the one in `GRAFANA_PASSWORD`.
- **Prometheus:** <http://localhost:9090>. The alerts are under **Alerts**.

![The Pulse dashboard in Grafana during a load test](grafana.png)

## Metrics

| Metric                                  | From      | Meaning                                                   |
| --------------------------------------- | --------- | --------------------------------------------------------- |
| `pulse_tasks`                           | Scheduler | Unfinished and dead-letter tasks, by `status`             |
| `pulse_queue_oldest_task_seconds`       | Scheduler | How long the oldest task in the queue has waited          |
| `pulse_workers_online`                  | Scheduler | Workers that are online                                   |
| `pulse_scheduler_tasks_total`           | Scheduler | Tasks it queued, created, sent again or recovered, by `action` |
| `pulse_scheduler_job_duration_seconds`  | Scheduler | How long its jobs took, by `name`                         |
| `pulse_scheduler_job_errors_total`      | Scheduler | Jobs that failed, by `name`                               |
| `pulse_task_run_seconds`                | Worker    | How long attempts ran, by `type` and the `status` they led to |
| `pulse_task_wait_seconds`               | Worker    | How long tasks were in the queue                          |
| `pulse_worker_running_tasks`            | Worker    | Tasks that are running                                    |
| `pulse_worker_slots`                    | Worker    | Tasks that can run at the same time                       |
| `pulse_http_request_duration_seconds`   | API       | Response times, by `method`, `route` and `status`         |
| `pulse_live_connections`                | API       | Dashboards that are connected for live updates            |

Node.js and Go add their own metrics, such as memory use.

Every scheduler reports the same `pulse_tasks`, `pulse_queue_oldest_task_seconds` and
`pulse_workers_online`, because they read them from the database. With several schedulers, use `max()` for
these, not `sum()`.

## Alerts

[`alerts.yml`](../infra/prometheus/alerts.yml) has alerts for services that are down, a queue that is too
slow, and tasks, requests or scheduler jobs that fail too often. `npm run test:alerts` tests them.

Prometheus only shows the alerts. To get messages, connect an
[Alertmanager](https://prometheus.io/docs/alerting/latest/alertmanager/).

## Without Docker

A service serves its metrics at `/metrics` once `METRICS_PORT` is set. This is a separate port, so that
metrics are never public by accident. It only accepts connections from the same computer, unless
`METRICS_HOST` says otherwise.
