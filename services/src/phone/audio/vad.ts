/**
 * Energy-based voice activity detector with endpointing for the phone voice agent.
 *
 * Audio is cut into fixed frames (default 20 ms). A frame counts as speech when its RMS level is
 * above both an absolute floor (`minSpeechDbfs`) and the adaptive noise floor plus `marginDb`;
 * while the agent is playing audio an extra {@link PLAYBACK_EXTRA_DB} is required so that line
 * echo does not trigger, but a caller talking over the agent (barge-in) still does.
 *
 * Event timeline for one utterance:
 * - `speech_start` is emitted once `startMs` of speech frames have accumulated in a run, and is
 *   stamped with the time the run began (so it is reported `startMs` late).
 * - `speech_end` is emitted after `endSilenceMs` of continuous non-speech (stamped with the time
 *   speech actually stopped, so it is reported `endSilenceMs` late), or when the utterance
 *   reaches `maxUtteranceMs` (stamped with the current time, reason `max_length`).
 * - If an utterance ends with less than `minSpeechMs` of speech frames in total, NO `speech_end`
 *   is emitted: the earlier `speech_start` must be treated as tentative (for example, pause
 *   playback on start, but only act on a `speech_end`). `speaking` returns to false either way.
 *
 * All times are stream time in ms since the first pushed sample, computed from sample counts, so
 * results do not depend on how the stream is chunked and the detector is fully deterministic.
 */
import { rmsDbfs, concatPcm } from './pcm.js';

/** Options for {@link Vad}. All durations are in milliseconds. */
export interface VadOptions {
  sampleRate: number;
  frameMs?: number; // default 20
  startMs?: number; // speech must last this long to count as started, default 120
  endSilenceMs?: number; // silence that ends an utterance (endpointing), default 600
  minSpeechMs?: number; // shorter utterances are dropped as noise, default 250
  maxUtteranceMs?: number; // force an end, default 15000
  preRollMs?: number; // audio kept from before speech start, default 200
  marginDb?: number; // speech = frame energy above noise floor + margin, default 12
  minSpeechDbfs?: number; // absolute floor, frames quieter than this are never speech, default -45
}

/** Events produced by {@link Vad.push}. */
export type VadEvent =
  | { type: 'speech_start'; atMs: number }
  | {
      type: 'speech_end';
      atMs: number;
      /** Pre-roll + utterance, with trailing silence trimmed to at most {@link TRAILING_KEEP_MS}. */
      audio: Int16Array;
      /** Speech span: `atMs` of this end minus `atMs` of the matching start (no pre-roll). */
      durationMs: number;
      reason: 'silence' | 'max_length';
    };

/** Extra margin required while the agent's own audio is playing (echo guard). */
export const PLAYBACK_EXTRA_DB = 8;
/** Trailing silence kept at the end of `speech_end.audio`. */
export const TRAILING_KEEP_MS = 100;
/** Starting noise floor estimate. */
const INITIAL_FLOOR_DBFS = -60;
/** Non-speech gap tolerated inside a not-yet-confirmed speech run. */
const PENDING_GAP_MS = 40;
/** Noise floor time constants: falls quickly to quieter frames, rises slowly. */
const FLOOR_DOWN_TAU_MS = 100;
const FLOOR_UP_TAU_MS = 3000;

type State = 'idle' | 'pending' | 'speaking';

/** Energy VAD with endpointing; see the module comment for the event contract. */
export class Vad {
  private readonly frameSamples: number;
  private readonly frameDurMs: number;
  private readonly startFrames: number;
  private readonly endSilenceFrames: number;
  private readonly minSpeechFrames: number;
  private readonly maxFrames: number;
  private readonly preRollFrames: number;
  private readonly pendingGapFrames: number;
  private readonly trailFrames: number;
  private readonly marginDb: number;
  private readonly minSpeechDbfs: number;
  private readonly alphaDown: number;
  private readonly alphaUp: number;

  /** Partial frame carried between `push` calls. */
  private readonly partial: Int16Array;
  private partialLen = 0;
  /** Frames processed so far (the stream clock). */
  private frameIndex = 0;
  private floor = INITIAL_FLOOR_DBFS;
  private playback = false;

  private state: State = 'idle';
  /** Most recent idle frames, oldest first, at most `preRollFrames`. */
  private preRoll: Int16Array[] = [];
  /** Pre-roll captured when the current run began. */
  private runPreRoll: Int16Array[] = [];
  /** Frames of the current run, from its first speech frame. */
  private runFrames: Int16Array[] = [];
  private runStartFrame = 0;
  private speechFrames = 0;
  /** Index in `runFrames` of the last speech frame. */
  private lastSpeech = 0;
  /** Consecutive non-speech frames at the end of the run. */
  private silenceRun = 0;

  constructor(opts: VadOptions) {
    const rate = opts.sampleRate;
    if (!(rate > 0) || !Number.isFinite(rate)) throw new Error(`Vad: invalid sampleRate ${rate}`);
    const frameMs = opts.frameMs ?? 20;
    this.frameSamples = Math.max(1, Math.round((rate * frameMs) / 1000));
    this.frameDurMs = (this.frameSamples * 1000) / rate;
    const frames = (ms: number) => Math.max(1, Math.ceil(ms / this.frameDurMs - 1e-9));
    this.startFrames = frames(opts.startMs ?? 120);
    this.endSilenceFrames = frames(opts.endSilenceMs ?? 600);
    this.minSpeechFrames = frames(opts.minSpeechMs ?? 250);
    this.maxFrames = frames(opts.maxUtteranceMs ?? 15000);
    this.preRollFrames = Math.max(0, Math.round((opts.preRollMs ?? 200) / this.frameDurMs));
    this.pendingGapFrames = Math.max(1, Math.round(PENDING_GAP_MS / this.frameDurMs));
    this.trailFrames = Math.floor(TRAILING_KEEP_MS / this.frameDurMs);
    this.marginDb = opts.marginDb ?? 12;
    this.minSpeechDbfs = opts.minSpeechDbfs ?? -45;
    this.alphaDown = 1 - Math.exp(-this.frameDurMs / FLOOR_DOWN_TAU_MS);
    this.alphaUp = 1 - Math.exp(-this.frameDurMs / FLOOR_UP_TAU_MS);
    this.partial = new Int16Array(this.frameSamples);
  }

