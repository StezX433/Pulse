import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from '@tanstack/react-query';
import { createContext, use } from 'react';
import type { ApiClient } from './client.js';

export const ApiContext = createContext<ApiClient | null>(null);

export function useApi(): ApiClient {
  const api = use(ApiContext);
  if (!api) throw new Error('useApi needs an ApiContext');
  return api;
}

/** Data is loaded again this often, even if no live update arrives. */
const REFRESH_INTERVAL_MS = 10_000;

/**
 * Loads data from the API and keeps it up to date. While a new path loads, the old data stays, so the
 * page does not flash.
 */
export function useGet<T>(
  path: string,
  { live = true, refreshMs = REFRESH_INTERVAL_MS } = {},
): UseQueryResult<T> {
  const api = useApi();
  return useQuery({
    queryKey: [live ? 'live' : 'slow', path],
    queryFn: () => api.get<T>(path),
    refetchInterval: refreshMs,
    placeholderData: keepPreviousData,
  });
}

/** An action, such as cancelling a task. Everything on the page is loaded again afterwards. */
export function usePost() {
  const api = useApi();
  const queries = useQueryClient();
  return useMutation({
    mutationFn: (path: string) => api.post(path),
    onSettled: () => queries.invalidateQueries({ queryKey: ['live'] }),
  });
}
