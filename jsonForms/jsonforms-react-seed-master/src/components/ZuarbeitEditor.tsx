// components/ZuarbeitEditor.tsx
import { useEffect, useMemo, useState } from 'react';
import { useParams, Link as RouterLink } from 'react-router-dom';
import { JsonForms } from '@jsonforms/react';
import {
  materialCells,
  materialRenderers,
} from '@jsonforms/material-renderers';
import {
  rankWith,
  and,
  schemaMatches,
  uiTypeIs,
  scopeEndsWith,
} from '@jsonforms/core';
import { withJsonFormsControlProps } from '@jsonforms/react';
import schemaAll from '../schema.json';
import uischemaAll from '../uischema.json';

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
} from '@mui/material';
import { createFilterOptions } from '@mui/material/Autocomplete';
import { apiUrl } from '../config/api';
import { useModules } from '../hooks/useModules';
import type { ZuarbeitItem as Item } from '../types/zuarbeit';
import { normalizeZuarbeitItem, trimStringsDeep } from '../utils/zuarbeit';
import {
  DozentPersonAutocompleteControl,
  dozentPersonAutocompleteTester,
} from './DozentPersonAutocompleteControl';
import {
  isLegacyWochenrasterValue,
  normalizeWochenrasterValue,
  WochenrasterGrid,
} from './WochenrasterGrid';

const API = apiUrl('/Zuarbeit');

/* ---------- Utils aus deiner Demo (kurzfassung) ---------- */
const normalizeForLoad = (inObj: any): Item => normalizeZuarbeitItem(inObj);

