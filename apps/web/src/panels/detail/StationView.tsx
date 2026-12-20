// A station: live board, trains approaching, punctuality and the least punctual trains.
import type { BoardItem } from '@rotaie/shared';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Bars } from '../../components/charts';
import { DelayChip, Loading, Platform } from '../../components/DelayChip';
import { useActions } from '../../lib/actions';
import { stationBoardQuery, stationQuery } from '../../lib/api';
import { useApp } from '../../lib/app-context';
import { hm, mins, pct, title } from '../../lib/format';
import { setFilters } from '../../lib/ui-store';
import { DetailError, DetailHead, DetailLoading } from '../DetailPanel';

export function StationView({ code }: { code: string }) {
  const { map, live, stationByCode } = useApp();
  const actions = useActions();
  const st = stationByCode.get(code);
  const info = useQuery(stationQuery(code));
  const [tab, setTab] = useState<'dep' | 'arr'>('dep');

  useEffect(() => {
    if (map && st) map.flyTo([st[2], st[3]], 12);
  }, [map, st]);

  const label = st ? title(st[1]) : 'Station';
  if (info.isPending) return <DetailLoading label={label} />;
  if (info.isError) return <DetailError label={label} error={info.error} />;
  const { station, stats: s, heading } = info.data;

  return (
    <>
      <DetailHead>
        <p className="d-title">{title(station.name)}</p>
        <div className="d-sub">{s.calls ? `${s.calls.toLocaleString('en')} train calls in the last ${s.days} days` : 'No history yet'}</div>
        <div className="d-actions">
          <button
            type="button"
            onClick={() => {
              setFilters({ calling: code });
              actions.openTab('/');
            }}
          >
            Show trains calling here
          </button>
          <button type="button" onClick={() => actions.openTab('/trip', { from: code })}>
            Plan a trip from here
          </button>
          <button type="button" onClick={() => actions.openTab('/trip', { to: code })}>
            Plan a trip to here
          </button>
        </div>
      </DetailHead>
      <div className="d-body">
        <div className="board-tabs" role="tablist">
          <button type="button" role="tab" aria-selected={tab === 'dep'} onClick={() => setTab('dep')}>
            Departures
          </button>
          <button type="button" role="tab" aria-selected={tab === 'arr'} onClick={() => setTab('arr')}>
            Arrivals
          </button>
        </div>
        <LiveBoard code={code} tab={tab} />
        {heading.length ? (
          <>
            <h4>Approaching now</h4>
            <table className="table">
              <tbody>
                {heading.map((m) => (
                  <tr key={m.i} className="click" onClick={() => (live.metas.has(m.i) ? actions.selectTrain(m.i) : actions.openTrain(m.id))}>
                    <td className="n" style={{ textAlign: 'left', width: 46 }}>
                      {hm(m.eta)}
                    </td>
                    <td>
                      <b>
                        {m.c} {m.n}
                      </b>{' '}
                      from {title(m.on)}
                    </td>
                    <td className="n">
                      <DelayChip delay={m.d} short />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        ) : null}
        <h4>Punctuality here, last {s.days} days</h4>
        {s.departures.measured ? (
          <>
            <div className="kv">
              <div>
                <span className="v">{pct(s.departures.onTime)}</span>
                <span className="k">departures on time</span>
              </div>
              <div>
                <span className="v">{mins(s.departures.avg)}</span>
                <span className="k">average departure delay</span>
              </div>
              <div>
                <span className="v">{mins(s.departures.p90)}</span>
                <span className="k">9 in 10 leave within</span>
              </div>
            </div>
            <p className="hint">Average departure delay by hour of the day.</p>
            <Bars
              unit="′"
              ariaLabel="Average departure delay by hour"
              data={s.byHour.map((b) => ({
                value: b.avg,
                tick: b.h % 3 === 0 ? String(b.h) : '',
                tip: b.n ? (
                  <>
                    <b>
                      {b.h}:00–{b.h + 1}:00
                    </b>
                    <br />
                    {b.avg} min average, {b.late}% late
                    <br />
                    {b.n} calls
                  </>
                ) : (
                  `${b.h}:00 no trains`
                ),
              }))}
            />
            {s.worstTrains.length ? (
              <>
                <h4>Least punctual trains here</h4>
                <table className="table">
                  <thead>
                    <tr>
                      <th>Train</th>
                      <th className="n">Calls</th>
                      <th className="n">Avg delay</th>
                      <th className="n">Late</th>
                    </tr>
                  </thead>
                  <tbody>
                    {s.worstTrains.map((w) => (
                      <tr key={w.num} className="click" onClick={() => actions.openNumber(w.num)}>
                        <td>{w.train}</td>
                        <td className="n">{w.n}</td>
                        <td className="n">{mins(w.avg)}</td>
                        <td className="n">{pct(w.late)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            ) : null}
          </>
        ) : (
          <p className="hint">Not enough history yet. Statistics appear after the collector has watched this station for a while.</p>
        )}
      </div>
    </>
  );
}

function LiveBoard({ code, tab }: { code: string; tab: 'dep' | 'arr' }) {
  const { live } = useApp();
  const actions = useActions();
  const board = useQuery(stationBoardQuery(code));
  if (board.isPending) return <Loading />;
  if (board.isError) return <p className="empty-state">Live board unavailable right now.</p>;
  const list = tab === 'dep' ? board.data.departures : board.data.arrivals;
  if (!list.length) return <p className="empty-state">No trains in the next 90 minutes.</p>;
  const open = (x: BoardItem) => {
    if (x.sid && live.metas.has(x.sid)) actions.selectTrain(x.sid);
    else if (x.runId) actions.openTrain(x.runId);
  };
  return (
    <table className="sboard">
      <tbody>
        {list.map((x) => {
          const exp = x.sched + Math.max(0, x.delay || 0) * 60_000;
          return (
            <tr key={`${x.cat}${x.num}${x.sched}`} className={x.done ? 'done' : ''} onClick={() => open(x)}>
              <td className="t">
                {x.delay > 0 ? (
                  <>
                    <s>{hm(x.sched)}</s>
                    {hm(exp)}
                  </>
                ) : (
                  hm(x.sched)
                )}
              </td>
              <td className="tn">
                {x.cat} {x.num}
              </td>
              <td>{title(x.other)}</td>
              <td style={{ textAlign: 'right' }}>
                {x.cancelled ? <DelayChip delay={0} cancelled /> : x.notStarted && !x.delay ? null : <DelayChip delay={x.delay} short />}
                <Platform act={x.platAct} sched={x.platSched} />
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
