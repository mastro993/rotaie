// Client for Italo's public "Italo In Viaggio" live boards.
// Italo trains are not in ViaggiaTreno, so they are rebuilt from per-station boards.
import { logger } from '../log.js';

const log = logger('italo');

export class Italo {
  constructor({ base, userAgent, limiter }) {
    this.base = base.replace(/\/$/, '');
    this.ua = userAgent;
    this.limiter = limiter;
    this.health = { ok: 0, fail: 0, lastOk: null, lastError: null, blocked: false, consecutiveFail: 0 };
  }

  async _get(path, { timeout = 20000, priority = 1 } = {}) {
    try {
      const res = await this.limiter.schedule(() => fetch(`${this.base}${path}`, {
        headers: {
          'User-Agent': this.ua,
          Accept: 'application/json, text/plain, */*',
          'Accept-Language': 'it-IT,it;q=0.9,en;q=0.8',
          Referer: `${this.base}/it`,
        },
        signal: AbortSignal.timeout(timeout),
      }), priority);
      const text = await res.text();
      if (!res.ok) {
        const e = new Error(`HTTP ${res.status}`); e.status = res.status; throw e;
      }
      let data;
      try { data = JSON.parse(text); } catch {
        const e = new Error('non-JSON response (bot protection page?)'); e.status = 403; throw e;
      }
      this.health.ok++; this.health.lastOk = Date.now(); this.health.blocked = false; this.health.consecutiveFail = 0;
      return data;
    } catch (e) {
      this.health.fail++; this.health.consecutiveFail++;
      this.health.blocked = e.status === 403 || e.status === 401;
      this.health.lastError = `${new Date().toISOString()} ${e.message}`;
      if (this.health.consecutiveFail % 10 === 1) log.warn(`request failed: ${e.message}`);
      throw e;
    }
  }

  async stations() {
    const data = await this._get('/api/getStations?includeWhiteLabel=true&lang=it&ntvAjaxControlAction=getStations', { timeout: 60000 });
    return (data?.stations || [])
      .filter(s => s.isItaloStation && !/\bBUS\b|\(Tutte\)/i.test(s.name))
      .map(s => ({ code: s.stationCode, name: s.name, lat: Number(s.latitude), lon: Number(s.longitude) }))
      .filter(s => Number.isFinite(s.lat) && Number.isFinite(s.lon) && s.lat !== 0);
  }

  /** Live arrivals and departures for one Italo station. */
  async board(code) {
    const d = await this._get(`/api/RicercaStazioneService?&CodiceStazione=${encodeURIComponent(code)}`);
    if (!d || d.IsEmpty) return { arrivals: [], departures: [], lastUpdate: d?.LastUpdate ?? null };
    const map = (x) => ({
      number: String(x.Numero || '').trim(),
      other: (x.DescrizioneLocalita || '').trim(),
      sched: x.OraPassaggio || null,
      est: x.NuovoOrario || x.OraPassaggio || null,
      delay: Number(x.Ritardo) || 0,
      platform: (x.Binario || '').trim() || null,
      info: (x.Informazioni || x.Descrizione || '').trim() || null,
    });
    return {
      arrivals: (d.ListaTreniArrivo || []).map(map).filter(x => x.number),
      departures: (d.ListaTreniPartenza || []).map(map).filter(x => x.number),
      lastUpdate: d.LastUpdate || null,
    };
  }
}
