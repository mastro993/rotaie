// Real track geometry from OpenStreetMap. Optional: without it, trains move in straight
// lines between stops. With it, each stop-to-stop segment follows the rails (shortest path
// on the OSM railway graph), computed lazily in the background and cached in SQLite.
import fs from 'node:fs';
import path from 'node:path';
import { logger } from './log.js';

const log = logger('rail');
const FILE = 'rail-graph.bin';
const CELL = 0.01; // grid cell for snapping (~1 km)

const fastDist = (lon1, lat1, lon2, lat2) => {
  const x = (lon2 - lon1) * Math.cos(((lat1 + lat2) / 2) * Math.PI / 180);
  const y = lat2 - lat1;
  return Math.sqrt(x * x + y * y) * 111195;
};

// ---------- min-heap keyed by float priority ----------
class Heap {
  constructor() { this.k = []; this.v = []; }
  get size() { return this.v.length; }
  push(v, k) {
    const a = this.k, b = this.v; let i = b.length; a.push(k); b.push(v);
    while (i > 0) { const p = (i - 1) >> 1; if (a[p] <= k) break; a[i] = a[p]; b[i] = b[p]; i = p; }
    a[i] = k; b[i] = v;
  }
  pop() {
    const a = this.k, b = this.v; const top = b[0]; const lk = a.pop(); const lv = b.pop();
    if (b.length) {
      let i = 0; const n = b.length;
      for (;;) { let c = 2 * i + 1; if (c >= n) break; if (c + 1 < n && a[c + 1] < a[c]) c++; if (a[c] >= lk) break; a[i] = a[c]; b[i] = b[c]; i = c; }
      a[i] = lk; b[i] = lv;
    }
    return top;
  }
}

