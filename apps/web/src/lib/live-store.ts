// Client-side store for live (or replayed) trains: metadata + interpolated positions.
// It lives outside React: the map reads it every animation frame, and React components
// subscribe to its events (see useLiveEvent).
import type { LiveMeta, LiveSnapshot, Position, PositionState, StreamEvents } from '@rotaie/shared';
import { liveSnapshot, replayFrame } from './api';

const lerpAngle = (a: number, b: number, f: number) => {
  const d = ((b - a + 540) % 360) - 180;
  return (a + d * f + 360) % 360;
};

interface Sample {
  lon: number;
  lat: number;
  b: number;
  t: number;
  state: PositionState;
}

export interface Point {
  lon: number;
  lat: number;
  b: number;
  state: PositionState;
}

export type LiveEvent = 'meta' | 'positions' | 'mode' | 'status';

export class LiveStore {
  readonly metas = new Map<number, LiveMeta>();
  readonly pos = new Map<number, { a: Sample; b: Sample }>();
  mode: 'live' | 'replay' = 'live';
  connected = false;
  lastPosAt = 0;
  readonly replay = { speed: 60, playing: false, lastFetch: 0, base: 0, baseWall: 0, inflight: false };
  private offset = 0;
  private readonly liveBuffer: number;
  private es: EventSource | null = null;
  private readonly listeners = new Map<LiveEvent, Set<() => void>>();

  constructor({ pushIntervalS }: { pushIntervalS: number }) {
    this.liveBuffer = pushIntervalS * 1000 + 900;
  }

  on(type: LiveEvent, fn: () => void): () => void {
    const set = this.listeners.get(type) ?? new Set();
    this.listeners.set(type, set);
    set.add(fn);
    return () => set.delete(fn);
  }

  private emit(type: LiveEvent) {
    for (const fn of this.listeners.get(type) ?? []) fn();
  }

  // ---------- clock ----------
  clock(): number {
    if (this.mode === 'live') return Date.now() + this.offset;
    const r = this.replay;
    return r.playing ? r.base + (performance.now() - r.baseWall) * r.speed : r.base;
  }

  /** Positions are drawn slightly in the past, so there is always a next sample to move towards. */
  renderTime(): number {
    if (this.mode === 'live') return this.clock() - this.liveBuffer;
    return this.clock() - (this.replay.playing ? Math.min(this.replay.speed * 1300, 20 * 60000) : 0);
  }

  // ---------- live ----------
  start(): void {
    if (this.es) return;
    const es = new EventSource('/api/stream');
    this.es = es;
    let buffered: [keyof StreamEvents, unknown][] = [];
    let ready = false;
    es.addEventListener('ready', async (e) => {
      const { t } = JSON.parse((e as MessageEvent<string>).data) as StreamEvents['ready'];
      this.offset = t - Date.now();
      ready = false;
      buffered = [];
      try {
        const snap = await liveSnapshot();
        if (this.mode === 'live') this.applySnapshot(snap);
        for (const [type, data] of buffered) this.onEvent(type, data);
      } catch (err) {
        console.warn(err);
      }
      ready = true;
      this.connected = true;
      this.emit('status');
    });
    for (const type of ['pos', 'meta'] as const) {
      es.addEventListener(type, (e) => {
        const data = JSON.parse((e as MessageEvent<string>).data) as unknown;
        if (!ready) buffered.push([type, data]);
        else this.onEvent(type, data);
      });
    }
    es.addEventListener('ping', (e) => {
      this.offset = Number((e as MessageEvent<string>).data) - Date.now();
    });
    es.onerror = () => {
      this.connected = false;
      this.emit('status');
    };
  }

  stop(): void {
    this.es?.close();
    this.es = null;
  }

  private onEvent(type: keyof StreamEvents, data: unknown) {
    if (this.mode !== 'live') return;
    if (type === 'pos') {
      const d = data as StreamEvents['pos'];
      this.applyPositions(d.t, d.p);
    }
    if (type === 'meta') {
      const d = data as StreamEvents['meta'];
      for (const m of d.u) this.metas.set(m.i, m);
      for (const sid of d.r) {
        this.metas.delete(sid);
        this.pos.delete(sid);
      }
      this.emit('meta');
    }
  }

  private applySnapshot(snap: Pick<LiveSnapshot, 't' | 'metas' | 'pos'>) {
    this.metas.clear();
    this.pos.clear();
    for (const m of snap.metas) this.metas.set(m.i, m);
    this.applyPositions(snap.t, snap.pos, { snap: true });
    this.emit('meta');
  }

  private applyPositions(t: number, list: Position[], { snap = false } = {}) {
    const rt = this.renderTime();
    const seen = new Set<number>();
    for (const [sid, x, y, b, state] of list) {
      seen.add(sid);
      const next: Sample = { lon: x / 1e5, lat: y / 1e5, b, t, state };
      const cur = this.pos.get(sid);
      if (!cur || snap) {
        this.pos.set(sid, { a: { ...next, t: rt }, b: next });
        continue;
      }
      const now = this.sample(sid, rt) ?? next;
      const jump = Math.abs(now.lon - next.lon) + Math.abs(now.lat - next.lat) > 0.5;
      this.pos.set(sid, { a: jump ? { ...next, t: rt } : { ...now, t: rt }, b: next });
    }
    for (const sid of [...this.pos.keys()]) if (!seen.has(sid)) this.pos.delete(sid);
    this.lastPosAt = Date.now();
    this.emit('positions');
  }

  /** Interpolated position of one train at render time rt. */
  sample(sid: number, rt = this.renderTime()): Point | null {
    const p = this.pos.get(sid);
    if (!p) return null;
    const { a, b } = p;
    const span = b.t - a.t;
    let f = span > 0 ? (rt - a.t) / span : 1;
    f = Math.max(0, Math.min(1, f));
    return { lon: a.lon + (b.lon - a.lon) * f, lat: a.lat + (b.lat - a.lat) * f, b: lerpAngle(a.b, b.b, f), state: f < 0.5 ? a.state : b.state };
  }

  // ---------- replay ----------
  async setReplay(t: number, { playing = this.replay.playing, speed = this.replay.speed } = {}): Promise<void> {
    this.mode = 'replay';
    Object.assign(this.replay, { base: t, baseWall: performance.now(), playing, speed });
    await this.fetchReplay(true);
    this.emit('mode');
  }

  setPlaying(playing: boolean): void {
    const t = this.clock();
    Object.assign(this.replay, { base: t, baseWall: performance.now(), playing });
    this.emit('mode');
  }

  setSpeed(speed: number): void {
    const t = this.clock();
    Object.assign(this.replay, { base: t, baseWall: performance.now(), speed });
    this.emit('mode');
  }

  private async fetchReplay(snap = false) {
    const t = Math.round(this.clock());
    this.replay.lastFetch = performance.now();
    this.replay.inflight = true;
    try {
      const data = await replayFrame(t);
      if (this.mode !== 'replay') return;
      this.metas.clear();
      for (const m of data.metas) this.metas.set(m.i, m);
      this.applyPositions(data.t, data.pos, { snap });
      this.emit('meta');
    } finally {
      this.replay.inflight = false;
    }
  }

  /** Called every animation frame by the map. */
  tick(): void {
    if (this.mode === 'replay' && this.replay.playing && !this.replay.inflight && performance.now() - this.replay.lastFetch > 1000) {
      this.fetchReplay(false).catch(() => {});
    }
  }

  async goLive(): Promise<void> {
    this.mode = 'live';
    this.replay.playing = false;
    this.applySnapshot(await liveSnapshot());
    this.emit('mode');
  }
}
