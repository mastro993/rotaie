// Shared helpers: formatting, colours, DOM.
export const MIN = 60000;

export const DELAY_LEVELS = [
  { key: 'ok', max: 5, color: '#0B9B8A', ink: '#ffffff', label: 'On time (≤5 min)' },
  { key: 'warn', max: 15, color: '#E9B000', ink: '#10224A', label: '6–15 min late' },
  { key: 'late', max: 30, color: '#E2531F', ink: '#ffffff', label: '16–30 min late' },
  { key: 'bad', max: Infinity, color: '#991648', ink: '#ffffff', label: 'Over 30 min late' },
];
export const CANCELLED = { key: 'cancelled', color: '#8A93A6', ink: '#ffffff', label: 'Cancelled' };

export function level(delay, cancelled = false) {
  if (cancelled) return CANCELLED;
  const d = delay ?? 0;
  return DELAY_LEVELS.find(l => d <= l.max);
}
export const levelIndex = (delay) => DELAY_LEVELS.findIndex(l => (delay ?? 0) <= l.max);

const fmtHM = new Intl.DateTimeFormat('it-IT', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' });
const fmtDay = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Europe/Rome' });
const fmtDayShort = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'Europe/Rome' });
export const hm = (ms) => (ms == null ? '—' : fmtHM.format(new Date(ms)));
export const dayLabel = (key) => fmtDay.format(new Date(`${key}T12:00:00Z`));
export const dayShort = (key) => fmtDayShort.format(new Date(`${key}T12:00:00Z`));

export function romeDateKey(ms = Date.now()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}

/** Epoch ms of HH:MM on a Rome date. */
export function romeTime(key, hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  const [Y, M, D] = key.split('-').map(Number);
  for (const off of [1, 2]) {
    const t = Date.UTC(Y, M - 1, D, h - off, m);
    if (hm(t) === `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`) return t;
  }
  return Date.UTC(Y, M - 1, D, h - 1, m);
}

export function delayText(d, { short = false } = {}) {
  if (d == null) return '—';
  if (d <= 0) return d < 0 ? `${d} min` : 'on time';
  return short ? `+${d}′` : `+${d} min`;
}

export function duration(min) {
  if (min == null) return '—';
  const h = Math.floor(min / 60), m = min % 60;
  return h ? `${h} h ${String(m).padStart(2, '0')}` : `${m} min`;
}

const SMALL = new Set(['di', 'del', 'della', 'delle', 'dei', 'da', 'in', 'e', 'a', 'al', 'sul', 'sulla', 'la', 'le', 'lo']);
const KEEP = new Set(['C.LE', 'P.N.', 'S.M.N.', 'S.L.', 'P.P.', 'FS', 'AV', 'RFI', 'II', 'III', 'IV']);
export function title(s) {
  if (!s) return '';
  return String(s).toLowerCase().split(/(\s+|-|\/|\()/).map((w, i) => {
    if (!w.trim() || /^[-/(]$/.test(w)) return w;
    if (KEEP.has(w.toUpperCase())) return w.toUpperCase();
    if (i > 0 && SMALL.has(w)) return w;
    if (/^[a-z]'/.test(w)) return w.slice(0, 2) + w.charAt(2).toUpperCase() + w.slice(3);
    return w.charAt(0).toUpperCase() + w.slice(1);
  }).join('');
}

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function h(html) {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export async function api(path, { signal } = {}) {
  const res = await fetch(path, { signal });
  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    try { msg = (await res.json()).error || msg; } catch { /* ignore */ }
    throw new Error(msg);
  }
  return res.json();
}

export function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

export function delayChip(d, { cancelled = false, planned = false, short = false } = {}) {
  const l = level(d, cancelled);
  const text = cancelled ? 'Cancelled' : planned && !d ? 'Scheduled' : delayText(d, { short });
  return `<span class="chip chip-${l.key}${planned ? ' chip-planned' : ''}">${esc(text)}</span>`;
}

export function trainLabel(cat, num) { return `${cat || ''} ${num}`.trim(); }

export function storage(key, value) {
  try {
    if (value === undefined) { const v = localStorage.getItem(`rotaie.${key}`); return v ? JSON.parse(v) : null; }
    localStorage.setItem(`rotaie.${key}`, JSON.stringify(value));
  } catch { return null; }
  return null;
}

export const WEEKDAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
export const WEEKDAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
