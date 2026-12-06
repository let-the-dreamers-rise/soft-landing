/**
 * The streaming voice loop, shared by every carrier that sends us call audio over a WebSocket
 * (Exotel AgentStream, Vonage, Telnyx):
 *
 *   carrier frames -> MediaAdapter -> PCM -> VAD (endpointing) -> STT -> CallSession (the same
 *   Intent_Parser, read-back, confirm, Mandate_Guard and Claude phrasing as the Twilio paths)
 *   -> reply text -> TTS -> resample -> MediaAdapter -> carrier frames
 *
 * Barge-in: when the VAD hears the borrower start talking while our audio is still playing (we
 * sent it and its mark has not come back), we drop the queued audio with the carrier's clear
 * command, abort the TTS in flight and drop the replies not yet spoken.
 *
 * Latency: each turn logs endpointing, STT, think (loan read + reply), TTS and the total from the
 * end of the borrower's speech to our first audio frame. The target is under 1.5 s.
 */
import { randomUUID } from 'node:crypto';
import { resample } from '../audio/pcm.js';
import { Vad, type VadOptions } from '../audio/vad.js';
import { CallSession, type SessionDeps } from '../callSession.js';
import { maskPhone } from '../config.js';
import { digitsToUtterance } from '../dtmf.js';
import { speakable } from '../phoneTurn.js';
import type { RelayOut } from '../relayProtocol.js';
import type { Stt, Tts } from '../speech/types.js';
import type { TranscriptStore } from '../transcript.js';
import type { MediaAdapter, MediaEvent, OutFrame, ProviderName } from '../providers/types.js';

export const TARGET_TURN_MS = 1500;
/** Endpointing silence. Shorter cuts people off mid-sentence; longer adds dead air to every turn. */
export const DEFAULT_END_SILENCE_MS = 550;

export interface VoiceLoopDeps {
  provider: ProviderName;
  adapter: MediaAdapter;
  send(frame: OutFrame): void;
  /** Ends the call: close the socket (and hang up through the carrier's REST API). */
  hangup(reason: string): void;
  stt: Stt;
  tts: Tts;
  /** CallSession dependencies except the relay sender. */
  session: Omit<SessionDeps, 'send'>;
  /** Values from our own media URL or headers: loan, call ref. */
  urlParams: Record<string, string>;
  /** The borrower's number (for the masked "connected" line only). */
  borrower: string;
  /** Call id the REST side returned, when the socket cannot tell us. */
  callIdHint?: string | null;
  transcripts?: TranscriptStore;
  log?: (line: string) => void;
  now?: () => number;
  vad?: Partial<Omit<VadOptions, 'sampleRate'>>;
  onStart?(info: { callId: string; loanId: string | null }): void;
  onStop?(info: { callId: string | null; reason: string }): void;
}

interface Turn {
  n: number;
  speechEndAt: number;
  endpointMs: number;
  sttMs: number;
  promptAt: number;
  firstTextAt: number | null;
  heard: string;
}

export class VoiceLoop {
  private readonly now: () => number;
  private readonly log: (line: string) => void;
  private vad: Vad | null = null;
  private session: CallSession | null = null;
  private callId: string | null = null;
  private loanId: string | null = null;
  private rate = 8000;
  private stopped = false;

  // Speaking
  private readonly speechQueue: string[] = [];
  private speaking = false;
  private ttsAbort: AbortController | null = null;
  private readonly marks = new Set<string>();
  private markSeq = 0;
  private playUntil = 0;
  private generation = 0;
  private hangupAfterSpeech: string | null = null;

  // Listening
  private sttChain: Promise<void> = Promise.resolve();
  private turnSeq = 0;
  private turn: Turn | null = null;
  private firstReplyPending = true;
  private startedAt = 0;

  constructor(private readonly d: VoiceLoopDeps) {
    this.now = d.now ?? Date.now;
    this.log = d.log ?? ((l) => console.info(l));
  }

  /** True while our audio is queued or playing at the carrier. */
  get playing(): boolean {
    return this.speaking || this.marks.size > 0 || this.now() < this.playUntil;
  }

  /** Handles one socket message. */
  receive(data: Buffer | string, isBinary: boolean): Promise<void> {
    let events: MediaEvent[];
    try {
      events = this.d.adapter.receive(data, isBinary);
    } catch {
      return Promise.resolve();
    }
    return Promise.all(events.map((e) => this.onEvent(e))).then(() => undefined);
  }

  /** The socket closed. */
  close(reason = 'socket closed'): void {
    if (this.stopped) return;
    this.stopped = true;
    this.ttsAbort?.abort();
    this.session?.close();
    this.d.onStop?.({ callId: this.callId, reason });
    if (this.callId) this.d.transcripts?.end(this.callId);
  }

