const PRESERVED_NEW_FORMAT_KEY = '__newModuleFormatPreserved';

const BASIC_NEW_KEYS = new Set([
  'Modulnummer',
  'Modul',
  'Fakultät',
  'Niveau',
  'Dauer',
  'Turnus',
  'Workload',
  'Modulverantwortliche',
  'Lehrveranstaltungen',
  'Sprache(n)',
  'Verwendbarkeit',
]);

const BASIC_OLD_KEYS = new Set([
  'Modulnummer',
  'Modulbezeichnung',
  'Fakultät',
  'Niveau',
  'Dauer',
  'Turnus',
  'Workload',
  'Modulverantwortliche',
  'Lehrveranstaltungen',
  'CharakterLehrveranstaltung',
  'Verwendbarkeit',
]);

const EXTRA_OLD_TO_NEW = {
  ECTS: 'ECTS-Leistungspunkte',
  Hinweise: 'Hinweise',
  Lehrinhalte: 'Lehrinhalte/Gliederung',
  Qualifikationsziele: 'Qualifikationsziele',
  Prüfungsleistungen: 'Prüfungsleistung(en)',
  Prüfungsvorleistungen: 'Prüfungsvorleistung(en)',
  Literaturhinweise: 'Literaturhinweise',
  Zulassungsvoraussetzung: 'Zulassungsvoraussetzung',
  EmpfohleneVoraussetzungen: 'Empfohlene Voraussetzungen',
  Selbststudienzeit: 'Selbststudienzeit',
  Medienform: 'Medienform',
  LehrUndLernformen: 'Lehr- und Lernformen',
};

const EXTRA_NEW_TO_OLD = Object.fromEntries(
  Object.entries(EXTRA_OLD_TO_NEW).map(([oldKey, newKey]) => [newKey, oldKey])
);

const EXTRA_OLD_KEYS = new Set(Object.keys(EXTRA_OLD_TO_NEW));
const EXTRA_NEW_KEYS = new Set(Object.keys(EXTRA_NEW_TO_OLD));
const MAPPED_OLD_KEYS = new Set([...BASIC_OLD_KEYS, ...EXTRA_OLD_KEYS]);
const MAPPED_NEW_KEYS = new Set([...BASIC_NEW_KEYS, ...EXTRA_NEW_KEYS]);

const NEW_FORMAT_DEFAULTS = {
  'Aktuelle Lehrressourcen': ['keine'],
  'Empfohlene Voraussetzungen': [],
  Hinweise: ['Keine Angabe'],
  'Link zu Kurs/Lernressourcen im OPAL/Moodle/etc.': [],
  Medienform: ['keine Angabe'],
  'Prüfungsvorleistung(en)': ['Keine'],
  Zulassungsvoraussetzung: ['Keine'],
};

const ACADEMIC_TITLE_TOKENS = new Set([
  'prof',
  'dr',
  'rer',
  'nat',
  'habil',
  'ing',
  'dipl',
  'med',
  'pd',
  'dipl.-ing',
  'm.sc',
  'm.a',
  'b.sc',
  'b.a',
]);

function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function hasOwn(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj ?? {}, key);
}

function clone(value) {
  if (Array.isArray(value)) return value.map((item) => clone(item));
  if (isPlainObject(value)) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, clone(item)]));
  }
  return value;
}

function isBlank(value) {
  return value == null || String(value).trim() === '';
}

function normalizeString(value) {
  if (typeof value === 'string') return value.trim();
  if (value == null) return '';
  return String(value).trim();
}

function compactStringArray(value) {
  const input = Array.isArray(value) ? value : [value];
  return input
    .filter((item) => item != null)
    .map((item) => normalizeString(item))
    .filter(Boolean);
}

function toFirstString(value) {
  return compactStringArray(value)[0] ?? '';
}

function toNumber(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  const text = normalizeString(value);
  if (!text) return null;
  const match = text.match(/-?\d+(?:[.,]\d+)?/);
  if (!match) return null;
  const parsed = Number(match[0].replace(',', '.'));
  return Number.isFinite(parsed) ? parsed : null;
}

function formatNumber(value) {
  const number = toNumber(value);
  if (number === null) return null;
  return Number.isInteger(number) ? String(number) : String(number);
}

function normalizeTitleToken(value) {
  return normalizeString(value).replace(/\.+$/g, '').toLowerCase();
}

function formatTitleToken(value) {
  const token = normalizeString(value);
  if (!token) return '';
  if (token.endsWith('.')) return token;
  if (normalizeTitleToken(token) === 'pd') return token;
  return `${token}.`;
}

