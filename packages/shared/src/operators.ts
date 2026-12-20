// Operators and train categories.
// ViaggiaTreno's "codiceCliente" identifies the operating company/division.

export type OperatorGroup = 'trenitalia' | 'tper' | 'trenord' | 'italo' | 'other';

export interface OperatorInfo {
  key: string;
  name: string;
  division: string;
  group: OperatorGroup;
}

export const OPERATORS: Record<number, OperatorInfo> = {
  1: { key: 'ti-av', name: 'Trenitalia', division: 'Frecce / long distance', group: 'trenitalia' },
  2: { key: 'ti-reg', name: 'Trenitalia', division: 'Regionale', group: 'trenitalia' },
  4: { key: 'ti-ic', name: 'Trenitalia', division: 'Intercity', group: 'trenitalia' },
  18: { key: 'tper', name: 'Trenitalia Tper', division: 'Emilia-Romagna', group: 'tper' },
  63: { key: 'trenord', name: 'Trenord', division: 'Lombardia', group: 'trenord' },
  64: { key: 'obb', name: 'ÖBB', division: 'International', group: 'other' },
  910: { key: 'italo', name: 'Italo', division: 'Alta velocità', group: 'italo' },
};
export const ITALO_OP = 910;

export const OPERATOR_GROUPS: { key: OperatorGroup; name: string }[] = [
  { key: 'trenitalia', name: 'Trenitalia' },
  { key: 'tper', name: 'Trenitalia Tper' },
  { key: 'trenord', name: 'Trenord' },
  { key: 'italo', name: 'Italo' },
  { key: 'other', name: 'Other' },
];

export const GROUP_NAMES: Record<OperatorGroup, string> = Object.fromEntries(OPERATOR_GROUPS.map((g) => [g.key, g.name])) as Record<OperatorGroup, string>;

export function operatorInfo(code: number | null | undefined): OperatorInfo {
  return (code != null && OPERATORS[code]) || { key: `op-${code}`, name: `Operator ${code}`, division: '', group: 'other' };
}

export const CATEGORIES: Record<string, string> = {
  FR: 'Frecciarossa',
  FA: 'Frecciargento',
  FB: 'Frecciabianca',
  ITA: 'Italo',
  IC: 'Intercity',
  ICN: 'Intercity Notte',
  EC: 'EuroCity',
  EN: 'EuroNight',
  ES: 'Eurostar',
  RV: 'Regionale Veloce',
  REG: 'Regionale',
  IR: 'InterRegionale',
  MET: 'Metropolitano',
  SUB: 'Suburbano',
  S: 'Suburbano',
  BUS: 'Bus',
};
export const CATEGORY_ORDER = ['FR', 'FA', 'FB', 'ITA', 'IC', 'ICN', 'EC', 'EN', 'RV', 'REG', 'MET', 'SUB', 'BUS'];

/** The ViaggiaTreno fields that carry a train's category. */
export interface CategoryFields {
  compNumeroTreno?: string | null;
  categoria?: string | null;
  categoriaDescrizione?: string | null;
  codiceCliente?: number | null;
}

/** Normalises ViaggiaTreno's various category fields to a short code. */
export function categoryOf(raw: CategoryFields): string {
  const fromLabel =
    String(raw.compNumeroTreno ?? '')
      .trim()
      .split(/\s+/)[0] ?? '';
  let c = (fromLabel && !/^\d+$/.test(fromLabel) ? fromLabel : '') || String(raw.categoria ?? '').trim() || String(raw.categoriaDescrizione ?? '').trim();
  c = c.toUpperCase();
  if (c === 'REGIONALE') c = 'REG';
  if (c === 'FRECCIAROSSA') c = 'FR';
  if (!c) {
    if (raw.codiceCliente === 1) c = 'FR';
    else if (raw.codiceCliente === 4) c = 'IC';
    else c = 'REG';
  }
  return c;
}

const HIGH_SPEED = new Set(['FR', 'FA', 'ITA', 'ES']);
export function isHighSpeed(cat: string): boolean {
  return HIGH_SPEED.has(cat);
}