  /** Resolves when queued STT and speech work is done. For tests. */
  async idle(): Promise<void> {
    for (let i = 0; i < 200; i++) {
      await this.sttChain;
      await this.session?.idle();
      if (!this.speaking && this.speechQueue.length === 0) {
        await new Promise((r) => setImmediate(r));
        if (!this.speaking && this.speechQueue.length === 0) return;
      }
      await new Promise((r) => setTimeout(r, 5));
    }
  }

  private async onEvent(e: MediaEvent): Promise<void> {
    switch (e.type) {
      case 'start':
        return this.onStart(e);
      case 'audio':
        return this.onAudio(e.pcm);
      case 'dtmf': {
        const words = digitsToUtterance(e.digit, false);
        if (words) this.prompt(words, null);
        return;
      }
      case 'mark':
        this.marks.delete(e.name);
        if (!this.playing) this.vad?.setPlayback(false);
        if (this.hangupAfterSpeech && !this.playing && this.speechQueue.length === 0) this.finish(this.hangupAfterSpeech);
        return;
      case 'cleared':
        this.marks.clear();
        return;
      case 'stop':
        return this.close(`carrier stop: ${e.reason}`);
      case 'error':
        this.log(`[${this.d.provider}] stream error: ${e.message}`);
        return;
    }
  }

  private async onStart(e: Extract<MediaEvent, { type: 'start' }>): Promise<void> {
    if (this.session) return; // a reconnect re-sends start; keep the conversation
    this.rate = e.sampleRate || this.d.adapter.sampleRate || 8000;
    this.vad = new Vad({ sampleRate: this.rate, endSilenceMs: DEFAULT_END_SILENCE_MS, ...this.d.vad });
    const params = { ...e.params, ...this.d.urlParams };
    this.callId = (this.d.callIdHint || e.callId || params['ref'] || randomUUID()).replace(/[^A-Za-z0-9_:-]/g, '').slice(0, 64);
    const loan = params['loan'] ?? params['loanId'] ?? null;
    this.loanId = loan && /^\d{1,18}$/.test(loan) ? loan : null;
    this.startedAt = this.now();
    this.d.transcripts?.meta(this.callId, {
      provider: this.d.provider,
      mode: 'stream',
      loanId: this.loanId,
      borrower: maskPhone(this.d.borrower),
      stt: this.d.stt.name,
      tts: this.d.tts.name,
    });
    this.log(`[${this.d.provider}] media stream started: call ${this.callId.slice(-8)}, ${this.rate} Hz, loan ${this.loanId ?? 'default'}`);
    this.d.onStart?.({ callId: this.callId, loanId: this.loanId });
    this.session = new CallSession({ ...this.d.session, speakTxLink: true, send: (m) => this.onSessionOut(m) });
    this.turn = null;
    this.firstReplyPending = true;
    await this.session.handle(
      JSON.stringify({
        type: 'setup',
        callSid: this.callId,
        from: '',
        to: this.d.borrower,
        direction: 'outbound',
        customParameters: { ...(this.loanId ? { loanId: this.loanId } : {}), direction: 'outbound' },
      }),
    );
  }

  private onAudio(pcm: Int16Array): void {
    if (!this.vad || this.stopped) return;
    for (const ev of this.vad.push(pcm)) {
      if (ev.type === 'speech_start') {
        if (this.playing) this.bargeIn();
      } else {
        const endpointMs = this.d.vad?.endSilenceMs ?? DEFAULT_END_SILENCE_MS;
        const audio = ev.audio;
        const speechEndAt = this.now();
        this.sttChain = this.sttChain.then(() => this.transcribe(audio, speechEndAt, endpointMs));
      }
    }
  }

  private async transcribe(audio: Int16Array, speechEndAt: number, endpointMs: number): Promise<void> {
    if (this.stopped) return;
    let text = '';
    const t0 = this.now();
    try {
      text = (await this.d.stt.transcribe(audio, this.rate)).trim();
    } catch (err) {
      this.log(`[${this.d.provider}] speech-to-text failed: ${err instanceof Error ? err.message : String(err)}`);
      return;
    }
    const sttMs = this.now() - t0;
    if (!text || /^[\W_]+$/.test(text)) return;
    this.prompt(text, { speechEndAt, endpointMs, sttMs });
  }

