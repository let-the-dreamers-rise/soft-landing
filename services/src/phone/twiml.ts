/**
 * TwiML for the Phone_Call_Service (Requirement 27.3, 27.10, 27.11). Built as escaped strings,
 * so every attribute value is XML-safe and the output is easy to snapshot in tests.
 *
 * `<Connect><ConversationRelay>` hands the call to Twilio's speech-to-text and text-to-speech;
 * our WebSocket at `url` does the thinking. The Loan id and the direction travel as
 * `<Parameter>` elements and arrive in the setup message's `customParameters`.
 */

export function xmlEscape(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

const HEADER = '<?xml version="1.0" encoding="UTF-8"?>';

/** Speech-recognition hints: the command words and the product's odd nouns. */
export const RELAY_HINTS = [
  'land it',
  'top up',
  'confirm',
  'cancel',
  'tBTC',
  'health factor',
  'rescue',
  'accept the best rescue',
  'Soft Landing',
  'liquidation',
  'liquidated',
  'collateral',
  'bids',
  'sealed bids',
  'what are the bids',
  'how is my loan',
  'what happens if I do nothing',
  'Hedera',
  'HashScan',
  'refund',
  'bonus',
];

/** Spoken by Twilio the moment the relay connects, before our first live-data reply. */
export const WELCOME_GREETING = 'Soft Landing calling, on Hedera testnet.';
export const INBOUND_GREETING = 'Soft Landing, on Hedera testnet.';

export interface RelayTwimlOptions {
  relayUrl: string;
  loanId: string;
  direction: 'outbound' | 'inbound';
  greeting?: string;
  /** Optional TTS voice; Twilio's default when unset. */
  voice?: string | null;
}

export function relayTwiml(o: RelayTwimlOptions): string {
  const attrs: [string, string][] = [
    ['url', o.relayUrl],
    ['welcomeGreeting', o.greeting ?? (o.direction === 'outbound' ? WELCOME_GREETING : INBOUND_GREETING)],
    ['welcomeGreetingInterruptible', 'none'],
    ['language', 'en-US'],
    ['interruptible', 'speech'],
    ['hints', RELAY_HINTS.join(',')],
  ];
  if (o.voice) attrs.push(['voice', o.voice]);
  const attrText = attrs.map(([k, v]) => `${k}="${xmlEscape(v)}"`).join(' ');
  const params = [
    ['loanId', o.loanId],
    ['direction', o.direction],
  ]
    .map(([k, v]) => `<Parameter name="${xmlEscape(k!)}" value="${xmlEscape(v!)}"/>`)
    .join('');
  return `${HEADER}<Response><Connect><ConversationRelay ${attrText}>${params}</ConversationRelay></Connect></Response>`;
}

/** Spoken reply then hang up: used for callers other than the Verified_Number and for setup errors. */
export function sayAndHangUp(text: string): string {
  return `${HEADER}<Response><Say>${xmlEscape(text)}</Say><Hangup/></Response>`;
}

export const NOT_YOUR_LINE = 'This line only serves the registered borrower. Goodbye.';
export const NO_LOAN = 'No loan is set up for this line yet. Open a judge loan in the cockpit first. Goodbye.';
