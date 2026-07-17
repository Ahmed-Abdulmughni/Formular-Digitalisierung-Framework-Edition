// components/jsonFormsDozenten.tsx
import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  JsonForms,
  JsonFormsDispatch,
  useJsonForms,
  withArrayTranslationProps,
  withJsonFormsArrayLayoutProps,
  withJsonFormsControlProps,
  withTranslateProps,
} from '@jsonforms/react';
import {
  ArrayLayoutProps,
  ArrayTranslations,
  composePaths,
  computeChildLabel,
  computeLabel,
  ControlElement,
  createDefaultValue,
  createId,
  findUISchema,
  JsonSchema,
  removeId,
  rankWith,
  and,
  schemaMatches,
  uiTypeIs,
  scopeEndsWith,
} from '@jsonforms/core';
import {
  ArrayLayoutToolbar,
  materialCells,
  materialRenderers,
} from '@jsonforms/material-renderers';

import schema from '../schema_dozenten.json';

import {
  Box,
  Button,
  Alert,
  Stack,
  Typography,
  TextField,
  Autocomplete,
  Link,
  Accordion,
  AccordionSummary,
  AccordionDetails,
  Avatar,
  Grid,
  IconButton,
  Tooltip,
} from '@mui/material';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import ArrowUpward from '@mui/icons-material/ArrowUpward';
import ArrowDownward from '@mui/icons-material/ArrowDownward';
import DeleteIcon from '@mui/icons-material/Delete';
import { createFilterOptions } from '@mui/material/Autocomplete';
import { Link as RouterLink, useNavigate } from 'react-router-dom';
import { fetchAuth, getToken } from '../auth';
import { apiUrl } from '../config/api';
import { useModules } from '../hooks/useModules';
import type { RawMod } from '../types/modules';
import {
  computeSemesterFromDate,
  nextSemester,
  yy,
  formatSemesterForId,
  assignIdsIfMissing,
} from '../utils/helpers';
import { formatRelativeUpdatedAt } from '../utils/formatRelativeUpdatedAt';
import DozentenForschungstagControl, {
  dozentenForschungstagTester,
} from './DozentenForschungstagControl';

/** ----- Typen ----- */
type LV = {
  nummer?: string;
  fakultaet?: string;
  studiengang?: string;
  fs?: string;
  gruppen?: string;
  modulnr?: string;
  modulname?: string;
  swsVorlesung?: string;
  swsSeminar?: string;
  swsPraktikum?: string;
  digital?: string;
  bemerkung?: string;
};

type Sperr = {
  wochen?: string;
  wochentag?: string;
  uhrzeit?: string;
  begruendung?: string;
};
type Einsatz = {
  wochen?: string;
  wochentag?: string;
  uhrzeit?: string;
  anmerkung?: string;
};

type Doz = {
  titel?: string;
  vorname?: string;
  nachname?: string;
  fakultaet?: string;
  email?: string;
  telefon?: string;
  dozentHinweise?: string;
  dekanatHinweise?: string;
  profUnterschrift?: string;
  dekanUnterschrift?: string;
  datumUnterschrift?: string;
  dozententag?: string;
  forschungstag?: string;
  ausnahmeTag?: string;
  sperrzeit?: Sperr[];
  einsatzzeit?: Einsatz[];
  lehrveranstaltung?: LV[];
};

type Item = { id?: string; updatedAt?: string; dozent?: Doz };
type Model = Item[];

/** ----- API ----- */
const API_DOZENTEN = apiUrl('/Dozenten');
const API_DOZENTENBLATT = apiUrl('/Dozentenblätter');
const API_ZUARBEIT = apiUrl('/Zuarbeit');

let dozentenMasterListCache: Item[] | null = null;
let dozentenMasterListInFlight: Promise<Item[]> | null = null;
const listLoadInFlightByApi = new Map<string, Promise<Item[]>>();
type ZuarbeitShareItem = { id?: string; modul?: { modulnr?: string } };
let zuarbeitShareListCache: ZuarbeitShareItem[] | null = null;
let zuarbeitShareListInFlight: Promise<ZuarbeitShareItem[]> | null = null;

const iconStyle: any = { float: 'right' };

type LazyExpandPanelProps = {
  enabled: boolean;
  index: number;
  path: string;
  uischema: ControlElement;
  schema: JsonSchema;
  expanded: boolean;
  renderers?: any[];
  cells?: any[];
  uischemas?: any[];
  rootSchema: JsonSchema;
  enableMoveUp: boolean;
  enableMoveDown: boolean;
  config: any;
  childLabelProp?: string;
  handleExpansion(panel: string): (event: any, expanded: boolean) => void;
  translations: ArrayTranslations;
  disableRemove?: boolean;
  removeItems?: (path: string, toDelete: number[]) => () => void;
  moveUp?: (path: string, toMove: number) => () => void;
  moveDown?: (path: string, toMove: number) => () => void;
  rootData: any;
  translate: any;
};

