import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { JsonForms } from '@jsonforms/react';
import { materialCells, materialRenderers } from '@jsonforms/material-renderers';

import autofillSchema from '../schemaAutofill.json';
import autofillUiSchema from '../uischemaAutofill.json';
import { useModules } from '../hooks/useModules';
import { saveModules } from '../services/modules';
import type { RawMod } from '../types/modules';

import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Alert,
  Box,
  Button,
  Divider,
  IconButton,
  Stack,
  Tooltip,
  Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';

type AutofillModel = RawMod[];

const getSemesterNumber = (value: unknown): number | null => {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }

  const text = String(value ?? '').trim();
  if (!text) {
    return null;
  }

  const match = text.match(/\d+/);
  if (!match) {
    return null;
  }

  const parsed = Number(match[0]);
  return Number.isFinite(parsed) ? parsed : null;
};

const formatSemesterLabel = (value: unknown) => {
  const semester = getSemesterNumber(value);
  return semester === null ? 'Fachsemester: —' : `Fachsemester: ${semester}`;
};

const normalizeModuleNumber = (value: unknown): string =>
  String(value ?? '').trim().toUpperCase();

const findDuplicateModuleNumbers = (modules: RawMod[]): string[] => {
  const seen = new Set<string>();
  const duplicates = new Set<string>();

  for (const moduleEntry of modules) {
    const moduleNumber = normalizeModuleNumber(moduleEntry?.Modulnummer);
    if (!moduleNumber) continue;

    if (seen.has(moduleNumber)) {
      duplicates.add(moduleNumber);
      continue;
    }

    seen.add(moduleNumber);
  }

  return Array.from(duplicates);
};

const getModulesFromSaveResult = (result: unknown): RawMod[] | null => {
  if (Array.isArray(result)) {
    return result as RawMod[];
  }

  if (result && typeof result === 'object') {
    const payload = result as { modules?: unknown; data?: unknown };
    if (Array.isArray(payload.modules)) {
      return payload.modules as RawMod[];
    }
    if (Array.isArray(payload.data)) {
      return payload.data as RawMod[];
    }
  }

  return null;
};

const downloadJson = (obj: unknown, filename: string) => {
  const blob = new Blob([JSON.stringify(obj, null, 2)], {
    type: 'application/json',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
};

const createEmptyModule = (): RawMod => ({
  Modulnummer: '',
  Modulbezeichnung: '',
  Fakultät: '',
  Niveau: '',
  Fachsemester: '',
  Dauer: '',
  Turnus: '',
  Workload: 0,
  Modultyp: '',
  ZusammenMit: [],
  Modulverantwortliche: {
    Anrede: '',
    Vorname: '',
    Nachname: '',
  },
  Lehrveranstaltungen: {
    SWS_V: 0,
    SWS_S: 0,
    SWS_P: 0,
    SWS_gesamt: 0,
  },
});

type ErrorBoundaryProps = { children: React.ReactNode };
type ErrorBoundaryState = { hasError: boolean; message?: string };

class JsonFormsErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, message: undefined };
  }

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return {
      hasError: true,
      message: error instanceof Error ? error.message : String(error),
    };
  }

  componentDidCatch(error: unknown, info: unknown) {
    console.error('JsonForms Error details:', { error, info });
  }

  render() {
    if (this.state.hasError) {
      return (
        <Alert severity="error" sx={{ mt: 2 }}>
          <Typography variant="subtitle2" sx={{ mb: 1 }}>
            Fehler beim Rendern des Formulars
          </Typography>
          <Typography variant="body2">
            {this.state.message || 'Unbekannter Fehler innerhalb von JsonForms.'}
          </Typography>
        </Alert>
      );
    }
    return this.props.children;
  }
}

type ModuleAccordionRowProps = {
  index: number;
  moduleEntry: RawMod;
  rowId: string;
  expanded: boolean;
  detailSchema: unknown;
  detailUiSchema: unknown;
  onToggle: (index: number, expanded: boolean) => void;
  onDelete: (index: number) => void;
  onModuleChange: (index: number, nextItem: RawMod, hasErrors: boolean) => void;
  onExpandedRender: (index: number) => void;
};

