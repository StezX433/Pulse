package engine

import (
	"context"
	"time"
)

// heartbeat reports that the worker is alive until ctx is cancelled.
func (e *Engine) heartbeat(ctx context.Context) {
	ticker := time.NewTicker(e.cfg.Heartbeat)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			e.beat(ctx)
		}
	}
}

func (e *Engine) beat(ctx context.Context) {
	ctx, cancel := context.WithTimeout(ctx, ioTimeout)
	defer cancel()
	if err := e.store.Heartbeat(ctx, int(e.running.Load())); err != nil {
		e.log.Error("could not report that the worker is alive", "error", err)
	}
}
