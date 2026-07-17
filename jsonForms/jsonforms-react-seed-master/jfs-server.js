require('dotenv').config();
// server/jfs-server.js
const express = require('express');
const cors = require('cors');
const Store = require('json-fs-store');
const { randomUUID } = require('crypto');
const jwt = require('jsonwebtoken');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');
const archiver = require('archiver');
const {
  mergePreservedNewFormatMetadata,
  modulesToOldFormat,
  modulesToNewFormat,
  stripPreservedNewFormat,
} = require('./server/moduleFormatConverter');
const {
  GITLAB_BRANCH,
  GITLAB_PROJECT_ID,
  GITLAB_DOZENTEN_SOURCE_FILE_PATH,
  GITLAB_DOZENTENBLATTER_BASE_PATH,
  GITLAB_MODULES_FILE_PATH,

  buildGitLabZuarbeitFilePath,
  buildGitLabDozentenFilePath,
  buildGitLabDozentenblatterFilePath,
  isGitLabConfigured,
  listGitLabTree,
  readJsonFromGitLab,
  upsertFileToGitLab,
  deleteFileFromGitLab,

  listZuarbeitFromGitLab,
  loadDozentenSourceEntriesFromGitLabFile,
  appendDozentSourceEntryToGitLabFile,
  updateDozentenSourceEntryInGitLabFile,
  removeDozentenSourceEntryFromGitLabSourceFile,
  listDozentenFromGitLab,
  buildDozentenViewItemFromSourceEntry,
  buildDozentenSourceVirtualId,

  ensureZuarbeitItemShape,
  normalizePlainString,
  normalizeDozentenMatchPart,
  findDozentenSourceEntryIndexByVirtualId,
} = require('./server/gitlab');


const app = express();

/**
 * Datenverzeichnis:
 * - Standard: <projekt>/data  (relativ zu diesem File: ./data)
 * - Im Container/Prod: per ENV überschreibbar, z.B. DATA_ROOT=/app/data
 */
const DATA_ROOT = process.env.DATA_ROOT || path.join(__dirname, 'data');
const ZUARBEIT_DIR = path.join(DATA_ROOT, 'Zuarbeit');
const DOZENTEN_DIR = path.join(DATA_ROOT, 'Dozenten');
const DOZENTENBLATTER_DIR = path.join(DATA_ROOT, 'Dozentenblätter');

// Verzeichnisse sicher anlegen
try {
  fs.mkdirSync(ZUARBEIT_DIR, { recursive: true });
  fs.mkdirSync(DOZENTEN_DIR, { recursive: true });
  fs.mkdirSync(DOZENTENBLATTER_DIR, { recursive: true });
} catch (e) {
  console.error('[FATAL] Konnte Datenverzeichnisse nicht anlegen:', e);
  process.exit(1);
}

// 🔹 getrennte Stores: Zuarbeit & Dozenten
const storeZuarbeit = Store(ZUARBEIT_DIR);
const storeDozenten = Store(DOZENTEN_DIR);
const storeDozentenblatter = Store(DOZENTENBLATTER_DIR);

const SECRET = process.env.JWT_SECRET;
const MANAGER_USERNAME = process.env.MANAGER_USERNAME;
const MANAGER_PASSWORD = process.env.MANAGER_PASSWORD;

if (!SECRET || !MANAGER_USERNAME || !MANAGER_PASSWORD) {
  console.error(
    '[FATAL] JWT_SECRET, MANAGER_USERNAME und MANAGER_PASSWORD müssen gesetzt sein.',
  );
  process.exit(1);
}
const MODULES_CACHE_TTL_MS = 60 * 1000;
const SUSPICIOUS_MODULE_COUNT_THRESHOLD = 5;
let modulesCache = {
  data: null,
  expiresAt: 0,
};

app.use(cors());
app.use('/api/modules', express.json({ limit: '5mb' }));
app.use(express.json());

const createExportTempRoot = prefix =>
  fs.promises.mkdtemp(path.join(os.tmpdir(), prefix));

function cleanupExportTempRoot(tempRoot) {
  if (!tempRoot) return;
  fs.rm(tempRoot, { recursive: true, force: true }, err => {
    if (err) console.error('[EXPORT TEMP CLEANUP ERROR]', { tempRoot, err });
  });
}

function attachExportCleanup(res, tempRoot) {
  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    cleanupExportTempRoot(tempRoot);
  };
  res.once('finish', cleanup);
  res.once('close', cleanup);
}

// Decode percent-encoded path characters so that routes with non-ASCII names
// (e.g. /Dozentenblätter) match browser requests sent as /Dozentenbl%C3%A4tter.
app.use((req, _res, next) => {
  try {
    const qIdx = req.url.indexOf('?');
    if (qIdx === -1) {
      req.url = decodeURIComponent(req.url);
    } else {
      req.url =
        decodeURIComponent(req.url.slice(0, qIdx)) + req.url.slice(qIdx);
    }
  } catch {
    /* malformed encoding – leave as-is */
  }
  next();
});

// --- Helpers ---
function requireAuth(req, res, next) {
  const h = req.headers.authorization;
  if (!h?.startsWith('Bearer '))
    return res.status(401).json({ error: 'Token fehlt' });
  try {
    const payload = jwt.verify(h.slice(7), SECRET);
    req.user = payload;
    next();
  } catch {
    return res
      .status(403)
      .json({ error: 'Ungültiger oder abgelaufener Token' });
  }
}

function allowShareLinkZuarbeit(req, res, next) {
  const id = req.params.id;
  if (!id) return res.status(400).json({ error: 'ID fehlt' });
  loadZuarbeitItem(id)
    .then(obj => {
      req.sharedItem = obj;
      next();
    })
    .catch(err => {
      if (err?.status === 404)
        return res.status(404).json({ error: 'Nicht gefunden' });
      if (err?.status === 400)
        return res.status(400).json({ error: 'ID fehlt' });
      console.error('[ZUARBEIT][SHARE-CHECK]', { id, error: err });
      return res
        .status(502)
        .json(buildBackendError(err, 'Laden fehlgeschlagen'));
    });
}

function allowShareLinkDoz(req, res, next) {
  const id = req.params.id;
  if (!id) return res.status(400).json({ error: 'ID fehlt' });
  loadDozentenItem(id)
    .then(() => next())
    .catch(err => {
      if (err?.status === 404)
        return res.status(404).json({ error: 'Nicht gefunden' });
      console.error('[GITLAB][DOZENTEN][SHARE-CHECK]', { id, error: err });
      return res
        .status(502)
        .json(buildBackendError(err, 'Laden aus GitLab fehlgeschlagen'));
    });
}

function allowShareLinkDozentenblatt(req, res, next) {
  // Validate against the base Dozenten record (always exists after creation),
  // NOT the Dozentenblatt (which may not exist yet on the first save).
  const id = req.params.id;
  if (!id) return res.status(400).json({ error: 'ID fehlt' });
  loadDozentenblatterItem(id)
    .then(() => next())
    .catch(err => {
      if (err?.status === 404)
        return res.status(404).json({ error: 'Nicht gefunden' });
      console.error('[GITLAB][DOZENTENBLATTER][SHARE-CHECK]', {
        id,
        error: err,
      });
      return res
        .status(502)
        .json(buildBackendError(err, 'Laden aus GitLab fehlgeschlagen'));
    });
}

function removeStoreItem(store, id) {
  return new Promise((resolve, reject) => {
    store.remove(id, err => {
      if (err) return reject(err);
      resolve();
    });
  });
}

function listStoreItems(store) {
  return new Promise((resolve, reject) => {
    store.list((err, objs) => {
      if (err) return reject(err);
      resolve(objs);
    });
  });
}

// async function listZuarbeitFromLocalDir() {
//   const dirEntries = await fs.promises.readdir(ZUARBEIT_DIR, {
//     withFileTypes: true,
//   });
//   const acceptedFiles = [];
//   const skippedFiles = [];

//   for (const entry of [...dirEntries].sort((a, b) =>
//     a.name.localeCompare(b.name, 'de'),
//   )) {
//     const fileName = String(entry?.name ?? '').trim();
//     if (!fileName) continue;

//     if (!entry.isFile()) {
//       skippedFiles.push(`${fileName} [type:non-file]`);
//       continue;
//     }

//     if (!isJsonFileName(fileName)) {
//       skippedFiles.push(`${fileName} [skip:non-json]`);
//       continue;
//     }

//     acceptedFiles.push(fileName);
//   }

//   logZuarbeitLoadDetails('LOCAL:FILES', {
//     source: ZUARBEIT_DIR,
//     foundCount: dirEntries.length,
//     acceptedFiles,
//     skippedFiles,
//   });

//   const items = [];
//   for (const fileName of acceptedFiles) {
//     const filePath = path.join(ZUARBEIT_DIR, fileName);
//     try {
//       const raw = await fs.promises.readFile(filePath, 'utf8');
//       const parsed = JSON.parse(raw);
//       items.push(
//         ensureZuarbeitItemShape(
//           parsed,
//           getIdFromJsonFileName(fileName),
//           filePath,
//         ),
//       );
//     } catch (err) {
//       console.error('[ZUARBEIT][LOAD][LOCAL:SKIP-INVALID]', {
//         file: filePath,
//         error: err instanceof Error ? err.message : String(err),
//       });
//     }
//   }

//   logZuarbeitLoadDetails('LOCAL:RESULT', {
//     returnedCount: items.length,
//   });

//   return items;
// }

async function loadZuarbeitList() {
  if (isGitLabConfigured()) return listZuarbeitFromGitLab();
  return [];
}