  private prompt(text: string, timing: { speechEndAt: number; endpointMs: number; sttMs: number } | null): void {
    if (!this.session || this.stopped) return;
    const now = this.now();
    this.turnSeq += 1;
    this.turn = {
      n: this.turnSeq,
      speechEndAt: timing?.speechEndAt ?? now,
      endpointMs: timing?.endpointMs ?? 0,
      sttMs: timing?.sttMs ?? 0,
      promptAt: now,
      firstTextAt: null,
      heard: text,
    };
    void this.session.handle(JSON.stringify({ type: 'prompt', voicePrompt: text, last: true }));
  }

  private onSessionOut(m: RelayOut): void {
    if (m.type === 'end') {
      this.hangupAfterSpeech = 'agent ended the call';
      if (!this.playing && this.speechQueue.length === 0) this.finish(this.hangupAfterSpeech);
      return;
    }
    if (this.turn && this.turn.firstTextAt === null) this.turn.firstTextAt = this.now();
    this.speechQueue.push(m.token);
    void this.pump();
  }

  private async pump(): Promise<void> {
    if (this.speaking) return;
    this.speaking = true;
    try {
      while (this.speechQueue.length && !this.stopped) {
        const text = this.speechQueue.shift()!;
        const gen = this.generation;
        const abort = new AbortController();
        this.ttsAbort = abort;
        const t0 = this.now();
        let pcm: Int16Array;
        try {
          const r = await this.d.tts.synthesize(speakable(text), { sampleRate: this.rate, signal: abort.signal });
          pcm = r.sampleRate === this.rate ? r.pcm : resample(r.pcm, r.sampleRate, this.rate);
        } catch (err) {
          if (!abort.signal.aborted) this.log(`[${this.d.provider}] text-to-speech failed: ${err instanceof Error ? err.message : String(err)}`);
          continue;
        } finally {
          if (this.ttsAbort === abort) this.ttsAbort = null;
        }
        if (gen !== this.generation || this.stopped) continue; // barged in while synthesizing
        const frames = this.d.adapter.audio(pcm);
        const sentAt = this.now();
        for (const f of frames) this.d.send(f);
        const name = `say-${++this.markSeq}`;
        this.marks.add(name);
        for (const f of this.d.adapter.mark(name)) this.d.send(f);
        const ms = (pcm.length / this.rate) * 1000;
        this.playUntil = Math.max(this.playUntil, sentAt) + ms;
        this.vad?.setPlayback(true);
        // If a carrier never echoes the mark, still let the VAD out of playback mode.
        setTimeout(() => {
          this.marks.delete(name);
          if (!this.playing) this.vad?.setPlayback(false);
          if (this.hangupAfterSpeech && !this.playing && this.speechQueue.length === 0) this.finish(this.hangupAfterSpeech);
        }, ms + 1500).unref?.();
        this.recordLatency(t0, sentAt);
      }
    } finally {
      this.speaking = false;
    }
    if (this.hangupAfterSpeech && !this.playing && this.speechQueue.length === 0) this.finish(this.hangupAfterSpeech);
  }

  private recordLatency(ttsStart: number, firstAudioAt: number): void {
    if (this.firstReplyPending && !this.turn) {
      this.firstReplyPending = false;
      this.log(`[latency] opening: first audio ${firstAudioAt - this.startedAt} ms after the stream started`);
      return;
    }
    const t = this.turn;
    if (!t || t.firstTextAt === null) return;
    this.turn = null;
    const l = {
      turn: t.n,
      endpointMs: t.endpointMs,
      sttMs: t.sttMs,
      thinkMs: t.firstTextAt - t.promptAt,
      ttsMs: firstAudioAt - Math.max(ttsStart, t.firstTextAt),
      totalMs: firstAudioAt - t.speechEndAt,
      heard: t.heard.slice(0, 120),
    };
    this.log(
      `[latency] turn ${l.turn}: stt ${l.sttMs} ms, think ${l.thinkMs} ms, tts ${l.ttsMs} ms, total ${l.totalMs} ms ${l.totalMs < TARGET_TURN_MS ? '(under' : '(OVER'} the ${TARGET_TURN_MS} ms target; +${l.endpointMs} ms endpointing)`,
    );
    if (this.callId) this.d.transcripts?.latency(this.callId, l);
  }

  private bargeIn(): void {
    this.generation += 1;
    this.ttsAbort?.abort();
    this.speechQueue.length = 0;
    for (const f of this.d.adapter.clear()) this.d.send(f);
    this.marks.clear();
    this.playUntil = 0;
    this.vad?.setPlayback(false);
    this.log(`[${this.d.provider}] barge-in: the borrower spoke, playback cleared`);
    if (this.callId) this.d.transcripts?.bargeIn(this.callId);
  }

  private finish(reason: string): void {
    if (this.stopped) return;
    this.hangupAfterSpeech = null;
    this.d.hangup(reason);
    this.close(reason);
  }
}
