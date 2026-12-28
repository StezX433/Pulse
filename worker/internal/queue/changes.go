package queue

import (
	"context"
	"time"
)

const (
	// changesChannel is shared with packages/shared/src/queue.ts. Keep them in sync.
	changesChannel = "pulse:changes"
	// announceInterval keeps a busy worker from flooding the channel.
	announceInterval = 200 * time.Millisecond
	announceTimeout  = 2 * time.Second
)

// AnnounceChange tells dashboards that a task or worker has changed, so that they load the new state.
// It never blocks, and several changes in a row can share one message.
func (q *Queue) AnnounceChange() {
	select {
	case q.changed <- struct{}{}:
	default: // A message is about to be sent anyway.
	}
}

// SendAnnouncements publishes announced changes until ctx is cancelled. Errors are ignored: messages
// say nothing about what changed, and dashboards also refresh from time to time.
func (q *Queue) SendAnnouncements(ctx context.Context) {
	for {
		select {
		case <-q.changed:
			q.publishChange(ctx)
		case <-ctx.Done():
			select {
			case <-q.changed:
				q.publishChange(ctx)
			default:
			}
			return
		}

		select {
		case <-time.After(announceInterval):
		case <-ctx.Done():
		}
	}
}

func (q *Queue) publishChange(ctx context.Context) {
	// The last change is still sent during shutdown.
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), announceTimeout)
	defer cancel()
	q.rdb.Publish(ctx, changesChannel, "")
}