const LazyExpandPanel = ({
  enabled,
  index,
  path,
  uischema,
  schema,
  expanded,
  renderers,
  cells,
  uischemas,
  rootSchema,
  enableMoveUp,
  enableMoveDown,
  config,
  childLabelProp,
  handleExpansion,
  translations,
  disableRemove,
  removeItems,
  moveUp,
  moveDown,
  rootData,
  translate,
}: LazyExpandPanelProps) => {
  const [labelHtmlId] = useState<string>(createId('expand-panel'));

  useEffect(() => {
    return () => {
      removeId(labelHtmlId);
    };
  }, [labelHtmlId]);

  const childPath = composePaths(path, `${index}`);
  const childLabel = useMemo(
    () =>
      computeChildLabel(
        rootData,
        childPath,
        childLabelProp ?? '',
        schema,
        rootSchema,
        translate,
        uischema,
      ),
    [
      rootData,
      childPath,
      childLabelProp,
      schema,
      rootSchema,
      translate,
      uischema,
    ],
  );

  const foundUISchema = useMemo(
    () =>
      findUISchema(
        uischemas ?? [],
        schema,
        uischema.scope,
        path,
        undefined,
        uischema,
        rootSchema,
      ),
    [uischemas, schema, uischema.scope, path, uischema, rootSchema],
  );

  const appliedUiSchemaOptions = {
    ...(config ?? {}),
    ...(uischema.options ?? {}),
  };
  const showSortButtons =
    appliedUiSchemaOptions.showSortButtons ||
    appliedUiSchemaOptions.showArrayLayoutSortButtons;
  const onMoveUp = (event: any) => {
    event.stopPropagation();
    moveUp?.(path, index)();
  };
  const onMoveDown = (event: any) => {
    event.stopPropagation();
    moveDown?.(path, index)();
  };
  const onRemove = (event: any) => {
    event.stopPropagation();
    const confirmed = window.confirm(
      'Möchten Sie dieses Dozentenblatt wirklich löschen?'
    );
    if (!confirmed) return;
    removeItems?.(path, [index])();
  };
  const item = Array.isArray(rootData) ? rootData[index] : undefined;
  const updatedAt = item?.updatedAt;
  const updatedAtTitle = formatUpdatedAtTitle(updatedAt);

  return (
    <Accordion
      aria-labelledby={labelHtmlId}
      expanded={expanded}
      onChange={handleExpansion(childPath)}>
      <AccordionSummary expandIcon={<ExpandMoreIcon />}>
        <Grid container alignItems="center">
          <Grid item xs={7} md={9}>
            <Grid container alignItems="center">
              <Grid item xs={2} md={1}>
                <Avatar aria-label="Index">{index + 1}</Avatar>
              </Grid>
              <Grid item xs={10} md={11}>
                <span id={labelHtmlId}>{childLabel}</span>
              </Grid>
            </Grid>
          </Grid>
          <Grid item xs={5} md={3}>
            <Grid container justifyContent="flex-end">
              <Grid item>
                <Grid
                  container
                  direction="row"
                  justifyContent="center"
                  alignItems="center">
                  <Grid item>
                    <Typography
                      variant="body2"
                      color="text.secondary"
                      sx={{ mr: 2, whiteSpace: 'nowrap' }}
                      title={updatedAtTitle}>
                      geändert: {formatRelativeUpdatedAt(updatedAt)}
                    </Typography>
                  </Grid>
                  {showSortButtons && enabled ? (
                    <Fragment>
                      <Grid item>
                        <Tooltip
                          id="tooltip-up"
                          title={translations.up}
                          placement="bottom"
                          open={enableMoveUp ? undefined : false}>
                          <IconButton
                            onClick={onMoveUp}
                            style={iconStyle}
                            disabled={!enableMoveUp}
                            aria-label={translations.upAriaLabel}
                            size="large">
                            <ArrowUpward />
                          </IconButton>
                        </Tooltip>
                      </Grid>
                      <Grid item>
                        <Tooltip
                          id="tooltip-down"
                          title={translations.down}
                          placement="bottom"
                          open={enableMoveDown ? undefined : false}>
                          <IconButton
                            onClick={onMoveDown}
                            style={iconStyle}
                            disabled={!enableMoveDown}
                            aria-label={translations.downAriaLabel}
                            size="large">
                            <ArrowDownward />
                          </IconButton>
                        </Tooltip>
                      </Grid>
                    </Fragment>
                  ) : (
                    ''
                  )}
                  {enabled && !disableRemove && (
                    <Grid item>
                      <Tooltip
                        id="tooltip-remove"
                        title={translations.removeTooltip}
                        placement="bottom">
                        <IconButton
                          onClick={onRemove}
                          style={iconStyle}
                          aria-label={translations.removeAriaLabel}
                          size="large">
                          <DeleteIcon />
                        </IconButton>
                      </Tooltip>
                    </Grid>
                  )}
                </Grid>
              </Grid>
            </Grid>
          </Grid>
        </Grid>
      </AccordionSummary>
      <AccordionDetails>
        {expanded && (
          <JsonFormsDispatch
            enabled={enabled}
            schema={schema}
            uischema={foundUISchema}
            path={childPath}
            key={childPath}
            renderers={renderers}
            cells={cells}
          />
        )}
      </AccordionDetails>
    </Accordion>
  );
};

const LazyRootArrayLayoutComponent = (
  props: ArrayLayoutProps & { translations: ArrayTranslations },
) => {
  const ctx = useJsonForms();
  const [expanded, setExpanded] = useState<string | boolean>(false);
  const innerCreateDefaultValue = useCallback(
    () => createDefaultValue(props.schema, props.rootSchema),
    [props.schema, props.rootSchema],
  );
  const handleChange = useCallback(
    (panel: string) => (_event: any, expandedPanel: boolean) => {
      setExpanded(expandedPanel ? panel : false);
    },
    [],
  );
  const isExpanded = (index: number) =>
    expanded === composePaths(props.path, `${index}`);

  const {
    enabled,
    visible,
    data,
    path,
    schema,
    uischema,
    errors,
    addItem,
    removeItems,
    moveUp,
    moveDown,
    renderers,
    cells,
    label,
    required,
    rootSchema,
    config,
    uischemas,
    description,
    disableAdd,
    disableRemove,
    translations,
  } = props;
  const appliedUiSchemaOptions = {
    ...(config ?? {}),
    ...(uischema.options ?? {}),
  };
  const doDisableAdd = disableAdd || appliedUiSchemaOptions.disableAdd;
  const doDisableRemove = disableRemove || appliedUiSchemaOptions.disableRemove;
  const translate =
    ctx.i18n?.translate ??
    ((_: string, defaultMessage: string | undefined) => defaultMessage ?? '');

  if (!visible) {
    return null;
  }

  return (
    <div>
      <ArrayLayoutToolbar
        translations={translations}
        label={computeLabel(
          label,
          required ?? false,
          appliedUiSchemaOptions.hideRequiredAsterisk ?? false,
        )}
        description={description ?? ''}
        errors={errors}
        path={path}
        enabled={enabled}
        addItem={addItem}
        createDefault={innerCreateDefaultValue}
        disableAdd={doDisableAdd}
      />
      <div>
        {data > 0 ? (
          Array.from({ length: data }, (_, index) => (
            <LazyExpandPanel
              enabled={enabled}
              index={index}
              expanded={isExpanded(index)}
              schema={schema}
              path={path}
              handleExpansion={handleChange}
              uischema={uischema}
              renderers={renderers}
              cells={cells}
              key={index}
              rootSchema={rootSchema}
              enableMoveUp={index !== 0}
              enableMoveDown={index < data - 1}
              config={config}
              childLabelProp={appliedUiSchemaOptions.elementLabelProp}
              uischemas={uischemas}
              translations={translations}
              disableRemove={doDisableRemove}
              removeItems={removeItems}
              moveUp={moveUp}
              moveDown={moveDown}
              rootData={ctx.core?.data}
              translate={translate}
            />
          ))
        ) : (
          <p>{translations.noDataMessage}</p>
        )}
      </div>
    </div>
  );
};

const LazyRootArrayLayout = withJsonFormsArrayLayoutProps(
  withTranslateProps(
    withArrayTranslationProps(LazyRootArrayLayoutComponent as any),
  ) as any,
);

const rootDozentenblattArrayTester = rankWith(
  100,
  (uischema, schema) =>
    uischema?.type === 'Control' &&
    (uischema as any).scope === '#' &&
    (schema as any)?.type === 'array' &&
    (schema as any)?.items?.type === 'object',
);

/** ----- Utils ----- */
const ensureArray = <T,>(v: any): T[] =>
  Array.isArray(v) ? (v as T[]) : v == null ? [] : [v as T];

const normalizeModulnrKey = (value: any) =>
  String(value ?? '')
    .trim()
    .toLowerCase();

const formatUpdatedAtTitle = (value?: string): string => {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString('de-DE');
};

