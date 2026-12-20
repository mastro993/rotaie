// One train run: status, stops with platforms and times, delay chart and history.
import type { TrainDetail } from '@rotaie/shared';
import { useQuery } from '@tanstack/react-query';
import { useStore } from '@tanstack/react-store';
import { useEffect, useRef } from 'react';
import { LineChart } from '../../components/charts';
import { DelayChip, Platform } from '../../components/DelayChip';
import { useActions } from '../../lib/actions';
import { trainQuery } from '../../lib/api';
import { useApp, useLiveVersion } from '../../lib/app-context';
import { delayText, hm, title } from '../../lib/format';
import { setUi, toast, ui } from '../../lib/ui-store';
import { DetailError, DetailHead, DetailLoading } from './parts';
import { DayStrip, HistorySummary } from './history';

export function TrainView({ id }: { id: string }) {
  const { live, map } = useApp();
  useLiveVersion(['mode'], 0);
  // In the time machine, ask for the train as it was at that moment.
  const t = live.mode === 'replay' ? Math.round(live.replay.base / 60_000) * 60_000 : undefined;
  const q = useQuery(trainQuery(id, t));
  const d = q.data;
  const fitted = useRef(false);

  useEffect(() => {
    if (!map || !d) return;
    setUi({ selectedSid: d.sid });
    map.select(d.sid);
    map.showRoute(d);
    if (!fitted.current && d.geometry.coords.length) {
      fitted.current = true;
      map.fitTo(d.geometry.coords);
    }
  }, [map, d]);

  useEffect(
    () => () => {
      if (!map) return;
      map.select(null);
      map.showRoute(null);
      map.follow = false;
      setUi({ selectedSid: null });
    },
    [map],
  );

  if (q.isPending) return <DetailLoading label="Train" />;
  if (q.isError) return <DetailError label="Train" error={q.error} />;
  if (!d) return null;
  return <TrainBody d={d} />;
}

function statusLine(d: TrainDetail): string {
  const first = d.stops[0];
  const last = d.stops[d.stops.length - 1];
  const next = d.nextStop >= 0 ? d.stops[d.nextStop] : undefined;
  switch (d.status) {
    case 'planned':
      return first ? `Departs ${hm(first.estDep ?? first.schedDep)} from ${title(first.name)}` : 'Not departed yet';
    case 'running':
      return next ? `Next stop ${title(next.name)} at ${hm(next.estArr ?? next.estDep)}` : 'Running';
    case 'arrived':
      return `Arrived ${hm(last?.actArr ?? last?.estArr)}`;
    case 'cancelled':
      return 'Cancelled';
    default:
      return 'No recent updates';
  }
}