function isOldModuleFormat(module) {
  if (!isPlainObject(module)) return false;

  return (
    typeof module.Modulbezeichnung === 'string' ||
    (isPlainObject(module.Lehrveranstaltungen) &&
      (hasOwn(module.Lehrveranstaltungen, 'SWS_V') ||
        hasOwn(module.Lehrveranstaltungen, 'SWS_S') ||
        hasOwn(module.Lehrveranstaltungen, 'SWS_P') ||
        hasOwn(module.Lehrveranstaltungen, 'SWS_gesamt'))) ||
    isPlainObject(module.Modulverantwortliche) ||
    isPlainObject(module.CharakterLehrveranstaltung) ||
    !isNewModuleFormat(module)
  );
}

function isNewModuleFormat(module) {
  if (!isPlainObject(module)) return false;

  return (
    Array.isArray(module.Modulnummer) ||
    Array.isArray(module.Modul) ||
    Array.isArray(module.Lehrveranstaltungen) ||
    Array.isArray(module['Sprache(n)']) ||
    hasOwn(module, 'ECTS-Leistungspunkte') ||
    hasOwn(module, 'Prüfungsleistung(en)') ||
    hasOwn(module, 'Lehrinhalte/Gliederung')
  );
}

function getPreservedArray(module, newKey) {
  const preserved = isPlainObject(module?.[PRESERVED_NEW_FORMAT_KEY])
    ? module[PRESERVED_NEW_FORMAT_KEY]
    : {};
  return Array.isArray(preserved[newKey]) ? preserved[newKey] : [];
}

function withPreservedTail(module, newKey, primaryValue) {
  const primary = compactStringArray(primaryValue);
  const preserved = getPreservedArray(module, newKey);
  if (primary.length === 0) return preserved.map((item) => clone(item));

  const [firstPrimary, ...restPrimary] = primary;
  const tail = preserved.slice(1).filter((item) => normalizeString(item) !== firstPrimary);
  return [firstPrimary, ...restPrimary, ...tail].filter((item) => !isBlank(item));
}

function setArrayField(target, module, newKey, value) {
  const next = withPreservedTail(module, newKey, value);
  if (next.length > 0 || hasOwn(module, newKey) || getPreservedArray(module, newKey).length > 0) {
    target[newKey] = next;
  }
}

function parseResponsiblePerson(value) {
  const entries = compactStringArray(value);
  const emailEntry = entries.find((entry) => entry.includes('@')) ?? '';
  const email = emailEntry.match(/[^\s<>()]+@[^\s<>()]+/)?.[0] ?? '';
  const fullName = entries.find((entry) => !entry.includes('@')) ??
    emailEntry
      .replace(email, '')
      .replace(/E-?Mail\s*:?/i, '')
      .replace(/[<>()]/g, '')
      .trim();
  const result = {};

  if (fullName) {
    const parts = fullName.split(/\s+/).filter(Boolean);
    const titleParts = [];

    while (parts.length > 0 && ACADEMIC_TITLE_TOKENS.has(normalizeTitleToken(parts[0]))) {
      const token = parts.shift();
      titleParts.push(formatTitleToken(token));
    }

    const hasUncertainNameParts =
      parts.length < 2 ||
      parts.some((part) => /[()[\]{}]/.test(part));

    if (hasUncertainNameParts) {
      result.Anrede = '';
      result.Vorname = '';
      result.Nachname = fullName;
    } else {
      result.Anrede = titleParts.join(' ');
      result.Vorname = parts.shift();
      result.Nachname = parts.join(' ');
    }
  }

  if (email) result.Email = email;
  return result;
}

function responsiblePersonToArray(value) {
  if (Array.isArray(value) || typeof value === 'string') return compactStringArray(value);
  if (!isPlainObject(value)) return [];

  const name = [
    value.Anrede,
    value.Vorname,
    value.Nachname,
  ]
    .map(normalizeString)
    .filter(Boolean)
    .join(' ');
  const email = normalizeString(value.Email ?? value.email ?? value['E-Mail']);
  return [name, email].filter(Boolean);
}

