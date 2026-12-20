import { useApp, useNow } from '../lib/app-context';
import { hm, romeDateKey } from '../lib/format';

/** "Live", "Reconnecting" or "Replay dd/mm", with the clock of what the map shows. */
export function StatusPill() {
  const { live } = useApp();
  const now = useNow(500);
  const t = live.clock();
  const stale = live.mode === 'live' && (!live.connected || now - live.lastPosAt > 60_000);
  const day = romeDateKey(t);
  const label =
    live.mode === 'replay' ? `Replay ${day === romeDateKey(now) ? '' : day.slice(5).split('-').reverse().join('/')}`.trim() : stale ? 'Reconnecting' : 'Live';
  return (
    <>
      <span className={`mode-pill${live.mode === 'replay' ? ' replay' : stale ? ' offline' : ''}`}>{label}</span>
      <time className="clock">{hm(t)}</time>
    </>
  );
}
