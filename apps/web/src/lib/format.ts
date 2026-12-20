// Formatting helpers for the browser (times are always shown in Europe/Rome).
import { type DateKey, dateKey, hmToMs } from '@rotaie/shared';

export { title } from '@rotaie/shared';

const fmtHM = new Intl.DateTimeFormat('it-IT', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' });
const fmtDay = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Europe/Rome' });
const fmtDayShort = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'Europe/Rome' });

/** "HH:MM", or an em dash. */
export const hm = (ms: number | null | undefined): string => (ms == null || !Number.isFinite(ms) ? '—' : fmtHM.format(new Date(ms)));
export const dayLabel = (key: DateKey) => fmtDay.format(new Date(`${key}T12:00:00Z`));
export const dayShort = (key: DateKey) => fmtDayShort.format(new Date(`${key}T12:00:00Z`));

export const romeDateKey = (ms = Date.now()): DateKey => dateKey(ms);

/** Epoch ms of HH:MM on a Rome date. */
export const romeTime = (key: DateKey, hhmm: string): number => hmToMs(key, hhmm) ?? Date.parse(`${key}T${hhmm}:00Z`);

export const minutesToHm = (v: number) => `${String(Math.floor(v / 60)).padStart(2, '0')}:${String(v % 60).padStart(2, '0')}`;

export function delayText(d: number | null | undefined, { short = false } = {}): string {
  if (d == null) return '—';
  if (d <= 0) return d < 0 ? `${d} min` : 'on time';
  return short ? `+${d}′` : `+${d} min`;
}

export function duration(min: number | null | undefined): string {
  if (min == null) return '—';
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h ? `${h} h ${String(m).padStart(2, '0')}` : `${m} min`;
}

export const pct = (v: number | null | undefined) => (v != null ? `${v}%` : '—');
export const mins = (v: number | null | undefined) => (v != null ? `${v}′` : '—');
export const signed = (v: number | null | undefined) => (v == null ? '—' : `${v > 0 ? '+' : ''}${v}′`);
export const plural = (n: number, word: string) => `${n.toLocaleString('en')} ${word}${n === 1 ? '' : 's'}`;

export const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

/** Small JSON wrapper around localStorage, under the "rotaie." prefix. */
export const storage = {
  get<T>(key: string): T | null {
    try {
      const v = localStorage.getItem(`rotaie.${key}`);
      return v ? (JSON.parse(v) as T) : null;
    } catch {
      return null;
    }
  },
  set(key: string, value: unknown): void {
    try {
      localStorage.setItem(`rotaie.${key}`, JSON.stringify(value));
    } catch {
      /* private mode or full */
    }
  },
};

export const WEEKDAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
export const WEEKDAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

export const isMobile = () => window.innerWidth <= 860;
