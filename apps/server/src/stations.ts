// Station registry: ViaggiaTreno stations (with coordinates) plus Italo stations,
// with Italo stations mapped onto the matching RFI station so both share one code.
import { type CompactStation, DAY, normName } from '@rotaie/shared';
import type { StationRecord, StationSource, Store } from './db';
import { dist, type LonLat } from './geo';
import { errorMessage, logger } from './log';
import type { ItaloStation } from './upstream/italo';
import type { ViaggiaTreno } from './upstream/viaggiatreno';

const log = logger('stations');

export { normName };

export interface Station {
  code: string;
  name: string;
  short: string | null;
  lat: number | null;
  lon: number | null;
  region?: number | null;
  kind?: number | null;
  src: StationSource;
  aliasOf: string | null;
}

export class Stations {
  readonly byCode = new Map<string, Station>();
  private readonly byName = new Map<string, string>();
  private weights = new Map<string, number>();

  constructor(private readonly store: Store) {}

  load(): number {
    for (const r of this.store.loadStations()) {
      this.add({
        code: r.code,
        name: r.name,
        short: r.short,
        lat: r.lat,
        lon: r.lon,
        region: r.region,
        kind: r.kind,
        src: r.src,
        aliasOf: r.alias_of,
      });
    }
    return this.byCode.size;
  }

  private add(rec: StationRecord): Station {
    const s: Station = {
      code: rec.code,
      name: rec.name,
      short: rec.short ?? null,
      lat: rec.lat || null,
      lon: rec.lon || null,
      region: rec.region ?? null,
      kind: rec.kind ?? null,
      src: rec.src ?? 'vt',
      aliasOf: rec.aliasOf ?? null,
    };
    if (!s.lat || !s.lon) {
      s.lat = null;
      s.lon = null;
    }
    const prev = this.byCode.get(s.code);
    if (prev?.lat && !s.lat) {
      s.lat = prev.lat;
      s.lon = prev.lon;
    }
    this.byCode.set(s.code, s);
    if (s.src !== 'italo') {
      const k = normName(s.name);
      if (k && !this.byName.has(k)) this.byName.set(k, s.code);
      const k2 = normName(s.short);
      if (k2 && !this.byName.has(k2)) this.byName.set(k2, s.code);
    }
    return s;
  }

  get size(): number {
    return this.byCode.size;
  }

  get(code: string): Station | null {
    return this.byCode.get(code) ?? null;
  }

  /** All stations from one source. */
  from(src: StationSource): Station[] {
    return [...this.byCode.values()].filter((s) => s.src === src);
  }

  /** Canonical code (Italo stations resolve to their RFI twin when there is one). */
  canonical(code: string): string {
    return this.byCode.get(code)?.aliasOf || code;
  }

  coord(code: string): LonLat | null {
    const s = this.byCode.get(code);
    return s && s.lat != null && s.lon != null ? [s.lon, s.lat] : null;
  }

  findByName(name: string | null | undefined): Station | null {
    const code = this.byName.get(normName(name));
    return code ? (this.byCode.get(code) ?? null) : null;
  }

  /** Remember a station seen in a train's stop list even when the registry lacks it (e.g. abroad). */
  ensure(code: string, name: string): void {
    if (!code || this.byCode.has(code)) return;
    const twin = this.findByName(name);
    this.add({ code, name, short: name, lat: twin?.lat ?? null, lon: twin?.lon ?? null, src: 'seen' });
  }

