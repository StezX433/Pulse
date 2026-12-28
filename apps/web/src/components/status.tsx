import type { RunSummary, Worker } from '@pulse/api/types';
import type { TaskStatus } from '@pulse/shared';

type Status = TaskStatus | RunSummary['status'] | Worker['status'] | 'active' | 'paused';

interface Look {
  label: string;
  tone: 'good' | 'warning' | 'critical' | 'active' | 'neutral';
  icon: keyof typeof ICONS;
}

/** Shapes differ as well as colors, so a status can be told apart without seeing color. */
const ICONS = {
  check: 'M3.5 8.5l3 3 6-7',
  cross: 'M4 4l8 8M12 4l-8 8',
  play: 'M5 3.5v9l7.5-4.5z',
  retry: 'M12.5 8a4.5 4.5 0 1 1-1.5-3.4M11.5 2v3h-3',
  clock: 'M8 4.5V8l2.5 1.5M14 8A6 6 0 1 1 2 8a6 6 0 0 1 12 0',
  dash: 'M3.5 8h9',
  pause: 'M5.5 4v8M10.5 4v8',
};

const LOOKS: Record<Status, Look> = {
  BLOCKED: { label: 'Blocked', tone: 'neutral', icon: 'pause' },
  PENDING: { label: 'Pending', tone: 'neutral', icon: 'clock' },
  QUEUED: { label: 'Queued', tone: 'neutral', icon: 'clock' },
  RUNNING: { label: 'Running', tone: 'active', icon: 'play' },
  RETRYING: { label: 'Retrying', tone: 'warning', icon: 'retry' },
  COMPLETED: { label: 'Completed', tone: 'good', icon: 'check' },
  DEAD_LETTER: { label: 'Dead letter', tone: 'critical', icon: 'cross' },
  CANCELLED: { label: 'Cancelled', tone: 'neutral', icon: 'cross' },
  SKIPPED: { label: 'Skipped', tone: 'neutral', icon: 'dash' },
  FAILED: { label: 'Failed', tone: 'critical', icon: 'cross' },
  online: { label: 'Online', tone: 'good', icon: 'check' },
  offline: { label: 'Offline', tone: 'critical', icon: 'cross' },
  stopped: { label: 'Stopped', tone: 'neutral', icon: 'dash' },
  active: { label: 'Active', tone: 'good', icon: 'check' },
  paused: { label: 'Paused', tone: 'neutral', icon: 'pause' },
};

export function statusLabel(status: Status): string {
  return LOOKS[status].label;
}

export function StatusBadge({ status }: { status: Status }) {
  const { label, tone, icon } = LOOKS[status];
  return (
    <span className={`status ${tone}`}>
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path d={ICONS[icon]} />
      </svg>
      {label}
    </span>
  );
}
