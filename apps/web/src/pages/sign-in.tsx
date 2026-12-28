import { useState, type FormEvent } from 'react';
import { createApiClient, ApiError } from '../api/client.js';
import { Logo } from '../components/logo.js';

interface SignInPageProps {
  /** True if the key that was used until now stopped working. */
  wasRefused: boolean;
  onSignIn: (apiKey: string) => void;
}

export function SignInPage({ wasRefused, onSignIn }: SignInPageProps) {
  const [apiKey, setApiKey] = useState('');
  const [isChecking, setIsChecking] = useState(false);
  const [error, setError] = useState(wasRefused ? 'Your API key no longer works' : undefined);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setIsChecking(true);
    try {
      await createApiClient(apiKey, () => undefined).get('/stats/current');
      onSignIn(apiKey);
    } catch (cause) {
      const isWrongKey = cause instanceof ApiError && cause.status === 401;
      setError(isWrongKey ? 'This API key is not valid' : (cause as Error).message);
      setIsChecking(false);
    }
  }

  return (
    <main className="sign-in">
      <form className="card" onSubmit={(event) => void submit(event)}>
        <Logo />
        <label htmlFor="api-key">API key</label>
        <input
          id="api-key"
          type="password"
          autoComplete="current-password"
          autoFocus
          required
          // Anything else cannot be sent in a header, so it cannot be a key.
          pattern="[!-~]+"
          title="A key has no spaces"
          value={apiKey}
          onChange={(event) => setApiKey(event.target.value.trim())}
        />
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button className="primary" disabled={isChecking}>
          Sign in
        </button>
        <p className="hint">
          Create a key with <code>npm run keys -- create dashboard</code>. This browser remembers it
          until you sign out.
        </p>
      </form>
    </main>
  );
}
