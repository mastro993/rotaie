// Where is a train at time t? No source publishes GPS fixes, so the position is derived from
// the stop list: actual times where known, schedule + live delay otherwise, refined with the
// last point where RFI detected the train, and moved along the track geometry between stops.
import type { TrainPosition } from '@rotaie/shared';
import { along, bearing, cumulative, type LonLat, motionProfile, project } from './geo';
import type { Run } from './runs';
import type { Stations } from './stations';

/** (codeA, codeB, coordA, coordB) => polyline along the tracks, or null for a straight line. */
export type GeometryLookup = (a: string, b: string, ca: LonLat, cb: LonLat) => LonLat[] | null;

interface Node {
  idx: number;
  code: string;
  coord: LonLat;
  arr: number;
  dep: number;
}

interface SegmentGeom {
  line: LonLat[];
  cum: Float64Array;
}

export class PositionEngine {
  private readonly stations: Pick<Stations, 'coord'>;
  private readonly geometry: GeometryLookup | null;
  private readonly cache = new Map<string, SegmentGeom>();

  constructor({ stations, geometry = null }: { stations: Pick<Stations, 'coord'>; geometry?: GeometryLookup | null }) {
    this.stations = stations;
    this.geometry = geometry;
  }

  private segment(a: Node, b: Node): SegmentGeom {
    const k = `${a.code}|${b.code}`;
    let g = this.cache.get(k);
    if (!g) {
      let line = this.geometry ? this.geometry(a.code, b.code, a.coord, b.coord) : null;
      if (!line || line.length < 2) line = [a.coord, b.coord];
      g = { line, cum: cumulative(line) };
      this.cache.set(k, g);
      if (this.cache.size > 60000) {
        const oldest = this.cache.keys().next().value;
        if (oldest !== undefined) this.cache.delete(oldest);
      }
    }
    return g;
  }

  /** Path nodes: stops that have coordinates and are served. */
  private nodes(run: Run): Node[] {
    const out: Node[] = [];
    run.stops.forEach((s, idx) => {
      if (s.cancelled) return;
      const coord = this.stations.coord(s.code);
      if (!coord) return;
      const arr = s.estArr ?? s.schedArr ?? s.schedDep;
      const dep = s.estDep ?? s.schedDep ?? s.schedArr;
      if (arr == null || dep == null) return;
      out.push({ idx, code: s.code, coord, arr, dep });
    });
    return out;
  }

  at(run: Run, t: number): TrainPosition | null {
    const P = this.nodes(run);
    const F = P[0];
    if (!F) return null;
    if (P.length === 1) return { p: F.coord, b: 0, state: t < F.dep ? 'waiting' : 'at', from: F.idx, to: F.idx };
    const S = P[1] as Node;
    if (t < F.dep) return { p: F.coord, b: bearing(F.coord, S.coord), state: 'waiting', from: F.idx, to: F.idx };
    const L = P[P.length - 1] as Node;
    const BL = P[P.length - 2] as Node;
    if (t >= L.arr) return { p: L.coord, b: bearing(BL.coord, L.coord), state: 'arrived', from: L.idx, to: L.idx };

    for (let k = 1; k < P.length; k++) {
      const A = P[k - 1] as Node;
      const B = P[k] as Node;
      if (t < A.dep) {
        // dwelling at A
        return { p: A.coord, b: bearing(A.coord, B.coord), state: 'at', from: A.idx, to: A.idx };
      }
      if (t < B.arr) {
        const g = this.segment(A, B);
        const span = B.arr - A.dep;
        let f = motionProfile(span > 0 ? (t - A.dep) / span : 1);
        // Refinement: RFI detected the train at an intermediate point after leaving A.
        const det = run.lastDet;
        if (det?.coord && det.t >= A.dep && det.t <= t && det.code !== A.code && det.code !== B.code) {
          const pr = project(g.line, det.coord, g.cum);
          if (pr.d < 3000 && pr.f > 0.01 && pr.f < 0.99) {
            const rem = B.arr - det.t;
            const g2 = rem > 0 ? Math.min(1, (t - det.t) / rem) : 1;
            const fDet = pr.f + (1 - pr.f) * g2;
            f = Math.max(fDet, Math.min(f, pr.f)); // never behind the detection point
          }
        }
        const { p, b } = along(g.line, f, g.cum);
        return { p, b, state: 'moving', from: A.idx, to: B.idx };
      }
    }
    return { p: L.coord, b: 0, state: 'arrived', from: L.idx, to: L.idx };
  }

  /** Full route geometry for drawing a selected train: passed part and remaining part. */
  routeGeometry(run: Run, t = Date.now()): { coords: LonLat[]; pos: TrainPosition | null } {
    const P = this.nodes(run);
    const coords: LonLat[] = [];
    for (let k = 1; k < P.length; k++) {
      const g = this.segment(P[k - 1] as Node, P[k] as Node);
      for (let i = k === 1 ? 0 : 1; i < g.line.length; i++) coords.push(g.line[i] as LonLat);
    }
    if (P.length === 1) coords.push((P[0] as Node).coord);
    return { coords, pos: this.at(run, t) };
  }

  invalidate(a: string, b: string): void {
    this.cache.delete(`${a}|${b}`);
  }

  clear(): void {
    this.cache.clear();
  }
}

/** Delay (minutes) in force at time t, from the stop list (used for replay). */
export function delayAt(run: Run, t: number): number {
  let d: number | null = null;
  for (const s of run.stops) {
    if (s.actArr && s.actArr <= t && s.delayArr != null) d = s.delayArr;
    if (s.actDep && s.actDep <= t && s.delayDep != null) d = s.delayDep;
  }
  return d ?? 0;
}