  async refreshFromVT(vt: ViaggiaTreno, { force = false, minStations = 500 } = {}): Promise<boolean> {
    const last = this.store.getKv<number>('stations.vt.updated') ?? 0;
    if (!force && this.byCode.size >= minStations && Date.now() - last < 7 * DAY) return false;
    const seen = new Map<string, StationRecord>();
    for (let r = 0; r <= 22; r++) {
      try {
        const list = await vt.stations(r);
        for (const s of list ?? []) {
          const code = s.codStazione || s.codiceStazione;
          if (!code) continue;
          const rec: StationRecord = {
            code,
            name: s.localita?.nomeLungo || s.localita?.nomeBreve || code,
            short: s.localita?.nomeBreve || null,
            lat: s.lat || null,
            lon: s.lon || null,
            region: s.codReg ?? null,
            kind: s.tipoStazione ?? null,
            src: 'vt',
          };
          const prev = seen.get(code);
          if (!prev || (!prev.lat && rec.lat)) seen.set(code, rec);
        }
      } catch (e) {
        log.warn(`region ${r} failed: ${errorMessage(e)}`);
      }
    }
    if (seen.size < minStations) {
      log.warn(`only ${seen.size} stations fetched, keeping previous registry`);
      return false;
    }
    const list = [...seen.values()];
    this.store.saveStations(list);
    for (const s of list) this.add(s);
    this.store.setKv('stations.vt.updated', Date.now());
    log.info(`station registry: ${list.length} stations (${list.filter((s) => s.lat).length} with coordinates)`);
    return true;
  }

  /** Adds Italo stations, linking each to the nearest RFI station within 1.5 km. */
  addItalo(list: ItaloStation[]): Station[] {
    const vtWithCoords = this.from('vt').filter((s) => s.lat != null && s.lon != null);
    const records: StationRecord[] = [];
    const out: Station[] = [];
    for (const it of list) {
      const p: LonLat = [it.lon, it.lat];
      let best: Station | null = null;
      let bestD = Number.POSITIVE_INFINITY;
      const nIt = normName(it.name);
      for (const s of vtWithCoords) {
        const lat = s.lat as number;
        const lon = s.lon as number;
        if (Math.abs(lat - it.lat) > 0.03 || Math.abs(lon - it.lon) > 0.04) continue;
        let d = dist(p, [lon, lat]);
        const nS = normName(s.name);
        if (nS === nIt || nS.startsWith(nIt) || nIt.startsWith(nS)) d *= 0.3; // prefer matching names
        if (d < bestD) {
          bestD = d;
          best = s;
        }
      }
      const rec: StationRecord = {
        code: `IT:${it.code}`,
        name: it.name.toUpperCase(),
        short: it.name,
        lat: it.lat,
        lon: it.lon,
        src: 'italo',
        aliasOf: best && bestD < 1500 ? best.code : null,
      };
      records.push(rec);
      out.push(this.add(rec));
    }
    this.store.saveStations(records);
    return out;
  }

  setWeights(map: Map<string, number>): void {
    this.weights = map;
  }

  weight(code: string): number {
    return this.weights.get(code) ?? 0;
  }

  hasWeights(): boolean {
    return this.weights.size > 0;
  }

  search(q: string, limit = 10): Station[] {
    const nq = normName(q);
    if (nq.length < 2) return [];
    const toks = nq.split(' ');
    const first = toks[0] ?? '';
    const res: { s: Station; score: number }[] = [];
    for (const s of this.byCode.values()) {
      if (s.aliasOf) continue;
      const nn = normName(s.name);
      const ns = normName(s.short);
      if (!toks.every((t) => nn.includes(t) || ns.includes(t))) continue;
      let score = 0;
      if (nn === nq || ns === nq) score += 1000;
      else if (nn.startsWith(nq) || ns.startsWith(nq)) score += 500;
      else if (nn.split(' ').some((w) => w.startsWith(first))) score += 200;
      score += Math.min(400, Math.log1p(this.weight(s.code)) * 60);
      if (s.lat == null) score -= 100;
      res.push({ s, score });
    }
    res.sort((a, b) => b.score - a.score);
    return res.slice(0, limit).map((r) => r.s);
  }

  /** Compact list for the browser: [code, name, lon, lat, weight]. */
  compact(): CompactStation[] {
    const out: CompactStation[] = [];
    for (const s of this.byCode.values()) {
      if (s.lat == null || s.lon == null || s.aliasOf) continue;
      out.push([s.code, s.name, +s.lon.toFixed(5), +s.lat.toFixed(5), this.weight(s.code)]);
    }
    return out;
  }
}
