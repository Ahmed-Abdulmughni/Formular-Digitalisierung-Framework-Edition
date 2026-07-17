// components/DozentenEditor.tsx
import { useEffect, useMemo, useState } from 'react';
import { useParams, Link as RouterLink, useNavigate } from 'react-router-dom';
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

import schemaAll from '../schema_dozenten.json';
import uischemaAll from '../uischema_dozenten.json';

import {
  Box,
  Button,
  Alert,
  Stack,
  Typography,
  TextField,
  Autocomplete,
  Link,
} from '@mui/material';
import { createFilterOptions } from '@mui/material/Autocomplete';
import { fetchAuth } from '../auth';
import { apiUrl } from '../config/api';
import { useModules } from '../hooks/useModules';
import type { RawMod } from '../types/modules';
import { clearDozentenSourceCache } from '../services/dozentenSource';
import DozentenForschungstagControl, {
  dozentenForschungstagTester,
} from './DozentenForschungstagControl';

const API_DOZENTEN = apiUrl('/Dozenten');
const API_DOZENTENBLATTER = apiUrl('/Dozentenblätter');
const API_ZUARBEIT = apiUrl('/Zuarbeit');

/* --- Typen --- */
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
  dozentenForschungstag?: any[];
  sperrzeit?: Sperr[];
  einsatzzeit?: Einsatz[];
  lehrveranstaltung?: LV[];
};
type Item = { id?: string; updatedAt?: string; dozent?: Doz };
type ZuarbeitShareItem = { id?: string; modul?: { modulnr?: string } };

let zuarbeitShareListCache: ZuarbeitShareItem[] | null = null;
let zuarbeitShareListInFlight: Promise<ZuarbeitShareItem[]> | null = null;

/* --- Utils --- */
const ensureArray = <T,>(v: any): T[] =>
  Array.isArray(v) ? (v as T[]) : v == null ? [] : [v as T];

const normalizeModulnrKey = (value: any) =>
  String(value ?? '')
    .trim()
    .toLowerCase();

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

