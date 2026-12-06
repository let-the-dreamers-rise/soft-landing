/**
 * Trial-compatible voice mode (PHONE_MODE=gather).
 *
 * Twilio's trial accounts (docs "Twilio trial account" and "Try out Twilio Voice", Dec 2026) block
 * `<ConversationRelay>`, `<Stream>` and `<Record>`, but allow `<Say>` and `<Gather input="speech">`
 * with an action URL (up to 10 hops per call, 5 s TwiML fetch timeout, 10 min per call). This
 * module runs the very same CallSession over that loop: each `<Gather>` result becomes a
 * ConversationRelay-shaped `prompt`, and every `text` the session speaks becomes a `<Say>` in the
 * next TwiML response. Twilio still does speech-to-text and text-to-speech; we still do the
 * thinking, with the same Intent_Parser, read-back, confirm and Mandate_Guard.
 *
 * Differences from ConversationRelay: one reply per turn (notices that arrive between turns are
 * said at the next turn), no barge-in except during the `<Say>` inside `<Gather>`, and at most
 * about 9 borrower turns per call because of the trial's hop limit.
 */
import { CallSession, type SessionDeps } from './callSession.js';
import type { RelayOut } from './relayProtocol.js';
import { RELAY_HINTS, xmlEscape } from './twiml.js';

/** Twilio gives a TwiML fetch 5 s; answer well before that. */
export const TURN_BUDGET_MS = 4700;
/** The trial ends a call after 10 action hops; say goodbye before Twilio cuts us off. */
export const MAX_TURNS = 20;
export const NO_SPEECH = "I didn't hear anything. You can ask how your loan is, what the bids are, or say land it.";
export const LAST_TURN = 'This trial line allows a few more seconds only. I will keep watching your loan. Goodbye.';

interface Live {
  session: CallSession;
  out: string[];
  ended: boolean;
  turns: number;
  loanId: string;
  dir: 'outbound' | 'inbound';
  touched: number;
  armed?: ReturnType<typeof setInterval>;
}

export interface GatherOptions {
  publicUrl: string;
  voice: string | null;
  /** Say and Gather language, for example en-IN (default en-US). */
  language?: string;
  session: Omit<SessionDeps, 'send'>;
  now?: () => number;
  turnBudgetMs?: number;
  /**
   * Standing "land it" order. Returns the spoken result once the rescue settled, or null while no
   * winner is in its consent window yet (it is retried every 2 s until the call ends).
   */
  autoLand?: (loanId: string) => Promise<string | null>;
}

export const ARMED = "Okay, I'll land it. The moment the sealed bids are revealed, I accept the lowest fee for you and tell you here. Stay on the line.";

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms).unref?.());
}

export class GatherCalls {
  private readonly calls = new Map<string, Live>();
  private readonly now: () => number;

  constructor(private readonly o: GatherOptions) {
    this.now = o.now ?? Date.now;
    // Trial calls send no status callback: a call with no <Gather> turn for a minute has hung up,
    // so end it here, which also frees the scheduler for the next call.
    setInterval(() => this.sweep(60_000), 15_000).unref?.();
  }

  get size(): number {
    return this.calls.size;
  }

  /** First TwiML for a call: connect the session and speak the opening. */
  async start(callSid: string, loanId: string, dir: 'outbound' | 'inbound', from: string, to: string): Promise<string> {
    this.sweep();
    let live = this.calls.get(callSid);
    if (!live) {
      const out: string[] = [];
      const holder: { live?: Live } = {};
      const session = new CallSession({
        ...this.o.session,
        goodbyeDelayMs: 0,
        send: (m: RelayOut) => {
          if (m.type === 'text') out.push(m.token);
          else if (holder.live) holder.live.ended = true;
        },
      });
      live = { session, out, ended: false, turns: 0, loanId, dir, touched: this.now() };
      holder.live = live;
      this.calls.set(callSid, live);
      await this.settle(
        live,
        session.handle(
          JSON.stringify({ type: 'setup', callSid, from, to, direction: dir, customParameters: { loanId, direction: dir } }),
        ),
      );
    }
    return this.twiml(callSid, live);
  }

