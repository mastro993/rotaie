// Small geodesy helpers. Coordinates are [lon, lat] like GeoJSON.
export type LonLat = [number, number];

const R = 6371008.8;
const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;

export function dist(a: LonLat, b: LonLat): number {
  const dLat = rad(b[1] - a[1]);
  const dLon = rad(b[0] - a[0]);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

export function bearing(a: LonLat, b: LonLat): number {
  const y = Math.sin(rad(b[0] - a[0])) * Math.cos(rad(b[1]));
  const x = Math.cos(rad(a[1])) * Math.sin(rad(b[1])) - Math.sin(rad(a[1])) * Math.cos(rad(b[1])) * Math.cos(rad(b[0] - a[0]));
  return (deg(Math.atan2(y, x)) + 360) % 360;
}

/** Cumulative distances along a polyline. */
export function cumulative(line: LonLat[]): Float64Array {
  const c = new Float64Array(line.length);
  for (let i = 1; i < line.length; i++) c[i] = (c[i - 1] as number) + dist(line[i - 1] as LonLat, line[i] as LonLat);
  return c;
}

/** Point and heading at fraction f (0..1) of the length of a polyline. */
export function along(line: LonLat[], f: number, cum: Float64Array = cumulative(line)): { p: LonLat; b: number } {
  const first = line[0] as LonLat;
  if (line.length === 1) return { p: first, b: 0 };
  const total = cum[cum.length - 1] as number;
  if (total === 0) return { p: first, b: 0 };
  const target = Math.max(0, Math.min(1, f)) * total;
  let lo = 0;
  let hi = cum.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if ((cum[mid] as number) < target) lo = mid;
    else hi = mid;
  }
  const segLen = (cum[hi] as number) - (cum[lo] as number) || 1;
  const t = (target - (cum[lo] as number)) / segLen;
  const a = line[lo] as LonLat;
  const b = line[hi] as LonLat;
  return { p: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], b: bearing(a, b) };
}

/** Project a point onto a polyline: fraction along it and distance from it (meters). */
export function project(line: LonLat[], pt: LonLat, cum: Float64Array = cumulative(line)): { d: number; f: number } {
  let best = { d: Number.POSITIVE_INFINITY, f: 0 };
  const total = (cum[cum.length - 1] as number) || 1;
  const kx = Math.cos(rad(pt[1])); // local equirectangular approximation
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1] as LonLat;
    const b = line[i] as LonLat;
    const ax = a[0] * kx;
    const ay = a[1];
    const bx = b[0] * kx;
    const by = b[1];
    const px = pt[0] * kx;
    const py = pt[1];
    const dx = bx - ax;
    const dy = by - ay;
    const L2 = dx * dx + dy * dy;
    let t = L2 ? ((px - ax) * dx + (py - ay) * dy) / L2 : 0;
    t = Math.max(0, Math.min(1, t));
    const q: LonLat = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    const d = dist(q, pt);
    const c0 = cum[i - 1] as number;
    if (d < best.d) best = { d, f: (c0 + ((cum[i] as number) - c0) * t) / total };
  }
  return best;
}

/**
 * Distance share covered after share f of the travel time, with a trapezoidal speed
 * profile: the train accelerates out of a stop and brakes into the next one.
 */
export function motionProfile(f: number, accel = 0.12): number {
  if (f <= 0) return 0;
  if (f >= 1) return 1;
  const a = accel;
  const vmax = 1 / (1 - a);
  if (f < a) return (vmax * f * f) / (2 * a);
  if (f > 1 - a) return 1 - (vmax * (1 - f) * (1 - f)) / (2 * a);
  return vmax * (f - a / 2);
}
