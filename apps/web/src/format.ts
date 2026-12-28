const compactNumber = new Intl.NumberFormat('en', {
  notation: 'compact',
  maximumFractionDigits: 1,
});
const fullNumber = new Intl.NumberFormat('en');

/** 9,999 and then 10K, 12.3K, 4M. */
export function formatCount(count: number): string {
  return count < 10_000 ? fullNumber.format(count) : compactNumber.format(count);
}

/** Uses the two largest units at most, such as "340 ms", "1.5 s", "2m 5s" or "3d 4h". */
export function formatDuration(ms: number): string {
  if (ms < 999.5) return `${Math.round(ms)} ms`;
  if (ms < 59_950) return `${Number((ms / 1000).toFixed(1))} s`;

  const seconds = Math.round(ms / 1000);
  const units: [string, number][] = [
    ['d', Math.floor(seconds / 86_400)],
    ['h', Math.floor(seconds / 3600) % 24],
    ['m', Math.floor(seconds / 60) % 60],
    ['s', seconds % 60],
  ];
  const first = units.findIndex(([, value]) => value > 0);
  return units
    .slice(first, first + 2)
    .filter(([, value]) => value > 0)
    .map(([unit, value]) => `${value}${unit}`)
    .join(' ');
}

const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'medium' });

export function formatDateTime(time: string): string {
  return dateTime.format(new Date(time));
}

/** "5s ago" or "in 2m". */
export function formatRelative(time: string, now: number): string {
  const difference = Date.parse(time) - now;
  if (Math.abs(difference) < 1000) return 'now';
  // Whole seconds, so that the text does not change more often than once a second.
  const seconds = Math.floor(Math.abs(difference) / 1000);
  const duration = seconds < 60 ? `${seconds}s` : formatDuration(seconds * 1000);
  return difference < 0 ? `${duration} ago` : `in ${duration}`;
}
