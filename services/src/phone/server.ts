/**
 * The Phone_Call_Service HTTP and WebSocket server (Requirement 27.3, 27.10, 27.11, 27.15, 27.17).
 *
 * Twilio webhooks (every one signature-checked against the public tunnel URL):
 *   POST /twiml/outbound?loan=ID   TwiML for a call we placed
 *   POST /twiml/inbound            TwiML for a call to the Twilio number (Verified_Number only)
 *   POST /twilio/status            call status callbacks
 *   POST /twilio/recording         recording-ready callbacks
 *   POST /twiml/gather             one speech turn in gather mode (trial accounts)
 *   WS   /relay                    ConversationRelay socket (signed handshake)
 * Ours:
 *   POST /trigger                  { loanId, reason } with `Authorization: Bearer PHONE_TRIGGER_SECRET`
 *   GET  /events                   Server-Sent Events: Call_Events for the cockpit
 *   GET  /calls/recent             the same events as JSON
 *   GET  /healthz                  liveness and configuration summary (no secrets)
 */
import { appendFile, mkdir } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import { timingSafeEqual } from 'node:crypto';
import { WebSocketServer, type WebSocket } from 'ws';
import type { CallLog } from './callLog.js';
import { CallSession, type SessionDeps } from './callSession.js';
import { maskPhone, normaliseE164 } from './config.js';
import { FINAL_STATUSES, type CallScheduler, type Dialer } from './dialer.js';
import { GatherCalls } from './gather.js';
import { isValidTwilioSignature, param, parseForm, type TwilioParams } from './twilioSignature.js';
import { NO_LOAN, NOT_YOUR_LINE, relayTwiml, sayAndHangUp } from './twiml.js';

export const MAX_BODY_BYTES = 64 * 1024;

export interface ServerOptions {
  /** relay: ConversationRelay WebSocket (upgraded accounts). gather: <Say>/<Gather> turns (works on trial accounts). */
  mode: 'relay' | 'gather';
  publicUrl: string;
  relayUrl: string;
  authToken: string;
  borrowerNumber: string;
  voice: string | null;
  triggerSecret: string | null;
  corsOrigin: string;
  scheduler: CallScheduler;
  dialer: Dialer;
  log: CallLog;
  /** Everything a CallSession needs except the socket and the call bookkeeping. */
  session: Omit<SessionDeps, 'send' | 'defaultLoanId' | 'onConnected' | 'onEnded'>;
  defaultLoanId(): string | null;
  health(): Record<string, unknown>;
  /** When set, every relay frame is appended (numbers masked) to <dir>/relay-<call>.jsonl for fixtures. */
  captureDir?: string | null;
  logLine?: (line: string) => void;
  /**
   * Twilio trial: webhooks may arrive unsigned (docs/phone-addendum.md). A request without a valid
   * signature is then accepted only when it names a call we know: outbound TwiML for the CallSid
   * we just placed to the borrower, or a gather turn for a live call. Inbound always needs a signature.
   */
  trial?: boolean;
  /** Say/Gather language (en-IN on an Indian trial). */
  language?: string;
  /** False when another carrier is in use: every Twilio route answers 404. Default true. */
  twilioEnabled?: boolean;
  /** Routes and WebSocket upgrades of the other carriers (providers/routes.ts). */
  extra?: ExtraRoutes;
}

