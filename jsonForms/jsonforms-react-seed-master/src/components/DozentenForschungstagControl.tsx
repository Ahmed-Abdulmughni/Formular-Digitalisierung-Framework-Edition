import React from 'react';
import { ControlProps, rankWith, scopeEndsWith } from '@jsonforms/core';
import { withJsonFormsControlProps } from '@jsonforms/react';

type Weekday = 'Montag' | 'Dienstag' | 'Mittwoch' | 'Donnerstag' | 'Freitag';
type RowName = 'tag_ist_egal' | 'auswahl' | 'aber_nicht';
type DFValue = 'D' | 'F' | '';

type TableRow = {
  row: RowName;
  value?: DFValue;
  Montag?: DFValue;
  Dienstag?: DFValue;
  Mittwoch?: DFValue;
  Donnerstag?: DFValue;
  Freitag?: DFValue;
};

const DAYS: Weekday[] = [
  'Montag',
  'Dienstag',
  'Mittwoch',
  'Donnerstag',
  'Freitag',
];

const DEFAULT_VALUE: TableRow[] = [
  {
    row: 'tag_ist_egal',
    value: '',
  },
  {
    row: 'auswahl',
    Montag: '',
    Dienstag: '',
    Mittwoch: '',
    Donnerstag: '',
    Freitag: '',
  },
  {
    row: 'aber_nicht',
    Montag: '',
    Dienstag: '',
    Mittwoch: '',
    Donnerstag: '',
    Freitag: '',
  },
];

function normalizeRows(data: unknown): TableRow[] {
  const rows = Array.isArray(data) ? data : [];

  const tagRow =
    rows.find((r: any) => r?.row === 'tag_ist_egal') ?? DEFAULT_VALUE[0];
  const auswahlRow =
    rows.find((r: any) => r?.row === 'auswahl') ?? DEFAULT_VALUE[1];
  const aberNichtRow =
    rows.find((r: any) => r?.row === 'aber_nicht') ?? DEFAULT_VALUE[2];

  return [
    {
      row: 'tag_ist_egal',
      value: tagRow.value ?? '',
    },
    {
      row: 'auswahl',
      Montag: auswahlRow.Montag ?? '',
      Dienstag: auswahlRow.Dienstag ?? '',
      Mittwoch: auswahlRow.Mittwoch ?? '',
      Donnerstag: auswahlRow.Donnerstag ?? '',
      Freitag: auswahlRow.Freitag ?? '',
    },
    {
      row: 'aber_nicht',
      Montag: aberNichtRow.Montag ?? '',
      Dienstag: aberNichtRow.Dienstag ?? '',
      Mittwoch: aberNichtRow.Mittwoch ?? '',
      Donnerstag: aberNichtRow.Donnerstag ?? '',
      Freitag: aberNichtRow.Freitag ?? '',
    },
  ];
}

function cloneRows(rows: TableRow[]): TableRow[] {
  return rows.map(row => ({ ...row }));
}

const DozentenForschungstagControl = ({
  data,
  path,
  handleChange,
  enabled,
}: ControlProps) => {
  const rows = normalizeRows(data);

  const tagRow = rows[0];
  const auswahlRow = rows[1];
  const aberNichtRow = rows[2];

  const update = (nextRows: TableRow[]) => {
    handleChange(path, nextRows);
  };

  const toggleTagIstEgal = (value: 'D' | 'F') => {
    const next = cloneRows(rows);

    next[0].value = next[0].value === value ? '' : value;

    update(next);
  };

  const toggleDayValue = (rowIndex: 1 | 2, day: Weekday, value: 'D' | 'F') => {
    const next = cloneRows(rows);
    const currentValue = next[rowIndex][day];

    next[rowIndex][day] = currentValue === value ? '' : value;

    update(next);
  };

  const renderDFButtons = (
    checkedValue: DFValue | undefined,
    onChange: (value: 'D' | 'F') => void,
  ) => (
    <>
      <label style={checkboxLabelStyle}>
        <input
          type="checkbox"
          disabled={!enabled}
          checked={checkedValue === 'D'}
          onChange={() => onChange('D')}
        />{' '}
        D
      </label>

      <label style={checkboxLabelStyle}>
        <input
          type="checkbox"
          disabled={!enabled}
          checked={checkedValue === 'F'}
          onChange={() => onChange('F')}
        />{' '}
        F
      </label>
    </>
  );

  return (
    <div style={{ marginTop: 16, marginBottom: 16 }}>
      <div style={{ fontWeight: 700, marginBottom: 8 }}>
        Nach Möglichkeit ist folgender Dozenten-/Forschungstag einzuplanen:{' '}
        <span style={{ fontWeight: 400 }}>(nur bei Vollzeit angeben!)</span>
      </div>

      <table style={tableStyle}>
        <tbody>
          <tr>
            <th style={headerCellStyle}>Tag ist egal</th>
            {DAYS.map(day => (
              <th key={day} style={headerCellStyle}>
                {day}
              </th>
            ))}
          </tr>

          <tr>
            <td style={cellStyle}>
              {renderDFButtons(tagRow.value ?? '', toggleTagIstEgal)}
            </td>

            {DAYS.map(day => (
              <td key={day} style={cellStyle}>
                {renderDFButtons(auswahlRow[day] ?? '', value =>
                  toggleDayValue(1, day, value),
                )}
              </td>
            ))}
          </tr>

          <tr>
            <td style={labelCellStyle}>aber nicht:</td>

            {DAYS.map(day => (
              <td key={day} style={cellStyle}>
                {renderDFButtons(aberNichtRow[day] ?? '', value =>
                  toggleDayValue(2, day, value),
                )}
              </td>
            ))}
          </tr>
        </tbody>
      </table>

      <div style={{ fontSize: 13, fontWeight: 600, marginTop: 6 }}>
        Hinweis: D – Dozententag; F – Forschungstag ---&gt; pro Feld nur eine
        Auswahl.
      </div>
    </div>
  );
};

const tableStyle: React.CSSProperties = {
  width: '100%',
  borderCollapse: 'collapse',
  marginTop: 8,
};

const headerCellStyle: React.CSSProperties = {
  border: '1px solid #cfd8dc',
  padding: '8px',
  textAlign: 'center',
  fontWeight: 700,
};

const cellStyle: React.CSSProperties = {
  border: '1px solid #cfd8dc',
  padding: '8px',
  textAlign: 'center',
};

const labelCellStyle: React.CSSProperties = {
  ...cellStyle,
  fontWeight: 700,
};

const checkboxLabelStyle: React.CSSProperties = {
  marginRight: 12,
  whiteSpace: 'nowrap',
};

export const dozentenForschungstagTester = rankWith(
  1000,
  scopeEndsWith('dozentenForschungstag'),
);

export default withJsonFormsControlProps(DozentenForschungstagControl);
