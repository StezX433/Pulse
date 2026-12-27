package queue

import (
	"maps"
	"testing"
)

func TestSharesFollowWeights(t *testing.T) {
	want := map[string]int{high: 60, standard: 30, low: 10}

	for _, size := range []int{1, 3, 10, 100} {
		var q Queue
		got := make(map[string]int)
		for total := 0; total < 100; {
			n := min(size, 100-total)
			for stream, count := range q.shares(n) {
				got[stream] += count
			}
			total += n
		}
		if !maps.Equal(got, want) {
			t.Errorf("reading %d at a time: got %v, want %v", size, got, want)
		}
	}
}
