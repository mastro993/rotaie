import { useApp, useLiveVersion } from '../lib/app-context';

/** Network pulse in the header, computed from the live trains. */
export function Kpis() {
  const { live, cfg } = useApp();
  useLiveVersion(['meta'], 400);
  let running = 0;
  let onTime = 0;
  let sum = 0;
  let late = 0;
  for (const m of live.metas.values()) {
    if (m.s !== 1 || m.x & 1) continue;
    running++;
    const d = m.d ?? 0;
    if (d <= cfg.onTimeMin) onTime++;
    if (d > cfg.lateMin) late++;
    sum += Math.max(0, d);
  }
  const v = (s: string) => (running ? s : '—');
  return (
    <dl className="pulse">
      <div>
        <dt>Running</dt>
        <dd>{v(running.toLocaleString('en'))}</dd>
      </div>
      <div>
        <dt>On time now</dt>
        <dd>{v(`${Math.round((onTime / Math.max(1, running)) * 100)}%`)}</dd>
      </div>
      <div>
        <dt>Average delay</dt>
        <dd>{v(`${(sum / Math.max(1, running)).toFixed(1)}′`)}</dd>
      </div>
      <div>
        <dt>{cfg.lateMin}+ min late</dt>
        <dd>{v(late.toLocaleString('en'))}</dd>
      </div>
    </dl>
  );
}
