import { setTimeout as sleep } from 'node:timers/promises';

const MAX_RETRY_DELAY_MS = 5_000;

interface RepeatOptions {
  intervalMs: number;
  signal: AbortSignal;
  onError: (error: unknown) => void;
}

/**
 * Runs `work` until the signal is aborted, waiting between runs. After an error the wait doubles, up
 * to a limit, so an outage does not flood the logs. Resolves once the current run has finished.
 */
export async function repeat(
  work: () => Promise<void>,
  { intervalMs, signal, onError }: RepeatOptions,
): Promise<void> {
  let delay = intervalMs;
  while (!signal.aborted) {
    try {
      await work();
      delay = intervalMs;
    } catch (error) {
      onError(error);
      delay = Math.max(intervalMs, Math.min(delay * 2, MAX_RETRY_DELAY_MS));
    }
    await sleep(delay, undefined, { signal }).catch(() => undefined);
  }
}
