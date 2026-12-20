// History of a train number over the last 60 days.
import { useQuery } from '@tanstack/react-query';
import { useActions } from '../../lib/actions';
import { trainNumberQuery } from '../../lib/api';
import { dayShort, delayText, signed, title } from '../../lib/format';
import { DetailError, DetailHead, DetailLoading } from '../DetailPanel';
import { DayStrip, HistorySummary } from './history';

export function NumberView({ num, cat = '' }: { num: string; cat?: string | undefined }) {
  const { openTrain } = useActions();
  const q = useQuery(trainNumberQuery(num, 60));
  const label = `${cat} ${num}`.trim();
  if (q.isPending) return <DetailLoading label={label} />;
  if (q.isError) return <DetailError label={label} error={q.error} />;
  const d = q.data;
  const last = d.runs[d.runs.length - 1];
  return (
    <>
      <DetailHead>
        <p className="d-title">
          {last?.cat || cat} {num}
          <small>history</small>
        </p>
        <div className="d-route">
          {last ? (
            <>
              {title(last.origin)}
              <span className="arrow">→</span>
              {title(last.dest)}
            </>
          ) : null}
        </div>
        <div className="d-sub">
          Last {d.days} days, {d.summary.runs} runs observed
        </div>
      </DetailHead>
      <div className="d-body">
        <HistorySummary s={d.summary} />
        <DayStrip recent={d.runs.map((r) => ({ date: r.date, d: r.finalDelay, c: r.cancelled, s: r.status }))} />
        <h4>Where it loses time</h4>
        <p className="hint">Average delay at each stop, and how much it changes from the previous one.</p>
        <table className="table">
          <thead>
            <tr>
              <th>Stop</th>
              <th className="n">Avg delay</th>
              <th className="n">Change</th>
            </tr>
          </thead>
          <tbody>
            {d.perStop.map((p) => (
              <tr key={p.code}>
                <td>{title(p.name)}</td>
                <td className="n">{p.arr ?? p.dep ?? '—'}′</td>
                <td className="n" style={{ color: (p.gain ?? 0) > 1 ? '#B23A10' : 'inherit' }}>
                  {p.gain == null ? '' : signed(p.gain)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <h4>Runs</h4>
        <table className="table">
          <thead>
            <tr>
              <th>Day</th>
              <th>Route</th>
              <th className="n">At destination</th>
            </tr>
          </thead>
          <tbody>
            {[...d.runs].reverse().map((r) => (
              <tr key={r.id} className="click" onClick={() => openTrain(r.id)}>
                <td>{dayShort(r.date)}</td>
                <td>
                  {r.dep || ''} {title(r.origin)} – {title(r.dest)}
                </td>
                <td className="n">{r.cancelled ? 'cancelled' : r.finalDelay != null ? delayText(r.finalDelay, { short: true }) : r.status}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