  /** True between an emitted `speech_start` and the end of that utterance. */
  get speaking(): boolean {
    return this.state === 'speaking';
  }

  /** Current noise floor estimate in dBFS. */
  get noiseFloorDbfs(): number {
    return this.floor;
  }

  /**
   * Feed samples of any length. Returns the events completed by this chunk, in stream order.
   */
  push(pcm: Int16Array): VadEvent[] {
    const events: VadEvent[] = [];
    let off = 0;
    while (off < pcm.length) {
      const take = Math.min(this.frameSamples - this.partialLen, pcm.length - off);
      this.partial.set(pcm.subarray(off, off + take), this.partialLen);
      this.partialLen += take;
      off += take;
      if (this.partialLen === this.frameSamples) {
        this.processFrame(this.partial.slice(), events);
        this.partialLen = 0;
      }
    }
    return events;
  }

  /**
   * Mark whether the agent is currently playing audio. While active, frames need
   * {@link PLAYBACK_EXTRA_DB} more energy to count as speech and the noise floor does not rise
   * (echo is not ambient noise).
   */
  setPlayback(active: boolean): void {
    this.playback = active;
  }

  /** Drop the current utterance and pre-roll without emitting anything; keeps the noise floor and clock. */
  reset(): void {
    this.toIdle();
    this.preRoll = [];
  }

  private processFrame(frame: Int16Array, events: VadEvent[]): void {
    const idx = this.frameIndex++;
    const db = rmsDbfs(frame);
    const threshold =
      Math.max(this.minSpeechDbfs, this.floor + this.marginDb) + (this.playback ? PLAYBACK_EXTRA_DB : 0);
    const isSpeech = db > threshold;
    if (!isSpeech) this.updateFloor(db);

    switch (this.state) {
      case 'idle':
        if (isSpeech) {
          this.state = 'pending';
          this.runPreRoll = this.preRoll;
          this.preRoll = [];
          this.runFrames = [frame];
          this.runStartFrame = idx;
          this.speechFrames = 1;
          this.lastSpeech = 0;
          this.silenceRun = 0;
          this.maybeConfirm(events);
        } else {
          this.pushPreRoll(frame);
        }
        return;

      case 'pending':
        this.addRunFrame(frame, isSpeech);
        if (isSpeech) {
          this.maybeConfirm(events);
        } else if (this.silenceRun > this.pendingGapFrames) {
          // Too short to be speech: the run becomes ordinary pre-roll history.
          const history = [...this.runPreRoll, ...this.runFrames];
          this.toIdle();
          for (const f of history) this.pushPreRoll(f);
        }
        return;

      case 'speaking':
        this.addRunFrame(frame, isSpeech);
        if (this.silenceRun >= this.endSilenceFrames) this.finish('silence', events);
        else if (this.runFrames.length >= this.maxFrames) this.finish('max_length', events);
        return;
    }
  }

  private addRunFrame(frame: Int16Array, isSpeech: boolean): void {
    this.runFrames.push(frame);
    if (isSpeech) {
      this.speechFrames++;
      this.lastSpeech = this.runFrames.length - 1;
      this.silenceRun = 0;
    } else {
      this.silenceRun++;
    }
  }

  private maybeConfirm(events: VadEvent[]): void {
    if (this.speechFrames < this.startFrames) return;
    this.state = 'speaking';
    events.push({ type: 'speech_start', atMs: this.msAt(this.runStartFrame) });
    // A run can already be long enough to end (tiny maxUtteranceMs); check right away.
    if (this.runFrames.length >= this.maxFrames) this.finish('max_length', events);
  }

  private finish(reason: 'silence' | 'max_length', events: VadEvent[]): void {
    const keep =
      reason === 'silence'
        ? Math.min(this.runFrames.length, this.lastSpeech + 1 + this.trailFrames)
        : this.runFrames.length;
    const endFrame = this.runStartFrame + (reason === 'silence' ? this.lastSpeech + 1 : this.runFrames.length);
    if (this.speechFrames >= this.minSpeechFrames) {
      const startMs = this.msAt(this.runStartFrame);
      const atMs = this.msAt(endFrame);
      events.push({
        type: 'speech_end',
        atMs,
        audio: concatPcm([...this.runPreRoll, ...this.runFrames.slice(0, keep)]),
        durationMs: atMs - startMs,
        reason,
      });
    }
    this.toIdle();
  }

  private toIdle(): void {
    this.state = 'idle';
    this.runPreRoll = [];
    this.runFrames = [];
    this.speechFrames = 0;
    this.lastSpeech = 0;
    this.silenceRun = 0;
  }

  private pushPreRoll(frame: Int16Array): void {
    if (this.preRollFrames === 0) return;
    this.preRoll.push(frame);
    if (this.preRoll.length > this.preRollFrames) this.preRoll.shift();
  }

  /** Track quiet frames quickly downward and louder non-speech slowly upward. */
  private updateFloor(db: number): void {
    if (db < this.floor) this.floor += (db - this.floor) * this.alphaDown;
    else if (!this.playback) this.floor += (db - this.floor) * this.alphaUp;
  }

  private msAt(frame: number): number {
    return frame * this.frameDurMs;
  }
}