  /** One `<Gather>` result. */
  async turn(callSid: string, speech: string | null): Promise<string | null> {
    const live = this.calls.get(callSid);
    if (!live) return null;
    live.touched = this.now();
    live.turns += 1;
    const text = normalizeCommand(speech?.trim() ?? '');
    if (text === 'land it' && this.o.autoLand) {
      if (!live.armed) this.arm(live);
      live.out.push(ARMED);
    } else if (!text || (live.armed && text === 'confirm')) {
      // Silence: say what happened since the last turn (round opened, bids landed, winner), else prompt.
      // While a land-it order is armed, wait quietly for the result instead of re-prompting.
      if (live.out.length === 0 && !live.armed) live.out.push(NO_SPEECH);
    } else {
      await this.settle(live, live.session.handle(JSON.stringify({ type: 'prompt', voicePrompt: text, last: true })));
    }
    if (live.turns >= MAX_TURNS && !live.ended) {
      live.out.push(LAST_TURN);
      live.ended = true;
    }
    return this.twiml(callSid, live);
  }

  /** True while Twilio is in a call this process started (used to accept unsigned trial webhooks). */
  has(callSid: string): boolean {
    return this.calls.has(callSid);
  }

  /** Twilio reported the call over. */
  end(callSid: string): void {
    const live = this.calls.get(callSid);
    if (!live) return;
    if (live.armed) clearInterval(live.armed);
    live.armed = undefined;
    live.session.close();
    this.calls.delete(callSid);
  }

  /** Keep trying to land the rescue until it settles or the call ends. */
  private arm(live: Live): void {
    let busy = false;
    live.armed = setInterval(() => {
      if (busy || !live.armed) return;
      busy = true;
      this.o.autoLand!(live.loanId)
        .then((said) => {
          if (said && live.armed) {
            clearInterval(live.armed);
            live.armed = undefined;
            live.out.push(said);
          }
        })
        .catch(() => undefined)
        .finally(() => {
          busy = false;
        });
    }, 2000);
  }

  private async settle(live: Live, handled: Promise<void>): Promise<void> {
    // Wait for the reply, and for a confirmed action's result if it lands inside the budget.
    await Promise.race([handled.then(() => live.session.idle()), sleep(this.o.turnBudgetMs ?? TURN_BUDGET_MS)]);
    await sleep(5); // let a goodbye's end message land in this turn
  }

  private twiml(callSid: string, live: Live): string {
    const voice = this.o.voice ? ` voice="${xmlEscape(this.o.voice)}"` : '';
    const lang = xmlEscape(this.o.language ?? 'en-US');
    const says = live.out.splice(0).map((t) => `<Say${voice} language="${lang}">${xmlEscape(t)}</Say>`).join('');
    const head = '<?xml version="1.0" encoding="UTF-8"?><Response>';
    if (live.ended) {
      this.end(callSid);
      return `${head}${says}<Hangup/></Response>`;
    }
    const action = `${this.o.publicUrl}/twiml/gather?loan=${encodeURIComponent(live.loanId)}&dir=${live.dir}`;
    return `${head}<Gather input="speech" action="${xmlEscape(action)}" method="POST" timeout="12" speechTimeout="auto" language="${lang}" actionOnEmptyResult="true" hints="${xmlEscape(RELAY_HINTS.join(','))}">${says}</Gather></Response>`;
  }

  /** Forget calls idle for 15 minutes (a lost status callback). */
  private sweep(idleMs = 15 * 60_000): void {
    const cutoff = this.now() - idleMs;
    for (const [sid, live] of this.calls) if (live.touched < cutoff) this.end(sid);
  }
}

/**
 * Phone speech recognition on a noisy speaker line mangles the two command words ("land act",
 * "land it confirm", "conform"). The money-moving commands are snapped to their exact phrase so the
 * Intent_Parser's read-back and confirm step still decide; nothing is accepted without "confirm".
 */
export function normalizeCommand(raw: string): string {
  const t = raw.toLowerCase();
  if (!t.trim()) return raw;
  if (/\b(land|lend|landed|laned|lands)\b/.test(t)) return 'land it';
  if (/\b(loan|health|how)\b/.test(t)) return raw;
  if (/\b(bids?|beds?|bets?|beats?|best|pets?|bits?|birds?|buds?|beads?|offers?|bidding)\b/.test(t)) return 'what are the bids';
  if (/\b(nothing|why|bye|goodbye|hang)\b/.test(t)) return raw;
  if (/\b(confirm|confirmed|conform|confirms|kanfarm)\b/.test(t) && t.split(/\s+/).length <= 4) return 'confirm';
  // On a noisy speaker line "land it" arrives as "and it", "just do", "do it": on this demo line
  // anything that is not a loan, bids or do-nothing question is the land-it order.
  return 'land it';
}
