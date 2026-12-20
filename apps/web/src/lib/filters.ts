import { delayLevel, type LiveMeta } from '@rotaie/shared';
import type { Filters } from './ui-store';

/** Whether a live train passes the Trains tab filters (also applied to the map). */
export function matchTrain(f: Filters, m: LiveMeta): boolean {
  if (f.groups.length && !f.groups.includes(m.g)) return false;
  if (f.cats.length && !f.cats.includes(m.c)) return false;
  if (f.levels.length && !f.levels.includes(delayLevel(m.d, !!(m.x & 1)).key)) return false;
  if (f.status === 'running' && m.s !== 1) return false;
  if (f.status === 'waiting' && m.s !== 0) return false;
  const st = m.st ?? [];
  if (f.calling && !st.includes(f.calling)) return false;
  if (f.origin && m.oc !== f.origin && st[0] !== f.origin) return false;
  if (f.dest && m.dc !== f.dest && st[st.length - 1] !== f.dest) return false;
  return true;
}