function parseLehrveranstaltungen(value) {
  if (isPlainObject(value)) {
    const swsV = toNumber(value.SWS_V) ?? 0;
    const swsS = toNumber(value.SWS_S) ?? 0;
    const swsP = toNumber(value.SWS_P) ?? 0;
    const total = toNumber(value.SWS_gesamt) ?? swsV + swsS + swsP;
    return {
      ...clone(value),
      SWS_V: swsV,
      SWS_S: swsS,
      SWS_P: swsP,
      SWS_gesamt: total,
    };
  }

  const text = compactStringArray(value).join(' | ');
  const readLabeledValue = (label) => {
    const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const match = text.match(new RegExp(`(-?\\d+(?:[.,]\\d+)?)\\s*SWS\\s+${escaped}`, 'i'));
    return match ? toNumber(match[1]) : null;
  };

  const swsV = readLabeledValue('Vorlesung') ?? 0;
  const swsS = readLabeledValue('Übung') ?? readLabeledValue('Uebung') ?? readLabeledValue('Seminar') ?? 0;
  const swsP = readLabeledValue('Praktikum') ?? 0;
  const totalMatch = text.match(/(-?\d+(?:[.,]\d+)?)\s*SWS/i);
  const swsGesamt = totalMatch ? toNumber(totalMatch[1]) ?? swsV + swsS + swsP : swsV + swsS + swsP;

  return {
    SWS_V: swsV,
    SWS_S: swsS,
    SWS_P: swsP,
    SWS_gesamt: swsGesamt,
  };
}

function lehrveranstaltungenToArray(value) {
  if (Array.isArray(value) || typeof value === 'string') return compactStringArray(value);
  if (!isPlainObject(value)) return [];

  const swsV = toNumber(value.SWS_V) ?? 0;
  const swsS = toNumber(value.SWS_S) ?? 0;
  const swsP = toNumber(value.SWS_P) ?? 0;
  const total = toNumber(value.SWS_gesamt) ?? swsV + swsS + swsP;

  const parts = [
    swsV > 0 ? `${swsV.toFixed(2)} SWS Vorlesung` : '',
    swsS > 0 ? `${swsS.toFixed(2)} SWS Übung` : '',
    swsP > 0 ? `${swsP.toFixed(2)} SWS Praktikum` : '',
  ].filter(Boolean);

  return parts.length > 0
    ? [`${total.toFixed(2)} SWS (${parts.join(' | ')})`]
    : [`${total.toFixed(2)} SWS`];
}

