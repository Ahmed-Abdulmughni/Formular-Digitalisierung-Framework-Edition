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
import schema from '../schema.json';
import uischema from '../uischema.json';
import {
  Box,
  Button,
  Alert,
  Stack,
  Typography,
  TextField,
  Autocomplete,
  FormGroup,
  FormControlLabel,
  Checkbox,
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
import { Link as RouterLink } from 'react-router-dom';
import { fetchAuth, getToken } from '../auth';
import { apiUrl } from '../config/api';
import { useModules } from '../hooks/useModules';
import type { RawMod } from '../types/modules';
import type {
  PersonenZuarbeit as Person,
  ZuarbeitItem as Item,
  ZuarbeitModel as Model,
  ZuarbeitModul as Modul,
  Semester,
} from '../types/zuarbeit';
import { normalizeZuarbeitItem, trimStringsDeep } from '../utils/zuarbeit';
import { formatRelativeUpdatedAt } from '../utils/formatRelativeUpdatedAt';
import {
  DozentPersonAutocompleteControl,
  dozentPersonAutocompleteTester,
} from './DozentPersonAutocompleteControl';
import {
  normalizeItem,
  normalizeForLoad,
  computeGruppenForNextSemester,
  getKWOptionsForPlannedSemester,
  mapModuleToForm,
  mergeAutoFill,
  applyLeadersIfNeeded,
  assignIdsIfMissing,
  nextSemester,
  computeSemesterFromDate,
} from '../utils/helpers';
import {
  FreeSoloModulnrControl,
  freeSoloTester,
} from './FreeSoloModulnrControl';
import {
  isLegacyWochenrasterValue,
  normalizeWochenrasterValue,
  WochenrasterGrid,
} from './WochenrasterGrid';

/** ---------- Typen ---------- */
/** ---------- API ---------- */
const API = apiUrl('/Zuarbeit');

// lazy load logic
const iconStyle: any = { float: 'right' };

const appendSearchParts = (parts: string[], value: any) => {
  if (value == null) return;
  if (Array.isArray(value)) {
    value.forEach(v => appendSearchParts(parts, v));
    return;
  }
  if (typeof value === 'object') {
    Object.values(value).forEach(v => appendSearchParts(parts, v));
    return;
  }
  parts.push(String(value));
};

const createZuarbeitSearchText = (item: any): string => {
  const parts: string[] = [];
  const modul = item?.modul ?? {};

  appendSearchParts(parts, item?.id);
  appendSearchParts(parts, modul?.modulnr);
  appendSearchParts(parts, modul?.modulname);
  appendSearchParts(parts, modul?.lehrveranstaltung);
  appendSearchParts(parts, modul?.name);

  for (const role of ['lesende', 'seminarleiter', 'praktikumsleiter']) {
    const persons = Array.isArray(modul?.[role]) ? modul[role] : [];
    for (const person of persons) {
      appendSearchParts(parts, person?.name);
      appendSearchParts(parts, person?.titel);
      const groups = Array.isArray(person?.gruppen) ? person.gruppen : [];
      for (const group of groups) appendSearchParts(parts, group);
    }
  }

  return parts.join(' ').toLowerCase();
};

const formatUpdatedAtTitle = (value?: string): string => {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString('de-DE');
};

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
  const item = Array.isArray(rootData) ? rootData[index] : undefined;
  const updatedAt = item?.updatedAt;
  const updatedAtTitle = formatUpdatedAtTitle(updatedAt);
  const modulnr = item?.modul?.modulnr?.trim() ?? '';
  const modulname = item?.modul?.modulname?.trim() ?? '';
  const zuarbeitLabel =
    [modulnr, modulname].filter(Boolean).join(' — ') ||
    childLabel ||
    `Eintrag ${index + 1}`;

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
      'Möchten Sie dieses Zuarbeitsblatt wirklich löschen?'
    );
    if (!confirmed) return;
    removeItems?.(path, [index])();
  };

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
                <span id={labelHtmlId}>{zuarbeitLabel}</span>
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
          <>
            <JsonFormsDispatch
              enabled={enabled}
              schema={schema}
              uischema={foundUISchema}
              path={childPath}
              key={childPath}
              renderers={renderers}
              cells={cells}
            />

            <Box sx={{ mt: 2, display: 'flex', justifyContent: 'flex-start' }}>
              <Button
                variant="contained"
                onClick={event => {
                  event.stopPropagation();
                  config?.onSaveZuarbeit?.();
                }}
                disabled={Boolean(config?.saveZuarbeitDisabled)}>
                Speichern
              </Button>
            </Box>
          </>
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
  const filterText = String(config?.zuarbeitFilter ?? '')
    .trim()
    .toLowerCase();
  const rootArray = Array.isArray(ctx.core?.data) ? ctx.core.data : [];
  const visibleIndexes = useMemo(
    () =>
      Array.from({ length: data }, (_, index) => index).filter(
        index =>
          !filterText ||
          createZuarbeitSearchText(rootArray[index]).includes(filterText),
      ),
    [data, filterText, rootArray],
  );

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
        {visibleIndexes.length > 0 ? (
          visibleIndexes.map(index => (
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
        ) : filterText ? (
          <p>Keine passenden Zuarbeitsblätter gefunden.</p>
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

const rootZuarbeitArrayTester = rankWith(
  100,
  (uischema, schema) =>
    uischema?.type === 'Control' &&
    (uischema as any).scope === '#' &&
    (schema as any)?.type === 'array' &&
    (schema as any)?.items?.type === 'object',
);

/** ---------- Custom Control: KW-Checkboxen ---------- */
type KWProps = {
  data: any;
  handleChange: (path: string, value: any) => void;
  path: string;
  label?: string;
  enabled?: boolean;
};

const KwHinweiseControlBase = ({
  data,
  handleChange,
  path,
  label = 'KW-Hinweise',
  enabled = true,
}: KWProps) => {
  const plannedSemester = nextSemester(computeSemesterFromDate());
  const options = useMemo(
    () => getKWOptionsForPlannedSemester(plannedSemester),
    [plannedSemester],
  );
  const selectedSet = useMemo(() => {
    const set = new Set<string>();
    const s = String(data ?? '').trim();
    if (!s) return set;
    for (const part of s
      .split(',')
      .map(p => p.trim())
      .filter(Boolean)) {
      set.add(part.toUpperCase());
    }
    return set;
  }, [data]);

  const toggle = (code: string) => {
    const next = new Set(selectedSet);
    if (next.has(code)) next.delete(code);
    else next.add(code);
    const out = options.filter(o => next.has(o)).join(', ');
    handleChange(path, out);
  };

  return (
    <Box sx={{ border: '1px solid #e0c7c7ff', borderRadius: 1.5, p: 1.5 }}>
      <Typography variant="subtitle2" sx={{ mb: 1 }}>
        {label}
      </Typography>
      <FormGroup row>
        {options.map(code => (
          <FormControlLabel
            key={code}
            control={
              <Checkbox
                size="small"
                disabled={!enabled}
                checked={selectedSet.has(code)}
                onChange={() => toggle(code)}
              />
            }
            label={code}
            sx={{ mr: 1.5 }}
          />
        ))}
      </FormGroup>
    </Box>
  );
};

const KwHinweiseControl = withJsonFormsControlProps(KwHinweiseControlBase);
const kwHinweiseTester = rankWith(
  6,
  and(
    uiTypeIs('Control'),
    scopeEndsWith('kwHinweise'),
    schemaMatches(s => (s as any)?.type === 'string'),
  ),
);

type WochenrasterControlProps = {
  data: any;
  handleChange: (path: string, value: any) => void;
  path: string;
  enabled?: boolean;
};

const WochenrasterControlBase = ({
  data,
  handleChange,
  path,
  enabled = true,
}: WochenrasterControlProps) => {
  useEffect(() => {
    if (isLegacyWochenrasterValue(data)) {
      handleChange(path, normalizeWochenrasterValue(data));
    }
  }, [data, handleChange, path]);

  return (
    <WochenrasterGrid
      value={data}
      disabled={!enabled}
      onChange={next => handleChange(path, next)}
    />
  );
};

const WochenrasterControl = withJsonFormsControlProps(WochenrasterControlBase);
const wochenrasterTester = rankWith(
  7,
  and(
    uiTypeIs('Control'),
    scopeEndsWith('wochenraster'),
    schemaMatches(s => (s as any)?.type === 'object'),
  ),
);

/** ---------- Custom Control: Planungshinweise ---------- */
type PlanProps = {
  data: any;
  handleChange: (path: string, value: any) => void;
  path: string;
  label?: string;
  enabled?: boolean;
};

const PLAN_OPTIONS: { id: string; label: string; text: string }[] = [
  {
    id: 'even-odd-balanced',
    label:
      'gleichmäßige Verteilung von Vorlesungen und Seminaren auf gerade und ungerade Wochen.',
    text: 'gleichmäßige Verteilung von Vorlesungen und Seminaren auf gerade und ungerade Wochen.',
  },
  {
    id: 'split-weeks',
    label: 'Vorlesungen in der einen und Seminare in der anderen Woche.',
    text: 'Vorlesungen in der einen und Seminare in der anderen Woche.',
  },
  {
    id: 'block-yes',
    label:
      'Blockplanung (2 x 90 min hintereinander) von Vorlesungen, Seminaren oder Praktika einer Seminargruppe.',
    text: 'Blockplanung (2 x 90 min hintereinander) von Vorlesungen, Seminaren oder Praktika einer Seminargruppe.',
  },
  {
    id: 'block-no',
    label: 'keine Blockplanung in einer Seminargruppe.',
    text: 'keine Blockplanung in einer Seminargruppe.',
  },
  {
    id: 'lecture-before-seminar',
    label: 'Vorlesung zwingend vor Seminar.',
    text: 'Vorlesung zwingend vor Seminar.',
  },
];

const PlanungshinweiseControlBase = ({
  data,
  handleChange,
  path,
  label = 'Planungshinweise',
  enabled = true,
}: PlanProps) => {
  const selectedArray = useMemo(() => {
    if (Array.isArray(data)) {
      return PLAN_OPTIONS.map((_, index) => Boolean(data[index]));
    }

    if (typeof data === 'string') {
      return PLAN_OPTIONS.map(o => data.includes(o.text));
    }

    return PLAN_OPTIONS.map(() => false);
  }, [data]);

  useEffect(() => {
    if (!Array.isArray(data)) {
      handleChange(path, selectedArray);
    }
  }, [data, handleChange, path, selectedArray]);

  const toggle = (index: number) => {
    const next = [...selectedArray];
    next[index] = !next[index];
    handleChange(path, next);
  };

  return (
    <Box sx={{ border: '1px solid #e0e0e0', borderRadius: 1.5, p: 1.5 }}>
      <Typography variant="subtitle2" sx={{ mb: 1 }}>
        {label}
      </Typography>
      <FormGroup>
        {PLAN_OPTIONS.map((o, index) => (
          <FormControlLabel
            key={o.id}
            control={
              <Checkbox
                size="small"
                disabled={!enabled}
                checked={selectedArray[index]}
                onChange={() => toggle(index)}
              />
            }
            label={o.label}
            sx={{ mr: 1.5 }}
          />
        ))}
      </FormGroup>
    </Box>
  );
};

const PlanungshinweiseControl = withJsonFormsControlProps(
  PlanungshinweiseControlBase,
);
const planungshinweiseTester = rankWith(
  6,
  and(
    uiTypeIs('Control'),
    scopeEndsWith('planungshinweise'),
    schemaMatches(s => {
      const schema = s as any;
      return (
        schema?.type === 'string' ||
        schema?.type === 'array' ||
        schema?.oneOf?.some((option: any) => option?.type === 'string') ||
        schema?.oneOf?.some((option: any) => option?.type === 'array')
      );
    }),
  ),
);
const downloadZuarbeitsblaetterDocx = async () => {
  const res = await fetchAuth(
    apiUrl('/generate-zuarbeitsblaetter-docx'),
    {
      method: 'POST',
    },
  );

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    console.error('[DOCX download failed]', {
      status: res.status,
      statusText: res.statusText,
      text,
    });
    alert(`DOCX-Erzeugung fehlgeschlagen\nHTTP ${res.status}\n${text}`);
    return;
  }

  const blob = await res.blob();
  const url = window.URL.createObjectURL(blob);

  const a = document.createElement('a');
  a.href = url;
  a.download = 'zuarbeitsblaetter_docx.zip';
  document.body.appendChild(a);
  a.click();
  a.remove();

  window.URL.revokeObjectURL(url);
};

const downloadZuarbeitsblaetterPdf = async () => {
  const res = await fetchAuth(
    apiUrl('/generate-zuarbeitsblaetter-pdf'),
    {
      method: 'POST',
    },
  );

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    console.error('[PDF download failed]', {
      status: res.status,
      statusText: res.statusText,
      text,
    });
    alert(`PDF-Erzeugung fehlgeschlagen\nHTTP ${res.status}\n${text}`);
    return;
  }

  const blob = await res.blob();
  const url = window.URL.createObjectURL(blob);

  const a = document.createElement('a');
  a.href = url;
  a.download = 'zuarbeitsblaetter_pdf.zip';
  document.body.appendChild(a);
  a.click();
  a.remove();

  window.URL.revokeObjectURL(url);
};

/** ---------- Komponente ---------- */
export const JsonFormsDemo = () => {
  const [data, setData] = useState<Model>([]);
  const [zuarbeitFilter, setZuarbeitFilter] = useState('');
  const [hasErrors, setHasErrors] = useState(false);
  const [status, setStatus] = useState<
    'idle' | 'loading' | 'saving' | 'saved' | 'error'
  >('idle');
  const [errorMessage, setErrorMessage] = useState('');

  const idRef = useRef<(string | undefined)[]>([]);
  const loadedIdsRef = useRef<Set<string>>(new Set());
  const pendingModulnrAutofillRef = useRef<Map<string, string>>(new Map());
  const {
    modules,
    loading: modulesLoading,
    error: modulesError,
  } = useModules();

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
          label: `${String(m['Modulnummer']).trim()} – ${String(m['Modulbezeichnung']).trim()}`,
        }))
        .filter(o => o.value),
    [modules],
  );

  const handleModulnrChange = useCallback((path: string, value: string) => {
    pendingModulnrAutofillRef.current.set(path, value);
  }, []);

  const getItemIndexFromPath = (path: string): number | null => {
    const match = path.match(/^(\d+)(?:\.|$)/);
    if (!match) return null;
    const index = Number(match[1]);
    return Number.isInteger(index) && index >= 0 ? index : null;
  };

  const applyModuleAutofill = useCallback(
    (item: Item, rawMod: RawMod): Item => {
      const auto = mapModuleToForm(rawMod);
      let merged = mergeAutoFill(item, auto);
      merged = applyLeadersIfNeeded(merged, auto, rawMod);

      const prevSuggested = computeGruppenForNextSemester(item.modul);
      const userTouched =
        !!item.modul?.gruppen && item.modul.gruppen.trim() !== prevSuggested;
      const nextGroups = userTouched
        ? item.modul!.gruppen
        : computeGruppenForNextSemester(merged.modul);

      return {
        ...merged,
        modul: { ...(merged.modul ?? {}), gruppen: nextGroups },
      };
    },
    [],
  );

  const applyPendingModulnrAutofill = useCallback(
    (nextData: Model): Model => {
      const pending = pendingModulnrAutofillRef.current;
      if (pending.size === 0) return nextData;

      pendingModulnrAutofillRef.current = new Map();
      let patched = nextData;

      for (const [path, requestedValue] of pending) {
        const index = getItemIndexFromPath(path);
        if (index == null) continue;

        const item = patched[index];
        if (!item) continue;

        const previousValue = data[index]?.modul?.modulnr?.trim() ?? '';
        const currentValue = item?.modul?.modulnr?.trim() ?? requestedValue.trim();
        if (!currentValue || currentValue === previousValue) continue;

        const rawMod = moduByNr.get(currentValue);
        if (!rawMod) continue;

        const nextItem = applyModuleAutofill(item, rawMod);
        if (nextItem === item) continue;

        if (patched === nextData) patched = [...nextData];
        patched[index] = nextItem;
      }

      return patched;
    },
    [applyModuleAutofill, data, moduByNr],
  );

  const renderers = useMemo(() => {
    return [
      {
        tester: rootZuarbeitArrayTester,
        renderer: LazyRootArrayLayout,
      },
      ...materialRenderers,

      {
        tester: freeSoloTester,
        renderer: (p: any) => (
          <FreeSoloModulnrControl
            {...p}
            options={modulnrOptions}
            onModulnrChange={handleModulnrChange}
          />
        ),
      },
      {
        tester: dozentPersonAutocompleteTester,
        renderer: (p: any) => <DozentPersonAutocompleteControl {...p} />,
      },
      {
        tester: wochenrasterTester,
        renderer: (p: any) => <WochenrasterControl {...p} />,
      },
      {
        tester: planungshinweiseTester,
        renderer: (p: any) => <PlanungshinweiseControl {...p} />,
      },
    ];
  }, [handleModulnrChange, modulnrOptions]);

  const haveToken = !!getToken();

  const syncLoadedIdsRef = (items: Model) => {
    loadedIdsRef.current = new Set(
      (items ?? [])
        .map(item => item?.id?.trim())
        .filter((id): id is string => Boolean(id)),
    );
  };

  const sameStringSet = (a: Set<string>, b: Set<string>) =>
    a.size === b.size && Array.from(a).every(value => b.has(value));

  const validateZuarbeitIdsForSave = (items: Model) => {
    for (let index = 0; index < (items ?? []).length; index += 1) {
      const item = items[index];
      const id = item?.id?.trim() ?? '';
      if (!id) {
        throw new Error(
          `Zuarbeitsblatt ${index + 1} hat keine ID. Bitte Modulnummer und Dozent:in auswählen oder neu laden.`,
        );
      }
      if (id.toLowerCase() === 'unknown') {
        throw new Error(
          `Zuarbeitsblatt ${index + 1} hat die ungueltige ID "unknown". Bitte neu laden oder die ID in GitLab korrigieren.`,
        );
      }
    }
  };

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

  /** Laden – nur mit Token */
  const load = async () => {
    try {
      setStatus('loading');
      setErrorMessage('');
      const res = await fetchAuth(API);
      if (!res.ok)
        throw new Error(await getResponseError(res, 'Laden fehlgeschlagen'));
      const raw = await res.json();
      const receivedCount = Array.isArray(raw) ? raw.length : raw ? 1 : 0;

      const items: Item[] = (Array.isArray(raw) ? raw : [raw])
        .filter(Boolean)
        .map((inObj: any) => normalizeForLoad(inObj));

      console.info('[Zuarbeit][frontend][JsonFormsDemo][load]', {
        receivedCount,
        normalizedCount: items.length,
      });

      setData(items);
      idRef.current = items.map(it => it?.id);
      syncLoadedIdsRef(items);
      setStatus('idle');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Fehler beim Laden');
      setStatus('error');
    }
  };

  useEffect(() => {
    if (haveToken) load();
  }, [haveToken]);

  /** Speichern – nur mit Token */
  const save = async () => {
    if (hasErrors) return;
    try {
      setStatus('saving');
      setErrorMessage('');

      // existierende IDs laden
      const existingRes = await fetchAuth(API);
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
      if (!sameStringSet(loadedIdsRef.current, existingIds)) {
        throw new Error(
          'Daten wurden in GitLab geaendert. Bitte neu laden, bevor du speicherst.',
        );
      }
      const existingById = new Map(
        (existing ?? [])
          .filter(item => item?.id)
          .map(item => [item.id, normalizeItem(normalizeForLoad(item))]),
      );

      // Arbeitskopie
      let working: Model = data ?? [];

      // Fehlende IDs vergeben; bestehende behalten
      working = assignIdsIfMissing(working, existingIds);
      validateZuarbeitIdsForSave(working);

      // Diff: Deletes
      const currentIds = new Set(
        (working ?? []).map(b => b.id).filter(Boolean) as string[],
      );
      const toDelete = Array.from(existingIds).filter(
        id => !currentIds.has(id as string),
      );
      for (const id of toDelete) {
        const res = await fetchAuth(
          `${API}/${encodeURIComponent(id as string)}`,
          {
            method: 'DELETE',
          },
        );

        if (res.status === 404) {
          console.warn('[Zuarbeit][frontend][delete-already-missing]', { id });
          continue;
        }

        if (!res.ok) {
          throw new Error(
            await getResponseError(res, `Löschen von ${id} fehlgeschlagen`),
          );
        }
      }

      // Upsert
      const updated: Model = [];
      for (const item of working ?? []) {
        const bodyObj = normalizeItem(item); // hier wird „sauber“ gemacht

        if (item.id && existingIds.has(item.id)) {
          const existingObj = existingById.get(item.id);
          if (
            existingObj &&
            JSON.stringify(existingObj) === JSON.stringify(bodyObj)
          ) {
            updated.push(bodyObj);
            continue;
          }

          const payload = { ...bodyObj, updatedAt: new Date().toISOString() };
          const res = await fetchAuth(`${API}/${encodeURIComponent(item.id)}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          });
          if (!res.ok)
            throw new Error(
              await getResponseError(
                res,
                `Speichern von ${item.id} fehlgeschlagen`,
              ),
            );
          const saved = await res.json().catch(() => payload);
          updated.push(saved);
        } else {
          const payload = { ...bodyObj, updatedAt: new Date().toISOString() };
          const res = await fetchAuth(API, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          });
          if (!res.ok)
            throw new Error(
              await getResponseError(
                res,
                'Neuen Eintrag anlegen fehlgeschlagen',
              ),
            );
          const created = await res.json().catch(() => ({}));
          const effectiveId = item.id ?? (created as any)?.id;
          updated.push({ ...payload, id: effectiveId });
        }
      }

      const normalizedUpdated = updated.map(normalizeItem);
      setData(normalizedUpdated);
      idRef.current = normalizedUpdated.map(it => it?.id);
      syncLoadedIdsRef(normalizedUpdated);
      setStatus('saved');
      setTimeout(() => setStatus('idle'), 900);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Fehler beim Speichern',
      );
      setStatus('error');
    }
  };

  /** onChange – nur übernehmen, keine Auto-Logik hier */
  const handleChange = ({
    data: next,
    errors,
  }: {
    data: any;
    errors?: any[];
  }) => {
    if (!Array.isArray(next)) return;

    setData(applyPendingModulnrAutofill(next as Model));
  };

  const addZuarbeitsblatt = () => {
    setData(prev => [...(prev ?? []), normalizeForLoad({})]);
    setStatus('idle');
    setErrorMessage('');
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
    if (needPatch) {
      setData(patched);
    } else {
      idRef.current = src.map(it => it?.id);
    }
  }, [data]);

  const buildShareUrl = (id: string) =>
    `${window.location.origin}/zuarbeit/${encodeURIComponent(id)}`;
  const copyToClipboard = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      alert('Link kopiert ✅');
    } catch {
      prompt('Zum Kopieren STRG+C drücken und Enter:', text);
    }
  };

  return (
    <Box
      className="zuarbeitsblatt-page"
      sx={{ maxWidth: 1100, mx: 'auto', p: 2 }}>
      {!haveToken && (
        <Alert severity="info" sx={{ mb: 2 }}>
          Du bist nicht eingeloggt. <a href="/login">Zum Manager-Login</a>
        </Alert>
      )}

      {modulesLoading && (
        <Alert sx={{ mb: 2 }} severity="info">
          Moduldaten werden geladen…
        </Alert>
      )}
      {!modulesLoading && modulesError && (
        <Alert sx={{ mb: 2 }} severity="error">
          {modulesError}
        </Alert>
      )}

      {!modulesLoading && !modulesError && (
        <TextField
          label="Filter nach Modulnummer oder Name"
          placeholder="z.B. C114, Schwarz, Modellierung"
          value={zuarbeitFilter}
          onChange={event => setZuarbeitFilter(event.target.value)}
          fullWidth
          size="small"
          sx={{ mb: 2 }}
        />
      )}

      {!modulesLoading && !modulesError && (
        <JsonForms
          schema={schema as any}
          uischema={uischema as any}
          data={data}
          renderers={renderers}
          cells={materialCells}
          onChange={handleChange}
          config={{
            zuarbeitFilter,
            onSaveZuarbeit: save,
            saveZuarbeitDisabled:
              !haveToken ||
              hasErrors ||
              status === 'saving' ||
              modulesLoading ||
              !!modulesError,
          }}
        />
      )}

      <Stack direction="row" spacing={2} sx={{ mt: 2 }}>
        <Button
          variant="contained"
          onClick={save}
          disabled={
            !haveToken ||
            hasErrors ||
            status === 'saving' ||
            modulesLoading ||
            !!modulesError
          }>
          Speichern
        </Button>
        <Button
          variant="outlined"
          onClick={load}
          disabled={!haveToken || status === 'loading' || modulesLoading}>
          Neu laden
        </Button>
        <Button
          variant="outlined"
          onClick={addZuarbeitsblatt}
          disabled={
            !haveToken ||
            status === 'loading' ||
            status === 'saving' ||
            modulesLoading ||
            !!modulesError
          }>
          Neues Zuarbeitsblatt
        </Button>
        <Button
          variant="outlined"
          onClick={downloadZuarbeitsblaetterDocx}
          disabled={!haveToken}>
          DOCX herunterladen
        </Button>
        <Button
          variant="outlined"
          color="error"
          onClick={downloadZuarbeitsblaetterPdf}
          disabled={!haveToken}>
          PDF herunterladen
        </Button>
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
      {status === 'saved' && (
        <Alert sx={{ mt: 2 }} severity="success">
          Gespeichert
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
            const linkPath = id ? `/zuarbeit/${encodeURIComponent(id)}` : '';
            const fullUrl = id ? buildShareUrl(id) : '';
            const label = it?.modul?.modulnr || `Eintrag ${idx + 1}`;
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
