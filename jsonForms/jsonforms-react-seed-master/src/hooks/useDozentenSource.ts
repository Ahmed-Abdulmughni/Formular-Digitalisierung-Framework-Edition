import { useCallback, useEffect, useState } from 'react';
import {
  fetchDozentenSource,
  getCachedDozentenSource,
  type DozentenSourceEntry,
} from '../services/dozentenSource';

type UseDozentenSourceOptions = {
  autoLoad?: boolean;
};

export function useDozentenSource(options: UseDozentenSourceOptions = {}) {
  const { autoLoad = true } = options;
  const [dozenten, setDozenten] = useState<DozentenSourceEntry[]>(
    () => getCachedDozentenSource() ?? []
  );
  const [loading, setLoading] = useState(() => autoLoad && !getCachedDozentenSource());
  const [error, setError] = useState('');

  const reload = useCallback(async (force = false) => {
    setLoading(true);
    try {
      const items = await fetchDozentenSource(force);
      setDozenten(items);
      setError('');
      return items;
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Dozierendenquelle konnte nicht geladen werden';
      setError(message);
      throw err;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!autoLoad) return;

    let active = true;

    fetchDozentenSource()
      .then((items) => {
        if (!active) return;
        setDozenten(items);
        setError('');
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Dozierendenquelle konnte nicht geladen werden');
      })
      .finally(() => {
        if (!active) return;
        setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [autoLoad]);

  return { dozenten, loading, error, reload };
}
