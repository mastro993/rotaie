// Time machine: replay any moment of a past day, or go back to live.
import { useEffect, useState } from 'react';
import { useApp, useLiveVersion, useNow } from '../lib/app-context';
import { hm, minutesToHm, romeDateKey, romeTime } from '../lib/format';

const SPEEDS = [
  { v: 30, label: '30×' },
  { v: 60, label: '60×' },
  { v: 300, label: '5 min/s' },
  { v: 900, label: '15 min/s' },
];

export function TimeBar() {
  const { live } = useApp();
  const now = useNow(500);
  useLiveVersion(['mode'], 0);
  const t = live.clock();
  const [drag, setDrag] = useState<number | null>(null);
  const [date, setDate] = useState<string | null>(null);
  const day = live.mode === 'live' ? romeDateKey(t) : (date ?? romeDateKey(t));
  const minute = Math.floor((t - romeTime(romeDateKey(t), '00:00')) / 60_000);
  const playing = live.mode === 'replay' && live.replay.playing;

  // Back to live when a replay catches up with the present.
  useEffect(() => {
    if (live.mode === 'replay' && live.clock() > Date.now() - 30_000) void live.goLive();
  });

  const replayAt = async (dateKey: string, minutes: number, opts: { playing?: boolean; speed?: number } = {}) => {
    const target = Math.min(romeTime(dateKey, minutesToHm(Math.max(0, minutes))), Date.now() - 60_000);
    setDate(dateKey);
    await live.setReplay(target, opts);
  };

  return (
    <div className="timebar">
      <button
        type="button"
        className="live-btn"
        aria-pressed={live.mode === 'live'}
        onClick={() => {
          setDate(null);
          void live.goLive();
        }}
      >
        Live
      </button>
      <label className="sr-only" htmlFor="tb-date">
        Day to replay
      </label>
      <input
        type="date"
        id="tb-date"
        max={romeDateKey(now)}
        value={day}
        onChange={(e) => {
          if (e.target.value) void replayAt(e.target.value, minute);
        }}
      />
      <button
        type="button"
        className="tool icon"
        aria-label={playing ? 'Pause' : 'Play'}
        onClick={() => {
          if (live.mode !== 'replay') void replayAt(day, minute - 120, { playing: true });
          else live.setPlaying(!live.replay.playing);
        }}
      >
        {playing ? '❚❚' : '▶'}
      </button>
      <label className="sr-only" htmlFor="tb-slider">
        Time of day
      </label>
      <input
        type="range"
        id="tb-slider"
        min={0}
        max={1439}
        step={1}
        value={drag ?? minute}
        onChange={(e) => setDrag(Number(e.target.value))}
        onPointerUp={() => {
          if (drag != null) void replayAt(day, drag).finally(() => setDrag(null));
        }}
        onKeyUp={() => {
          if (drag != null) void replayAt(day, drag).finally(() => setDrag(null));
        }}
      />
      <output>{drag != null ? minutesToHm(drag) : hm(t)}</output>
      <label className="sr-only" htmlFor="tb-speed">
        Replay speed
      </label>
      <select id="tb-speed" value={live.replay.speed} onChange={(e) => live.setSpeed(Number(e.target.value))}>
        {SPEEDS.map((s) => (
          <option key={s.v} value={s.v}>
            {s.label}
          </option>
        ))}
      </select>
    </div>
  );
}
