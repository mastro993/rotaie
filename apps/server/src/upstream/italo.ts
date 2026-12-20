// Client for Italo's public "Italo In Viaggio" live boards.
// Italo trains are not in ViaggiaTreno, so they are rebuilt from per-station boards.
import type { Limiter } from '../limiter';
import { errorMessage, logger } from '../log';
import { type Health, HttpError } from './viaggiatreno';

const log = logger('italo');

export interface ItaloStation {
  code: string;
  name: string;
  lat: number;
  lon: number;
}

export interface ItaloBoardItem {
  number: string;
  other: string;
  sched: string | null;
  est: string | null;
  delay: number;
  platform: string | null;
  info: string | null;
}

export interface ItaloBoard {
  arrivals: ItaloBoardItem[];
  departures: ItaloBoardItem[];
  lastUpdate?: string | null;
}

interface RawItaloItem {
  Numero?: string;
  DescrizioneLocalita?: string;
  OraPassaggio?: string;
  NuovoOrario?: string;
  Ritardo?: string | number;
  Binario?: string;
  Informazioni?: string;
  Descrizione?: string;
}

interface RawItaloBoard {
  IsEmpty?: boolean;
  LastUpdate?: string;
  ListaTreniArrivo?: RawItaloItem[];
  ListaTreniPartenza?: RawItaloItem[];
}

interface RawItaloStations {
  stations?: { stationCode: string; name: string; latitude: string; longitude: string; isItaloStation: boolean }[];
}

export interface ItaloSource {
  readonly health: Health;
  stations(): Promise<ItaloStation[]>;
  board(code: string): Promise<ItaloBoard>;
}

export class Italo implements ItaloSource {
  private readonly base: string;
  private readonly ua: string;
  private readonly limiter: Limiter;
  readonly health: Health = { ok: 0, fail: 0, lastOk: null, lastError: null, blocked: false, consecutiveFail: 0 };

  constructor({ base, userAgent, limiter }: { base: string; userAgent: string; limiter: Limiter }) {
    this.base = base.replace(/\/$/, '');
    this.ua = userAgent;
    this.limiter = limiter;
  }

  private async get<T>(path: string, { timeout = 20000, priority = 1 } = {}): Promise<T> {
    try {
      const res = await this.limiter.schedule(
        () =>
          fetch(`${this.base}${path}`, {
            headers: {
              'User-Agent': this.ua,
              Accept: 'application/json, text/plain, */*',
              'Accept-Language': 'it-IT,it;q=0.9,en;q=0.8',
              Referer: `${this.base}/it`,
            },
            signal: AbortSignal.timeout(timeout),
          }),
        priority,
      );
      const text = await res.text();
      if (!res.ok) throw new HttpError(`HTTP ${res.status}`, res.status);
      let data: T;
      try {
        data = JSON.parse(text) as T;
      } catch {
        throw new HttpError('non-JSON response (bot protection page?)', 403);
      }
      this.health.ok++;
      this.health.lastOk = Date.now();
      this.health.blocked = false;
      this.health.consecutiveFail = 0;
      return data;
    } catch (e) {
      this.health.fail++;
      this.health.consecutiveFail++;
      this.health.blocked = e instanceof HttpError && (e.status === 403 || e.status === 401);
      this.health.lastError = `${new Date().toISOString()} ${errorMessage(e)}`;
      if (this.health.consecutiveFail % 10 === 1) log.warn(`request failed: ${errorMessage(e)}`);
      throw e;
    }
  }

  async stations(): Promise<ItaloStation[]> {
    const data = await this.get<RawItaloStations>('/api/getStations?includeWhiteLabel=true&lang=it&ntvAjaxControlAction=getStations', { timeout: 60000 });
    return (data?.stations ?? [])
      .filter((s) => s.isItaloStation && !/\bBUS\b|\(Tutte\)/i.test(s.name))
      .map((s) => ({ code: s.stationCode, name: s.name, lat: Number(s.latitude), lon: Number(s.longitude) }))
      .filter((s) => Number.isFinite(s.lat) && Number.isFinite(s.lon) && s.lat !== 0);
  }

  /** Live arrivals and departures for one Italo station. */
  async board(code: string): Promise<ItaloBoard> {
    const d = await this.get<RawItaloBoard | null>(`/api/RicercaStazioneService?&CodiceStazione=${encodeURIComponent(code)}`);
    if (!d || d.IsEmpty) return { arrivals: [], departures: [], lastUpdate: d?.LastUpdate ?? null };
    const map = (x: RawItaloItem): ItaloBoardItem => ({
      number: String(x.Numero ?? '').trim(),
      other: (x.DescrizioneLocalita ?? '').trim(),
      sched: x.OraPassaggio || null,
      est: x.NuovoOrario || x.OraPassaggio || null,
      delay: Number(x.Ritardo) || 0,
      platform: (x.Binario ?? '').trim() || null,
      info: (x.Informazioni || x.Descrizione || '').trim() || null,
    });
    return {
      arrivals: (d.ListaTreniArrivo ?? []).map(map).filter((x) => x.number),
      departures: (d.ListaTreniPartenza ?? []).map(map).filter((x) => x.number),
      lastUpdate: d.LastUpdate || null,
    };
  }
}
