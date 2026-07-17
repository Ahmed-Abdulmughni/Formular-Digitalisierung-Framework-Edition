import { apiUrl } from '../config/api';

export type DozentenSourceEntry = {
  title?: string;
  name?: string;
  email?: string;
  telefon?: string;
  fakultaet?: string;
};

export const DOZENTEN_SOURCE_API = apiUrl('/api/dozenten-source');

let dozentenSourceCache: DozentenSourceEntry[] | null = null;
let dozentenSourcePromise: Promise<DozentenSourceEntry[]> | null = null;

const getErrorMessage = async (res: Response, fallback: string) => {
  try {
    const payload = await res.json();
    if (payload?.detail) return `${fallback}: ${String(payload.detail)}`;
    if (payload?.error) return `${fallback}: ${String(payload.error)}`;
  } catch {
    try {
      const text = await res.text();
      if (text.trim()) return `${fallback}: ${text.trim()}`;
    } catch {
      return `${fallback} (HTTP ${res.status})`;
    }
  }

  return `${fallback} (HTTP ${res.status})`;
};

export async function fetchDozentenSource(force = false): Promise<DozentenSourceEntry[]> {
  if (!force && dozentenSourceCache) return dozentenSourceCache;
  if (!force && dozentenSourcePromise) return dozentenSourcePromise;

  dozentenSourcePromise = (async () => {
    const res = await fetch(DOZENTEN_SOURCE_API, {
      headers: { Accept: 'application/json' },
    });

    if (!res.ok) {
      throw new Error(await getErrorMessage(res, 'Dozierendenquelle konnte nicht geladen werden'));
    }

    const payload = await res.json();
    if (!Array.isArray(payload)) {
      throw new Error('Dozierendenquelle konnte nicht geladen werden: Ungueltige Serverantwort');
    }

    dozentenSourceCache = payload as DozentenSourceEntry[];
    return dozentenSourceCache;
  })();

  try {
    return await dozentenSourcePromise;
  } finally {
    dozentenSourcePromise = null;
  }
}

export function getCachedDozentenSource(): DozentenSourceEntry[] | null {
  return dozentenSourceCache;
}

export function clearDozentenSourceCache() {
  dozentenSourceCache = null;
}