async function loadZuarbeitItem(id) {
  if (!id) {
    const err = new Error('ID fehlt');
    err.status = 400;
    throw err;
  }

  if (isGitLabConfigured()) {
    const filePath = buildGitLabZuarbeitFilePath(id);
    const parsed = await readJsonFromGitLab(filePath);
    return ensureZuarbeitItemShape(parsed, String(id).trim(), filePath);
  }

  return {};
}

async function removeLocalZuarbeitIfPresent(id) {
  try {
    await removeStoreItem(storeZuarbeit, id);
    return true;
  } catch (err) {
    if (err?.code === 'ENOENT') return false;
    throw err;
  }
}

function sortDozentenSourceEntries(entries) {
  return [...entries].sort((a, b) => {
    const nameCompare = String(a.name ?? '').localeCompare(
      String(b.name ?? ''),
      'de',
      {
        sensitivity: 'base',
      },
    );
    if (nameCompare !== 0) return nameCompare;

    return String(a.title ?? '').localeCompare(String(b.title ?? ''), 'de', {
      sensitivity: 'base',
    });
  });
}

async function loadDozentenSourceList() {
  const items = await loadDozentenSourceEntriesFromGitLabFile();
  return sortDozentenSourceEntries(items);
}

function isDozentenSourceVirtualId(id) {
  return normalizePlainString(id).startsWith('source-');
}

function normalizeDozentenMasterItem(entry) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;

  const source =
    entry.dozent &&
    typeof entry.dozent === 'object' &&
    !Array.isArray(entry.dozent)
      ? entry
      : { id: entry.id, dozent: { ...entry } };

  if (
    !source.dozent ||
    typeof source.dozent !== 'object' ||
    Array.isArray(source.dozent)
  ) {
    return null;
  }

  const normalizedId = normalizePlainString(source.id);
  return {
    ...source,
    ...(normalizedId ? { id: normalizedId } : {}),
    dozent: { ...source.dozent },
  };
}

function buildDozentenDuplicateKeys(item) {
  const normalizedItem = normalizeDozentenMasterItem(item);
  if (!normalizedItem) return [];

  const doz = normalizedItem.dozent ?? {};
  const keys = [];
  const normalizedId = normalizeDozentenMatchPart(normalizedItem.id);
  const normalizedName = [doz.vorname, doz.nachname]
    .map(normalizeDozentenMatchPart)
    .filter(Boolean)
    .join('|');
  const normalizedEmail = normalizeDozentenMatchPart(doz.email);

  if (normalizedId) keys.push(`id:${normalizedId}`);
  if (normalizedName && normalizedEmail)
    keys.push(`person:${normalizedName}|${normalizedEmail}`);
  if (normalizedName) keys.push(`name:${normalizedName}`);

  return keys;
}

function findMatchingDozentIndex(items, candidate) {
  const candidateKeys = buildDozentenDuplicateKeys(candidate);
  if (!candidateKeys.length) return -1;

  return items.findIndex(item => {
    const itemKeys = new Set(buildDozentenDuplicateKeys(item));
    return candidateKeys.some(key => itemKeys.has(key));
  });
}

function mergeDozentenMasterItems(preferredItem, fallbackItem) {
  const preferred = normalizeDozentenMasterItem(preferredItem);
  const fallback = normalizeDozentenMasterItem(fallbackItem);
  if (!preferred) return fallback;
  if (!fallback) return preferred;

  return {
    ...fallback,
    ...preferred,
    id: preferred.id || fallback.id,
    dozent: {
      ...(fallback.dozent ?? {}),
      ...(preferred.dozent ?? {}),
    },
  };
}

function mergeDozentenLists(preferredItems, fallbackItems) {
  const merged = [];

  for (const item of [...preferredItems, ...fallbackItems]) {
    const normalizedItem = normalizeDozentenMasterItem(item);
    if (!normalizedItem) continue;

    const existingIndex = findMatchingDozentIndex(merged, normalizedItem);
    if (existingIndex === -1) {
      merged.push(normalizedItem);
      continue;
    }

    merged[existingIndex] = mergeDozentenMasterItems(
      merged[existingIndex],
      normalizedItem,
    );
  }

  return merged;
}

async function loadDozentenList() {
  if (!isGitLabConfigured()) {
    return new Promise((resolve, reject) => {
      storeDozenten.list((err, objs) => {
        if (err) return reject(err);
        resolve(
          (Array.isArray(objs) ? objs : []).filter(
            item =>
              item &&
              typeof item === 'object' &&
              !Array.isArray(item) &&
              item.dozent,
          ),
        );
      });
    });
  }

  const sourceItems = (
    await loadDozentenSourceEntriesFromGitLabFile({ allowMissing: true })
  ).map(buildDozentenViewItemFromSourceEntry);
  const legacyItems = await listDozentenFromGitLab();
  return mergeDozentenLists(sourceItems, legacyItems);
}

async function loadDozentenItem(id) {
  if (!id) {
    const err = new Error('ID fehlt');
    err.status = 400;
    throw err;
  }

  if (!isGitLabConfigured()) {
    const err = new Error('Nicht gefunden');
    err.status = 404;
    throw err;
  }

  const sourceItems = await loadDozentenSourceEntriesFromGitLabFile({
    allowMissing: true,
  });
  const sourceIndex = findDozentenSourceEntryIndexByVirtualId(sourceItems, id);
  if (sourceIndex >= 0)
    return buildDozentenViewItemFromSourceEntry(sourceItems[sourceIndex]);
  if (isDozentenSourceVirtualId(id)) {
    const err = new Error('Nicht gefunden');
    err.status = 404;
    throw err;
  }

  const filePath = buildGitLabDozentenFilePath(id);
  return readJsonFromGitLab(filePath);
}

async function listDozentenblatterFromGitLab() {
  const tree = await listGitLabTree(GITLAB_DOZENTENBLATTER_BASE_PATH);
  const jsonFiles = tree
    .filter(entry => entry?.type === 'blob' && entry?.path?.endsWith('.json'))
    .sort((a, b) => String(a.path).localeCompare(String(b.path), 'de'));
  const items = await Promise.all(
    jsonFiles.map(entry => readJsonFromGitLab(entry.path)),
  );
  return items;
}

async function loadDozentenblatterList() {
  if (!isGitLabConfigured()) {
    return new Promise((resolve, reject) => {
      storeDozentenblatter.list((err, objs) => {
        if (err) return reject(err);
        resolve(objs);
      });
    });
  }
  return listDozentenblatterFromGitLab();
}

async function loadDozentenblatterItem(id) {
  if (!id) {
    const err = new Error('ID fehlt');
    err.status = 400;
    throw err;
  }
  if (!isGitLabConfigured()) {
    const err = new Error('Nicht gefunden');
    err.status = 404;
    throw err;
  }
  const filePath = buildGitLabDozentenblatterFilePath(id);
  return readJsonFromGitLab(filePath);
}

