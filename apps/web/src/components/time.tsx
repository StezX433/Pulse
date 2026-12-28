import { useSyncExternalStore } from 'react';
import { formatDateTime, formatDuration, formatRelative } from '../format.js';

// One timer for all times on the page, so that they change together.
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | undefined;

function subscribe(listener: () => void) {
  listeners.add(listener);
  timer ??= setInterval(() => listeners.forEach((notify) => notify()), 1000);
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    clearInterval(timer);
    timer = undefined;
  };
}

/** The current time in whole seconds. The component renders again when it changes. */
function useNow(): number {
  return useSyncExternalStore(subscribe, () => Math.floor(Date.now() / 1000) * 1000);
}

/** Shows how long ago or how far away a time is. Hovering shows the exact time. */
export function Time({ value }: { value: string | null }) {
  const now = useNow();
  if (value === null) return '–';
  return (
    <time dateTime={value} title={formatDateTime(value)}>
      {formatRelative(value, now)}
    </time>
  );
}

interface ElapsedProps {
  from: string | null;
  /** Null if it is still going on. */
  to: string | null;
}

/** Shows the time between two moments, or counts up if the second has not come yet. */
export function Elapsed({ from, to }: ElapsedProps) {
  const now = useNow();
  if (from === null) return '–';
  const start = Date.parse(from);
  return formatDuration(Math.max(0, (to === null ? now : Date.parse(to)) - start));
}
