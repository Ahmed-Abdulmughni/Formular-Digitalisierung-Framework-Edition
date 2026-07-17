const path = require('path');
const GITLAB_BASE_URL = process.env.GITLAB_BASE_URL;
const GITLAB_PROJECT_ID = process.env.GITLAB_PROJECT_ID;
const GITLAB_TOKEN = process.env.GITLAB_TOKEN;
const GITLAB_BRANCH = process.env.GITLAB_BRANCH || 'main';
const GITLAB_ZUARBEIT_BASE_PATH = 'data/Zuarbeit';
const GITLAB_DOZENTEN_BASE_PATH = 'data/Dozenten';
const GITLAB_DOZENTENBLATTER_BASE_PATH = (
  process.env.GITLAB_DOZENTENBLATTER_BASE_PATH || 'data/Dozentenblätter'
).replace(/^\/+|\/+$/g, '');
const GITLAB_DOZENTEN_SOURCE_FILE_PATH = 'data/Dozenten/Dozenten.json';
const GITLAB_MODULES_FILE_PATH = 'data/Module/INB_module.json';
const ZUARBEIT_READ_CONCURRENCY = 8;

function getGitLabHeaders() {
  if (!GITLAB_BASE_URL) {
    throw new Error('GitLab ist nicht konfiguriert: GITLAB_BASE_URL fehlt');
  }
  if (!GITLAB_PROJECT_ID) {
    throw new Error('GitLab ist nicht konfiguriert: GITLAB_PROJECT_ID fehlt');
  }
  if (!GITLAB_TOKEN) {
    throw new Error('GitLab ist nicht konfiguriert: GITLAB_TOKEN fehlt');
  }
  return {
    'PRIVATE-TOKEN': GITLAB_TOKEN,
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
}

function buildGitLabFilePath(basePath, id) {
  if (!id) throw new Error('GitLab-Dateipfad kann ohne ID nicht gebaut werden');
  return `${basePath}/${String(id).trim()}.json`;
}

function buildGitLabZuarbeitFilePath(id) {
  return buildGitLabFilePath(GITLAB_ZUARBEIT_BASE_PATH, id);
}

function buildGitLabDozentenFilePath(id) {
  return buildGitLabFilePath(GITLAB_DOZENTEN_BASE_PATH, id);
}

function buildGitLabDozentenblatterFilePath(id) {
  return buildGitLabFilePath(GITLAB_DOZENTENBLATTER_BASE_PATH, id);
}

function getGitLabFileApiUrl(filePath) {
  const encodedProjectId = encodeURIComponent(GITLAB_PROJECT_ID);
  const encodedFilePath = encodeURIComponent(filePath);
  return `${GITLAB_BASE_URL}/api/v4/projects/${encodedProjectId}/repository/files/${encodedFilePath}`;
}

function isGitLabConfigured() {
  return !!(GITLAB_BASE_URL && GITLAB_PROJECT_ID && GITLAB_TOKEN);
}

async function parseGitLabErrorResponse(res) {
  let payload = null;
  try {
    payload = await res.json();
  } catch {
    try {
      payload = await res.text();
    } catch {
      payload = null;
    }
  }

  if (typeof payload === 'string' && payload.trim()) return payload.trim();
  if (payload && typeof payload === 'object') {
    return payload.message || payload.error || JSON.stringify(payload);
  }
  return `HTTP ${res.status}`;
}

async function getExistingGitLabFile(filePath) {
  const url = `${getGitLabFileApiUrl(filePath)}?ref=${encodeURIComponent(GITLAB_BRANCH)}`;
  const res = await fetch(url, {
    method: 'GET',
    headers: getGitLabHeaders(),
  });

  if (res.status === 404) return null;
  if (!res.ok) {
    const detail = await parseGitLabErrorResponse(res);
    const err = new Error(
      `GitLab-Datei konnte nicht gelesen werden: ${detail}`,
    );
    err.status = res.status;
    err.filePath = filePath;
    throw err;
  }

  return res.json();
}

async function listGitLabTree(basePath) {
  const encodedProjectId = encodeURIComponent(GITLAB_PROJECT_ID);
  const items = [];
  let page = 1;

  while (true) {
    const url = `${GITLAB_BASE_URL}/api/v4/projects/${encodedProjectId}/repository/tree?path=${encodeURIComponent(basePath)}&ref=${encodeURIComponent(GITLAB_BRANCH)}&per_page=100&page=${page}`;
    const res = await fetch(url, {
      method: 'GET',
      headers: getGitLabHeaders(),
    });

    if (!res.ok) {
      const detail = await parseGitLabErrorResponse(res);
      throw new Error(`GitLab-Tree konnte nicht gelesen werden: ${detail}`);
    }

    const batch = await res.json();
    if (!Array.isArray(batch) || batch.length === 0) break;
    items.push(...batch);

    const nextPage = res.headers.get('x-next-page');
    if (!nextPage) break;
    page = Number(nextPage);
    if (!page) break;
  }

  return items;
}

async function readJsonFromGitLab(filePath) {
  const file = await getExistingGitLabFile(filePath);
  if (!file) {
    const err = new Error(`GitLab-Datei nicht gefunden: ${filePath}`);
    err.status = 404;
    throw err;
  }

  try {
    const raw =
      file.encoding === 'base64'
        ? Buffer.from(file.content || '', 'base64').toString('utf8')
        : String(file.content || '');
    return JSON.parse(raw);
  } catch (err) {
    throw new Error(
      `GitLab-JSON konnte nicht geparst werden (${filePath}): ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

async function mapWithConcurrency(items, limit, mapper) {
  const results = new Array(items.length);
  const workerCount = Math.min(Math.max(1, limit), items.length);
  let nextIndex = 0;

  async function worker() {
    while (nextIndex < items.length) {
      const currentIndex = nextIndex++;
      results[currentIndex] = await mapper(items[currentIndex], currentIndex);
    }
  }

  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return results;
}

async function listZuarbeitFromGitLab() {
  const totalStartedAt = Date.now();
  const tree = await listGitLabTree(GITLAB_ZUARBEIT_BASE_PATH);
  const acceptedFiles = [];
  const skippedFiles = [];

  for (const entry of [...tree].sort((a, b) =>
    String(a?.path ?? '').localeCompare(String(b?.path ?? ''), 'de'),
  )) {
    const filePath = String(entry?.path ?? '').trim();
    if (!filePath) continue;

    if (entry?.type !== 'blob') {
      skippedFiles.push(
        `${filePath} [type:${String(entry?.type ?? 'unknown')}]`,
      );
      continue;
    }

    if (!isJsonFileName(filePath)) {
      skippedFiles.push(`${filePath} [skip:non-json]`);
      continue;
    }

    acceptedFiles.push(filePath);
  }

  logZuarbeitLoadDetails('GITLAB:FILES', {
    source: GITLAB_ZUARBEIT_BASE_PATH,
    foundCount: tree.length,
    acceptedFiles,
    skippedFiles,
  });

  const readStartedAt = Date.now();
  const readResults = await mapWithConcurrency(
    acceptedFiles,
    ZUARBEIT_READ_CONCURRENCY,
    async filePath => {
      try {
        const parsed = await readJsonFromGitLab(filePath);
        return {
          ok: true,
          item: ensureZuarbeitItemShape(
            parsed,
            getIdFromJsonFileName(filePath),
            filePath,
          ),
        };
      } catch (err) {
        return { ok: false, filePath, error: err };
      }
    },
  );
  const readFilesMs = Date.now() - readStartedAt;

  const items = [];
  for (const result of readResults) {
    if (result?.ok) {
      items.push(result.item);
      continue;
    }

    console.error('[ZUARBEIT][LOAD][GITLAB:INVALID]', {
      file: result?.filePath,
      error:
        result?.error instanceof Error
          ? result.error.message
          : String(result?.error),
    });
    throw result?.error;
  }

  logZuarbeitLoadDetails('GITLAB:RESULT', {
    returnedCount: items.length,
  });
  console.log('[PERF][GET /Zuarbeit][GitLab]', {
    fileCount: acceptedFiles.length,
    readFilesMs,
    totalMs: Date.now() - totalStartedAt,
    concurrency: ZUARBEIT_READ_CONCURRENCY,
  });

  return items;
}

async function loadDozentenSourceEntriesFromGitLabFile(options = {}) {
  const { allowMissing = false } = options;

  if (!isGitLabConfigured()) {
    const err = new Error(
      `GitLab ist nicht konfiguriert. /api/dozenten-source liest ausschliesslich ${GITLAB_DOZENTEN_SOURCE_FILE_PATH}`,
    );
    err.status = 503;
    if (allowMissing) return [];
    throw err;
  }

  try {
    const payload = await readJsonFromGitLab(GITLAB_DOZENTEN_SOURCE_FILE_PATH);
    return extractDozentenCollectionEntries(
      payload,
      GITLAB_DOZENTEN_SOURCE_FILE_PATH,
    )
      .map(entry => normalizeDozentenSourceFlatEntry(entry))
      .filter(entry => hasDozentenSourceValues(entry));
  } catch (err) {
    if (allowMissing && err?.status === 404) return [];
    throw err;
  }
}

async function appendDozentSourceEntryToGitLabFile(entry) {
  const normalizedEntry = buildDozentenSourceEntryFromPayload(entry);
  const items = await loadDozentenSourceEntriesFromGitLabFile({
    allowMissing: true,
  });

  items.push(normalizedEntry);
  await upsertFileToGitLab(GITLAB_DOZENTEN_SOURCE_FILE_PATH, items);
  return normalizedEntry;
}

async function updateDozentenSourceEntryInGitLabFile(id, entry) {
  const normalizedEntry = buildDozentenSourceEntryFromPayload(entry);
  const items = await loadDozentenSourceEntriesFromGitLabFile({
    allowMissing: true,
  });
  const existingIndex = findDozentenSourceEntryIndexByVirtualId(items, id);
  if (existingIndex === -1) return null;

  items[existingIndex] = normalizedEntry;
  await upsertFileToGitLab(GITLAB_DOZENTEN_SOURCE_FILE_PATH, items);
  return normalizedEntry;
}

async function removeDozentenSourceEntryFromGitLabSourceFile(id) {
  const items = await loadDozentenSourceEntriesFromGitLabFile({
    allowMissing: true,
  });
  const existingIndex = findDozentenSourceEntryIndexByVirtualId(items, id);
  if (existingIndex === -1) return false;

  items.splice(existingIndex, 1);
  await upsertFileToGitLab(GITLAB_DOZENTEN_SOURCE_FILE_PATH, items);
  return true;
}

async function listDozentenFromGitLab() {
  const tree = await listGitLabTree(GITLAB_DOZENTEN_BASE_PATH);
  const jsonFiles = tree
    .filter(
      entry =>
        entry?.type === 'blob' &&
        entry?.path?.endsWith('.json') &&
        entry?.path !== GITLAB_DOZENTEN_SOURCE_FILE_PATH,
    )
    .sort((a, b) => String(a.path).localeCompare(String(b.path), 'de'));

  const items = await Promise.all(
    jsonFiles.map(entry => readJsonFromGitLab(entry.path)),
  );
  return items.filter(
    item => item && typeof item === 'object' && !Array.isArray(item),
  );
}

async function createGitLabFile(filePath, jsonObject) {
  const url = getGitLabFileApiUrl(filePath);
  console.log('[GITLAB][CREATE] URL:', url, '| branch:', GITLAB_BRANCH);
  const res = await fetch(url, {
    method: 'POST',
    headers: getGitLabHeaders(),
    body: JSON.stringify({
      branch: GITLAB_BRANCH,
      content: JSON.stringify(jsonObject, null, 2),
      commit_message: `Create ${filePath}`,
    }),
  });

  console.log('[GITLAB][CREATE] Response status:', res.status, 'for', filePath);
  if (!res.ok) {
    const detail = await parseGitLabErrorResponse(res);
    const err = new Error(`GitLab create fehlgeschlagen: ${detail}`);
    err.status = res.status;
    throw err;
  }

  return res.json();
}

async function updateGitLabFile(filePath, jsonObject) {
  const res = await fetch(getGitLabFileApiUrl(filePath), {
    method: 'PUT',
    headers: getGitLabHeaders(),
    body: JSON.stringify({
      branch: GITLAB_BRANCH,
      content: JSON.stringify(jsonObject, null, 2),
      commit_message: `Update ${filePath}`,
    }),
  });

  if (!res.ok) {
    const detail = await parseGitLabErrorResponse(res);
    const err = new Error(`GitLab update fehlgeschlagen: ${detail}`);
    err.status = res.status;
    throw err;
  }

  return res.json();
}

async function upsertFileToGitLab(filePath, jsonObject) {
  console.log('[GITLAB][UPSERT] filePath:', filePath);
  console.log('[GITLAB][UPSERT] API URL:', getGitLabFileApiUrl(filePath));
  try {
    const existing = await getExistingGitLabFile(filePath);
    console.log('[GITLAB][UPSERT] existing file found:', !!existing);
    if (existing) {
      return await updateGitLabFile(filePath, jsonObject);
    }
    return await createGitLabFile(filePath, jsonObject);
  } catch (err) {
    const message = String(err?.message || err);
    const status = err?.status;

    if (status === 404 || /does not exist|404/i.test(message)) {
      return createGitLabFile(filePath, jsonObject);
    }
    if (
      status === 400 ||
      status === 409 ||
      /already exists|exists/i.test(message)
    ) {
      return updateGitLabFile(filePath, jsonObject);
    }
    throw err;
  }
}

async function deleteFileFromGitLab(filePath) {
  const res = await fetch(getGitLabFileApiUrl(filePath), {
    method: 'DELETE',
    headers: getGitLabHeaders(),
    body: JSON.stringify({
      branch: GITLAB_BRANCH,
      commit_message: `Delete ${filePath}`,
    }),
  });

  if (res.status === 404) return { deleted: false, alreadyMissing: true };
  if (!res.ok) {
    const detail = await parseGitLabErrorResponse(res);
    throw new Error(`GitLab delete fehlgeschlagen: ${detail}`);
  }

  return { deleted: true };
}

function isJsonFileName(name) {
  return typeof name === 'string' && name.toLowerCase().endsWith('.json');
}

function extractDozentenCollectionEntries(payload, sourceFilePath) {
  if (Array.isArray(payload)) return payload;

  if (payload && typeof payload === 'object') {
    for (const key of ['dozenten', 'items', 'entries', 'data']) {
      if (Array.isArray(payload[key])) return payload[key];
    }
  }

  const err = new Error(
    `Dozentenquelle ist kein JSON-Array: ${sourceFilePath}`,
  );
  err.status = 502;
  throw err;
}

function normalizeDozentenSourceFlatEntry(entry) {
  const normalized = normalizeDozentenSourceEntry(entry);
  return {
    title: normalized.title || '',
    name: normalized.name || '',
    email: normalized.email || '',
    telefon: normalized.telefon || '',
    fakultaet: normalized.fakultaet || '',
    updatedAt: normalized.updatedAt || '',
  };
}

function hasDozentenSourceValues(entry) {
  const normalized = normalizeDozentenSourceFlatEntry(entry);
  return !!(
    normalized.title ||
    normalized.name ||
    normalized.email ||
    normalized.telefon ||
    normalized.fakultaet
  );
}

function buildDozentenSourceEntryFromPayload(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    const err = new Error('Ungueltiger Dozenten-Eintrag');
    err.status = 400;
    throw err;
  }

  const entry = normalizeDozentenSourceFlatEntry(payload);
  if (!entry.name) {
    const err = new Error('Dozentenname fehlt');
    err.status = 400;
    throw err;
  }

  return entry;
}

function buildDozentenViewItemFromSourceEntry(entry) {
  const normalizedEntry = normalizeDozentenSourceFlatEntry(entry);
  const { vorname, nachname } = splitDozentenSourceName(normalizedEntry.name);

  return {
    id: buildDozentenSourceVirtualId(normalizedEntry),
    updatedAt: normalizedEntry.updatedAt || undefined,
    dozent: {
      titel: normalizedEntry.title,
      vorname,
      nachname,
      fakultaet: normalizedEntry.fakultaet,
      email: normalizedEntry.email,
      telefon: normalizedEntry.telefon,
      sperrzeit: [],
      einsatzzeit: [],
      lehrveranstaltung: [],
    },
  };
}

function buildDozentenSourceVirtualId(entry) {
  const normalizedEntry = normalizeDozentenSourceFlatEntry(entry);
  const slugSource = [
    normalizedEntry.name,
    normalizedEntry.email,
    normalizedEntry.telefon,
    normalizedEntry.fakultaet,
    normalizedEntry.title,
  ]
    .map(normalizeDozentenMatchPart)
    .filter(Boolean)
    .join('|');

  const slug = slugSource
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120);

  return `source-${slug || 'dozent'}`;
}

function logZuarbeitLoadDetails(scope, details = {}) {
  console.log(`[ZUARBEIT][LOAD][${scope}]`, details);
}

function ensureZuarbeitItemShape(item, fallbackId, sourceLabel) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) {
    const err = new Error(
      `Zuarbeit-Datei ist kein JSON-Objekt: ${sourceLabel}`,
    );
    err.status = 502;
    throw err;
  }

  if (fallbackId) {
    const jsonId = String(item.id ?? '').trim();
    const fileId = String(fallbackId).trim();

    if (jsonId && jsonId !== fileId) {
      console.warn('[ZUARBEIT][LOAD][ID-MISMATCH:FIXED]', {
        filePath: sourceLabel,
        jsonId,
        fileId,
      });
    }

    return { ...item, id: fileId };
  }

  return item;
}

function getIdFromJsonFileName(name) {
  return path.basename(String(name), path.extname(String(name)));
}

function normalizeDozentenSourceEntry(entry) {
  const source =
    entry && typeof entry === 'object' && !Array.isArray(entry)
      ? entry.dozent &&
        typeof entry.dozent === 'object' &&
        !Array.isArray(entry.dozent)
        ? entry.dozent
        : entry
      : {};

  const vorname = normalizePlainString(source.vorname);
  const nachname = normalizePlainString(source.nachname);

  return {
    title: normalizePlainString(source.title ?? source.titel ?? source.anrede),
    name: normalizePlainString(
      source.name ?? [vorname, nachname].filter(Boolean).join(' '),
    ),
    email: normalizePlainString(source.email),
    telefon: normalizePlainString(source.telefon ?? source.tel ?? source.phone),
    updatedAt: normalizePlainString(entry?.updatedAt ?? source.updatedAt),
    fakultaet: normalizePlainString(source.fakultaet ?? source['Fakultät']),
  };
}

function normalizePlainString(value) {
  if (typeof value === 'string') return value.trim();
  if (value == null) return '';
  return String(value).trim();
}

function splitDozentenSourceName(name) {
  const parts = normalizePlainString(name).split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { vorname: '', nachname: '' };
  if (parts.length === 1) return { vorname: '', nachname: parts[0] };
  return {
    vorname: parts.slice(0, -1).join(' '),
    nachname: parts[parts.length - 1],
  };
}

function normalizeDozentenMatchPart(value) {
  return normalizePlainString(value).toLocaleLowerCase('de');
}

function findDozentenSourceEntryIndexByVirtualId(items, id) {
  const normalizedId = normalizePlainString(id);
  if (!normalizedId) return -1;

  return items.findIndex(
    item =>
      normalizePlainString(buildDozentenSourceVirtualId(item)) === normalizedId,
  );
}

module.exports = {
  GITLAB_BASE_URL,

  GITLAB_PROJECT_ID,

  GITLAB_TOKEN,

  GITLAB_BRANCH,

  GITLAB_ZUARBEIT_BASE_PATH,

  GITLAB_DOZENTEN_BASE_PATH,

  GITLAB_DOZENTEN_SOURCE_FILE_PATH,

  GITLAB_DOZENTENBLATTER_BASE_PATH,

  GITLAB_MODULES_FILE_PATH,

  getGitLabHeaders,

  buildGitLabFilePath,

  buildGitLabZuarbeitFilePath,

  buildGitLabDozentenFilePath,

  buildGitLabDozentenblatterFilePath,

  getGitLabFileApiUrl,

  isGitLabConfigured,

  parseGitLabErrorResponse,

  getExistingGitLabFile,

  listGitLabTree,

  readJsonFromGitLab,

  createGitLabFile,

  updateGitLabFile,

  upsertFileToGitLab,

  deleteFileFromGitLab,

  listZuarbeitFromGitLab,

  loadDozentenSourceEntriesFromGitLabFile,

  updateDozentenSourceEntryInGitLabFile,

  removeDozentenSourceEntryFromGitLabSourceFile,

  listDozentenFromGitLab,

  buildDozentenViewItemFromSourceEntry,

  buildDozentenSourceVirtualId,

  appendDozentSourceEntryToGitLabFile,

  ensureZuarbeitItemShape,

  normalizePlainString,

  normalizeDozentenMatchPart,

  findDozentenSourceEntryIndexByVirtualId,
};