function normalizeGeneratedPersonName(value) {
  return String(value ?? '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('de');
}

function splitGeneratedPersonName(name) {
  const parts = String(name ?? '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { vorname: '', nachname: '' };
  if (parts.length === 1) return { vorname: '', nachname: parts[0] };
  return {
    vorname: parts.slice(0, -1).join(' '),
    nachname: parts[parts.length - 1],
  };
}

function slugifyGeneratedIdPart(value) {
  return String(value ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[Ää]/g, 'ae')
    .replace(/[Öö]/g, 'oe')
    .replace(/[Üü]/g, 'ue')
    .replace(/ß/g, 'ss')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase();
}

function computeSemesterFromDate(d = new Date()) {
  const month = d.getMonth() + 1;
  return month >= 4 && month <= 9
    ? { kind: 'SoSe', year: d.getFullYear() }
    : { kind: 'WiSe', year: d.getFullYear() };
}

function nextSemester(sem = computeSemesterFromDate()) {
  return sem.kind === 'SoSe'
    ? { kind: 'WiSe', year: sem.year }
    : { kind: 'SoSe', year: sem.year + 1 };
}

function yy(year) {
  return String(year % 100).padStart(2, '0');
}

function formatSemesterForId(sem) {
  return sem.kind === 'WiSe'
    ? `wise${yy(sem.year)}${yy(sem.year + 1)}`
    : `sose${sem.year}`;
}

function buildGeneratedDozentenblattId(name) {
  const { vorname, nachname } = splitGeneratedPersonName(name);
  const personSlug =
    vorname && nachname
      ? `${slugifyGeneratedIdPart(nachname)}-${slugifyGeneratedIdPart(vorname)}`
      : slugifyGeneratedIdPart(name);
  const sem = formatSemesterForId(nextSemester(computeSemesterFromDate()));
  return `${personSlug || 'dozent'}__${sem}`;
}

function getDozentenblattPersonName(item) {
  const dozent = item?.dozent ?? {};
  return String(
    dozent.name ?? [dozent.vorname, dozent.nachname].filter(Boolean).join(' '),
  ).trim();
}

function normalizeGeneratedMasterEntry(entry) {
  const name = String(entry?.name ?? '').trim().replace(/\s+/g, ' ');
  const { vorname, nachname } = splitGeneratedPersonName(name);
  return {
    titel: String(entry?.title ?? entry?.titel ?? '').trim(),
    name,
    vorname,
    nachname,
    fakultaet: String(entry?.fakultaet ?? '').trim(),
    email: String(entry?.email ?? '').trim(),
    telefon: String(entry?.telefon ?? '').trim(),
  };
}

function buildDozentenMasterLookup(masterItems) {
  const lookup = new Map();
  for (const item of Array.isArray(masterItems) ? masterItems : []) {
    const entry = normalizeGeneratedMasterEntry(item);
    const key = normalizeGeneratedPersonName(entry.name);
    if (key && !lookup.has(key)) lookup.set(key, entry);
  }
  return lookup;
}

function normalizeDozentenblattForGenerator(item) {
  const dozent = item?.dozent && typeof item.dozent === 'object' ? item.dozent : {};
  return {
    ...item,
    dozent: {
      ...dozent,
      sperrzeit: Array.isArray(dozent.sperrzeit) ? dozent.sperrzeit : [],
      einsatzzeit: Array.isArray(dozent.einsatzzeit) ? dozent.einsatzzeit : [],
      lehrveranstaltung: Array.isArray(dozent.lehrveranstaltung)
        ? dozent.lehrveranstaltung
        : [],
    },
  };
}

function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  return `{${Object.keys(value)
    .sort()
    .map(key => `${JSON.stringify(key)}:${stableStringify(value[key])}`)
    .join(',')}}`;
}

function getGroupName(group) {
  if (typeof group === 'string') return group.trim();
  if (group && typeof group === 'object') {
    return String(group.gruppenBezeichnung ?? group.name ?? '').trim();
  }
  return '';
}

function collectGeneratedGroupNames(person) {
  const groups = Array.isArray(person?.gruppen) ? person.gruppen : [];
  return groups.map(getGroupName).filter(Boolean);
}

function ensureGeneratedPersonEntry(generatedByPerson, person) {
  const name = String(person?.name ?? '').trim().replace(/\s+/g, ' ');
  const key = normalizeGeneratedPersonName(name);
  if (!key) return null;

  if (!generatedByPerson.has(key)) {
    const { vorname, nachname } = splitGeneratedPersonName(name);
    generatedByPerson.set(key, {
      key,
      name,
      titel: String(person?.titel ?? '').trim(),
      vorname,
      nachname,
      fakultaet: '',
      modules: new Map(),
    });
  } else {
    const entry = generatedByPerson.get(key);
    if (!entry.titel && person?.titel) entry.titel = String(person.titel).trim();
  }

  return generatedByPerson.get(key);
}

function ensureGeneratedModuleEntry(personEntry, modul) {
  const modulnr = String(modul?.modulnr ?? '').trim();
  const moduleKey = modulnr.toLocaleLowerCase('de');
  if (!moduleKey) return null;

  if (!personEntry.modules.has(moduleKey)) {
    personEntry.modules.set(moduleKey, {
      fakultaet: modul?.fakultaet ?? '',
      nummer: modul?.nummer ?? '',
      modulnr,
      studiengang: modul?.studiengang ?? '',
      fs: modul?.fs ?? '',
      modulname: modul?.modulname ?? '',
      swsVorlesung: 0,
      swsSeminar: 0,
      swsPraktikum: 0,
      gruppenSet: new Set(),
      digital: modul?.digital ?? '',
      bemerkung: modul?.bemerkung ?? '',
      duplicateCount: 0,
    });
  } else {
    personEntry.modules.get(moduleKey).duplicateCount += 1;
  }

  return personEntry.modules.get(moduleKey);
}

function addGeneratedRoleEntries(generatedByPerson, modul, role, swsField) {
  const persons = Array.isArray(modul?.[role]) ? modul[role] : [];
  for (const person of persons) {
    const personEntry = ensureGeneratedPersonEntry(generatedByPerson, person);
    if (!personEntry) continue;
    if (!personEntry.fakultaet && modul?.fakultaet) {
      personEntry.fakultaet = String(modul.fakultaet).trim();
    }

    const moduleEntry = ensureGeneratedModuleEntry(personEntry, modul);
    if (!moduleEntry) continue;

    const groups = Array.isArray(person?.gruppen) ? person.gruppen : [];
    moduleEntry[swsField] += groups.length * 2;
    for (const groupName of collectGeneratedGroupNames(person)) {
      moduleEntry.gruppenSet.add(groupName);
    }
  }
}

function buildGeneratedDozentenEntries(zuarbeitItems) {
  const generatedByPerson = new Map();

  for (const item of Array.isArray(zuarbeitItems) ? zuarbeitItems : []) {
    const modul = item?.modul ?? {};
    addGeneratedRoleEntries(
      generatedByPerson,
      modul,
      'lesende',
      'swsVorlesung',
    );
    addGeneratedRoleEntries(
      generatedByPerson,
      modul,
      'seminarleiter',
      'swsSeminar',
    );
    addGeneratedRoleEntries(
      generatedByPerson,
      modul,
      'praktikumsleiter',
      'swsPraktikum',
    );
  }

  return Array.from(generatedByPerson.values()).filter(
    entry => entry.modules.size > 0,
  );
}

function generatedModuleToLv(moduleEntry) {
  return {
    fakultaet: moduleEntry.fakultaet ?? '',
    nummer: moduleEntry.nummer ?? '',
    modulnr: moduleEntry.modulnr ?? '',
    studiengang: moduleEntry.studiengang ?? '',
    fs: moduleEntry.fs ?? '',
    modulname: moduleEntry.modulname ?? '',
    swsVorlesung: String(moduleEntry.swsVorlesung),
    swsSeminar: String(moduleEntry.swsSeminar),
    swsPraktikum: String(moduleEntry.swsPraktikum),
    gruppen: Array.from(moduleEntry.gruppenSet).join(' + '),
    digital: moduleEntry.digital ?? '',
    bemerkung: moduleEntry.bemerkung ?? '',
  };
}

function mergeGeneratedLv(existingLv, generatedLv, generatedGroupNames = []) {
  const merged = { ...(existingLv ?? {}) };
  for (const key of [
    'fakultaet',
    'nummer',
    'modulnr',
    'studiengang',
    'fs',
    'modulname',
    'digital',
    'bemerkung',
  ]) {
    if (generatedLv[key] !== '') merged[key] = generatedLv[key];
    else if (merged[key] == null) merged[key] = '';
  }

  merged.swsVorlesung = generatedLv.swsVorlesung;
  merged.swsSeminar = generatedLv.swsSeminar;
  merged.swsPraktikum = generatedLv.swsPraktikum;

  const groupSet = new Set();
  for (const source of [existingLv?.gruppen]) {
    for (const group of String(source ?? '')
      .split(/\s+\+\s+/)
      .map(part => part.trim())
      .filter(Boolean)) {
      groupSet.add(group);
    }
  }
  for (const group of generatedGroupNames) {
    if (group) groupSet.add(group);
  }
  merged.gruppen = Array.from(groupSet).join(' + ');

  return merged;
}

function mergeGeneratedDozentenblatt(existingItem, generatedPerson, master) {
  const base = normalizeDozentenblattForGenerator(existingItem ?? {});
  const existingDozent = base.dozent ?? {};
  const id = base.id || buildGeneratedDozentenblattId(generatedPerson.name);
  const dozent = {
    ...existingDozent,
    titel: existingDozent.titel || master?.titel || generatedPerson.titel || '',
    vorname:
      existingDozent.vorname || master?.vorname || generatedPerson.vorname || '',
    nachname:
      existingDozent.nachname ||
      master?.nachname ||
      generatedPerson.nachname ||
      '',
    fakultaet:
      existingDozent.fakultaet ||
      master?.fakultaet ||
      generatedPerson.fakultaet ||
      '',
    email: existingDozent.email || master?.email || '',
    telefon: existingDozent.telefon || master?.telefon || '',
    sperrzeit: Array.isArray(existingDozent.sperrzeit)
      ? existingDozent.sperrzeit
      : [],
    einsatzzeit: Array.isArray(existingDozent.einsatzzeit)
      ? existingDozent.einsatzzeit
      : [],
  };

  const existingLv = Array.isArray(existingDozent.lehrveranstaltung)
    ? [...existingDozent.lehrveranstaltung]
    : [];
  const lvIndexByModulnr = new Map();
  existingLv.forEach((lv, index) => {
    const modulnr = String(lv?.modulnr ?? '').trim().toLocaleLowerCase('de');
    if (modulnr && !lvIndexByModulnr.has(modulnr)) {
      lvIndexByModulnr.set(modulnr, index);
    }
  });

  let skippedDuplicateCount = 0;
  let lehrveranstaltungenCount = 0;
  for (const moduleEntry of generatedPerson.modules.values()) {
    skippedDuplicateCount += moduleEntry.duplicateCount;
    const generatedLv = generatedModuleToLv(moduleEntry);
    const generatedGroupNames = Array.from(moduleEntry.gruppenSet);
    const key = String(generatedLv.modulnr ?? '').trim().toLocaleLowerCase('de');
    if (key && lvIndexByModulnr.has(key)) {
      const index = lvIndexByModulnr.get(key);
      existingLv[index] = mergeGeneratedLv(
        existingLv[index],
        generatedLv,
        generatedGroupNames,
      );
    } else {
      existingLv.push(generatedLv);
      if (key) lvIndexByModulnr.set(key, existingLv.length - 1);
    }
    lehrveranstaltungenCount += 1;
  }

  return {
    item: {
      ...base,
      id,
      dozent: {
        ...dozent,
        lehrveranstaltung: existingLv,
      },
    },
    skippedDuplicateCount,
    lehrveranstaltungenCount,
  };
}

async function saveGeneratedDozentenblatt(item) {
  const filePath = buildGitLabDozentenblatterFilePath(item.id);
  await upsertFileToGitLab(filePath, item);
}

function getCachedModulesFromMemory() {
  if (!Array.isArray(modulesCache.data)) return null;
  if (Date.now() >= modulesCache.expiresAt) return null;
  if (
    modulesCache.data.length > 0 &&
    modulesCache.data.length < SUSPICIOUS_MODULE_COUNT_THRESHOLD
  ) {
    console.warn(
      '[MODULES][CACHE] Ignoriere verdaechtig kleine Cache-Menge:',
      modulesCache.data.length,
    );
    return null;
  }
  return modulesCache.data;
}

function setModulesCache(data) {
  modulesCache = {
    data,
    expiresAt: Date.now() + MODULES_CACHE_TTL_MS,
  };
}

function clearModulesCache() {
  modulesCache = {
    data: null,
    expiresAt: 0,
  };
}

async function loadModulesFromGitLab(forceRefresh = false) {
  if (!isGitLabConfigured()) {
    const err = new Error('GitLab ist nicht konfiguriert');
    err.status = 503;
    throw err;
  }

  if (!forceRefresh) {
    const cached = getCachedModulesFromMemory();
    if (cached) return cached;
  }

  const rawModules = await readJsonFromGitLab(GITLAB_MODULES_FILE_PATH);
  if (!Array.isArray(rawModules)) {
    throw new Error(
      `Moduldatei ist kein JSON-Array: ${GITLAB_MODULES_FILE_PATH}`,
    );
  }
  const modules = modulesToOldFormat(rawModules);
  setModulesCache(modules);
  return modules;
}

async function saveModulesToGitLab(modules, preservationSource = null) {
  const source = preservationSource ?? getCachedModulesFromMemory() ?? [];
  const modulesWithPreservedFields = mergePreservedNewFormatMetadata(
    modules,
    source,
  );
  const modulesForGitLab = modulesToNewFormat(modulesWithPreservedFields);
  await upsertFileToGitLab(GITLAB_MODULES_FILE_PATH, modulesForGitLab);
  const freshModules = await loadModulesFromGitLab(true);
  setModulesCache(freshModules);
  return freshModules;
}

function normalizeModuleNumber(value) {
  return normalizePlainString(value);
}

function normalizeParticipantCount(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  const text = normalizePlainString(value);
  if (!text) return null;
  const parsed = Number(text.replace(',', '.'));
  return Number.isFinite(parsed) ? parsed : null;
}

function normalizeRahmenplanGroup(input) {
  if (typeof input === 'string') {
    return {
      gruppenBezeichnung: input.trim(),
      teilnehmerzahl: null,
      hinweise: '',
    };
  }

  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return {
      gruppenBezeichnung: '',
      teilnehmerzahl: null,
      hinweise: '',
    };
  }

  return {
    gruppenBezeichnung: normalizePlainString(
      input.gruppenBezeichnung ?? input.gruppen,
    ),
    teilnehmerzahl: normalizeParticipantCount(input.teilnehmerzahl),
    hinweise: normalizePlainString(input.hinweise ?? "" )
  };
}

