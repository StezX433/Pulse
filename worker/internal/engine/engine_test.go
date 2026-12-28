package engine

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http/httptest"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/redis/go-redis/v9"

	"github.com/StezX433/Pulse/worker/internal/handler"
	"github.com/StezX433/Pulse/worker/internal/metrics"
	"github.com/StezX433/Pulse/worker/internal/queue"
	"github.com/StezX433/Pulse/worker/internal/store"
	"github.com/StezX433/Pulse/worker/internal/testenv"
)

// testLease is short enough to test what happens when it ends, but long enough to survive a database that
// hangs for a moment, which is common on shared CI machines.
const testLease = 2 * time.Second

type env struct {
	*testing.T
	db      *pgxpool.Pool
	rdb     *redis.Client
	metrics *metrics.Metrics
}

func newEnv(t *testing.T) env {
	return env{T: t, db: testenv.Postgres(t), rdb: testenv.Redis(t), metrics: metrics.New(10)}
}

// start runs a worker. The returned function shuts it down and waits for it to finish.
func (e env) start(name string, concurrency int, handlers handler.Registry) (stop func()) {
	e.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	q, err := queue.New(ctx, e.rdb, name)
	if err != nil {
		e.Fatal(err)
	}
	done := make(chan struct{})
	go func() {
		defer close(done)
		err := New(q, store.New(e.db, name), handlers, e.metrics, slog.New(slog.DiscardHandler), Config{
			Concurrency:   concurrency,
			Lease:         testLease,
			ShutdownGrace: 500 * time.Millisecond,
			Backoff:       func(int) time.Duration { return time.Minute },
		}).Run(ctx)
		if err != nil {
			e.Error(err)
		}
	}()
	stop = sync.OnceFunc(func() {
		cancel()
		<-done
	})
	e.Cleanup(stop)
	return stop
}

func (e env) addTask(taskType, payload string) (id string) {
	e.Helper()
	err := e.db.QueryRow(e.Context(), `
		insert into tasks (type, payload, status, queued_at) values ($1, $2, 'QUEUED', now())
		returning id::text`, taskType, payload).Scan(&id)
	if err != nil {
		e.Fatal(err)
	}
	return id
}

func (e env) exec(sql string, args ...any) {
	e.Helper()
	if _, err := e.db.Exec(e.Context(), sql, args...); err != nil {
		e.Fatal(err)
	}
}

func (e env) send(stream, id string) {
	e.Helper()
	err := e.rdb.XAdd(e.Context(), &redis.XAddArgs{
		Stream: stream, Values: map[string]any{"task_id": id},
	}).Err()
	if err != nil {
		e.Fatal(err)
	}
}

const defaultStream = "pulse:tasks:default"

func (e env) queueTask(taskType, payload string) (id string) {
	e.Helper()
	id = e.addTask(taskType, payload)
	e.send(defaultStream, id)
	return id
}

type outcome struct {
	status, result, err string
	attempt             int
}

func (e env) outcome(id string) (o outcome) {
	e.Helper()
	err := e.db.QueryRow(e.Context(), `
		select status, coalesce(result::text, ''), coalesce(error, ''), attempt
		from tasks where id = $1`, id).Scan(&o.status, &o.result, &o.err, &o.attempt)
	if err != nil {
		e.Fatal(err)
	}
	return o
}

func (e env) waitFor(what string, condition func() bool) {
	e.Helper()
	for deadline := time.Now().Add(30 * time.Second); time.Now().Before(deadline); {
		if condition() {
			return
		}
		time.Sleep(5 * time.Millisecond)
	}
	e.Fatalf("timed out waiting until %s", what)
}

// queueIsEmpty reports whether every message was acknowledged and removed.
func (e env) queueIsEmpty() bool {
	e.Helper()
	left, err := e.rdb.XLen(e.Context(), defaultStream).Result()
	if err != nil {
		e.Fatal(err)
	}
	pending, err := e.rdb.XPending(e.Context(), defaultStream, "workers").Result()
	if err != nil {
		e.Fatal(err)
	}
	return left == 0 && pending.Count == 0
}

