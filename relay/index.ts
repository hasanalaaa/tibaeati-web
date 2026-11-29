import { DurableObject } from 'cloudflare:workers';

/**
 * Scan relay. A browser cannot reach a network scanner (no scanner API; https pages cannot call
 * http LAN devices), so the helper on a home computer (public/helper/tibaeati-scan.mjs) keeps a
 * WebSocket open here and the app asks for scans over https. One Durable Object per pairing code;
 * scans pass through memory only and are never stored.
 *
 * Agent protocol (JSON text frames, binary frames carry the image):
 *   agent → relay  {type:'hello', scanner}
 *   relay → agent  {type:'scan', id, resolution, color}
 *   agent → relay  {type:'result', id, contentType, size}, binary chunks…, {type:'done', id}
 *   agent → relay  {type:'error', id, code}
 *   'ping' → 'pong' is answered by the runtime without waking the object.
 */

// 16 Crockford base32 characters (80 random bits), made by the helper.
const CODE = /^[0-9A-HJKMNP-TV-Z]{16}$/;
const RESOLUTIONS = new Set([150, 200, 300, 600]);
const COLORS = new Set(['RGB24', 'Grayscale8']);
const SCAN_TIMEOUT_MS = 150_000;
const MAX_BYTES = 64 * 1024 * 1024;
const AGENT = 'agent';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const token = /^Bearer (\S+)$/.exec(request.headers.get('authorization') ?? '')?.[1] ?? '';
    if (!CODE.test(token)) return json(401, { error: 'unauthorized' });
    // The code itself never reaches storage: objects are named by its hash.
    const stub = env.SCAN_RELAY.get(env.SCAN_RELAY.idFromName(await sha256Hex(token)));
    return stub.fetch(request);
  },
} satisfies ExportedHandler<Env>;

interface Pending {
  readonly id: string;
  readonly resolve: (response: Response) => void;
  readonly timer: ReturnType<typeof setTimeout>;
  contentType?: string;
  size?: number;
  chunks: Uint8Array[];
  received: number;
}

export class ScanRelay extends DurableObject<Env> {
  private pending: Pending | undefined;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  private agent(): WebSocket | undefined {
    return this.ctx.getWebSockets(AGENT)[0];
  }

  override async fetch(request: Request): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === '/relay/agent') return this.connectAgent(request);
    if (pathname === '/relay/status' && request.method === 'GET') {
      const agent = this.agent();
      const info = agent?.deserializeAttachment() as { scanner?: string | null } | null | undefined;
      return json(200, { online: agent !== undefined, scanner: info?.scanner ?? null });
    }
    if (pathname === '/relay/scan' && request.method === 'POST') return this.scan(request);
    return json(404, { error: 'notFound' });
  }

  private connectAgent(request: Request): Response {
    if (request.headers.get('upgrade') !== 'websocket') return json(426, { error: 'upgrade' });
    // One helper per code: a new connection replaces the old one (restart, sleep/wake).
    for (const old of this.ctx.getWebSockets(AGENT)) old.close(4000, 'replaced');
    this.fail('offline');
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server, [AGENT]);
    return new Response(null, { status: 101, webSocket: client });
  }

  private async scan(request: Request): Promise<Response> {
    const agent = this.agent();
    if (!agent) return json(503, { error: 'offline' });
    if (this.pending) return json(409, { error: 'busy' });
    const body = (await request.json().catch(() => ({}))) as {
      resolution?: unknown;
      color?: unknown;
    };
    const resolution =
      typeof body.resolution === 'number' && RESOLUTIONS.has(body.resolution)
        ? body.resolution
        : 300;
    const color = typeof body.color === 'string' && COLORS.has(body.color) ? body.color : 'RGB24';
    const id = crypto.randomUUID();
    return new Promise<Response>((resolve) => {
      const timer = setTimeout(() => {
        this.fail('timeout');
      }, SCAN_TIMEOUT_MS);
      this.pending = { id, resolve, timer, chunks: [], received: 0 };
      agent.send(JSON.stringify({ type: 'scan', id, resolution, color }));
    });
  }

  private finish(response: Response): void {
    const pending = this.pending;
    if (!pending) return;
    clearTimeout(pending.timer);
    this.pending = undefined;
    pending.resolve(response);
  }

  private fail(code: string): void {
    this.finish(json(code === 'timeout' ? 504 : 502, { error: code }));
  }

  override webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): void {
    const pending = this.pending;
    if (typeof message !== 'string') {
      if (!pending?.contentType) return;
      pending.received += message.byteLength;
      if (pending.received > MAX_BYTES) {
        this.fail('tooLarge');
        return;
      }
      pending.chunks.push(new Uint8Array(message));
      return;
    }
    let data: { type?: unknown; id?: unknown; [key: string]: unknown };
    try {
      data = JSON.parse(message) as typeof data;
    } catch {
      return; // Not a protocol frame; the helper only sends JSON text.
    }
    if (data.type === 'hello') {
      ws.serializeAttachment({ scanner: typeof data.scanner === 'string' ? data.scanner : null });
      return;
    }
    if (!pending || data.id !== pending.id) return;
    if (data.type === 'result') {
      pending.contentType = typeof data.contentType === 'string' ? data.contentType : 'image/jpeg';
      if (typeof data.size === 'number') pending.size = data.size;
    } else if (data.type === 'done') {
      if (!pending.contentType || (pending.size !== undefined && pending.size !== pending.received))
        this.fail('incomplete');
      else
        this.finish(
          new Response(new Blob(pending.chunks), {
            headers: { 'content-type': pending.contentType, 'cache-control': 'no-store' },
          }),
        );
    } else if (data.type === 'error') {
      this.fail(typeof data.code === 'string' ? data.code : 'scanner');
    }
  }

  override webSocketClose(ws: WebSocket, code: number): void {
    if (code !== 4000) this.fail('offline');
    ws.close();
  }

  override webSocketError(): void {
    this.fail('offline');
  }
}
