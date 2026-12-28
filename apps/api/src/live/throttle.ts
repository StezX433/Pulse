/**
 * Limits how often `action` runs. The first call runs it at once. Calls during the interval after that
 * are combined into one, which runs at the end, so the last call always has an effect.
 */
export function throttle(action: () => void, intervalMs: number): () => void {
  let waiting = false;
  let calledAgain = false;

  return function run() {
    if (waiting) {
      calledAgain = true;
      return;
    }
    waiting = true;
    action();
    setTimeout(() => {
      waiting = false;
      if (!calledAgain) return;
      calledAgain = false;
      run();
    }, intervalMs).unref();
  };
}