// allDone reports whether no task is queued or running, and no message is left. A message can be
// removed while its task is still running.
func (e env) allDone() (done bool) {
	e.Helper()
	err := e.db.QueryRow(e.Context(),
		"select not exists (select from tasks where status in ('QUEUED', 'RUNNING'))").Scan(&done)
	if err != nil {
		e.Fatal(err)
	}
	return done && e.queueIsEmpty()
}

func TestSavesOutcomes(t *testing.T) {
	e := newEnv(t)
	handlers := handler.Builtin()
	handlers["fail"] = func(context.Context, json.RawMessage) (any, error) {
		return nil, errors.New("bad\x00 text \xff")
	}
	handlers["unstorable"] = func(context.Context, json.RawMessage) (any, error) {
		return "null character: \x00", nil
	}
	handlers["panic"] = func(context.Context, json.RawMessage) (any, error) {
		panic("oops")
	}

	echo := e.queueTask("echo", `{"n": 1}`)
	fail := e.queueTask("fail", `{}`)
	unstorable := e.queueTask("unstorable", `{}`)
	unknown := e.queueTask("unknown", `{}`)
	panics := e.queueTask("panic", `{}`)
	timesOut := e.addTask("sleep", `{"seconds": 60}`)
	e.exec("update tasks set timeout_seconds = 1 where id = $1", timesOut)
	e.send(defaultStream, timesOut)
	e.exec("update tasks set max_attempts = 1")
	e.start("w", 4, handlers)
	e.waitFor("all tasks are done", e.allDone)

	want := outcome{status: "COMPLETED", result: `{"n": 1}`, attempt: 1}
	if got := e.outcome(echo); got != want {
		t.Errorf("echo: got %+v, want %+v", got, want)
	}
	for id, reason := range map[string]string{
		fail:       "bad\uFFFD text \uFFFD",
		unstorable: "result cannot be stored: unsupported Unicode escape sequence",
		unknown:    `no handler for task type "unknown"`,
		panics:     "handler panicked: oops",
		timesOut:   "timed out after 1s",
	} {
		want := outcome{status: "DEAD_LETTER", err: reason, attempt: 1}
		if got := e.outcome(id); got != want {
			t.Errorf("got %+v, want %+v", got, want)
		}
	}
}

func TestRetriesUntilAttemptsRunOut(t *testing.T) {
	e := newEnv(t)
	e.start("w", 1, handler.Registry{"fail": func(context.Context, json.RawMessage) (any, error) {
		return nil, errors.New("not today")
	}})
	id := e.addTask("fail", `{}`)
	e.exec("update tasks set max_attempts = 3")

	for attempt := 1; attempt <= 3; attempt++ {
		e.send(defaultStream, id)
		e.waitFor("the attempt has failed", func() bool {
			o := e.outcome(id)
			return o.attempt == attempt && o.status != "RUNNING"
		})

		want := outcome{status: "RETRYING", err: "not today", attempt: attempt}
		if attempt == 3 {
			want.status = "DEAD_LETTER"
		}
		if got := e.outcome(id); got != want {
			t.Fatalf("got %+v, want %+v", got, want)
		}

		var waitsAMinute, finished bool
		err := e.db.QueryRow(t.Context(), `
			select run_at between now() + interval '50 seconds' and now() + interval '1 minute',
				finished_at is not null
			from tasks`).Scan(&waitsAMinute, &finished)
		if err != nil {
			t.Fatal(err)
		}
		if retrying := attempt < 3; (retrying && !waitsAMinute) || finished == retrying {
			t.Errorf("attempt %d: waits a minute: %t, finished: %t", attempt, waitsAMinute, finished)
		}
		if attempt < 3 {
			// What the scheduler does when the retry is due.
			e.exec("update tasks set status = 'QUEUED', queued_at = now()")
		}
	}

	var errorCount int
	if err := e.db.QueryRow(t.Context(), "select count(error) from task_events").Scan(&errorCount); err != nil {
		t.Fatal(err)
	}
	if errorCount != 3 {
		t.Errorf("history has %d errors, want one for each of the 3 failures", errorCount)
	}
}

