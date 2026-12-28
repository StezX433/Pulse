import { NavLink, Outlet } from 'react-router';
import { Logo } from './logo.js';

const LINKS = [
  { to: '/', label: 'Overview' },
  { to: '/tasks', label: 'Tasks' },
];

export function Layout({ onSignOut }: { onSignOut: () => void }) {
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
