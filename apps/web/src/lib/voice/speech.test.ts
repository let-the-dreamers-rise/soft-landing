import { afterEach, describe, expect, it, vi } from 'vitest';
import { createManualMaydaySource, isLiveMayday } from './mayday';
import { createRecognizer, isLikelyEcho, isRecognitionSupported, needsHalfDuplex, pickVoice } from './speech';
import { createCallAlerts } from './ring';

describe('pickVoice', () => {
  const voices = [
    { name: 'Albert', lang: 'en-US' },
    { name: 'Microsoft David - English (United States)', lang: 'en-US', default: true },
    { name: 'Microsoft Aria Online (Natural) - English (United States)', lang: 'en-US' },
    { name: 'Google UK English Female', lang: 'en-GB' },
    { name: 'Thomas', lang: 'fr-FR' },
  ];

  it('prefers a natural en-US voice and skips novelty voices', () => {
    expect(pickVoice(voices)?.name).toBe('Microsoft Aria Online (Natural) - English (United States)');
    expect(pickVoice(voices.filter((v) => !v.name.includes('Aria')))?.name).toBe('Microsoft David - English (United States)');
  });

  it('prefers Enhanced and Premium iOS voices', () => {
    const ios = [
      { name: 'Samantha', lang: 'en-US' },
      { name: 'Ava (Premium)', lang: 'en-US' },
    ];
    expect(pickVoice(ios)?.name).toBe('Ava (Premium)');
  });

  it('returns null when no English voice exists', () => {
    expect(pickVoice([{ name: 'Thomas', lang: 'fr-FR' }])).toBeNull();
  });
});

describe('isLikelyEcho', () => {
  const winner = 'The bids are open. Undercutter won with a 2.1 percent fee. Say land it to accept.';

  it('flags the agent hearing its own line', () => {
    expect(isLikelyEcho('say land it to accept', winner)).toBe(true);
    expect(isLikelyEcho('undercutter won with a 2.1 percent fee', winner)).toBe(true);
  });

  it('lets a different utterance through', () => {
    expect(isLikelyEcho('what happens if I do nothing', winner)).toBe(false);
    expect(isLikelyEcho('why is my loan in danger', winner)).toBe(false);
  });
});