const fetchZuarbeitShareList = (): Promise<ZuarbeitShareItem[]> => {
  if (zuarbeitShareListCache) return Promise.resolve(zuarbeitShareListCache);
  if (zuarbeitShareListInFlight) return zuarbeitShareListInFlight;

  zuarbeitShareListInFlight = fetchAuth(API_ZUARBEIT)
    .then(async res => {
      if (!res.ok) throw res;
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

const addZuarbeitShareLinkToLvDetail = (uischema: any): any => {
  const clone = JSON.parse(JSON.stringify(uischema));

  const visit = (node: any) => {
    if (!node || typeof node !== 'object') return;
    if (
      node.type === 'Control' &&
      node.scope === '#/properties/dozent/properties/lehrveranstaltung'
    ) {
      const elements = node.options?.detail?.elements;
      if (
        Array.isArray(elements) &&
        !elements.some((el: any) => el?.options?.zuarbeitShareLink)
      ) {
        elements.push({
          type: 'Control',
          scope: '#/properties/modulnr',
          options: { zuarbeitShareLink: true },
        });
      }
      return;
    }
    if (Array.isArray(node.elements)) node.elements.forEach(visit);
  };

  visit(clone);
  return clone;
};

const mapDozentFormToSourcePayload = (doz: Doz | undefined) => ({
  title: doz?.titel?.trim() ?? '',
  name: [doz?.vorname?.trim(), doz?.nachname?.trim()].filter(Boolean).join(' '),
  email: doz?.email?.trim() ?? '',
  telefon: doz?.telefon?.trim() ?? '',
  fakultaet: doz?.fakultaet?.trim() ?? '',
});

/* --- Free-Solo control (same as list page) --- */
type FSProps = {
  data: any;
  handleChange: (path: string, value: any) => void;
  path: string;
  label?: string;
  enabled?: boolean;
  options?: any;
};

const FreeSoloModulnrControlBase = (
  props: FSProps & { options: { value: string; label: string }[] },
) => {
  const { data, handleChange, path, label, enabled = true, options } = props;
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
      onChange={(_, val) =>
        handleChange(path, typeof val === 'string' ? val : '')
      }
      onInputChange={(_, val, reason) => {
        if (reason !== 'reset') handleChange(path, val ?? '');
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
    (uischema: any) => Boolean(uischema?.options?.zuarbeitShareLink),
  ),
);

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

const EMPTY_ITEM: Item = {
  dozent: { sperrzeit: [], einsatzzeit: [], lehrveranstaltung: [] },
};

const NEW_DOZENT_UI = {
  type: 'VerticalLayout',
  elements: [
    {
      type: 'Group',
      label: 'Stammdaten',
      elements: [
        {
          type: 'HorizontalLayout',
          elements: [
            { type: 'Control', scope: '#/properties/dozent/properties/titel' },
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
            { type: 'Control', scope: '#/properties/dozent/properties/email' },
            {
              type: 'Control',
              scope: '#/properties/dozent/properties/telefon',
            },
          ],
        },
      ],
    },
  ],
};

/* --- Komponente --- */
export const DozentenEditor = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const isNew = id === 'new';

  // ── shared item state (EMPTY_ITEM for new, loaded data for existing) ──────
  const [item, setItem] = useState<Item | null>(isNew ? EMPTY_ITEM : null);
  const [zuarbeitShareList, setZuarbeitShareList] = useState<
    ZuarbeitShareItem[]
  >([]);
  const [status, setStatus] = useState<
    'idle' | 'loading' | 'saving' | 'saved' | 'error' | 'notfound'
  >(isNew ? 'idle' : 'loading');
  const [saveError, setSaveError] = useState('');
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

  const itemSchema = (schemaAll as any)?.items ?? schemaAll;
  const itemUi = useMemo(
    () =>
      addZuarbeitShareLinkToLvDetail(
        (uischemaAll as any)?.options?.detail ?? uischemaAll,
      ),
    [],
  );

  useEffect(() => {
    if (isNew) return;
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
  }, [isNew]);

  const zuarbeitByModulnr = useMemo(() => {
    const m = new Map<string, ZuarbeitShareItem>();
    for (const shareItem of zuarbeitShareList) {
      const key = normalizeModulnrKey(shareItem?.modul?.modulnr);
      if (key && !m.has(key)) m.set(key, shareItem);
    }
    return m;
  }, [zuarbeitShareList]);

  const renderers = useMemo(
    () => [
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
          <FreeSoloModulnrControl {...p} options={modulnrOptions} />
        ),
      },

      {
        tester: dozentenForschungstagTester,
        renderer: DozentenForschungstagControl,
      },
    ],
    [modulnrOptions, zuarbeitByModulnr],
  );

  // ── Load: try Dozentenblatt first, fall back to master-data ──────────────
  const load = async () => {
    if (!id || isNew) return;
    try {
      setStatus('loading');

      // 1. Try the full Dozentenblatt
      const res = await fetch(
        `${API_DOZENTENBLATTER}/${encodeURIComponent(id)}`,
      );
      if (res.ok) {
        setItem(normalizeForLoad(await res.json()));
        setStatus('idle');
        return;
      }

      // 2. Fall back to Dozenten master data (pre-fills basic fields)
      const resBase = await fetch(`${API_DOZENTEN}/${encodeURIComponent(id)}`);
      if (resBase.ok) {
        setItem(normalizeForLoad(await resBase.json()));
        setStatus('idle');
        return;
      }

      setStatus('notfound');
    } catch {
      setStatus('error');
    }
  };

  useEffect(() => {
    if (!isNew) load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  // ── Auto-fill LV fields + sequential numbering ───────────────────────────
  const onChange = ({ data }: { data: any }) => {
    const next = data as Item;
    const rows = next?.dozent?.lehrveranstaltung ?? [];

    const patched = rows.map((lv: LV, index: number) => {
      const nr = lv?.modulnr?.trim();
      let nextLv: LV = lv ?? {};
      if (nr) {
        const rawMod = moduByNr.get(nr);
        if (rawMod) nextLv = { ...nextLv, ...mapModuleToLv(rawMod) };
      }
      const expectedLfd = String(index + 1);
      if (nextLv.nummer !== expectedLfd)
        nextLv = { ...nextLv, nummer: expectedLfd };
      return nextLv;
    });

    if (rows.length) next.dozent!.lehrveranstaltung = patched;
    setItem(next);
  };

  // ── Save new Dozent (master data only → /Dozenten) ───────────────────────
  const saveNew = async () => {
    const vorname = item?.dozent?.vorname?.trim() ?? '';
    const nachname = item?.dozent?.nachname?.trim() ?? '';
    if (!vorname || !nachname) {
      setSaveError('Bitte Vorname und Nachname eingeben');
      setStatus('error');
      return;
    }
    try {
      setStatus('saving');
      setSaveError('');
      const cleaned = trimStringsDeep(item) as Item;
      const obj = {
        ...mapDozentFormToSourcePayload(cleaned?.dozent),
        updatedAt: new Date().toISOString(),
      };
      const res = await fetchAuth(API_DOZENTEN, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(obj),
      });
      if (!res.ok) {
        let detail = '';
        try {
          const p = await res.json();
          detail = p?.detail || p?.error || '';
        } catch {
          /* */
        }
        throw new Error(detail || `HTTP ${res.status}`);
      }
      clearDozentenSourceCache();
      navigate('/', { replace: true });
    } catch (err) {
      setSaveError(
        err instanceof Error ? err.message : 'Fehler beim Speichern',
      );
      setStatus('error');
    }
  };

  // ── Save full Dozentenblatt → /Dozentenblätter ───────────────────────────
  const save = async () => {
    if (!item || !item.id) return;
    try {
      setStatus('saving');
      const payload = {
        ...trimStringsDeep(item),
        updatedAt: new Date().toISOString(),
      };
      const res = await fetchAuth(
        `${API_DOZENTENBLATTER}/${encodeURIComponent(item.id)}`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        },
      );
      if (!res.ok) throw new Error('PUT');
      const saved = await res.json().catch(() => payload);
      setItem(normalizeForLoad(saved));
      setStatus('saved');
      setTimeout(() => setStatus('idle'), 900);
    } catch {
      setStatus('error');
    }
  };

  // ── Render: new Dozent form ───────────────────────────────────────────────
  if (isNew) {
    return (
      <Box
        className="dozentenblatt-page"
        sx={{ maxWidth: 1100, mx: 'auto', p: 2 }}>
        <Stack
          direction="row"
          justifyContent="space-between"
          alignItems="center"
          sx={{ mb: 2 }}>
          <Typography variant="h5">Neuen Dozenten anlegen</Typography>
        </Stack>

        <JsonForms
          schema={itemSchema as any}
          uischema={NEW_DOZENT_UI as any}
          data={item}
          renderers={renderers}
          cells={materialCells}
          onChange={({ data }) => setItem(data as Item)}
        />

        <Stack direction="row" spacing={2} sx={{ mt: 2 }}>
          <Button
            variant="contained"
            onClick={saveNew}
            disabled={status === 'saving'}>
            Speichern
          </Button>
          <Button variant="outlined" component={RouterLink} to="/dozenten">
            Abbrechen
          </Button>
        </Stack>

        {status === 'saving' && (
          <Alert sx={{ mt: 2 }} severity="info">
            Speichere…
          </Alert>
        )}
        {status === 'error' && (
          <Alert sx={{ mt: 2 }} severity="error">
            {saveError || 'Fehler beim Speichern'}
          </Alert>
        )}
      </Box>
    );
  }

  // ── Render: not found ─────────────────────────────────────────────────────
  if (status === 'notfound') {
    return (
      <Box sx={{ maxWidth: 1000, mx: 'auto', p: 2 }}>
        <Alert severity="warning" sx={{ mb: 2 }}>
          Datensatz nicht gefunden (ID: {id})
        </Alert>
      </Box>
    );
  }

  // ── Render: full Dozentenblatt editor ─────────────────────────────────────
  return (
    <Box
      className="dozentenblatt-page"
      sx={{ maxWidth: 1100, mx: 'auto', p: 2 }}>
      <Stack
        direction="row"
        justifyContent="space-between"
        alignItems="center"
        sx={{ mb: 2 }}>
        <Typography variant="h5">Dozentenblatt bearbeiten</Typography>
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
          onChange={onChange}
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
          Fehler beim Laden/Speichern
        </Alert>
      )}
    </Box>
  );
};
