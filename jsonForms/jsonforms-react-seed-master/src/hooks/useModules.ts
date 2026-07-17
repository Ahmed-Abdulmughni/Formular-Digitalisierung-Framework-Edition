import { useEffect, useState } from 'react';
import { fetchModules, getCachedModules } from '../services/modules';
import type { RawMod } from '../types/modules';

const SUSPICIOUS_MODULE_COUNT_THRESHOLD = 5;

export function useModules() {
  const [modules, setModules] = useState<RawMod[]>(() => getCachedModules() ?? []);
  const [loading, setLoading] = useState(() => !getCachedModules());
  const [error, setError] = useState('');
  const [warning, setWarning] = useState('');

  const buildWarning = (items: RawMod[]) => {
    if (items.length > 0 && items.length < SUSPICIOUS_MODULE_COUNT_THRESHOLD) {
      return `Es wurden nur ${items.length} Module geladen. Das ist verdaechtig wenig im Vergleich zum erwarteten Gesamtbestand.`;
    }
    return '';
  };

  const reload = async (force = false) => {
    setLoading(true);
    try {
      const items = await fetchModules(force);
      setModules(items);
      setError('');
      setWarning(buildWarning(items));
      return items;
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Module konnten nicht geladen werden';
      setError(message);
      setWarning('');
      throw err;
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let active = true;

    fetchModules()
      .then((items) => {
        if (!active) return;
        setModules(items);
        setError('');
        setWarning(buildWarning(items));
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Module konnten nicht geladen werden');
        setWarning('');
      })
      .finally(() => {
        if (!active) return;
        setLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  return { modules, loading, error, warning, reload };
}
