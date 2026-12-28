// Package queue reads task messages from Redis Streams.
package queue

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/redis/go-redis/v9"
)

// These names are shared with packages/shared/src/queue.ts. Keep them in sync.
const (
	group       = "workers"
	taskIDField = "task_id"

	high     = "pulse:tasks:high"
	standard = "pulse:tasks:default"
	low      = "pulse:tasks:low"
)

// streams is ordered by priority, highest first.
var streams = []string{high, standard, low}

// Message says that a task is ready to run. It must be acknowledged once the task has been handled.
type Message struct {
	TaskID string
	stream string
	id     string
}

// Queue is not safe for concurrent reads. Ack and AnnounceChange may be called at any time.
type Queue struct {
	rdb      *redis.Client
	consumer string
	turn     int
	changed  chan struct{}
}

// New creates the consumer group if needed. The consumer name must be unique to this worker.
func New(ctx context.Context, rdb *redis.Client, consumer string) (*Queue, error) {
	q := &Queue{rdb: rdb, consumer: consumer, changed: make(chan struct{}, 1)}
	if err := q.createGroups(ctx); err != nil {
		return nil, err
	}
	return q, nil
}

func (q *Queue) createGroups(ctx context.Context) error {
	for _, stream := range streams {
		// Start at 0 to include messages sent before the first worker started.
		err := q.rdb.XGroupCreateMkStream(ctx, stream, group, "0").Err()
		if err != nil && !strings.HasPrefix(err.Error(), "BUSYGROUP") {
			return fmt.Errorf("create consumer group on %s: %w", stream, err)
		}
	}
	return nil
}

// Read returns up to max waiting messages, without blocking. It may return messages together with an
// error.
func (q *Queue) Read(ctx context.Context, max int) ([]Message, error) {
	var messages []Message
	empty := make(map[string]bool, len(streams))

	read := func(stream string, count int) error {
		found, err := q.readStream(ctx, stream, count)
		messages = append(messages, found...)
		empty[stream] = len(found) < count
		return err
	}

	// First give each stream its share.
	shares := q.shares(max)
	for _, stream := range streams {
		if shares[stream] == 0 {
			continue
		}
		if err := read(stream, shares[stream]); err != nil {
			return messages, err
		}
	}
	// Then use up any slots left over, highest priority first.
	for _, stream := range streams {
		if len(messages) == max {
			break
		}
		if empty[stream] {
			continue
		}
		if err := read(stream, max-len(messages)); err != nil {
			return messages, err
		}
	}
	return messages, nil
}

func (q *Queue) readStream(ctx context.Context, stream string, max int) ([]Message, error) {
	result, err := q.rdb.XReadGroup(ctx, &redis.XReadGroupArgs{
		Group:    group,
		Consumer: q.consumer,
		Streams:  []string{stream, ">"},
		Count:    int64(max),
		Block:    -1, // Do not block.
	}).Result()

	switch {
	case errors.Is(err, redis.Nil):
		return nil, nil
	case err != nil && strings.HasPrefix(err.Error(), "NOGROUP"):
		// Redis lost its data. The scheduler sends the messages again.
		return nil, q.createGroups(ctx)
	case err != nil:
		return nil, fmt.Errorf("read %s: %w", stream, err)
	}

	return toMessages(stream, result[0].Messages), nil
}

// Reclaim takes over up to max messages that were given to a worker at least minIdle ago but never
// acknowledged, for example because that worker crashed.
//
// The message may belong to a task that is still running. Taking it is harmless: the task cannot be
// claimed twice, and the message is no longer needed once the task has started.
func (q *Queue) Reclaim(ctx context.Context, max int, minIdle time.Duration) ([]Message, error) {
	var messages []Message
	for _, stream := range streams {
		if len(messages) == max {
			break
		}
		found, _, err := q.rdb.XAutoClaim(ctx, &redis.XAutoClaimArgs{
			Stream:   stream,
			Group:    group,
			Consumer: q.consumer,
			MinIdle:  minIdle,
			Start:    "0",
			Count:    int64(max - len(messages)),
		}).Result()
		if err != nil && strings.HasPrefix(err.Error(), "NOGROUP") {
			return messages, q.createGroups(ctx)
		}
		if err != nil {
			return messages, fmt.Errorf("reclaim from %s: %w", stream, err)
		}
		messages = append(messages, toMessages(stream, found)...)
	}
	return messages, nil
}

func toMessages(stream string, entries []redis.XMessage) []Message {
	messages := make([]Message, len(entries))
	for i, entry := range entries {
		taskID, _ := entry.Values[taskIDField].(string)
		messages[i] = Message{TaskID: taskID, stream: stream, id: entry.ID}
	}
	return messages
}

// Ack removes a handled message from the queue.
func (q *Queue) Ack(ctx context.Context, m Message) error {
	_, err := q.rdb.TxPipelined(ctx, func(p redis.Pipeliner) error {
		p.XAck(ctx, m.stream, group, m.id)
		p.XDel(ctx, m.stream, m.id)
		return nil
	})
	if err != nil {
		return fmt.Errorf("acknowledge message %s: %w", m.id, err)
	}
	return nil
}

// Close removes this worker from the consumer groups. If it still has messages, it stays, so that
// other workers can find and take them over.
func (q *Queue) Close(ctx context.Context) error {
	for _, stream := range streams {
		pending, err := q.rdb.XPendingExt(ctx, &redis.XPendingExtArgs{
			Stream: stream, Group: group, Consumer: q.consumer, Start: "-", End: "+", Count: 1,
		}).Result()
		if err == nil && len(pending) == 0 {
			err = q.rdb.XGroupDelConsumer(ctx, stream, group, q.consumer).Err()
		}
		if err != nil {
			return fmt.Errorf("leave consumer group on %s: %w", stream, err)
		}
	}
	return nil
}
