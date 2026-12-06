/**
 * SIMULATED carriers, speech and chain for `npm run phone:call -- --dry-run` and the end-to-end
 * tests. Nothing here talks to a carrier, a speech service or Hedera: a fake carrier answers the
 * REST call, then opens our media WebSocket with that carrier's exact frame format (Exotel JSON +
 * base64 PCM, Vonage binary L16 frames, Telnyx JSON + base64 μ-law), "speaks" tone bursts, and
 * echoes marks after the audio would have played. Every log line from it says SIMULATED.
 */
import type { CallEffect, CallExecutor, ExecutionResult, LoanSnapshot } from '@soft-landing/core/voice/types';
import { WebSocket } from 'ws';
import { muLawDecode, muLawEncode } from './audio/g711.js';
import { pcmFromBase64, pcmFromBuffer, pcmToBase64, pcmToBuffer } from './audio/pcm.js';
import type { ChainLike } from './run.js';
import type { Stt, Tts } from './speech/types.js';
import type { ProviderName } from './providers/types.js';

const WAD = 10n ** 18n;

// ---------------------------------------------------------------------------
// Audio
// ---------------------------------------------------------------------------

/** Deterministic PRNG so dry runs are repeatable. */
function prng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x1_0000_0000;
  };
}

/** "Speech": 300 Hz + 800 Hz at about -20 dBFS. */
export function speechTone(ms: number, rate: number): Int16Array {
  const n = Math.round((ms / 1000) * rate);
  const out = new Int16Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    out[i] = Math.round(2300 * Math.sin(2 * Math.PI * 300 * t) + 1000 * Math.sin(2 * Math.PI * 800 * t));
  }
  return out;
}

/** Line noise at about -60 dBFS. */
export function lineNoise(ms: number, rate: number, seed = 7): Int16Array {
  const r = prng(seed);
  const n = Math.round((ms / 1000) * rate);
  const out = new Int16Array(n);
  for (let i = 0; i < n; i++) out[i] = Math.round((r() - 0.5) * 60);
  return out;
}

// ---------------------------------------------------------------------------
// Speech providers (SIMULATED)
// ---------------------------------------------------------------------------

/** Returns the scripted lines in order, one per utterance, whatever the audio. */
export function scriptedStt(lines: readonly string[], delayMs = 60): Stt & { heard: string[] } {
  let i = 0;
  const heard: string[] = [];
  return {
    name: 'simulated-stt',
    heard,
    async transcribe(pcm) {
      await new Promise((r) => setTimeout(r, delayMs));
      if (!pcm.length) return '';
      const line = lines[i++] ?? '';
      heard.push(line);
      return line;
    },
  };
}

/** A tone whose length follows the text (about 55 ms a word, capped), at the requested rate. */
export function toneTts(o: { msPerWord?: number; maxMs?: number; delayMs?: number } = {}): Tts & { spoken: string[] } {
  const spoken: string[] = [];
  return {
    name: 'simulated-tts',
    spoken,
    async synthesize(text, { sampleRate, signal }) {
      await new Promise<void>((resolve, reject) => {
        const t = setTimeout(resolve, o.delayMs ?? 40);
        signal?.addEventListener('abort', () => {
          clearTimeout(t);
          reject(new Error('aborted'));
        });
      });
      spoken.push(text);
      const words = text.split(/\s+/).filter(Boolean).length;
      const ms = Math.min(o.maxMs ?? 4000, Math.max(200, words * (o.msPerWord ?? 55)));
      const n = Math.round((ms / 1000) * sampleRate);
      const pcm = new Int16Array(n);
      for (let i = 0; i < n; i++) pcm[i] = Math.round(1500 * Math.sin((2 * Math.PI * 440 * i) / sampleRate));
      return { pcm, sampleRate };
    },
  };
}

// ---------------------------------------------------------------------------
// Chain (SIMULATED)
// ---------------------------------------------------------------------------

export const SIM_AGENT = '0x00000000000000000000000000000000000a6e17' as const;

