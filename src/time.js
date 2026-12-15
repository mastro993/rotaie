// Time helpers pinned to Europe/Rome, whatever the host time zone is.
const TZ = 'Europe/Rome';

const fmt = new Intl.DateTimeFormat('en-US', {
  timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', weekday: 'short',
  hour12: false, timeZoneName: 'longOffset',
});
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function romeParts(ms) {
  const o = {};
  for (const p of fmt.formatToParts(new Date(ms))) o[p.type] = p.value;
  const off = /GMT([+-])(\d{2}):?(\d{2})?/.exec(o.timeZoneName || '');
  const offsetMin = off ? (off[1] === '-' ? -1 : 1) * (Number(off[2]) * 60 + Number(off[3] || 0)) : 0;
  return {
    y: Number(o.year), m: Number(o.month), d: Number(o.day),
    hh: Number(o.hour) % 24, mm: Number(o.minute), ss: Number(o.second),
    wd: o.weekday, offsetMin,
  };
}

const pad = (n, w = 2) => String(n).padStart(w, '0');

export function dateKey(ms) {
  const p = romeParts(ms);
  return `${p.y}-${pad(p.m)}-${pad(p.d)}`;
}

export function hm(ms) {
  if (ms == null) return null;
  const p = romeParts(ms);
  return `${pad(p.hh)}:${pad(p.mm)}`;
}

export function minuteOfDay(ms) {
  const p = romeParts(ms);
  return p.hh * 60 + p.mm;
}

/** Midnight (00:00 Europe/Rome) of a YYYY-MM-DD date, as epoch ms. */
export function midnight(key) {
  const [y, m, d] = key.split('-').map(Number);
  const utc = Date.UTC(y, m - 1, d);
  for (const off of [60, 120, 0]) {
    const t = utc - off * 60000;
    const p = romeParts(t);
    if (p.hh === 0 && p.mm === 0 && p.d === d) return t;
  }
  return utc - 60 * 60000;
}

export function addDays(key, n) {
  const t = midnight(key) + n * 86400000 + 3 * 3600000; // +3h avoids DST edges
  return dateKey(t);
}

/** "HH:MM" on a given service date → epoch ms. */
export function hmToMs(key, hhmm) {
  const [h, m] = String(hhmm).split(':').map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return null;
  const base = midnight(key);
  // Walk in absolute time from midnight; correct for DST jumps by re-reading the wall clock.
  let t = base + (h * 60 + m) * 60000;
  const p = romeParts(t);
  const diff = (h * 60 + m) - (p.hh * 60 + p.mm);
  if (diff !== 0 && Math.abs(diff) <= 120) t += diff * 60000;
  return t;
}

/** Date string in the format ViaggiaTreno's partenze/arrivi endpoints expect. */
export function vtDateString(ms) {
  const p = romeParts(ms);
  const sign = p.offsetMin < 0 ? '-' : '+';
  const a = Math.abs(p.offsetMin);
  return `${p.wd} ${MONTHS[p.m - 1]} ${pad(p.d)} ${p.y} ${pad(p.hh)}:${pad(p.mm)}:${pad(p.ss)} GMT${sign}${pad(Math.floor(a / 60))}${pad(a % 60)}`;
}

export function weekdayIndex(key) {
  // 0 = Monday … 6 = Sunday
  const [y, m, d] = key.split('-').map(Number);
  return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
}

export const today = () => dateKey(Date.now());