const trimStringsDeep = (obj: any): any => {
  if (obj == null) return obj;
  if (Array.isArray(obj)) return obj.map(trimStringsDeep);
  if (typeof obj === 'object') {
    const out: any = {};
    for (const [k, v] of Object.entries(obj)) out[k] = trimStringsDeep(v);
    return out;
  }
  return typeof obj === 'string' ? obj.trim() : obj;
};

const stableStringify = (value: any): string => {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  return `{${Object.keys(value)
    .sort()
    .map(key => `${JSON.stringify(key)}:${stableStringify(value[key])}`)
    .join(',')}}`;
};

const normalizeItem = (it: Item): Item => {
  const doz = it?.dozent ?? {};
  return trimStringsDeep({
    ...it,
    dozent: {
      ...doz,
      sperrzeit: ensureArray<Sperr>(doz.sperrzeit),
      einsatzzeit: ensureArray<Einsatz>(doz.einsatzzeit),
      lehrveranstaltung: ensureArray<LV>(doz.lehrveranstaltung),
    },
  });
};

const normalizeForLoad = (inObj: any): Item => {
  const id = inObj?.id ?? undefined;
  const doz = inObj?.dozent ?? {};
  return {
    id,
    updatedAt: inObj?.updatedAt ?? undefined,
    dozent: {
      ...doz,
      sperrzeit: ensureArray<Sperr>(doz.sperrzeit),
      einsatzzeit: ensureArray<Einsatz>(doz.einsatzzeit),
      lehrveranstaltung: ensureArray<LV>(doz.lehrveranstaltung),
    },
  };
};

const createEmptyDozentenblatt = (): Item => ({
  dozent: {
    fakultaet: 'FIM',
    sperrzeit: [],
    einsatzzeit: [],
    lehrveranstaltung: [],
  },
});

const fetchNormalizedList = (api: string): Promise<Item[]> => {
  const existing = listLoadInFlightByApi.get(api);
  if (existing) return existing;

  const request = fetchAuth(api)
    .then(async res => {
      if (!res.ok) {
        throw res;
      }
      const raw = await res.json();
      return (Array.isArray(raw) ? raw : [raw])
        .filter(Boolean)
        .map(normalizeForLoad);
    })
    .finally(() => {
      listLoadInFlightByApi.delete(api);
    });

  listLoadInFlightByApi.set(api, request);
  return request;
};

const fetchDozentenMasterList = (): Promise<Item[]> => {
  if (dozentenMasterListCache) return Promise.resolve(dozentenMasterListCache);
  if (dozentenMasterListInFlight) return dozentenMasterListInFlight;

  dozentenMasterListInFlight = fetchAuth(API_DOZENTEN)
    .then(async res => {
      if (!res.ok) {
        throw res;
      }
      const raw = await res.json();
      const items = (Array.isArray(raw) ? raw : []).map(normalizeForLoad);
      dozentenMasterListCache = items;
      return items;
    })
    .finally(() => {
      dozentenMasterListInFlight = null;
    });

  return dozentenMasterListInFlight;
};

const fetchZuarbeitShareList = (): Promise<ZuarbeitShareItem[]> => {
  if (zuarbeitShareListCache) return Promise.resolve(zuarbeitShareListCache);
  if (zuarbeitShareListInFlight) return zuarbeitShareListInFlight;

  zuarbeitShareListInFlight = fetchAuth(API_ZUARBEIT)
    .then(async res => {
      if (!res.ok) {
        throw res;
      }
      const raw = await res.json();
      const items = (Array.isArray(raw) ? raw : [])
        .filter(item => item?.id && item?.modul?.modulnr)
        .sort((a, b) => String(a.id).localeCompare(String(b.id), 'de'));
      zuarbeitShareListCache = items;
      return items;
    })
    .finally(() => {
      zuarbeitShareListInFlight = null;
    });

  return zuarbeitShareListInFlight;
};

/** ----- Stabile IDs: nachname-vorname__<semester> ----- */
const toSlug = (s: string) =>
  s
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[Ää]/g, 'ae')
    .replace(/[Öö]/g, 'oe')
    .replace(/[Üü]/g, 'ue')
    .replace(/ß/g, 'ss')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase();

const computeStableId = (it: Item): string | undefined => {
  const v = it?.dozent?.vorname?.trim() ?? '';
  const n = it?.dozent?.nachname?.trim() ?? '';
  if (!v || !n) return undefined;
  const sem = formatSemesterForId(nextSemester(computeSemesterFromDate()));
  return `${toSlug(n)}-${toSlug(v)}__${sem}`;
};

/** ----- Modul-Autofill (für lehrveranstaltung[].modulnr) ----- */
const mapModuleToLv = (mod: RawMod) => {
  if (!mod) return {};
  const swsV = mod?.Lehrveranstaltungen?.SWS_V ?? '';
  const swsS = mod?.Lehrveranstaltungen?.SWS_S ?? '';
  const swsP = mod?.Lehrveranstaltungen?.SWS_P ?? '';
  return {
    fakultaet: mod?.['Fakultät'] ?? '',
    studiengang: Array.isArray(mod?.ZusammenMit)
      ? mod.ZusammenMit.join(', ')
      : '',
    fs: String(mod?.['Fachsemester'] ?? ''),
    modulname: mod?.['Modulbezeichnung'] ?? '',
    swsVorlesung: swsV !== '' ? String(swsV) : '',
    swsSeminar: swsS !== '' ? String(swsS) : '',
    swsPraktikum: swsP !== '' ? String(swsP) : '',
  };
};

/** Welche LV-Felder sollen automatisch aus dem Modul übernommen werden? */
const LV_AUTO_KEYS: (keyof LV)[] = [
  'fakultaet',
  'studiengang',
  'fs',
  'modulname',
  'swsVorlesung',
  'swsSeminar',
  'swsPraktikum',
];

const mergeLvAutoFill = (oldLv: LV, auto: Partial<LV>): LV => {
  const next: LV = { ...oldLv };
  for (const k of LV_AUTO_KEYS) {
    const v = (auto as any)[k];
    if (v !== undefined) {
      (next as any)[k] = v;
    }
  }
  return next;
};

/** ---------- Programme/Gruppen (wie im ersten Code, aber für LV) ---------- */
const extractProgramsFromLv = (lv?: LV): string[] => {
  const s = (lv?.studiengang ?? '').toUpperCase();
  const set = new Set<string>();
  if (/\bINB\b/.test(s)) set.add('INB');
  if (/\bMIB\b/.test(s)) set.add('MIB');
  return set.size ? Array.from(set) : ['INB', 'MIB'];
};

