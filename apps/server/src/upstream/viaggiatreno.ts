// Client for the public (unofficial) ViaggiaTreno REST endpoints run by RFI/Trenitalia.
import { type CategoryFields, vtDateString } from '@rotaie/shared';
import type { Limiter } from '../limiter';
import { errorMessage, logger } from '../log';

const log = logger('vt');

// ---------- payloads (only the fields Rotaie reads) ----------

type Text = string | string[] | { testo?: string; descrizione?: string; text?: string; titolo?: string } | null;

/** One stop in an andamentoTreno response. */
export interface VTStop {
  id: string;
  stazione: string;
  tipoFermata?: string | null;
  actualFermataType?: number | null;
  arrivo_teorico?: number | null;
  partenza_teorica?: number | null;
  arrivoReale?: number | null;
  partenzaReale?: number | null;
  ritardoArrivo?: number | null;
  ritardoPartenza?: number | null;
  binarioProgrammatoArrivoDescrizione?: string | null;
  binarioProgrammatoPartenzaDescrizione?: string | null;
  binarioEffettivoArrivoDescrizione?: string | null;
  binarioEffettivoPartenzaDescrizione?: string | null;
}

/** andamentoTreno: the live status of one train run. */
export interface VTTrain extends CategoryFields {
  numeroTreno?: number | string;
  tipoTreno?: string | null;
  provvedimento?: number | null;
  origine?: string | null;
  origineZero?: string | null;
  destinazione?: string | null;
  destinazioneZero?: string | null;
  idOrigine?: string | null;
  idDestinazione?: string | null;
  orarioPartenza?: number | null;
  orarioArrivo?: number | null;
  ritardo?: number | null;
  nonPartito?: boolean;
  arrivato?: boolean;
  circolante?: boolean;
  stazioneUltimoRilevamento?: string | null;
  oraUltimoRilevamento?: number | null;
  compDurata?: string | null;
  compOrientamento?: string[] | null;
  subTitle?: Text;
  motivoRitardoPrevalente?: Text;
  descrizioneVCO?: Text;
  provvedimenti?: Text;
  segnalazioni?: Text;
  anormalita?: Text;
  fermate?: VTStop[] | null;
}

/** One row of a partenze/arrivi station board. */
export interface VTBoardItem extends CategoryFields {
  numeroTreno: number;
  codOrigine?: string | null;
  dataPartenzaTreno?: number | null;
  origine?: string | null;
  destinazione?: string | null;
  orarioPartenza?: number | null;
  orarioArrivo?: number | null;
  ritardo?: number | null;
  provvedimento?: number | null;
  inStazione?: boolean;
  nonPartito?: boolean;
  binarioProgrammatoPartenzaDescrizione?: string | null;
  binarioProgrammatoArrivoDescrizione?: string | null;
  binarioEffettivoPartenzaDescrizione?: string | null;
  binarioEffettivoArrivoDescrizione?: string | null;
}

export interface VTStation {
  codStazione?: string;
  codiceStazione?: string;
  codReg?: number;
  tipoStazione?: number;
  lat?: number | null;
  lon?: number | null;
  localita?: { nomeLungo?: string; nomeBreve?: string };
}

export interface VTSolutions {
  soluzioni?: {
    durata?: string | null;
    vehicles?: {
      numeroTreno?: string | number;
      categoria?: string;
      categoriaDescrizione?: string;
      origine: string;
      destinazione: string;
      orarioPartenza: string;
      orarioArrivo: string;
    }[];
  }[];
}

export interface VTNetworkStats {
  treniGiorno: number;
  treniCircolanti: number;
  ultimoAggiornamento: number;
}

export interface TrainCandidate {
  label: string | undefined;
  number: string;
  origin: string;
  dayMs: number;
}

export interface Health {
  ok: number;
  fail: number;
  lastOk: number | null;
  lastError: string | null;
  consecutiveFail: number;
  blocked?: boolean;
}

export class HttpError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

interface GetOptions {
  priority?: number;
  json?: boolean;
  timeout?: number;
  retries?: number;
}

