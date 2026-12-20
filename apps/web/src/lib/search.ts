// URL search params. What the detail sheet shows lives in the URL, so every train,
// station and trip has a link that can be shared or bookmarked.
import { isDateKey } from '@rotaie/shared';
import { z } from 'zod';

const opt = <T extends z.ZodType>(s: T) => s.optional().catch(undefined);
// The query string parser turns "9520" into a number; ids and codes are always strings.
const str = () => opt(z.coerce.string());

/** What the right-hand sheet shows. Only one at a time. */
export const detailSearch = z.object({
  train: str(),
  station: str(),
  number: str(),
  cat: str(),
  /** segment "A|B" between two consecutive stations */
  seg: str(),
  segDays: opt(z.coerce.number().int().min(1).max(365)),
});
export type DetailSearch = z.infer<typeof detailSearch>;
export const DETAIL_KEYS = Object.keys(detailSearch.shape) as (keyof DetailSearch)[];

/** Keeps only the detail-sheet params, to carry them across tabs. */
export const keepDetail = (prev: Record<string, unknown>): DetailSearch => {
  const out: Record<string, unknown> = {};
  for (const k of DETAIL_KEYS) if (prev[k] !== undefined) out[k] = prev[k];
  return out as DetailSearch;
};

const date = opt(z.string().refine(isDateKey));

export const tripSearch = detailSearch.extend({
  from: str(),
  to: str(),
  date,
  time: opt(z.string().regex(/^\d{2}:\d{2}$/)),
  days: opt(z.coerce.number().int().min(7).max(180)),
});

export const networkSearch = detailSearch.extend({ date });

export const linesSearch = detailSearch.extend({ days: opt(z.coerce.number().int().min(1).max(120)) });
