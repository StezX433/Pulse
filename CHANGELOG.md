# Changelog

## 1.0.0

The first release.

- **Tasks:** priorities, delayed starts, cancellation, time limits and idempotent submission
- **Reliability:** retries with backoff, heartbeats, recovery from crashed workers, and a dead-letter list
  with replay
- **Schedules:** cron expressions with time zones, handling of missed runs, and no duplicates
- **Workflows:** steps that wait for each other and pass results on
- **Dashboard:** live status, history, workflow graphs, worker health and charts
- **Monitoring:** Prometheus metrics, tested alerts and a Grafana dashboard
- **Deployment:** Docker images, and one command that runs everything with three workers
