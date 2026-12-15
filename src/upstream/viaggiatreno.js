// Client for the public (unofficial) ViaggiaTreno REST endpoints run by RFI/Trenitalia.
import { vtDateString } from '../time.js';
import { logger } from '../log.js';

const log = logger('vt');

export class ViaggiaTreno {
  constructor({ base, userAgent, limiter }) {
    this.base = base.replace(/\/$/, '');
    this.ua = userAgent;
    this.limiter = limiter;
    this.health = { ok: 0, fail: 0, lastOk: null, lastError: null, consecutiveFail: 0 };
  }

  async _get(path, { priority = 1, json = true, timeout = 12000, retries = 1 } = {}) {
    const url = `${this.base}/${path}`;
    let lastErr;
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        const res = await this.limiter.schedule(() => fetch(url, {
          headers: { 'User-Agent': this.ua, Accept: 'application/json, text/plain, */*', 'Accept-Language': 'it-IT,it;q=0.9' },
          signal: AbortSignal.timeout(timeout),
        }), priority);
        if (res.status === 204) return null;
        if (!res.ok) {
          const e = new Error(`HTTP ${res.status} for ${path}`);
          e.status = res.status;
          throw e;
        }
        const text = await res.text();
        this.health.ok++; this.health.lastOk = Date.now(); this.health.consecutiveFail = 0;
        if (!json) return text;
        if (!text.trim()) return null;
        try { return JSON.parse(text); } catch { return null; }
      } catch (e) {
        lastErr = e;
        if (e.status && e.status < 500 && e.status !== 429) break;
        if (attempt < retries) await new Promise(r => setTimeout(r, 800 * (attempt + 1)));
      }
    }
    this.health.fail++; this.health.consecutiveFail++;
    this.health.lastError = `${new Date().toISOString()} ${lastErr?.message || lastErr}`;
    if (this.health.consecutiveFail % 20 === 1) log.warn(`request failed: ${lastErr?.message}`);
    throw lastErr;
  }

  /** Stations of a region (0..22), with coordinates. */
  stations(region) { return this._get(`elencoStazioni/${region}`, { priority: 2, timeout: 30000 }); }

  departures(code, ms = Date.now(), priority = 2) {
    return this._get(`partenze/${code}/${encodeURIComponent(vtDateString(ms))}`, { priority });
  }

  arrivals(code, ms = Date.now(), priority = 2) {
    return this._get(`arrivi/${code}/${encodeURIComponent(vtDateString(ms))}`, { priority });
  }

  /** Full live status of one train run. Returns null if unknown. */
  train(originCode, number, dayMs, priority = 1) {
    return this._get(`andamentoTreno/${originCode}/${number}/${dayMs}`, { priority });
  }

  /** "9519 - TORINO PORTA NUOVA - 15/12/26|9519-S00219-1797289200000" lines → candidates. */
  async findTrain(number, priority = 0) {
    const text = await this._get(`cercaNumeroTrenoTrenoAutocomplete/${encodeURIComponent(number)}`, { priority, json: false });
    if (!text) return [];
    return text.split('\n').map(l => l.trim()).filter(Boolean).map(l => {
      const [label, key] = l.split('|');
      const [num, origin, day] = (key || '').split('-');
      return { label: label?.trim(), number: num, origin, dayMs: Number(day) };
    }).filter(x => x.origin && x.dayMs);
  }

  stats(priority = 2) { return this._get(`statistiche/${Date.now()}`, { priority }); }

  /** Official timetable search. Codes without the leading "S" and zeros. Best effort. */
  solutions(fromCode, toCode, isoLocal, priority = 0) {
    const a = String(fromCode).replace(/^S0*/, '');
    const b = String(toCode).replace(/^S0*/, '');
    return this._get(`soluzioniViaggioNew/${a}/${b}/${isoLocal}`, { priority, retries: 0 });
  }
}