function normalizeRahmenplanPeople(input) {
  return Array.isArray(input)
    ? input.map(person => {
        const rawGroups = person?.gruppen;
        const groups = Array.isArray(rawGroups)
          ? rawGroups.map(normalizeRahmenplanGroup)
          : normalizePlainString(rawGroups)
            ? [normalizeRahmenplanGroup(rawGroups)]
            : [];

        return {
          titel: normalizePlainString(person?.titel),
          name: normalizePlainString(person?.name),
          hinweise: normalizePlainString(
            person?.hinweise ?? ""
          ),
          gruppen: groups,
        };
      })
    : [];
}

function normalizeSonstiges(input) {
  if (Array.isArray(input)) {
    return input
      .map(entry => (typeof entry === 'string' ? entry.trim() : entry))
      .filter(entry => !(typeof entry === 'string' && entry.length === 0));
  }

  const single = normalizePlainString(input);
  return single ? [single] : [];
}

function summarizeRahmenplanPeople(input) {
  if (!Array.isArray(input)) return { personen: 0, gruppen: 0 };
  return {
    personen: input.length,
    gruppen: input.reduce(
      (sum, person) =>
        sum + (Array.isArray(person?.gruppen) ? person.gruppen.length : 0),
      0,
    ),
  };
}

function summarizeZuarbeitSyncPayload(item) {
  const modul = item?.modul ?? {};
  const lesende = summarizeRahmenplanPeople(modul?.lesende);
  const seminarleiter = summarizeRahmenplanPeople(modul?.seminarleiter);
  const praktikumsleiter = summarizeRahmenplanPeople(modul?.praktikumsleiter);

  return {
    id: item?.id ?? '',
    modulnr: normalizeModuleNumber(modul?.modulnr),
    lesende,
    seminarleiter,
    praktikumsleiter,
    gesamtTeilnehmerzahl: normalizeParticipantCount(
      modul?.gesamtTeilnehmerzahl,
    ),
    hinweiseLength: normalizePlainString(modul?.hinweise ?? modul?.sonstiges)
      .length,
  };
}

function logZuarbeitSync(scope, details = {}) {
  console.log(`[ZUARBEIT][SYNC][${scope}]`, details);
}

function assertModuleNumberForSync(item, contextLabel) {
  const modulnr = getZuarbeitModuleNumber(item);
  if (!modulnr) {
    const err = new Error(
      `${contextLabel}: modul.modulnr fehlt im Zuarbeitsblatt`,
    );
    err.status = 400;
    throw err;
  }
  return modulnr;
}

function getZuarbeitModuleNumber(item) {
  return normalizeModuleNumber(item?.modul?.modulnr);
}

function buildBackendError(error, fallback) {
  return {
    error: fallback,
    detail: error instanceof Error ? error.message : String(error),
  };
}

// --- Login (einfach, nur Demo) ---
app.post('/login', (req, res) => {
  const { username, password } = req.body || {};
  if (username === MANAGER_USERNAME && password === MANAGER_PASSWORD) {
    const token = jwt.sign({ role: 'manager', name: MANAGER_USERNAME }, SECRET, {
      expiresIn: '12h',
    });
    return res.json({ token });
  }
  return res.status(401).json({ error: 'Login fehlgeschlagen' });
});

/* ============================================================
 * Z U A R B E I T
 * ============================================================ */

// --- Liste: nur Manager ---
app.get('/Zuarbeit', requireAuth, async (req, res) => {
  try {
    const items = await loadZuarbeitList();
    console.log('[ZUARBEIT][GET-LIST]', { returnedCount: items.length });
    return res.json(items);
  } catch (err) {
    console.error('[ZUARBEIT][GET-LIST]', { error: err });
    const status = err?.status === 400 ? 400 : isGitLabConfigured() ? 502 : 500;
    return res
      .status(status)
      .json(buildBackendError(err, 'Laden fehlgeschlagen'));
  }
});

// --- Einzelnes lesen: Manager ODER Dozent per Share-Link ---
app.get(
  '/Zuarbeit/:id',
  (req, res, next) => {
    if (req.headers.authorization?.startsWith('Bearer '))
      return requireAuth(req, res, next);
    return allowShareLinkZuarbeit(req, res, next);
  },
  async (req, res) => {
    if (req.sharedItem) return res.json(req.sharedItem);
    try {
      const obj = await loadZuarbeitItem(req.params.id);
      return res.json(obj);
    } catch (err) {
      if (err?.status === 404)
        return res.status(404).json({ error: 'Nicht gefunden' });
      if (err?.status === 400)
        return res.status(400).json({ error: 'ID fehlt' });
      console.error('[ZUARBEIT][GET-ONE]', { id: req.params.id, error: err });
      return res
        .status(502)
        .json(buildBackendError(err, 'Laden fehlgeschlagen'));
    }
  },
);

// --- Einzelnes updaten: Manager ODER Dozent per Share-Link ---
app.put(
  '/Zuarbeit/:id',
  (req, res, next) => {
    if (req.headers.authorization?.startsWith('Bearer '))
      return requireAuth(req, res, next);
    return allowShareLinkZuarbeit(req, res, next);
  },
  async (req, res) => {
    const id = req.params.id;
    const obj = { ...req.body, id }; // ID fixieren
    const filePath = buildGitLabZuarbeitFilePath(id);

    logZuarbeitSync('PUT:start', {
      id,
      filePath,
      payload: summarizeZuarbeitSyncPayload(obj),
    });

    try {
      assertModuleNumberForSync(obj, 'PUT /Zuarbeit/:id');
    } catch (err) {
      logZuarbeitSync('PUT:invalid-payload', {
        id,
        error: err instanceof Error ? err.message : String(err),
      });
      return res
        .status(err?.status || 400)
        .json(buildBackendError(err, 'Zuarbeitsblatt ungueltig'));
    }

    try {
      await upsertFileToGitLab(filePath, obj);
      logZuarbeitSync('PUT:zuarbeit-gitlab-save-success', { id, filePath });
      logZuarbeitSync('PUT:success', {
        id,
        modulnr: getZuarbeitModuleNumber(obj),
      });
      return res.json(obj);
    } catch (err) {
      const status =
        err?.status === 400 ? 400 : err?.status === 404 ? 404 : 502;
      console.error('[GITLAB][ZUARBEIT][PUT]', { id, filePath, error: err });
      return res
        .status(status)
        .json(buildBackendError(err, 'GitLab-Synchronisierung fehlgeschlagen'));
    }
  },
);

// --- Anlegen/Löschen: nur Manager ---
app.post('/Zuarbeit', requireAuth, async (req, res) => {
  const id = req.body.id || randomUUID();
  const obj = { ...req.body, id };
  const filePath = buildGitLabZuarbeitFilePath(id);

  logZuarbeitSync('POST:start', {
    id,
    filePath,
    payload: summarizeZuarbeitSyncPayload(obj),
  });

  try {
    assertModuleNumberForSync(obj, 'POST /Zuarbeit');
  } catch (err) {
    logZuarbeitSync('POST:invalid-payload', {
      id,
      error: err instanceof Error ? err.message : String(err),
    });
    return res
      .status(err?.status || 400)
      .json(buildBackendError(err, 'Zuarbeitsblatt ungueltig'));
  }

  try {
    await upsertFileToGitLab(filePath, obj);
    logZuarbeitSync('POST:zuarbeit-gitlab-save-success', { id, filePath });
    logZuarbeitSync('POST:success', {
      id,
      modulnr: getZuarbeitModuleNumber(obj),
    });
    return res.status(201).json(obj);
  } catch (err) {
    const status = err?.status === 400 ? 400 : err?.status === 404 ? 404 : 502;
    console.error('[GITLAB][ZUARBEIT][POST]', { id, filePath, error: err });
    return res
      .status(status)
      .json(buildBackendError(err, 'GitLab-Synchronisierung fehlgeschlagen'));
  }
});