/* ---------- Custom Controls (kompatibel zu deiner Liste) ---------- */
type FSProps = {
  data: any;
  handleChange: (path: string, value: any) => void;
  path: string;
  label?: string;
  enabled?: boolean;
};
const FreeSoloModulnrControlBase = (
  props: FSProps & { options?: { value: string; label: string }[] },
) => {
  const {
    data,
    handleChange,
    path,
    label,
    enabled = true,
    options = [],
  } = props;
  const labelMap = useMemo(
    () => new Map(options.map(o => [o.value, o.label] as const)),
    [options],
  );
  const allValues = useMemo(() => options.map(o => o.value), [options]);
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
      onChange={(_, val) =>
        handleChange(path, typeof val === 'string' ? val : '')
      }
      onInputChange={(_, val, reason) => {
        if (reason !== 'reset') handleChange(path, val ?? '');
      }}
      getOptionLabel={opt => String(opt ?? '')}
      renderOption={(liProps, option) => (
        <li {...liProps} key={option}>
          {labelMap.get(option) ?? option}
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
  FreeSoloModulnrControlBase,
);
const freeSoloTester = rankWith(
  5,
  and(
    uiTypeIs('Control'),
    scopeEndsWith('modulnr'),
    schemaMatches(s => (s as any)?.type === 'string'),
  ),
);

type KWProps = {
  data: any;
  handleChange: (path: string, value: any) => void;
  path: string;
  label?: string;
  enabled?: boolean;
};
const pad2 = (n: number) => String(n).padStart(2, '0');
const kw = (n: number) => `KW${pad2(n)}`;
const getKWOptionsForPlannedSemester = () => {
  // gleiche Logik wie bei dir (vereinfachte Fassung)
  const m = new Date().getMonth() + 1;
  const isWiSe = !(m >= 4 && m <= 9);
  return isWiSe
    ? Array.from({ length: 52 - 42 + 1 }, (_, i) => kw(42 + i)).concat(
        Array.from({ length: 6 }, (_, i) => kw(1 + i)),
      )
    : Array.from({ length: 28 - 14 + 1 }, (_, i) => kw(14 + i));
};
const KwHinweiseControlBase = ({
  data,
  handleChange,
  path,
  label = 'KW-Hinweise',
  enabled = true,
}: KWProps) => {
  const options = useMemo(() => getKWOptionsForPlannedSemester(), []);
  const selectedSet = useMemo(() => {
    const set = new Set<string>();
    const s = String(data ?? '').trim();
    if (!s) return set;
    for (const part of s
      .split(',')
      .map(p => p.trim())
      .filter(Boolean))
      set.add(part.toUpperCase());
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
    <Box sx={{ border: '1px solid #e0e0e0', borderRadius: 1.5, p: 1.5 }}>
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

type PlanProps = {
  data: any;
  handleChange: (path: string, value: any) => void;
  path: string;
  label?: string;
  enabled?: boolean;
};
const PLAN_OPTIONS = [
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

/* ---------- Editor-Komponente ---------- */
export const ZuarbeitEditor = () => {
  const { id } = useParams<{ id: string }>();
  const [item, setItem] = useState<Item | null>(null);
  const [status, setStatus] = useState<
    'idle' | 'loading' | 'saving' | 'saved' | 'error' | 'notfound'
  >('idle');
  const [errorMessage, setErrorMessage] = useState('');
  const {
    modules,
    loading: modulesLoading,
    error: modulesError,
  } = useModules();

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

  // Aus dem Array-Schema/UISchema das Item-Schema/Detail-Layout extrahieren
  const itemSchema = (schemaAll as any)?.items ?? schemaAll; // fallback falls schon objekt
  const itemUi = (uischemaAll as any)?.options?.detail ?? uischemaAll; // fallback falls schon detail

  const renderers = useMemo(() => {
    return [
      ...materialRenderers,

      {
        tester: freeSoloTester,
        renderer: (p: any) => (
          <FreeSoloModulnrControl {...p} options={modulnrOptions} />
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
  }, [modulnrOptions]);

  const getResponseError = async (res: Response, fallback: string) => {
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

  const load = async () => {
    if (!id) return;
    try {
      setStatus('loading');
      setErrorMessage('');
      // Versuche /Zuarbeit/:id
      const res = await fetch(`${API}/${encodeURIComponent(id)}`);
      if (res.ok) {
        const raw = await res.json();
        const one = normalizeForLoad(raw);
        console.info('[Zuarbeit][frontend][ZuarbeitEditor][load-one]', {
          requestedId: id,
          loaded: !!one,
        });
        setItem(one);
        setStatus('idle');
        return;
      }
      // Fallback: Liste laden und suchen
      const resAll = await fetch(API);
      if (!resAll.ok)
        throw new Error(
          await getResponseError(
            resAll,
            'Zuarbeitsblatt konnte nicht geladen werden',
          ),
        );
      const arr = await resAll.json();
      const receivedCount = Array.isArray(arr) ? arr.length : arr ? 1 : 0;
      const found = (Array.isArray(arr) ? arr : [arr]).find(
        (x: any) => x?.id === id,
      );
      console.info('[Zuarbeit][frontend][ZuarbeitEditor][load-list-fallback]', {
        requestedId: id,
        receivedCount,
        found: !!found,
      });
      if (!found) {
        setStatus('notfound');
        return;
      }
      setItem(normalizeForLoad(found));
      setStatus('idle');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Fehler beim Laden');
      setStatus('error');
    }
  };

  useEffect(() => {
    load(); /* eslint-disable-next-line */
  }, [id]);

  const save = async () => {
    if (!item || !item.id) return;
    try {
      setStatus('saving');
      setErrorMessage('');
      const normalized = {
        ...normalizeZuarbeitItem(trimStringsDeep(item)),
        updatedAt: new Date().toISOString(),
      };
      const res = await fetch(`${API}/${encodeURIComponent(item.id)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(normalized),
      });
      if (!res.ok)
        throw new Error(
          await getResponseError(res, 'Speichern fehlgeschlagen'),
        );
      const saved = await res.json().catch(() => normalized);
      setItem(normalizeForLoad(saved));
      setStatus('saved');
      setTimeout(() => setStatus('idle'), 900);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Fehler beim Speichern',
      );
      setStatus('error');
    }
  };

  if (status === 'notfound') {
    return (
      <Box sx={{ maxWidth: 1000, mx: 'auto', p: 2 }}>
        <Alert severity="warning" sx={{ mb: 2 }}>
          Datensatz nicht gefunden (ID: {id})
        </Alert>
      </Box>
    );
  }

  return (
    <Box
      className="zuarbeitsblatt-page"
      sx={{ maxWidth: 1100, mx: 'auto', p: 2 }}>
      <Stack
        direction="row"
        justifyContent="space-between"
        alignItems="center"
        sx={{ mb: 2 }}>
        <Typography variant="h5">Zuarbeitsblatt bearbeiten</Typography>
      </Stack>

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

      {item && !modulesLoading && !modulesError && (
        <JsonForms
          schema={itemSchema as any}
          uischema={itemUi as any}
          data={item}
          renderers={renderers}
          cells={materialCells}
          onChange={({ data }) => setItem(data)}
        />
      )}

      <Stack direction="row" spacing={2} sx={{ mt: 2 }}>
        <Button
          variant="contained"
          onClick={save}
          disabled={
            !item || status === 'saving' || modulesLoading || !!modulesError
          }>
          Speichern
        </Button>
        <Button
          variant="outlined"
          onClick={load}
          disabled={status === 'loading' || modulesLoading}>
          Neu laden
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
    </Box>
  );
};
