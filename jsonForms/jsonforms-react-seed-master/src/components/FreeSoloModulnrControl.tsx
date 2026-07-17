import { useMemo } from 'react';
import {
  rankWith,
  and,
  schemaMatches,
  uiTypeIs,
  scopeEndsWith,
} from '@jsonforms/core';
import { withJsonFormsControlProps } from '@jsonforms/react';
import { Autocomplete, TextField } from '@mui/material';
import { createFilterOptions } from '@mui/material/Autocomplete';

/** ---------- Free-Solo Autocomplete ---------- */
export type FSProps = {
  data: any;
  handleChange: (path: string, value: any) => void;
  path: string;
  label?: string;
  errors?: string;
  enabled?: boolean;
  uischema?: any;
  onModulnrChange?: (path: string, value: string) => void;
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
    onModulnrChange,
  } = props;

  const labelMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const o of options) m.set(o.value, o.label);
    return m;
  }, [options]);

  const allValues = useMemo(() => options.map(o => o.value), [options]);

  const filterOptions = useMemo(() => {
    return createFilterOptions<string>({
      stringify: opt => `${opt} ${labelMap.get(opt) ?? ''}`,
    });
  }, [labelMap]);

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

export { FreeSoloModulnrControlBase, FreeSoloModulnrControl, freeSoloTester };
