// Routes: each board tab is a route; the detail sheet is driven by search params (lib/search.ts).
import type { QueryClient } from '@tanstack/react-query';
import { createRootRouteWithContext, createRoute, createRouter, parseSearchWith, stringifySearchWith } from '@tanstack/react-router';
import { Shell } from './App';
import { configQuery, stationsQuery } from './lib/api';
import { detailSearch, linesSearch, networkSearch, tripSearch } from './lib/search';
import { LinesPanel } from './panels/LinesPanel';
import { NetworkPanel } from './panels/NetworkPanel';
import { TrainsPanel } from './panels/TrainsPanel';
import { TripPanel } from './panels/TripPanel';

const rootRoute = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  validateSearch: detailSearch,
  // The page needs the server config and the station list before anything else.
  loader: async ({ context: { queryClient } }) => {
    const [cfg, stations] = await Promise.all([
      queryClient.ensureQueryData(configQuery),
      queryClient.ensureQueryData(stationsQuery).catch(() => ({ stations: [] })),
    ]);
    return { cfg, stations: stations.stations };
  },
  // Loaded once: tab changes must not re-run it.
  staleTime: Number.POSITIVE_INFINITY,
  component: Shell,
  pendingComponent: () => <div className="boot">Rotaie</div>,
  errorComponent: ({ error }) => <div className="boot">Rotaie can’t reach its server: {error instanceof Error ? error.message : String(error)}</div>,
});

const trainsRoute = createRoute({ getParentRoute: () => rootRoute, path: '/', component: TrainsPanel });
const tripRoute = createRoute({ getParentRoute: () => rootRoute, path: '/trip', validateSearch: tripSearch, component: TripPanel });
const networkRoute = createRoute({ getParentRoute: () => rootRoute, path: '/network', validateSearch: networkSearch, component: NetworkPanel });
const linesRoute = createRoute({ getParentRoute: () => rootRoute, path: '/lines', validateSearch: linesSearch, component: LinesPanel });

export const routeTree = rootRoute.addChildren([trainsRoute, tripRoute, networkRoute, linesRoute]);

export function makeRouter(queryClient: QueryClient) {
  return createRouter({
    routeTree,
    context: { queryClient },
    defaultPreload: 'intent',
    // TanStack Query owns caching; the router only orchestrates.
    defaultPreloadStaleTime: 0,
    // Plain query strings (?number=9520, not ?number=%229520%22); the zod schemas coerce types.
    parseSearch: parseSearchWith((v) => v),
    stringifySearch: stringifySearchWith(String),
  });
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof makeRouter>;
  }
}
