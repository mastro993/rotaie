// A stretch between two consecutive stations: how much delay trains gain on it.
import { useQuery } from '@tanstack/react-query';
import { useActions } from '../../lib/actions';
import { corridorQuery } from '../../lib/api';
import { useStationName } from '../../lib/app-context';
import { pct, signed, title } from '../../lib/format';
import { DetailError, DetailHead, DetailLoading } from '../DetailPanel';

export function SegmentView({ a, b, days }: { a: string; b: string; days: number }) {
  const { openNumber } = useActions();
  const name = useStationName();
  const q = useQuery(corridorQuery(a, b, days));
  const label = `${title(name(a))} – ${title(name(b))}`;
  if (q.isPending) return <DetailLoading label={label} />;
  if (q.isError) return <DetailError label={label} error={q.error} />;
  const c = q.data;
  const s = c.summary;
  const trains = [...c.trains].sort((x, y) => (y.gain ?? 0) - (x.gain ?? 0)).slice(0, 40);
  return (
    <>
      <DetailHead>
        <p className="d-title" style={{ fontSize: 24 }}>
          {title(c.fromStation.name)}
          <span style={{ color: 'var(--yellow)' }}> → </span>
          {title(c.toStation.name)}
        </p>
        <div className="d-sub">
          Last {c.days} days, {s.runs} trains
        </div>
      </DetailHead>
      <div className="d-body">
        <div className="kv">
          <div>
            <span className="v">{signed(s.avgGain)}</span>
            <span className="k">delay gained here on average</span>
          </div>
          <div>
            <span className="v">{pct(s.onTime)}</span>
            <span className="k">arrive on time</span>
          </div>
          <div>
            <span className="v">{s.cancelRate ?? 0}%</span>
            <span className="k">cancelled</span>
          </div>
        </div>
        <h4>Trains on this stretch</h4>
        <table className="table">
          <thead>
            <tr>
              <th>Train</th>
              <th>Dep.</th>
              <th className="n">Gained</th>
              <th className="n">On time</th>
            </tr>
          </thead>
          <tbody>
            {trains.map((t) => (
              <tr key={`${t.cat}${t.num}`} className="click" onClick={() => openNumber(t.num, t.cat)}>
                <td>
                  {t.cat} {t.num}
                </td>
                <td>{t.dep || ''}</td>
                <td className="n">{signed(t.gain)}</td>
                <td className="n">{pct(t.stats.onTime)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
