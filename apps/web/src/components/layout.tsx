import type { CurrentTasks } from '@pulse/api/types';
import { NavLink, Outlet } from 'react-router';
import { useGet } from '../api/hooks.js';
import { useLiveUpdates } from '../api/live.js';
import { formatCount } from '../format.js';
import { Logo } from './logo.js';

const LINKS = [
  { to: '/', label: 'Overview' },
  { to: '/tasks', label: 'Tasks' },
  { to: '/workflows', label: 'Workflows' },
  { to: '/schedules', label: 'Schedules' },
  { to: '/workers', label: 'Workers' },
];

export function Layout({ onSignOut }: { onSignOut: () => void }) {
  const isLive = useLiveUpdates();
  const failed = useGet<CurrentTasks>('/stats/current').data?.DEAD_LETTER ?? 0;
  return (
    <>
      <header className="top-bar">
        <Logo />
        <nav aria-label="Main">
          {LINKS.map(({ to, label }) => (
            <NavLink key={to} to={to} end={to === '/'}>
              {label}
            </NavLink>
          ))}
          <NavLink to="/dead-letter">
            Dead letter {failed > 0 && <span className="count">{formatCount(failed)}</span>}
          </NavLink>
        </nav>
        <span className={isLive ? 'connection live' : 'connection'} role="status">
          {isLive ? 'Live' : 'Connecting…'}
        </span>
        <button className="quiet" onClick={onSignOut}>
          Sign out
        </button>
      </header>
      <main className="page">
        <Outlet />
      </main>
    </>
  );
}
