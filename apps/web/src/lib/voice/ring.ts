/**
 * Incoming-call alerts (Req 9.2): a ringtone synthesised with WebAudio (no
 * audio file) and a vibration pattern.
 *
 * Browsers block sound and vibration that no user gesture started, so the
 * Borrower arms alerts with one tap first. Arming, inside that tap:
 *
 * 1. creates and resumes the AudioContext and plays a silent buffer (iOS unlock),
 * 2. asks for the microphone once, so the permission prompt never interrupts the call,
 * 3. holds a screen wake lock, so the phone stays awake for the Mayday.
 *
 * {@link CallAlerts.startRinging} does nothing until armed.
 */

/** Vibration per ring cycle: buzz, pause, buzz (ms). */
export const VIBRATION_PATTERN = [420, 180, 420] as const;
/** One ring cycle in seconds: two marimba phrases, then a pause. */
export const RING_CYCLE_S = 3;
/** Rings stop on their own after this many seconds without an answer. */
export const MAX_RING_S = 45;

/** A rising four-note marimba phrase (E5, G#5, B5, E6), in Hz. */
const PHRASE_HZ = [659.25, 830.61, 987.77, 1318.51] as const;
const NOTE_GAP_S = 0.12;
const PHRASE_GAP_S = 0.7;

export type MicPermission = 'granted' | 'denied' | 'unavailable';

export interface ArmResult {
  audio: boolean;
  vibration: boolean;
  mic: MicPermission;
  wakeLock: boolean;
}

export interface CallAlerts {
  readonly armed: boolean;
  readonly ringing: boolean;
  /** Call from a tap. Safe to call again. */
  arm(): Promise<ArmResult>;
  /** Starts the ringtone and vibration. Returns false when not armed. */
  startRinging(): boolean;
  stopRinging(): void;
  /** Notified when `armed` or `ringing` changes. */
  subscribe(listener: () => void): () => void;
}

type AudioCtor = typeof AudioContext;

interface WakeLockSentinelLike {
  release(): Promise<void>;
  addEventListener?(type: 'release', cb: () => void): void;
}

function audioCtor(): AudioCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { AudioContext?: AudioCtor; webkitAudioContext?: AudioCtor };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

function canVibrate(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';
}

/** One marimba-like strike: a sine fundamental with a quieter fourth harmonic, fast attack, exponential decay. */
function strike(ctx: AudioContext, out: AudioNode, hz: number, at: number): void {
  const env = ctx.createGain();
  env.gain.setValueAtTime(0.0001, at);
  env.gain.exponentialRampToValueAtTime(0.9, at + 0.008);
  env.gain.exponentialRampToValueAtTime(0.0001, at + 0.55);
  env.connect(out);

  const fundamental = ctx.createOscillator();
  fundamental.type = 'sine';
  fundamental.frequency.setValueAtTime(hz, at);
  fundamental.connect(env);

  const overtone = ctx.createOscillator();
  const overtoneGain = ctx.createGain();
  overtone.type = 'sine';
  overtone.frequency.setValueAtTime(hz * 4, at);
  overtoneGain.gain.setValueAtTime(0.18, at);
  overtoneGain.gain.exponentialRampToValueAtTime(0.0001, at + 0.12);
  overtone.connect(overtoneGain).connect(env);

  for (const osc of [fundamental, overtone]) {
    osc.start(at);
    osc.stop(at + 0.6);
  }
}

/** Schedules one ring cycle starting at `at`. */
function scheduleCycle(ctx: AudioContext, out: AudioNode, at: number): void {
  for (let phrase = 0; phrase < 2; phrase++) {
    const start = at + phrase * (PHRASE_HZ.length * NOTE_GAP_S + PHRASE_GAP_S);
    PHRASE_HZ.forEach((hz, i) => strike(ctx, out, hz, start + i * NOTE_GAP_S));
  }
}

