// Token-bucket rate limiter with a concurrency cap and priorities (0 = most urgent).
interface Job<T> {
  fn: () => T | Promise<T>;
  resolve: (v: T) => void;
  reject: (e: unknown) => void;
}

export class Limiter {
  readonly rps: number;
  readonly concurrency: number;
  private tokens: number;
  private active = 0;
  // biome-ignore lint/suspicious/noExplicitAny: jobs of any result type share the queues
  private readonly queues: Job<any>[][] = [[], [], [], []];
  private last = Date.now();
  private timer: NodeJS.Timeout | null = null;
  readonly stats = { done: 0, failed: 0 };

  constructor({ rps, concurrency }: { rps: number; concurrency: number }) {
    this.rps = rps;
    this.concurrency = concurrency;
    this.tokens = rps;
  }

  get pending(): number {
    return this.queues.reduce((s, q) => s + q.length, 0);
  }

  pendingAt(p: number): number {
    return this.queues[p]?.length ?? 0;
  }

  schedule<T>(fn: () => T | Promise<T>, priority = 1): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      this.queues[Math.min(3, Math.max(0, priority))]?.push({ fn, resolve, reject });
      this.pump();
    });
  }

  private refill() {
    const now = Date.now();
    this.tokens = Math.min(this.rps, this.tokens + ((now - this.last) / 1000) * this.rps);
    this.last = now;
  }

  private next() {
    for (const q of this.queues) if (q.length) return q.shift();
    return undefined;
  }

  private pump() {
    this.refill();
    while (this.active < this.concurrency && this.tokens >= 1) {
      const job = this.next();
      if (!job) return;
      this.tokens -= 1;
      this.active++;
      Promise.resolve()
        .then(job.fn)
        .then(
          (v) => {
            this.stats.done++;
            job.resolve(v);
          },
          (e) => {
            this.stats.failed++;
            job.reject(e);
          },
        )
        .finally(() => {
          this.active--;
          this.pump();
        });
    }
    if (this.pending && !this.timer) {
      const wait = Math.max(10, ((1 - this.tokens) / this.rps) * 1000);
      this.timer = setTimeout(() => {
        this.timer = null;
        this.pump();
      }, wait);
    }
  }
}
