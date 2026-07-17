import type {
  PersonenZuarbeit as Person,
  ZuarbeitItem as Item,
  ZuarbeitModel as Model,
  ZuarbeitModul as Modul,
  Semester,
} from '../types/zuarbeit';
import type { RawMod } from '../types/modules';
import { normalizeZuarbeitItem, trimStringsDeep } from '../utils/zuarbeit';
// ...existing code...
/** ---------- Utils ---------- */
const normalizeItem = (it: Item): Item =>
  normalizeZuarbeitItem(trimStringsDeep(it));
const normalizeForLoad = (inObj: any): Item => normalizeZuarbeitItem(inObj);

/** ---------- Semester-Helpers ---------- */
const computeSemesterFromDate = (
  d = new Date(),
): { kind: 'SoSe' | 'WiSe'; year: number } => {
  const y = d.getFullYear(),
    m = d.getMonth() + 1;
  return m >= 4 && m <= 9
    ? { kind: 'SoSe', year: y }
    : { kind: 'WiSe', year: y };
};
const nextSemester = (sem = computeSemesterFromDate()) =>
  sem.kind === 'SoSe'
    ? { kind: 'WiSe' as const, year: sem.year }
    : { kind: 'SoSe' as const, year: sem.year + 1 };
const yy = (y: number) => String(y % 100).padStart(2, '0');
const formatSemesterForId = (sem: {
  kind: 'SoSe' | 'WiSe';
  year: number;
}): string => {
  return sem.kind === 'WiSe'
    ? `wise${yy(sem.year)}${yy(sem.year + 1)}`
    : `sose${sem.year}`;
};

/** ---------- Programme/Gruppen ---------- */
const extractPrograms = (m?: Modul): string[] => {
  const s = (m?.studiengang ?? '').toUpperCase();
  const set = new Set<string>();
  if (/\bINB\b/.test(s)) set.add('INB');
  if (/\bMIB\b/.test(s)) set.add('MIB');
  return set.size ? Array.from(set) : ['INB', 'MIB'];
};

const computeGruppenForNextSemester = (m?: Modul): string => {
  const sem = nextSemester(computeSemesterFromDate());
  const programs = extractPrograms(m);
  const cohorts: number[] =
    sem.kind === 'WiSe'
      ? [sem.year + 1, sem.year, sem.year - 1]
      : [sem.year, sem.year - 1];

  const parts: string[] = [];
  for (const prog of programs) {
    for (const c of cohorts) parts.push(`${prog}${yy(c)}`);
  }
  return parts.join(' + ');
};

/** ---------- KW-Optionen ---------- */
const pad2 = (n: number) => String(n).padStart(2, '0');
const kw = (n: number) => `KW${pad2(n)}`;

const getKWOptionsForPlannedSemester = (sem: Semester) => {
  if (sem.kind === 'WiSe') {
    const a = Array.from({ length: 52 - 42 + 1 }, (_, i) => kw(42 + i));
    const b = Array.from({ length: 6 }, (_, i) => kw(1 + i));
    return [...a, ...b];
  } else {
    return Array.from({ length: 28 - 14 + 1 }, (_, i) => kw(14 + i));
  }
};