func TestDoesNotRetryPermanentErrors(t *testing.T) {
	e := newEnv(t)
	id := e.queueTask("sleep", `{"seconds": -1}`)
	e.start("w", 1, handler.Builtin())
	e.waitFor("all tasks are done", e.allDone)

	want := outcome{status: "DEAD_LETTER", err: "seconds must be between 0 and 86400", attempt: 1}
	if got := e.outcome(id); got != want {
		t.Errorf("got %+v, want %+v", got, want)
	}
}

func TestRunsDuplicateMessagesOnce(t *testing.T) {
	e := newEnv(t)
	var runs atomic.Int32
	handlers := handler.Registry{"count": func(context.Context, json.RawMessage) (any, error) {
		runs.Add(1)
		return nil, nil
	}}

	for range 50 {
		id := e.addTask("count", `{}`)
		for range 3 {
			e.send(defaultStream, id)
		}
	}
	e.start("w1", 5, handlers)
	e.start("w2", 5, handlers)
	e.waitFor("all tasks are done", e.allDone)

	if got := runs.Load(); got != 50 {
		t.Errorf("handlers ran %d times, want 50", got)
	}
}

func TestSkipsTasksThatAreNotQueued(t *testing.T) {
	e := newEnv(t)
	cancelled := e.queueTask("echo", `{}`)
	e.exec("update tasks set status = 'CANCELLED'")
	e.send(defaultStream, "00000000-0000-0000-0000-000000000000")
	e.send(defaultStream, "not-a-uuid")

	e.start("w", 1, handler.Builtin())
	e.waitFor("all tasks are done", e.allDone)

	if got := e.outcome(cancelled); got != (outcome{status: "CANCELLED"}) {
		t.Errorf("got %+v, want an untouched cancelled task", got)
	}
}

func TestLimitsConcurrency(t *testing.T) {
	e := newEnv(t)
	var running, peak atomic.Int32
	handlers := handler.Registry{"busy": func(context.Context, json.RawMessage) (any, error) {
		now := running.Add(1)
		defer running.Add(-1)
		for old := peak.Load(); now > old && !peak.CompareAndSwap(old, now); old = peak.Load() {
		}
		time.Sleep(20 * time.Millisecond)
		return nil, nil
	}}

	for range 30 {
		e.queueTask("busy", `{}`)
	}
	e.start("w", 4, handlers)
	e.waitFor("all tasks are done", e.allDone)

	if got := peak.Load(); got != 4 {
		t.Errorf("at most %d tasks ran together, want 4", got)
	}
}

func TestFinishesRunningTaskOnShutdown(t *testing.T) {
	e := newEnv(t)
	started, release := make(chan struct{}), make(chan struct{})
	handlers := handler.Registry{"slow": func(ctx context.Context, _ json.RawMessage) (any, error) {
		close(started)
		<-release
		return "done", ctx.Err()
	}}

	running := e.queueTask("slow", `{}`)
	waiting := e.queueTask("slow", `{}`)
	stop := e.start("w", 1, handlers)
	<-started
	time.AfterFunc(50*time.Millisecond, func() { close(release) })
	stop()

	if got := e.outcome(running); got.status != "COMPLETED" {
		t.Errorf("running task: got %+v, want it completed", got)
	}
	if got := e.outcome(waiting); got.status != "QUEUED" {
		t.Errorf("waiting task: got %+v, want it left in the queue", got)
	}
}

func TestReportsWorkerHealth(t *testing.T) {
	e := newEnv(t)
	blocked := make(chan struct{})
	release := sync.OnceFunc(func() { close(blocked) })
	stop := e.start("w", 3, handler.Registry{"slow": func(context.Context, json.RawMessage) (any, error) {
		<-blocked
		return nil, nil
	}})
	t.Cleanup(release)
	id := e.queueTask("slow", `{}`)

	check := func(condition string) func() bool {
		return func() (ok bool) {
			// A missing row counts as false.
			_ = e.db.QueryRow(t.Context(), "select "+condition+" from workers where id = 'w'").Scan(&ok)
			return ok
		}
	}
	e.waitFor("a heartbeat reports the running task", check(
		"concurrency = 3 and running_tasks = 1 and last_seen_at > started_at and stopped_at is null"))

	var worker string
	if err := e.db.QueryRow(t.Context(), "select worker_id from tasks where id = $1", id).Scan(&worker); err != nil {
		t.Fatal(err)
	}
	if worker != "w" {
		t.Errorf("the task ran on worker %q, want w", worker)
	}

	release()
	stop()
	if !check("stopped_at is not null and running_tasks = 0")() {
		t.Error("shutdown was not recorded")
	}
}

