// Station-name normalisation (for matching) and display casing.

/** Uppercase, accent-free, punctuation-free form used to match station names across sources. */
export function normName(s: string | null | undefined): string {
  return String(s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[.'’`\-/(),]/g, ' ')
    .replace(/\bS\s+M\s+N\b/g, 'SANTA MARIA NOVELLA')
    .replace(/\bC\s*LE\b/g, 'CENTRALE')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Lighter normalisation used by the browser's station autocomplete. */
export function searchKey(s: string | null | undefined): string {
  return String(s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[.'’\-/(),]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const SMALL = new Set(['di', 'del', 'della', 'delle', 'dei', 'da', 'in', 'e', 'a', 'al', 'sul', 'sulla', 'la', 'le', 'lo']);
const KEEP = new Set(['C.LE', 'P.N.', 'S.M.N.', 'S.L.', 'P.P.', 'FS', 'AV', 'RFI', 'II', 'III', 'IV']);

/** "MILANO CENTRALE" → "Milano Centrale", keeping abbreviations like C.LE. */
export function title(s: string | null | undefined): string {
  if (!s) return '';
  return String(s)
    .toLowerCase()
    .split(/(\s+|-|\/|\()/)
    .map((w, i) => {
      if (!w.trim() || /^[-/(]$/.test(w)) return w;
      if (KEEP.has(w.toUpperCase())) return w.toUpperCase();
      if (i > 0 && SMALL.has(w)) return w;
      if (/^[a-z]'/.test(w)) return w.slice(0, 2) + w.charAt(2).toUpperCase() + w.slice(3);
      return w.charAt(0).toUpperCase() + w.slice(1);
    })
    .join('');
}
