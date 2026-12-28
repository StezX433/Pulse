// Package metrics measures what a worker does, for Prometheus.
package metrics

import (
	"context"
	"errors"
	"net"
	"net/http"
	"time"

	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/collectors"
	"github.com/prometheus/client_golang/prometheus/promhttp"
)

const readTimeout = 5 * time.Second

// Metrics is safe for concurrent use.
type Metrics struct {
	registry *prometheus.Registry
	runTime  *prometheus.HistogramVec
	waitTime prometheus.Histogram
	running  prometheus.Gauge
}

// New reports the given concurrency next to the number of running tasks.
func New(concurrency int) *Metrics {
	m := &Metrics{
		registry: prometheus.NewRegistry(),
		runTime: prometheus.NewHistogramVec(prometheus.HistogramOpts{
			Name:    "pulse_task_run_seconds",
			Help:    "How long attempts ran for, by task type and the status they led to",
			Buckets: []float64{.001, .0025, .005, .01, .025, .05, .1, .15, .25, .5, 1, 2.5, 5, 10, 30, 60, 300, 1800},
		}, []string{"type", "status"}),
		waitTime: prometheus.NewHistogram(prometheus.HistogramOpts{
			Name:    "pulse_task_wait_seconds",
			Help:    "How long tasks were in the queue before a worker started them",
			Buckets: []float64{.01, .025, .05, .1, .25, .5, 1, 2.5, 5, 10, 15, 20, 30, 45, 60, 120, 300, 1800},
		}),
		running: prometheus.NewGauge(prometheus.GaugeOpts{
			Name: "pulse_worker_running_tasks",
			Help: "Tasks that this worker is running now",
		}),
	}
	slots := prometheus.NewGauge(prometheus.GaugeOpts{
		Name: "pulse_worker_slots",
		Help: "How many tasks this worker can run at the same time",
	})
	slots.Set(float64(concurrency))
	m.registry.MustRegister(m.runTime, m.waitTime, m.running, slots,
		collectors.NewGoCollector(), collectors.NewProcessCollector(collectors.ProcessCollectorOpts{}))
	return m
}

// Started records that a task has started after waiting in the queue.
func (m *Metrics) Started(waited time.Duration) {
	m.waitTime.Observe(waited.Seconds())
	m.running.Inc()
}

// Finished records the end of an attempt. The status is the task's new one.
func (m *Metrics) Finished(taskType, status string, ran time.Duration) {
	m.running.Dec()
	m.runTime.WithLabelValues(taskType, status).Observe(ran.Seconds())
}

// Serve answers requests for /metrics at the given address until ctx is cancelled.
func (m *Metrics) Serve(ctx context.Context, address string) error {
	listener, err := net.Listen("tcp", address)
	if err != nil {
		return err
	}
	mux := http.NewServeMux()
	mux.Handle("GET /metrics", m.Handler())
	server := &http.Server{Handler: mux, ReadTimeout: readTimeout}
	context.AfterFunc(ctx, func() { server.Close() })
	if err := server.Serve(listener); !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	return nil
}

func (m *Metrics) Handler() http.Handler {
	return promhttp.HandlerFor(m.registry, promhttp.HandlerOpts{})
}