/** A judge-style loan at HF 1.03 whose rescue round has revealed a winner (consent phase). */
export function simulatedSnapshot(loanId: string, now = Date.now()): LoanSnapshot {
  return {
    loanId,
    price: 61_100n * WAD,
    hf: 103n * 10n ** 16n,
    collateral: WAD,
    debt: 47_456n * WAD,
    maxBonusBps: 1000,
    ltWad: 8n * 10n ** 17n,
    priceSimulated: true,
    crashSimulation: true,
    mandate: { perCommandTopUp: 5n * 10n ** 16n, reserveRemaining: 2n * 10n ** 17n, delegate: SIM_AGENT },
    borrower: '0x00000000000000000000000000000000000b0b00',
    sender: SIM_AGENT,
    round: { id: '5', phase: 'consent', endTime: Math.floor(now / 1000) - 20, sealedCount: 3, drandRound: 18_000_000 },
    winner: { agentName: 'Undercutter', feeBps: 210, savingsEstimate: 3_700n * WAD },
  };
}

export function simulatedChain(): ChainLike & { executed: CallEffect[] } {
  const executed: CallEffect[] = [];
  const executor: CallExecutor = {
    async execute(effect): Promise<ExecutionResult> {
      executed.push(effect);
      const txId = `0x${'51'.repeat(30)}ab12`;
      return { ok: true, txId, hashscanUrl: `https://hashscan.io/testnet/transaction/${txId}` };
    },
    async requestWalletSignature() {
      return { ok: false, reason: 'the phone cannot sign with the wallet' };
    },
  };
  return {
    agentAddress: SIM_AGENT,
    executed,
    readSnapshot: async (loanId) => simulatedSnapshot(loanId),
    delegateOf: async () => SIM_AGENT,
    executor: () => executor,
  };
}

// ---------------------------------------------------------------------------
// Carriers (SIMULATED)
// ---------------------------------------------------------------------------

export interface SimTurn {
  /** How long the caller "speaks". */
  speakMs: number;
  /** Speak while the agent is still talking (barge-in test). */
  overAgent?: boolean;
}

export interface SimCallResult {
  provider: ProviderName;
  callId: string;
  audioFramesIn: number;
  audioMsIn: number;
  marksEchoed: number;
  clears: number;
  closedBy: 'agent' | 'sim' | null;
  frameSizes: Set<number>;
  errors: string[];
}

interface Dial {
  provider: ProviderName;
  callId: string;
  wsUrl: string;
  headers: Record<string, string>;
}

/** Maps a public wss URL to the local server. */
function localUrl(publicWs: string, localPort: number): string {
  const u = new URL(publicWs);
  return `ws://127.0.0.1:${localPort}${u.pathname}${u.search}`;
}

export interface SimCarrierOptions {
  localPort: () => number;
  script: readonly SimTurn[];
  /** Playback runs this much faster than real time (marks come back sooner). Default 4. */
  speedUp?: number;
  /** Wait at most this long for the agent to answer each turn. */
  turnTimeoutMs?: number;
  log?: (line: string) => void;
}

/**
 * A fetch that plays the carriers' REST APIs and, for each call placed, dials our media socket
 * like that carrier would. Every other URL (mirror node, LLM) answers 404, so the agent falls back
 * to templates and skips history.
 */
