// Plain, human-readable logs (this is a self-hosted app: people read them in `docker logs`).
type Level = 'debug' | 'info' | 'warn' | 'error';
const levels: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };
let min = levels[(process.env.LOG_LEVEL as Level) ?? 'info'] ?? 20;

export function setLogLevel(level: Level) {
  min = levels[level] ?? 20;
}

function out(level: Level, scope: string, msg: string, extra?: unknown) {
  if (levels[level] < min) return;
  const ts = new Date().toISOString().slice(11, 19);
  const line = `${ts} ${level.toUpperCase().padEnd(5)} [${scope}] ${msg}`;
  const fn = level === 'debug' ? console.log : console[level];
  if (extra !== undefined) fn(line, extra);
  else fn(line);
}

export interface Logger {
  debug(msg: string, extra?: unknown): void;
  info(msg: string, extra?: unknown): void;
  warn(msg: string, extra?: unknown): void;
  error(msg: string, extra?: unknown): void;
}

export const logger = (scope: string): Logger => ({
  debug: (m, e) => out('debug', scope, m, e),
  info: (m, e) => out('info', scope, m, e),
  warn: (m, e) => out('warn', scope, m, e),
  error: (m, e) => out('error', scope, m, e),
});

export const errorMessage = (e: unknown): string => (e instanceof Error ? e.message : String(e));
