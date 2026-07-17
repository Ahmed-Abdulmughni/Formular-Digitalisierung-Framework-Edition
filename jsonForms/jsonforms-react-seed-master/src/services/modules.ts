import type { RawMod } from '../types/modules';
import { fetchAuth } from '../auth';
import { apiUrl } from '../config/api';

const MODULES_API = apiUrl('/api/modules');
const SUSPICIOUS_MODULE_COUNT_THRESHOLD = 5;

let modulesCache: RawMod[] | null = null;
let modulesPromise: Promise<RawMod[]> | null = null;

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

export async function fetchModules(force = false): Promise<RawMod[]> {
  if (!force && modulesCache) return modulesCache;
  if (!force && modulesPromise) return modulesPromise;

  modulesPromise = (async () => {
    const res = await fetch(MODULES_API, {
      headers: { Accept: 'application/json' },
    });

    if (!res.ok) {
      throw new Error(
        await getErrorMessage(res, 'Module konnten nicht geladen werden'),
      );
    }

    const payload = await res.json();
    if (!Array.isArray(payload)) {
      throw new Error(
        'Module konnten nicht geladen werden: Ungueltige Serverantwort',
      );
    }

    if (
      payload.length > 0 &&
      payload.length < SUSPICIOUS_MODULE_COUNT_THRESHOLD
    ) {
      console.warn(
        `[modules] Verdaechtig kleine Modulliste vom Server empfangen: ${payload.length} Eintraege`,
      );
    }

    modulesCache = payload as RawMod[];
    return modulesCache;
  })();

  try {
    return await modulesPromise;
  } finally {
    modulesPromise = null;
  }
}

export function getCachedModules(): RawMod[] | null {
  return modulesCache;
}

export function setCachedModules(modules: RawMod[]) {
  modulesCache = modules;
}

export function clearModulesCache() {
  modulesCache = null;
}

type SaveModulesOptions = {
  allowShrink?: boolean;
};

export async function saveModules(
  modules: RawMod[],
  options: SaveModulesOptions = {},
): Promise<{ message?: string; count?: number }> {
  const url = options.allowShrink
    ? `${MODULES_API}?allowShrink=true`
    : MODULES_API;

  const res = await fetchAuth(url, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(modules),
  });

  if (!res.ok) {
    throw new Error(
      await getErrorMessage(res, 'Module konnten nicht gespeichert werden'),
    );
  }

  const payload = await res.json().catch(() => ({}));
  clearModulesCache();
  return payload as { message?: string; count?: number };
}

export async function addModule(
  module: RawMod,
): Promise<{ module: RawMod; count?: number; message?: string }> {
  const res = await fetchAuth(MODULES_API, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(module),
  });

  if (!res.ok) {
    throw new Error(
      await getErrorMessage(res, 'Modul konnte nicht angelegt werden'),
    );
  }

  const payload = await res.json();
  clearModulesCache();

  if (payload?.module && typeof payload.module === 'object') {
    return payload as { module: RawMod; count?: number; message?: string };
  }

  return { module: payload as RawMod };
}