function selectLanguage(value) {
  const entries = compactStringArray(value);
  return entries.find((entry) => !/^in\s+"/i.test(entry)) ?? entries[0] ?? '';
}

function languageToArray(value) {
  if (Array.isArray(value) || typeof value === 'string') return compactStringArray(value);
  if (!isPlainObject(value)) return [];
  return compactStringArray(value.Sprache ?? value.Sprachen ?? value.language);
}

function verwendbarkeitToArray(value) {
  if (Array.isArray(value)) return compactStringArray(value);
  if (typeof value === 'string') {
    const lines = value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    return lines.length > 0 ? lines : compactStringArray(value);
  }
  if (isPlainObject(value)) return compactStringArray(Object.values(value));
  return compactStringArray(value);
}

function mapExtraNewFieldsToOld(module, oldModule) {
  for (const [newKey, oldKey] of Object.entries(EXTRA_NEW_TO_OLD)) {
    if (!hasOwn(module, newKey)) continue;
    oldModule[oldKey] = Array.isArray(module[newKey])
      ? clone(module[newKey])
      : compactStringArray(module[newKey]);
  }
}

function mapExtraOldFieldsToNew(module, newModule) {
  for (const [oldKey, newKey] of Object.entries(EXTRA_OLD_TO_NEW)) {
    if (!hasOwn(module, oldKey)) continue;
    newModule[newKey] = compactStringArray(module[oldKey]);
  }
}

function buildPreservedNewFormat(module) {
  const preserved = {};
  for (const key of BASIC_NEW_KEYS) {
    if (Array.isArray(module[key])) preserved[key] = clone(module[key]);
  }
  return preserved;
}

function normalizeOldModule(module) {
  const oldModule = clone(module);

  if (Array.isArray(oldModule.Modulnummer)) oldModule.Modulnummer = toFirstString(oldModule.Modulnummer);
  if (!oldModule.Modulbezeichnung && hasOwn(oldModule, 'Modul')) oldModule.Modulbezeichnung = toFirstString(oldModule.Modul);
  if (Array.isArray(oldModule.Fakultät)) oldModule.Fakultät = toFirstString(oldModule.Fakultät);
  if (Array.isArray(oldModule.Niveau)) oldModule.Niveau = toFirstString(oldModule.Niveau);
  if (Array.isArray(oldModule.Dauer)) oldModule.Dauer = toFirstString(oldModule.Dauer);
  if (Array.isArray(oldModule.Turnus)) oldModule.Turnus = toFirstString(oldModule.Turnus);
  if (Array.isArray(oldModule.Workload)) oldModule.Workload = toNumber(oldModule.Workload[0]) ?? toFirstString(oldModule.Workload);
  if (Array.isArray(oldModule.Modulverantwortliche)) oldModule.Modulverantwortliche = parseResponsiblePerson(oldModule.Modulverantwortliche);
  if (Array.isArray(oldModule.Lehrveranstaltungen)) oldModule.Lehrveranstaltungen = parseLehrveranstaltungen(oldModule.Lehrveranstaltungen);

  if (hasOwn(oldModule, 'Sprache(n)')) {
    oldModule.CharakterLehrveranstaltung = {
      ...(isPlainObject(oldModule.CharakterLehrveranstaltung) ? oldModule.CharakterLehrveranstaltung : {}),
      Sprache: selectLanguage(oldModule['Sprache(n)']),
    };
  }

  for (const [newKey, oldKey] of Object.entries(EXTRA_NEW_TO_OLD)) {
    if (newKey === oldKey || !hasOwn(oldModule, newKey) || hasOwn(oldModule, oldKey)) continue;
    oldModule[oldKey] = Array.isArray(oldModule[newKey])
      ? clone(oldModule[newKey])
      : compactStringArray(oldModule[newKey]);
  }
  delete oldModule[PRESERVED_NEW_FORMAT_KEY];
  return oldModule;
}

function newToOldModule(module) {
  if (!isPlainObject(module)) return module;

  const oldModule = {};
  for (const [key, value] of Object.entries(module)) {
    if (MAPPED_NEW_KEYS.has(key)) continue;
    oldModule[key] = clone(value);
  }

  oldModule[PRESERVED_NEW_FORMAT_KEY] = buildPreservedNewFormat(module);

  if (hasOwn(module, 'Modulnummer')) oldModule.Modulnummer = toFirstString(module.Modulnummer);
  if (hasOwn(module, 'Modul')) oldModule.Modulbezeichnung = toFirstString(module.Modul);
  if (hasOwn(module, 'Fakultät')) oldModule.Fakultät = toFirstString(module.Fakultät);
  if (hasOwn(module, 'Niveau')) oldModule.Niveau = toFirstString(module.Niveau);
  if (hasOwn(module, 'Dauer')) oldModule.Dauer = toFirstString(module.Dauer);
  if (hasOwn(module, 'Turnus')) oldModule.Turnus = toFirstString(module.Turnus);

  if (hasOwn(module, 'Workload')) {
    oldModule.Workload = toNumber(toFirstString(module.Workload)) ?? toFirstString(module.Workload);
  }

  if (hasOwn(module, 'Modulverantwortliche')) {
    oldModule.Modulverantwortliche = parseResponsiblePerson(module.Modulverantwortliche);
  }

  if (hasOwn(module, 'Lehrveranstaltungen')) {
    oldModule.Lehrveranstaltungen = parseLehrveranstaltungen(module.Lehrveranstaltungen);
  }

  if (hasOwn(module, 'Sprache(n)')) {
    oldModule.CharakterLehrveranstaltung = {
      ...(isPlainObject(oldModule.CharakterLehrveranstaltung) ? oldModule.CharakterLehrveranstaltung : {}),
      Sprache: selectLanguage(module['Sprache(n)']),
    };
  }

  if (hasOwn(module, 'Verwendbarkeit')) {
    oldModule.Verwendbarkeit = clone(module.Verwendbarkeit);
  }

  mapExtraNewFieldsToOld(module, oldModule);
  return oldModule;
}

function oldToNewModule(module) {
  if (!isPlainObject(module)) return module;

  const newModule = {};
  for (const [key, value] of Object.entries(module)) {
    if (key === PRESERVED_NEW_FORMAT_KEY || MAPPED_OLD_KEYS.has(key)) continue;
    newModule[key] = clone(value);
  }

  if (hasOwn(module, 'Modulnummer')) setArrayField(newModule, module, 'Modulnummer', module.Modulnummer);
  if (hasOwn(module, 'Modulbezeichnung')) setArrayField(newModule, module, 'Modul', module.Modulbezeichnung);
  if (hasOwn(module, 'Fakultät')) setArrayField(newModule, module, 'Fakultät', module.Fakultät);
  if (hasOwn(module, 'Niveau')) setArrayField(newModule, module, 'Niveau', module.Niveau);
  if (hasOwn(module, 'Dauer')) setArrayField(newModule, module, 'Dauer', module.Dauer);
  if (hasOwn(module, 'Turnus')) setArrayField(newModule, module, 'Turnus', module.Turnus);

  if (hasOwn(module, 'Workload')) {
    const workload = formatNumber(module.Workload);
    setArrayField(newModule, module, 'Workload', workload === null ? module.Workload : `${workload} Stunden`);
  }

  if (hasOwn(module, 'Modulverantwortliche')) {
    const responsible = responsiblePersonToArray(module.Modulverantwortliche);
    const preserved = getPreservedArray(module, 'Modulverantwortliche');
    const tail = preserved.slice(responsible.length).filter((item) => !responsible.includes(item));
    newModule.Modulverantwortliche = [...responsible, ...tail].filter((item) => !isBlank(item));
  }

  if (hasOwn(module, 'Lehrveranstaltungen')) {
    const lehrveranstaltungen = lehrveranstaltungenToArray(module.Lehrveranstaltungen);
    const preserved = getPreservedArray(module, 'Lehrveranstaltungen');
    const tail = preserved.slice(1).filter((item) => !lehrveranstaltungen.includes(item));
    newModule.Lehrveranstaltungen = [...lehrveranstaltungen, ...tail].filter((item) => !isBlank(item));
  }

  const languageValue = module.CharakterLehrveranstaltung?.Sprache ?? module.CharakterLehrveranstaltung?.Sprachen;
  if (languageValue != null || hasOwn(module, 'CharakterLehrveranstaltung')) {
    setArrayField(newModule, module, 'Sprache(n)', languageToArray(languageValue));
  }

  if (hasOwn(module, 'Verwendbarkeit')) {
    newModule.Verwendbarkeit = verwendbarkeitToArray(module.Verwendbarkeit);
  }

  mapExtraOldFieldsToNew(module, newModule);

  for (const [key, value] of Object.entries(NEW_FORMAT_DEFAULTS)) {
    if (!hasOwn(newModule, key)) {
      newModule[key] = clone(value);
    }
  }

  return newModule;
}

function modulesToOldFormat(input) {
  if (Array.isArray(input)) {
    return input.map((module) => (isNewModuleFormat(module) ? newToOldModule(module) : normalizeOldModule(module)));
  }

  if (isPlainObject(input) && Array.isArray(input.modules)) {
    return {
      ...clone(input),
      modules: modulesToOldFormat(input.modules),
    };
  }

  return isNewModuleFormat(input) ? newToOldModule(input) : normalizeOldModule(input);
}

function modulesToNewFormat(input) {
  if (Array.isArray(input)) {
    return input.map((module) => oldToNewModule(module));
  }

  if (isPlainObject(input) && Array.isArray(input.modules)) {
    return {
      ...clone(input),
      modules: modulesToNewFormat(input.modules),
    };
  }

  return oldToNewModule(input);
}

function getModuleIdentity(module) {
  if (!isPlainObject(module)) return '';
  return toFirstString(module.Modulnummer);
}

function stripPreservedNewFormat(input) {
  if (Array.isArray(input)) return input.map((item) => stripPreservedNewFormat(item));
  if (!isPlainObject(input)) return input;

  const output = {};
  for (const [key, value] of Object.entries(input)) {
    if (key === PRESERVED_NEW_FORMAT_KEY) continue;
    output[key] = stripPreservedNewFormat(value);
  }
  return output;
}

function mergePreservedNewFormatMetadata(modules, sourceModules = []) {
  if (!Array.isArray(modules)) return modules;
  if (!Array.isArray(sourceModules) || sourceModules.length === 0) return modules;

  const preservedByModuleNumber = new Map();
  sourceModules.forEach((module, index) => {
    if (!isPlainObject(module) || !isPlainObject(module[PRESERVED_NEW_FORMAT_KEY])) return;
    const key = getModuleIdentity(module) || `__index_${index}`;
    preservedByModuleNumber.set(key, module[PRESERVED_NEW_FORMAT_KEY]);
  });

  return modules.map((module, index) => {
    if (!isPlainObject(module) || isPlainObject(module[PRESERVED_NEW_FORMAT_KEY])) return module;
    const key = getModuleIdentity(module) || `__index_${index}`;
    const preserved = preservedByModuleNumber.get(key);
    if (!preserved) return module;
    return {
      ...clone(module),
      [PRESERVED_NEW_FORMAT_KEY]: clone(preserved),
    };
  });
}

module.exports = {
  PRESERVED_NEW_FORMAT_KEY,
  isOldModuleFormat,
  isNewModuleFormat,
  newToOldModule,
  oldToNewModule,
  modulesToOldFormat,
  modulesToNewFormat,
  stripPreservedNewFormat,
  mergePreservedNewFormatMetadata,
};
