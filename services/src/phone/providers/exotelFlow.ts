/**
 * Exotel fallback when AgentStream is not enabled: a call flow built in App Bazaar, turn-based
 * like Twilio gather mode but with keypad input (Exotel flows collect DTMF, not speech).
 *
 *   Calls/connect (Url = the flow) -> Gather applet (dynamic URL: GET /exotel/gather)
 *        -> Passthru applet (GET /exotel/passthru) --200--> back to the Gather applet
 *                                                  --302--> Hangup applet
 *
 * Exotel facts used (Exotel support, "Working with Gather Applet":
 * https://support.exotel.com/support/solutions/articles/3000084635-working-with-gather-applet;
 * Passthru: https://developer.exotel.com/docs/voice-v1/applets/passthru):
 * - The Gather applet's dynamic URL gets a GET with CallSid, CallFrom, CallTo, CustomField, ... and
 *   must answer application/json within 5 s: { gather_prompt: { text }, max_input_digits,
 *   finish_on_key, input_timeout, repeat_menu, repeat_gather_prompt: { text } }.
 * - The next applet receives `digits`, wrapped in double quotes, which we trim.
 * - Passthru branches on our status: 200 is one branch, 302 the other.
 *
 * Every keypress becomes the words the borrower could say (dtmf.ts) and runs through the same
 * CallSession, so read-back, confirm and the Mandate_Guard are unchanged. Exotel speaks the
 * reply with its own text-to-speech inside the next Gather prompt.
 */
import { CallSession, type SessionDeps } from '../callSession.js';
import { AMOUNT_PROMPT, digitsToUtterance, KEYPAD_MENU, KEYPAD_MENU_SHORT } from '../dtmf.js';
import { speakable } from '../phoneTurn.js';
import type { RelayOut } from '../relayProtocol.js';

/** Exotel waits 5 s for the Gather URL and 15 s (default) for Passthru; reply well inside both. */
export const FLOW_TURN_BUDGET_MS = 3500;
export const FLOW_MAX_TURNS = 20;

export interface GatherConfig {
  gather_prompt: { text: string };
  max_input_digits: number;
  finish_on_key: string;
  input_timeout: number;
  repeat_menu: number;
  repeat_gather_prompt: { text: string };
}

interface Live {
  session: CallSession;
  out: string[];
  ended: boolean;
  turns: number;
  awaitingAmount: boolean;
  menuSaid: boolean;
  /** The goodbye is queued: the next Gather says it, the next Passthru hangs up. */
  closing: boolean;
  touched: number;
}

export interface ExotelFlowOptions {
  session: Omit<SessionDeps, 'send'>;
  /** Loan for a call we placed (looked up by CallSid). */
  loanOf(callSid: string): string | null;
  borrower: string;
  now?: () => number;
  turnBudgetMs?: number;
}

/** Spoken prompts name keys instead of words on a keypad call. */
export function keypadWording(text: string): string {
  return text
    .replace(/\bsay land it\b/gi, 'press 3 to land it')
    .replace(/\bsay confirm to proceed\b/gi, 'press 9 to confirm')
    .replace(/\bsay confirm\b/gi, 'press 9 to confirm')
    .replace(/\bsay cancel\b/gi, 'press 0 to cancel')
    .replace(/\bsay top up\b/gi, 'press 5 to top up')
    .replace(/(^|\. )press/g, (m) => m.replace('press', 'Press'));
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms).unref?.());

export class ExotelFlowCalls {
  private readonly calls = new Map<string, Live>();
  private readonly now: () => number;

  constructor(private readonly o: ExotelFlowOptions) {
    this.now = o.now ?? Date.now;
  }

  has(callSid: string): boolean {
    return this.calls.has(callSid);
  }

  /** GET /exotel/gather: the prompt for the next keypress. Starts the session on the first visit. */
  async gather(callSid: string): Promise<GatherConfig | null> {
    let live = this.calls.get(callSid);
    if (!live) {
      const loanId = this.o.loanOf(callSid);
      if (!loanId) return null;
      const out: string[] = [];
      const holder: { live?: Live } = {};
      const session = new CallSession({
        ...this.o.session,
        goodbyeDelayMs: 0,
        speakTxLink: true,
        send: (m: RelayOut) => {
          if (m.type === 'text') out.push(m.token);
          else if (holder.live) holder.live.ended = true;
        },
      });
      live = { session, out, ended: false, turns: 0, awaitingAmount: false, menuSaid: false, closing: false, touched: this.now() };
      holder.live = live;
      this.calls.set(callSid, live);
      await this.settle(
        live,
        session.handle(
          JSON.stringify({ type: 'setup', callSid, from: '', to: this.o.borrower, direction: 'outbound', customParameters: { loanId, direction: 'outbound' } }),
        ),
      );
    }
    live.touched = this.now();
    const said = live.out.splice(0).map((t) => speakable(keypadWording(t))).join(' ');
    if (live.ended) {
      // Say the goodbye, take no input, and let the Passthru hang up.
      live.closing = true;
      return { gather_prompt: { text: said || 'Goodbye.' }, max_input_digits: 1, finish_on_key: '#', input_timeout: 1, repeat_menu: 0, repeat_gather_prompt: { text: 'Goodbye.' } };
    }
    const menu = live.awaitingAmount ? AMOUNT_PROMPT : live.menuSaid ? KEYPAD_MENU_SHORT : KEYPAD_MENU;
    live.menuSaid = true;
    return {
      gather_prompt: { text: `${said} ${menu}`.trim().slice(0, 1000) },
      // One key per command; an amount takes up to 4 digits and #.
      max_input_digits: live.awaitingAmount ? 4 : 1,
      finish_on_key: '#',
      input_timeout: live.awaitingAmount ? 8 : 10,
      repeat_menu: 1,
      repeat_gather_prompt: { text: menu },
    };
  }

  /** GET /exotel/passthru with the keyed `digits`. Returns 200 to loop to the Gather applet, 302 to hang up. */
  async passthru(callSid: string, digits: string | null): Promise<200 | 302> {
    const live = this.calls.get(callSid);
    if (!live) return 302;
    if (live.closing) {
      this.end(callSid);
      return 302;
    }
    live.touched = this.now();
    live.turns += 1;
    const words = digitsToUtterance(digits, live.awaitingAmount);
    const wasAwaiting = live.awaitingAmount;
    live.awaitingAmount = false;
    if (!words) {
      live.out.push(digits ? "That key does nothing here." : "I didn't get a key press.");
    } else {
      await this.settle(live, live.session.handle(JSON.stringify({ type: 'prompt', voicePrompt: words, last: true })));
      // The agent asked "how much": the next entry is an amount.
      if (words === 'top up' && !wasAwaiting && live.out.some((t) => /how much/i.test(t))) live.awaitingAmount = true;
    }
    if (live.turns >= FLOW_MAX_TURNS && !live.ended) {
      live.out.push('That is the most this line allows for one call. I will keep watching your loan. Goodbye.');
      live.ended = true;
    }
    if (live.ended && live.out.length === 0) {
      this.end(callSid);
      return 302;
    }
    return 200;
  }

  end(callSid: string): void {
    const live = this.calls.get(callSid);
    if (!live) return;
    live.session.close();
    this.calls.delete(callSid);
  }

  private async settle(live: Live, handled: Promise<void>): Promise<void> {
    await Promise.race([handled.then(() => live.session.idle()), sleep(this.o.turnBudgetMs ?? FLOW_TURN_BUDGET_MS)]);
    await sleep(5);
  }
}
