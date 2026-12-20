// "Network" tab: punctuality of the whole network, now and for any past day (?date=).
import { delayLevel, GROUP_NAMES, type GroupStats, type OperatorGroup, type Overview, type TrendResponse } from '@rotaie/shared';
import { useQuery } from '@tanstack/react-query';
import { getRouteApi, useNavigate } from '@tanstack/react-router';
import { Bars, LineChart, ShareBar } from '../components/charts';
import { DelayChip, Loading } from '../components/DelayChip';
import { useActions } from '../lib/actions';
import { overviewQuery, trendQuery } from '../lib/api';
import { useApp } from '../lib/app-context';
import { dayLabel, dayShort, mins, pct, romeDateKey, title } from '../lib/format';
import { TrainRow } from './TrainsPanel';

const route = getRouteApi('/network');
const HIST_COLORS = ['#0B9B8A', '#5DB9AD', '#E9B000', '#E2531F', '#991648', '#5E0E2C'];

export function NetworkPanel() {
  const { date: picked } = route.useSearch();
  const navigate = useNavigate();
  const today = romeDateKey();
  const date = picked ?? today;
  const overview = useQuery(overviewQuery(date, date === today));
  const trend = useQuery(trendQuery(30));

  return (
    <>
      <h3>Network punctuality</h3>
      <div className="row2">
        <label className="field">
          <span>Day</span>
          <input
            type="date"
            max={today}
            value={date}
            onChange={(e) =>
              navigate({ to: '/network', search: (prev) => ({ ...prev, date: e.target.value && e.target.value !== today ? e.target.value : undefined }) })
            }
          />
        </label>
      </div>
      {overview.isPending ? (
        <Loading />
      ) : overview.isError ? (
        <p className="empty-state">{overview.error.message}</p>
      ) : (
        <OverviewBody d={overview.data} trend={trend.data} />
      )}
    </>
  );
}

