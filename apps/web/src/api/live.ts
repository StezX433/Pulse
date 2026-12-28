import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useApi } from './hooks.js';

const MAX_RETRY_DELAY_MS = 15_000;

/**
 * Loads the data on the page again whenever the API says that something changed. Returns whether the
 * connection is up. While it is not, data is still loaded from time to time, only less often.
 */
export function useLiveUpdates(): boolean {
  const { apiKey } = useApi();
  const queries = useQueryClient();
  const [isConnected, setIsConnected] = useState(false);

  useEffect(() => {
    let socket: WebSocket;
    let retry: ReturnType<typeof setTimeout>;
    let failures = 0;

    function connect() {
      socket = new WebSocket(`${location.origin.replace(/^http/, 'ws')}/api/live`);
      socket.onopen = () => socket.send(JSON.stringify({ apiKey }));
      socket.onmessage = () => {
        // The first message says that the connection is ready. Changes before it may have been missed,
        // so it is treated like all others.
        failures = 0;
        setIsConnected(true);
        void queries.invalidateQueries({ queryKey: ['live'] });
      };
      socket.onclose = () => {
        setIsConnected(false);
        retry = setTimeout(connect, Math.min(1000 * 2 ** failures++, MAX_RETRY_DELAY_MS));
      };
    }
    connect();

    return () => {
      clearTimeout(retry);
      socket.onclose = null;
      socket.onmessage = null;
      socket.close();
    };
  }, [apiKey, queries]);

  return isConnected;
}
