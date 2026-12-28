const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

const DURATION_STEPS = [
  ...[1, 2, 5, 10, 20, 50, 100, 200, 500],
  ...[1, 2, 5, 10, 15, 30].map((seconds) => seconds * 1000),
  ...[1, 2, 5, 10, 15, 30].map((minutes) => minutes * MINUTE),
  ...[1, 2, 4, 8, 24].map((hours) => hours * HOUR),
];

const MAX_INTERVALS = 4;

/** Round numbers from 0 up to at least `max`. */
export function countTicks(max: number): number[] {
  const magnitude = 10 ** Math.floor(Math.log10(Math.max(max, 1) / MAX_INTERVALS));
  const step = [1, 2, 5, 10]
    .map((factor) => Math.max(1, factor * magnitude))
    .find((candidate) => candidate * MAX_INTERVALS >= max)!;
  return ticks(max, step);
}

/** Durations that are round in minutes and hours too, from 0 up to at least `maxMs`. */
export function durationTicks(maxMs: number): number[] {
  const step = DURATION_STEPS.find((candidate) => candidate * MAX_INTERVALS >= maxMs);
  return ticks(maxMs, step ?? Math.ceil(maxMs / MAX_INTERVALS / (24 * HOUR)) * 24 * HOUR);
}

function ticks(max: number, step: number): number[] {
  const count = Math.max(1, Math.ceil(max / step));
  return Array.from({ length: count + 1 }, (_, i) => i * step);
}

const TIME_STEPS_MINUTES = [5, 10, 15, 30, 60, 120, 180, 360, 720, 1440, 2880];

/** Round local times between `from` and `to`, with at most `maxCount` of them. */
export function timeTicks(from: number, to: number, maxCount: number): Date[] {
  const midnight = new Date(from);
  midnight.setHours(0, 0, 0, 0);
  for (const step of TIME_STEPS_MINUTES) {
    const times: Date[] = [];
    for (let i = 0; ; i++) {
      // Adding minutes to the local time, rather than milliseconds, copes with clock changes.
      const time = new Date(midnight);
      time.setMinutes(i * step);
      if (time.getTime() > to) break;
      if (time.getTime() >= from) times.push(time);
    }
    if (times.length <= maxCount) return times;
  }
  return [];
}
