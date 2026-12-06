/**
 * One interface for every phone carrier (docs/phone-addendum.md): place a call, hang it up, and,
 * for streaming carriers, translate their media WebSocket into neutral events.
 *
 * Carriers in the order Ash settled on (Dec 6, 11:15 IST):
 *   twilio  Twilio trial, <Gather input="speech"> turns (the proven India path, no streaming)
 *   exotel  Exotel AgentStream bidirectional WebSocket, or an Exotel flow with DTMF turns
 *   vonage  Vonage Voice API, NCCO connect to a websocket (audio/l16;rate=16000)
 *   telnyx  Telnyx Call Control with bidirectional RTP media streaming (PCMU 8 kHz)
 *
 * A MediaAdapter is pure protocol: frames in, neutral events out, PCM in, frames out. It does no
 * I/O, so each carrier's protocol is tested against fixtures (test/phone/providers/*).
 */
import type { IncomingMessage } from 'node:http';

export type ProviderName = 'twilio' | 'exotel' | 'vonage' | 'telnyx';

/** Fallback order when PHONE_PROVIDER is unset: the first configured carrier wins. */
export const PROVIDER_ORDER: readonly ProviderName[] = ['twilio', 'exotel', 'vonage', 'telnyx'];

export interface PlaceCallRequest {
  /** E.164 number to ring (MY_PHONE). */
  to: string;
  loanId: string;
  /** Per-call secret the carrier must present when it opens our media socket. */
  streamToken: string;
}

export interface PlacedCall {
  /** Carrier call id (Exotel CallSid, Vonage uuid, Telnyx call_control_id, Twilio CallSid). */
  callId: string;
  /** How the call talks: 'stream' (WebSocket audio), 'flow' (Exotel DTMF turns) or 'gather' (Twilio speech turns). */
  mode: 'stream' | 'flow' | 'gather';
  /** Set when the carrier refused the first choice and a fallback ran (logged and in the transcript). */
  fallbackReason?: string;
}

/** A carrier's REST side. */
export interface PhoneProvider {
  readonly name: ProviderName;
  placeCall(req: PlaceCallRequest): Promise<PlacedCall>;
  hangup(callId: string): Promise<void>;
  /** Present for carriers that stream audio over a WebSocket to us. */
  readonly media?: MediaEndpoint;
}

export interface MediaEndpoint {
  /** Our WebSocket path, for example /exotel/media. */
  readonly path: string;
  /**
   * Checks the opening handshake. Returns the stream token it carried (query `t` or an
   * Authorization header) or null to refuse with 403.
   */
  tokenOf(req: IncomingMessage): string | null;
  createAdapter(): MediaAdapter;
}

/** Neutral media events, whatever the carrier. */
export type MediaEvent =
  | {
      type: 'start';
      /** Carrier call id when the socket tells us; otherwise our own call ref from the URL or headers. */
      callId: string | null;
      streamId: string | null;
      sampleRate: number;
      /** Custom values we attached when placing the call (loan id, call ref). */
      params: Record<string, string>;
      from: string | null;
      to: string | null;
    }
  | { type: 'audio'; pcm: Int16Array }
  | { type: 'dtmf'; digit: string }
  /** Playback reached a mark (Exotel/Telnyx `mark`, Vonage `websocket:notify`). */
  | { type: 'mark'; name: string }
  | { type: 'cleared' }
  | { type: 'stop'; reason: string }
  | { type: 'error'; message: string };

/** A frame to write to the socket: text frames are JSON strings, binary frames are Buffers. */
export type OutFrame = string | Buffer;

export interface MediaAdapter {
  /** Sample rate of the PCM this adapter takes in `audio()` and gives in `audio` events. Known after `start`. */
  readonly sampleRate: number;
  /** One socket message. Unknown or malformed frames give no events and never throw. */
  receive(data: Buffer | string, isBinary: boolean): MediaEvent[];
  /** Frames that play `pcm` (at `sampleRate`) to the caller. */
  audio(pcm: Int16Array): OutFrame[];
  /** Frames that ask for a `mark` event once everything queued before them has played. */
  mark(name: string): OutFrame[];
  /** Frames that drop all queued audio at once (barge-in). */
  clear(): OutFrame[];
}