const computeGruppenForNextSemester = (lv?: LV): string => {
  const sem = nextSemester(computeSemesterFromDate());
  const programs = extractProgramsFromLv(lv);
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

/** Dozent:innen-Daten aus Modul (Modulverantwortliche) holen */
type LecturerInfo = { titel?: string; vorname?: string; nachname?: string };

const extractLecturerFromModule = (mod: RawMod): LecturerInfo => {
  if (!mod) return {};
  const mv = mod?.Modulverantwortliche || {};
  const titel = String(mv.Anrede ?? '').trim();
  const vor = String(mv.Vorname ?? '').trim();
  const nach = String(mv.Nachname ?? '').trim();

  return {
    titel: titel || undefined,
    vorname: vor || undefined,
    nachname: nach || undefined,
  };
};

/** ----- Free-Solo Autocomplete für modulnr (auch in Arrays) ----- */
type FSProps = {
  data: any;
  handleChange: (path: string, value: any) => void;
  path: string;
  label?: string;
  enabled?: boolean;
  options?: any;
  onModulnrChange?: (path: string, value: string) => void;
};

const FreeSoloModulnrControlBase = (
  props: FSProps & { options: { value: string; label: string }[] },
) => {
  const {
    data,
    handleChange,
    path,
    label,
    enabled = true,
    options,
    onModulnrChange,
  } = props;
  const labelMap = useMemo(
    () => new Map(options.map((o: any) => [o.value, o.label])),
    [options],
  );
  const allValues = useMemo(() => options.map((o: any) => o.value), [options]);
  const filterOptions = useMemo(
    () =>
      createFilterOptions<string>({
        stringify: opt => `${opt} ${labelMap.get(opt) ?? ''}`,
      }),
    [labelMap],
  );

  return (
    <Autocomplete<string, false, false, true>
      freeSolo
      disabled={!enabled}
      options={allValues}
      filterOptions={filterOptions}
      value={data ?? ''}
      isOptionEqualToValue={(opt, val) => opt === val}
      onChange={(_, val) => {
        const next = typeof val === 'string' ? val : '';
        onModulnrChange?.(path, next);
        handleChange(path, next);
      }}
      onInputChange={(_, val, reason) => {
        if (reason !== 'reset') {
          const next = val ?? '';
          onModulnrChange?.(path, next);
          handleChange(path, next);
        }
      }}
      getOptionLabel={opt => String(opt ?? '')}
      renderOption={(liProps, option) => (
        <li {...liProps} key={option}>
          {String(labelMap.get(option) ?? option)}
        </li>
      )}
      renderInput={params => (
        <TextField
          {...params}
          label={label ?? 'Modulnummer'}
          variant="outlined"
        />
      )}
    />
  );
};

const FreeSoloModulnrControl = withJsonFormsControlProps(
  FreeSoloModulnrControlBase as any,
);

const freeSoloTester = rankWith(
  5,
  and(
    uiTypeIs('Control'),
    scopeEndsWith('modulnr'),
    schemaMatches(s => (s as any)?.type === 'string'),
  ),
);

type ZuarbeitShareLinkControlProps = {
  data: any;
  visible?: boolean;
  zuarbeitByModulnr?: Map<string, ZuarbeitShareItem>;
};

const ZuarbeitShareLinkControlBase = ({
  data,
  visible = true,
  zuarbeitByModulnr = new Map(),
}: ZuarbeitShareLinkControlProps) => {
  if (!visible) return null;

  const modulnr = String(data ?? '').trim();
  const zuarbeit = zuarbeitByModulnr.get(normalizeModulnrKey(modulnr));
  const path = zuarbeit?.id
    ? `/zuarbeit/${encodeURIComponent(zuarbeit.id)}`
    : '';
  const fullUrl =
    zuarbeit?.id && typeof window !== 'undefined'
      ? `${window.location.origin}${path}`
      : '';

  const copyLink = async () => {
    if (!fullUrl) return;
    try {
      await navigator.clipboard.writeText(fullUrl);
      alert('Link kopiert ✅');
    } catch {
      prompt('Zum Kopieren STRG+C drücken und Enter:', fullUrl);
    }
  };

  return (
    <Box sx={{ mt: 1 }}>
      <Typography variant="subtitle2">Zuarbeitsblatt</Typography>
      {zuarbeit?.id ? (
        <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 0.5 }}>
          <Link component={RouterLink} to={path}>
            {modulnr || zuarbeit.modul?.modulnr} – Zuarbeitsblatt öffnen
          </Link>
          <Button size="small" onClick={copyLink}>
            Link kopieren
          </Button>
        </Stack>
      ) : (
        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
          Kein passendes Zuarbeitsblatt gefunden
        </Typography>
      )}
    </Box>
  );
};

const ZuarbeitShareLinkControl = withJsonFormsControlProps(
  ZuarbeitShareLinkControlBase as any,
);

const zuarbeitShareLinkTester = rankWith(
  10,
  and(
    uiTypeIs('Control'),
    scopeEndsWith('modulnr'),
    schemaMatches(s => (s as any)?.type === 'string'),
    uischema => Boolean((uischema as any)?.options?.zuarbeitShareLink),
  ),
);

/**
 * Minimal array uischema: array control with detail limited to
 * Stammdaten + Kontakt only (no Lehrveranstaltungen, Verfügbarkeit, etc.)
 */
const STAMMDATEN_ARRAY_UI = {
  type: 'Control',
  scope: '#',
  options: {
    elementLabelProp: 'dozent.nachname',
    detail: {
      type: 'VerticalLayout',
      elements: [
        {
          type: 'Group',
          label: 'Stammdaten',
          elements: [
            {
              type: 'HorizontalLayout',
              elements: [
                {
                  type: 'Control',
                  scope: '#/properties/dozent/properties/titel',
                },
                {
                  type: 'Control',
                  scope: '#/properties/dozent/properties/vorname',
                },
                {
                  type: 'Control',
                  scope: '#/properties/dozent/properties/nachname',
                },
                {
                  type: 'Control',
                  scope: '#/properties/dozent/properties/fakultaet',
                },
              ],
            },
          ],
        },
        {
          type: 'Group',
          label: 'Kontakt',
          elements: [
            {
              type: 'HorizontalLayout',
              elements: [
                {
                  type: 'Control',
                  scope: '#/properties/dozent/properties/email',
                },
                {
                  type: 'Control',
                  scope: '#/properties/dozent/properties/telefon',
                },
              ],
            },
          ],
        },
      ],
    },
  },
};

/**
 * Array uischema for Dozentenblatt view: includes Stammdaten + Kontakt so that
 * the DozentAutocomplete auto-fill is visible, plus all scheduling groups.
 */
