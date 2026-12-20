// Server-Sent Events channel with optional gzip (flushed after every event).
import type { IncomingMessage, ServerResponse } from 'node:http';
import zlib from 'node:zlib';
import type { StreamEvents } from '@rotaie/shared';

export interface SseClient {
  send<K extends keyof StreamEvents>(event: K, data: StreamEvents[K] | string): void;
}

export class SseHub {
  readonly clients = new Set<SseClient>();

  open(req: IncomingMessage, res: ServerResponse, onOpen?: (c: SseClient) => void): void {
    const gzip = /\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''));
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
      ...(gzip ? { 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' } : {}),
    });
    const gz = gzip ? zlib.createGzip({ level: 5 }) : null;
    if (gz) gz.pipe(res);
    const out: NodeJS.WritableStream = gz ?? res;
    const client: SseClient = {
      send: (event, data) => {
        out.write(`event: ${event}\ndata: ${typeof data === 'string' ? data : JSON.stringify(data)}\n\n`);
        gz?.flush(zlib.constants.Z_SYNC_FLUSH);
      },
    };
    this.clients.add(client);
    const ping = setInterval(() => client.send('ping', Date.now()), 25000);
    req.on('close', () => {
      clearInterval(ping);
      this.clients.delete(client);
      gz?.end();
    });
    client.send('ready', { t: Date.now() });
    onOpen?.(client);
  }

  broadcast<K extends keyof StreamEvents>(event: K, data: StreamEvents[K]): void {
    if (!this.clients.size) return;
    const payload = JSON.stringify(data);
    for (const c of this.clients) {
      try {
        c.send(event, payload);
      } catch {
        /* client gone */
      }
    }
  }
}