app.delete('/Zuarbeit/:id', requireAuth, async (req, res) => {
  const id = req.params.id;
  const filePath = buildGitLabZuarbeitFilePath(id);
  let previousObj = null;

  logZuarbeitSync('DELETE:start', { id, filePath });

  try {
    previousObj = await loadZuarbeitItem(id);
    assertModuleNumberForSync(previousObj, 'DELETE /Zuarbeit/:id');
    const localDeleted = await removeLocalZuarbeitIfPresent(id);
    logZuarbeitSync('DELETE:local-delete-success', {
      id,
      modulnr: getZuarbeitModuleNumber(previousObj),
      localDeleted,
    });
  } catch (err) {
    if (err?.status === 404) {
      logZuarbeitSync('DELETE:already-missing-before-delete', {
        id,
        filePath,
        error: err instanceof Error ? err.message : String(err),
      });
      return res.json({ ok: true, alreadyDeleted: true });
    }

    const status =
      err?.status === 400
          ? 400
          : err?.status === 502
            ? 502
            : 500;
    return res
      .status(status)
      .json(buildBackendError(err, 'Loeschen fehlgeschlagen'));
  }

  try {
    const deleteResult = await deleteFileFromGitLab(filePath);
    logZuarbeitSync('DELETE:zuarbeit-gitlab-delete-success', {
      id,
      filePath,
      deleteResult,
    });
    logZuarbeitSync('DELETE:success', {
      id,
      modulnr: getZuarbeitModuleNumber(previousObj),
    });
    if (deleteResult?.alreadyMissing) {
      return res.json({ ok: true, alreadyDeleted: true });
    }
    return res.status(204).end();
  } catch (err) {
    const status = err?.status === 400 ? 400 : err?.status === 404 ? 404 : 502;
    console.error('[GITLAB][ZUARBEIT][DELETE]', { id, filePath, error: err });
    return res
      .status(status)
      .json(buildBackendError(err, 'GitLab-Löschen fehlgeschlagen'));
  }
});

/* ============================================================
 * D O Z E N T E N
 * ============================================================ */

// --- Liste: nur Manager ---
app.get('/Dozenten', requireAuth, async (req, res) => {
  try {
    const items = await loadDozentenList();
    return res.json(items);
  } catch (err) {
    console.error('[GITLAB][DOZENTEN][GET-LIST]', { error: err });
    return res
      .status(502)
      .json(buildBackendError(err, 'Laden aus GitLab fehlgeschlagen'));
  }
});

// --- Einzelnes lesen: Manager ODER Share-Link ---
app.get(
  '/Dozenten/:id',
  (req, res, next) => {
    if (req.headers.authorization?.startsWith('Bearer '))
      return requireAuth(req, res, next);
    return allowShareLinkDoz(req, res, next);
  },
  async (req, res) => {
    try {
      const obj = await loadDozentenItem(req.params.id);
      return res.json(obj);
    } catch (err) {
      if (err?.status === 404)
        return res.status(404).json({ error: 'Nicht gefunden' });
      if (err?.status === 400)
        return res.status(400).json({ error: 'ID fehlt' });
      console.error('[GITLAB][DOZENTEN][GET-ONE]', {
        id: req.params.id,
        error: err,
      });
      return res
        .status(502)
        .json(buildBackendError(err, 'Laden aus GitLab fehlgeschlagen'));
    }
  },
);

// --- Einzelnes updaten: Manager ODER Share-Link ---
app.put(
  '/Dozenten/:id',
  (req, res, next) => {
    if (req.headers.authorization?.startsWith('Bearer '))
      return requireAuth(req, res, next);
    return allowShareLinkDoz(req, res, next);
  },
  async (req, res) => {
    const id = req.params.id;
    try {
      const updatedSourceEntry = await updateDozentenSourceEntryInGitLabFile(
        id,
        req.body,
      );
      if (updatedSourceEntry) {
        return res.json(
          buildDozentenViewItemFromSourceEntry(updatedSourceEntry),
        );
      }
      if (isDozentenSourceVirtualId(id)) {
        return res.status(404).json({ error: 'Nicht gefunden' });
      }

      const obj = { ...req.body, id };
      const filePath = buildGitLabDozentenFilePath(id);
      await upsertFileToGitLab(filePath, obj);
      return res.json(obj);
    } catch (err) {
      console.error('[GITLAB][DOZENTEN][PUT]', {
        id,
        filePath: isDozentenSourceVirtualId(id)
          ? GITLAB_DOZENTEN_SOURCE_FILE_PATH
          : buildGitLabDozentenFilePath(id),
        error: err,
      });
      const status = err?.status === 400 ? 400 : 502;
      return res
        .status(status)
        .json(buildBackendError(err, 'GitLab-Synchronisierung fehlgeschlagen'));
    }
  },
);

// --- Anlegen/Löschen: nur Manager ---
app.post('/Dozenten', requireAuth, async (req, res) => {
  try {
    const item = await appendDozentSourceEntryToGitLabFile(req.body);
    return res.status(201).json(buildDozentenViewItemFromSourceEntry(item));
  } catch (err) {
    console.error('[GITLAB][DOZENTEN][POST]', {
      filePath: GITLAB_DOZENTEN_SOURCE_FILE_PATH,
      error: err,
    });
    const status = err?.status === 400 ? 400 : 502;
    return res
      .status(status)
      .json(buildBackendError(err, 'GitLab-Synchronisierung fehlgeschlagen'));
  }
});

app.delete('/Dozenten/:id', requireAuth, async (req, res) => {
  const id = req.params.id;
  try {
    const removedFromSource =
      await removeDozentenSourceEntryFromGitLabSourceFile(id);
    if (removedFromSource) {
      return res.status(204).end();
    }
    if (isDozentenSourceVirtualId(id)) {
      return res.status(404).json({ error: 'Nicht gefunden' });
    }
    const filePath = buildGitLabDozentenFilePath(id);
    await deleteFileFromGitLab(filePath);
    return res.status(204).end();
  } catch (err) {
    console.error('[GITLAB][DOZENTEN][DELETE]', {
      id,
      filePath: isDozentenSourceVirtualId(id)
        ? GITLAB_DOZENTEN_SOURCE_FILE_PATH
        : buildGitLabDozentenFilePath(id),
      error: err,
    });
    return res
      .status(502)
      .json(buildBackendError(err, 'GitLab-Löschen fehlgeschlagen'));
  }
});

/* ============================================================
 * D O Z E N T E N B L Ä T T E R
 * ============================================================ */

// --- Liste: nur Manager ---
app.get('/Dozentenblätter', requireAuth, async (req, res) => {
  try {
    const items = await loadDozentenblatterList();
    return res.json(items);
  } catch (err) {
    console.error('[GITLAB][DOZENTENBLATTER][GET-LIST]', { error: err });
    return res
      .status(502)
      .json(buildBackendError(err, 'Laden aus GitLab fehlgeschlagen'));
  }
});

// --- Einzelnes lesen: Manager ODER Share-Link ---
app.get(
  '/Dozentenblätter/:id',
  (req, res, next) => {
    if (req.sharedItem) {
      return res.json(req.sharedItem);
    }
    if (req.headers.authorization?.startsWith('Bearer '))
      return requireAuth(req, res, next);
    return allowShareLinkDozentenblatt(req, res, next);
  },
  async (req, res) => {
    try {
      const obj = await loadDozentenblatterItem(req.params.id);
      return res.json(obj);
    } catch (err) {
      if (err?.status === 404)
        return res.status(404).json({ error: 'Nicht gefunden' });
      if (err?.status === 400)
        return res.status(400).json({ error: 'ID fehlt' });
      console.error('[GITLAB][DOZENTENBLATTER][GET-ONE]', {
        id: req.params.id,
        error: err,
      });
      return res
        .status(502)
        .json(buildBackendError(err, 'Laden aus GitLab fehlgeschlagen'));
    }
  },
);

// --- Einzelnes updaten: Manager ODER Share-Link ---
app.put(
  '/Dozentenblätter/:id',
  (req, res, next) => {
    if (req.headers.authorization?.startsWith('Bearer '))
      return requireAuth(req, res, next);
    return allowShareLinkDozentenblatt(req, res, next);
  },
  async (req, res) => {
    const id = req.params.id;
    const obj = { ...req.body, id };
    const filePath = buildGitLabDozentenblatterFilePath(id);

    try {
      await upsertFileToGitLab(filePath, obj);
      return res.json(obj);
    } catch (err) {
      console.error('[GITLAB][DOZENTENBLATTER][PUT]', {
        id,
        filePath,
        error: err,
      });
      return res
        .status(502)
        .json(buildBackendError(err, 'GitLab-Synchronisierung fehlgeschlagen'));
    }
  },
);

// --- Anlegen/Löschen: nur Manager ---
app.post('/Dozentenblätter', requireAuth, async (req, res) => {
  const id = req.body.id || randomUUID();
  const obj = { ...req.body, id };
  const filePath = buildGitLabDozentenblatterFilePath(id);

  try {
    await upsertFileToGitLab(filePath, obj);
    return res.status(201).json(obj);
  } catch (err) {
    console.error('[GITLAB][DOZENTENBLATTER][POST]', {
      id,
      filePath,
      error: err,
    });
    return res
      .status(502)
      .json(buildBackendError(err, 'GitLab-Synchronisierung fehlgeschlagen'));
  }
});

