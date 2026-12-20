// Pieces shared by the train and train-number views.
import { type DateKey, delayLevel, type RunStatus, type Summary } from '@rotaie/shared';
import { dayShort, delayText, mins, pct } from '../../lib/format';

export function HistorySummary({ s }: { s: Summary | undefined }) {
  if (!s?.runs) return <p className="hint">No history for this train number yet. It builds up as the collector runs.</p>;
  return (
    <>
      <div className="kv">
        <div>
          <span className="v">{pct(s.onTime)}</span>
          <span className="k">arrived on time (within 5 min)</span>
        </div>
        <div>
          <span className="v">{mins(s.median)}</span>
          <span className="k">typical delay</span>
        </div>
        <div>
          <span className="v">{mins(s.p90)}</span>
          <span className="k">on a bad day (9 in 10 within)</span>
        </div>
      </div>
      <p className="hint">
        {s.runs} runs observed{s.cancelled ? `, ${s.cancelled} cancelled (${s.cancelRate}%)` : ', none cancelled'}. Bars show the delay at the final stop each
        day.
      </p>
    </>
  );
}

export interface DayRun {
  date: DateKey;
  d: number | null;
  c: boolean;
  s: RunStatus;
}

/** One bar per day: delay at the final stop, full red-grey bar when cancelled. */
export function DayStrip({ recent }: { recent: DayRun[] }) {
  const max = Math.max(15, ...recent.map((r) => r.d ?? 0));
  return (
    <div className="daystrip">
      {recent.map((r) => {
        if (r.c) return <span key={r.date} className="c" style={{ height: '100%' }} title={`${dayShort(r.date)}: cancelled`} />;
        if (r.d != null)
          return (
            <span
              key={r.date}
              style={{ height: `${Math.max(6, (Math.max(0, r.d) / max) * 100)}%`, background: delayLevel(r.d).color }}
              title={`${dayShort(r.date)}: ${delayText(r.d)}`}
            />
          );
        return <span key={r.date} style={{ height: 3, background: 'var(--rule)' }} title={`${dayShort(r.date)}: ${r.s}`} />;
      })}
    </div>
  );
}