function OverviewBody({ d, trend }: { d: Overview; trend: TrendResponse | undefined }) {
  const { live } = useApp();
  const actions = useActions();
  const s = d.summary;
  const isToday = d.date === romeDateKey();
  const now = d.now;
  const total = d.histogram.reduce((a, h) => a + h.n, 0) || 1;
  const tdays = trend?.days ?? [];
  const firstDay = tdays[0];
  const lastDay = tdays[tdays.length - 1];

  return (
    <>
      {now ? (
        <>
          <h3>Right now</h3>
          <div className="kv">
            <div>
              <span className="v">{now.running.toLocaleString('en')}</span>
              <span className="k">trains running{now.network?.running ? ` (RFI counts ${now.network.running.toLocaleString('en')})` : ''}</span>
            </div>
            <div>
              <span className="v">{pct(now.onTime)}</span>
              <span className="k">within 5 min of schedule</span>
            </div>
            <div>
              <span className="v">{now.late15}</span>
              <span className="k">running 15+ min late</span>
            </div>
          </div>
        </>
      ) : null}
      <h3>{isToday ? 'Arrived so far today' : dayLabel(d.date)}</h3>
      {s.measured ? (
        <>
          <div className="kv">
            <div>
              <span className="v">{pct(s.onTime)}</span>
              <span className="k">arrived on time (within 5 min)</span>
            </div>
            <div>
              <span className="v">{pct(s.within15)}</span>
              <span className="k">within 15 minutes</span>
            </div>
            <div>
              <span className="v">{s.cancelled}</span>
              <span className="k">cancelled ({s.cancelRate}%)</span>
            </div>
          </div>
          <p className="hint">
            {s.measured.toLocaleString('en')} completed runs. Median delay {s.median} min, 9 in 10 within {s.p90} min
            {s.partial ? `, ${s.partial} partially cancelled` : ''}.
          </p>
          <div>
            <ShareBar
              ariaLabel="Arrival delay distribution"
              parts={d.histogram.map((h, i) => ({ value: h.n, color: HIST_COLORS[i] ?? '#999', label: `${h.label} min` }))}
            />
            <div className="hist-legend">
              {d.histogram.map((h, i) => (
                <span key={h.label}>
                  <i style={{ background: HIST_COLORS[i] }} />
                  {h.label} min <b>{Math.round((h.n / total) * 100)}%</b>
                </span>
              ))}
            </div>
          </div>
          <h3>By hour of arrival</h3>
          <p className="hint">Average delay at the final stop, in minutes.</p>
          <Bars
            unit="′"
            ariaLabel="Average delay by hour"
            data={d.byHour.map((b) => ({
              value: b.avg,
              color: b.avg != null ? delayLevel(Math.round(b.avg)).color : undefined,
              tick: b.h % 3 === 0 ? String(b.h) : '',
              tip: b.n ? (
                <>
                  <b>
                    {b.h}:00–{b.h + 1}:00
                  </b>
                  <br />
                  {b.avg} min average
                  <br />
                  {b.late}% late, {b.n} runs
                </>
              ) : (
                `${b.h}:00 no arrivals`
              ),
            }))}
          />
          <h3>By operator</h3>
          <StatsTable rows={d.byGroup} name={(k) => GROUP_NAMES[k as OperatorGroup] ?? k} />
          <h3>By category</h3>
          <StatsTable rows={d.byCategory} name={(k) => k} />
        </>
      ) : (
        <p className="empty-state">No completed runs recorded for this day yet.</p>
      )}
      {tdays.length > 1 && firstDay && lastDay ? (
        <>
          <h3>Last 30 days</h3>
          <p className="hint">Share of runs arriving on time, per day.</p>
          <LineChart
            unit="%"
            ariaLabel="On-time share per day"
            points={tdays.map((x, i) => ({
              x: i,
              y: x.onTime,
              tip: (
                <>
                  <b>{dayShort(x.date)}</b>
                  <br />
                  {pct(x.onTime)} on time
                  <br />
                  {x.avg ?? '—'} min average, {x.cancelled} cancelled
                </>
              ),
            }))}
            xTicks={[
              { x: 0, label: dayShort(firstDay.date) },
              { x: tdays.length - 1, label: dayShort(lastDay.date) },
            ]}
          />
        </>
      ) : null}
      {now?.worstNow.length ? (
        <>
          <h3>Most delayed right now</h3>
          <div className="rows">
            {now.worstNow.map((m) => (
              <TrainRow key={m.i} m={m} onClick={() => (live.metas.has(m.i) ? actions.selectTrain(m.i) : actions.openTrain(m.id))} />
            ))}
          </div>
        </>
      ) : null}
      {d.worst.length ? (
        <>
          <h3>{isToday ? 'Worst delays today' : 'Worst delays that day'}</h3>
          <table className="table">
            <tbody>
              {d.worst.map((w) => (
                <tr key={w.id} className="click" onClick={() => actions.openTrain(w.id)}>
                  <td>
                    <b>
                      {w.cat} {w.num}
                    </b>
                    <br />
                    <span style={{ color: 'var(--paper-dim)' }}>
                      {title(w.origin)} – {title(w.dest)}
                    </span>
                  </td>
                  <td className="n">
                    <DelayChip delay={w.delay} short />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      ) : null}
      {d.cancelled.length ? (
        <>
          <h3>Cancelled</h3>
          <table className="table">
            <tbody>
              {d.cancelled.map((w) => (
                <tr key={w.id} className="click" onClick={() => actions.openTrain(w.id)}>
                  <td>
                    <b>
                      {w.cat} {w.num}
                    </b>{' '}
                    {w.dep || ''}
                  </td>
                  <td>
                    {title(w.origin)} – {title(w.dest)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      ) : null}
    </>
  );
}

function StatsTable({ rows, name }: { rows: GroupStats[]; name: (key: string) => string }) {
  return (
    <table className="table">
      <thead>
        <tr>
          <th>
            <span className="sr-only">Name</span>
          </th>
          <th className="n">Runs</th>
          <th className="n">On time</th>
          <th className="n">Avg</th>
          <th className="n">Canc.</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key}>
            <td>{name(r.key)}</td>
            <td className="n">{r.runs}</td>
            <td className="n">{pct(r.onTime)}</td>
            <td className="n">{mins(r.avg)}</td>
            <td className="n">{r.cancelled}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
