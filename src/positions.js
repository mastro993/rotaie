// Where is a train at time t? No source publishes GPS fixes, so the position is derived from
// the stop list: actual times where known, schedule + live delay otherwise, refined with the
// last point where RFI detected the train, and moved along the track geometry between stops.
import { along, cumulative, motionProfile, project, dist, bearing } from './geo.js';

export class PositionEngine {
  constructor({ stations, geometry }) {
    this.stations = stations;
    this.geometry = geometry; // (codeA, codeB, coordA, coordB) => polyline [[lon,lat],...]
    this.cache = new Map();   // "A|B" -> { line, cum }
  }

  segment(a, b) {
    const k = `${a.code}|${b.code}`;
    let g = this.cache.get(k);
    if (!g) {
      let line = this.geometry ? this.geometry(a.code, b.code, a.coord, b.coord) : null;
      if (!line || line.length < 2) line = [a.coord, b.coord];
      g = { line, cum: cumulative(line) };
      this.cache.set(k, g);
      if (this.cache.size > 60000) this.cache.delete(this.cache.keys().next().value);
    }
    return g;
  }

  /** Path nodes: stops that have coordinates and are served. */
  nodes(run) {
    const out = [];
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

  /**
   * @returns {null | {p:[lon,lat], b:number, state:'waiting'|'at'|'moving'|'arrived', from:number, to:number}}
   */
  at(run, t) {
    const P = this.nodes(run);
    if (!P.length) return null;
    if (P.length === 1) return { p: P[0].coord, b: 0, state: t < P[0].dep ? 'waiting' : 'at', from: P[0].idx, to: P[0].idx };
    if (t < P[0].dep) return { p: P[0].coord, b: bearing(P[0].coord, P[1].coord), state: 'waiting', from: P[0].idx, to: P[0].idx };
    const L = P[P.length - 1];
    if (t >= L.arr) return { p: L.coord, b: bearing(P[P.length - 2].coord, L.coord), state: 'arrived', from: L.idx, to: L.idx };

    for (let k = 1; k < P.length; k++) {
      const A = P[k - 1], B = P[k];
      if (t < A.dep) {
        // dwelling at A
        return { p: A.coord, b: bearing(A.coord, B.coord), state: 'at', from: A.idx, to: A.idx };
      }
      if (t < B.arr) {
        const g = this.segment(A, B);
        let f;
        const span = B.arr - A.dep;
        f = span > 0 ? (t - A.dep) / span : 1;
        f = motionProfile(f);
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
  routeGeometry(run, t = Date.now()) {
    const P = this.nodes(run);
    const coords = [];
    for (let k = 1; k < P.length; k++) {
      const g = this.segment(P[k - 1], P[k]);
      for (let i = k === 1 ? 0 : 1; i < g.line.length; i++) coords.push(g.line[i]);
    }
    if (P.length === 1) coords.push(P[0].coord);
    const pos = this.at(run, t);
    return { coords, pos };
  }

  invalidate(a, b) { this.cache.delete(`${a}|${b}`); }
  clear() { this.cache.clear(); }
}

/** Delay (minutes) in force at time t, from the stop list (used for replay). */
export function delayAt(run, t) {
  let d = null;
  for (const s of run.stops) {
    if (s.actArr && s.actArr <= t && s.delayArr != null) d = s.delayArr;
    if (s.actDep && s.actDep <= t && s.delayDep != null) d = s.delayDep;
  }
  return d ?? 0;
}

export { dist };