function TrainBody({ d }: { d: TrainDetail }) {
  const { map } = useApp();
  const actions = useActions();
  const follow = useStore(ui, (s) => s.follow);
  const pts = d.delaySeries.map(([t, v, place]) => ({
    x: t,
    y: v,
    tip: (
      <>
        <b>{hm(t)}</b> {delayText(v)}
        {place ? (
          <>
            <br />
            {title(place)}
          </>
        ) : null}
      </>
    ),
  }));
  const t0 = pts[0]?.x;
  const t1 = pts[pts.length - 1]?.x;

  return (
    <>
      <DetailHead>
        <p className="d-title">
          {d.cat} {d.num}
          <small>{d.catName !== d.cat ? d.catName : ''}</small>
        </p>
        <div className="d-route">
          {title(d.origin.name)}
          <span className="arrow">→</span>
          {title(d.dest.name)}
        </div>
        <div className="d-sub">
          {d.operator}
          {d.division ? `, ${d.division}` : ''}
          {d.duration ? ` · ${d.duration} h journey` : ''}
          {d.orientation ? ` · ${d.orientation}` : ''}
        </div>
        <div className="d-status">
          <DelayChip delay={d.delay} cancelled={d.cancelled} planned={d.status === 'planned'} />
          <span>{statusLine(d)}</span>
        </div>
        {d.lastDet ? (
          <div className="d-sub">
            Last detected at {title(d.lastDet.name)}, {hm(d.lastDet.t)}
            {d.updatedAt ? `. Updated ${hm(d.updatedAt)}` : ''}
          </div>
        ) : null}
        <div className="d-actions">
          {d.live && d.sid ? (
            <button
              type="button"
              aria-pressed={follow}
              onClick={() => {
                if (!map) return;
                const on = map.toggleFollow();
                if (on && map.selectedPos) map.flyTo(map.selectedPos, 11);
              }}
            >
              Follow on map
            </button>
          ) : null}
          <button type="button" onClick={() => map?.fitTo(d.geometry.coords)}>
            Show whole route
          </button>
          <button type="button" onClick={() => actions.openNumber(d.num, d.cat)}>
            Full history
          </button>
          <button type="button" onClick={() => void navigator.clipboard?.writeText(location.href).then(() => toast('Link copied'))}>
            Copy link
          </button>
        </div>
      </DetailHead>
      <div className="d-body">
        {d.notes.length ? (
          <p className={`notes${d.cancelled ? ' cancelled' : ''}`}>
            {d.notes.map((n, i) => (
              <span key={i}>
                {i ? <br /> : null}
                {n}
              </span>
            ))}
          </p>
        ) : null}
        <h4>Stops</h4>
        <Stops d={d} />
        {pts.length > 1 && t0 != null && t1 != null ? (
          <>
            <h4>Delay during the journey</h4>
            <LineChart
              points={pts}
              step
              unit="′"
              ariaLabel="Delay over the journey"
              xTicks={[
                { x: t0, label: hm(t0) },
                { x: t1, label: hm(t1) },
              ]}
            />
          </>
        ) : null}
        <h4>Last 30 days</h4>
        <HistorySummary s={d.history.summary} />
        <DayStrip recent={d.history.recent} />
      </div>
    </>
  );
}

function Stops({ d }: { d: TrainDetail }) {
  const { openStation } = useActions();
  // The train is between this stop and the next one.
  const pos = d.geometry.pos;
  const here = d.status === 'running' && pos?.state === 'moving' ? pos.from : -1;
  return (
    <ol className="stops">
      {d.stops.map((s, i) => {
        const sched = s.schedArr ?? s.schedDep;
        const exp = s.actArr ?? s.actDep ?? s.estArr ?? s.estDep;
        const dDelay = s.actArr ? s.delayArr : s.actDep ? s.delayDep : d.status === 'running' && !s.passed ? d.delay : null;
        const changed = exp != null && sched != null && Math.round((exp - sched) / 60_000) !== 0;
        const showDep = s.schedArr != null && s.schedDep != null && s.schedDep - s.schedArr >= 120_000;
        const atNow = pos?.state === 'at' && pos.from === i;
        const isHere = i === here;
        const cls = ['stop', s.passed && 'passed', s.cancelled && 'cancelled', isHere && 'here', atNow && 'at'].filter(Boolean).join(' ');
        const meta = s.cancelled
          ? 'Stop cancelled'
          : dDelay != null && (s.passed || d.status === 'running')
            ? `${delayText(dDelay)}${s.tpl ? ' · from usual timetable' : ''}`
            : s.tpl
              ? 'From usual timetable'
              : '';
        return (
          // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/click-events-have-key-events -- a shortcut; stations are also in search
          <li key={`${s.code}-${i}`} className={cls} style={{ cursor: 'pointer' }} onClick={() => openStation(s.code)}>
            <span className="node" />
            <span>
              <span className="name">{title(s.name)}</span>
              <Platform act={s.platAct} sched={s.platSched} />
              <span className="meta">{meta}</span>
            </span>
            <span className="times">
              {changed ? <s>{hm(sched)}</s> : null}
              <span className={`exp${changed && exp > sched ? ' late' : ''}`} title={s.actArr || s.actDep ? 'actual' : 'expected'}>
                {hm(changed ? exp : sched)}
              </span>
              {showDep ? <small>dep. {hm(s.actDep ?? s.estDep ?? s.schedDep)}</small> : null}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
