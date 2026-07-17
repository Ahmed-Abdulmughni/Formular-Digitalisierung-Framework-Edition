export type GruppenZuarbeit = {
  gruppenBezeichnung?: string;
  teilnehmerzahl?: string | number | null;
  hinweise?: string;
};

export type PersonenZuarbeit = {
  titel?: string;
  name?: string;
  hinweise?: string;
  gruppen?: GruppenZuarbeit[];
};

export type RahmenplanDaten = {
  gesamtTeilnehmerzahl?: string | number | null;
  lesende?: PersonenZuarbeit[];
  seminarleiter?: PersonenZuarbeit[];
  praktikumsleiter?: PersonenZuarbeit[];
  hinweise?: string;
  sonstiges?: unknown[];
};

export type RawMod = {
  Modulverantwortliche?: {
    Anrede?: string;
    Vorname?: string;
    Nachname?: string;
    Email?: string;
  };
  Lehrveranstaltungen?: {
    SWS_V?: string | number;
    SWS_S?: string | number;
    SWS_P?: string | number;
    SWS_gesamt?: string | number;
  };
  ZusammenMit?: string[];
  Fakultät?: string;
  Fachsemester?: string | number;
  Modulnummer?: string | number;
  Modulbezeichnung?: string;
  RahmenplanDaten?: RahmenplanDaten;
  [key: string]: unknown;
};
