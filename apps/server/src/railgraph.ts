// Real track geometry from OpenStreetMap. Optional: without it, trains move in straight
// lines between stops. With it, each stop-to-stop segment follows the rails (shortest path
// on the OSM railway graph), computed lazily in the background and cached in SQLite.
import fs from 'node:fs';
import path from 'node:path';
import type { Store } from './db';
import type { LonLat } from './geo';
import { errorMessage, logger } from './log';

const log = logger('rail');
const FILE = 'rail-graph.bin';
const CELL = 0.01; // grid cell for snapping (~1 km)

const fastDist = (lon1: number, lat1: number, lon2: number, lat2: number) => {
  const x = (lon2 - lon1) * Math.cos((((lat1 + lat2) / 2) * Math.PI) / 180);
  const y = lat2 - lat1;
  return Math.sqrt(x * x + y * y) * 111195;
};

// ---------- min-heap keyed by float priority ----------
class Heap {
  private readonly k: number[] = [];
  private readonly v: number[] = [];
  get size() {
    return this.v.length;
  }
  push(v: number, k: number) {
    const a = this.k;
    const b = this.v;
    let i = b.length;
    a.push(k);
    b.push(v);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (a[p]! <= k) break;
      a[i] = a[p]!;
      b[i] = b[p]!;
      i = p;
    }
    a[i] = k;
    b[i] = v;
  }
  pop(): number {
    const a = this.k;
    const b = this.v;
    const top = b[0]!;
    const lk = a.pop()!;
    const lv = b.pop()!;
    if (b.length) {
      let i = 0;
      const n = b.length;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= n) break;
        if (c + 1 < n && a[c + 1]! < a[c]!) c++;
        if (a[c]! >= lk) break;
        a[i] = a[c]!;
        b[i] = b[c]!;
        i = c;
      }
      a[i] = lk;
      b[i] = lv;
    }
    return top;
  }
}

