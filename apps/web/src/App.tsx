// App shell: the map, the board with its tabs, the detail sheet and the map controls.
import { Link, Outlet, useLoaderData, useSearch } from '@tanstack/react-router';
import { useStore } from '@tanstack/react-store';
import { useEffect, useMemo, useState } from 'react';
import { ChartTip } from './components/charts';
import { Kpis } from './components/Kpis';
import { Legend } from './components/Legend';
import { MapCanvas } from './components/MapCanvas';
import { MapTools } from './components/MapTools';
import { SearchBox } from './components/SearchBox';
import { StatusPill } from './components/StatusPill';
import { TimeBar } from './components/TimeBar';
import { useActions } from './lib/actions';
import { AppContext, type AppCtx, useApp } from './lib/app-context';
import { matchTrain } from './lib/filters';
import { LiveStore } from './lib/live-store';
import type { MapView } from './lib/map-view';
import { keepDetail } from './lib/search';
import { setUi, ui } from './lib/ui-store';
import { DetailSheet } from './panels/DetailPanel';

const TABS = [
  { to: '/', label: 'Trains' },
  { to: '/trip', label: 'Plan a trip' },
  { to: '/network', label: 'Network' },
  { to: '/lines', label: 'Lines' },
] as const;

export function Shell() {
  const { cfg, stations } = useLoaderData({ from: '__root__' });
  // One live store for the whole session, created once.
  const [live] = useState(() => new LiveStore({ pushIntervalS: cfg.pushIntervalS }));
  const [map, setMap] = useState<MapView | null>(null);

  useEffect(() => {
    live.start();
    return () => live.stop();
  }, [live]);

  const ctx = useMemo<AppCtx>(() => ({ cfg, live, map, stations, stationByCode: new Map(stations.map((s) => [s[0], s])), setMap }), [cfg, live, map, stations]);

  return (
    <AppContext.Provider value={ctx}>
      <MapCanvas />
      <Board />
      <DetailSheet />
      <MapTools />
      <Legend />
      <TimeBar />
      <Toast />
      <ChartTip />
      <Effects />
    </AppContext.Provider>
  );
}

function Board() {
  const sheet = useStore(ui, (s) => s.sheet);
  const search = useSearch({ strict: false });
  const detail = keepDetail(search);
  const toggle = () => setUi((s) => ({ sheet: s.sheet === 'collapsed' ? 'normal' : s.sheet === 'expanded' ? 'collapsed' : 'expanded' }));
  return (
    <aside id="board" className={`board${sheet === 'normal' ? '' : ` ${sheet}`}`} aria-label="Trains and analysis">
      <div className="sheet-handle" aria-hidden="true" onClick={toggle} />
      <header className="board-head">
        <div className="brand">
          <span className="wordmark">Rotaie</span>
          <StatusPill />
        </div>
        <SearchBox />
        <Kpis />
        <div className="tabs" role="tablist" aria-label="Views">
          {TABS.map((t) => (
            <Link
              key={t.to}
              to={t.to}
              search={detail}
              role="tab"
              activeOptions={{ exact: true, includeSearch: false }}
              activeProps={{ 'aria-selected': true }}
              inactiveProps={{ 'aria-selected': false }}
              onClick={() => setUi({ sheet: 'normal' })}
            >
              {t.label}
            </Link>
          ))}
        </div>
      </header>
      <section className="tab-body" role="tabpanel">
        <Outlet />
      </section>
    </aside>
  );
}

function Toast() {
  const msg = useStore(ui, (s) => s.toast);
  return (
    <div className="toast" role="status" hidden={!msg}>
      {msg}
    </div>
  );
}

/** Side effects that tie the UI state to the map and the page. */
function Effects() {
  const { map } = useApp();
  const filters = useStore(ui, (s) => s.filters);
  const layers = useStore(ui, (s) => s.layers);
  const search = useSearch({ strict: false });
  const { closeDetail } = useActions();
  const hasDetail = !!(search.train || search.station || search.number || search.seg);

  useEffect(() => {
    if (!map) return;
    map.setFilter((m) => matchTrain(filters, m));
  }, [map, filters]);

  useEffect(() => {
    if (!map) return;
    for (const [name, on] of Object.entries(layers)) if (map.layers[name as keyof typeof layers] !== on) map.setLayer(name as keyof typeof layers, on);
  }, [map, layers]);

  useEffect(() => {
    document.body.classList.toggle('has-detail', hasDetail);
  }, [hasDetail]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !hasDetail) return;
      if ((e.target as HTMLElement | null)?.closest('input, textarea, select')) return;
      closeDetail();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [hasDetail, closeDetail]);

  return null;
}