const DOZENTENBLATT_ARRAY_UI = {
  type: 'Control',
  scope: '#',
  options: {
    elementLabelProp: 'dozent.nachname',
    detail: {
      type: 'VerticalLayout',
      elements: [
        {
          type: 'Group',
          label: 'Stammdaten',
          elements: [
            {
              type: 'HorizontalLayout',
              elements: [
                {
                  type: 'Control',
                  scope: '#/properties/dozent/properties/titel',
                },
                {
                  type: 'Control',
                  scope: '#/properties/dozent/properties/vorname',
                },
                {
                  type: 'Control',
                  scope: '#/properties/dozent/properties/nachname',
                },
                {
                  type: 'Control',
                  scope: '#/properties/dozent/properties/fakultaet',
                },
              ],
            },
          ],
        },
        {
          type: 'Group',
          label: 'Kontakt',
          elements: [
            {
              type: 'HorizontalLayout',
              elements: [
                {
                  type: 'Control',
                  scope: '#/properties/dozent/properties/email',
                },
                {
                  type: 'Control',
                  scope: '#/properties/dozent/properties/telefon',
                },
              ],
            },
          ],
        },
        {
          type: 'Group',
          label: 'Lehrveranstaltungen',
          elements: [
            {
              type: 'Control',
              scope: '#/properties/dozent/properties/lehrveranstaltung',
              options: {
                elementLabelProp: 'modulnr',
                detail: {
                  type: 'VerticalLayout',
                  elements: [
                    {
                      type: 'HorizontalLayout',
                      elements: [
                        { type: 'Control', scope: '#/properties/nummer' },
                        { type: 'Control', scope: '#/properties/fakultaet' },
                        { type: 'Control', scope: '#/properties/studiengang' },
                      ],
                    },
                    {
                      type: 'HorizontalLayout',
                      elements: [
                        { type: 'Control', scope: '#/properties/gruppen' },
                        { type: 'Control', scope: '#/properties/modulnr' },
                        { type: 'Control', scope: '#/properties/modulname' },
                      ],
                    },
                    {
                      type: 'Group',
                      label: 'Reale SWS (Präsenz)',
                      elements: [
                        {
                          type: 'HorizontalLayout',
                          elements: [
                            {
                              type: 'Control',
                              scope: '#/properties/swsVorlesung',
                            },
                            {
                              type: 'Control',
                              scope: '#/properties/swsSeminar',
                            },
                            {
                              type: 'Control',
                              scope: '#/properties/swsPraktikum',
                            },
                          ],
                        },
                      ],
                    },
                    {
                      type: 'HorizontalLayout',
                      elements: [
                        { type: 'Control', scope: '#/properties/digital' },
                        { type: 'Control', scope: '#/properties/bemerkung' },
                      ],
                    },
                    {
                      type: 'Control',
                      scope: '#/properties/modulnr',
                      options: { zuarbeitShareLink: true },
                    },
                  ],
                },
              },
            },
          ],
        },
        {
          type: 'Group',
          label:
            'Hinweise (Wichtige Hinweise zur Semesterplanung: Keine Sperrzeiten!!!)',
          elements: [
            {
              type: 'Control',
              scope: '#/properties/dozent/properties/dozentHinweise',
            },
          ],
        },
        {
          type: 'Group',
          label: 'Verfügbarkeit',
          elements: [
            {
              type: 'Control',
              scope: '#/properties/dozent/properties/sperrzeit',
            },
            {
              type: 'Control',
              scope: '#/properties/dozent/properties/einsatzzeit',
            },
          ],
        },
        {
          type: 'Group',
          label: 'Dozenten-/Forschungstag',
          elements: [
            {
              type: 'Control',
              scope: '#/properties/dozent/properties/dozentenForschungstag',
              label: 'Dozenten-/Forschungstag',
            },
          ],
        },

        {
          type: 'Group',
          label: 'Unterschriften',
          elements: [
            {
              type: 'HorizontalLayout',
              elements: [
                {
                  type: 'Control',
                  scope: '#/properties/dozent/properties/profUnterschrift',
                },
                {
                  type: 'Control',
                  scope: '#/properties/dozent/properties/dekanUnterschrift',
                },
                {
                  type: 'Control',
                  scope: '#/properties/dozent/properties/datumUnterschrift',
                },
              ],
            },
          ],
        },
      ],
    },
  },
};

/**
 * Custom renderer for the "nachname" field in Dozentenblatt mode.
 * Shows Dozenten suggestions while typing; on selection fills all Stammdaten
 * fields (titel, vorname, nachname, fakultaet, email, telefon)
 * by dispatching a single handleChange to the parent "dozent" path.
 */
type DozNachnameProps = {
  data: any;
  handleChange: (path: string, value: any) => void;
  path: string;
  label?: string;
  enabled?: boolean;
  dozenten: Item[];
};

type DozOpt = { label: string; item: Item };

const DozentenblattNachnameControlBase = (props: DozNachnameProps) => {
  const { data, handleChange, path, label, enabled = true, dozenten } = props;
  const ctx = useJsonForms();

  // path is e.g. "2.dozent.nachname" → parent is "2.dozent"
  const parentPath = path.split('.').slice(0, -1).join('.');

  const currentDozent: Doz = useMemo(() => {
    const formData = ctx.core?.data;
    return parentPath
      ? (parentPath.split('.').reduce((acc: any, k) => acc?.[k], formData) ??
          {})
      : {};
  }, [ctx.core?.data, parentPath]);

  const options: DozOpt[] = useMemo(
    () =>
      dozenten.map(d => ({
        label: [d.dozent?.nachname, d.dozent?.vorname]
          .filter(Boolean)
          .join(', '),
        item: d,
      })),
    [dozenten],
  );

  return (
    <Autocomplete<DozOpt, false, false, true>
      freeSolo
      disabled={!enabled}
      options={options}
      getOptionLabel={opt =>
        typeof opt === 'string' ? opt : (opt.item?.dozent?.nachname ?? '')
      }
      filterOptions={(opts, state) =>
        opts.filter(o =>
          o.label.toLowerCase().includes(state.inputValue.toLowerCase()),
        )
      }
      value={data ?? ''}
      isOptionEqualToValue={(opt, val) =>
        typeof val === 'string'
          ? opt.item?.dozent?.nachname === val
          : opt.item?.id === (val as DozOpt).item?.id
      }
      onChange={(_, val) => {
        if (val && typeof val !== 'string') {
          const doz = val.item.dozent ?? {};
          const merged: Doz = {
            ...currentDozent,
            nachname: doz.nachname ?? '',
            vorname: doz.vorname ?? '',
            titel: doz.titel ?? '',
            fakultaet: doz.fakultaet ?? '',
            email: doz.email ?? '',
            telefon: doz.telefon ?? '',
          };
          handleChange(parentPath, merged);
        } else {
          handleChange(path, typeof val === 'string' ? val : '');
        }
      }}
      onInputChange={(_, val, reason) => {
        if (reason !== 'reset') handleChange(path, val ?? '');
      }}
      renderInput={params => (
        <TextField {...params} label={label ?? 'Nachname'} variant="outlined" />
      )}
    />
  );
};

const DozentenblattNachnameControl = withJsonFormsControlProps(
  DozentenblattNachnameControlBase as any,
);

const dozentenblattNachnameTester = rankWith(
  10,
  and(
    uiTypeIs('Control'),
    scopeEndsWith('nachname'),
    schemaMatches(s => (s as any)?.type === 'string'),
  ),
);
//browser download function
const downloadDozentenblaetterDocx = async () => {
  const res = await fetchAuth(
    apiUrl('/generate-dozentenblaetter-docx'),
    { method: 'POST' },
  );

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    alert(`DOCX-Erzeugung fehlgeschlagen\nHTTP ${res.status}\n${text}`);
    return;
  }

  const blob = await res.blob();
  const url = window.URL.createObjectURL(blob);

  const a = document.createElement('a');
  a.href = url;
  a.download = 'dozentenblaetter_docx.zip';
  document.body.appendChild(a);
  a.click();
  a.remove();

  window.URL.revokeObjectURL(url);
};

