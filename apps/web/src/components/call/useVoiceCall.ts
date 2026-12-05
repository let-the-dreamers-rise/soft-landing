'use client';

/**
 * React glue for the Voice_Agent: Web Speech in and out, the pure
 * conversation state machine, LLM phrasing, and the injected executor.
 *
 * Order of work for every utterance (spoken or typed):
 * 1. read a fresh snapshot (Req 10.6),
 * 2. run `step` (Intent_Parser, read-back, Mandate_Guard),
 * 3. phrase reply lines through /api/llm with the template as fallback,
 * 4. speak them one by one,
 * 5. hand any effect to the executor and speak its result.
 *
 * Echo handling: the phone speaker feeds the agent's voice back into the
 * microphone.
 * - Lines that ask for a command (read-backs, "say land it") are half
 *   duplex: the mic pauses while they play and a fresh session starts the
 *   moment they end. The agent can never hear itself say "confirm", and the
 *   Borrower's quick "confirm" right after is never mistaken for echo.
 * - Other lines are full duplex: results that mostly repeat the line being
 *   spoken (or the one that just ended) are dropped; anything else
 *   interrupts the agent (barge-in).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { initialConversation, step, type ConversationInput, type ConversationState } from '@/lib/voice/conversation';
import { shouldPhrase, type Phraser } from '@/lib/voice/phrase';
import {
  createRecognizer,
  createSpeaker,
  isLikelyEcho,
  needsHalfDuplex,
  type Recognizer,
  type Speaker,
} from '@/lib/voice/speech';
import type { CallEffect, CallExecutor, ExecutionResult, LoanSnapshot, SpeechLine } from '@/lib/voice/types';

export interface TranscriptEntry {
  id: number;
  who: 'agent' | 'you';
  text: string;
  kind: SpeechLine['kind'] | 'utterance';
  via?: 'voice' | 'text';
  source?: 'llm' | 'template';
  link?: { href: string; label: string };
  simulated?: boolean;
}

export type WalletRequest = {
  effect: Extract<CallEffect, { type: 'walletSign' }>;
  status: 'waiting' | 'signing';
};

export interface VoiceLevels {
  agent: number;
  user: number;
}

export interface UseVoiceCallOptions {
  snapshot: LoanSnapshot | null;
  readSnapshot?: () => Promise<LoanSnapshot>;
  executor: CallExecutor;
  phraser: Phraser;
  now: () => number;
  onEffect?: (effect: CallEffect) => void;
}

/** Results arriving this soon after the agent stops are checked for echo. */
const ECHO_WINDOW_MS = 900;
/** Longest wait for a fresh snapshot before using the latest pushed one. */
const SNAPSHOT_TIMEOUT_MS = 2500;
/** Longest typed utterance accepted (the parser rejects longer input anyway). */
const MAX_TEXT = 300;

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(t);
        reject(e instanceof Error ? e : new Error(String(e)));
      },
    );
  });
}

