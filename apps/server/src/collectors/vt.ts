// Keeps every ViaggiaTreno train up to date:
//  - discovery: sweeps station departure boards (each shows the next ~95 minutes) to find runs;
//  - tracking: polls each run's full status (andamentoTreno) on a schedule that depends on its state.
import { addDays, categoryOf, dateKey, HOUR, MIN, today } from '@rotaie/shared';
import type { Config } from '../config';
import type { LiveRegistry } from '../live';
import { errorMessage, logger } from '../log';
import { applyVT, computeEstimates, newRun, type Run, vtRunId } from '../runs';
import type { Stations } from '../stations';
import type { ViaggiaTreno } from '../upstream/viaggiatreno';

const log = logger('vt-collector');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
// Before any history exists, guess the hubs from their names.
const HUB = /CENTRALE|TERMINI|TIBURTINA|PORTA NUOVA|PORTA SUSA|GARIBALDI|SANTA MARIA NOVELLA|SANTA LUCIA|MESTRE|ROGOREDO|BRIGNOLE|PRINCIPE|C\.LE/;

type CollectorConfig = Pick<Config, 'vtMaxRps' | 'vtConcurrency' | 'discoveryShare' | 'trackIntervalS'>;

export class VTCollector {
  private readonly inflight = new Set<string>();
  private cursor = 0;
  private order: string[] = [];
  private sweeps = 0;
  private scanning = 0;
  private stopped = false;
  private timers: NodeJS.Timeout[] = [];
  net: { day: number; running: number; at: number } | null = null;
  private readonly counters = { discovered: 0, polls: 0, boardScans: 0 };

  constructor(
    private readonly vt: ViaggiaTreno,
    private readonly live: LiveRegistry,
    private readonly stations: Stations,
    private readonly cfg: CollectorConfig,
  ) {}

  start(): void {
    this.buildOrder();
    const every = (fn: () => void, ms: number) => {
      const t = setInterval(() => {
        try {
          fn();
        } catch (e) {
          log.error(e instanceof Error ? (e.stack ?? e.message) : String(e));
        }
      }, ms);
      this.timers.push(t);
    };
    every(() => this.trackTick(), 500);
    void this.discoveryLoop();
    every(() => this.housekeeping(), 60000);
    every(() => void this.netStats(), 5 * MIN);
    void this.netStats();
  }

  stop(): void {
    for (const t of this.timers) clearInterval(t);
    this.stopped = true;
  }

  // ---------------- discovery ----------------
  private buildOrder(): void {
    const list = this.stations.from('vt');
    const anyWeight = list.some((s) => this.stations.weight(s.code) > 0);
    // Busiest stations first.
    const score = (s: (typeof list)[number]) => this.stations.weight(s.code) || (HUB.test(s.name || '') ? 50 : 0) + (s.lat ? 1 : 0);
    list.sort((a, b) => score(b) - score(a));
    this.order = list.filter((s) => !anyWeight || this.sweeps % 3 === 0 || this.stations.weight(s.code) > 0).map((s) => s.code);
    this.cursor = 0;
  }

  private async discoveryLoop(): Promise<void> {
    while (!this.stopped) {
      const rps = Math.max(0.2, this.cfg.vtMaxRps * this.cfg.discoveryShare);
      const idle = this.vt.limiter.pendingAt(1) === 0;
      const wait = (1000 / rps) * (idle ? 0.5 : 1);
      if (!this.order.length) {
        await sleep(5000);
        this.buildOrder();
        continue;
      }
      if (this.cursor >= this.order.length) {
        this.sweeps++;
        log.info(`board sweep ${this.sweeps} done: ${this.live.runs.size} runs in memory`);
        this.buildOrder();
      }
      if (this.scanning >= 2) {
        await sleep(wait);
        continue;
      }
      const code = this.order[this.cursor++];
      if (!code) continue;
      this.scanning++;
      // Same priority as tracking, so board sweeps keep their share even at peak hours.
      this.scanBoard(code, 1)
        .catch(() => {})
        .finally(() => {
          this.scanning--;
        });
      await sleep(wait);
    }
  }

  async scanBoard(code: string, priority = 2): Promise<Run[]> {
    const items = await this.vt.departures(code, Date.now(), priority);
    this.counters.boardScans++;
    if (!Array.isArray(items)) return [];
    const out: Run[] = [];
    for (const x of items) {
      if (!x?.codOrigine || !x.numeroTreno || !x.dataPartenzaTreno) continue;
      const id = vtRunId(x.codOrigine, x.numeroTreno, x.dataPartenzaTreno);
      let run = this.live.get(id);
      if (!run) {
        const date = dateKey(x.dataPartenzaTreno + 3 * HOUR);
        if (date < addDays(today(), -1)) continue;
        run = newRun({
          id,
          src: 'vt',
          num: x.numeroTreno,
          cat: categoryOf(x),
          op: x.codiceCliente,
          date,
          dayMs: x.dataPartenzaTreno,
          originCode: x.codOrigine,
          originName: x.origine || null,
          destName: x.destinazione || null,
          schedDep: x.codOrigine === code ? x.orarioPartenza : null,
          delay: x.ritardo || 0,
        });
        run.cancelled = x.provvedimento === 1;
        run.nextPollAt = Date.now();
        this.live.add(run);
        this.counters.discovered++;
      }
      out.push(run);
    }
    return out;
  }