const downloadDozentenblaetterPdf = async () => {
  const res = await fetchAuth(
    apiUrl('/generate-dozentenblaetter-pdf'),
    { method: 'POST' },
  );

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    alert(`PDF-Erzeugung fehlgeschlagen\nHTTP ${res.status}\n${text}`);
    return;
  }

  const blob = await res.blob();
  const url = window.URL.createObjectURL(blob);

  const a = document.createElement('a');
  a.href = url;
  a.download = 'dozentenblaetter_pdf.zip';
  document.body.appendChild(a);
  a.click();
  a.remove();

  window.URL.revokeObjectURL(url);
};

/** ----- Komponente ----- */
export const JsonFormsDozenten = ({
  mode = 'full',
  showAddButton = true,
}: {
  mode?: 'stammdaten' | 'full';
  showAddButton?: boolean;
}) => {
  const [data, setData] = useState<Model>([]);
  const [hasErrors, setHasErrors] = useState(false);
  const [status, setStatus] = useState<
    'idle' | 'loading' | 'saving' | 'generating' | 'saved' | 'error'
  >('idle');
  const [errorMessage, setErrorMessage] = useState('');
  const [successMessage, setSuccessMessage] = useState('');

  const idRef = useRef<(string | undefined)[]>([]);
  const loadInFlightRef = useRef(false);
  const pendingLvModulnrAutofillRef = useRef<Map<string, string>>(new Map());
  const {
    modules,
    loading: modulesLoading,
    error: modulesError,
  } = useModules();

  // Dozenten master list — fetched once for the Nachname autocomplete (full mode only)
  const [dozentenList, setDozentenList] = useState<Item[]>([]);
  const [zuarbeitShareList, setZuarbeitShareList] = useState<
    ZuarbeitShareItem[]
  >([]);
  useEffect(() => {
    if (mode !== 'full') return;
    let cancelled = false;

    fetchDozentenMasterList()
      .then(items => {
        if (!cancelled) setDozentenList(items);
      })
      .catch(() => {
        if (!cancelled) setDozentenList([]);
      });

    return () => {
      cancelled = true;
    };
  }, [mode]);

  useEffect(() => {
    if (mode !== 'full') return;
    let cancelled = false;

    fetchZuarbeitShareList()
      .then(items => {
        if (!cancelled) setZuarbeitShareList(items);
      })
      .catch(() => {
        if (!cancelled) setZuarbeitShareList([]);
      });

    return () => {
      cancelled = true;
    };
  }, [mode]);

  /** Map Modulnummer -> Modul-Objekt */
  const moduByNr = useMemo(() => {
    const m = new Map<string, RawMod>();
    for (const mod of modules) {
      const key = String(mod?.['Modulnummer'] ?? '').trim();
      if (key) m.set(key, mod);
    }
    return m;
  }, [modules]);

  const modulnrOptions = useMemo(
    () =>
      modules
        .map(m => ({
          value: String(m['Modulnummer']).trim(),
          label: `${String(m['Modulnummer']).trim()} – ${String(
            m['Modulbezeichnung'],
          ).trim()}`,
        }))
        .filter(o => o.value),
    [modules],
  );

  const zuarbeitByModulnr = useMemo(() => {
    const m = new Map<string, ZuarbeitShareItem>();
    for (const item of zuarbeitShareList) {
      const key = normalizeModulnrKey(item?.modul?.modulnr);
      if (key && !m.has(key)) m.set(key, item);
    }
    return m;
  }, [zuarbeitShareList]);

  const handleLvModulnrChange = useCallback((path: string, value: string) => {
    pendingLvModulnrAutofillRef.current.set(path, value);
  }, []);

  const getLvIndexesFromPath = (
    path: string,
  ): { itemIndex: number; lvIndex: number } | null => {
    const match = path.match(/^(\d+)\.dozent\.lehrveranstaltung\.(\d+)\.modulnr$/);
    if (!match) return null;

    const itemIndex = Number(match[1]);
    const lvIndex = Number(match[2]);
    if (
      !Number.isInteger(itemIndex) ||
      itemIndex < 0 ||
      !Number.isInteger(lvIndex) ||
      lvIndex < 0
    ) {
      return null;
    }

    return { itemIndex, lvIndex };
  };

  const applyLvAutofill = useCallback(
    (item: Item, lvIndex: number, rawMod: RawMod): Item => {
      const doz = item?.dozent ?? {};
      const rows = [...(doz.lehrveranstaltung ?? [])];
      const currentLv = rows[lvIndex] ?? {};
      const auto = mapModuleToLv(rawMod);
      let nextLv = mergeLvAutoFill(currentLv, auto);

      const gruppenEmpty = !currentLv?.gruppen || currentLv.gruppen.trim() === '';
      if (gruppenEmpty) {
        const suggested = computeGruppenForNextSemester(nextLv);
        if (suggested) nextLv = { ...nextLv, gruppen: suggested };
      }

      const expectedLfd = String(lvIndex + 1);
      if (nextLv.nummer !== expectedLfd) {
        nextLv = { ...nextLv, nummer: expectedLfd };
      }

      rows[lvIndex] = nextLv;

      const lecturer = extractLecturerFromModule(rawMod);
      let nextDozent: Doz = { ...doz, lehrveranstaltung: rows };
      let filled = false;

      if (!nextDozent.titel && lecturer.titel) {
        nextDozent.titel = lecturer.titel;
        filled = true;
      }
      if (!nextDozent.vorname && lecturer.vorname) {
        nextDozent.vorname = lecturer.vorname;
        filled = true;
      }
      if (!nextDozent.nachname && lecturer.nachname) {
        nextDozent.nachname = lecturer.nachname;
        filled = true;
      }

      return {
        ...item,
        dozent: filled ? nextDozent : { ...doz, lehrveranstaltung: rows },
      };
    },
    [],
  );

  const applyPendingLvAutofill = useCallback(
    (nextData: Model): Model => {
      const pending = pendingLvModulnrAutofillRef.current;
      if (pending.size === 0) return nextData;

      pendingLvModulnrAutofillRef.current = new Map();
      let patched = nextData;

      for (const [path, requestedValue] of pending) {
        const indexes = getLvIndexesFromPath(path);
        if (!indexes) continue;

        const item = patched[indexes.itemIndex];
        const lv = item?.dozent?.lehrveranstaltung?.[indexes.lvIndex];
        if (!item || !lv) continue;

        const previousValue =
          data[indexes.itemIndex]?.dozent?.lehrveranstaltung?.[
            indexes.lvIndex
          ]?.modulnr?.trim() ?? '';
        const currentValue = lv.modulnr?.trim() ?? requestedValue.trim();
        if (!currentValue || currentValue === previousValue) continue;

        const rawMod = moduByNr.get(currentValue);
        if (!rawMod) continue;

        const nextItem = applyLvAutofill(item, indexes.lvIndex, rawMod);
        if (patched === nextData) patched = [...nextData];
        patched[indexes.itemIndex] = nextItem;
      }

      return patched;
    },
    [applyLvAutofill, data, moduByNr],
  );

  const renderers = useMemo(
    () => [
      ...(mode === 'full'
        ? [
            {
              tester: rootDozentenblattArrayTester,
              renderer: LazyRootArrayLayout,
            },
          ]
        : []),
      ...materialRenderers,
      {
        tester: zuarbeitShareLinkTester,
        renderer: (p: any) => (
          <ZuarbeitShareLinkControl
            {...p}
            zuarbeitByModulnr={zuarbeitByModulnr}
          />
        ),
      },
      {
        tester: freeSoloTester,
        renderer: (p: any) => (
          <FreeSoloModulnrControl
            {...p}
            options={modulnrOptions}
            onModulnrChange={handleLvModulnrChange}
          />
        ),
      },
      {
        tester: dozentenForschungstagTester,
        renderer: DozentenForschungstagControl,
      },
      ...(mode === 'full'
        ? [
            {
              tester: dozentenblattNachnameTester,
              renderer: (p: any) => (
                <DozentenblattNachnameControl {...p} dozenten={dozentenList} />
              ),
            },
          ]
        : []),
    ],
    [
      handleLvModulnrChange,
      modulnrOptions,
      mode,
      dozentenList,
      zuarbeitByModulnr,
    ],
  );

  const navigate = useNavigate();
  const haveToken = !!getToken();

  const api = mode === 'stammdaten' ? API_DOZENTEN : API_DOZENTENBLATT;
  const activeUischema =
    mode === 'stammdaten' ? STAMMDATEN_ARRAY_UI : DOZENTENBLATT_ARRAY_UI;
  const pageTitle =
    mode === 'stammdaten' ? 'Dozenten (Stammdaten)' : 'Dozentenblätter';
  const editorBase = mode === 'stammdaten' ? '/dozenten' : '/dozentenblatt';

  const getResponseError = async (res: Response, fallback: string) => {
    let detail = '';

    try {
      const payload = await res.json();
      if (payload?.detail) detail = String(payload.detail);
      else if (payload?.error) detail = String(payload.error);
    } catch {
      try {
        const text = await res.text();
        if (text.trim()) detail = text.trim();
      } catch {
        detail = '';
      }
    }

    return detail
      ? `${fallback}: ${detail}`
      : `${fallback} (HTTP ${res.status})`;
  };

  const load = async () => {
    if (loadInFlightRef.current) return;

    loadInFlightRef.current = true;
    try {
      setStatus('loading');
      setErrorMessage('');
      setSuccessMessage('');
      const items = await fetchNormalizedList(api);
      setData(items);
      idRef.current = items.map(it => it?.id);
      setStatus('idle');
    } catch (err) {
      const message =
        err instanceof Response
          ? await getResponseError(err, 'Laden fehlgeschlagen')
          : err instanceof Error
            ? err.message
            : 'Fehler beim Laden';
      setErrorMessage(message);
      setStatus('error');
    } finally {
      loadInFlightRef.current = false;
    }
  };

  useEffect(() => {
    if (haveToken) load();
  }, [haveToken]);

  const save = async () => {
    if (mode !== 'full' && hasErrors) return;
    try {
      setStatus('saving');
      setErrorMessage('');
      setSuccessMessage('');

      const existingRes = await fetchAuth(api);
      if (!existingRes.ok) {
        throw new Error(
          await getResponseError(
            existingRes,
            'Bestehende Daten konnten nicht geladen werden',
          ),
        );
      }
      const existing: any[] = await existingRes.json();
      const existingIds = new Set(
        (existing ?? []).map(e => e?.id).filter(Boolean),
      );
      const existingById = new Map(
        (existing ?? [])
          .filter(item => item?.id)
          .map(item => [item.id, normalizeItem(normalizeForLoad(item))]),
      );

      let working: Model = data ?? [];

      if (mode === 'full') {
        working = working.map(item => {
          if (item.id) return item;

          const stableId = computeStableId(item);

          if (!stableId) {
            throw new Error(
              'Neue Dozentenblätter brauchen Vorname und Nachname vor dem Speichern.',
            );
          }

          return {
            ...item,

            id: stableId,
          };
        });
      } else {
        working = assignIdsIfMissing(working, existingIds);
      }

      const currentIds = new Set(
        (working ?? []).map(b => b.id).filter(Boolean) as string[],
      );
      const toDelete = Array.from(existingIds).filter(
        id => !currentIds.has(id as string),
      );
      for (const id of toDelete) {
        const res = await fetchAuth(
          `${api}/${encodeURIComponent(id as string)}`,
          {
            method: 'DELETE',
          },
        );

        if (!res.ok) {
          throw new Error(
            await getResponseError(res, `Löschen von ${id} fehlgeschlagen`),
          );
        }
      }

      const updated: Model = [];
      for (const item of working ?? []) {
        const bodyObj = normalizeItem(item);

        if (item.id && existingIds.has(item.id)) {
          const existingObj = existingById.get(item.id);
          if (
            existingObj &&
            stableStringify(existingObj) === stableStringify(bodyObj)
          ) {
            updated.push(bodyObj);
            continue;
          }

          const payload = { ...bodyObj, updatedAt: new Date().toISOString() };
          const res = await fetchAuth(`${api}/${encodeURIComponent(item.id)}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          });
          if (!res.ok) {
            throw new Error(
              await getResponseError(
                res,
                `Speichern von ${item.id} fehlgeschlagen`,
              ),
            );
          }
          const saved = await res.json().catch(() => payload);
          updated.push(saved);
        } else {
          const payload = { ...bodyObj, updatedAt: new Date().toISOString() };
          const res = await fetchAuth(api, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          });
          if (!res.ok) {
            throw new Error(
              await getResponseError(
                res,
                'Neuen Eintrag anlegen fehlgeschlagen',
              ),
            );
          }
          const created = await res.json().catch(() => ({}));
          const effectiveId = (created as any)?.id ?? item.id;
          updated.push({ ...payload, id: effectiveId });
        }
      }

      setData(updated.map(normalizeItem));
      if (api === API_DOZENTEN) {
        dozentenMasterListCache = updated.map(normalizeItem);
      }
      idRef.current = updated.map(it => it?.id);
      setStatus('saved');
      setSuccessMessage('Gespeichert');
      setTimeout(() => setStatus('idle'), 900);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Fehler beim Speichern',
      );
      setStatus('error');
    }
  };

  const addDozentenblatt = () => {
    const nextItem = createEmptyDozentenblatt();
    setData(prev => [...(prev ?? []), nextItem]);
    setStatus('idle');
    setErrorMessage('');
    setSuccessMessage('');
  };

  const generateFromZuarbeit = async () => {
    if (mode !== 'full') return;

    try {
      setStatus('generating');
      setErrorMessage('');
      setSuccessMessage('');

      const res = await fetchAuth(
        apiUrl('/generate-dozentenblaetter-from-zuarbeit'),
        {
          method: 'POST',
        },
      );
      if (!res.ok) {
        throw new Error(
          await getResponseError(
            res,
            'Generieren aus Zuarbeitsblättern fehlgeschlagen',
          ),
        );
      }

      const stats = await res.json();
      const items = await fetchNormalizedList(api);
      setData(items);
      idRef.current = items.map(it => it?.id);
      setSuccessMessage(
        `Aus Zuarbeitsblättern generiert: ${stats.createdCount ?? 0} erstellt, ${stats.updatedCount ?? 0} aktualisiert.`,
      );
      setStatus('saved');
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Generieren aus Zuarbeitsblättern fehlgeschlagen',
      );
      setStatus('error');
    }
  };

  /** jsonforms onChange */
  const handleChange = ({
    data: next,
    errors,
  }: {
    data: any;
    errors?: any[];
  }) => {
    setData(applyPendingLvAutofill(next as Model));
    setHasErrors((errors?.length ?? 0) > 0);
  };

  /** IDs wieder einsetzen, falls JsonForms sie verliert */
  useEffect(() => {
    const src: Model = data ?? [];
    let needPatch = false;
    const patched = src.map((it, idx) => {
      if (!it) return it;
      if (it.id) return it;
      const remembered = idRef.current[idx];
      if (!remembered) return it;
      needPatch = true;
      return { ...it, id: remembered };
    });
    if (needPatch) setData(patched);
    else idRef.current = src.map(it => it?.id);
  }, [data]);

  const buildShareUrl = (id: string) =>
    `${window.location.origin}${editorBase}/${encodeURIComponent(id)}`;

  const copyToClipboard = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      alert('Link kopiert ✅');
    } catch {
      // Fallback z. B. in unsicheren Kontexten
      // eslint-disable-next-line no-alert
      prompt('Zum Kopieren STRG+C drücken und Enter:', text);
    }
  };

  return (
    <Box
      className={mode === 'full' ? 'dozentenblatt-page' : undefined}
      sx={{ maxWidth: 1100, mx: 'auto', p: 2 }}>
      <Typography variant="h5" sx={{ mb: 2 }}>
        {pageTitle}
      </Typography>

      {!haveToken && (
        <Alert severity="info" sx={{ mb: 2 }}>
          Du bist nicht eingeloggt. <a href="/login">Zum Manager-Login</a>
        </Alert>
      )}

      {modulesLoading && (
        <Alert severity="info" sx={{ mb: 2 }}>
          Moduldaten werden geladen…
        </Alert>
      )}
      {!modulesLoading && modulesError && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {modulesError}
        </Alert>
      )}

      {!modulesLoading && !modulesError && (
        <JsonForms
          schema={schema as any}
          uischema={activeUischema as any}
          data={data}
          renderers={renderers}
          cells={materialCells}
          onChange={handleChange}
        />
      )}

      <Stack direction="row" spacing={2} sx={{ mt: 2 }}>
        <Button
          variant="contained"
          onClick={save}
          disabled={
            !haveToken ||
            (mode !== 'full' && hasErrors) ||
            status === 'saving' ||
            status === 'generating' ||
            modulesLoading ||
            !!modulesError
          }>
          Speichern
        </Button>
        <Button
          variant="outlined"
          onClick={load}
          disabled={
            !haveToken ||
            status === 'loading' ||
            status === 'generating' ||
            modulesLoading
          }>
          Neu laden
        </Button>
        <Button
          variant="outlined"
          onClick={downloadDozentenblaetterDocx}
          disabled={
            !haveToken ||
            status === 'loading' ||
            status === 'saving' ||
            status === 'generating'
          }>
          DOCX herunterladen
        </Button>
        <Button
          variant="contained"
          color="error"
          onClick={downloadDozentenblaetterPdf}
          disabled={
            !haveToken ||
            status === 'loading' ||
            status === 'saving' ||
            status === 'generating'
          }>
          PDF herunterladen
        </Button>
        {mode === 'full' && (
          <Button
            variant="outlined"
            onClick={generateFromZuarbeit}
            disabled={
              !haveToken ||
              status === 'loading' ||
              status === 'saving' ||
              status === 'generating'
            }>
            Aus Zuarbeitsblättern generieren
          </Button>
        )}
        {mode === 'full' && (
          <Button
            variant="outlined"
            onClick={addDozentenblatt}
            disabled={
              !haveToken ||
              status === 'loading' ||
              status === 'saving' ||
              status === 'generating'
            }>
            Neues Dozentenblatt
          </Button>
        )}
        {showAddButton && (
          <Button
            variant="outlined"
            onClick={() => navigate('/dozenten/new')}
            disabled={!haveToken || status === 'generating'}>
            Dozent hinzufügen
          </Button>
        )}
      </Stack>

      {status === 'loading' && (
        <Alert sx={{ mt: 2 }} severity="info">
          Lade…
        </Alert>
      )}
      {status === 'saving' && (
        <Alert sx={{ mt: 2 }} severity="info">
          Speichere…
        </Alert>
      )}
      {status === 'generating' && (
        <Alert sx={{ mt: 2 }} severity="info">
          Generiere…
        </Alert>
      )}
      {status === 'saved' && (
        <Alert sx={{ mt: 2 }} severity="success">
          {successMessage || 'Gespeichert'}
        </Alert>
      )}
      {status === 'error' && (
        <Alert sx={{ mt: 2 }} severity="error">
          {errorMessage || 'Fehler beim Laden/Speichern'}
        </Alert>
      )}

      {/* Share-Links */}
      <Box sx={{ mt: 3 }}>
        <Typography variant="subtitle2" sx={{ mb: 1 }}>
          Share-Links (nur Einzel-Editor)
        </Typography>
        {!data?.length && (
          <Typography variant="body2" color="text.secondary">
            Keine Einträge vorhanden.
          </Typography>
        )}
        <ul style={{ marginTop: 8 }}>
          {(data ?? []).map((it, idx) => {
            const id = it?.id?.trim();
            const linkPath = id
              ? `${editorBase}/${encodeURIComponent(id)}`
              : '';
            const fullUrl = id ? buildShareUrl(id) : '';
            const label =
              `${it?.dozent?.nachname ?? 'Eintrag'} ${it?.dozent?.vorname ?? ''}`.trim() ||
              `Eintrag ${idx + 1}`;
            return (
              <li key={idx} style={{ marginBottom: 6 }}>
                {id ? (
                  <>
                    <Link component={RouterLink} to={linkPath}>
                      {label} — {id}
                    </Link>{' '}
                    <Button
                      size="small"
                      onClick={() => copyToClipboard(fullUrl)}>
                      Link kopieren
                    </Button>
                  </>
                ) : (
                  <em>(ohne ID – erst speichern)</em>
                )}
              </li>
            );
          })}
        </ul>
      </Box>
    </Box>
  );
};