app.delete('/Dozentenblätter/:id', requireAuth, async (req, res) => {
  const id = req.params.id;
  const filePath = buildGitLabDozentenblatterFilePath(id);

  try {
    await deleteFileFromGitLab(filePath);
    return res.status(204).end();
  } catch (err) {
    console.error('[GITLAB][DOZENTENBLATTER][DELETE]', {
      id,
      filePath,
      error: err,
    });
    return res
      .status(502)
      .json(buildBackendError(err, 'GitLab-Löschen fehlgeschlagen'));
  }
});

app.post(
  '/generate-dozentenblaetter-from-zuarbeit',
  requireAuth,
  async (req, res) => {
    try {
      const zuarbeitItems = await loadZuarbeitList();
      const existingItems = await loadDozentenblatterList();
      const masterItems = await loadDozentenSourceList();
      const masterByPerson = buildDozentenMasterLookup(masterItems);
      const existingByPerson = new Map();

      for (const item of Array.isArray(existingItems) ? existingItems : []) {
        const normalizedName = normalizeGeneratedPersonName(
          getDozentenblattPersonName(item),
        );
        if (normalizedName && !existingByPerson.has(normalizedName)) {
          existingByPerson.set(
            normalizedName,
            normalizeDozentenblattForGenerator(item),
          );
        }
      }

      const generatedEntries = buildGeneratedDozentenEntries(zuarbeitItems);
      let createdCount = 0;
      let updatedCount = 0;
      let skippedDuplicateCount = 0;
      let lehrveranstaltungenCount = 0;
      let masterDataMatchedCount = 0;
      let masterDataMissingCount = 0;
      const missingMasterNames = [];

      console.log('[DOZENTENBLATTER][GENERATE-FROM-ZUARBEIT][MASTER]', {
        masterDozentenLoadedCount: masterItems.length,
        generatedPeopleCount: generatedEntries.length,
      });

      for (const generatedPerson of generatedEntries) {
        const existingItem = existingByPerson.get(generatedPerson.key);
        const master = masterByPerson.get(generatedPerson.key);
        if (master) masterDataMatchedCount += 1;
        else {
          masterDataMissingCount += 1;
          missingMasterNames.push(generatedPerson.name);
        }

        const before = existingItem ? stableStringify(existingItem) : '';
        const result = mergeGeneratedDozentenblatt(
          existingItem,
          generatedPerson,
          master,
        );
        const after = stableStringify(result.item);

        skippedDuplicateCount += result.skippedDuplicateCount;
        lehrveranstaltungenCount += result.lehrveranstaltungenCount;

        if (!existingItem) {
          createdCount += 1;
          await saveGeneratedDozentenblatt(result.item);
          existingByPerson.set(generatedPerson.key, result.item);
          continue;
        }

        if (before !== after) {
          updatedCount += 1;
          await saveGeneratedDozentenblatt(result.item);
          existingByPerson.set(generatedPerson.key, result.item);
        }
      }

      console.log('[DOZENTENBLATTER][GENERATE-FROM-ZUARBEIT][RESULT]', {
        masterDozentenLoadedCount: masterItems.length,
        masterDataMatchedCount,
        masterDataMissingCount,
        missingMasterNames: missingMasterNames.slice(0, 10),
        createdCount,
        updatedCount,
      });

      return res.json({
        ok: true,
        createdCount,
        updatedCount,
        skippedDuplicateCount,
        dozentenCount: generatedEntries.length,
        lehrveranstaltungenCount,
        masterDozentenLoadedCount: masterItems.length,
        masterDataMatchedCount,
        masterDataMissingCount,
        missingMasterNames: missingMasterNames.slice(0, 10),
      });
    } catch (err) {
      console.error('[DOZENTENBLATTER][GENERATE-FROM-ZUARBEIT]', {
        error: err,
      });
      return res.status(502).json(
        buildBackendError(
          err,
          'Dozentenblätter konnten nicht aus Zuarbeitsblättern generiert werden',
        ),
      );
    }
  },
);

app.get('/api/dozenten-source', async (req, res) => {
  try {
    const items = await loadDozentenSourceList();
    return res.json(items);
  } catch (err) {
    const status = err?.status === 404 ? 404 : err?.status === 503 ? 503 : 502;
    console.error('[GITLAB][DOZENTEN-SOURCE][GET]', {
      filePath: GITLAB_DOZENTEN_SOURCE_FILE_PATH,
      error: err,
    });
    return res
      .status(status)
      .json(buildBackendError(err, 'Dozentenquelle laden fehlgeschlagen'));
  }
});

app.get('/api/modules', async (req, res) => {
  try {
    const modules = await loadModulesFromGitLab();
    return res.json(stripPreservedNewFormat(modules));
  } catch (err) {
    const status = err?.status === 503 ? 503 : 502;
    console.error('[GITLAB][MODULES][GET]', {
      filePath: GITLAB_MODULES_FILE_PATH,
      error: err,
    });
    return res
      .status(status)
      .json(buildBackendError(err, 'Module aus GitLab laden fehlgeschlagen'));
  }
});

app.put('/api/modules', requireAuth, async (req, res) => {
  if (!Array.isArray(req.body)) {
    return res.status(400).json({
      error: 'Ungueltige Moduldaten',
      detail: 'Request-Body muss ein JSON-Array sein',
    });
  }

  const allowEmpty =
    req.query.allowEmpty === 'true' ||
    req.headers['x-allow-empty-modules'] === 'true';
  const allowShrink =
    req.query.allowShrink === 'true' ||
    req.headers['x-allow-module-shrink'] === 'true';

  if (req.body.length === 0 && !allowEmpty) {
    return res.status(400).json({
      error: 'Leere Modulliste blockiert',
      detail:
        'Das Speichern einer leeren Modulliste ist standardmaessig gesperrt. Setze allowEmpty=true nur fuer absichtliches Leeren.',
    });
  }

  let existingModules = [];
  try {
    existingModules = await loadModulesFromGitLab(true);
  } catch (err) {
    if (err?.status !== 404) {
      console.error('[GITLAB][MODULES][PRECHECK]', { error: err });
      return res
        .status(502)
        .json(
          buildBackendError(
            err,
            'Bestehende Module aus GitLab konnten nicht geprueft werden',
          ),
        );
    }
  }

  if (
    existingModules.length >= SUSPICIOUS_MODULE_COUNT_THRESHOLD &&
    req.body.length > 0 &&
    req.body.length < existingModules.length &&
    !allowShrink
  ) {
    return res.status(409).json({
      error: 'Verdaechtige Teilmenge blockiert',
      detail: `Die Anfrage enthaelt nur ${req.body.length} statt aktuell ${existingModules.length} Modulen. Wiederhole den Speichervorgang nur bewusst mit allowShrink=true.`,
    });
  }

  try {
    const freshModules = await saveModulesToGitLab(req.body, existingModules);
    return res.json({
      ok: true,
      message: 'Module erfolgreich in GitLab gespeichert',
      count: freshModules.length,
      filePath: GITLAB_MODULES_FILE_PATH,
      modules: stripPreservedNewFormat(freshModules),
    });
  } catch (err) {
    clearModulesCache();
    console.error('[GITLAB][MODULES][PUT]', {
      filePath: GITLAB_MODULES_FILE_PATH,
      count: req.body.length,
      error: err,
    });
    return res
      .status(502)
      .json(
        buildBackendError(err, 'Module in GitLab speichern fehlgeschlagen'),
      );
  }
});

app.post('/api/modules', requireAuth, async (req, res) => {
  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
    return res.status(400).json({
      error: 'Ungueltige Moduldaten',
      detail:
        'Request-Body muss ein einzelnes Modulobjekt im internen Format sein',
    });
  }

  const nextModuleNumber = normalizeModuleNumber(req.body.Modulnummer);
  if (!nextModuleNumber) {
    return res.status(400).json({
      error: 'Modulnummer fehlt',
      detail: 'Zum Anlegen eines Moduls wird Modulnummer benoetigt',
    });
  }

  let existingModules = [];
  try {
    existingModules = await loadModulesFromGitLab(true);
  } catch (err) {
    if (err?.status !== 404) {
      console.error('[GITLAB][MODULES][POST-PRECHECK]', { error: err });
      return res
        .status(502)
        .json(
          buildBackendError(
            err,
            'Bestehende Module aus GitLab konnten nicht geladen werden',
          ),
        );
    }
  }

  const exists = existingModules.some(
    module => normalizeModuleNumber(module?.Modulnummer) === nextModuleNumber,
  );
  if (exists) {
    return res.status(409).json({
      error: 'Modul existiert bereits',
      detail: `Modul ${nextModuleNumber} ist bereits in ${GITLAB_MODULES_FILE_PATH} vorhanden`,
    });
  }

  try {
    const freshModules = await saveModulesToGitLab(
      [...existingModules, req.body],
      existingModules,
    );
    const createdModule = freshModules.find(
      module => normalizeModuleNumber(module?.Modulnummer) === nextModuleNumber,
    );
    return res.status(201).json({
      ok: true,
      message: 'Modul erfolgreich in GitLab angelegt',
      count: freshModules.length,
      filePath: GITLAB_MODULES_FILE_PATH,
      module: stripPreservedNewFormat(createdModule ?? req.body),
    });
  } catch (err) {
    clearModulesCache();
    console.error('[GITLAB][MODULES][POST]', {
      filePath: GITLAB_MODULES_FILE_PATH,
      modulnummer: nextModuleNumber,
      error: err,
    });
    return res
      .status(502)
      .json(buildBackendError(err, 'Modul in GitLab anlegen fehlgeschlagen'));
  }
});

