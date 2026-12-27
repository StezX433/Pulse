import { Cron } from 'croner';

const SHORTCUTS = ['@hourly', '@daily', '@weekly', '@monthly', '@yearly'];

/**
 * The first run after the given time, or null if there is none, as for 30 February.
 *
 * When clocks go forward, a run in the skipped hour happens right after it. When they go back, a run
 * at a fixed time in the repeated hour happens once.
 *
 * Throws if the expression or time zone is not valid.
 */
export function nextRun(cron: string, timezone: string, after: Date): Date | null {
  return parse(cron, timezone).nextRun(after);
}

/** Returns what is wrong with a cron expression, or undefined if it is valid. */
export function findCronProblem(cron: string): string | undefined {
  try {
    const next = parse(cron, 'UTC').nextRun();
    return next ? undefined : 'This expression never matches a date';
  } catch (error) {
    // Croner starts its messages with the name of its own class.
    return (error as Error).message.replace(/^\w+: /, '');
  }
}

export function isTimezone(name: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: name });
    return true;
  } catch {
    return false;
  }
}

function parse(cron: string, timezone: string): Cron {
  // Croner also accepts dates and other formats, which are not recurring schedules.
  if (cron.trim().split(/\s+/).length !== 5 && !SHORTCUTS.includes(cron)) {
    throw new Error(`Use five fields, such as "0 9 * * *", or one of ${SHORTCUTS.join(', ')}`);
  }
  return new Cron(cron, { timezone, mode: '5-part' });
}