const ModuleAccordionRow = React.memo(function ModuleAccordionRow({
  index,
  moduleEntry,
  rowId,
  expanded,
  detailSchema,
  detailUiSchema,
  onToggle,
  onDelete,
  onModuleChange,
  onExpandedRender,
}: ModuleAccordionRowProps) {
  const modulnummer = String(moduleEntry?.Modulnummer ?? '').trim();
  const modulbezeichnung = String(moduleEntry?.Modulbezeichnung ?? '').trim();
  const title =
    modulnummer || modulbezeichnung
      ? [modulnummer, modulbezeichnung].filter(Boolean).join(' - ')
      : 'Neues Modul';
  const subtitle = formatSemesterLabel(moduleEntry?.Fachsemester);

  const handleAccordionChange = useCallback(
    (_event: React.SyntheticEvent, nextExpanded: boolean) => {
      onToggle(index, nextExpanded);
    },
    [index, onToggle]
  );

  const handleDelete = useCallback(() => {
    const confirmed = window.confirm(
      'Möchten Sie dieses Modul wirklich löschen?'
    );
    if (!confirmed) return;
    onDelete(index);
  }, [index, onDelete]);

  const handleJsonFormsChange = useCallback(
    ({ data: next, errors }: { data: unknown; errors?: unknown[] }) => {
      if (next && typeof next === 'object' && !Array.isArray(next)) {
        onModuleChange(index, next as RawMod, (errors?.length ?? 0) > 0);
      } else {
        onModuleChange(index, moduleEntry, (errors?.length ?? 0) > 0);
      }
    },
    [index, moduleEntry, onModuleChange]
  );

  useEffect(() => {
    if (expanded) {
      onExpandedRender(index);
    }
  }, [expanded, index, onExpandedRender]);

  return (
    <Accordion
      id={rowId}
      tabIndex={-1}
      expanded={expanded}
      onChange={handleAccordionChange}
      disableGutters
      sx={{
        border: '1px solid',
        borderColor: 'divider',
        borderRadius: 1,
        '&:before': { display: 'none' },
      }}
    >
      <AccordionSummary
        expandIcon={<ExpandMoreIcon />}
        sx={{
          alignItems: 'center',
          '& .MuiAccordionSummary-content': {
            alignItems: 'center',
          },
        }}
      >
        <Box sx={{ minWidth: 0, flex: 1 }}>
          <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
            {title}
          </Typography>
          <Typography variant="body2" color="text.secondary" noWrap>
            {subtitle}
          </Typography>
        </Box>
      </AccordionSummary>

      {expanded && (
        <AccordionDetails sx={{ pt: 0, pb: 2 }}>
          <Divider sx={{ mb: 2 }} />
          <Stack direction="row" justifyContent="flex-end" sx={{ mb: 2 }}>
            <Tooltip title="Modul entfernen">
              <IconButton onClick={handleDelete} size="small">
                <DeleteOutlineIcon fontSize="small" />
              </IconButton>
            </Tooltip>
          </Stack>
          <JsonForms
            schema={detailSchema as any}
            uischema={detailUiSchema as any}
            data={moduleEntry}
            renderers={materialRenderers}
            cells={materialCells}
            onChange={handleJsonFormsChange}
            validationMode="NoValidation"
          />
        </AccordionDetails>
      )}
    </Accordion>
  );
});