async function deleteModuleByNumber(req, res, modulnummerInput) {
  const modulnummer = normalizeModuleNumber(modulnummerInput);
  if (!modulnummer) {
    return res.status(400).json({
      error: 'Modulnummer fehlt',
      detail: 'Zum Loeschen eines Moduls wird Modulnummer benoetigt',
    });
  }

  try {
    const existingModules = await loadModulesFromGitLab(true);
    const remainingModules = existingModules.filter(
      module => normalizeModuleNumber(module?.Modulnummer) !== modulnummer,
    );

    if (remainingModules.length === existingModules.length) {
      return res.status(404).json({
        error: 'Modul nicht gefunden',
        detail: `Modul ${modulnummer} wurde in ${GITLAB_MODULES_FILE_PATH} nicht gefunden`,
      });
    }

    const freshModules = await saveModulesToGitLab(
      remainingModules,
      existingModules,
    );
    return res.json({
      ok: true,
      message: 'Modul erfolgreich aus GitLab geloescht',
      deletedModulnummer: modulnummer,
      count: freshModules.length,
      filePath: GITLAB_MODULES_FILE_PATH,
      modules: stripPreservedNewFormat(freshModules),
    });
  } catch (err) {
    clearModulesCache();
    const status = err?.status === 404 ? 404 : 502;
    console.error('[GITLAB][MODULES][DELETE]', {
      filePath: GITLAB_MODULES_FILE_PATH,
      modulnummer,
      error: err,
    });
    return res
      .status(status)
      .json(buildBackendError(err, 'Modul aus GitLab loeschen fehlgeschlagen'));
  }
}

app.delete('/api/modules', requireAuth, async (req, res) => {
  return deleteModuleByNumber(
    req,
    res,
    req.query.Modulnummer ??
      req.query.modulnummer ??
      req.body?.Modulnummer ??
      req.body?.modulnummer,
  );
});

app.delete('/api/modules/:modulnummer', requireAuth, async (req, res) => {
  return deleteModuleByNumber(req, res, req.params.modulnummer);
});

//downloads zip of zuarbeitsblaetter
app.post('/generate-zuarbeitsblaetter-docx', requireAuth, async (req, res) => {
  try {
    const scriptPath = path.join(
      __dirname,
      'scripts',
      'generate_zuarbeitsblaetter_docx.py',
    );

    const pythonPath = path.join(__dirname, '.venv', 'bin', 'python');

    const tempRoot = await createExportTempRoot('jsonforms-export-docx-');
    attachExportCleanup(res, tempRoot);
    const inputDir = path.join(tempRoot, 'input');
    const outputDir = path.join(tempRoot, 'output');

    fs.mkdirSync(inputDir, { recursive: true });
    fs.mkdirSync(outputDir, { recursive: true });

    const items = await loadZuarbeitList();

    console.log('[DOCX] items from GitLab:', items.length);

    for (const item of items) {
      const id = item?.id;
      if (!id) continue;

      const fileName = `${String(id).replace(/[^a-zA-Z0-9_.-]/g, '_')}.json`;
      const filePath = path.join(inputDir, fileName);

      fs.writeFileSync(filePath, JSON.stringify(item, null, 2), 'utf8');
    }

    console.log('[DOCX] input files:', fs.readdirSync(inputDir));

    const python = spawn(pythonPath, [scriptPath, inputDir, outputDir], {
      cwd: __dirname,
    });

    let stdout = '';
    let stderr = '';

    python.stdout.on('data', data => {
      stdout += data.toString();
    });

    python.stderr.on('data', data => {
      stderr += data.toString();
    });

    python.on('close', code => {
      console.log('[DOCX] python stdout:', stdout);
      console.log('[DOCX] python stderr:', stderr);

      if (code !== 0) {
        return res.status(500).json({
          error: 'DOCX generation failed',
          detail: stderr || stdout,
        });
      }

      const docxFiles = fs.existsSync(outputDir)
        ? fs.readdirSync(outputDir).filter(name => name.endsWith('.docx'))
        : [];

      console.log('[DOCX] output files:', docxFiles);

      if (!docxFiles.length) {
        return res.status(500).json({
          error: 'DOCX generation failed',
          detail: 'No DOCX files were generated',
          stdout,
          stderr,
        });
      }

      res.setHeader(
        'Content-Disposition',
        'attachment; filename="zuarbeitsblaetter_docx.zip"',
      );
      res.setHeader('Content-Type', 'application/zip');

      const archive = new archiver.ZipArchive({
        zlib: { level: 9 },
      });

      archive.on('error', err => {
        console.error('[DOCX ZIP ERROR]', err);
        if (!res.headersSent) {
          res.status(500).json({ error: 'ZIP creation failed' });
        } else {
          res.end();
        }
      });

      archive.pipe(res);

      for (const fileName of docxFiles) {
        archive.file(path.join(outputDir, fileName), {
          name: fileName,
        });
      }

      archive.finalize();
    });
  } catch (err) {
    console.error('[DOCX ROUTE ERROR]', err);
    return res.status(500).json({
      error: 'DOCX export failed',
      detail: err instanceof Error ? err.message : String(err),
    });
  }
});
//downloads zip of pdf 

app.post('/generate-zuarbeitsblaetter-pdf', requireAuth, async (req, res) => {
  try {
    const scriptPath = path.join(
      __dirname,
      'scripts',
      'generate_zuarbeitsblaetter_docx.py',
    );

    const pythonPath = path.join(__dirname, '.venv', 'bin', 'python');

    const tempRoot = await createExportTempRoot('jsonforms-export-pdf-');
    attachExportCleanup(res, tempRoot);
    const inputDir = path.join(tempRoot, 'input');
    const docxDir = path.join(tempRoot, 'docx');
    const pdfDir = path.join(tempRoot, 'pdf');
    const libreOfficePath =
      process.env.LIBREOFFICE_PATH ||
      (fs.existsSync('/opt/homebrew/bin/soffice')
        ? '/opt/homebrew/bin/soffice'
        : fs.existsSync('/Applications/LibreOffice.app/Contents/MacOS/soffice')
          ? '/Applications/LibreOffice.app/Contents/MacOS/soffice'
          : 'libreoffice');

    fs.mkdirSync(inputDir, { recursive: true });
    fs.mkdirSync(docxDir, { recursive: true });
    fs.mkdirSync(pdfDir, { recursive: true });

    const items = await loadZuarbeitList();

    for (const item of items) {
      const id = item?.id;
      if (!id) continue;

      const fileName = `${String(id).replace(/[^a-zA-Z0-9_.-]/g, '_')}.json`;
      const filePath = path.join(inputDir, fileName);

      fs.writeFileSync(filePath, JSON.stringify(item, null, 2), 'utf8');
    }

    const python = spawn(pythonPath, [scriptPath, inputDir, docxDir], {
      cwd: __dirname,
    });

    let stdout = '';
    let stderr = '';
    let pythonErrored = false;

    python.stdout.on('data', data => {
      stdout += data.toString();
    });

    python.stderr.on('data', data => {
      stderr += data.toString();
    });

    python.on('error', err => {
      pythonErrored = true;
      return res.status(500).json({
        error: 'DOCX generation failed',
        detail: err instanceof Error ? err.message : String(err),
      });
    });

    python.on('close', code => {
      if (pythonErrored) return;

      if (code !== 0) {
        return res.status(500).json({
          error: 'DOCX generation failed',
          detail: stderr || stdout,
        });
      }

      const docxFiles = fs.existsSync(docxDir)
        ? fs.readdirSync(docxDir).filter(name => name.endsWith('.docx'))
        : [];

      if (!docxFiles.length) {
        return res.status(500).json({
          error: 'DOCX generation failed',
          detail: 'No DOCX files were generated',
          stdout,
          stderr,
        });
      }

      const libreoffice = spawn(
        libreOfficePath,
        [
          '--headless',
          '--convert-to',
          'pdf',
          '--outdir',
          pdfDir,
          ...docxFiles.map(file => path.join(docxDir, file)),
        ],
        { cwd: __dirname },
      );

      let loStdout = '';
      let loStderr = '';
      let libreOfficeErrored = false;

      libreoffice.stdout.on('data', data => {
        loStdout += data.toString();
      });

      libreoffice.stderr.on('data', data => {
        loStderr += data.toString();
      });

      libreoffice.on('error', err => {
        libreOfficeErrored = true;
        return res.status(500).json({
          error: 'LibreOffice failed',
          detail: err instanceof Error ? err.message : String(err),
        });
      });

      libreoffice.on('close', loCode => {
        if (libreOfficeErrored) return;

        if (loCode !== 0) {
          return res.status(500).json({
            error: 'LibreOffice failed',
            detail: loStderr || loStdout,
          });
        }

        const pdfFiles = fs.existsSync(pdfDir)
          ? fs.readdirSync(pdfDir).filter(name => name.endsWith('.pdf'))
          : [];

        if (!pdfFiles.length) {
          return res.status(500).json({
            error: 'PDF conversion failed',
            detail: 'No PDF files were generated',
            stdout: loStdout,
            stderr: loStderr,
          });
        }

        res.setHeader(
          'Content-Disposition',
          'attachment; filename="zuarbeitsblaetter_pdf.zip"',
        );
        res.setHeader('Content-Type', 'application/zip');

        const archive = new archiver.ZipArchive({
          zlib: { level: 9 },
        });

        archive.on('error', err => {
          console.error('[PDF ZIP ERROR]', err);
          if (!res.headersSent) {
            res.status(500).json({
              error: 'ZIP creation failed',
              detail: err instanceof Error ? err.message : String(err),
            });
          } else {
            res.end();
          }
        });

        archive.pipe(res);

        for (const fileName of pdfFiles) {
          archive.file(path.join(pdfDir, fileName), {
            name: fileName,
          });
        }

        archive.finalize();
      });
    });
  } catch (err) {
    console.error('[PDF ROUTE ERROR]', err);
    return res.status(500).json({
      error: 'PDF export failed',
      detail: err instanceof Error ? err.message : String(err),
    });
  }
});

