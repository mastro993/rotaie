// UI state shared across the panels and the map that doesn't belong in the URL.
import type { DelayLevelKey, OperatorGroup } from '@rotaie/shared';
import { Store } from '@tanstack/react-store';
import type { ReactNode } from 'react';
import type { LayerName } from './map-view';

export type StatusFilter = 'all' | 'running' | 'waiting';

export interface Filters {
  groups: OperatorGroup[];
  cats: string[];
  levels: DelayLevelKey[];
  status: StatusFilter;
  calling: string | null;
  origin: string | null;
  dest: string | null;
  inView: boolean;
}

export const NO_FILTERS: Filters = { groups: [], cats: [], levels: [], status: 'all', calling: null, origin: null, dest: null, inView: false };

export interface UiState {
  filters: Filters;
  /** live id of the selected train, when it is on the map */
  selectedSid: number | null;
  layers: Record<LayerName, boolean>;
  follow: boolean;
  /** mobile bottom sheet */
  sheet: 'normal' | 'collapsed' | 'expanded';
  toast: string | null;
  tip: { content: ReactNode; x: number; y: number } | null;
}

export const ui = new Store<UiState>({
  filters: NO_FILTERS,
  selectedSid: null,
  layers: { stations: true, railway: false, hotspots: false, labels: true },
  follow: false,
  sheet: 'normal',
  toast: null,
  tip: null,
});

export const setUi = (patch: Partial<UiState> | ((s: UiState) => Partial<UiState>)) =>
  ui.setState((s) => ({ ...s, ...(typeof patch === 'function' ? patch(s) : patch) }));

export const setFilters = (patch: Partial<Filters>) => setUi((s) => ({ filters: { ...s.filters, ...patch } }));

let toastTimer: ReturnType<typeof setTimeout> | undefined;
export function toast(msg: string) {
  setUi({ toast: msg });
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => setUi({ toast: null }), 2200);
}

export function activeFilterCount(f: Filters): number {
  return f.groups.length + f.cats.length + f.levels.length + (f.status !== 'all' ? 1 : 0) + (f.calling ? 1 : 0) + (f.origin ? 1 : 0) + (f.dest ? 1 : 0);
}
