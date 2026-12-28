import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { ApiError, createApiClient } from './api/client.js';
import { ApiContext } from './api/hooks.js';
import { SignInPage } from './pages/sign-in.js';

const STORAGE_KEY = 'pulse.apiKey';

/** Storage can be blocked, for example in private windows. The key is then only kept until a reload. */
const storage = {
  read: () => {
    try {
      return localStorage.getItem(STORAGE_KEY);
    } catch {
      return null;
    }
  },
  write: (apiKey: string | null) => {
    try {
      if (apiKey === null) localStorage.removeItem(STORAGE_KEY);
      else localStorage.setItem(STORAGE_KEY, apiKey);
    } catch {
      // See above.
    }
  },
};

interface SessionProps {
  children: (signOut: () => void) => ReactNode;
}

/** Asks for an API key, and shows the children once there is one. */
export function Session({ children }: SessionProps) {
  const [apiKey, setApiKey] = useState(storage.read);
  const [wasRefused, setWasRefused] = useState(false);

  const change = useCallback((key: string | null, refused = false) => {
    storage.write(key);
    setApiKey(key);
    setWasRefused(refused);
  }, []);

  // A new session starts without the data of the last one.
  const session = useMemo(() => {
    if (apiKey === null) return null;
    return {
      api: createApiClient(apiKey, () => change(null, true)),
      queries: new QueryClient({
        defaultOptions: {
          queries: {
            // Trying again does not help if the API understood the request and refused it.
            retry: (failures, error) =>
              failures < 2 && !(error instanceof ApiError && isClientError(error.status)),
          },
        },
      }),
    };
  }, [apiKey, change]);

  if (!session) return <SignInPage wasRefused={wasRefused} onSignIn={change} />;
  return (
    <ApiContext value={session.api}>
      <QueryClientProvider client={session.queries}>
        {children(() => change(null))}
      </QueryClientProvider>
    </ApiContext>
  );
}

function isClientError(status: number): boolean {
  return status >= 400 && status < 500;
}