export interface ExtraRoutes {
  /** Handles the request and returns true, or returns false to fall through. */
  http(req: IncomingMessage, res: ServerResponse, path: string): Promise<boolean>;
  /** Takes over the upgrade and returns true, or returns false to fall through. */
  upgrade(req: IncomingMessage, socket: import('node:stream').Duplex, head: Buffer): boolean;
  close(): Promise<void>;
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('body_too_large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function send(res: ServerResponse, status: number, body: string, type = 'application/json'): void {
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  res.end(body);
}

const xml = (res: ServerResponse, body: string) => send(res, 200, body, 'text/xml; charset=utf-8');
const json = (res: ServerResponse, status: number, data: unknown) => send(res, status, JSON.stringify(data));

function bearerOk(header: string | undefined, secret: string | null): boolean {
  if (!secret || !header?.startsWith('Bearer ')) return false;
  const a = Buffer.from(header.slice(7));
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Masks anything that looks like a phone number in a captured frame. */
export function maskFrame(text: string): string {
  return text.replace(/\+\d{6,15}/g, (m) => `+${'0'.repeat(m.length - 5)}${m.slice(-4)}`);
}

export interface PhoneServer {
  server: Server;
  close(): Promise<void>;
}

export function createPhoneServer(o: ServerOptions): PhoneServer {
  const logLine = o.logLine ?? ((l: string) => console.info(l));
  const sockets = new Set<WebSocket>();
  const sseClients = new Set<ServerResponse>();
  const seenSessions = new Set<string>();

  const signedUrl = (req: IncomingMessage) => `${o.publicUrl}${req.url ?? '/'}`;
  const gather =
    o.mode === 'gather'
      ? new GatherCalls({
          publicUrl: o.publicUrl,
          voice: o.voice,
          ...(o.language ? { language: o.language } : {}),
          session: {
            ...o.session,
            defaultLoanId: () => o.scheduler.lastLoanId ?? o.defaultLoanId(),
            onConnected: ({ callSid, loanId }) => {
              seenSessions.add(callSid);
              o.scheduler.connected(callSid, loanId);
            },
            onEnded: ({ callSid }) => o.scheduler.ended(callSid || null),
          },
          autoLand: async (loanId) => {
            const s = await o.session.readSnapshot(loanId);
            if (s.round?.phase !== 'consent' || !s.winner) return null;
            const w = s.winner;
            logLine(`[phone] land-it order: accepting round ${s.round.id} for loan ${loanId} (${w.agentName}, ${w.feeBps} bps)`);
            const r = await o.session
              .executor(loanId)
              .execute({ type: 'execute', intent: { type: 'land_it' } as never, amountWei: null });
            if (!r.ok) {
              logLine(`[phone] land-it attempt failed: ${r.reason}`);
              return null;
            }
            logLine(`[phone] land-it SETTLED ${r.hashscanUrl ?? r.txId}`);
            const fee = (w.feeBps / 100).toFixed(2);
            return `Landed. ${w.agentName} rescued your loan for a fee of ${fee} percent. Your loan is safe and you kept your Bitcoin. The receipt is on Hedera.`;
          },
        })
      : null;

  async function twilioPost(req: IncomingMessage, res: ServerResponse, unsignedOk?: (p: TwilioParams) => boolean): Promise<TwilioParams | null> {
    if (req.method !== 'POST') {
      send(res, 405, '{"error":"method_not_allowed"}');
      return null;
    }
    let body: string;
    try {
      body = await readBody(req);
    } catch {
      send(res, 413, '{"error":"body_too_large"}');
      return null;
    }
    const params = parseForm(body);
    const sig = req.headers['x-twilio-signature'];
    if (!isValidTwilioSignature(o.authToken, typeof sig === 'string' ? sig : null, signedUrl(req), params)) {
      if (o.trial && unsignedOk?.(params)) {
        logLine(`[phone] trial: accepted an unsigned ${req.url?.split('?')[0]} for a known call`);
        return params;
      }
      logLine(`[phone] rejected unsigned or wrongly signed request to ${req.url?.split('?')[0]}`);
      send(res, 403, '{"error":"invalid_signature"}');
      return null;
    }
    return params;
  }

  function queryOf(req: IncomingMessage): URLSearchParams {
    return new URL(req.url ?? '/', 'http://local').searchParams;
  }

  function loanFromQuery(req: IncomingMessage): string | null {
    const v = queryOf(req).get('loan');
    return v && /^\d{1,18}$/.test(v) ? v : null;
  }

  async function route(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const path = (req.url ?? '/').split('?')[0] ?? '/';

    if (path === '/healthz' && req.method === 'GET') return json(res, 200, { ok: true, ...o.health() });

    if (o.extra && (await o.extra.http(req, res, path))) return;
    if (o.twilioEnabled === false && (path.startsWith('/twiml/') || path.startsWith('/twilio/'))) return json(res, 404, { error: 'not_found' });

    // Unsigned trial webhooks must name the borrower's number or a call this process is running.
    const isBorrower = (p: TwilioParams, k: 'To' | 'From') => normaliseE164(param(p, k)) === o.borrowerNumber;
    const knownCall = (p: TwilioParams) => {
      const sid = param(p, 'CallSid');
      return Boolean(sid && (gather?.has(sid) || seenSessions.has(sid)));
    };

    if (path === '/twiml/outbound') {
      const params = await twilioPost(req, res, (p) => isBorrower(p, 'To') && param(p, 'CallSid') !== null && param(p, 'CallSid') === o.scheduler.activeCallSid());
      if (!params) return;
      const loanId = loanFromQuery(req);
      if (!loanId) return xml(res, sayAndHangUp(NO_LOAN));
      if (gather) return xml(res, await gather.start(param(params, 'CallSid') ?? 'unknown-call', loanId, 'outbound', param(params, 'From') ?? '', param(params, 'To') ?? ''));
      return xml(res, relayTwiml({ relayUrl: o.relayUrl, loanId, direction: 'outbound', voice: o.voice }));
    }

    if (path === '/twiml/inbound') {
      // From is only a form field, so an unsigned inbound call is never trusted.
      const params = await twilioPost(req, res);
      if (!params) return;
      const from = normaliseE164(param(params, 'From'));
      if (from !== o.borrowerNumber) {
        logLine(`[phone] inbound call from ${maskPhone(from)} refused: not the Verified_Number`);
        return xml(res, sayAndHangUp(NOT_YOUR_LINE));
      }
      const loanId = o.scheduler.lastLoanId ?? o.defaultLoanId();
      if (!loanId) return xml(res, sayAndHangUp(NO_LOAN));
      if (gather) return xml(res, await gather.start(param(params, 'CallSid') ?? 'unknown-call', loanId, 'inbound', from, param(params, 'To') ?? ''));
      return xml(res, relayTwiml({ relayUrl: o.relayUrl, loanId, direction: 'inbound', voice: o.voice }));
    }

    if (path === '/twiml/gather') {
      const params = await twilioPost(req, res, knownCall);
      if (!params) return;
      if (!gather) return xml(res, sayAndHangUp('This line is not in gather mode. Goodbye.'));
      const twiml = await gather.turn(param(params, 'CallSid') ?? '', param(params, 'SpeechResult'));
      return xml(res, twiml ?? sayAndHangUp('This call has ended. Goodbye.'));
    }

    if (path === '/twilio/status') {
      const params = await twilioPost(req, res, knownCall);
      if (!params) return;
      const callSid = param(params, 'CallSid');
      const status = param(params, 'CallStatus') ?? '';
      const loanId = loanFromQuery(req);
      const dir = queryOf(req).get('dir') === 'inbound' ? 'inbound' : 'outbound';
      if (callSid && loanId) {
        if (status === 'ringing') o.log.emit({ callId: callSid, loanId, dir, event: 'ringing', text: "The borrower's phone is ringing." });
        if (FINAL_STATUSES.has(status) && !seenSessions.has(callSid)) {
          o.log.emit({ callId: callSid, loanId, dir, event: 'ended', text: `Call ${status === 'completed' ? 'ended' : `not connected (${status})`}.` });
        }
      }
      if (FINAL_STATUSES.has(status)) {
        o.scheduler.ended(callSid);
        if (callSid) gather?.end(callSid);
      }
      return send(res, 204, '');
    }

    if (path === '/twilio/recording') {
      const params = await twilioPost(req, res);
      if (!params) return;
      const callSid = param(params, 'CallSid');
      const recordingSid = param(params, 'RecordingSid');
      const duration = param(params, 'RecordingDuration');
      const loanId = loanFromQuery(req);
      const dir = queryOf(req).get('dir') === 'inbound' ? 'inbound' : 'outbound';
      if (callSid && loanId && recordingSid && param(params, 'RecordingStatus') !== 'failed') {
        o.log.emit({
          callId: callSid,
          loanId,
          dir,
          event: 'recording',
          text: `Recorded with Twilio call recording${duration && /^\d+$/.test(duration) ? `, ${duration} seconds` : ''}. The recording is in the Twilio Console under Monitor, Call recordings.`,
          txId: recordingSid,
        });
      }
      return send(res, 204, '');
    }

    if (path === '/trigger') {
      if (req.method !== 'POST') return json(res, 405, { error: 'method_not_allowed' });
      if (!o.triggerSecret) return json(res, 503, { error: 'trigger_disabled', message: 'Set PHONE_TRIGGER_SECRET to enable /trigger.' });
      if (!bearerOk(req.headers.authorization, o.triggerSecret)) return json(res, 401, { error: 'unauthorised' });
      let body: unknown;
      try {
        body = JSON.parse(await readBody(req));
      } catch {
        return json(res, 400, { error: 'invalid_request' });
      }
      const loanId = (body as { loanId?: unknown })?.loanId;
      const reason = (body as { reason?: unknown })?.reason;
      if (typeof loanId !== 'string' || !/^\d{1,18}$/.test(loanId)) return json(res, 400, { error: 'invalid_request' });
      const r = await o.scheduler.request({ loanId, roundId: null, reason: reason === 'manual' ? 'manual' : 'crash' });
      return json(res, r.status === 'failed' ? 502 : 202, r);
    }

    if (path === '/events' && req.method === 'GET') {
      res.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-store',
        connection: 'keep-alive',
        'access-control-allow-origin': o.corsOrigin,
        'x-accel-buffering': 'no',
      });
      res.write(': soft landing call events\n\n');
      for (const e of o.log.history()) res.write(`data: ${JSON.stringify(e)}\n\n`);
      const off = o.log.subscribe((e) => res.write(`data: ${JSON.stringify(e)}\n\n`));
      const beat = setInterval(() => res.write(': ping\n\n'), 15_000);
      sseClients.add(res);
      req.on('close', () => {
        off();
        clearInterval(beat);
        sseClients.delete(res);
      });
      return;
    }

    if (path === '/calls/recent' && req.method === 'GET') {
      res.setHeader('access-control-allow-origin', o.corsOrigin);
      return json(res, 200, { events: o.log.history() });
    }

    return json(res, 404, { error: 'not_found' });
  }