describe('createRecognizer', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  /** A stand-in for the browser's SpeechRecognition that records each session. */
  function fakeScope() {
    const sessions: FakeRecognition[] = [];
    class FakeRecognition {
      continuous = false;
      interimResults = false;
      lang = '';
      maxAlternatives = 0;
      onresult: ((e: unknown) => void) | null = null;
      onerror: ((e: { error: string }) => void) | null = null;
      onend: (() => void) | null = null;
      onstart: (() => void) | null = null;
      started = false;
      constructor() {
        sessions.push(this);
      }
      start() {
        this.started = true;
        this.onstart?.();
      }
      stop() {
        this.onend?.();
      }
      abort() {
        this.onend?.();
      }
      emit(text: string, isFinal: boolean) {
        const result = Object.assign([{ transcript: text }], { isFinal });
        this.onresult?.({ resultIndex: 0, results: [result] });
      }
    }
    return { scope: { webkitSpeechRecognition: FakeRecognition }, sessions };
  }

  it('is feature-detected', () => {
    expect(isRecognitionSupported({})).toBe(false);
    expect(isRecognitionSupported(fakeScope().scope)).toBe(true);
    expect(createRecognizer({ onFinal: () => undefined }, { scope: {} }).supported).toBe(false);
  });

  it('runs continuous en-US sessions with interim results and restarts while active', () => {
    vi.useFakeTimers();
    const { scope, sessions } = fakeScope();
    const finals: string[] = [];
    const interims: string[] = [];
    const rec = createRecognizer({ onFinal: (t) => finals.push(t), onInterim: (t) => interims.push(t) }, { scope });
    rec.start();
    const first = sessions[0]!;
    expect([first.continuous, first.interimResults, first.lang]).toEqual([true, true, 'en-US']);

    first.emit('what are', false);
    first.emit('what are the bids', true);
    expect(interims).toContain('what are');
    expect(finals).toEqual(['what are the bids']);

    vi.advanceTimersByTime(2000);
    first.onend?.(); // browser ended the session on silence
    vi.advanceTimersByTime(200);
    expect(sessions).toHaveLength(2);
    expect(sessions[1]!.started).toBe(true);

    rec.stop();
    vi.advanceTimersByTime(5000);
    expect(sessions).toHaveLength(2);
    expect(rec.active).toBe(false);
  });

  it('pause discards unfinished speech and resume starts a fresh session', () => {
    vi.useFakeTimers();
    const { scope, sessions } = fakeScope();
    const finals: string[] = [];
    const rec = createRecognizer({ onFinal: (t) => finals.push(t) }, { scope });
    rec.start();
    const first = sessions[0]!;
    rec.pause();
    expect(rec.paused).toBe(true);
    // A late result from the aborted session (the agent's own "say confirm") is never delivered.
    first.emit('confirm', true);
    vi.advanceTimersByTime(5000);
    expect(sessions).toHaveLength(1);
    expect(finals).toEqual([]);

    rec.resume();
    expect(sessions).toHaveLength(2);
    sessions[1]!.emit('confirm', true);
    expect(finals).toEqual(['confirm']);
    // The old session ending late does not start a third one.
    first.onend?.();
    vi.advanceTimersByTime(5000);
    expect(sessions).toHaveLength(2);
  });

  it('stops for good on a permission error', () => {
    vi.useFakeTimers();
    const { scope, sessions } = fakeScope();
    const errors: [string, boolean][] = [];
    const rec = createRecognizer({ onFinal: () => undefined, onError: (c, f) => errors.push([c, f]) }, { scope });
    rec.start();
    sessions[0]!.onerror?.({ error: 'not-allowed' });
    sessions[0]!.onend?.();
    vi.advanceTimersByTime(5000);
    expect(errors).toEqual([['not-allowed', true]]);
    expect(sessions).toHaveLength(1);
    expect(rec.active).toBe(false);
  });
});

describe('needsHalfDuplex', () => {
  it('pauses the mic for lines that ask for a command', () => {
    expect(needsHalfDuplex({ text: 'Add 0.25 tBTC of collateral. Say confirm to proceed.', kind: 'readback' })).toBe(true);
    expect(needsHalfDuplex({ text: 'That saves you about $4,221. Say land it to accept.', kind: 'reply' })).toBe(true);
  });

  it('keeps barge-in for ordinary answers', () => {
    expect(needsHalfDuplex({ text: '3 sealed bids have landed.', kind: 'reply' })).toBe(false);
    expect(needsHalfDuplex({ text: "There's nothing waiting for confirmation.", kind: 'notice' })).toBe(false);
  });
});

describe('Mayday source (Req 9.1)', () => {
  const call = { id: 'm1', loanId: '7', roundId: 'r1', endTime: 1_800_000_030, drandRound: 1 };

  it('delivers each Mayday to subscribers until they unsubscribe', () => {
    const source = createManualMaydaySource();
    const got: string[] = [];
    const off = source.subscribe((c) => got.push(c.id));
    source.emit(call);
    off();
    source.emit({ ...call, id: 'm2' });
    expect(got).toEqual(['m1']);
  });

  it('ignores a Mayday whose round, reveal and consent windows are over', () => {
    expect(isLiveMayday(call, 1_800_000_000_000)).toBe(true);
    expect(isLiveMayday(call, (call.endTime + 89) * 1000)).toBe(true);
    expect(isLiveMayday(call, (call.endTime + 90) * 1000)).toBe(false);
  });
});

describe('call alerts (Req 9.2)', () => {
  it('never rings before a tap has armed them', () => {
    const alerts = createCallAlerts();
    expect(alerts.armed).toBe(false);
    expect(alerts.startRinging()).toBe(false);
    expect(alerts.ringing).toBe(false);
  });
});