  // ---------------- tracking ----------------
  private trackTick(): void {
    const now = Date.now();
    const cap = this.cfg.vtConcurrency * 3 - this.vt.limiter.pendingAt(1) - this.inflight.size;
    if (cap <= 0) return;
    const due: Run[] = [];
    for (const r of this.live.runs.values()) {
      if (r.src !== 'vt' || r.finishedAt || this.inflight.has(r.id)) continue;
      if (r.nextPollAt <= now) due.push(r);
    }
    due.sort((a, b) => a.nextPollAt - b.nextPollAt);
    for (const r of due.slice(0, cap)) this.poll(r).catch(() => {});
  }

  async poll(run: Run, priority = 1): Promise<Run | null> {
    if (this.inflight.has(run.id)) return run;
    this.inflight.add(run.id);
    const now = Date.now();
    try {
      if (!run.originCode || run.dayMs == null) throw new Error(`run ${run.id} has no origin or day`);
      const raw = await this.vt.train(run.originCode, run.num, run.dayMs, priority);
      this.counters.polls++;
      run.polledAt = Date.now();
      if (!raw?.numeroTreno) {
        run.errors++;
        if (run.errors >= 4) {
          if (!run.detailed) {
            this.live.remove(run);
            return null;
          }
          this.finish(run, 'unknown');
        } else run.nextPollAt = now + run.errors * 3 * MIN;
        return run;
      }
      run.errors = 0;
      const changed = applyVT(run, raw, this.stations, Date.now());
      this.live.touch(run, { meta: changed || run.version === 1 });
      this.schedule(run);
      return run;
    } catch (e) {
      log.debug(`poll ${run.id}: ${errorMessage(e)}`);
      run.errors++;
      run.nextPollAt = now + Math.min(10 * MIN, run.errors * MIN);
      return run;
    } finally {
      this.inflight.delete(run.id);
    }
  }

  private schedule(run: Run): void {
    const now = Date.now();
    const T = this.cfg.trackIntervalS * 1000;
    if (run.status === 'cancelled' && !run.partial) {
      this.finish(run, 'cancelled');
      return;
    }
    if (run.status === 'arrived') {
      this.finish(run, 'arrived');
      return;
    }
    const eta = run.stops[run.stops.length - 1]?.estArr ?? run.schedArr;
    if (eta && now > eta + 3 * HOUR) {
      this.finish(run, 'unknown');
      return;
    }
    if (run.status === 'planned') {
      const dep = run.schedDep ?? run.stops[0]?.schedDep ?? now;
      const until = dep - now;
      run.nextPollAt = until > 60 * MIN ? dep - 40 * MIN : now + T * 1.5;
      return;
    }
    // Poll more often when the train is about to reach a stop, less when mid-way on a long run.
    let factor = 0.85 + Math.random() * 0.3;
    const next = run.stops.find((s) => !s.passed && !s.cancelled);
    if (next?.estArr && next.estArr - now > 25 * MIN) factor *= 1.6;
    run.nextPollAt = now + T * factor;
  }

  private finish(run: Run, status: 'arrived' | 'cancelled' | 'unknown'): void {
    run.status = status;
    run.finishedAt = Date.now();
    run.nextPollAt = Number.POSITIVE_INFINITY;
    if (status === 'arrived') run.finalDelay = run.stops[run.stops.length - 1]?.delayArr ?? run.delay;
    computeEstimates(run);
    this.live.touch(run);
  }

  /** Make sure a train number is tracked (used by search for trains not yet discovered). */
  async lookupNumber(number: string): Promise<Run[]> {
    let cands: Awaited<ReturnType<ViaggiaTreno['findTrain']>> = [];
    try {
      cands = await this.vt.findTrain(number, 0);
    } catch {
      return [];
    }
    const keep = new Set([today(), addDays(today(), -1)]);
    const out: Run[] = [];
    for (const c of cands) {
      const date = dateKey(c.dayMs + 3 * HOUR);
      if (!keep.has(date)) continue;
      const id = vtRunId(c.origin, c.number, c.dayMs);
      let run = this.live.get(id);
      if (!run) {
        run = this.live.add(newRun({ id, src: 'vt', num: c.number, date, dayMs: c.dayMs, originCode: c.origin }));
        run.nextPollAt = Number.POSITIVE_INFINITY;
      }
      if (!run.detailed) await this.poll(run, 0);
      if (this.live.get(id)) out.push(run);
    }
    return out;
  }

  // ---------------- housekeeping ----------------
  private housekeeping(): void {
    const now = Date.now();
    const minDate = addDays(today(), -1);
    for (const r of [...this.live.runs.values()]) {
      if (r.src !== 'vt') continue;
      if (r.finishedAt && now - r.finishedAt > 15 * MIN) this.live.remove(r);
      else if (r.date < minDate) this.live.remove(r);
    }
  }

  private async netStats(): Promise<void> {
    try {
      const s = await this.vt.stats();
      if (s) this.net = { day: s.treniGiorno, running: s.treniCircolanti, at: s.ultimoAggiornamento };
    } catch {
      /* ignore */
    }
  }

  status() {
    return {
      runs: [...this.live.runs.values()].filter((r) => r.src === 'vt').length,
      inflight: this.inflight.size,
      queue: this.vt.limiter.pending,
      sweeps: this.sweeps,
      sweepProgress: this.order.length ? `${this.cursor}/${this.order.length}` : null,
      ...this.counters,
      network: this.net,
      health: this.vt.health,
    };
  }
}
