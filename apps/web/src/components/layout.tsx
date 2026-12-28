import { NavLink, Outlet } from 'react-router';
import { useLiveUpdates } from '../api/live.js';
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