  const server = createServer((req, res) => {
    route(req, res).catch((err: unknown) => {
      logLine(`[phone] ${req.url?.split('?')[0]} failed: ${err instanceof Error ? err.message : String(err)}`);
      if (!res.headersSent) json(res, 500, { error: 'internal_error' });
      else res.end();
    });
  });

  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_BODY_BYTES });

  server.on('upgrade', (req, socket, head) => {
    if (o.extra?.upgrade(req, socket, head)) return;
    const path = (req.url ?? '/').split('?')[0];
    const sig = req.headers['x-twilio-signature'];
    const url = `${o.publicUrl.replace(/^https:/, 'wss:')}${req.url ?? '/'}`;
    if (path !== '/relay' || !isValidTwilioSignature(o.authToken, typeof sig === 'string' ? sig : null, url)) {
      logLine(`[phone] refused WebSocket ${path}: ${path === '/relay' ? 'invalid signature' : 'unknown path'}`);
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => onRelay(ws));
  });

  function onRelay(ws: WebSocket): void {
    sockets.add(ws);
    let captureFile: string | null = null;
    const session = new CallSession({
      ...o.session,
      send: (m) => {
        if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(m));
      },
      defaultLoanId: () => o.scheduler.lastLoanId ?? o.defaultLoanId(),
      onConnected: ({ callSid, loanId, direction }) => {
        seenSessions.add(callSid);
        o.scheduler.connected(callSid, loanId);
        if (o.captureDir) captureFile = join(o.captureDir, `relay-${callSid.slice(-8)}.jsonl`);
        if (direction === 'inbound') {
          o.dialer.startRecording(callSid, loanId).catch((err: unknown) => logLine(`[phone] could not start recording: ${err instanceof Error ? err.message : String(err)}`));
        }
      },
      onEnded: ({ callSid }) => o.scheduler.ended(callSid || null),
    });
    ws.on('message', (data) => {
      const text = Array.isArray(data) ? Buffer.concat(data).toString('utf8') : data.toString();
      void session.handle(text).then(async () => {
        if (o.captureDir && captureFile) {
          await mkdir(o.captureDir, { recursive: true }).catch(() => {});
          await appendFile(captureFile, `${maskFrame(text)}\n`).catch(() => {});
        }
      });
    });
    ws.on('close', () => {
      sockets.delete(ws);
      session.close();
    });
    ws.on('error', () => ws.close());
  }

  return {
    server,
    async close() {
      for (const ws of sockets) ws.terminate();
      for (const r of sseClients) r.end();
      wss.close();
      await o.extra?.close();
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
