// Small geodesy helpers. Coordinates are [lon, lat] like GeoJSON.
const R = 6371008.8;
const rad = (d) => d * Math.PI / 180;
const deg = (r) => r * 180 / Math.PI;

export function dist(a, b) {
  const dLat = rad(b[1] - a[1]);
  const dLon = rad(b[0] - a[0]);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

export function bearing(a, b) {
  const y = Math.sin(rad(b[0] - a[0])) * Math.cos(rad(b[1]));
  const x = Math.cos(rad(a[1])) * Math.sin(rad(b[1])) - Math.sin(rad(a[1])) * Math.cos(rad(b[1])) * Math.cos(rad(b[0] - a[0]));
  return (deg(Math.atan2(y, x)) + 360) % 360;
}

/** Cumulative distances along a polyline. */
export function cumulative(line) {
  const c = new Float64Array(line.length);
  for (let i = 1; i < line.length; i++) c[i] = c[i - 1] + dist(line[i - 1], line[i]);
  return c;
}

/** Point and heading at fraction f (0..1) of the length of a polyline. */
export function along(line, f, cum = cumulative(line)) {
  if (line.length === 1) return { p: line[0], b: 0 };
  const total = cum[cum.length - 1];
  if (total === 0) return { p: line[0], b: 0 };
  const target = Math.max(0, Math.min(1, f)) * total;
  let lo = 0, hi = cum.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] < target) lo = mid; else hi = mid;
  }
  const segLen = cum[hi] - cum[lo] || 1;
  const t = (target - cum[lo]) / segLen;
  const a = line[lo], b = line[hi];
  return { p: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], b: bearing(a, b) };
}

/** Project a point onto a polyline: fraction along it and distance from it (meters). */
export function project(line, pt, cum = cumulative(line)) {
  let best = { d: Infinity, f: 0 };
  const total = cum[cum.length - 1] || 1;
  const kx = Math.cos(rad(pt[1])); // local equirectangular approximation
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1], b = line[i];
    const ax = a[0] * kx, ay = a[1], bx = b[0] * kx, by = b[1], px = pt[0] * kx, py = pt[1];
    const dx = bx - ax, dy = by - ay;
    const L2 = dx * dx + dy * dy;
    let t = L2 ? ((px - ax) * dx + (py - ay) * dy) / L2 : 0;
    t = Math.max(0, Math.min(1, t));
    const q = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    const d = dist(q, pt);
    if (d < best.d) best = { d, f: (cum[i - 1] + (cum[i] - cum[i - 1]) * t) / total };
  }
  return best;
}

/**
 * Distance share covered after share f of the travel time, with a trapezoidal speed
 * profile: the train accelerates out of a stop and brakes into the next one.
 */
export function motionProfile(f, accel = 0.12) {
  if (f <= 0) return 0;
  if (f >= 1) return 1;
  const a = accel, vmax = 1 / (1 - a);
  if (f < a) return vmax * f * f / (2 * a);
  if (f > 1 - a) return 1 - vmax * (1 - f) * (1 - f) / (2 * a);
  return vmax * (f - a / 2);
}

export function bbox(points) {
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  for (const p of points) {
    if (p[0] < w) w = p[0]; if (p[0] > e) e = p[0];
    if (p[1] < s) s = p[1]; if (p[1] > n) n = p[1];
  }
  return [w, s, e, n];
}
