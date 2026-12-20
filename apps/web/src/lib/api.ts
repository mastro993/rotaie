// Typed access to the Rotaie API, as TanStack Query option factories.
// Every response type comes from @rotaie/shared, the same types the server returns.
import type {
  ConfigResponse,
  CorridorResponse,
  LiveSnapshot,
  Overview,
  ReplayFrame,
  RoutesResponse,
  SearchResponse,
  SegmentsResponse,
  StationBoard,
  StationInfo,
  StationsResponse,
  TrainDetail,
  TrainNumberHistory,
  TrendResponse,
  TripResponse,
} from '@rotaie/shared';
import { keepPreviousData, queryOptions } from '@tanstack/react-query';

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export async function api<T>(path: string, { signal }: { signal?: AbortSignal } = {}): Promise<T> {
  const res = await fetch(path, { signal });
  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    try {
      msg = ((await res.json()) as { error?: string }).error ?? msg;
    } catch {
      /* not JSON */
    }
    throw new ApiError(msg, res.status);
  }
  return (await res.json()) as T;
}

const enc = encodeURIComponent;
const qs = (params: Record<string, string | number | undefined | null>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v != null && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
};

export const configQuery = queryOptions({
  queryKey: ['config'],
  queryFn: ({ signal }) => api<ConfigResponse>('/api/config', { signal }),
  staleTime: Number.POSITIVE_INFINITY,
});

export const stationsQuery = queryOptions({
  queryKey: ['stations'],
  queryFn: ({ signal }) => api<StationsResponse>('/api/stations', { signal }),
  staleTime: 10 * 60_000,
});

export const liveSnapshot = () => api<LiveSnapshot>('/api/live');
export const replayFrame = (t: number) => api<ReplayFrame>(`/api/replay?t=${Math.round(t)}`);

export const searchQuery = (q: string) =>
  queryOptions({
    queryKey: ['search', q],
    queryFn: ({ signal }) => api<SearchResponse>(`/api/search${qs({ q })}`, { signal }),
    staleTime: 15_000,
  });

/** One train run. `t` asks for its state at a past moment (time machine). */
export const trainQuery = (id: string, t?: number) =>
  queryOptions({
    queryKey: ['train', id, t ?? null],
    queryFn: ({ signal }) => api<TrainDetail>(`/api/train/${enc(id)}${qs({ t })}`, { signal }),
    placeholderData: keepPreviousData,
    // Live trains refresh every 30 seconds; past runs don't change.
    refetchInterval: (q) => (q.state.data?.live ? 30_000 : false),
  });

export const trainNumberQuery = (num: string, days = 60) =>
  queryOptions({
    queryKey: ['train-number', num, days],
    queryFn: ({ signal }) => api<TrainNumberHistory>(`/api/train-number/${enc(num)}${qs({ days })}`, { signal }),
    staleTime: 60_000,
  });

export const stationQuery = (code: string, days = 14) =>
  queryOptions({
    queryKey: ['station', code, days],
    queryFn: ({ signal }) => api<StationInfo>(`/api/station/${enc(code)}${qs({ days })}`, { signal }),
    staleTime: 60_000,
  });

export const stationBoardQuery = (code: string) =>
  queryOptions({
    queryKey: ['station-board', code],
    queryFn: ({ signal }) => api<StationBoard>(`/api/station/${enc(code)}/board`, { signal }),
    refetchInterval: 60_000,
    retry: 1,
  });

export const corridorQuery = (from: string, to: string, days: number) =>
  queryOptions({
    queryKey: ['corridor', from, to, days],
    queryFn: ({ signal }) => api<CorridorResponse>(`/api/corridor${qs({ from, to, days })}`, { signal }),
    staleTime: 120_000,
  });

export const overviewQuery = (date: string, isToday: boolean) =>
  queryOptions({
    queryKey: ['overview', date],
    queryFn: ({ signal }) => api<Overview>(`/api/overview${qs({ date })}`, { signal }),
    refetchInterval: isToday ? 60_000 : false,
    placeholderData: keepPreviousData,
  });

export const trendQuery = (days = 30) =>
  queryOptions({
    queryKey: ['trend', days],
    queryFn: ({ signal }) => api<TrendResponse>(`/api/trend${qs({ days })}`, { signal }),
    staleTime: 5 * 60_000,
  });

export const segmentsQuery = (days: number) =>
  queryOptions({
    queryKey: ['segments', days],
    queryFn: ({ signal }) => api<SegmentsResponse>(`/api/segments${qs({ days })}`, { signal }),
    staleTime: 2 * 60_000,
  });

export const routesQuery = (days: number) =>
  queryOptions({
    queryKey: ['routes', days],
    queryFn: ({ signal }) => api<RoutesResponse>(`/api/routes${qs({ days })}`, { signal }),
    staleTime: 5 * 60_000,
  });

export interface TripParams {
  from: string;
  to: string;
  date: string;
  time: string;
  days: number;
}

export const tripQuery = (p: TripParams) =>
  queryOptions({
    queryKey: ['trip', p],
    queryFn: ({ signal }) => api<TripResponse>(`/api/trip${qs({ ...p })}`, { signal }),
    staleTime: 60_000,
  });