export function simulatedCarriers(o: SimCarrierOptions) {
  const log = o.log ?? ((l: string) => console.info(l));
  const results: Promise<SimCallResult>[] = [];
  const requests: { url: string; method: string; body: string; headers: Record<string, string> }[] = [];
  let n = 0;

  const respond = (status: number, body: unknown) =>
    new Response(body === null ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

  const fetchImpl: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const method = (init?.method ?? 'GET').toUpperCase();
    const body = typeof init?.body === 'string' ? init.body : '';
    const headers = Object.fromEntries(new Headers(init?.headers).entries());
    requests.push({ url, method, body, headers });
    n += 1;
    if (/\/v1\/Accounts\/[^/]+\/Calls\/connect/.test(url)) {
      const form = new URLSearchParams(body);
      const sid = `simexotel${n}`;
      const streamUrl = form.get('StreamUrl');
      if (streamUrl) results.push(dial({ provider: 'exotel', callId: sid, wsUrl: streamUrl, headers: {} }));
      return respond(200, { Call: { Sid: sid, Status: 'in-progress' } });
    }
    if (url === 'https://api.nexmo.com/v1/calls' && method === 'POST') {
      const j = JSON.parse(body) as { ncco: { endpoint: { uri: string; authorization?: { value?: string } }[] }[] };
      const ep = j.ncco[0]!.endpoint[0]!;
      const uuid = `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
      results.push(dial({ provider: 'vonage', callId: uuid, wsUrl: ep.uri, headers: ep.authorization?.value ? { authorization: ep.authorization.value } : {} }));
      return respond(201, { uuid, status: 'started', direction: 'outbound', conversation_uuid: `CON-${uuid}` });
    }
    if (url.startsWith('https://api.nexmo.com/v1/calls/') && method === 'PUT') return new Response(null, { status: 204 });
    if (url === 'https://api.telnyx.com/v2/calls' && method === 'POST') {
      const j = JSON.parse(body) as { stream_url: string };
      const id = `v3:sim-telnyx-${n}`;
      results.push(dial({ provider: 'telnyx', callId: id, wsUrl: j.stream_url, headers: {} }));
      return respond(200, { data: { call_control_id: id, call_leg_id: 'leg', call_session_id: 'sess', is_alive: false, record_type: 'call' } });
    }
    if (/api\.telnyx\.com\/v2\/calls\/.+\/actions\/hangup/.test(url)) return respond(200, { data: { result: 'ok' } });
    return respond(404, { error: 'SIMULATED: no such endpoint in the dry run' });
  };

  function dial(d: Dial): Promise<SimCallResult> {
    return new Promise((resolve) => {
      setTimeout(() => void runCall(d).then(resolve), 50);
    });
  }

  async function runCall(d: Dial): Promise<SimCallResult> {
    const res: SimCallResult = { provider: d.provider, callId: d.callId, audioFramesIn: 0, audioMsIn: 0, marksEchoed: 0, clears: 0, closedBy: null, frameSizes: new Set(), errors: [] };
    const rate = d.provider === 'vonage' ? 16000 : 8000;
    const speed = o.speedUp ?? 4;
    const ws = new WebSocket(localUrl(d.wsUrl, o.localPort()), { headers: d.headers });
    let lastAudioAt = 0;
    let pendingMs = 0;
    let playingUntil = 0;
    let closed = false;
    const sendText = (x: unknown) => ws.readyState === ws.OPEN && ws.send(JSON.stringify(x));
    const echoMark = (name: string) => {
      const wait = Math.max(0, pendingMs / speed);
      pendingMs = 0;
      playingUntil = Date.now() + wait;
      setTimeout(() => {
        res.marksEchoed += 1;
        if (d.provider === 'exotel') sendText({ event: 'mark', sequence_number: '99', stream_sid: 'MZsim', mark: { name } });
        else if (d.provider === 'telnyx') sendText({ event: 'mark', sequence_number: '99', stream_id: 'sim-stream', mark: { name } });
        else sendText({ event: 'websocket:notify', payload: { name } });
      }, wait).unref?.();
    };

    ws.on('message', (data, isBinary) => {
      const buf = Array.isArray(data) ? Buffer.concat(data) : Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer);
      if (isBinary) {
        // Vonage: raw L16 frames.
        res.audioFramesIn += 1;
        res.frameSizes.add(buf.length);
        const ms = (buf.length / 2 / rate) * 1000;
        res.audioMsIn += ms;
        pendingMs += ms;
        lastAudioAt = Date.now();
        return;
      }
      let m: Record<string, unknown>;
      try {
        m = JSON.parse(buf.toString('utf8')) as Record<string, unknown>;
      } catch {
        res.errors.push('non-JSON text frame');
        return;
      }
      if (m['event'] === 'media') {
        const p = (m['media'] as { payload?: string } | undefined)?.payload ?? '';
        const samples = d.provider === 'telnyx' ? muLawDecode(Buffer.from(p, 'base64')).length : pcmFromBase64(p).length;
        res.audioFramesIn += 1;
        res.frameSizes.add(d.provider === 'telnyx' ? samples : samples * 2);
        const ms = (samples / rate) * 1000;
        res.audioMsIn += ms;
        pendingMs += ms;
        lastAudioAt = Date.now();
      } else if (m['event'] === 'mark') {
        echoMark(String((m['mark'] as { name?: string } | undefined)?.name ?? ''));
      } else if (m['action'] === 'notify') {
        echoMark(String((m['payload'] as { name?: string } | undefined)?.name ?? ''));
      } else if (m['event'] === 'clear' || m['action'] === 'clear') {
        res.clears += 1;
        pendingMs = 0;
        playingUntil = 0;
        if (d.provider === 'vonage') sendText({ event: 'websocket:cleared' });
      }
    });
    ws.on('close', () => {
      closed = true;
      res.closedBy ??= 'agent';
    });
    ws.on('error', (e) => res.errors.push(e.message));
    await new Promise<void>((resolve) => {
      ws.once('open', () => resolve());
      ws.once('error', () => resolve());
      ws.once('close', () => resolve());
    });
    if (ws.readyState !== ws.OPEN) {
      res.errors.push('media socket refused');
      return res;
    }
    log(`[sim ${d.provider}] SIMULATED carrier connected to the media socket`);

    // Opening frames, exactly as each carrier documents them.
    if (d.provider === 'exotel') {
      sendText({ event: 'connected' });
      sendText({
        event: 'start',
        sequence_number: '1',
        stream_sid: 'MZsim',
        start: {
          stream_sid: 'MZsim',
          call_sid: d.callId,
          account_sid: 'simaccount',
          from: '+910000000000',
          to: '08000000000',
          custom_parameters: {},
          media_format: { encoding: 'audio/x-raw', sample_rate: '8000', bit_rate: '16' },
        },
      });
    } else if (d.provider === 'vonage') {
      sendText({ event: 'websocket:connected', 'content-type': 'audio/l16;rate=16000', loan: new URL(d.wsUrl).searchParams.get('loan') ?? '' });
    } else {
      sendText({ event: 'connected', version: '1.0.0' });
      sendText({
        event: 'start',
        sequence_number: '1',
        start: { call_control_id: d.callId, from: '+15550000000', to: '+910000000000', media_format: { encoding: 'PCMU', sample_rate: 8000, channels: 1 } },
        stream_id: 'sim-stream',
      });
    }

    let seq = 2;
    let chunk = 0;
    const sendAudio = (pcm: Int16Array) => {
      // 100 ms frames for Exotel/Telnyx, 20 ms binary frames for Vonage.
      const per = d.provider === 'vonage' ? rate / 50 : rate / 10;
      for (let i = 0; i + per <= pcm.length; i += per) {
        const f = pcm.subarray(i, i + per);
        if (d.provider === 'vonage') ws.send(pcmToBuffer(f), { binary: true });
        else if (d.provider === 'exotel') sendText({ event: 'media', sequence_number: String(seq++), stream_sid: 'MZsim', media: { chunk: String(chunk++), timestamp: String(chunk * 100), payload: pcmToBase64(f) } });
        else sendText({ event: 'media', sequence_number: String(seq++), media: { track: 'inbound', chunk: String(chunk++), timestamp: String(chunk * 800), payload: muLawEncode(f).toString('base64') }, stream_id: 'sim-stream' });
      }
    };
    const quiet = () => Date.now() > playingUntil && Date.now() - lastAudioAt > 150;
    const waitFor = async (cond: () => boolean, ms: number) => {
      const end = Date.now() + ms;
      while (!cond() && Date.now() < end && !closed) await new Promise((r) => setTimeout(r, 20));
      return cond();
    };

    // Let the opening play.
    await waitFor(() => res.audioFramesIn > 0 && quiet(), o.turnTimeoutMs ?? 10_000);
    sendAudio(lineNoise(300, rate));
    for (const [i, turn] of o.script.entries()) {
      if (closed) break;
      if (!turn.overAgent) await waitFor(quiet, o.turnTimeoutMs ?? 10_000);
      else await waitFor(() => !quiet(), 3000);
      const before = res.audioFramesIn;
      sendAudio(speechTone(turn.speakMs, rate));
      sendAudio(lineNoise(800, rate, 11 + i));
      const answered = await waitFor(() => res.audioFramesIn > before, o.turnTimeoutMs ?? 10_000);
      if (!answered && !closed) res.errors.push(`no reply to turn ${i + 1}`);
    }
    await waitFor(() => closed, 6000);
    if (!closed) {
      res.closedBy = 'sim';
      if (d.provider === 'exotel') sendText({ event: 'stop', sequence_number: String(seq++), stream_sid: 'MZsim', stop: { call_sid: d.callId, account_sid: 'simaccount', reason: 'callended' } });
      if (d.provider === 'telnyx') sendText({ event: 'stop', sequence_number: String(seq++), stop: { call_control_id: d.callId }, stream_id: 'sim-stream' });
      ws.close(1000);
    }
    log(`[sim ${d.provider}] SIMULATED call over: ${res.audioFramesIn} audio frames back (${Math.round(res.audioMsIn)} ms), ${res.marksEchoed} marks, ${res.clears} clears`);
    return res;
  }

  return { fetchImpl, results, requests };
}

/** Exported for tests: decode what a carrier would play. */
export { pcmFromBuffer, muLawDecode };
