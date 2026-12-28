import type { CurrentTasks } from '@pulse/api/types';
import { useGet } from '../api/hooks.js';

export function OverviewPage() {
  const { data } = useGet<CurrentTasks>('/stats/current');
  return (
    <>
      <h1>Overview</h1>
      <p>{data ? `${data.RUNNING} tasks are running` : 'Loading…'}</p>
    </>
  );
}