//downloads zip of dozentenblätter docx
app.post('/generate-dozentenblaetter-docx', requireAuth, async (req, res) => {
  const scriptPath = path.join(
    __dirname,
    'scripts',
    'generate_dozentenblaetter_docx.py',
  );

  let tmpRoot;

  try {
    tmpRoot = await createExportTempRoot('jsonforms-export-dozenten-docx-');
    attachExportCleanup(res, tmpRoot);
    const inputDir = path.join(tmpRoot, 'input');
    const outputDir = path.join(tmpRoot, 'output');

    fs.mkdirSync(inputDir, { recursive: true });
    fs.mkdirSync(outputDir, { recursive: true });

    const items = await loadDozentenblatterList();

    for (const item of items) {
      const id = String(item?.id || randomUUID()).trim();
      fs.writeFileSync(
        path.join(inputDir, `${id}.json`),
        JSON.stringify(item, null, 2),
        'utf8',
      );
    }

    const pythonPath = path.join(__dirname, '.venv', 'bin', 'python');
    const python = spawn(pythonPath, [scriptPath, inputDir, outputDir], {
      cwd: __dirname,
    });

    let stdout = '';
    let stderr = '';

    python.stdout.on('data', data => {
      stdout += data.toString();
    });

    python.stderr.on('data', data => {
      stderr += data.toString();
    });

    python.on('close', code => {
      if (code !== 0) {
        return res.status(500).json({
          error: 'DOCX generation failed',
          detail: stderr || stdout,
        });
      }

      const docxFiles = fs
        .readdirSync(outputDir)
        .filter(name => name.endsWith('.docx'));

      if (!docxFiles.length) {
        return res.status(500).json({
          error: 'DOCX generation failed',
          detail: 'No DOCX files were generated',
        });
      }

      res.setHeader(
        'Content-Disposition',
        'attachment; filename="dozentenblaetter_docx.zip"',
      );
      res.setHeader('Content-Type', 'application/zip');

      const archive = new archiver.ZipArchive({ zlib: { level: 9 } });

      archive.on('error', err => {
        console.error('[DOZENTENBLATT DOCX ZIP ERROR]', err);
        if (!res.headersSent) {
          res.status(500).json({
            error: 'ZIP creation failed',
            detail: err instanceof Error ? err.message : String(err),
          });
        } else {
          res.end();
        }
      });

      archive.pipe(res);

      for (const fileName of docxFiles) {
        archive.file(path.join(outputDir, fileName), { name: fileName });
      }

      archive.finalize();
    });
  } catch (err) {
    console.error('[DOZENTENBLATT DOCX EXPORT ERROR]', err);
    return res.status(500).json({
      error: 'DOCX export failed',
      detail: err instanceof Error ? err.message : String(err),
    });
  }
});

app.post('/generate-dozentenblaetter-pdf', requireAuth, async (req, res) => {
  const scriptPath = path.join(
    __dirname,
    'scripts',
    'generate_dozentenblaetter_docx.py',
  );

  const libreOfficePath =
    process.env.LIBREOFFICE_PATH ||
    (fs.existsSync('/opt/homebrew/bin/soffice')
      ? '/opt/homebrew/bin/soffice'
      : fs.existsSync('/Applications/LibreOffice.app/Contents/MacOS/soffice')
        ? '/Applications/LibreOffice.app/Contents/MacOS/soffice'
        : 'libreoffice');
  let tmpRoot;

  try {
    tmpRoot = await createExportTempRoot('jsonforms-export-dozenten-pdf-');
    attachExportCleanup(res, tmpRoot);
    const inputDir = path.join(tmpRoot, 'input');
    const docxDir = path.join(tmpRoot, 'docx');
    const pdfDir = path.join(tmpRoot, 'pdf');

    fs.mkdirSync(inputDir, { recursive: true });
    fs.mkdirSync(docxDir, { recursive: true });
    fs.mkdirSync(pdfDir, { recursive: true });

    const items = await loadDozentenblatterList();

    for (const item of items) {
      const id = String(item?.id || randomUUID()).trim();
      fs.writeFileSync(
        path.join(inputDir, `${id}.json`),
        JSON.stringify(item, null, 2),
        'utf8',
      );
    }

    const pythonPath = path.join(__dirname, '.venv', 'bin', 'python');
    const python = spawn(pythonPath, [scriptPath, inputDir, docxDir], {
      cwd: __dirname,
    });

    let stdout = '';
    let stderr = '';
    let pythonErrored = false;

    python.stdout.on('data', data => {
      stdout += data.toString();
    });

    python.stderr.on('data', data => {
      stderr += data.toString();
    });

    python.on('error', err => {
      pythonErrored = true;
      return res.status(500).json({
        error: 'DOCX generation failed',
        detail: err instanceof Error ? err.message : String(err),
      });
    });

    python.on('close', code => {
      if (pythonErrored) return;

      if (code !== 0) {
        return res.status(500).json({
          error: 'DOCX generation failed',
          detail: stderr || stdout,
        });
      }

      const docxFiles = fs.existsSync(docxDir)
        ? fs.readdirSync(docxDir).filter(name => name.endsWith('.docx'))
        : [];

      if (!docxFiles.length) {
        return res.status(500).json({
          error: 'DOCX generation failed',
          detail: 'No DOCX files were generated',
        });
      }

      const libreoffice = spawn(
        libreOfficePath,
        [
          '--headless',
          '--convert-to',
          'pdf',
          '--outdir',
          pdfDir,
          ...docxFiles.map(file => path.join(docxDir, file)),
        ],
        { cwd: __dirname },
      );

      let loStdout = '';
      let loStderr = '';
      let libreOfficeErrored = false;

      libreoffice.stdout.on('data', data => {
        loStdout += data.toString();
      });

      libreoffice.stderr.on('data', data => {
        loStderr += data.toString();
      });

      libreoffice.on('error', err => {
        libreOfficeErrored = true;
        return res.status(500).json({
          error: 'LibreOffice failed',
          detail: err instanceof Error ? err.message : String(err),
        });
      });

      libreoffice.on('close', loCode => {
        if (libreOfficeErrored) return;

        if (loCode !== 0) {
          return res.status(500).json({
            error: 'LibreOffice failed',
            detail: loStderr || loStdout,
          });
        }

        const pdfFiles = fs.existsSync(pdfDir)
          ? fs.readdirSync(pdfDir).filter(name => name.endsWith('.pdf'))
          : [];

        if (!pdfFiles.length) {
          return res.status(500).json({
            error: 'PDF conversion failed',
            detail: 'No PDF files were generated',
          });
        }

        res.setHeader(
          'Content-Disposition',
          'attachment; filename="dozentenblaetter_pdf.zip"',
        );
        res.setHeader('Content-Type', 'application/zip');

        const archive = new archiver.ZipArchive({ zlib: { level: 9 } });

        archive.on('error', err => {
          console.error('[DOZENTENBLATT PDF ZIP ERROR]', err);
          if (!res.headersSent) {
            res.status(500).json({
              error: 'ZIP creation failed',
              detail: err instanceof Error ? err.message : String(err),
            });
          } else {
            res.end();
          }
        });

        archive.pipe(res);

        for (const fileName of pdfFiles) {
          archive.file(path.join(pdfDir, fileName), { name: fileName });
        }

        archive.finalize();
      });
    });
  } catch (err) {
    console.error('[DOZENTENBLATT PDF EXPORT ERROR]', err);
    return res.status(500).json({
      error: 'PDF export failed',
      detail: err instanceof Error ? err.message : String(err),
    });
  }
});

// --- Diagnostics: zeigt, wohin geschrieben wird (hilft beim Container-Debug) ---
app.get('/__health', (req, res) => {
  res.json({
    ok: true,
    dataRoot: DATA_ROOT,
    zuarbeitDir: ZUARBEIT_DIR,
    dozentenDir: DOZENTEN_DIR,
    cwd: process.cwd(),
  });
});

const DIST_DIR = path.join(__dirname, 'dist');
const FRONTEND_INDEX = path.join(DIST_DIR, 'index.html');
if (fs.existsSync(FRONTEND_INDEX)) {
  app.use(express.static(DIST_DIR));
  app.get(/.*/, (req, res, next) => {
    const backendPrefixes = [
      '/api',
      '/Zuarbeit',
      '/Dozenten',
      '/Dozentenblätter',
      '/generate-zuarbeitsblaetter-docx',
      '/generate-dozentenblaetter-from-zuarbeit',
      '/generate-dozentenblaetter-docx',
      '/generate-dozentenblaetter-pdf',
      '/login',
      '/__health',
    ];
    if (
      backendPrefixes.some(
        prefix => req.path === prefix || req.path.startsWith(`${prefix}/`),
      )
    ) {
      return next();
    }
    return res.sendFile(FRONTEND_INDEX);
  });
}

// --- Global Error Handler (hilft bei "ERR_EMPTY_RESPONSE") ---
app.use((err, req, res, next) => {
  console.error('[UNHANDLED ERROR]', err);
  res.status(500).json({ error: 'Internal Server Error', detail: String(err) });
});

const PORT = 5050;
// Explizit an 0.0.0.0 binden (Container/Port-Mapping)
app.listen(PORT, '0.0.0.0', () => {
  console.log('🚀 File-API mit Rollen läuft auf 0.0.0.0:' + PORT);
  console.log('   Health: http://localhost:' + PORT + '/__health');
});

module.exports = { loadZuarbeitList };