func TestKeepsLeaseWhileTaskRuns(t *testing.T) {
	e := newEnv(t)
	id := e.queueTask("sleep", `{"seconds": 3}`)
	e.start("w", 1, handler.Builtin())
	e.waitFor("the task starts", func() bool { return e.outcome(id).status == "RUNNING" })

	// The task takes longer than the lease.
	for e.outcome(id).status == "RUNNING" {
		var expired bool
		err := e.db.QueryRow(t.Context(),
			"select status = 'RUNNING' and lease_expires_at < now() from tasks where id = $1", id).Scan(&expired)
		if err != nil {
			t.Fatal(err)
		}
		if expired {
			t.Fatal("the lease expired while the task was running")
		}
		time.Sleep(10 * time.Millisecond)
	}
	if got := e.outcome(id); got.status != "COMPLETED" || got.attempt != 1 {
		t.Errorf("got %+v, want completed on the first attempt", got)
	}
}

func TestTakesOverMessagesFromCrashedWorkers(t *testing.T) {
	e := newEnv(t)
	finished := e.queueTask("echo", `{}`)
	neverStarted := e.queueTask("echo", `{}`)
	e.exec("update tasks set status = 'COMPLETED' where id = $1", finished)

	crashed, err := queue.New(t.Context(), e.rdb, "crashed")
	if err != nil {
		t.Fatal(err)
	}
	if messages, err := crashed.Read(t.Context(), 10); err != nil || len(messages) != 2 {
		t.Fatalf("got %v, %v, want 2 messages", messages, err)
	}

	e.start("w", 1, handler.Builtin())
	e.waitFor("all tasks are done", e.allDone)
	if got := e.outcome(neverStarted); got.status != "COMPLETED" || got.attempt != 1 {
		t.Errorf("got %+v, want completed on the first attempt", got)
	}
	if got := e.outcome(finished); got.attempt != 0 {
		t.Errorf("got %+v, want the finished task left alone", got)
	}
}

// untilStopped is a handler that runs until its context is cancelled.
func untilStopped(ctx context.Context, _ json.RawMessage) (any, error) {
	<-ctx.Done()
	return nil, ctx.Err()
}

func TestStopsAttemptThatWasReplaced(t *testing.T) {
	e := newEnv(t)
	stopped := make(chan struct{})
	id := e.queueTask("block", `{}`)
	stop := e.start("w", 1, handler.Registry{"block": func(ctx context.Context, p json.RawMessage) (any, error) {
		defer close(stopped)
		return untilStopped(ctx, p)
	}})
	e.waitFor("the task starts", func() bool { return e.outcome(id).status == "RUNNING" })

	// Another worker has taken over.
	e.exec("update tasks set attempt = 2, worker_id = 'other'")
	select {
	case <-stopped:
	case <-time.After(5 * time.Second):
		t.Fatal("the old attempt kept running")
	}
	stop()

	if got, want := e.outcome(id), (outcome{status: "RUNNING", attempt: 2}); got != want {
		t.Errorf("got %+v, want the new attempt untouched: %+v", got, want)
	}
}

func TestDiscardsResultOfReplacedAttempt(t *testing.T) {
	e := newEnv(t)
	id := e.addTask("echo", `{}`)
	s := store.New(e.db, "slow")
	old, err := s.Claim(t.Context(), id, time.Minute)
	if err != nil {
		t.Fatal(err)
	}
	e.exec("update tasks set attempt = 2")

	if err := s.Complete(t.Context(), old, json.RawMessage(`"old"`)); !errors.Is(err, store.ErrStale) {
		t.Errorf("complete: got %v, want ErrStale", err)
	}
	if _, err := s.Fail(t.Context(), old, "old", false, 0); !errors.Is(err, store.ErrStale) {
		t.Errorf("fail: got %v, want ErrStale", err)
	}
}

