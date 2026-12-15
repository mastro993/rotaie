// Client-side store for live (or replayed) trains: metadata + interpolated positions.
import { api } from './util.js';

const lerpAngle = (a, b, f) => { const d = ((b - a + 540) % 360) - 180; return (a + d * f + 360) % 360; };

export class LiveStore extends EventTarget {
  constructor({ pushIntervalS }) {
    super();
    this.metas = new Map();
    this.pos = new Map();
    this.mode = 'live';
    this.offset = 0;
    this.liveBuffer = pushIntervalS * 1000 + 900;
    this.replay = { t: null, speed: 60, playing: false, lastFetch: 0, base: 0, baseWall: 0 };
    this.connected = false;
    this.lastPosAt = 0;
  }

  // ---------- clock ----------
  clock() {
    if (this.mode === 'live') return Date.now() + this.offset;
    const r = this.replay;
    return r.playing ? r.base + (performance.now() - r.baseWall) * r.speed : r.base;
  }
  renderTime() {
    return this.mode === 'live' ? this.clock() - this.liveBuffer : this.clock() - Math.min(this.replay.speed * 1300, 20 * 60000) * (this.replay.playing ? 1 : 0);
  }

  // ---------- live ----------
  start() {
    this.es = new EventSource('/api/stream');
    let buffered = [];
    let ready = false;
    this.es.addEventListener('ready', async (e) => {
      const t = JSON.parse(e.data).t;
      this.offset = t - Date.now();
      ready = false; buffered = [];
      try {
        const snap = await api('/api/live');
        if (this.mode === 'live') this._applySnapshot(snap);
        for (const [type, data] of buffered) this._onEvent(type, data);
      } catch (err) { console.warn(err); }
      ready = true;
      this.connected = true;
      this._emit('status');
    });
    for (const type of ['pos', 'meta']) {
      this.es.addEventListener(type, (e) => {
        const data = JSON.parse(e.data);
        if (!ready) buffered.push([type, data]); else this._onEvent(type, data);
      });
    }
    this.es.addEventListener('ping', (e) => { this.offset = Number(e.data) - Date.now(); });
    this.es.onerror = () => { this.connected = false; this._emit('status'); };
  }

  _onEvent(type, data) {
    if (this.mode !== 'live') return;
    if (type === 'pos') this._applyPositions(data.t, data.p);
    if (type === 'meta') {
      for (const m of data.u) this.metas.set(m.i, m);
      for (const sid of data.r) { this.metas.delete(sid); this.pos.delete(sid); }
      this._emit('meta');
    }
  }

  _applySnapshot(snap, { replace = true } = {}) {
    if (replace) { this.metas.clear(); this.pos.clear(); }
    for (const m of snap.metas) this.metas.set(m.i, m);
    this._applyPositions(snap.t, snap.pos, { snap: true });
    this._emit('meta');
  }

  _applyPositions(t, list, { snap = false } = {}) {
    const rt = this.renderTime();
    const seen = new Set();
    for (const [sid, x, y, b, state] of list) {
      seen.add(sid);
      const next = { lon: x / 1e5, lat: y / 1e5, b, t, state };
      const cur = this.pos.get(sid);
      if (!cur || snap) { this.pos.set(sid, { a: { ...next, t: rt }, b: next }); continue; }
      const now = this.sample(sid, rt) || next;
      const jump = Math.abs(now.lon - next.lon) + Math.abs(now.lat - next.lat) > 0.5;
      this.pos.set(sid, { a: jump ? { ...next, t: rt } : { ...now, t: rt }, b: next });
    }
    for (const sid of [...this.pos.keys()]) if (!seen.has(sid)) this.pos.delete(sid);
    this.lastPosAt = Date.now();
    this._emit('positions');
  }

  /** Interpolated position of one train at render time rt. */
  sample(sid, rt = this.renderTime()) {
    const p = this.pos.get(sid);
    if (!p) return null;
    const { a, b } = p;
    const span = b.t - a.t;
    let f = span > 0 ? (rt - a.t) / span : 1;
    f = Math.max(0, Math.min(1, f));
    return { lon: a.lon + (b.lon - a.lon) * f, lat: a.lat + (b.lat - a.lat) * f, b: lerpAngle(a.b, b.b, f), state: f < 0.5 ? a.state : b.state };
  }

  // ---------- replay ----------
  async setReplay(t, { playing = this.replay.playing, speed = this.replay.speed } = {}) {
    this.mode = 'replay';
    Object.assign(this.replay, { base: t, baseWall: performance.now(), playing, speed });
    await this._fetchReplay(true);
    this._emit('mode');
  }

  setPlaying(playing) {
    const t = this.clock();
    Object.assign(this.replay, { base: t, baseWall: performance.now(), playing });
    this._emit('mode');
  }

  setSpeed(speed) {
    const t = this.clock();
    Object.assign(this.replay, { base: t, baseWall: performance.now(), speed });
    this._emit('mode');
  }

  async _fetchReplay(snap = false) {
    const t = Math.round(this.clock());
    this.replay.lastFetch = performance.now();
    this.replay.inflight = true;
    try {
      const data = await api(`/api/replay?t=${t}`);
      if (this.mode !== 'replay') return;
      this.metas.clear();
      for (const m of data.metas) this.metas.set(m.i, m);
      this._applyPositions(data.t, data.pos, { snap });
      this._emit('meta');
    } finally { this.replay.inflight = false; }
  }

  /** Called every animation frame by the map. */
  tick() {
    if (this.mode === 'replay' && this.replay.playing && !this.replay.inflight && performance.now() - this.replay.lastFetch > 1000) {
      this._fetchReplay(false).catch(() => {});
    }
  }

  async goLive() {
    this.mode = 'live';
    this.replay.playing = false;
    const snap = await api('/api/live');
    this._applySnapshot(snap);
    this._emit('mode');
  }

  _emit(type) { this.dispatchEvent(new Event(type)); }
}
