import type { UseQueryResult } from '@tanstack/react-query';
import type { ReactNode } from 'react';

interface LoadedProps<T> {
  query: UseQueryResult<T>;
  children: (data: T) => ReactNode;
}

/**
 * Shows the children once there is data. If a refresh fails later, the old data stays on the page,
 * with a warning that it may be outdated.
 */
export function Loaded<T>({ query, children }: LoadedProps<T>) {
  const { data, error, isPlaceholderData } = query;
  return (
    <>
      {error && (
        <p className="notice" role="alert">
          {error.message}
          {data !== undefined && '. What you see may be outdated.'}
        </p>
      )}
      {data === undefined && !error && <p className="hint">Loading…</p>}
      {data !== undefined && (
        <div className={isPlaceholderData ? 'content stale' : 'content'}>{children(data)}</div>
      )}
    </>
  );
}
