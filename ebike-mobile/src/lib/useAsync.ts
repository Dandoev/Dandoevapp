import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from './api';

/**
 * Loads data and tracks loading / error / refreshing state.
 * Keeps the last good data when a refresh fails, so cached values stay on
 * screen with an "Updated at" stamp instead of disappearing.
 */
export function useAsync<T>(load: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const loadRef = useRef(load);
  loadRef.current = load;

  const run = useCallback(async (mode: 'initial' | 'refresh' | 'silent' = 'initial') => {
    if (mode === 'refresh') setRefreshing(true);
    try {
      const result = await loadRef.current();
      setData(result);
      setError(null);
      setUpdatedAt(new Date());
    } catch (e) {
      setError(e instanceof ApiError ? e : new ApiError('Something went wrong. Please try again.', 0));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => { run('initial'); }, deps); // eslint-disable-line react-hooks/exhaustive-deps

  return {
    data, error, loading, refreshing, updatedAt,
    refresh: () => run('refresh'),
    reload: () => run('silent'),
  };
}
