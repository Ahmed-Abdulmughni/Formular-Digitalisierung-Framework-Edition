export type GruppenZuarbeit = {
  gruppenBezeichnung?: string;
  teilnehmerzahl?: number | string | null;
  hinweise?: string;
};

export type Semester = {
  kind: 'SoSe' | 'WiSe';
};

export type PersonenZuarbeit = {
  titel?: string;
  name?: string;
  hinweise?: string;
  gruppen?: GruppenZuarbeit[];
};

export type WochenrasterRow = {
  kw42?: string;
  kw43?: string;
  kw44?: string;
  kw45?: string;
  kw46?: string;
  kw47?: string;
  kw48?: string;
  kw49?: string;
  kw50?: string;
  kw51?: string;
  kw52?: string;
  kw01_53?: string;
  kw02_54?: string;
  kw03_55?: string;
  kw04_56?: string;
  kw05_57?: string;
  kw06_58?: string;
  name?: string;
};

export type Wochenraster = {
  rows?: WochenrasterRow[];
};

export type ZuarbeitModul = {
  fakultaet?: string;
  studiengang?: string;
  fs?: string;
  gruppen?: string;
  modulnr?: string;
  modulname?: string;
  lehrveranstaltung?: string;
  swsVorlesung?: string;
  swsSeminar?: string;
  swsPraktikum?: string;
  raumV?: string;
  raumS?: string;
  raumP?: string;
  technikV?: string;
  technikS?: string;
  technikP?: string;
  planungshinweise?: boolean[] | string;
  kwHinweise?: string;
  wochenraster?: Wochenraster | string[][];
  name?: string;
  unterschrift?: string;
  rueckgabedatum?: string;
  profUnterschrift?: string;
  dekanUnterschrift?: string;
  datumUnterschrift?: string;
  lesende?: PersonenZuarbeit[];
  seminarleiter?: PersonenZuarbeit[];
  praktikumsleiter?: PersonenZuarbeit[];
  gesamtTeilnehmerzahl?: number | string;
  hinweise?: string;
  dozentAbgegeben?: boolean;
};

export type ZuarbeitItem = {
  id?: string;
  updatedAt?: string;
  modul?: ZuarbeitModul;
};

export type ZuarbeitModel = ZuarbeitItem[];
