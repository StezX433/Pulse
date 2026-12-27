package queue

// turns decides which stream each free slot reads from first. Under load, 60% of tasks come from
// high, 30% from default and 10% from low, so low-priority tasks are slowed down but never starved.
var turns = []string{high, standard, high, high, standard, high, low, high, standard, high}

// shares divides max slots between the streams, continuing from where the last call stopped.
func (q *Queue) shares(max int) map[string]int {
	counts := make(map[string]int, len(streams))
	for range max {
		counts[turns[q.turn]]++
		q.turn = (q.turn + 1) % len(turns)
	}
	return counts
}
