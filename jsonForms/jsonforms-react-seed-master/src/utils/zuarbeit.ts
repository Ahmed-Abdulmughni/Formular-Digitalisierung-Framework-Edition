import type {
  GruppenZuarbeit,
  PersonenZuarbeit,
  Wochenraster,
  WochenrasterRow,
  ZuarbeitItem,
  ZuarbeitModul,
} from '../types/zuarbeit';

const WOCHENRASTER_ROW_COUNT = 5;
const WOCHENRASTER_ROW_KEYS = [
  'kw42',
  'kw43',
  'kw44',
  'kw45',
  'kw46',
  'kw47',
  'kw48',
  'kw49',
  'kw50',
  'kw51',
  'kw52',
  'kw01_53',
  'kw02_54',
  'kw03_55',
  'kw04_56',
  'kw05_57',
  'kw06_58',
  'name',
] as const;
const LEGACY_WOCHENRASTER_COLUMNS = [
  'kw42',
  'kw43',
  'kw44',
  'kw45',
  'kw46',
  'kw47',
  'kw48',
  'kw49',
  'kw50',
  'kw51',
  'kw52',
  'kw01_53',
  'kw02_54',
  'kw03_55',
  'kw04_56',
  'kw05_57',
  'kw06_58',
  undefined,
  undefined,
  undefined,
  undefined,
  'name',
] as const;

export const ensureArray = <T>(value: unknown): T[] => {
  if (Array.isArray(value)) return value as T[];
  if (value == null) return [];
  return [value as T];
};

export const trimStringsDeep = (obj: any): any => {
  if (obj == null) return obj;
  if (Array.isArray(obj)) return obj.map(trimStringsDeep);
  if (typeof obj === 'object') {
    const out: any = {};
    for (const [key, value] of Object.entries(obj))
      out[key] = trimStringsDeep(value);
    return out;
  }
  return typeof obj === 'string' ? obj.trim() : obj;
};

const normalizeGruppe = (input: any): GruppenZuarbeit => {
  if (typeof input === 'string') {
    return {
      gruppenBezeichnung: input,
      teilnehmerzahl: undefined,
      hinweise: '',
    };
  }

  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return {
      gruppenBezeichnung: '',
      teilnehmerzahl: undefined,
      hinweise: '',
    };
  }

  return {
    gruppenBezeichnung: input.gruppenBezeichnung ?? input.gruppen ?? '',
    teilnehmerzahl: input.teilnehmerzahl ?? undefined,
    hinweise: input.hinweise ?? '',
  };
};

const normalizePerson = (input: any): PersonenZuarbeit => {
  const person =
    input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const rawGroups = person.gruppen;
  const normalizedGroups = Array.isArray(rawGroups)
    ? rawGroups.map(normalizeGruppe)
    : typeof rawGroups === 'string' && rawGroups.trim()
      ? [normalizeGruppe(rawGroups)]
      : [];

  return {
    titel: person.titel ?? '',
    name: person.name ?? '',
    hinweise: person.hinweise ?? '',
    gruppen: normalizedGroups,
  };
};

export const normalizePersonenListe = (input: unknown): PersonenZuarbeit[] =>
  ensureArray<any>(input).map(normalizePerson);

const normalizeHinweise = (input: unknown): string => {
  if (typeof input === 'string') return input;
  if (Array.isArray(input)) {
    return input
      .map(entry => (typeof entry === 'string' ? entry : String(entry ?? '')))
      .filter(entry => entry.trim().length > 0)
      .join('\n');
  }
  if (input == null) return '';
  return String(input);
};

const createEmptyWochenrasterRow = (): WochenrasterRow =>
  WOCHENRASTER_ROW_KEYS.reduce(
    (row, key) => ({ ...row, [key]: '' }),
    {} as WochenrasterRow,
  );

const normalizeWochenraster = (input: unknown): Wochenraster | undefined => {
  if (input == null) return undefined;

  const rows = Array.from(
    { length: WOCHENRASTER_ROW_COUNT },
    createEmptyWochenrasterRow,
  );

  if (Array.isArray(input)) {
    input.slice(0, WOCHENRASTER_ROW_COUNT).forEach((legacyRow, rowIndex) => {
      if (!Array.isArray(legacyRow)) return;
      LEGACY_WOCHENRASTER_COLUMNS.forEach((key, columnIndex) => {
        if (!key) return;
        rows[rowIndex][key] = String(legacyRow[columnIndex] ?? '');
      });
    });
    return { rows };
  }

  if (typeof input !== 'object' || Array.isArray(input)) return { rows };

  const value = input as { rows?: unknown };
  if (Array.isArray(value.rows)) {
    value.rows.slice(0, WOCHENRASTER_ROW_COUNT).forEach((row, rowIndex) => {
      if (!row || typeof row !== 'object' || Array.isArray(row)) return;
      WOCHENRASTER_ROW_KEYS.forEach(key => {
        rows[rowIndex][key] = String(
          (row as Partial<WochenrasterRow>)[key] ?? '',
        );
      });
    });
  }

  return { rows };
};

export const normalizeZuarbeitModul = (input: any): ZuarbeitModul => {
  const modul =
    input && typeof input === 'object' && !Array.isArray(input) ? input : {};

  return {
    ...modul,
    lesende: normalizePersonenListe(modul.lesende),
    seminarleiter: normalizePersonenListe(modul.seminarleiter),
    praktikumsleiter: normalizePersonenListe(modul.praktikumsleiter),
    wochenraster: normalizeWochenraster(modul.wochenraster),
    gesamtTeilnehmerzahl: modul.gesamtTeilnehmerzahl ?? undefined,
    hinweise: normalizeHinweise(modul.hinweise ?? modul.sonstiges),
  };
};

export const normalizeZuarbeitItem = (input: any): ZuarbeitItem => ({
  id: input?.id ?? undefined,
  updatedAt: input?.updatedAt ?? undefined,
  modul: normalizeZuarbeitModul(input?.modul ?? {}),
});
