// Delay bands, shared by the map, the lists and the statistics.

export type DelayLevelKey = 'ok' | 'warn' | 'late' | 'bad' | 'cancelled';

export interface DelayLevel {
  key: DelayLevelKey;
  max: number;
  color: string;
  ink: string;
  label: string;
}

export const DELAY_LEVELS: DelayLevel[] = [
  { key: 'ok', max: 5, color: '#0B9B8A', ink: '#ffffff', label: 'On time (≤5 min)' },
  { key: 'warn', max: 15, color: '#E9B000', ink: '#10224A', label: '6–15 min late' },
  { key: 'late', max: 30, color: '#E2531F', ink: '#ffffff', label: '16–30 min late' },
  { key: 'bad', max: Number.POSITIVE_INFINITY, color: '#991648', ink: '#ffffff', label: 'Over 30 min late' },
];
export const CANCELLED: DelayLevel = { key: 'cancelled', max: Number.NaN, color: '#8A93A6', ink: '#ffffff', label: 'Cancelled' };
export const ALL_LEVELS: DelayLevel[] = [...DELAY_LEVELS, CANCELLED];

export function delayLevel(delay: number | null | undefined, cancelled = false): DelayLevel {
  if (cancelled) return CANCELLED;
  const d = delay ?? 0;
  return DELAY_LEVELS.find((l) => d <= l.max) ?? (DELAY_LEVELS[DELAY_LEVELS.length - 1] as DelayLevel);
}
