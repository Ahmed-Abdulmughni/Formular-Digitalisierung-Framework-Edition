import { Fragment } from 'react';
import { Box, TextField, Typography } from '@mui/material';

const ROW_COUNT = 5;

const WEEK_COLUMNS = [
  { key: 'kw42', label: '42.' },
  { key: 'kw43', label: '43.' },
  { key: 'kw44', label: '44.' },
  { key: 'kw45', label: '45.' },
  { key: 'kw46', label: '46.' },
  { key: 'kw47', label: '47.' },
  { key: 'kw48', label: '48.' },
  { key: 'kw49', label: '49.' },
  { key: 'kw50', label: '50.' },
  { key: 'kw51', label: '51.' },
  { key: 'kw52', label: '52.' },
  { key: 'kw01_53', label: '01.\n53.' },
  { key: 'kw02_54', label: '02.\n54.' },
  { key: 'kw03_55', label: '03.\n55.' },
  { key: 'kw04_56', label: '04.\n56.' },
  { key: 'kw05_57', label: '05.\n57.' },
  { key: 'kw06_58', label: '06.\n58.' },
  { key: 'kw07_59', label: '07.\n59.' },
  // deleted: kw08_60 and kw09_61
  { key: 'kw13', label: '13.' },
  { key: 'name', label: 'Name' },
] as const;

const MERGED_BLOCK_FROM = 'kw07_59';
const MERGED_BLOCK_KEYS = ['kw07_59', 'kw13'] as const;

const ROW_COLUMNS = WEEK_COLUMNS.filter(
  column => !MERGED_BLOCK_KEYS.includes(column.key as any),
);

type WochenrasterCellKey = (typeof WEEK_COLUMNS)[number]['key'];
type WochenrasterRowKey = (typeof ROW_COLUMNS)[number]['key'];
type WochenrasterRow = Record<WochenrasterRowKey, string>;

export type WochenrasterValue = {
  rows: WochenrasterRow[];
};

type WochenrasterGridProps = {
  value?: WochenrasterValue | string[][];
  onChange: (value: WochenrasterValue) => void;
  disabled?: boolean;
};

const createEmptyRow = (): WochenrasterRow =>
  ROW_COLUMNS.reduce(
    (row, column) => ({ ...row, [column.key]: '' }),
    {} as WochenrasterRow,
  );

const createEmptyValue = (): WochenrasterValue => ({
  rows: Array.from({ length: ROW_COUNT }, createEmptyRow),
});

export const normalizeWochenrasterValue = (
  value?: WochenrasterValue | string[][],
): WochenrasterValue => {
  const next = createEmptyValue();

  if (Array.isArray(value)) {
    value.slice(0, ROW_COUNT).forEach((legacyRow, rowIndex) => {
      if (!Array.isArray(legacyRow)) return;
      WEEK_COLUMNS.forEach((column, colIndex) => {
        const cell = String(legacyRow[colIndex] ?? '');
        if (MERGED_BLOCK_KEYS.includes(column.key as any)) {
          return;
        }
        next.rows[rowIndex][column.key as WochenrasterRowKey] = cell;
      });
    });

    return next;
  }

  if (!value || typeof value !== 'object') return next;

  if (Array.isArray(value.rows)) {
    value.rows.slice(0, ROW_COUNT).forEach((row, rowIndex) => {
      if (!row || typeof row !== 'object' || Array.isArray(row)) return;
      ROW_COLUMNS.forEach(column => {
        next.rows[rowIndex][column.key] = String(
          (row as Partial<WochenrasterRow>)[column.key] ?? '',
        );
      });
    });
  }

  return next;
};

export const isLegacyWochenrasterValue = (value: unknown) =>
  Array.isArray(value) ||
  (!!value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    ('mergedBlock' in value || 'pruefungText' in value));

