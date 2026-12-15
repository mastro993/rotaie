// Token-bucket rate limiter with a concurrency cap and priorities (0 = most urgent).
export class Limiter {
  constructor({ rps, concurrency }) {
    this.rps = rps;
    this.concurrency = concurrency;
    this.tokens = rps;
    this.active = 0;
    this.queues = [[], [], [], []];
    this.last = Date.now();
    this.timer = null;
    this.stats = { done: 0, failed: 0 };
  }

  get pending() { return this.queues.reduce((s, q) => s + q.length, 0); }
  pendingAt(p) { return this.queues[p]?.length ?? 0; }

  schedule(fn, priority = 1) {
    return new Promise((resolve, reject) => {
      this.queues[Math.min(3, Math.max(0, priority))].push({ fn, resolve, reject });
      this._pump();
    });
  }

  _refill() {
    const now = Date.now();
    this.tokens = Math.min(this.rps, this.tokens + (now - this.last) / 1000 * this.rps);
    this.last = now;
  }

  _next() {
    for (const q of this.queues) if (q.length) return q.shift();
    return null;
  }

  _pump() {
    this._refill();
    while (this.active < this.concurrency && this.tokens >= 1) {
      const job = this._next();
      if (!job) return;
      this.tokens -= 1;
      this.active++;
      Promise.resolve().then(job.fn).then(
        (v) => { this.stats.done++; job.resolve(v); },
        (e) => { this.stats.failed++; job.reject(e); },
      ).finally(() => { this.active--; this._pump(); });
    }
    if (this.pending && !this.timer) {
      const wait = Math.max(10, (1 - this.tokens) / this.rps * 1000);
      this.timer = setTimeout(() => { this.timer = null; this._pump(); }, wait);
    }
  }
}
