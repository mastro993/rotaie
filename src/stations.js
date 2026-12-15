// Station registry: ViaggiaTreno stations (with coordinates) plus Italo stations,
// with Italo stations mapped onto the matching RFI station so both share one code.
import { dist } from './geo.js';
import { logger } from './log.js';

const log = logger('stations');

export function normName(s) {
  return String(s || '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/[.'’`\-/(),]/g, ' ')
    .replace(/\bS\s+M\s+N\b/g, 'SANTA MARIA NOVELLA')
    .replace(/\bC\s*LE\b/g, 'CENTRALE')
    .replace(/\s+/g, ' ')
    .trim();
}

export class Stations {
  constructor(store) {
    this.store = store;
    this.byCode = new Map();
    this.byName = new Map();
    this.weights = new Map();
  }

  load() {
    for (const r of this.store.loadStations()) this._add({
      code: r.code, name: r.name, short: r.short, lat: r.lat, lon: r.lon, region: r.region, kind: r.kind, src: r.src, aliasOf: r.alias_of,
    });
    return this.byCode.size;
  }

  _add(s) {
    if (!s.lat || !s.lon) { s.lat = null; s.lon = null; }
    const prev = this.byCode.get(s.code);
    if (prev && prev.lat && !s.lat) { s.lat = prev.lat; s.lon = prev.lon; }
    this.byCode.set(s.code, s);
    if (s.src !== 'italo') {
      const k = normName(s.name);
      if (k && !this.byName.has(k)) this.byName.set(k, s.code);
      const k2 = normName(s.short);
      if (k2 && !this.byName.has(k2)) this.byName.set(k2, s.code);
    }
  }

  get size() { return this.byCode.size; }
  get(code) { return this.byCode.get(code) || null; }

  /** Canonical code (Italo stations resolve to their RFI twin when there is one). */
  canonical(code) {
    const s = this.byCode.get(code);
    return s?.aliasOf || code;
  }

  coord(code) {
    const s = this.byCode.get(code);
    return s && s.lat != null ? [s.lon, s.lat] : null;
  }

  findByName(name) {
    const code = this.byName.get(normName(name));
    return code ? this.byCode.get(code) : null;
  }

  /** Remember a station seen in a train's stop list even when the registry lacks it (e.g. abroad). */
  ensure(code, name) {
    if (!code || this.byCode.has(code)) return;
    const twin = this.findByName(name);
    this._add({ code, name, short: name, lat: twin?.lat ?? null, lon: twin?.lon ?? null, src: 'seen' });
  }

  async refreshFromVT(vt, { force = false, minStations = 500 } = {}) {
    const last = this.store.kv('stations.vt.updated') || 0;
    if (!force && this.byCode.size >= minStations && Date.now() - last < 7 * 86400000) return false;
    const seen = new Map();
    for (let r = 0; r <= 22; r++) {
      try {
        const list = await vt.stations(r);
        for (const s of list || []) {
          const code = s.codStazione || s.codiceStazione;
          if (!code) continue;
          const rec = {
            code, name: s.localita?.nomeLungo || s.localita?.nomeBreve || code,
            short: s.localita?.nomeBreve || null, lat: s.lat || null, lon: s.lon || null,
            region: s.codReg, kind: s.tipoStazione, src: 'vt',
          };
          const prev = seen.get(code);
          if (!prev || (!prev.lat && rec.lat)) seen.set(code, rec);
        }
      } catch (e) {
        log.warn(`region ${r} failed: ${e.message}`);
      }
    }
    if (seen.size < minStations) { log.warn(`only ${seen.size} stations fetched, keeping previous registry`); return false; }
    const list = [...seen.values()];
    this.store.saveStations(list);
    for (const s of list) this._add(s);
    this.store.kv('stations.vt.updated', Date.now());
    log.info(`station registry: ${list.length} stations (${list.filter(s => s.lat).length} with coordinates)`);
    return true;
  }

  /** Adds Italo stations, linking each to the nearest RFI station within 1.5 km. */
  addItalo(list) {
    const vtWithCoords = [...this.byCode.values()].filter(s => s.src === 'vt' && s.lat);
    const out = [];
    for (const it of list) {
      const p = [it.lon, it.lat];
      let best = null, bestD = Infinity;
      const nIt = normName(it.name);
      for (const s of vtWithCoords) {
        if (Math.abs(s.lat - it.lat) > 0.03 || Math.abs(s.lon - it.lon) > 0.04) continue;
        let d = dist(p, [s.lon, s.lat]);
        const nS = normName(s.name);
        if (nS === nIt || nS.startsWith(nIt) || nIt.startsWith(nS)) d *= 0.3; // prefer matching names
        if (d < bestD) { bestD = d; best = s; }
      }
      const rec = { code: `IT:${it.code}`, name: it.name.toUpperCase(), short: it.name, lat: it.lat, lon: it.lon, src: 'italo', aliasOf: best && bestD < 1500 ? best.code : null };
      out.push(rec);
      this._add(rec);
    }
    this.store.saveStations(out);
    return out;
  }

  setWeights(map) { this.weights = map; }
  weight(code) { return this.weights.get(code) || 0; }

  search(q, limit = 10) {
    const nq = normName(q);
    if (nq.length < 2) return [];
    const toks = nq.split(' ');
    const res = [];
    for (const s of this.byCode.values()) {
      if (s.aliasOf) continue;
      const nn = normName(s.name);
      const ns = normName(s.short);
      if (!toks.every(t => nn.includes(t) || ns.includes(t))) continue;
      let score = 0;
      if (nn === nq || ns === nq) score += 1000;
      else if (nn.startsWith(nq) || ns.startsWith(nq)) score += 500;
      else if (nn.split(' ').some(w => w.startsWith(toks[0]))) score += 200;
      score += Math.min(400, Math.log1p(this.weight(s.code)) * 60);
      if (s.lat == null) score -= 100;
      res.push({ s, score });
    }
    res.sort((a, b) => b.score - a.score);
    return res.slice(0, limit).map(r => r.s);
  }

  /** Compact list for the browser: [code, name, lon, lat, weight]. */
  compact() {
    const out = [];
    for (const s of this.byCode.values()) {
      if (s.lat == null || s.aliasOf) continue;
      out.push([s.code, s.name, +s.lon.toFixed(5), +s.lat.toFixed(5), this.weight(s.code)]);
    }
    return out;
  }
}
