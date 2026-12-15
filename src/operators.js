// Operators and train categories.
// ViaggiaTreno's "codiceCliente" identifies the operating company/division.
export const OPERATORS = {
  1: { key: 'ti-av', name: 'Trenitalia', division: 'Frecce / long distance', group: 'trenitalia' },
  2: { key: 'ti-reg', name: 'Trenitalia', division: 'Regionale', group: 'trenitalia' },
  4: { key: 'ti-ic', name: 'Trenitalia', division: 'Intercity', group: 'trenitalia' },
  18: { key: 'tper', name: 'Trenitalia Tper', division: 'Emilia-Romagna', group: 'tper' },
  63: { key: 'trenord', name: 'Trenord', division: 'Lombardia', group: 'trenord' },
  64: { key: 'obb', name: 'ÖBB', division: 'International', group: 'other' },
  910: { key: 'italo', name: 'Italo', division: 'Alta velocità', group: 'italo' },
};
export const ITALO_OP = 910;

export const OPERATOR_GROUPS = [
  { key: 'trenitalia', name: 'Trenitalia' },
  { key: 'tper', name: 'Trenitalia Tper' },
  { key: 'trenord', name: 'Trenord' },
  { key: 'italo', name: 'Italo' },
  { key: 'other', name: 'Other' },
];

export function operatorInfo(code) {
  return OPERATORS[code] || { key: `op-${code}`, name: `Operator ${code}`, division: '', group: 'other' };
}

export const CATEGORIES = {
  FR: 'Frecciarossa', FA: 'Frecciargento', FB: 'Frecciabianca', ITA: 'Italo',
  IC: 'Intercity', ICN: 'Intercity Notte', EC: 'EuroCity', EN: 'EuroNight', ES: 'Eurostar',
  RV: 'Regionale Veloce', REG: 'Regionale', IR: 'InterRegionale', MET: 'Metropolitano',
  SUB: 'Suburbano', S: 'Suburbano', BUS: 'Bus',
};
export const CATEGORY_ORDER = ['FR', 'FA', 'FB', 'ITA', 'IC', 'ICN', 'EC', 'EN', 'RV', 'REG', 'MET', 'SUB', 'BUS'];

/** Normalises ViaggiaTreno's various category fields to a short code. */
export function categoryOf(raw) {
  const fromLabel = String(raw.compNumeroTreno || '').trim().split(/\s+/)[0];
  let c = (fromLabel && !/^\d+$/.test(fromLabel) ? fromLabel : '') || String(raw.categoria || '').trim() || String(raw.categoriaDescrizione || '').trim();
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

export function isHighSpeed(cat) { return ['FR', 'FA', 'ITA', 'ES'].includes(cat); }