export class ViaggiaTreno {
  private readonly base: string;
  private readonly ua: string;
  readonly limiter: Limiter;
  readonly health: Health = { ok: 0, fail: 0, lastOk: null, lastError: null, consecutiveFail: 0 };

  constructor({ base, userAgent, limiter }: { base: string; userAgent: string; limiter: Limiter }) {
    this.base = base.replace(/\/$/, '');
    this.ua = userAgent;
    this.limiter = limiter;
  }

  private async get(path: string, opts: GetOptions & { json: false }): Promise<string | null>;
  private async get<T>(path: string, opts?: GetOptions): Promise<T | null>;
  private async get<T>(path: string, { priority = 1, json = true, timeout = 12000, retries = 1 }: GetOptions = {}) {
    const url = `${this.base}/${path}`;
    let lastErr: unknown;
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        const res = await this.limiter.schedule(
          () =>
            fetch(url, {
              headers: { 'User-Agent': this.ua, Accept: 'application/json, text/plain, */*', 'Accept-Language': 'it-IT,it;q=0.9' },
              signal: AbortSignal.timeout(timeout),
            }),
          priority,
        );
        if (res.status === 204) return null;
        if (!res.ok) throw new HttpError(`HTTP ${res.status} for ${path}`, res.status);
        const text = await res.text();
        this.health.ok++;
        this.health.lastOk = Date.now();
        this.health.consecutiveFail = 0;
        if (!json) return text;
        if (!text.trim()) return null;
        try {
          return JSON.parse(text) as T;
        } catch {
          return null;
        }
      } catch (e) {
        lastErr = e;
        if (e instanceof HttpError && e.status < 500 && e.status !== 429) break;
        if (attempt < retries) await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
      }
    }
    this.health.fail++;
    this.health.consecutiveFail++;
    this.health.lastError = `${new Date().toISOString()} ${errorMessage(lastErr)}`;
    if (this.health.consecutiveFail % 20 === 1) log.warn(`request failed: ${errorMessage(lastErr)}`);
    throw lastErr;
  }

  /** Stations of a region (0..22), with coordinates. */
  stations(region: number) {
    return this.get<VTStation[]>(`elencoStazioni/${region}`, { priority: 2, timeout: 30000 });
  }

  departures(code: string, ms = Date.now(), priority = 2) {
    return this.get<VTBoardItem[]>(`partenze/${code}/${encodeURIComponent(vtDateString(ms))}`, { priority });
  }

  arrivals(code: string, ms = Date.now(), priority = 2) {
    return this.get<VTBoardItem[]>(`arrivi/${code}/${encodeURIComponent(vtDateString(ms))}`, { priority });
  }

  /** Full live status of one train run. Returns null if unknown. */
  train(originCode: string, number: string, dayMs: number, priority = 1) {
    return this.get<VTTrain>(`andamentoTreno/${originCode}/${number}/${dayMs}`, { priority });
  }

  /** "9519 - TORINO PORTA NUOVA - 15/12/26|9519-S00219-1797289200000" lines → candidates. */
  async findTrain(number: string, priority = 0): Promise<TrainCandidate[]> {
    const text = await this.get(`cercaNumeroTrenoTrenoAutocomplete/${encodeURIComponent(number)}`, { priority, json: false });
    if (!text) return [];
    return text
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => {
        const [label, key] = l.split('|');
        const [num, origin, day] = (key ?? '').split('-');
        return { label: label?.trim(), number: num ?? '', origin: origin ?? '', dayMs: Number(day) };
      })
      .filter((x) => x.origin && x.dayMs);
  }

  stats(priority = 2) {
    return this.get<VTNetworkStats>(`statistiche/${Date.now()}`, { priority });
  }

  /** Official timetable search. Codes without the leading "S" and zeros. Best effort. */
  solutions(fromCode: string, toCode: string, isoLocal: string, priority = 0) {
    const a = String(fromCode).replace(/^S0*/, '');
    const b = String(toCode).replace(/^S0*/, '');
    return this.get<VTSolutions>(`soluzioniViaggioNew/${a}/${b}/${isoLocal}`, { priority, retries: 0 });
  }
}
