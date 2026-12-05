/**
 * Feature-detected wrappers for the Web Speech API (Req 10.1, 10.8).
 *
 * - {@link createRecognizer}: SpeechRecognition or webkitSpeechRecognition,
 *   continuous, interim results, en-US, restarted automatically while the
 *   call is active (Chrome and Safari end sessions on silence).
 * - {@link createSpeaker}: speechSynthesis with the most natural en-US voice
 *   available, cancellable for barge-in.
 * - {@link isLikelyEcho}: drops recognition results that are the agent's own
 *   voice coming back through the phone speaker.
 *
 * No React. Everything degrades to `supported: false` outside a browser.
 */

// ---------------------------------------------------------------------------
// Minimal Web Speech types (webkit-prefixed variants are not in lib.dom)
// ---------------------------------------------------------------------------

interface RecognitionAlternative {
  transcript: string;
}
interface RecognitionResult {
  readonly isFinal: boolean;
  readonly length: number;
  [index: number]: RecognitionAlternative;
}
interface RecognitionResultEvent {
  readonly resultIndex: number;
  readonly results: { readonly length: number; [index: number]: RecognitionResult };
}
interface RecognitionErrorEvent {
  readonly error: string;
}
interface RecognitionInstance {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  maxAlternatives: number;
  onresult: ((e: RecognitionResultEvent) => void) | null;
  onerror: ((e: RecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  onstart: (() => void) | null;
  onspeechstart?: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type RecognitionCtor = new () => RecognitionInstance;

/** The SpeechRecognition constructor, or null where speech recognition is unavailable. */
export function getRecognitionCtor(scope: unknown = globalThis): RecognitionCtor | null {
  const w = scope as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor } | undefined;
  return w?.SpeechRecognition ?? w?.webkitSpeechRecognition ?? null;
}

export function isRecognitionSupported(scope: unknown = globalThis): boolean {
  return getRecognitionCtor(scope) !== null;
}

// ---------------------------------------------------------------------------
// Recognition
// ---------------------------------------------------------------------------

export interface RecognizerEvents {
  /** Interim text for the current phrase (shown greyed in the transcript). */
  onInterim?(text: string): void;
  /** A finished phrase. */
  onFinal(text: string): void;
  /** Listening started or stopped (including automatic restarts). */
  onListening?(listening: boolean): void;
  /** `fatal` errors stop the recognizer (permission denied, no microphone). */
  onError?(code: string, fatal: boolean): void;
}

export interface Recognizer {
  readonly supported: boolean;
  /** True between start() and stop(), including while restarting or paused. */
  readonly active: boolean;
  /** True between pause() and resume(). */
  readonly paused: boolean;
  /** Call from a user gesture the first time (Safari). */
  start(): void;
  stop(): void;
  /**
   * Stops listening without ending the call, and throws away anything heard
   * but not yet final. Used while the agent speaks a line that asks for a
   * command ("say confirm"), so the agent can never hear and act on its own voice.
   */
  pause(): void;
  /** Starts a fresh session after pause(). Does nothing unless active and paused. */
  resume(): void;
}

/** Errors after which restarting cannot help. */
const FATAL_ERRORS = new Set(['not-allowed', 'service-not-allowed', 'audio-capture', 'language-not-supported']);

/** Identical finals within this window are dropped (Android repeats results). */
const DUPLICATE_WINDOW_MS = 1500;

export function createRecognizer(
  events: RecognizerEvents,
  options: { lang?: string; scope?: unknown; now?: () => number } = {},
): Recognizer {
  const Ctor = getRecognitionCtor(options.scope);
  const now = options.now ?? (() => Date.now());
  let active = false;
  let paused = false;
  /** The live session. Events from any other (aborted) session are ignored. */
  let instance: RecognitionInstance | null = null;
  /** An aborted session that has not fired `end` yet; a new one waits for it. */
  let draining: RecognitionInstance | null = null;
  let launchAfterDrain = false;
  let restartTimer: ReturnType<typeof setTimeout> | null = null;
  let drainTimer: ReturnType<typeof setTimeout> | null = null;
  let quickEnds = 0;
  let startedAt = 0;
  let lastFinal = { text: '', at: 0 };

  const clearRestart = () => {
    if (restartTimer !== null) clearTimeout(restartTimer);
    restartTimer = null;
  };
  const clearDrain = () => {
    if (drainTimer !== null) clearTimeout(drainTimer);
    drainTimer = null;
    launchAfterDrain = false;
  };

  /** Aborts the live session silently: its pending results are discarded, never delivered. */
  const halt = () => {
    const rec = instance;
    instance = null;
    if (!rec) return;
    draining = rec;
    rec.onresult = null;
    rec.onerror = null;
    rec.onstart = null;
    rec.onend = () => {
      if (draining !== rec) return;
      draining = null;
      if (launchAfterDrain) {
        clearDrain();
        launch();
      }
    };
    try {
      rec.abort();
    } catch {
      // already stopped
    }
  };

  const launch = () => {
    if (!Ctor || !active || paused || instance) return;
    const rec = new Ctor();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = options.lang ?? 'en-US';
    rec.maxAlternatives = 1;
    rec.onstart = () => {
      if (instance === rec) events.onListening?.(true);
    };
    rec.onresult = (e) => {
      if (instance !== rec) return;
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const result = e.results[i];
        const text = result?.[0]?.transcript?.trim() ?? '';
        if (!result || !text) continue;
        if (result.isFinal) {
          const t = now();
          if (text.toLowerCase() === lastFinal.text && t - lastFinal.at < DUPLICATE_WINDOW_MS) continue;
          lastFinal = { text: text.toLowerCase(), at: t };
          events.onInterim?.('');
          events.onFinal(text);
        } else {
          interim += `${interim ? ' ' : ''}${text}`;
        }
      }
      if (interim) events.onInterim?.(interim);
    };
    rec.onerror = (e) => {
      if (instance !== rec) return;
      const fatal = FATAL_ERRORS.has(e.error);
      if (fatal) active = false;
      if (e.error !== 'no-speech' && e.error !== 'aborted') events.onError?.(e.error, fatal);
    };
    rec.onend = () => {
      if (instance !== rec) return;
      instance = null;
      events.onInterim?.('');
      if (!active || paused) {
        events.onListening?.(false);
        return;
      }
      // Restart quickly after normal session ends; back off if sessions end immediately.
      quickEnds = now() - startedAt < 1000 ? quickEnds + 1 : 0;
      const delay = quickEnds > 3 ? Math.min(4000, 250 * 2 ** (quickEnds - 3)) : 120;
      clearRestart();
      restartTimer = setTimeout(launch, delay);
    };
    instance = rec;
    startedAt = now();
    try {
      rec.start();
    } catch {
      // InvalidStateError: a session is already running. onend will restart if needed.
    }
  };

  return {
    supported: Ctor !== null,
    get active() {
      return active;
    },
    get paused() {
      return paused;
    },
    start() {
      if (!Ctor || active) return;
      active = true;
      paused = false;
      quickEnds = 0;
      launch();
    },
    stop() {
      active = false;
      paused = false;
      clearRestart();
      clearDrain();
      halt();
      events.onInterim?.('');
      events.onListening?.(false);
    },
    pause() {
      if (!active || paused) return;
      paused = true;
      clearRestart();
      clearDrain();
      halt();
      events.onInterim?.('');
      events.onListening?.(false);
    },
    resume() {
      if (!active || !paused) return;
      paused = false;
      quickEnds = 0;
      if (!draining) {
        launch();
        return;
      }
      // Chrome runs one session at a time: start after the aborted one ends, or after 400 ms at most.
      launchAfterDrain = true;
      drainTimer = setTimeout(() => {
        draining = null;
        clearDrain();
        launch();
      }, 400);
    },
  };
}

// ---------------------------------------------------------------------------
// Synthesis
// ---------------------------------------------------------------------------

/** The fields of SpeechSynthesisVoice that voice ranking reads. */
export interface VoiceLike {
  name: string;
  lang: string;
  localService?: boolean;
  default?: boolean;
}

const NOVELTY_VOICES =
  /compact|espeak|novelty|whisper|zarvox|bad news|good news|bells|bubbles|cellos|trinoids|albert|jester|organ|superstar|boing|wobble|hysterical|deranged|bahh|junior|ralph|fred|kathy|grandma|grandpa|rocko|shelley|flo|eddy|reed|sandy/i;

/** Scores a voice: natural and neural en-US voices first, robotic and novelty voices last. */
export function scoreVoice(v: VoiceLike, lang = 'en-US'): number {
  const vLang = (v.lang ?? '').replace('_', '-').toLowerCase();
  const want = lang.toLowerCase();
  let score = 0;
  if (vLang === want) score += 30;
  else if (vLang.startsWith(want.split('-')[0] ?? 'en')) score += 10;
  else return -1000;
  const name = v.name ?? '';
  if (/natural|neural/i.test(name)) score += 45;
  if (/premium|enhanced/i.test(name)) score += 40;
  if (/online/i.test(name)) score += 10;
  if (/google us english/i.test(name)) score += 32;
  if (/\b(ava|samantha|allison|zoe|evan|nathan|joelle|noelle|aria|jenny|guy|emma|andrew|brian)\b/i.test(name)) score += 18;
  if (NOVELTY_VOICES.test(name)) score -= 200;
  if (v.default) score += 2;
  return score;
}

/** The most natural voice for `lang`, or null if none speaks it. */
export function pickVoice<V extends VoiceLike>(voices: readonly V[], lang = 'en-US'): V | null {
  let best: V | null = null;
  let bestScore = -Infinity;
  for (const v of voices) {
    const s = scoreVoice(v, lang);
    if (s > bestScore) {
      best = v;
      bestScore = s;
    }
  }
  return best && bestScore > -1000 ? best : null;
}

export interface SpeakHandlers {
  onStart?(): void;
  /** Word boundaries, where the browser reports them (drives the level meter). */
  onBoundary?(): void;
}

export interface Speaker {
  readonly supported: boolean;
  readonly speaking: boolean;
  /** Speaks `text`; resolves when done or cancelled. Resolves at once when muted or unsupported. */
  speak(text: string, handlers?: SpeakHandlers): Promise<void>;
  /** Stops speech now (barge-in, end call). */
  cancel(): void;
  /** Call inside a user gesture: unlocks speech on iOS and loads voices. */
  unlock(): void;
  /** Name of the chosen voice, for the UI. */
  readonly voiceName: string | null;
}

export function createSpeaker(options: { lang?: string; rate?: number; scope?: unknown } = {}): Speaker {
  const scope = (options.scope ?? globalThis) as {
    speechSynthesis?: SpeechSynthesis;
    SpeechSynthesisUtterance?: typeof SpeechSynthesisUtterance;
  };
  const synth = scope.speechSynthesis;
  const Utterance = scope.SpeechSynthesisUtterance;
  const supported = Boolean(synth && Utterance);
  const lang = options.lang ?? 'en-US';
  let voice: SpeechSynthesisVoice | null = null;
  let speaking = false;
  let finishCurrent: (() => void) | null = null;
  // Chrome drops utterances that are garbage collected mid-speech; hold a reference.
  const live = new Set<SpeechSynthesisUtterance>();

  const loadVoice = () => {
    if (!synth) return;
    const v = pickVoice(synth.getVoices(), lang);
    if (v) voice = v;
  };
  if (synth) {
    loadVoice();
    synth.addEventListener?.('voiceschanged', loadVoice);
  }

  return {
    supported,
    get speaking() {
      return speaking;
    },
    get voiceName() {
      return voice?.name ?? null;
    },
    unlock() {
      if (!synth || !Utterance) return;
      loadVoice();
      try {
        const u = new Utterance(' ');
        u.volume = 0;
        synth.speak(u);
      } catch {
        // ignore
      }
    },
    cancel() {
      if (!synth) return;
      synth.cancel();
      finishCurrent?.();
    },
    speak(text, handlers) {
      if (!synth || !Utterance || !text.trim()) return Promise.resolve();
      if (!voice) loadVoice();
      return new Promise<void>((resolve) => {
        const u = new Utterance(text);
        u.lang = lang;
        if (voice) u.voice = voice;
        u.rate = options.rate ?? 1.04;
        u.pitch = 1;
        let keepAlive: ReturnType<typeof setInterval> | null = null;
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          speaking = false;
          if (keepAlive !== null) clearInterval(keepAlive);
          live.delete(u);
          if (finishCurrent === finish) finishCurrent = null;
          resolve();
        };
        // Safety net: never wait forever if the browser drops the end event.
        const maxMs = 4000 + text.length * 90;
        const watchdog = setTimeout(finish, maxMs);
        u.onstart = () => {
          speaking = true;
          handlers?.onStart?.();
        };
        u.onboundary = () => handlers?.onBoundary?.();
        u.onend = () => {
          clearTimeout(watchdog);
          finish();
        };
        u.onerror = () => {
          clearTimeout(watchdog);
          finish();
        };
        finishCurrent = finish;
        live.add(u);
        speaking = true;
        synth.speak(u);
        // Chrome pauses long utterances after about 15 s; a resume tick keeps it going.
        keepAlive = setInterval(() => {
          if (synth.speaking && !synth.paused) synth.resume();
        }, 5000);
      });
    },
  };
}