func TestStopsTasksOnceLeaseEndsWithoutDatabase(t *testing.T) {
	db := testenv.Postgres(t)
	db.Close()
	e := New(nil, store.New(db, "w"), nil, metrics.New(1), slog.New(slog.DiscardHandler), Config{Lease: 500 * time.Millisecond})

	ctx, stop := context.WithCancelCause(t.Context())
	defer e.track(store.Attempt{TaskID: "00000000-0000-0000-0000-000000000000", Number: 1}, stop)()

	e.beat(t.Context())
	if ctx.Err() != nil {
		t.Fatal("the task was stopped while its lease was still valid")
	}
	time.Sleep(510 * time.Millisecond)
	e.beat(t.Context())
	if !errors.Is(context.Cause(ctx), errLeaseLost) {
		t.Errorf("got %v, want the task stopped because its lease was lost", context.Cause(ctx))
	}
}

func TestCancelsRunningTask(t *testing.T) {
	e := newEnv(t)
	id := e.queueTask("block", `{}`)
	e.start("w", 1, handler.Registry{"block": untilStopped})
	e.waitFor("the task starts", func() bool { return e.outcome(id).status == "RUNNING" })

	e.exec("update tasks set cancel_requested_at = now()")
	e.waitFor("all tasks are done", e.allDone)
	if got, want := e.outcome(id), (outcome{status: "CANCELLED", attempt: 1}); got != want {
		t.Errorf("got %+v, want %+v", got, want)
	}
}

func TestGivesBackTasksThatOutlastShutdown(t *testing.T) {
	e := newEnv(t)
	id := e.queueTask("block", `{}`)
	stop := e.start("w", 1, handler.Registry{"block": untilStopped})
	e.exec("update tasks set max_attempts = 1")
	e.waitFor("the task starts", func() bool { return e.outcome(id).status == "RUNNING" })
	stop()

	want := outcome{status: "RETRYING", err: "the worker shut down before the task finished", attempt: 1}
	if got := e.outcome(id); got != want {
		t.Errorf("got %+v, want %+v", got, want)
	}
	consumers, err := e.rdb.XInfoConsumers(t.Context(), defaultStream, "workers").Result()
	if err != nil || len(consumers) != 0 {
		t.Errorf("got consumers %v, %v, want none left", consumers, err)
	}

	// The interrupted attempt did not use up the only one allowed, but a real failure does.
	e.exec("update tasks set status = 'QUEUED'")
	e.send(defaultStream, id)
	e.start("w2", 1, handler.Registry{"block": func(context.Context, json.RawMessage) (any, error) {
		return nil, errors.New("failed")
	}})
	e.waitFor("all tasks are done", e.allDone)
	if got, want := e.outcome(id), (outcome{status: "DEAD_LETTER", err: "failed", attempt: 2}); got != want {
		t.Errorf("got %+v, want %+v", got, want)
	}
}

func TestLowPriorityIsNotStarved(t *testing.T) {
	e := newEnv(t)
	var mu sync.Mutex
	var order []string
	handlers := handler.Registry{"record": func(_ context.Context, payload json.RawMessage) (any, error) {
		mu.Lock()
		defer mu.Unlock()
		order = append(order, string(payload))
		return nil, nil
	}}

	for range 20 {
		e.send("pulse:tasks:high", e.addTask("record", `"high"`))
	}
	e.send("pulse:tasks:low", e.addTask("record", `"low"`))
	e.start("w", 1, handlers)
	e.waitFor("all tasks have run", func() bool {
		mu.Lock()
		defer mu.Unlock()
		return len(order) == 21
	})

	if position := slices.Index(order, `"low"`); position < 1 || position > 9 {
		t.Errorf("the low-priority task ran at position %d, want it early but not first", position)
	}
}

