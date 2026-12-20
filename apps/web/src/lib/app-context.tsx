// Long-lived objects shared by the whole app: server config, station list, live store and map.
import type { CompactStation, ConfigResponse } from '@rotaie/shared';
import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { LiveEvent, LiveStore } from './live-store';
import type { MapView } from './map-view';

export interface AppCtx {
  cfg: ConfigResponse;
  live: LiveStore;
  map: MapView | null;
  stations: CompactStation[];
  stationByCode: Map<string, CompactStation>;
  setMap: (m: MapView | null) => void;
}

export const AppContext = createContext<AppCtx | null>(null);

export function useApp(): AppCtx {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp outside <AppContext>');
  return ctx;
}

/** Re-renders when the live store emits one of `events`, at most every `delayMs`. */
export function useLiveVersion(events: LiveEvent[], delayMs = 400): number {
  const { live } = useApp();
  const [v, setV] = useState(0);
  const key = events.join(',');
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    const bump = () => {
      if (t) return;
      t = setTimeout(() => {
        t = undefined;
        setV((x) => x + 1);
      }, delayMs);
    };
    const offs = key.split(',').map((e) => live.on(e as LiveEvent, bump));
    return () => {
      clearTimeout(t);
      for (const off of offs) off();
    };
  }, [live, key, delayMs]);
  return v;
}

/** Display name of a station code, from the station list. */
export function useStationName() {
  const { stationByCode } = useApp();
  return useCallback((code: string) => stationByCode.get(code)?.[1] ?? code, [stationByCode]);
}

/** Current time, refreshed every `ms` milliseconds (clocks, the time bar). */
export function useNow(ms: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}