/** Douglas–Peucker simplification with a tolerance in meters. */
function simplify(coords: LonLat[], tolM = 12): LonLat[] {
  if (coords.length <= 2) return coords;
  const keep = new Uint8Array(coords.length);
  keep[0] = keep[coords.length - 1] = 1;
  const k = Math.cos((coords[0]![1] * Math.PI) / 180) * 111195;
  const m = 111195;
  const stack: [number, number][] = [[0, coords.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop()!;
    const ax = coords[s]![0] * k;
    const ay = coords[s]![1] * m;
    const bx = coords[e]![0] * k;
    const by = coords[e]![1] * m;
    const dx = bx - ax;
    const dy = by - ay;
    const L2 = dx * dx + dy * dy || 1;
    let best = -1;
    let bestD = tolM;
    for (let i = s + 1; i < e; i++) {
      const px = coords[i]![0] * k;
      const py = coords[i]![1] * m;
      let t = ((px - ax) * dx + (py - ay) * dy) / L2;
      t = Math.max(0, Math.min(1, t));
      const d = Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
      if (d > bestD) {
        bestD = d;
        best = i;
      }
    }
    if (best > 0) {
      keep[best] = 1;
      stack.push([s, best], [best, e]);
    }
  }
  return coords.filter((_, i) => keep[i]);
}

export interface RailStatus {
  state: 'absent' | 'building' | 'ready' | 'failed';
  nodes: number;
  edges: number;
  computed: number;
  failed: number;
  progress: string | null;
  built?: number;
  error?: string;
}

export interface RailGraphArrays {
  lon: Float32Array;
  lat: Float32Array;
  off: Uint32Array;
  adj: Uint32Array;
  flag: Uint8Array;
}

interface OverpassWay {
  type: string;
  nodes?: number[];
  geometry?: ({ lon: number; lat: number } | null)[];
  tags?: Record<string, string>;
}

export class RailGeometry {
  private readonly file: string;
  private readonly onSegmentReady: (a: string, b: string) => void;
  ready = false;
  private readonly mem = new Map<string, LonLat[] | null>();
  private readonly queue: [string, string, LonLat, LonLat][] = [];
  private readonly queued = new Set<string>();
  private working = false;
  status: RailStatus = { state: 'absent', nodes: 0, edges: 0, computed: 0, failed: 0, progress: null };

  // graph (CSR)
  private N = 0;
  private lon = new Float32Array(0);
  private lat = new Float32Array(0);
  private off = new Uint32Array(0);
  private adj = new Uint32Array(0);
  private flag = new Uint8Array(0);
  private grid = new Map<number, number[]>();
  // search scratch space, reused between routes
  private scratch: { g: Float64Array; prev: Int32Array; seen: Uint32Array; done: Uint32Array; gen: number } | null = null;

  constructor({ store, dataDir, onSegmentReady }: { store: Store; dataDir: string; onSegmentReady?: (a: string, b: string) => void }) {
    this.store = store;
    this.file = path.join(dataDir, FILE);
    this.onSegmentReady = onSegmentReady ?? (() => {});
  }

  private readonly store: Store;

  // ---------- loading ----------
  load(): boolean {
    if (!fs.existsSync(this.file)) return false;
    try {
      const buf = fs.readFileSync(this.file);
      const hlen = buf.readUInt32LE(0);
      const head = JSON.parse(buf.subarray(4, 4 + hlen).toString()) as { nodes: number; edges: number; built: number };
      let off = 4 + hlen;
      off = Math.ceil(off / 4) * 4;
      const N = head.nodes;
      const E = head.edges;
      const take = <T>(Ctor: { new (b: ArrayBuffer): T; BYTES_PER_ELEMENT: number }, len: number): T => {
        const bytes = len * Ctor.BYTES_PER_ELEMENT;
        const copy = new Uint8Array(bytes);
        copy.set(buf.subarray(off, off + bytes));
        off += bytes;
        off = Math.ceil(off / 4) * 4;
        return new Ctor(copy.buffer);
      };
      this.lon = take(Float32Array, N);
      this.lat = take(Float32Array, N);
      this.off = take(Uint32Array, N + 1);
      this.adj = take(Uint32Array, E);
      this.flag = take(Uint8Array, E);
      this.N = N;
      this.scratch = null;
      this.index();
      this.ready = true;
      this.status = { ...this.status, state: 'ready', nodes: N, edges: E, built: head.built };
      log.info(`rail graph loaded: ${N.toLocaleString()} nodes, ${E.toLocaleString()} edges`);
      return true;
    } catch (e) {
      log.warn(`rail graph unreadable (${errorMessage(e)}); falling back to straight lines`);
      return false;
    }
  }

  private index() {
    this.grid = new Map();
    for (let i = 0; i < this.N; i++) {
      const key = Math.floor(this.lat[i]! / CELL) * 100000 + Math.floor(this.lon[i]! / CELL);
      const a = this.grid.get(key);
      if (a) a.push(i);
      else this.grid.set(key, [i]);
    }
  }

  near(lon: number, lat: number, radius = 600, max = 40): [number, number][] {
    const r = Math.ceil(radius / 1000 / (CELL * 111)) + 1;
    const cy = Math.floor(lat / CELL);
    const cx = Math.floor(lon / CELL);
    const out: [number, number][] = [];
    for (let dy = -r; dy <= r; dy++)
      for (let dx = -r; dx <= r; dx++) {
        const a = this.grid.get((cy + dy) * 100000 + (cx + dx));
        if (!a) continue;
        for (const i of a) {
          const d = fastDist(lon, lat, this.lon[i]!, this.lat[i]!);
          if (d <= radius) out.push([i, d]);
        }
      }
    out.sort((a, b) => a[1] - b[1]);
    return out.slice(0, max);
  }

  // ---------- routing (A*) ----------
  route(ca: LonLat, cb: LonLat): LonLat[] | null {
    const straight = fastDist(ca[0], ca[1], cb[0], cb[1]);
    if (straight < 150) return [ca, cb];
    const src = this.near(ca[0], ca[1], 700);
    const dst = this.near(cb[0], cb[1], 700);
    if (!src.length || !dst.length) return null;
    const target = new Map(dst);
    if (!this.scratch) {
      this.scratch = {
        g: new Float64Array(this.N),
        prev: new Int32Array(this.N),
        seen: new Uint32Array(this.N),
        done: new Uint32Array(this.N),
        gen: 0,
      };
    }
    const S = this.scratch;
    const gen = ++S.gen;
    const { g: G, prev: PREV, seen: SEEN, done: DONE } = S;
    const heap = new Heap();
    const h = (i: number) => fastDist(this.lon[i]!, this.lat[i]!, cb[0], cb[1]);
    for (const [i, d] of src) {
      SEEN[i] = gen;
      G[i] = d * 2;
      PREV[i] = -1;
      heap.push(i, d * 2 + h(i));
    }
    const limit = straight * 2.6 + 15000;
    let expansions = 0;
    let found = -1;
    while (heap.size) {
      const u = heap.pop();
      if (DONE[u] === gen) continue;
      DONE[u] = gen;
      const gu = G[u]!;
      if (target.has(u)) {
        found = u;
        break;
      }
      if (++expansions > 600000 || gu > limit) break;
      for (let e = this.off[u]!; e < this.off[u + 1]!; e++) {
        const v = this.adj[e]!;
        if (DONE[v] === gen) continue;
        let w = fastDist(this.lon[u]!, this.lat[u]!, this.lon[v]!, this.lat[v]!);
        if (this.flag[e]) w *= 3;
        const tv = target.get(v);
        if (tv !== undefined) w += tv * 2;
        const gv = gu + w;
        if (SEEN[v] !== gen || gv < G[v]!) {
          SEEN[v] = gen;
          G[v] = gv;
          PREV[v] = u;
          heap.push(v, gv + h(v));
        }
      }
    }
    if (found < 0) return null;
    const seq: number[] = [];
    for (let u = found; u !== -1; u = PREV[u]!) seq.push(u);
    seq.reverse();
    const coords: LonLat[] = [ca, ...seq.map((i): LonLat => [+this.lon[i]!.toFixed(5), +this.lat[i]!.toFixed(5)]), cb];
    let len = 0;
    for (let i = 1; i < coords.length; i++) len += fastDist(coords[i - 1]![0], coords[i - 1]![1], coords[i]![0], coords[i]![1]);
    if (len > straight * 2.5 + 10000) return null;
    return simplify(coords);
  }

  /** Synchronous lookup used by the position engine. Returns null until computed. */
  get(a: string, b: string, ca: LonLat | null, cb: LonLat | null): LonLat[] | null {
    if (!ca || !cb) return null;
    const k = `${a}|${b}`;
    const cached = this.mem.get(k);
    if (cached !== undefined) return cached;
    const stored = this.store.getGeom(a, b);
    if (stored !== undefined) {
      const v = stored.length ? stored : null;
      this.mem.set(k, v);
      return v;
    }
    if (!this.ready) return null;
    if (!this.queued.has(k)) {
      this.queued.add(k);
      this.queue.push([a, b, ca, cb]);
      this.kick();
    }
    return null;
  }

  private kick() {
    if (this.working) return;
    this.working = true;
    const step = () => {
      const t0 = Date.now();
      while (this.queue.length && Date.now() - t0 < 25) {
        const [a, b, ca, cb] = this.queue.shift()!;
        const k = `${a}|${b}`;
        let line: LonLat[] | null = null;
        try {
          line = this.route(ca, cb);
        } catch (e) {
          log.debug(`route ${k} failed: ${errorMessage(e)}`);
        }
        this.store.putGeom(a, b, line ?? []);
        if (line) {
          const rev = [...line].reverse();
          this.store.putGeom(b, a, rev);
          this.mem.set(`${b}|${a}`, rev);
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
  static tilesFor(coords: LonLat[]): [number, number][] {
    const set = new Set<string>();
    for (const [lon, lat] of coords) {
      const tx = Math.floor(lon);
      const ty = Math.floor(lat);
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) set.add(`${tx + dx},${ty + dy}`);
    }
    return [...set].map((s) => s.split(',').map(Number) as [number, number]).filter(([x, y]) => x >= 5 && x <= 19 && y >= 35 && y <= 47);
  }

  async build({ stationCoords, overpassUrls }: { stationCoords: LonLat[]; overpassUrls: string[] }) {
    const tiles = RailGeometry.tilesFor(stationCoords);
    log.info(`building rail graph from OpenStreetMap: ${tiles.length} tiles of 1°×1°`);
    const ids = new Map<number, number>();
    const lon: number[] = [];
    const lat: number[] = [];
    const edgesA: number[] = [];
    const edgesB: number[] = [];
    const edgesF: number[] = [];
    const nodeIdx = (id: number, ln: number, lt: number) => {
      let i = ids.get(id);
      if (i === undefined) {
        i = lon.length;
        ids.set(id, i);
        lon.push(ln);
        lat.push(lt);
      }
      return i;
    };
    let done = 0;
    for (const [x, y] of tiles) {
      const q = `[out:json][timeout:300];way["railway"~"^(rail|narrow_gauge)$"]["service"!~"^(yard|spur)$"]["usage"!~"^(industrial|military|tourism)$"](${y},${x},${y + 1},${x + 1});out body geom qt;`;
      let data: { elements?: OverpassWay[] } | null = null;
      for (let attempt = 0; attempt < 6 && !data; attempt++) {
        const url = overpassUrls[attempt % overpassUrls.length]!;
        try {
          const res = await fetch(url, {
            method: 'POST',
            body: new URLSearchParams({ data: q }),
            headers: {
              'User-Agent': 'rotaie/2.0 (+https://github.com/mastro993/rotaie; one-off railway download)',
              Accept: 'application/json',
            },
            signal: AbortSignal.timeout(360000),
          });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          data = (await res.json()) as { elements?: OverpassWay[] };
        } catch (e) {
          log.warn(`tile ${x},${y} via ${new URL(url).host} failed (${errorMessage(e)}), retrying`);
          await new Promise((r) => setTimeout(r, 15000 * (attempt + 1)));
        }
      }
      if (!data) throw new Error(`could not download tile ${x},${y}`);
      for (const el of data.elements ?? []) {
        if (el.type !== 'way' || !el.nodes || !el.geometry || el.nodes.length !== el.geometry.length) continue;
        const service = el.tags?.service ? 1 : 0;
        let prevI = -1;
        for (let j = 0; j < el.nodes.length; j++) {
          const gpt = el.geometry[j];
          if (!gpt) {
            prevI = -1;
            continue;
          }
          const i = nodeIdx(el.nodes[j]!, gpt.lon, gpt.lat);
          if (prevI >= 0 && prevI !== i) {
            edgesA.push(prevI);
            edgesB.push(i);
            edgesF.push(service);
          }
          prevI = i;
        }
      }
      done++;
      this.status = { ...this.status, state: 'building', progress: `${done}/${tiles.length} tiles` };
      log.info(`rail tile ${done}/${tiles.length}: ${lon.length.toLocaleString()} nodes so far`);
      await new Promise((r) => setTimeout(r, 2000));
    }
    const graph = RailGeometry.csr(
      lon,
      lat,
      edgesA.map((a, e) => [a, edgesB[e]!, edgesF[e]!]),
    );
    this.save(graph);
    return { nodes: graph.lon.length, edges: graph.adj.length };
  }

  /** Compressed sparse rows adjacency, both directions. Edges are [a, b, flag]. */
  static csr(lon: number[], lat: number[], edges: [number, number, number][]): RailGraphArrays {
    const N = lon.length;
    const deg = new Uint32Array(N + 1);
    for (const [a, b] of edges) {
      deg[a]!++;
      deg[b]!++;
    }
    const off = new Uint32Array(N + 1);
    for (let i = 0; i < N; i++) off[i + 1] = off[i]! + deg[i]!;
    const fill = off.slice(0, N);
    const adj = new Uint32Array(off[N]!);
    const flag = new Uint8Array(off[N]!);
    for (const [a, b, f] of edges) {
      adj[fill[a]!] = b;
      flag[fill[a]!++] = f;
      adj[fill[b]!] = a;
      flag[fill[b]!++] = f;
    }
    return { lon: Float32Array.from(lon), lat: Float32Array.from(lat), off, adj, flag };
  }

  save({ lon, lat, off, adj, flag }: RailGraphArrays): void {
    const head = Buffer.from(JSON.stringify({ version: 1, nodes: lon.length, edges: adj.length, built: Date.now() }));
    const parts: Buffer[] = [];
    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32LE(head.length);
    parts.push(lenBuf, head);
    let size = 4 + head.length;
    const pad = () => {
      const p = (4 - (size % 4)) % 4;
      if (p) {
        parts.push(Buffer.alloc(p));
        size += p;
      }
    };
    for (const arr of [lon, lat, off, adj, flag]) {
      pad();
      const b = Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength);
      parts.push(b);
      size += b.length;
    }
    pad();
    fs.writeFileSync(`${this.file}.tmp`, Buffer.concat(parts));
    fs.renameSync(`${this.file}.tmp`, this.file);
    log.info(`rail graph saved: ${lon.length.toLocaleString()} nodes, ${adj.length.toLocaleString()} edges`);
  }
}