function wordCount(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

export function useVoiceCall(options: UseVoiceCallOptions) {
  const opts = useRef(options);
  useEffect(() => {
    opts.current = options;
  });

  const [transcript, setTranscript] = useState<TranscriptEntry[]>([]);
  const [interim, setInterim] = useState('');
  const [listening, setListening] = useState(false);
  const [agentSpeaking, setAgentSpeaking] = useState(false);
  const [thinking, setThinking] = useState(false);
  const [muted, setMuted] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [walletRequest, setWalletRequest] = useState<WalletRequest | null>(null);
  const [recognitionSupported, setRecognitionSupported] = useState(true);

  const conv = useRef<ConversationState>(initialConversation());
  const active = useRef(false);
  const mutedRef = useRef(false);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const generation = useRef(0);
  const nextId = useRef(1);
  const current = useRef<{ text: string; kind: SpeechLine['kind']; halfDuplex: boolean } | null>(null);
  const lastSpoken = useRef<{ text: string; endedAt: number; halfDuplex: boolean }>({ text: '', endedAt: 0, halfDuplex: false });
  const levels = useRef<VoiceLevels>({ agent: 0, user: 0 });
  const speakerRef = useRef<Speaker | null>(null);
  const recognizerRef = useRef<Recognizer | null>(null);
  /**
   * Phones play the agent through a loudspeaker next to the mic, so on touch
   * devices every line is half duplex (tap the stage to interrupt). Desktops
   * keep voice barge-in for ordinary answers.
   */
  const halfDuplexAll = useRef(false);

  const push = useCallback((entry: Omit<TranscriptEntry, 'id'>) => {
    const id = nextId.current++;
    setTranscript((t) => [...t, { ...entry, id }]);
  }, []);

  const setConv = useCallback((s: ConversationState) => {
    conv.current = s;
    setPending(s.pending !== null);
  }, []);

  const enqueue = useCallback((job: () => Promise<void>) => {
    queue.current = queue.current.then(job).catch(() => undefined);
  }, []);

  const isHalfDuplex = useCallback(
    (line: { text: string; kind: string }) => halfDuplexAll.current || needsHalfDuplex(line),
    [],
  );

  /** Restarts listening after a half-duplex line. No-op unless the mic is paused. */
  const resumeMic = useCallback(() => {
    if (active.current && !mutedRef.current) recognizerRef.current?.resume();
  }, []);

  /**
   * Phrases and speaks lines in order; stops if the Borrower barges in.
   * Half-duplex lines pause the mic; it stays paused across back-to-back
   * half-duplex lines and always restarts when the batch ends.
   */
  const say = useCallback(
    async (lines: SpeechLine[]) => {
      const gen = generation.current;
      try {
        for (let i = 0; i < lines.length; i++) {
          const l = lines[i]!;
          if (!active.current || gen !== generation.current) return;
          let text = l.text;
          let source: 'llm' | 'template' = 'template';
          if (shouldPhrase(l)) {
            setThinking(true);
            const phrased = await opts.current.phraser(l);
            setThinking(false);
            if (!active.current || gen !== generation.current) return;
            text = phrased.text;
            source = phrased.source;
          }
          push({ who: 'agent', text, kind: l.kind, source, link: l.link, simulated: l.simulated });
          const speaker = speakerRef.current;
          if (!speaker?.supported) continue;
          const halfDuplex = isHalfDuplex({ text, kind: l.kind });
          if (halfDuplex) recognizerRef.current?.pause();
          current.current = { text, kind: l.kind, halfDuplex };
          setAgentSpeaking(true);
          try {
            await speaker.speak(text, {
              onBoundary: () => {
                levels.current.agent = 1;
              },
            });
          } finally {
            current.current = null;
            lastSpoken.current = { text, endedAt: Date.now(), halfDuplex };
            setAgentSpeaking(false);
          }
          const next = lines[i + 1];
          if (!(next && gen === generation.current && isHalfDuplex(next))) resumeMic();
        }
      } finally {
        setThinking(false);
        resumeMic();
      }
    },
    [push, isHalfDuplex, resumeMic],
  );

  const freshSnapshot = useCallback(async (): Promise<LoanSnapshot | null> => {
    const { readSnapshot, snapshot } = opts.current;
    if (!readSnapshot) return snapshot;
    try {
      return await withTimeout(readSnapshot(), SNAPSHOT_TIMEOUT_MS);
    } catch {
      return opts.current.snapshot;
    }
  }, []);

  const runEffect = useCallback(
    (effect: CallEffect) => {
      if (effect.type === 'none') return;
      opts.current.onEffect?.(effect);
      if (effect.type === 'walletSign') {
        setWalletRequest({ effect, status: 'waiting' });
        return;
      }
      void (async () => {
        let result: ExecutionResult;
        try {
          result = await opts.current.executor.execute(effect);
        } catch (err) {
          result = { ok: false, reason: (err as Error)?.message || 'the transaction failed' };
        }
        enqueue(async () => {
          const out = step(conv.current, { type: 'result', result });
          setConv(out.state);
          await say(out.lines);
        });
      })();
    },
    [enqueue, say, setConv],
  );

  /** Runs one input through the state machine, then speaks and acts. */
  const dispatch = useCallback(
    async (input: ConversationInput) => {
      const out = step(conv.current, input);
      setConv(out.state);
      runEffect(out.effect);
      await say(out.lines);
    },
    [runEffect, say, setConv],
  );

  const handleUtterance = useCallback(
    (raw: string, via: 'voice' | 'text') => {
      const text = raw.trim().slice(0, MAX_TEXT);
      if (!text || !active.current) return;
      push({ who: 'you', text, kind: 'utterance', via });
      enqueue(async () => {
        const snapshot = await freshSnapshot();
        if (!snapshot) {
          await say([{ text: "I can't read your loan right now. Try again in a moment.", kind: 'error' }]);
          return;
        }
        await dispatch({ type: 'utterance', text, snapshot, now: opts.current.now() });
      });
    },
    [dispatch, enqueue, freshSnapshot, push, say],
  );

  const handleUtteranceRef = useRef(handleUtterance);
  useEffect(() => {
    handleUtteranceRef.current = handleUtterance;
  }, [handleUtterance]);

  const interrupt = useCallback(() => {
    generation.current++;
    speakerRef.current?.cancel();
    current.current = null;
    setAgentSpeaking(false);
  }, []);

  // Speech engines live for the component's lifetime.
  useEffect(() => {
    const speaker = createSpeaker();
    speakerRef.current = speaker;
    halfDuplexAll.current = window.matchMedia?.('(pointer: coarse)').matches ?? false;
    const recognizer = createRecognizer({
      onInterim: (text) => {
        if (!text) {
          setInterim('');
          return;
        }
        const speaking = current.current;
        if (speaking) {
          if (speaking.halfDuplex || isLikelyEcho(text, speaking.text)) return;
          if (wordCount(text) >= 2) {
            generation.current++;
            speakerRef.current?.cancel();
          }
        }
        levels.current.user = Math.min(1, levels.current.user + 0.55);
        setInterim(text);
      },
      onFinal: (text) => {
        const speaking = current.current;
        if (speaking) {
          if (speaking.halfDuplex || isLikelyEcho(text, speaking.text)) return;
          generation.current++;
          speakerRef.current?.cancel();
        } else if (
          // After a half-duplex line the mic was off while it played, so this is the Borrower.
          !lastSpoken.current.halfDuplex &&
          Date.now() - lastSpoken.current.endedAt < ECHO_WINDOW_MS &&
          isLikelyEcho(text, lastSpoken.current.text)
        ) {
          return;
        }
        levels.current.user = 1;
        handleUtteranceRef.current(text, 'voice');
      },
      onListening: (on) => setListening(on),
      onError: (code, fatal) => {
        if (fatal) {
          setMicError(
            code === 'not-allowed' || code === 'service-not-allowed'
              ? 'Microphone blocked. Type below, or allow the mic in site settings.'
              : 'No microphone available. Type below instead.',
          );
        }
      },
    });
    recognizerRef.current = recognizer;
    setRecognitionSupported(recognizer.supported);
    return () => {
      recognizer.stop();
      speaker.cancel();
    };
  }, []);

  /** Starts or resumes the call. Call from the accept tap (iOS needs the gesture for audio and the mic). */
  const start = useCallback(() => {
    if (active.current) return;
    active.current = true;
    generation.current++;
    speakerRef.current?.unlock();
    setMicError(null);
    if (!mutedRef.current) recognizerRef.current?.start();
    enqueue(async () => {
      const snapshot = opts.current.snapshot ?? (await freshSnapshot());
      if (!snapshot) {
        await say([{ text: "Hi, it's your agent. I can't read your loan right now.", kind: 'error' }]);
        return;
      }
      await dispatch({ type: 'answer', snapshot, now: opts.current.now() });
    });
  }, [dispatch, enqueue, freshSnapshot, say]);

  const end = useCallback(() => {
    active.current = false;
    interrupt();
    recognizerRef.current?.stop();
    setInterim('');
    setThinking(false);
  }, [interrupt]);

  const toggleMute = useCallback(() => {
    const next = !mutedRef.current;
    mutedRef.current = next;
    setMuted(next);
    if (next) recognizerRef.current?.stop();
    else if (active.current) {
      recognizerRef.current?.start();
      // Unmuted during a line that asks for a command: stay deaf until it ends.
      if (current.current?.halfDuplex) recognizerRef.current?.pause();
    }
  }, []);

  const submitText = useCallback((text: string) => handleUtterance(text, 'text'), [handleUtterance]);

  const settleWallet = useCallback(
    (result: ExecutionResult) => {
      setWalletRequest(null);
      enqueue(async () => {
        const out = step(conv.current, { type: 'result', result });
        setConv(out.state);
        await say(out.lines);
      });
    },
    [enqueue, say, setConv],
  );

  const signWallet = useCallback(async () => {
    const req = walletRequest;
    if (!req || req.status === 'signing') return;
    setWalletRequest({ ...req, status: 'signing' });
    let result: ExecutionResult;
    try {
      result = await opts.current.executor.requestWalletSignature(req.effect);
    } catch (err) {
      result = { ok: false, reason: (err as Error)?.message || 'the wallet request failed' };
    }
    settleWallet(result);
  }, [settleWallet, walletRequest]);

  const dismissWallet = useCallback(() => {
    settleWallet({ ok: false, reason: 'you declined the wallet signature' });
  }, [settleWallet]);

  // New live data while the call is up: announce the winner after reveal (Req 10.5).
  const snapshot = options.snapshot;
  useEffect(() => {
    if (!active.current || !snapshot) return;
    const out = step(conv.current, { type: 'update', snapshot, now: opts.current.now() });
    if (out.lines.length === 0) return;
    setConv(out.state);
    enqueue(() => say(out.lines));
  }, [snapshot, enqueue, say, setConv]);

  return useMemo(
    () => ({
      transcript,
      interim,
      listening,
      agentSpeaking,
      thinking,
      muted,
      micError,
      pending,
      walletRequest,
      recognitionSupported,
      levels,
      start,
      end,
      interrupt,
      toggleMute,
      submitText,
      signWallet,
      dismissWallet,
    }),
    [
      transcript,
      interim,
      listening,
      agentSpeaking,
      thinking,
      muted,
      micError,
      pending,
      walletRequest,
      recognitionSupported,
      start,
      end,
      interrupt,
      toggleMute,
      submitText,
      signWallet,
      dismissWallet,
    ],
  );
}

export type VoiceCall = ReturnType<typeof useVoiceCall>;
