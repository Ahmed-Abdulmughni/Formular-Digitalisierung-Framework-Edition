import { useEffect, useMemo, useState } from 'react';
import { withJsonFormsControlProps } from '@jsonforms/react';
import { rankWith } from '@jsonforms/core';
import { Autocomplete, Box, TextField, Typography } from '@mui/material';
import { useDozentenSource } from '../hooks/useDozentenSource';
import type { DozentenSourceEntry } from '../services/dozentenSource';

type PersonAutocompleteProps = {
  data: any;
  handleChange: (path: string, value: any) => void;
  path: string;
  label?: string;
  enabled?: boolean;
  errors?: string;
  options?: DozentenSourceEntry[];
  loading?: boolean;
};

const buildSuggestionLabel = (entry?: DozentenSourceEntry | null): string => {
  if (!entry) return '';
  return [entry.title, entry.name].filter(Boolean).join(' ').trim() || String(entry.name ?? '').trim();
};

const buildSecondaryLabel = (entry?: DozentenSourceEntry | null): string => {
  if (!entry) return '';
  return [entry.email, entry.fakultaet].filter(Boolean).join(' • ').trim();
};

const buildTitelPath = (path: string): string => {
  const lastSeparator = path.lastIndexOf('.');
  if (lastSeparator === -1) return 'titel';
  return `${path.slice(0, lastSeparator)}.titel`;
};

const normalizeSearchText = (value?: string): string =>
  String(value ?? '')
    .toLocaleLowerCase('de')
    .replace(/\s+/g, ' ')
    .trim();

const buildSearchText = (entry?: DozentenSourceEntry | null): string =>
  normalizeSearchText(
    [
      entry?.title,
      entry?.name,
      buildSuggestionLabel(entry),
      entry?.email,
      entry?.telefon,
      entry?.fakultaet,
    ]
      .filter(Boolean)
      .join(' ')
  );

const DozentPersonAutocompleteControlBase = ({
  data,
  handleChange,
  path,
  label,
  enabled = true,
  errors = '',
  options = [],
  loading = false,
}: PersonAutocompleteProps) => {
  const {
    dozenten: fetchedDozenten,
    loading: sourceLoading,
    error: sourceError,
    reload,
  } = useDozentenSource();
  const titelPath = useMemo(() => buildTitelPath(path), [path]);
  const autocompleteOptions = options.length > 0 ? options : fetchedDozenten;
  const autocompleteLoading = loading || sourceLoading;
  const matchedOption = useMemo(
    () =>
      autocompleteOptions.find(
        option => normalizeSearchText(option.name) === normalizeSearchText(data),
      ) ?? null,
    [autocompleteOptions, data],
  );
  const hasUnmatchedValue =
    typeof data === 'string' &&
    data.trim() !== '' &&
    !autocompleteLoading &&
    !matchedOption;
  const helperText = [
    errors,
    sourceError,
    hasUnmatchedValue ? 'Bitte eine Person aus der Dozentenliste auswählen.' : '',
  ]
    .filter(Boolean)
    .join(' · ')
    .trim();
  const [inputValue, setInputValue] = useState(
    matchedOption ? buildSuggestionLabel(matchedOption) : String(data ?? ''),
  );
  const ensureDozentenLoaded = () => {
    if (options.length > 0 || fetchedDozenten.length > 0 || loading || sourceLoading) return;
    void reload();
  };

  useEffect(() => {
    setInputValue(matchedOption ? buildSuggestionLabel(matchedOption) : String(data ?? ''));
  }, [data, matchedOption]);

  return (
    <Autocomplete<DozentenSourceEntry, false, false, false>
      freeSolo={false}
      autoHighlight
      disabled={!enabled}
      loading={autocompleteLoading}
      openOnFocus
      onOpen={ensureDozentenLoaded}
      options={autocompleteOptions}
      filterOptions={(availableOptions, state) => {
        const needle = normalizeSearchText(state.inputValue);
        if (!needle) return availableOptions.slice(0, 25);
        return availableOptions
          .filter((option) => buildSearchText(option).includes(needle))
          .slice(0, 25);
      }}
      value={matchedOption}
      inputValue={inputValue}
      isOptionEqualToValue={(option, value) => {
        return (
          String(option.name ?? '').trim() === String(value?.name ?? '').trim() &&
          String(option.title ?? '').trim() === String(value?.title ?? '').trim()
        );
      }}
      onChange={(_, value) => {
        if (!value) {
          handleChange(path, '');
          handleChange(titelPath, '');
          setInputValue('');
          return;
        }

        handleChange(titelPath, value.title ?? '');
        handleChange(path, value.name ?? '');
        setInputValue(buildSuggestionLabel(value));
      }}
      onInputChange={(_, value, reason) => {
        if ((value ?? '').trim()) ensureDozentenLoaded();
        if (reason !== 'reset') setInputValue(value ?? '');
      }}
      onBlur={() => {
        const selectedLabel = matchedOption ? buildSuggestionLabel(matchedOption) : '';
        const inputMatchesSelected =
          normalizeSearchText(inputValue) === normalizeSearchText(selectedLabel) ||
          normalizeSearchText(inputValue) === normalizeSearchText(matchedOption?.name);

        if (matchedOption && inputMatchesSelected) {
          setInputValue(selectedLabel);
          return;
        }

        if (inputValue.trim() !== '' || hasUnmatchedValue) {
          handleChange(path, '');
          handleChange(titelPath, '');
        }
        setInputValue('');
      }}
      getOptionLabel={(option) => buildSuggestionLabel(option)}
      noOptionsText="Keine passenden Dozierenden gefunden"
      loadingText="Dozierendenliste wird geladen…"
      renderOption={(liProps, option) => {
        const primary = buildSuggestionLabel(option);
        const secondary = buildSecondaryLabel(option);

        return (
          <li {...liProps} key={`${option.title ?? ''}__${option.name ?? ''}__${option.email ?? ''}`}>
            <Box sx={{ py: 0.5 }}>
              <Typography variant="body2">{primary}</Typography>
              {secondary && (
                <Typography variant="caption" color="text.secondary">
                  {secondary}
                </Typography>
              )}
            </Box>
          </li>
        );
      }}
      renderInput={(params) => (
        <TextField
          {...params}
          label="Name und Titel müssen aus der Liste ausgewählt werden"
          variant="outlined"
          error={Boolean(errors || sourceError || hasUnmatchedValue)}
          helperText={helperText || undefined}
        />
      )}
    />
  );
};

export const DozentPersonAutocompleteControl = withJsonFormsControlProps(
  DozentPersonAutocompleteControlBase
);

export const dozentPersonAutocompleteTester = rankWith(100, (uischema) => {
  return Boolean(
    uischema &&
    uischema.type === 'Control' &&
    uischema.options?.dozentAutocomplete === true
  );
});