export function createCallAlerts(): CallAlerts {
  let ctx: AudioContext | null = null;
  let master: GainNode | null = null;
  let armed = false;
  let ringing = false;
  let cycleTimer: ReturnType<typeof setInterval> | null = null;
  let stopTimer: ReturnType<typeof setTimeout> | null = null;
  let wakeLock: WakeLockSentinelLike | null = null;
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((l) => l());

  const ensureAudio = async (): Promise<boolean> => {
    const Ctor = audioCtor();
    if (!Ctor) return false;
    try {
      if (!ctx) {
        ctx = new Ctor();
        const compressor = ctx.createDynamicsCompressor();
        master = ctx.createGain();
        master.gain.value = 0.55;
        master.connect(compressor).connect(ctx.destination);
      }
      if (ctx.state !== 'running') await ctx.resume();
      // A one-sample silent buffer unlocks output on iOS Safari.
      const buffer = ctx.createBuffer(1, 1, ctx.sampleRate);
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.connect(ctx.destination);
      src.start(0);
      return ctx.state === 'running';
    } catch {
      return false;
    }
  };

  const requestWakeLock = async (): Promise<boolean> => {
    const nav = typeof navigator !== 'undefined' ? (navigator as Navigator & { wakeLock?: { request(type: 'screen'): Promise<WakeLockSentinelLike> } }) : null;
    if (!nav?.wakeLock) return false;
    try {
      wakeLock = await nav.wakeLock.request('screen');
      wakeLock.addEventListener?.('release', () => {
        wakeLock = null;
      });
      return true;
    } catch {
      return false;
    }
  };

  const requestMic = async (): Promise<MicPermission> => {
    const media = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined;
    if (!media?.getUserMedia) return 'unavailable';
    try {
      const stream = await media.getUserMedia({ audio: true });
      stream.getTracks().forEach((t) => t.stop());
      return 'granted';
    } catch {
      return 'denied';
    }
  };

  // The wake lock is released when the tab is hidden; take it back when it returns.
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (armed && document.visibilityState === 'visible' && !wakeLock) void requestWakeLock();
    });
  }

  const stopRinging = () => {
    if (cycleTimer !== null) clearInterval(cycleTimer);
    if (stopTimer !== null) clearTimeout(stopTimer);
    cycleTimer = null;
    stopTimer = null;
    if (ctx && master) {
      const t = ctx.currentTime;
      master.gain.cancelScheduledValues(t);
      master.gain.setValueAtTime(master.gain.value, t);
      master.gain.linearRampToValueAtTime(0, t + 0.08);
    }
    if (canVibrate()) navigator.vibrate(0);
    if (ringing) {
      ringing = false;
      notify();
    }
  };

  return {
    get armed() {
      return armed;
    },
    get ringing() {
      return ringing;
    },
    async arm() {
      // Start audio first: it must run inside the gesture, before any await.
      const audioPromise = ensureAudio();
      const vibration = canVibrate();
      if (vibration) navigator.vibrate(30);
      const [audio, mic, lock] = await Promise.all([audioPromise, requestMic(), requestWakeLock()]);
      armed = audio || vibration;
      notify();
      return { audio, vibration, mic, wakeLock: lock };
    },
    startRinging() {
      if (!armed) return false;
      if (ringing) return true;
      ringing = true;
      notify();
      const cycle = () => {
        if (ctx && master && ctx.state === 'running') {
          const t = ctx.currentTime + 0.03;
          master.gain.cancelScheduledValues(t);
          master.gain.setValueAtTime(0.55, t);
          scheduleCycle(ctx, master, t);
        }
        if (canVibrate()) navigator.vibrate([...VIBRATION_PATTERN]);
      };
      if (ctx && ctx.state !== 'running') void ctx.resume().catch(() => undefined);
      cycle();
      cycleTimer = setInterval(cycle, RING_CYCLE_S * 1000);
      stopTimer = setTimeout(stopRinging, MAX_RING_S * 1000);
      return true;
    },
    stopRinging,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

let shared: CallAlerts | null = null;

/** The page-wide alert controller, so arming in the cockpit arms the call screen. */
export function getCallAlerts(): CallAlerts {
  shared ??= createCallAlerts();
  return shared;
}