function simplify(coords, tolM = 12) {
  if (coords.length <= 2) return coords;
  const keep = new Uint8Array(coords.length); keep[0] = keep[coords.length - 1] = 1;
  const k = Math.cos(coords[0][1] * Math.PI / 180) * 111195, m = 111195;
  const stack = [[0, coords.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop();
    const ax = coords[s][0] * k, ay = coords[s][1] * m, bx = coords[e][0] * k, by = coords[e][1] * m;
    const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy || 1;
    let best = -1, bestD = tolM;
    for (let i = s + 1; i < e; i++) {
      const px = coords[i][0] * k, py = coords[i][1] * m;
      let t = ((px - ax) * dx + (py - ay) * dy) / L2; t = Math.max(0, Math.min(1, t));
      const d = Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
      if (d > bestD) { bestD = d; best = i; }
    }
    if (best > 0) { keep[best] = 1; stack.push([s, best], [best, e]); }
  }
  return coords.filter((_, i) => keep[i]);
}

export class RailGeometry {
  constructor({ store, dataDir, onSegmentReady }) {
    this.store = store;
    this.file = path.join(dataDir, FILE);
    this.onSegmentReady = onSegmentReady || (() => {});
    this.ready = false;
    this.mem = new Map();
    this.queue = [];
    this.queued = new Set();
    this.status = { state: 'absent', nodes: 0, edges: 0, computed: 0, failed: 0, progress: null };
  }

  // ---------- loading ----------
  load() {
    if (!fs.existsSync(this.file)) return false;
    try {
      const buf = fs.readFileSync(this.file);
      const hlen = buf.readUInt32LE(0);
      const head = JSON.parse(buf.subarray(4, 4 + hlen).toString());
      let off = 4 + hlen;
      off = Math.ceil(off / 4) * 4;
      const N = head.nodes, E = head.edges;
      const take = (Ctor, len) => {
        const bytes = len * Ctor.BYTES_PER_ELEMENT;
        const copy = new Uint8Array(bytes); copy.set(buf.subarray(off, off + bytes)); off += bytes; off = Math.ceil(off / 4) * 4;
        return new Ctor(copy.buffer);
      };
      this.lon = take(Float32Array, N);
      this.lat = take(Float32Array, N);
      this.off = take(Uint32Array, N + 1);
      this.adj = take(Uint32Array, E);
      this.flag = take(Uint8Array, E);
      this.N = N; this.E = E;
      this._index();
      this.ready = true;
      this.status = { ...this.status, state: 'ready', nodes: N, edges: E, built: head.built };
      log.info(`rail graph loaded: ${N.toLocaleString()} nodes, ${E.toLocaleString()} edges`);
      return true;
    } catch (e) {
      log.warn(`rail graph unreadable (${e.message}); falling back to straight lines`);
      return false;
    }
  }

  _index() {
    this.grid = new Map();
    for (let i = 0; i < this.N; i++) {
      const key = Math.floor(this.lat[i] / CELL) * 100000 + Math.floor(this.lon[i] / CELL);
      let a = this.grid.get(key); if (!a) this.grid.set(key, a = []); a.push(i);
    }
  }

  near(lon, lat, radius = 600, max = 40) {
    const r = Math.ceil(radius / 1000 / (CELL * 111)) + 1;
    const cy = Math.floor(lat / CELL), cx = Math.floor(lon / CELL);
    const out = [];
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      const a = this.grid.get((cy + dy) * 100000 + (cx + dx));
      if (!a) continue;
      for (const i of a) { const d = fastDist(lon, lat, this.lon[i], this.lat[i]); if (d <= radius) out.push([i, d]); }
    }
    out.sort((a, b) => a[1] - b[1]);
    return out.slice(0, max);
  }

  // ---------- routing ----------
  route(ca, cb) {
    const straight = fastDist(ca[0], ca[1], cb[0], cb[1]);
    if (straight < 150) return [ca, cb];
    const src = this.near(ca[0], ca[1], 700), dst = this.near(cb[0], cb[1], 700);
    if (!src.length || !dst.length) return null;
    const target = new Map(dst.map(([i, d]) => [i, d]));
    if (!this.gArr) {
      this.gArr = new Float64Array(this.N); this.prevArr = new Int32Array(this.N);
      this.seen = new Uint32Array(this.N); this.done = new Uint32Array(this.N); this.gen = 0;
    }
    const gen = ++this.gen;
    const G = this.gArr, PREV = this.prevArr, SEEN = this.seen, DONE = this.done;
    const heap = new Heap();
    const h = (i) => fastDist(this.lon[i], this.lat[i], cb[0], cb[1]);
    for (const [i, d] of src) { SEEN[i] = gen; G[i] = d * 2; PREV[i] = -1; heap.push(i, d * 2 + h(i)); }
    const limit = straight * 2.6 + 15000;
    let expansions = 0, found = -1;
    while (heap.size) {
      const u = heap.pop();
      if (DONE[u] === gen) continue;
      DONE[u] = gen;
      const gu = G[u];
      if (target.has(u)) { found = u; break; }
      if (++expansions > 600000 || gu > limit) break;
      for (let e = this.off[u]; e < this.off[u + 1]; e++) {
        const v = this.adj[e];
        if (DONE[v] === gen) continue;
        let w = fastDist(this.lon[u], this.lat[u], this.lon[v], this.lat[v]);
        if (this.flag[e]) w *= 3;
        if (target.has(v)) w += target.get(v) * 2;
        const gv = gu + w;
        if (SEEN[v] !== gen || gv < G[v]) { SEEN[v] = gen; G[v] = gv; PREV[v] = u; heap.push(v, gv + h(v)); }
      }
    }
    if (found < 0) return null;
    const seq = [];
    for (let u = found; u !== -1; u = PREV[u]) seq.push(u);
    seq.reverse();
    const coords = [ca, ...seq.map(i => [+this.lon[i].toFixed(5), +this.lat[i].toFixed(5)]), cb];
    let len = 0; for (let i = 1; i < coords.length; i++) len += fastDist(coords[i - 1][0], coords[i - 1][1], coords[i][0], coords[i][1]);
    if (len > straight * 2.5 + 10000) return null;
    return simplify(coords);
  }

  /** Synchronous lookup used by the position engine. Returns null until computed. */
  get(a, b, ca, cb) {
    if (!ca || !cb) return null;
    const k = `${a}|${b}`;
    if (this.mem.has(k)) return this.mem.get(k);
    const stored = this.store.geom(a, b);
    if (stored !== undefined) { const v = stored.length ? stored : null; this.mem.set(k, v); return v; }
    if (!this.ready) return null;
    if (!this.queued.has(k)) { this.queued.add(k); this.queue.push([a, b, ca, cb]); this._kick(); }
    return null;
  }

  _kick() {
    if (this.working) return;
    this.working = true;
    const step = () => {
      const t0 = Date.now();
      while (this.queue.length && Date.now() - t0 < 25) {
        const [a, b, ca, cb] = this.queue.shift();
        const k = `${a}|${b}`;
        let line = null;
        try { line = this.route(ca, cb); } catch (e) { log.debug(`route ${k} failed: ${e.message}`); }
        this.store.geom(a, b, line || []);
        if (line) {
          this.store.geom(b, a, [...line].reverse());
          this.mem.set(`${b}|${a}`, [...line].reverse());
          this.status.computed++;
        } else this.status.failed++;
        this.mem.set(k, line);
        this.queued.delete(k);
        this.onSegmentReady(a, b);
      }
      if (this.queue.length) setTimeout(step, 5);
      else this.working = false;
    };
    setTimeout(step, 5);
  }

  // ---------- building from Overpass ----------
  static tilesFor(coords) {
    const set = new Set();
    for (const [lon, lat] of coords) {
      const tx = Math.floor(lon), ty = Math.floor(lat);
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) set.add(`${tx + dx},${ty + dy}`);
    }
    return [...set].map(s => s.split(',').map(Number)).filter(([x, y]) => x >= 5 && x <= 19 && y >= 35 && y <= 47);
  }

  async build({ stationCoords, overpassUrls, userAgent }) {
    const tiles = RailGeometry.tilesFor(stationCoords);
    log.info(`building rail graph from OpenStreetMap: ${tiles.length} tiles of 1°×1°`);
    const ids = new Map();
    const lon = [], lat = [];
    const edgesA = [], edgesB = [], edgesF = [];
    const nodeIdx = (id, ln, lt) => {
      let i = ids.get(id);
      if (i === undefined) { i = lon.length; ids.set(id, i); lon.push(ln); lat.push(lt); }
      return i;
    };
    let done = 0;
    for (const [x, y] of tiles) {
      const q = `[out:json][timeout:300];way["railway"~"^(rail|narrow_gauge)$"]["service"!~"^(yard|spur)$"]["usage"!~"^(industrial|military|tourism)$"](${y},${x},${y + 1},${x + 1});out body geom qt;`;
      let data = null;
      for (let attempt = 0; attempt < 6 && !data; attempt++) {
        const url = overpassUrls[attempt % overpassUrls.length];
        try {
          const res = await fetch(url, {
            method: 'POST', body: new URLSearchParams({ data: q }),
            headers: { 'User-Agent': 'rotaie/1.0 (+https://github.com/mastro993/rotaie; one-off railway download)', Accept: 'application/json' },
            signal: AbortSignal.timeout(360000),
          });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          data = await res.json();
        } catch (e) {
          log.warn(`tile ${x},${y} via ${new URL(url).host} failed (${e.message}), retrying`);
          await new Promise(r => setTimeout(r, 15000 * (attempt + 1)));
        }
      }
      if (!data) throw new Error(`could not download tile ${x},${y}`);
      for (const el of data.elements || []) {
        if (el.type !== 'way' || !el.nodes || !el.geometry || el.nodes.length !== el.geometry.length) continue;
        const service = el.tags?.service ? 1 : 0;
        let prevI = -1;
        for (let j = 0; j < el.nodes.length; j++) {
          const gpt = el.geometry[j];
          if (!gpt) { prevI = -1; continue; }
          const i = nodeIdx(el.nodes[j], gpt.lon, gpt.lat);
          if (prevI >= 0 && prevI !== i) { edgesA.push(prevI); edgesB.push(i); edgesF.push(service); }
          prevI = i;
        }
      }
      done++;
      this.status = { ...this.status, state: 'building', progress: `${done}/${tiles.length} tiles` };
      log.info(`rail tile ${done}/${tiles.length}: ${lon.length.toLocaleString()} nodes so far`);
      await new Promise(r => setTimeout(r, 2000));
    }
    // CSR adjacency, both directions
    const N = lon.length, M = edgesA.length;
    const deg = new Uint32Array(N + 1);
    for (let e = 0; e < M; e++) { deg[edgesA[e]]++; deg[edgesB[e]]++; }
    const off = new Uint32Array(N + 1);
    for (let i = 0; i < N; i++) off[i + 1] = off[i] + deg[i];
    const fill = off.slice(0, N);
    const adj = new Uint32Array(off[N]); const flag = new Uint8Array(off[N]);
    for (let e = 0; e < M; e++) {
      const a = edgesA[e], b = edgesB[e];
      adj[fill[a]] = b; flag[fill[a]++] = edgesF[e];
      adj[fill[b]] = a; flag[fill[b]++] = edgesF[e];
    }
    this.save({ lon: Float32Array.from(lon), lat: Float32Array.from(lat), off, adj, flag });
    return { nodes: N, edges: off[N] };
  }

  save({ lon, lat, off, adj, flag }) {
    const head = Buffer.from(JSON.stringify({ version: 1, nodes: lon.length, edges: adj.length, built: Date.now() }));
    const parts = [];
    const lenBuf = Buffer.alloc(4); lenBuf.writeUInt32LE(head.length); parts.push(lenBuf, head);
    let size = 4 + head.length;
    const pad = () => { const p = (4 - (size % 4)) % 4; if (p) { parts.push(Buffer.alloc(p)); size += p; } };
    for (const arr of [lon, lat, off, adj, flag]) {
      pad();
      const b = Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength); parts.push(b); size += b.length;
    }
    pad();
    fs.writeFileSync(this.file + '.tmp', Buffer.concat(parts));
    fs.renameSync(this.file + '.tmp', this.file);
    log.info(`rail graph saved: ${lon.length.toLocaleString()} nodes, ${adj.length.toLocaleString()} edges`);
  }
}
