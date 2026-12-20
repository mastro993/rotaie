// "Plan a trip" tab: direct trains between two stations with live status, history and risk.
// The search lives in the URL (?from=&to=&date=&time=&days=), so a trip can be shared.
import type { RiskLevel, TripLeg, TripResponse, TripTrain } from '@rotaie/shared';
import { useQuery } from '@tanstack/react-query';
import { getRouteApi, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { Bars } from '../components/charts';
import { DelayChip, Loading } from '../components/DelayChip';
import { StationField } from '../components/StationField';
import { useActions } from '../lib/actions';
import { tripQuery } from '../lib/api';
import { useApp } from '../lib/app-context';
import { duration, hm, pct, plural, romeDateKey, title, WEEKDAY_NAMES, WEEKDAYS } from '../lib/format';

const route = getRouteApi('/trip');

const RISK_TEXT: Record<RiskLevel, string> = { low: 'Low risk', medium: 'Some risk', high: 'High risk', unknown: 'Not enough data' };

export function TripPanel() {
  const s = route.useSearch();
  const navigate = useNavigate();
  const [from, setFrom] = useState(s.from ?? null);
  const [to, setTo] = useState(s.to ?? null);
  const [date, setDate] = useState(() => s.date ?? romeDateKey());
  const [time, setTime] = useState(() => s.time ?? hm(Date.now()));
  const [days, setDays] = useState(s.days ?? 28);
  const [problem, setProblem] = useState<string | null>(null);

  // Links from elsewhere (a station's "plan a trip from here") change the URL.
  const [linked, setLinked] = useState({ from: s.from, to: s.to });
  if (linked.from !== s.from || linked.to !== s.to) {
    setLinked({ from: s.from, to: s.to });
    if (linked.from !== s.from) setFrom(s.from ?? null);
    if (linked.to !== s.to) setTo(s.to ?? null);
  }

  const params =
    s.from && s.to && s.from !== s.to ? { from: s.from, to: s.to, date: s.date ?? romeDateKey(), time: s.time ?? '00:00', days: s.days ?? 28 } : null;
  const q = useQuery({ ...tripQuery(params ?? { from: '', to: '', date: '', time: '', days: 0 }), enabled: !!params });

  const go = () => {
    if (!from || !to) return setProblem('Choose a departure and an arrival station.');
    if (from === to) return setProblem('Departure and arrival are the same station.');
    setProblem(null);
    navigate({ to: '/trip', search: (prev) => ({ ...prev, from, to, date, time: time || '00:00', days }) });
  };

  return (
    <>
      <h3>Plan a trip</h3>
      <p className="hint">Direct trains between two stations, with how they performed on this stretch over recent weeks.</p>
      <div style={{ display: 'grid' }}>
        <StationField label="From" placeholder="Departure station" value={from} onChange={setFrom} />
        <button
          type="button"
          className="swap"
          aria-label="Swap stations"
          onClick={() => {
            setFrom(to);
            setTo(from);
          }}
        >
          ⇅
        </button>
        <StationField label="To" placeholder="Arrival station" value={to} onChange={setTo} />
      </div>
      <div className="row3">
        <label className="field">
          <span>Day</span>
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        <label className="field">
          <span>From time</span>
          <input type="time" value={time} onChange={(e) => setTime(e.target.value)} />
        </label>
      </div>
      <div className="row2">
        <label className="field">
          <span>History window</span>
          <select value={days} onChange={(e) => setDays(Number(e.target.value))}>
            <option value={14}>2 weeks</option>
            <option value={28}>4 weeks</option>
            <option value={60}>2 months</option>
            <option value={120}>4 months</option>
          </select>
        </label>
        <div className="field">
          <span>&nbsp;</span>
          <button type="button" className="btn" onClick={go}>
            Find trains
          </button>
        </div>
      </div>
      {problem ? (
        <p className="empty-state">{problem}</p>
      ) : !params ? null : q.isPending ? (
        <Loading>Looking up trains and their history…</Loading>
      ) : q.isError ? (
        <p className="empty-state">{q.error.message}</p>
      ) : (
        <TripResults d={q.data} />
      )}
    </>
  );
}

function TripResults({ d }: { d: TripResponse }) {
  const { live } = useApp();
  const actions = useActions();
  const s = d.summary;
  const wd = (new Date(`${d.date}T12:00:00Z`).getUTCDay() + 6) % 7;
  const isToday = d.date === romeDateKey();
  const open = (t: TripTrain) => {
    if (t.live?.sid && live.metas.has(t.live.sid)) actions.selectTrain(t.live.sid);
    else if (t.live?.runId) actions.openTrain(t.live.runId);
    else actions.openNumber(t.num, t.cat);
  };
  return (
    <>
      <h3>
        {title(d.from.name)} → {title(d.to.name)}
      </h3>
      {s.runs ? (
        <>
          <div className="kv">
            <div>
              <span className="v">{pct(s.onTime)}</span>
              <span className="k">arrive on time</span>
            </div>
            <div>
              <span className="v">{s.p90 != null ? `${s.p90}′` : '—'}</span>
              <span className="k">9 in 10 arrive within</span>
            </div>
            <div>
              <span className="v">{s.cancelRate ?? 0}%</span>
              <span className="k">cancelled</span>
            </div>
          </div>
          <p className="hint">
            {s.runs.toLocaleString('en')} journeys on this stretch in the last {d.days} days. Delay{' '}
            {(s.avgGain ?? 0) > 0 ? `grows by ${s.avgGain} min` : 'does not grow'} on average between the two stations.
          </p>
          <p className="hint" style={{ marginBottom: 2 }}>
            Average arrival delay by departure hour
          </p>
          <Bars
            unit="′"
            ariaLabel="Average arrival delay by departure hour"
            data={d.byHour.map((b) => ({
              value: b.avg,
              tick: b.h % 3 === 0 ? String(b.h) : '',
              tip: b.n ? (
                <>
                  <b>
                    Leaving {b.h}:00–{b.h + 1}:00
                  </b>
                  <br />
                  {b.avg} min average arrival delay
                  <br />
                  {b.late}% late, {b.n} journeys
                </>
              ) : (
                `${b.h}:00 no trains`
              ),
            }))}
          />
        </>
      ) : (
        <p className="hint">No history for this stretch yet{d.trains.length ? ', showing today’s trains only' : ''}.</p>
      )}
      <div className="list-head">
        <strong>
          {plural(d.trains.length, 'direct train')} {isToday ? 'from' : 'usually running from'} {d.time}
        </strong>
      </div>
      {d.trains.length ? (
        d.trains.map((t) => <TripRow key={`${t.cat}${t.num}${t.dep}`} t={t} wd={wd} onOpen={() => open(t)} />)
      ) : (
        <p className="empty-state">No direct trains found. Try an earlier time, a longer history window, or nearby stations.</p>
      )}
      {d.solutions?.length ? (
        <>
          <h3>Official timetable, including changes</h3>
          {d.solutions.map((sol, i) => (
            <Solution key={i} legs={sol.legs} duration={sol.duration} />
          ))}
        </>
      ) : null}
    </>
  );
}

function TripRow({ t, wd, onOpen }: { t: TripTrain; wd: number; onOpen: () => void }) {
  const s = t.stats;
  const L = t.live;
  const depEst = L?.depEst && L.depSched && L.depEst - L.depSched >= 60_000 ? hm(L.depEst) : null;
  const arrEst = L?.arrEst && L.arrSched && L.arrEst - L.arrSched >= 60_000 ? hm(L.arrEst) : null;
  return (
    <div
      className="trip"
      tabIndex={0}
      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- a card with block content, laid out as a grid
      role="button"
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onOpen();
        }
      }}
    >
      <div className="times">
        {t.dep || '—'}
        {depEst ? <span className="est">exp. {depEst}</span> : null}
        <br />
        <span className="arr">{t.arr || '—'}</span>
        {arrEst ? <span className="est">exp. {arrEst}</span> : null}
      </div>
      <div className="what">
        <b>
          {t.cat} {t.num}
        </b>{' '}
        {L ? <DelayChip delay={L.cancelled ? 0 : L.delay} cancelled={L.cancelled} planned={L.status === 'planned'} short /> : null}
        <small>
          {title(t.origin)} – {title(t.dest)}
        </small>
        <small>
          {duration(t.duration)}
          {L?.platform ? `, platform ${L.platform}` : ''}
        </small>
      </div>
      <div>
        <span className={`risk risk-${t.risk.level}`} title={t.risk.label}>
          {RISK_TEXT[t.risk.level]}
        </span>
      </div>
      <div className="stats">
        {s ? (
          <>
            <span>
              <b>{pct(s.onTime)}</b> on time
            </span>
            <span>
              usually <b>{s.median ?? 0} min</b> late, bad days <b>{s.p90 ?? 0} min</b>
            </span>
            {s.cancelled ? (
              <span>
                <b>{s.cancelRate}%</b> cancelled
              </span>
            ) : null}
          </>
        ) : (
          <span>No history yet</span>
        )}{' '}
        {t.weekdays ? (
          <span className="wd" title="Days it ran in the window">
            {t.weekdays.map((n, k) => (
              <i key={k} className={`${n ? 'on' : ''}${k === wd ? ' today' : ''}`} title={`${WEEKDAY_NAMES[k]}: ${plural(n, 'run')}`}>
                {WEEKDAYS[k]}
              </i>
            ))}
          </span>
        ) : null}
      </div>
    </div>
  );
}

function Solution({ legs, duration: dur }: { legs: TripLeg[]; duration: string | null }) {
  const first = legs[0];
  const last = legs[legs.length - 1];
  const at = (iso: string | undefined) => hm(iso ? Date.parse(iso) : null);
  return (
    <div className="trip" style={{ cursor: 'default' }}>
      <div className="times">
        {at(first?.dep)}
        <br />
        <span className="arr">{at(last?.arr)}</span>
      </div>
      <div className="what">
        {legs.map((l, i) => (
          <span key={i}>
            <b>
              {l.cat} {l.num}
            </b>{' '}
            <small>
              {title(l.from)} {at(l.dep)} – {title(l.to)} {at(l.arr)}
              {l.stats ? `, ${l.stats.onTime}% on time` : ''}
            </small>
          </span>
        ))}
        <small>
          {legs.length > 1 ? `${plural(legs.length - 1, 'change')}, ` : ''}
          {dur || ''}
        </small>
      </div>
      <div>
        {legs.map((l, i) => (
          <span key={i}>
            {i ? <br /> : null}
            <span className={`risk risk-${l.risk.level}`}>{RISK_TEXT[l.risk.level]}</span>
          </span>
        ))}
      </div>
    </div>
  );
}