func TestRecoversWhenRedisLosesItsData(t *testing.T) {
	e := newEnv(t)
	e.start("w", 1, handler.Builtin())
	first := e.queueTask("echo", `{}`)
	e.waitFor("the first task completes", func() bool { return e.outcome(first).status == "COMPLETED" })

	if err := e.rdb.FlushDB(t.Context()).Err(); err != nil {
		t.Fatal(err)
	}
	second := e.queueTask("echo", `{}`)
	e.waitFor("the second task completes", func() bool { return e.outcome(second).status == "COMPLETED" })
}

func TestAnnouncesChanges(t *testing.T) {
	e := newEnv(t)
	subscription := e.rdb.Subscribe(e.Context(), "pulse:changes")
	defer subscription.Close()
	if _, err := subscription.Receive(e.Context()); err != nil { // Confirms the subscription.
		t.Fatal(err)
	}
	expectMessage := func(after string) {
		t.Helper()
		select {
		case <-subscription.Channel():
		case <-time.After(5 * time.Second):
			t.Fatalf("no message after %s", after)
		}
	}

	finish := make(chan struct{})
	stop := e.start("a", 1, handler.Registry{
		"wait": func(context.Context, json.RawMessage) (any, error) {
			<-finish
			return nil, nil
		},
	})
	expectMessage("the worker started")

	id := e.queueTask("wait", `{}`)
	expectMessage("the task started")
	if status := e.outcome(id).status; status != "RUNNING" {
		t.Errorf("the task is %s", status)
	}
	close(finish)
	expectMessage("the task finished")
	if status := e.outcome(id).status; status != "COMPLETED" {
		t.Errorf("the task is %s", status)
	}
	stop()
	expectMessage("the worker stopped")
}

func TestSharesAnnouncements(t *testing.T) {
	e := newEnv(t)
	// Subscribing would also count messages from anything else that uses this Redis server, because
	// channels are not separated by database.
	var sent publishCounter
	e.rdb.AddHook(&sent)
	for range 200 {
		e.queueTask("echo", `{}`)
	}
	start := time.Now()
	stop := e.start("a", 10, handler.Builtin())
	e.waitFor("all tasks are done", e.allDone)
	stop()

	// One at a time, plus the first and last.
	messages, limit := sent.Load(), int64(time.Since(start)/(200*time.Millisecond))+2
	if messages == 0 || messages > limit {
		t.Errorf("sent %d messages, want 1 to %d", messages, limit)
	}
}

// publishCounter counts the messages that a Redis client publishes.
type publishCounter struct{ atomic.Int64 }

func (*publishCounter) DialHook(next redis.DialHook) redis.DialHook { return next }

func (*publishCounter) ProcessPipelineHook(next redis.ProcessPipelineHook) redis.ProcessPipelineHook {
	return next
}

func (c *publishCounter) ProcessHook(next redis.ProcessHook) redis.ProcessHook {
	return func(ctx context.Context, cmd redis.Cmder) error {
		if cmd.Name() == "publish" {
			c.Add(1)
		}
		return next(ctx, cmd)
	}
}

func TestMeasuresTasks(t *testing.T) {
	e := newEnv(t)
	stop := e.start("a", 1, handler.Registry{
		"echo": handler.Builtin()["echo"],
		"fail": func(context.Context, json.RawMessage) (any, error) {
			return nil, handler.Permanent(errors.New("no"))
		},
	})
	e.queueTask("echo", `{}`)
	e.queueTask("echo", `{}`)
	e.queueTask("fail", `{}`)
	e.queueTask("made-up", `{}`)
	e.waitFor("all tasks are done", e.allDone)
	stop()

	response := httptest.NewRecorder()
	e.metrics.Handler().ServeHTTP(response, httptest.NewRequest("GET", "/metrics", nil))
	text := response.Body.String()
	for _, want := range []string{
		`pulse_task_run_seconds_count{status="COMPLETED",type="echo"} 2`,
		`pulse_task_run_seconds_count{status="DEAD_LETTER",type="fail"} 1`,
		`pulse_task_run_seconds_count{status="RETRYING",type="unknown"} 1`,
		`pulse_task_wait_seconds_count 4`,
		`pulse_worker_running_tasks 0`,
		`pulse_worker_slots 10`,
	} {
		if !strings.Contains(text, want) {
			t.Errorf("metrics lack %s", want)
		}
	}
}
