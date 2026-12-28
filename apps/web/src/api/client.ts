/** An error response from the API. Its message is written for people. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export interface ApiClient {
  readonly apiKey: string;
  get: <T>(path: string) => Promise<T>;
  post: <T>(path: string) => Promise<T>;
}

/** `onUnauthorized` is called if the API refuses the key, for example because it was revoked. */
export function createApiClient(apiKey: string, onUnauthorized: () => void): ApiClient {
  async function request<T>(method: string, path: string): Promise<T> {
    let response: Response;
    try {
      response = await fetch(`/api${path}`, {
        method,
        headers: { authorization: `Bearer ${apiKey}` },
      });
    } catch {
      throw new ApiError(0, 'Could not reach the Pulse API');
    }
    if (response.status === 401) onUnauthorized();
    if (!response.ok) throw new ApiError(response.status, await readMessage(response));
    return (await response.json()) as T;
  }

  return {
    apiKey,
    get: (path) => request('GET', path),
    post: (path) => request('POST', path),
  };
}

interface ErrorBody {
  error: { message: string; issues?: { path: string; message: string }[] };
}

async function readMessage(response: Response): Promise<string> {
  try {
    const { error } = (await response.json()) as ErrorBody;
    const details = error.issues?.map(({ path, message }) => `${path}: ${message}`) ?? [];
    return [error.message, ...details].join('. ');
  } catch {
    // Not from the API itself. The development server answers like this while the API is down.
    return `The Pulse API is not available (${response.status})`;
  }
}