// ---------------------------------------------------------------------------
// Echo filter
// ---------------------------------------------------------------------------

/** A spoken instruction to say a command word, as in "Say confirm to proceed" or "Say land it to accept". */
const INVITES_COMMAND = /\bsay (?:confirm|land it)\b/i;

/**
 * True for a line that asks the Borrower to answer with a command. The mic is
 * paused while such a line plays (half duplex), because its own echo would
 * be the command: a phone speaker saying "say confirm" must never be heard
 * as the Borrower saying "confirm". Everything heard after the line ends is
 * the Borrower, so a quick "confirm" is never dropped as echo either.
 */
export function needsHalfDuplex(line: { text: string; kind: string }): boolean {
  return line.kind === 'readback' || INVITES_COMMAND.test(line.text);
}

function wordsOf(text: string): string[] {
  return text.toLowerCase().match(/[a-z0-9]+(?:\.[0-9]+)?/g) ?? [];
}

/**
 * True when `heard` is probably the agent's own `spoken` line picked up by
 * the microphone: at least 60 % of the heard words occur in the spoken line.
 * Empty input counts as echo (nothing to act on).
 */
export function isLikelyEcho(heard: string, spoken: string): boolean {
  const h = wordsOf(heard);
  if (h.length === 0) return true;
  const s = new Set(wordsOf(spoken));
  if (s.size === 0) return false;
  const overlap = h.filter((w) => s.has(w)).length;
  return overlap / h.length >= 0.6;
}