export const WochenrasterGrid = ({
  value,
  onChange,
  disabled = false,
}: WochenrasterGridProps) => {
  const normalized = normalizeWochenrasterValue(value);
  const pruefungStartKey: WochenrasterCellKey = MERGED_BLOCK_FROM;
  const pruefungKeys: WochenrasterCellKey[] = [...MERGED_BLOCK_KEYS];

  const updateCell = (
    rowIndex: number,
    key: WochenrasterRowKey,
    nextValue: string,
  ) => {
    const next: WochenrasterValue = {
      rows: normalized.rows.map(row => ({ ...row })),
    };
    next.rows[rowIndex][key] = nextValue;
    onChange(next);
  };

  return (
    <Box
      sx={{
        width: '100%',
        border: '1px solid #e5e7eb',
        borderRadius: 2,
        p: 1.5,
        bgcolor: '#ffffff',
        boxShadow: '0 1px 3px rgba(15, 23, 42, 0.08)',
      }}>
      <Box sx={{ mb: 1 }}>
        <Typography
          variant="subtitle2"
          sx={{
            color: '#1f2937',
            fontWeight: 700,
            lineHeight: 1.2,
          }}>
          KW-Hinweise
        </Typography>
        <Typography
          variant="caption"
          sx={{
            display: 'block',
            mt: 0.25,
            color: '#6b7280',
            fontSize: 11,
          }}>
          Kalenderwochen / Planungshinweise
        </Typography>
      </Box>

      <Box
        sx={{
          overflowX: 'auto',
          pb: 0.5,
          border: '1px solid #d1d5db',
          borderRadius: 1.5,
          bgcolor: '#f9fafb',
        }}>
        <Box
          component="table"
          sx={{
            borderCollapse: 'separate',
            borderSpacing: 0,
            tableLayout: 'fixed',
            minWidth: 880,
            width: '100%',
            bgcolor: '#ffffff',
          }}>
          <Box component="thead">
            <Box component="tr">
              {WEEK_COLUMNS.map(column => (
                <Fragment key={column.key}>
                  <Box
                    component="th"
                    sx={{
                      height: 36,
                      width: column.key === 'name' ? 105 : 37,
                      p: 0,
                      bgcolor: '#f3f4f6',
                      color: '#374151',
                      fontSize: 11,
                      fontWeight: 700,
                      lineHeight: 1.1,
                      textAlign: 'center',
                      whiteSpace: 'pre-line',
                      borderRight:
                        column.key === 'name' ? 0 : '1px solid #d1d5db',
                      borderBottom: '1px solid #d1d5db',
                    }}>
                    {column.label}
                  </Box>
                </Fragment>
              ))}
            </Box>
          </Box>

          <Box component="tbody">
            {normalized.rows.map((row, rowIndex) => (
              <Box
                component="tr"
                key={rowIndex}
                sx={{
                  '&:hover td': {
                    bgcolor: '#f9fafb',
                  },
                }}>
                {WEEK_COLUMNS.map(column => {
                  const isName = column.key === 'name';
                  const isPruefungColumn = pruefungKeys.includes(column.key);

                  if (isPruefungColumn && column.key !== pruefungStartKey) {
                    return null;
                  }

                  if (column.key === pruefungStartKey && rowIndex > 0) {
                    return null;
                  }

                  if (column.key === pruefungStartKey && rowIndex === 0) {
                    return (
                      <Box
                        key="pruefung"
                        component="td"
                        colSpan={MERGED_BLOCK_KEYS.length}
                        rowSpan={ROW_COUNT}
                        sx={{
                          height: 150,
                          p: 0,
                          verticalAlign: 'middle',
                          bgcolor: '#f8fafc',
                          borderRight: '1px solid #d1d5db',
                          borderBottom: '1px solid #e5e7eb',
                          borderLeft: '1px solid #d1d5db',
                        }}>
                        <Box
                          sx={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            width: '100%',
                            height: '100%',
                            minHeight: 148,
                            p: '4px 6px',
                            boxSizing: 'border-box',
                            color: '#1f2937',
                            fontSize: 12,
                            fontWeight: 700,
                            lineHeight: 1.25,
                            textAlign: 'center',
                            letterSpacing: 0.1,
                          }}>
                          Prüfung
                        </Box>
                      </Box>
                    );
                  }

                  return (
                    <Fragment key={`${rowIndex}-${column.key}`}>
                      <Box
                        component="td"
                        sx={{
                          height: 30,
                          p: 0,
                          bgcolor: '#ffffff',
                          borderRight:
                            column.key === 'name' ? 0 : '1px solid #e5e7eb',
                          borderBottom: '1px solid #e5e7eb',
                          transition: 'background-color 120ms ease',
                          '&:focus-within': {
                            bgcolor: '#eff6ff',
                          },
                        }}>
                        <TextField
                          variant="standard"
                          value={row[column.key as WochenrasterRowKey]}
                          disabled={disabled}
                          onChange={event =>
                            updateCell(
                              rowIndex,
                              column.key as WochenrasterRowKey,
                              event.target.value,
                            )
                          }
                          InputProps={{ disableUnderline: true }}
                          inputProps={{
                            'aria-label': `Wochenraster Zeile ${rowIndex + 1}, Spalte ${column.label.replace('\n', ' ')}`,
                          }}
                          sx={{
                            width: '100%',
                            height: '100%',
                            '& .MuiInputBase-root': {
                              width: '100%',
                              height: '100%',
                              bgcolor: 'transparent',
                            },
                            '& input': {
                              boxSizing: 'border-box',
                              height: 30,
                              p: '2px 4px',
                              color: '#111827',
                              fontSize: 11,
                              lineHeight: 1.2,
                              fontWeight: 500,
                              textAlign: isName ? 'left' : 'center',
                            },
                            '& input:disabled': {
                              WebkitTextFillColor: '#6b7280',
                            },
                          }}
                        />
                      </Box>
                    </Fragment>
                  );
                })}
              </Box>
            ))}
          </Box>
        </Box>
      </Box>

      <Box
        sx={{
          mt: 1,
          px: 1,
          py: 0.6,
          borderRadius: 1,
          bgcolor: '#f9fafb',
          border: '1px solid #eef2f7',
        }}>
        <Typography variant="body2" sx={{ color: '#6b7280', fontSize: 11 }}>
          FTU = Feiertagsunterbrechung
        </Typography>
      </Box>
    </Box>
  );
};

export default WochenrasterGrid;
