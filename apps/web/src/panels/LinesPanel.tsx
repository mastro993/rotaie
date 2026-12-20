// "Lines" tab: where delay builds up (map layer + ranking) and the busiest relations (?days=).
import { useQuery } from '@tanstack/react-query';
import { getRouteApi, useNavigate } from '@tanstack/react-router';
import { useStore } from '@tanstack/react-store';
import { useEffect } from 'react';
import { Loading } from '../components/DelayChip';
import { useActions } from '../lib/actions';
import { routesQuery, segmentsQuery } from '../lib/api';
import { useApp, useStationName } from '../lib/app-context';
import { mins, pct, signed, title } from '../lib/format';
import { setUi, ui } from '../lib/ui-store';

const route = getRouteApi('/lines');

const SWATCHES = [
  ['#0B9B8A', 'holds time'],
  ['#E9B000', '+1.5 min'],
  ['#E2531F', '+3 min'],
  ['#991648', '+5 min or more'],
] as const;

const setHotspots = (on: boolean) => setUi((s) => ({ layers: { ...s.layers, hotspots: on } }));

export function LinesPanel() {
  const { days = 7 } = route.useSearch();
  const navigate = useNavigate();
  const { map } = useApp();
  const name = useStationName();
  const actions = useActions();
  const shown = useStore(ui, (s) => s.layers.hotspots);
  const segs = useQuery(segmentsQuery(days));
  const routes = useQuery(routesQuery(Math.max(days, 7)));

  // The layer is on while this tab is open (unless hidden here), off when leaving.
  useEffect(() => {
    setHotspots(true);
    return () => setHotspots(false);
  }, []);

  useEffect(() => {
    if (map && segs.data) map.setSegments(segs.data.segments, name);
  }, [map, segs.data, name]);

  const worst = [...(segs.data?.segments ?? [])].sort((a, b) => (b.gain ?? 0) - (a.gain ?? 0)).slice(0, 15);

  return (
    <>
      <h3>Where delay builds up</h3>
      <p className="hint">Each stretch between two consecutive stops is coloured by the delay trains gain on it on average. Thicker means more trains.</p>
      <div className="row2">
        <label className="field">
          <span>Period</span>
          <select value={days} onChange={(e) => navigate({ to: '/lines', search: (prev) => ({ ...prev, days: Number(e.target.value) }) })}>
            <option value={1}>Today</option>
            <option value={7}>Last 7 days</option>
            <option value={30}>Last 30 days</option>
            <option value={90}>Last 90 days</option>
          </select>
        </label>
        <label className="field">
          <span>Map layer</span>
          <select value={shown ? 'on' : 'off'} onChange={(e) => setHotspots(e.target.value === 'on')}>
            <option value="on">Shown</option>
            <option value="off">Hidden</option>
          </select>
        </label>
      </div>
      <div style={{ display: 'flex', gap: 10, fontSize: 12, color: 'var(--paper-dim)', margin: '2px 0 6px' }}>
        {SWATCHES.map(([color, label]) => (
          <span key={label}>
            <i style={{ display: 'inline-block', width: 18, height: 4, background: color, verticalAlign: 'middle' }} /> {label}
          </span>
        ))}
      </div>
      {segs.isPending ? (
        <Loading />
      ) : segs.isError ? (
        <p className="empty-state">{segs.error.message}</p>
      ) : worst.length ? (
        <table className="table">
          <thead>
            <tr>
              <th>Stretch</th>
              <th className="n">Trains</th>
              <th className="n">Gained</th>
            </tr>
          </thead>
          <tbody>
            {worst.map((s) => (
              <tr
                key={`${s.a}|${s.b}`}
                className="click"
                onClick={() => {
                  map?.fitTo([s.ca, s.cb], { maxZoom: 10 });
                  actions.openSegment(s.a, s.b, Math.max(days, 7));
                }}
              >
                <td>
                  {title(name(s.a))} – {title(name(s.b))}
                </td>
                <td className="n">{s.n}</td>
                <td className="n">{signed(s.gain)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="empty-state">Not enough history for this period yet.</p>
      )}
      <h3>Busiest relations</h3>
      <p className="hint">Origin to destination, with the share of runs arriving on time. Open one to see every train on it.</p>
      {routes.data?.routes.length ? (
        <table className="table">
          <thead>
            <tr>
              <th>Relation</th>
              <th className="n">Runs</th>
              <th className="n">On time</th>
              <th className="n">Avg</th>
            </tr>
          </thead>
          <tbody>
            {routes.data.routes.map((x) => (
              <tr key={`${x.oc}|${x.dc}`} className="click" onClick={() => actions.openTab('/trip', { from: x.oc, to: x.dc })}>
                <td>
                  {title(x.origin)} – {title(x.dest)}
                </td>
                <td className="n">{x.runs}</td>
                <td className="n">{pct(x.onTime)}</td>
                <td className="n">{mins(x.avg)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : routes.isPending ? null : (
        <p className="empty-state">No relations recorded yet.</p>
      )}
    </>
  );
}