export const AutofillManager = () => {
  const mountTimeRef = useRef(performance.now());
  const modulesLoadedRef = useRef(false);
  const firstVisibleRenderRef = useRef(false);
  const expandRequestedAtRef = useRef<number | null>(null);
  const hasExplicitDeletionRef = useRef(false);
  const nextRowKeyRef = useRef(0);
  const newRowKeysRef = useRef<Set<string>>(new Set());
  const pendingFocusRowKeyRef = useRef<string | null>(null);
  const savingRef = useRef(false);

  const { modules, loading, error, warning } = useModules();
  const serverDataRef = useRef<AutofillModel>([]);
  const hasInitializedRef = useRef(false);
  const shouldSyncFromServerRef = useRef(false);

  const [data, setData] = useState<AutofillModel>([]);
  const [rowKeys, setRowKeys] = useState<string[]>([]);
  const [expandedIndex, setExpandedIndex] = useState<number | false>(false);
  const [hasErrors, setHasErrors] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved' | 'exported'>('idle');
  const [saveError, setSaveError] = useState('');

  const createRowKey = useCallback(() => {
    const key = `module-row-${nextRowKeyRef.current}`;
    nextRowKeyRef.current += 1;
    return key;
  }, []);

  useEffect(() => {
    console.log('[Autofill][timing] page mount start');
  }, []);

  useEffect(() => {
    if (!loading && Array.isArray(modules) && !modulesLoadedRef.current) {
      modulesLoadedRef.current = true;
      console.log(
        `[Autofill][timing] modules loaded after ${(performance.now() - mountTimeRef.current).toFixed(1)}ms (${modules.length} modules)`
      );
    }
  }, [loading, modules]);

  useEffect(() => {
    if (!Array.isArray(modules)) return;
    if (!hasInitializedRef.current || shouldSyncFromServerRef.current) {
      serverDataRef.current = modules;
      setData(modules);
      setRowKeys(modules.map(() => createRowKey()));
      newRowKeysRef.current.clear();
      setDirty(false);
      hasExplicitDeletionRef.current = false;
      hasInitializedRef.current = true;
      shouldSyncFromServerRef.current = false;
      setExpandedIndex((current) => {
        if (modules.length === 0) return false;
        if (typeof current === 'number' && current < modules.length) return current;
        return false;
      });
    }
  }, [createRowKey, modules]);

  const moduleItemSchema = useMemo(
    () =>
      (autofillSchema as {
        properties?: { modules?: { items?: unknown } };
      })?.properties?.modules?.items ?? {},
    []
  );

  const moduleDetailUiSchema = useMemo(
    () =>
      (autofillUiSchema as {
        options?: { detail?: unknown };
      })?.options?.detail ?? { type: 'VerticalLayout', elements: [] },
    []
  );

  const canRender =
    Array.isArray(data) &&
    (moduleItemSchema as { type?: string })?.type === 'object' &&
    (moduleDetailUiSchema as { type?: string })?.type === 'VerticalLayout';

  const sortedModules = useMemo(
    () =>
      data
        .map((moduleEntry, index) => ({
          index,
          moduleEntry,
          rowKey: rowKeys[index] ?? `module-row-fallback-${index}`,
          isNew: newRowKeysRef.current.has(rowKeys[index] ?? ''),
          semester: getSemesterNumber(moduleEntry?.Fachsemester),
          modulnummer: String(moduleEntry?.Modulnummer ?? '').trim(),
          modulbezeichnung: String(moduleEntry?.Modulbezeichnung ?? '').trim(),
        }))
        .sort((a, b) => {
          if (a.isNew !== b.isNew) {
            return a.isNew ? -1 : 1;
          }
          if (a.isNew && b.isNew) {
            return a.index - b.index;
          }

          if (a.semester === null && b.semester !== null) {
            return 1;
          }
          if (a.semester !== null && b.semester === null) {
            return -1;
          }
          if (a.semester !== null && b.semester !== null && a.semester !== b.semester) {
            return a.semester - b.semester;
          }

          const modulnummerCompare = a.modulnummer.localeCompare(b.modulnummer, 'de', {
            numeric: true,
            sensitivity: 'base',
          });
          if (modulnummerCompare !== 0) {
            return modulnummerCompare;
          }

          const modulbezeichnungCompare = a.modulbezeichnung.localeCompare(b.modulbezeichnung, 'de', {
            sensitivity: 'base',
          });
          if (modulbezeichnungCompare !== 0) {
            return modulbezeichnungCompare;
          }

          return a.index - b.index;
        }),
    [data, rowKeys]
  );

  useEffect(() => {
    if (canRender && !loading && !error && !firstVisibleRenderRef.current) {
      firstVisibleRenderRef.current = true;
      console.log(
        `[Autofill][timing] first visible render after ${(performance.now() - mountTimeRef.current).toFixed(1)}ms`
      );
    }
  }, [canRender, loading, error]);

  const handleExpandedRender = useCallback((index: number) => {
    if (expandRequestedAtRef.current !== null) {
      console.log(
        `[Autofill][timing] module ${index + 1} expanded render after ${(performance.now() - expandRequestedAtRef.current).toFixed(1)}ms`
      );
      expandRequestedAtRef.current = null;
    }
  }, []);

  const handleModuleChange = useCallback(
    (index: number, nextItem: RawMod, nextHasErrors: boolean) => {
      setData((prev) => {
        if (prev[index] === nextItem) {
          return prev;
        }
        const next = prev.slice();
        next[index] = nextItem;
        return next;
      });
      setDirty(true);
      setHasErrors(nextHasErrors);
      setSaveError('');
    },
    []
  );

  const handleToggle = useCallback((index: number, expanded: boolean) => {
    if (expanded) {
      expandRequestedAtRef.current = performance.now();
      console.log(`[Autofill][timing] expand requested for module ${index + 1}`);
      setExpandedIndex(index);
      return;
    }

    setExpandedIndex((current) => (current === index ? false : current));
  }, []);

  const handleAddModule = useCallback(() => {
    const newKey = createRowKey();
    newRowKeysRef.current.add(newKey);
    pendingFocusRowKeyRef.current = newKey;
    setData((prev) => [createEmptyModule(), ...prev]);
    setRowKeys((prev) => [newKey, ...prev]);
    setExpandedIndex(0);
    setDirty(true);
    setSaveError('');
  }, [createRowKey]);

  const handleDeleteModule = useCallback(
    (index: number) => {
      setData((prev) => {
        const next = prev.filter((_, itemIndex) => itemIndex !== index);
        return next;
      });
      setRowKeys((prev) => {
        const deletedKey = prev[index];
        if (deletedKey) {
          newRowKeysRef.current.delete(deletedKey);
        }
        return prev.filter((_, itemIndex) => itemIndex !== index);
      });

      setExpandedIndex((current) => {
        if (current === index) {
          return false;
        }
        if (typeof current === 'number' && current > index) {
          return current - 1;
        }
        return current;
      });

      hasExplicitDeletionRef.current = true;
      setDirty(true);
      setSaveError('');
    },
    []
  );

  const reset = useCallback(() => {
    if (savingRef.current) return;

    setData(serverDataRef.current);
    setRowKeys(serverDataRef.current.map(() => createRowKey()));
    newRowKeysRef.current.clear();
    pendingFocusRowKeyRef.current = null;
    setDirty(false);
    setStatus('idle');
    setSaveError('');
    setExpandedIndex(false);
    hasExplicitDeletionRef.current = false;
  }, [createRowKey]);

  const handleSave = useCallback(async () => {
    if (savingRef.current) return;

    savingRef.current = true;
    setSaving(true);
    setStatus('saving');
    setSaveError('');

    try {
      const duplicateModuleNumbers = findDuplicateModuleNumbers(data);
      if (duplicateModuleNumbers.length > 0) {
        setSaveError(`Doppelte Modulnummern gefunden: ${duplicateModuleNumbers.join(', ')}. Bitte entferne die Duplikate vor dem Speichern.`);
        setStatus('idle');
        return;
      }

      const modulesToSave = data.slice();

      const allowShrink =
        hasExplicitDeletionRef.current && modulesToSave.length > 0 && modulesToSave.length < serverDataRef.current.length;
      const saveResult = (await saveModules(modulesToSave, { allowShrink })) as unknown;
      const savedModules = getModulesFromSaveResult(saveResult);
      const nextModules = savedModules ?? modulesToSave;

      serverDataRef.current = nextModules;
      setData(nextModules);
      setRowKeys(nextModules.map(() => createRowKey()));
      newRowKeysRef.current.clear();
      pendingFocusRowKeyRef.current = null;
      hasExplicitDeletionRef.current = false;
      setDirty(false);
      setStatus('saved');
      setTimeout(() => setStatus('idle'), 1200);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Module konnten nicht gespeichert werden');
      setStatus('idle');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }, [createRowKey, data]);

  const handleExport = useCallback(() => {
    downloadJson(data, 'INB_module.json');
    setStatus('exported');
    setTimeout(() => setStatus('idle'), 1000);
  }, [data]);

  useEffect(() => {
    const rowKey = pendingFocusRowKeyRef.current;
    if (!rowKey) return;

    const frame = window.requestAnimationFrame(() => {
      const row = document.getElementById(`autofill-${rowKey}`);
      if (!row) return;

      row.scrollIntoView({ behavior: 'smooth', block: 'start' });
      row.focus({ preventScroll: true });
      pendingFocusRowKeyRef.current = null;
    });

    return () => window.cancelAnimationFrame(frame);
  }, [sortedModules, expandedIndex]);

  return (
    <Box sx={{ maxWidth: 1100, mx: 'auto', p: 2 }}>
      <Typography variant="h5" sx={{ mb: 2 }}>
        Autofill-Daten (Module)
      </Typography>

      <Alert severity="info" sx={{ mb: 2 }}>
        Diese Seite laedt die Moduldatei aus GitLab und speichert sie mit
        <code> Speichern </code>
        wieder nach
        <code> data/Module/INB_module.json </code>.
        <code> Als JSON herunterladen </code>
        bleibt als Exportfunktion erhalten.
      </Alert>

      {loading && (
        <Alert severity="info" sx={{ mb: 2 }}>
          Moduldaten werden geladen…
        </Alert>
      )}

      {!loading && error && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {error}
        </Alert>
      )}

      {!loading && !error && warning && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {warning}
        </Alert>
      )}

      {!canRender && !loading && !error && (
        <Alert severity="error" sx={{ mb: 2 }}>
          JsonForms kann nicht gerendert werden, weil das Modulschema oder das Detail-UI-Schema ungueltig ist.
        </Alert>
      )}

      <Stack direction="row" spacing={2} sx={{ mt: 2, mb: 2, flexWrap: 'wrap' }}>
        <Button type="button" variant="outlined" startIcon={<AddIcon />} onClick={handleAddModule} disabled={loading}>
          Modul hinzufügen
        </Button>
        <Button type="button" variant="outlined" onClick={reset} disabled={loading || saving || !dirty}>
          Originaldaten neu laden
        </Button>
        <Button
          type="button"
          variant="contained"
          onClick={handleSave}
          disabled={
            saving ||
            hasErrors ||
            loading ||
            !canRender ||
            !dirty ||
            (data.length === 0 && serverDataRef.current.length > 0)
          }
        >
          {saving ? 'Speichert...' : 'Speichern'}
        </Button>
        <Button type="button" variant="outlined" onClick={handleExport} disabled={hasErrors || saving}>
          Als JSON herunterladen
        </Button>
      </Stack>

      {saving && (
        <Alert severity="info" sx={{ mb: 2 }}>
          Speichere Moduldatei nach GitLab…
        </Alert>
      )}

      {status === 'saved' && (
        <Alert severity="success" sx={{ mb: 2 }}>
          Moduldatei wurde erfolgreich in GitLab gespeichert.
        </Alert>
      )}

      {saveError && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {saveError}
        </Alert>
      )}

      {canRender && !loading && !error && (
        <JsonFormsErrorBoundary>
          <Stack spacing={1.5}>
            {sortedModules.map(({ index, moduleEntry, rowKey }) => (
              <ModuleAccordionRow
                key={rowKey}
                index={index}
                moduleEntry={moduleEntry}
                rowId={`autofill-${rowKey}`}
                expanded={expandedIndex === index}
                detailSchema={moduleItemSchema}
                detailUiSchema={moduleDetailUiSchema}
                onToggle={handleToggle}
                onDelete={handleDeleteModule}
                onModuleChange={handleModuleChange}
                onExpandedRender={handleExpandedRender}
              />
            ))}

            {data.length === 0 && (
              <Alert severity="info">Noch keine Module vorhanden. Lege mit „Modul hinzufügen“ einen Eintrag an.</Alert>
            )}
          </Stack>
        </JsonFormsErrorBoundary>
      )}

      {hasErrors && (
        <Alert severity="error" sx={{ mt: 2 }}>
          JsonForms meldet Fehler im Formular – bitte korrigieren, bevor du speicherst oder exportierst.
        </Alert>
      )}

      {!loading && !error && data.length === 0 && serverDataRef.current.length > 0 && (
        <Alert severity="warning" sx={{ mt: 2 }}>
          Die geladene Modulliste wurde lokal auf 0 Eintraege reduziert. Speichern ist blockiert, damit die GitLab-Datei nicht versehentlich ueberschrieben wird.
        </Alert>
      )}

      {status === 'exported' && (
        <Alert severity="success" sx={{ mt: 2 }}>
          JSON wurde erzeugt.
        </Alert>
      )}

      <Divider sx={{ mt: 3, mb: 1 }} />

      <Typography variant="body2">
        Einträge im Editor: {data.length}
      </Typography>
      <Typography variant="body2">
        Ungespeicherte Aenderungen: {dirty ? 'ja' : 'nein'}
      </Typography>
    </Box>
  );
};