// Titles aus Namen entfernen
const stripTitles = (s?: string): string => {
  if (!s) return '';
  let name = s.trim();
  const prefixes = [
    'herr',
    'frau',
    'jun\\.?-?prof\\.?',
    'apl\\.?-?prof\\.?',
    'prof\\.?',
    'pd',
    'priv\\.?-?doz\\.?',
    'doz\\.?',
    'doktor',
    'dr\\.?',
    'dott?\\.?',
    'med\\.?',
  ];
  const prefixRe = new RegExp(`^(?:${prefixes.join('|')})\\s+`, 'i');
  while (prefixRe.test(name)) name = name.replace(prefixRe, '');
  const anywhere = [
    'prof\\.?',
    'dr\\.?',
    'ph\\.?d\\.?',
    'mba',
    'msc',
    'm\\.?sc\\.?',
    'bsc',
    'b\\.?sc\\.?',
    'ba',
    'ma',
    'med',
    'jur',
    'rer\\.?\\s*nat\\.?',
    'h\\.?c\\.?',
    'dipl\\.?-?\\w+\\.?',
  ];
  name = name
    .replace(new RegExp(`\\b(?:${anywhere.join('|')})\\b\\.?`, 'gi'), '')
    .replace(/\s+/g, ' ')
    .trim();
  return name
    .replace(/\s*,\s*/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
};

const mapModuleToForm = (mod: RawMod): Partial<Modul> => {
  if (!mod) return {};
  const swsV = mod?.Lehrveranstaltungen?.SWS_V ?? '';
  const swsS = mod?.Lehrveranstaltungen?.SWS_S ?? '';
  const swsP = mod?.Lehrveranstaltungen?.SWS_P ?? '';
  const mv = mod?.Modulverantwortliche || {};
  const anrede = (mv?.Anrede ?? '').toString().trim();
  const vor = (mv?.Vorname ?? '').toString().trim();
  const nach = (mv?.Nachname ?? '').toString().trim();

  const displayName = stripTitles([vor, nach].filter(Boolean).join(' ').trim());
  const displayNameWithTitle = [anrede, vor, nach]
    .filter(Boolean)
    .join(' ')
    .trim();

  return {
    fakultaet: mod?.['Fakultät'] ?? '',
    studiengang: Array.isArray(mod?.ZusammenMit)
      ? mod.ZusammenMit.join(', ')
      : '',
    fs: mod?.['Fachsemester'] != null ? String(mod['Fachsemester']) : '',
    modulnr: mod?.['Modulnummer'] != null ? String(mod['Modulnummer']) : '',
    modulname: mod?.['Modulbezeichnung'] ?? '',
    swsVorlesung: swsV !== '' ? String(swsV) : '',
    swsSeminar: swsS !== '' ? String(swsS) : '',
    swsPraktikum: swsP !== '' ? String(swsP) : '',
    name: displayName,
    unterschrift: displayNameWithTitle,
  };
};

const AUTO_KEYS: (keyof Modul)[] = [
  'fakultaet',
  'studiengang',
  'fs',
  'modulnr',
  'modulname',
  'swsVorlesung',
  'swsSeminar',
  'swsPraktikum',
  'name',
  'unterschrift',
];

const mergeAutoFill = (oldItem: Item, auto: Partial<Modul>): Item => {
  const oldMod = oldItem?.modul ?? {};
  const next: Modul = { ...oldMod };
  for (const k of AUTO_KEYS) {
    const v = (auto as any)[k];
    if (v !== undefined) (next as any)[k] = v;
  }
  return { ...oldItem, modul: next };
};

const numOrZero = (v: any): number => {
  if (v == null) return 0;
  const s = String(v).trim();
  if (s === '') return 0;
  const n = Number(s);
  if (!Number.isNaN(n)) return n;
  return 1;
};

const applyLeadersIfNeeded = (
  oldItem: Item,
  auto: Partial<Modul>,
  raw: RawMod,
): Item => {
  const mv = raw?.Modulverantwortliche || {};
  const anrede = (mv?.Anrede ?? '').toString().trim();
  const vor = (mv?.Vorname ?? '').toString().trim();
  const nach = (mv?.Nachname ?? '').toString().trim();

  const displayName = stripTitles([vor, nach].filter(Boolean).join(' ').trim());

  const prevMod = oldItem?.modul ?? {};
  const effV = numOrZero(auto.swsVorlesung ?? prevMod.swsVorlesung);
  const effS = numOrZero(auto.swsSeminar ?? prevMod.swsSeminar);
  const effP = numOrZero(auto.swsPraktikum ?? prevMod.swsPraktikum);

  const next: Item = { ...oldItem, modul: { ...prevMod } };

  const ensureFirst = (arr?: Person[]): Person[] => {
    const a = Array.isArray(arr) ? [...arr] : [];
    if (!a[0]) {
      a[0] = {
        titel: '',
        name: '',
        hinweise: '',
        gruppen: [],
      };
    }
    return a;
  };
  const fillIfEmpty = (p: Person) => {
    if (anrede && !p.titel) p.titel = anrede;
    if (displayName && !p.name) p.name = displayName;
    if (!Array.isArray(p.gruppen)) p.gruppen = [];
    if (!p.hinweise) p.hinweise = '';
  };

  if (effV > 0) {
    const a = ensureFirst(next.modul!.lesende);
    fillIfEmpty(a[0]);
    next.modul!.lesende = a;
  }
  if (effS > 0) {
    const a = ensureFirst(next.modul!.seminarleiter);
    fillIfEmpty(a[0]);
    next.modul!.seminarleiter = a;
  }
  if (effP > 0) {
    const a = ensureFirst(next.modul!.praktikumsleiter);
    fillIfEmpty(a[0]);
    next.modul!.praktikumsleiter = a;
  }

  const withTitle = [anrede, vor, nach].filter(Boolean).join(' ').trim();
  if (!next.modul!.unterschrift && withTitle) {
    next.modul!.unterschrift = withTitle;
  }

  return next;
};

/** ---------- Stabile IDs ---------- */
const toSlug = (s: string): string => {
  const map: Record<string, string> = {
    ä: 'ae',
    ö: 'oe',
    ü: 'ue',
    ß: 'ss',
    Ä: 'ae',
    Ö: 'oe',
    Ü: 'ue',
  };
  const r = s.replace(/[ÄÖÜäöüß]/g, c => map[c] ?? c);
  return r
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase();
};
const pickLecturerName = (m?: Modul): string => {
  const c = [
    m?.lesende?.[0]?.name,
    m?.seminarleiter?.[0]?.name,
    m?.praktikumsleiter?.[0]?.name,
  ].filter((x): x is string => !!x && x.trim().length > 0);

  const name = stripTitles(c[0] ?? '').trim();
  return name.toLowerCase() === 'unknown' ? '' : name;
};

const computeStableId = (it: Item): string | undefined => {
  const nr = it?.modul?.modulnr?.trim() ?? '';
  const lecturer = pickLecturerName(it?.modul);
  if (!nr || !lecturer) return undefined;

  const planned = nextSemester(computeSemesterFromDate());
  const semPart = formatSemesterForId(planned);

  return `${toSlug(nr)}__${toSlug(lecturer)}__${semPart}`;
};

const assignIdsIfMissing = (items: Model, existingIds: Set<string>): Model => {
  const used = new Set<string>([
    ...Array.from(existingIds),
    ...(items.map(i => i.id).filter(Boolean) as string[]),
  ]);
  const out: Model = [];
  for (const it of items) {
    if (it.id && String(it.id).trim() !== '') {
      out.push(it);
      continue;
    }
    const base = computeStableId(it);
    if (!base) {
      out.push(it);
      continue;
    }
    let candidate = base,
      i = 2;
    while (used.has(candidate)) candidate = `${base}-Version${i++}`;
    used.add(candidate);
    out.push({ ...it, id: candidate });
  }
  return out;
};

export {
  normalizeItem,
  normalizeForLoad,
  computeSemesterFromDate,
  nextSemester,
  yy,
  formatSemesterForId,
  extractPrograms,
  computeGruppenForNextSemester,
  pad2,
  kw,
  getKWOptionsForPlannedSemester,
  stripTitles,
  mapModuleToForm,
  AUTO_KEYS,
  mergeAutoFill,
  numOrZero,
  applyLeadersIfNeeded,
  toSlug,
  pickLecturerName,
  computeStableId,
  assignIdsIfMissing,
};
