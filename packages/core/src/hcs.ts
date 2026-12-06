/**
 * Hedera Consensus Service (HCS) transport for Soft Landing.
 *
 * Everything public about an auction travels over HCS topics:
 *
 * - The Bid_Topic carries Mayday messages (a round opened) and Sealed_Bids
 *   (tlock ciphertext). Consensus timestamps fix the order of bids, and any
 *   party can read the topic and reveal bids after the round ends.
 * - The Agent_Ledger topic carries each agent's revenue and costs, and the
 *   reasoning behind each bid decision.
 *
 * This module has three parts:
 *
 * 1. A message schema with validators that never throw ({@link validateHcsMessage},
 *    {@link decodeHcsMessage}) and a canonical compact-JSON encoder
 *    ({@link encodeHcsMessage}).
 * 2. Writers built on `@hiero-ledger/sdk`: {@link submitMessage} (with SDK
 *    chunking for messages over 1024 bytes) and {@link createTopic}. The SDK is
 *    loaded with a dynamic import, so browser code that only reads topics does
 *    not pull it into its bundle.
 * 3. A mirror-node reader that uses plain `fetch` and works in Node and the
 *    browser: {@link fetchMessages}, {@link pollTopic} and {@link ChunkAssembler}.
 *
 * {@link isLateBid} implements Requirement 6.8 with exact integer nanosecond
 * maths: a Sealed_Bid whose consensus timestamp is after the round end time is
 * invalid.
 *
 * Requirements 4.6, 6.8 and 12.3.
 *
 * @module hcs
 */
import type { Client } from '@hiero-ledger/sdk';
import type { SealedDecisionMessage } from './decisionRecord.js';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Schema version carried in the `v` field of every message. */
export const HCS_MESSAGE_VERSION = 1;

/** Public Hedera testnet mirror node REST API. */
export const MIRROR_NODE_TESTNET = 'https://testnet.mirrornode.hedera.com';

/** HashScan explorer base URL for Hedera testnet. */
export const HASHSCAN_TESTNET = 'https://hashscan.io/testnet';

/** HCS accepts at most 1024 bytes of message per transaction; larger messages are chunked. */
export const HCS_CHUNK_SIZE = 1024;

/** Largest number of chunks {@link submitMessage} will send (the SDK default maximum). */
export const HCS_MAX_CHUNKS = 20;

/** Largest chunk total the reader accepts from other submitters. Bounds memory per group. */
export const MAX_READ_CHUNKS = 100;

/** Largest tlock ciphertext string accepted in a Sealed_Bid. */
export const MAX_CIPHERTEXT_LENGTH = 16_384;

/** Largest fee in basis points (100 percent). */
export const MAX_FEE_BPS = 10_000;

/** Longest topic memo HCS accepts, in bytes. */
export const MAX_TOPIC_MEMO_BYTES = 100;

// ---------------------------------------------------------------------------
// Message schema
// ---------------------------------------------------------------------------

/**
 * A non-negative integer written as a decimal string with no sign and no
 * leading zeros, for example `"0"` or `"115792089237316195423570985008687907853269984665640564039457584007913129639935"`.
 * Used for every value that can exceed `Number.MAX_SAFE_INTEGER` (uint256 ids, token amounts).
 */
export type DecimalString = string;

/** A Hedera account id (`0.0.1234`) or a 20-byte EVM address (`0x…`). */
export type AgentId = string;

/** The auction a message belongs to. */
export type RoundKind = 'rescue' | 'liquidation';

/**
 * Published by the Watcher to the Bid_Topic when a Rescue_Round or
 * Liquidation_Auction opens (Requirement 4.6).
 *
 * - `roundId`, `loanId`: the pool's uint256 ids as {@link DecimalString}.
 * - `endTime`: round end, unix seconds (safe integer).
 * - `drandRound`: the drand quicknet round that unlocks bids sealed to `endTime`.
 */
export type MaydayMessage = {
  type: 'mayday';
  v: 1;
  roundId: DecimalString;
  loanId: DecimalString;
  endTime: number;
  drandRound: number;
  kind: RoundKind;
};

/**
 * A Sealed_Bid posted by a Rescuer_Agent or Liquidator_Agent.
 *
 * - `bidder`: the bidder's EVM address (the same address inside the Bid_Payload).
 * - `ct`: the tlock ciphertext of the Bid_Payload, as produced by tlock-js (armored age).
 */
export type SealedBidMessage = {
  type: 'bid';
  v: 1;
  roundId: DecimalString;
  bidder: string;
  ct: string;
};

/**
 * One Agent_Ledger entry: what an agent earned and spent on an action.
 *
 * - `revenue`, `costs`: integer amounts in the smallest unit of the accounting
 *   asset, as {@link DecimalString}.
 * - `txRef`: the transaction that proves the entry (Hedera transaction id or 0x hash).
 */
export type LedgerMessage = {
  type: 'ledger';
  v: 1;
  agent: AgentId;
  action: string;
  revenue: DecimalString;
  costs: DecimalString;
  txRef: string;
  /** Account that paid the revenue (Requirement 18.6). Present on revenue entries. */
  payer?: AgentId;
  /**
   * `external` when the payer is not a Project_Account, `builder_funded` when it is
   * (Requirement 18.6). Leaderboard ranking counts only `external` revenue.
   */
  revenueKind?: RevenueKind;
};

/**
 * An Agent_Identity entry (HCS-14 UAID) on the identity topic (Requirement 25.1): the agent's Hedera
 * account, ENS name and Rescue_Quote_API endpoint. `endpoint` is empty when the agent has none.
 */
export type AgentIdentityMessage = {
  type: 'agent_identity';
  v: 1;
  uaid: string;
  agent: AgentId;
  role: 'rescuer' | 'liquidator';
  ens: string;
  endpoint: string;
};

/** Whether revenue came from outside the project or from a Project_Account. */
export type RevenueKind = 'external' | 'builder_funded';

/**
 * A Fleet_Manager event on the Decision_Topic (Requirement 20.9): an agent was pruned or a
 * replacement was spawned. `netProfit` is the agent's net profit over the Pruning_Window in the
 * ledger's smallest unit, as a signed integer string.
 */
export type FleetEventMessage = {
  type: 'fleet_event';
  v: 1;
  event: 'prune' | 'spawn';
  ens: string;
  agent: AgentId;
  netProfit: string;
  strategy: string;
  txRef: string;
};

/** A JSON primitive allowed as a decision input value. Numbers must be finite. */
export type DecisionInputValue = string | number | boolean | null;

/**
 * Why an agent bid what it bid. `feeBps` is the fee or discount it chose, or
 * `null` when it decided not to bid. `inputs` holds the data it decided on.
 */
export type DecisionMessage = {
  type: 'decision';
  v: 1;
  agent: AgentId;
  roundId: DecimalString;
  inputs: Record<string, DecisionInputValue>;
  feeBps: number | null;
  rationale: string;
};

/** Every message type Soft Landing writes to HCS. */
export type HcsMessage =
  | MaydayMessage
  | SealedBidMessage
  | LedgerMessage
  | DecisionMessage
  | SealedDecisionMessage
  | FleetEventMessage
  | AgentIdentityMessage
  | CallMessage;

/** What happened on a phone call (Requirement 27.16). */
export type CallEventKind =
  | 'placed'
  | 'ringing'
  | 'answered'
  | 'heard'
  | 'said'
  | 'action'
  | 'refused'
  | 'recording'
  | 'ended'
  | 'error';

export const CALL_EVENT_KINDS: readonly CallEventKind[] = Object.freeze([
  'placed',
  'ringing',
  'answered',
  'heard',
  'said',
  'action',
  'refused',
  'recording',
  'ended',
  'error',
]);

/**
 * One Call_Event posted by the Phone_Call_Service to the Call_Topic.
 *
 * - `callId`: the Twilio Call SID (`CA…`), or a local id before Twilio returns one.
 * - `seq`: order of the event within the call, from 0.
 * - `text`: what was heard or said, or a short status note. Phone numbers are never included:
 *   the validator rejects `+` followed by 6 or more digits and any run of 10 or more digits.
 * - `intent`: the Intent type parsed from a `heard` utterance, else null.
 * - `txId`: the Hedera transaction hash or id for an `action`, or the Twilio recording SID for a
 *   `recording`, else null.
 * - `at`: event time, unix milliseconds.
 */
export type CallMessage = {
  type: 'call';
  v: 1;
  callId: string;
  loanId: DecimalString;
  seq: number;
  event: CallEventKind;
  dir: 'outbound' | 'inbound';
  text: string;
  intent: string | null;
  txId: string | null;
  at: number;
};

/** The `type` discriminator of an {@link HcsMessage}. */
export type HcsMessageType = HcsMessage['type'];

/** All message type discriminators. */
export const HCS_MESSAGE_TYPES: readonly HcsMessageType[] = Object.freeze(['mayday', 'bid', 'ledger', 'decision', 'sealed_decision', 'fleet_event', 'agent_identity', 'call']);

/** Result of {@link validateHcsMessage} and {@link decodeHcsMessage}. Never thrown. */
export type ValidateResult = { ok: true; message: HcsMessage } | { ok: false; error: string };

const DECIMAL_RE = /^(0|[1-9][0-9]{0,77})$/;
const UINT256_MAX = (1n << 256n) - 1n;
const EVM_ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
const ACCOUNT_ID_RE = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/;
const INPUT_KEY_RE = /^[A-Za-z0-9_.-]{1,64}$/;
const MAX_INPUT_KEYS = 32;
const MAX_INPUT_STRING = 256;
const MAX_RATIONALE = 1000;
const MAX_ACTION = 64;
const MAX_TX_REF = 200;

const KEYS: Readonly<Record<HcsMessageType, readonly string[]>> = {
  mayday: ['type', 'v', 'roundId', 'loanId', 'endTime', 'drandRound', 'kind'],
  bid: ['type', 'v', 'roundId', 'bidder', 'ct'],
  ledger: ['type', 'v', 'agent', 'action', 'revenue', 'costs', 'txRef'],
  decision: ['type', 'v', 'agent', 'roundId', 'inputs', 'feeBps', 'rationale'],
  call: ['type', 'v', 'callId', 'loanId', 'seq', 'event', 'dir', 'text', 'intent', 'txId', 'at'],
  sealed_decision: ['type', 'v', 'roundId', 'agent', 'drandRound', 'ct'],
  fleet_event: ['type', 'v', 'event', 'ens', 'agent', 'netProfit', 'strategy', 'txRef'],
  agent_identity: ['type', 'v', 'uaid', 'agent', 'role', 'ens', 'endpoint'],
};

/** Fields a message may carry in addition to its required {@link KEYS}. */
const OPTIONAL_KEYS: Readonly<Partial<Record<HcsMessageType, readonly string[]>>> = {
  // `flag` is the quote API's original name for revenueKind; read for compatibility, never written.
  ledger: ['payer', 'revenueKind', 'flag'],
};
const SIGNED_DECIMAL_RE = /^(0|-?[1-9][0-9]{0,77})$/;
const MAX_SEALED_CT = 8192;

const CALL_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const INTENT_NAME_RE = /^[a-z_]{1,32}$/;
export const MAX_CALL_TEXT = 600;
/** A phone number or anything that looks like one: never allowed in a Call_Event's text. */
const PHONE_LIKE_RE = /\+\s*\d[\d\s-]{5,}|\d{10,}/;

/** True if `text` contains something that looks like a phone number. */
export function looksLikePhoneNumber(text: string): boolean {
  return PHONE_LIKE_RE.test(text);
}

function isRecord(x: unknown): x is Record<string, unknown> {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}

function isDecimal(x: unknown): x is DecimalString {
  return typeof x === 'string' && DECIMAL_RE.test(x) && BigInt(x) <= UINT256_MAX;
}

function isSafeUint(x: unknown): x is number {
  return typeof x === 'number' && Number.isSafeInteger(x) && x >= 0;
}

function isAgentId(x: unknown): x is AgentId {
  return typeof x === 'string' && (ACCOUNT_ID_RE.test(x) || EVM_ADDRESS_RE.test(x));
}

function isBoundedString(x: unknown, max: number, min = 1): x is string {
  return typeof x === 'string' && x.length >= min && x.length <= max;
}

function invalid(error: string): ValidateResult {
  return { ok: false, error };
}

/** Returns an error string if `obj` has keys other than `allowed`, or lacks one of them. */
function checkKeys(obj: Record<string, unknown>, allowed: readonly string[], optional: readonly string[] = []): string | null {
  for (const key of Object.keys(obj)) {
    if (!allowed.includes(key) && !optional.includes(key)) return `unexpected field "${key}"`;
  }
  for (const key of allowed) {
    if (!Object.hasOwn(obj, key)) return `missing field "${key}"`;
  }
  return null;
}

function validateInputs(x: unknown): Record<string, DecisionInputValue> | string {
  if (!isRecord(x)) return 'inputs must be an object';
  const keys = Object.keys(x);
  if (keys.length > MAX_INPUT_KEYS) return `inputs has more than ${MAX_INPUT_KEYS} keys`;
  const entries: [string, DecisionInputValue][] = [];
  for (const key of keys.sort()) {
    if (!INPUT_KEY_RE.test(key)) return `inputs key ${JSON.stringify(key)} must match ${INPUT_KEY_RE.source}`;
    const value = x[key];
    if (value === null || typeof value === 'boolean') {
      entries.push([key, value]);
    } else if (typeof value === 'number') {
      if (!Number.isFinite(value)) return `inputs.${key} must be a finite number`;
      entries.push([key, Object.is(value, -0) ? 0 : value]);
    } else if (typeof value === 'string') {
      if (value.length > MAX_INPUT_STRING) return `inputs.${key} is longer than ${MAX_INPUT_STRING} characters`;
      entries.push([key, value]);
    } else {
      return `inputs.${key} must be a string, finite number, boolean or null`;
    }
  }
  // Object.fromEntries defines own data properties, so a "__proto__" key cannot change the prototype.
  return Object.fromEntries(entries);
}

/**
 * Checks that `x` is a well-formed {@link HcsMessage} and returns it in
 * canonical form (fixed key order, sorted `inputs` keys). Never throws.
 *
 * Rejects unknown types, any `v` other than 1, missing or extra fields,
 * malformed decimal strings (sign, leading zeros, above uint256), unsafe or
 * negative integers, bad addresses or account ids, `feeBps` outside 0 to
 * 10000, and oversized strings.
 */
export function validateHcsMessage(x: unknown): ValidateResult {
  if (!isRecord(x)) return invalid('message must be a JSON object');
  const type = x['type'];
  if (typeof type !== 'string' || !Object.hasOwn(KEYS, type)) {
    return invalid(`unknown message type ${JSON.stringify(type)}`);
  }
  const keyError = checkKeys(x, KEYS[type as HcsMessageType], OPTIONAL_KEYS[type as HcsMessageType] ?? []);
  if (keyError) return invalid(`${type}: ${keyError}`);
  if (x['v'] !== HCS_MESSAGE_VERSION) return invalid(`${type}: unsupported version ${JSON.stringify(x['v'])}, expected 1`);

  switch (type as HcsMessageType) {
    case 'mayday': {
      const { roundId, loanId, endTime, drandRound, kind } = x;
      if (!isDecimal(roundId)) return invalid('mayday: roundId must be a uint256 decimal string');
      if (!isDecimal(loanId)) return invalid('mayday: loanId must be a uint256 decimal string');
      if (!isSafeUint(endTime)) return invalid('mayday: endTime must be a non-negative safe integer (unix seconds)');
      if (!isSafeUint(drandRound) || drandRound < 1) return invalid('mayday: drandRound must be a positive safe integer');
      if (kind !== 'rescue' && kind !== 'liquidation') return invalid('mayday: kind must be "rescue" or "liquidation"');
      return { ok: true, message: { type: 'mayday', v: 1, roundId, loanId, endTime, drandRound, kind } };
    }
    case 'bid': {
      const { roundId, bidder, ct } = x;
      if (!isDecimal(roundId)) return invalid('bid: roundId must be a uint256 decimal string');
      if (typeof bidder !== 'string' || !EVM_ADDRESS_RE.test(bidder)) return invalid('bid: bidder must be a 0x-prefixed 20-byte address');
      if (!isBoundedString(ct, MAX_CIPHERTEXT_LENGTH)) return invalid(`bid: ct must be a non-empty string of at most ${MAX_CIPHERTEXT_LENGTH} characters`);
      return { ok: true, message: { type: 'bid', v: 1, roundId, bidder, ct } };
    }
    case 'ledger': {
      const { agent, action, revenue, costs, txRef } = x;
      if (!isAgentId(agent)) return invalid('ledger: agent must be a Hedera account id or EVM address');
      if (!isBoundedString(action, MAX_ACTION)) return invalid(`ledger: action must be a non-empty string of at most ${MAX_ACTION} characters`);
      if (!isDecimal(revenue)) return invalid('ledger: revenue must be a non-negative integer decimal string');
      if (!isDecimal(costs)) return invalid('ledger: costs must be a non-negative integer decimal string');
      if (!isBoundedString(txRef, MAX_TX_REF)) return invalid(`ledger: txRef must be a non-empty string of at most ${MAX_TX_REF} characters`);
      const { payer, flag } = x;
      if (flag !== undefined && x['revenueKind'] !== undefined && flag !== x['revenueKind']) {
        return invalid('ledger: flag and revenueKind disagree');
      }
      const revenueKind = x['revenueKind'] ?? flag;
      if (payer !== undefined && !isAgentId(payer)) return invalid('ledger: payer must be a Hedera account id or EVM address');
      if (revenueKind !== undefined && revenueKind !== 'external' && revenueKind !== 'builder_funded') {
        return invalid('ledger: revenueKind must be "external" or "builder_funded"');
      }
      const ledger: LedgerMessage = { type: 'ledger', v: 1, agent, action, revenue, costs, txRef };
      if (payer !== undefined) ledger.payer = payer;
      if (revenueKind !== undefined) ledger.revenueKind = revenueKind;
      return { ok: true, message: ledger };
    }
    case 'decision': {
      const { agent, roundId, feeBps, rationale } = x;
      if (!isAgentId(agent)) return invalid('decision: agent must be a Hedera account id or EVM address');
      if (!isDecimal(roundId)) return invalid('decision: roundId must be a uint256 decimal string');
      const inputs = validateInputs(x['inputs']);
      if (typeof inputs === 'string') return invalid(`decision: ${inputs}`);
      if (feeBps !== null && (!isSafeUint(feeBps) || feeBps > MAX_FEE_BPS)) {
        return invalid(`decision: feeBps must be an integer from 0 to ${MAX_FEE_BPS}, or null for no bid`);
      }
      if (!isBoundedString(rationale, MAX_RATIONALE, 0)) return invalid(`decision: rationale must be a string of at most ${MAX_RATIONALE} characters`);
      return { ok: true, message: { type: 'decision', v: 1, agent, roundId, inputs, feeBps, rationale } };
    }
    case 'sealed_decision': {
      const { roundId, agent, drandRound, ct } = x;
      if (!isDecimal(roundId)) return invalid('sealed_decision: roundId must be a uint256 decimal string');
      if (!isAgentId(agent)) return invalid('sealed_decision: agent must be a Hedera account id or EVM address');
      if (!isSafeUint(drandRound) || drandRound < 1) return invalid('sealed_decision: drandRound must be a positive safe integer');
      if (!isBoundedString(ct, MAX_SEALED_CT)) return invalid(`sealed_decision: ct must be a non-empty string of at most ${MAX_SEALED_CT} characters`);
      return { ok: true, message: { type: 'sealed_decision', v: 1, roundId, agent, drandRound, ct } };
    }
    case 'agent_identity': {
      const { uaid, agent, role, ens, endpoint } = x;
      if (!isBoundedString(uaid, 400) || !uaid.startsWith('uaid:')) return invalid('agent_identity: uaid must be a uaid: string of at most 400 characters');
      if (!isAgentId(agent)) return invalid('agent_identity: agent must be a Hedera account id or EVM address');
      if (role !== 'rescuer' && role !== 'liquidator') return invalid('agent_identity: role must be "rescuer" or "liquidator"');
      if (!isBoundedString(ens, 255, 0)) return invalid('agent_identity: ens must be a string of at most 255 characters');
      if (!isBoundedString(endpoint, 300, 0)) return invalid('agent_identity: endpoint must be a string of at most 300 characters');
      return { ok: true, message: { type: 'agent_identity', v: 1, uaid, agent, role, ens, endpoint } };
    }
    case 'fleet_event': {
      const { event, ens, agent, netProfit, strategy, txRef } = x;
      if (event !== 'prune' && event !== 'spawn') return invalid('fleet_event: event must be "prune" or "spawn"');
      if (!isBoundedString(ens, 255)) return invalid('fleet_event: ens must be a non-empty string of at most 255 characters');
      if (!isAgentId(agent)) return invalid('fleet_event: agent must be a Hedera account id or EVM address');
      if (typeof netProfit !== 'string' || !SIGNED_DECIMAL_RE.test(netProfit)) return invalid('fleet_event: netProfit must be a signed integer decimal string');
      if (!isBoundedString(strategy, 200, 0)) return invalid('fleet_event: strategy must be a string of at most 200 characters');
      if (!isBoundedString(txRef, MAX_TX_REF, 0)) return invalid(`fleet_event: txRef must be a string of at most ${MAX_TX_REF} characters`);
      return { ok: true, message: { type: 'fleet_event', v: 1, event, ens, agent, netProfit, strategy, txRef } };
    }
    case 'call': {
      const { callId, loanId, seq, event, dir, text, intent, txId, at } = x;
      if (typeof callId !== 'string' || !CALL_ID_RE.test(callId)) return invalid(`call: callId must match ${CALL_ID_RE.source}`);
      if (!isDecimal(loanId)) return invalid('call: loanId must be a uint256 decimal string');
      if (!isSafeUint(seq)) return invalid('call: seq must be a non-negative safe integer');
      if (typeof event !== 'string' || !(CALL_EVENT_KINDS as readonly string[]).includes(event)) {
        return invalid(`call: event must be one of ${CALL_EVENT_KINDS.join(', ')}`);
      }
      if (dir !== 'outbound' && dir !== 'inbound') return invalid('call: dir must be "outbound" or "inbound"');
      if (!isBoundedString(text, MAX_CALL_TEXT, 0)) return invalid(`call: text must be a string of at most ${MAX_CALL_TEXT} characters`);
      if (looksLikePhoneNumber(text)) return invalid('call: text must not contain a phone number');
      if (intent !== null && (typeof intent !== 'string' || !INTENT_NAME_RE.test(intent))) return invalid('call: intent must be an Intent type or null');
      if (txId !== null && !isBoundedString(txId, MAX_TX_REF)) return invalid(`call: txId must be null or a string of at most ${MAX_TX_REF} characters`);
      if (!isSafeUint(at)) return invalid('call: at must be a non-negative safe integer (unix ms)');
      return {
        ok: true,
        message: { type: 'call', v: 1, callId, loanId, seq, event: event as CallEventKind, dir, text, intent, txId, at },
      };
    }
  }
}

/**
 * Encodes a message as canonical compact JSON (fixed key order, no whitespace).
 *
 * @throws TypeError if the message fails {@link validateHcsMessage}. Encoding an
 *   invalid message is a bug in the caller.
 */
export function encodeHcsMessage(msg: HcsMessage): string {
  const result = validateHcsMessage(msg);
  if (!result.ok) throw new TypeError(`Cannot encode HCS message: ${result.error}`);
  return JSON.stringify(result.message);
}

/** Parses JSON text and validates it as an {@link HcsMessage}. Never throws. */
export function decodeHcsMessage(text: string): ValidateResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (e) {
    return invalid(`not valid JSON: ${(e as Error).message}`);
  }
  return validateHcsMessage(parsed);
}

// ---------------------------------------------------------------------------
// Runtime helpers (the package targets ES2022 with no DOM or Node typings)
// ---------------------------------------------------------------------------

/** The subset of `AbortSignal` this module uses. Both DOM and Node signals match. */
export type AbortSignalLike = {
  readonly aborted: boolean;
  addEventListener(type: 'abort', listener: () => void, options?: { once?: boolean }): void;
  removeEventListener(type: 'abort', listener: () => void): void;
};

/** The subset of `fetch` this module uses. Pass your own for tests or custom transports. */
export type FetchLike = (
  url: string,
  init?: { signal?: AbortSignalLike; headers?: Record<string, string> },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

type Runtime = {
  fetch?: FetchLike;
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  TextEncoder: new () => { encode(input: string): Uint8Array };
  TextDecoder: new (label: string, options: { fatal: boolean }) => { decode(input: Uint8Array): string };
};

const runtime = globalThis as unknown as Runtime;

function utf8Encode(text: string): Uint8Array {
  return new runtime.TextEncoder().encode(text);
}

/** Strict UTF-8 decode. Returns null on invalid byte sequences. */
function utf8Decode(bytes: Uint8Array): string | null {
  try {
    return new runtime.TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

const B64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_LOOKUP: ReadonlyMap<string, number> = new Map([...B64_ALPHABET].map((c, i) => [c, i]));
const B64_RE = /^[A-Za-z0-9+/]*={0,2}$/;

/** Strict standard base64 decode (with padding). Returns null on malformed input. */
function base64ToBytes(text: string): Uint8Array | null {
  if (text.length % 4 !== 0 || !B64_RE.test(text)) return null;
  const padding = text.endsWith('==') ? 2 : text.endsWith('=') ? 1 : 0;
  const out = new Uint8Array((text.length / 4) * 3 - padding);
  let o = 0;
  for (let i = 0; i < text.length; i += 4) {
    let n = 0;
    for (let j = 0; j < 4; j++) {
      const c = text[i + j]!;
      n = (n << 6) | (c === '=' ? 0 : B64_LOOKUP.get(c)!);
    }
    if (o < out.length) out[o++] = (n >> 16) & 0xff;
    if (o < out.length) out[o++] = (n >> 8) & 0xff;
    if (o < out.length) out[o++] = n & 0xff;
  }
  return out;
}

function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Timestamps, ids and links
// ---------------------------------------------------------------------------

const TIMESTAMP_RE = /^([0-9]+)(?:\.([0-9]{1,9}))?$/;
const NANOS_PER_SECOND = 1_000_000_000n;

/**
 * Converts a Hedera consensus timestamp (`"seconds.nanos"`, for example
 * `"1764762000.000000001"`) to integer nanoseconds. A fraction shorter than 9
 * digits is read as a decimal fraction (`"1.5"` is 1.5 s). Returns null for
 * anything else. No floating point is involved.
 */
export function timestampToNanos(timestamp: string): bigint | null {
  if (typeof timestamp !== 'string') return null;
  const match = TIMESTAMP_RE.exec(timestamp);
  if (!match) return null;
  const fraction = (match[2] ?? '').padEnd(9, '0');
  return BigInt(match[1]!) * NANOS_PER_SECOND + BigInt(fraction);
}

function endTimeToNanos(endTimeSec: number | bigint | string): bigint {
  if (typeof endTimeSec === 'bigint' && endTimeSec >= 0n) return endTimeSec * NANOS_PER_SECOND;
  if (typeof endTimeSec === 'number' && Number.isSafeInteger(endTimeSec) && endTimeSec >= 0) {
    return BigInt(endTimeSec) * NANOS_PER_SECOND;
  }
  if (typeof endTimeSec === 'string' && /^[0-9]+$/.test(endTimeSec)) return BigInt(endTimeSec) * NANOS_PER_SECOND;
  throw new RangeError(`endTimeSec must be a non-negative integer number of seconds, got ${String(endTimeSec)}`);
}

/**
 * True if a Sealed_Bid reached consensus after the round end time, so the
 * Settler must treat it as invalid (Requirement 6.8).
 *
 * A bid at exactly `endTimeSec.000000000` is on time; one nanosecond later is
 * late. The comparison uses bigint nanoseconds, never floats. A bid whose
 * consensus timestamp cannot be parsed is treated as late (fail closed).
 *
 * @param bidMsg - Anything with a mirror-node consensus timestamp, normally a
 *   {@link ReceivedMessage} carrying a {@link SealedBidMessage}. For a chunked
 *   message this is the timestamp of the last chunk to reach consensus.
 * @param endTimeSec - Round end time in unix seconds.
 * @throws RangeError if `endTimeSec` is not a non-negative integer.
 */
export function isLateBid(bidMsg: { consensusTimestamp: string }, endTimeSec: number | bigint | string): boolean {
  const end = endTimeToNanos(endTimeSec);
  const ts = timestampToNanos(bidMsg.consensusTimestamp);
  return ts === null || ts > end;
}

function assertTopicId(topicId: string): void {
  if (typeof topicId !== 'string' || !ACCOUNT_ID_RE.test(topicId)) {
    throw new TypeError(`topicId must look like 0.0.1234, got ${String(topicId)}`);
  }
}

/** HashScan page for a topic. */
export function hashscanTopicUrl(topicId: string): string {
  assertTopicId(topicId);
  return `${HASHSCAN_TESTNET}/topic/${topicId}`;
}

/** HashScan page for one topic message: `https://hashscan.io/testnet/topic/{id}/message/{seq}`. */
export function hashscanMessageUrl(topicId: string, sequenceNumber: number): string {
  assertTopicId(topicId);
  return `${HASHSCAN_TESTNET}/topic/${topicId}/message/${sequenceNumber}`;
}

const SDK_TX_ID_RE = /^((?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*))@([0-9]+)\.([0-9]{9})(?:\?scheduled)?(?:\/[0-9]+)?$/;
const MIRROR_TX_ID_RE = /^(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)-[0-9]+-[0-9]{9}$/;
const CONSENSUS_TS_RE = /^[0-9]+\.[0-9]{9}$/;

/**
 * HashScan page for a transaction.
 *
 * Accepts the SDK form `0.0.123@1764762000.123456789` (converted to the
 * mirror-node form `0.0.123-1764762000-123456789`), the mirror-node form, or
 * a consensus timestamp `1764762000.123456789`. A `?scheduled` or `/nonce`
 * suffix is dropped, so the link opens the parent transaction.
 *
 * @throws TypeError for any other input.
 */
export function hashscanTxUrl(transactionId: string): string {
  const sdk = typeof transactionId === 'string' ? SDK_TX_ID_RE.exec(transactionId) : null;
  if (sdk) {
    return `${HASHSCAN_TESTNET}/transaction/${sdk[1]}-${sdk[2]}-${sdk[3]}`;
  }
  if (typeof transactionId === 'string' && (MIRROR_TX_ID_RE.test(transactionId) || CONSENSUS_TS_RE.test(transactionId))) {
    return `${HASHSCAN_TESTNET}/transaction/${transactionId}`;
  }
  throw new TypeError(`Unrecognised transaction id ${String(transactionId)}`);
}

// ---------------------------------------------------------------------------
// Writers (@hiero-ledger/sdk)
// ---------------------------------------------------------------------------

/** Result of {@link submitMessage}. */
export type SubmitResult = {
  /** Transaction id of the first chunk, which is also the message's initial transaction id. */
  transactionId: string;
  /** Consensus timestamp at which the whole message was on the topic (the latest chunk). */
  consensusTimestamp: string;
  /** Topic sequence number of the first chunk. Matches {@link ReceivedMessage.sequenceNumber}. */
  sequenceNumber: number;
  /** Number of HCS transactions used. */
  chunks: number;
  /** HashScan link to the message. */
  hashscanUrl: string;
};

type LongLike = { toString(): string };

function formatTimestamp(ts: { seconds: LongLike; nanos: LongLike }): string {
  return `${ts.seconds.toString()}.${ts.nanos.toString().padStart(9, '0')}`;
}

/**
 * Submits a message to an HCS topic with `TopicMessageSubmitTransaction`.
 *
 * Messages over {@link HCS_CHUNK_SIZE} bytes are split by the SDK's chunking
 * (`setMaxChunks`), one transaction per 1024-byte chunk, all sharing the first
 * chunk's transaction id as `initial_transaction_id`. The reader reassembles
 * them with {@link ChunkAssembler}.
 *
 * Waits for the record of every chunk, so a failed chunk rejects the promise
 * (the SDK throws on a non-SUCCESS receipt).
 *
 * @param client - An SDK client with an operator, for example
 *   `Client.forTestnet().setOperator(id, key)`.
 * @throws TypeError if the message is invalid; RangeError if it needs more
 *   than {@link HCS_MAX_CHUNKS} chunks; SDK errors on network failure.
 */
export async function submitMessage(client: Client, topicId: string, msg: HcsMessage): Promise<SubmitResult> {
  assertTopicId(topicId);
  const bytes = utf8Encode(encodeHcsMessage(msg));
  const chunks = Math.max(1, Math.ceil(bytes.length / HCS_CHUNK_SIZE));
  if (chunks > HCS_MAX_CHUNKS) {
    throw new RangeError(`HCS message is ${bytes.length} bytes, which needs ${chunks} chunks; the limit is ${HCS_MAX_CHUNKS}`);
  }

  const { TopicMessageSubmitTransaction } = await import('@hiero-ledger/sdk');
  const tx = new TopicMessageSubmitTransaction()
    .setTopicId(topicId)
    .setMessage(bytes)
    .setChunkSize(HCS_CHUNK_SIZE)
    .setMaxChunks(chunks);
  const responses = await tx.executeAll(client);
  const records = await Promise.all(responses.map((response) => response.getRecord(client)));

  const first = records[0];
  if (!first) throw new Error('HCS submit returned no transaction responses');
  const sequence = first.receipt.topicSequenceNumber;
  if (sequence == null) throw new Error('HCS receipt has no topic sequence number');

  let latest = formatTimestamp(first.consensusTimestamp);
  for (const record of records.slice(1)) {
    const ts = formatTimestamp(record.consensusTimestamp);
    if (timestampToNanos(ts)! > timestampToNanos(latest)!) latest = ts;
  }
  const sequenceNumber = Number(sequence.toString());
  return {
    transactionId: responses[0]!.transactionId.toString(),
    consensusTimestamp: latest,
    sequenceNumber,
    chunks: records.length,
    hashscanUrl: hashscanMessageUrl(topicId, sequenceNumber),
  };
}

/** Result of {@link createTopic}. */
export type CreateTopicResult = { topicId: string; transactionId: string; hashscanUrl: string };

/**
 * Creates a public HCS topic with `TopicCreateTransaction`.
 *
 * The topic has no admin key and no submit key: nobody can delete or edit it,
 * and anyone can post. That is what a public Bid_Topic needs, because any
 * agent may bid and any party may read and reveal.
 *
 * @throws TypeError if the memo is over {@link MAX_TOPIC_MEMO_BYTES} bytes.
 */
export async function createTopic(client: Client, memo: string): Promise<CreateTopicResult> {
  if (typeof memo !== 'string' || utf8Encode(memo).length > MAX_TOPIC_MEMO_BYTES) {
    throw new TypeError(`Topic memo must be a string of at most ${MAX_TOPIC_MEMO_BYTES} bytes`);
  }
  const { TopicCreateTransaction } = await import('@hiero-ledger/sdk');
  const response = await new TopicCreateTransaction().setTopicMemo(memo).execute(client);
  const receipt = await response.getReceipt(client);
  if (!receipt.topicId) throw new Error('Topic create receipt has no topic id');
  const topicId = receipt.topicId.toString();
  return { topicId, transactionId: response.transactionId.toString(), hashscanUrl: hashscanTopicUrl(topicId) };
}

// ---------------------------------------------------------------------------
// Mirror node reader (plain fetch)
// ---------------------------------------------------------------------------

/** One message as returned by `GET /api/v1/topics/{id}/messages`. */
export type MirrorTopicMessage = {
  consensus_timestamp: string;
  message: string;
  sequence_number: number;
  topic_id?: string;
  payer_account_id?: string;
  running_hash?: string;
  chunk_info?: {
    initial_transaction_id?:
      | { account_id?: string; nonce?: number; scheduled?: boolean; transaction_valid_start?: string }
      | string
      | null;
    number?: number;
    total?: number;
  } | null;
};

/** A decoded, validated message read from a topic. */
export type ReceivedMessage<M extends HcsMessage = HcsMessage> = {
  topicId: string;
  message: M;
  /** Consensus timestamp when the whole message was on the topic (latest chunk). `"seconds.nanos"`. */
  consensusTimestamp: string;
  /** Sequence number of the first chunk (the only chunk for unchunked messages). */
  sequenceNumber: number;
  /** HashScan link built from `sequenceNumber`. */
  hashscanUrl: string;
  /** Account that paid for the message, when the mirror node reports it. */
  payerAccountId: string | null;
  /** Number of HCS chunks the message arrived in. */
  chunks: number;
};

/** Why a topic message was skipped. */
export type SkipReason = 'MALFORMED_RECORD' | 'BAD_BASE64' | 'BAD_CHUNK' | 'BAD_UTF8' | 'BAD_JSON' | 'INVALID_MESSAGE';

/** A topic message that could not be turned into a {@link ReceivedMessage}. Reported, never thrown. */
export type SkippedMessage = {
  topicId: string;
  reason: SkipReason;
  error: string;
  sequenceNumber: number | null;
  consensusTimestamp: string | null;
  hashscanUrl: string | null;
};

/** Output of {@link ChunkAssembler.push}. */
export type AssembleEvent = { kind: 'message'; message: ReceivedMessage } | { kind: 'skipped'; skipped: SkippedMessage };

type Part = { bytes: Uint8Array; consensusTimestamp: string; sequenceNumber: number; payer: string | null };
type Group = { total: number; payer: string | null; parts: Map<number, Part> };

/**
 * Turns raw mirror-node records into validated messages, reassembling chunked
 * messages. Chunks are grouped by `chunk_info.initial_transaction_id` and
 * ordered by `chunk_info.number`, so they may arrive in any consensus order.
 *
 * Safety rules:
 * - Every chunk in a group must be paid by the account in the initial
 *   transaction id, so another account cannot inject a chunk into someone
 *   else's message.
 * - Duplicate chunk numbers and inconsistent totals are skipped.
 * - At most `maxPendingGroups` incomplete groups are kept; the oldest is
 *   dropped (and reported) beyond that.
 *
 * Keep one assembler per topic for the life of a poller, so a message whose
 * chunks straddle two polls still completes.
 */
export class ChunkAssembler {
  private readonly groups = new Map<string, Group>();
  private readonly poisoned = new Set<string>();

  constructor(
    readonly topicId: string,
    private readonly maxPendingGroups = 256,
  ) {
    assertTopicId(topicId);
  }

  /** Number of chunk groups still waiting for chunks. */
  get pendingGroups(): number {
    return this.groups.size;
  }

  /** Feeds one raw record. Never throws. Returns zero or more events. */
  push(raw: unknown): AssembleEvent[] {
    if (!isRecord(raw)) return [this.skip('MALFORMED_RECORD', 'record is not an object', null, null)];
    const ts = raw['consensus_timestamp'];
    const seq = raw['sequence_number'];
    const data = raw['message'];
    const consensusTimestamp = typeof ts === 'string' && timestampToNanos(ts) !== null ? ts : null;
    const sequenceNumber = typeof seq === 'number' && Number.isSafeInteger(seq) && seq > 0 ? seq : null;
    if (consensusTimestamp === null || sequenceNumber === null || typeof data !== 'string') {
      return [this.skip('MALFORMED_RECORD', 'record lacks a valid consensus_timestamp, sequence_number or message', sequenceNumber, consensusTimestamp)];
    }
    const payerRaw = raw['payer_account_id'];
    const payer = typeof payerRaw === 'string' ? payerRaw : null;

    const bytes = base64ToBytes(data);
    const chunkInfo = isRecord(raw['chunk_info']) ? raw['chunk_info'] : null;
    const total = chunkInfo?.['total'];

    if (chunkInfo === null || total === 1) {
      if (bytes === null) return [this.skip('BAD_BASE64', 'message is not valid base64', sequenceNumber, consensusTimestamp)];
      return [this.finish([{ bytes, consensusTimestamp, sequenceNumber, payer }])];
    }

    const number = chunkInfo['number'];
    const initial = chunkInfo['initial_transaction_id'];
    const key = groupKey(initial);
    const initialAccount = isRecord(initial) && typeof initial['account_id'] === 'string' ? initial['account_id'] : null;
    if (
      key === null ||
      typeof total !== 'number' || !Number.isInteger(total) || total < 1 || total > MAX_READ_CHUNKS ||
      typeof number !== 'number' || !Number.isInteger(number) || number < 1 || number > total
    ) {
      return [this.skip('BAD_CHUNK', 'chunk_info has an invalid initial_transaction_id, number or total', sequenceNumber, consensusTimestamp)];
    }
    if (this.poisoned.has(key)) {
      return [this.skip('BAD_CHUNK', 'chunk belongs to a message that was already rejected', sequenceNumber, consensusTimestamp)];
    }
    if (initialAccount !== null && payer !== null && payer !== initialAccount) {
      return [this.skip('BAD_CHUNK', `chunk paid by ${payer} claims to belong to a message started by ${initialAccount}`, sequenceNumber, consensusTimestamp)];
    }
    if (bytes === null) {
      this.poison(key);
      return [this.skip('BAD_BASE64', 'chunk is not valid base64; dropping the whole message', sequenceNumber, consensusTimestamp)];
    }

    const events: AssembleEvent[] = [];
    let group = this.groups.get(key);
    if (!group) {
      group = { total, payer: initialAccount ?? payer, parts: new Map() };
      this.groups.set(key, group);
      events.push(...this.evictOverflow());
    }
    if (group.total !== total) {
      this.groups.delete(key);
      this.poison(key);
      events.push(this.skip('BAD_CHUNK', `chunk total ${total} disagrees with ${group.total} from earlier chunks`, sequenceNumber, consensusTimestamp));
      return events;
    }
    if (group.parts.has(number)) {
      events.push(this.skip('BAD_CHUNK', `duplicate chunk ${number} of ${total}`, sequenceNumber, consensusTimestamp));
      return events;
    }
    group.parts.set(number, { bytes, consensusTimestamp, sequenceNumber, payer });
    if (group.parts.size === total) {
      this.groups.delete(key);
      const parts: Part[] = [];
      for (let i = 1; i <= total; i++) parts.push(group.parts.get(i)!);
      events.push(this.finish(parts));
    }
    return events;
  }

  /** Decodes a complete set of parts (in chunk order) into one event. */
  private finish(parts: readonly Part[]): AssembleEvent {
    const first = parts[0]!;
    let latest = first.consensusTimestamp;
    for (const part of parts) {
      if (timestampToNanos(part.consensusTimestamp)! > timestampToNanos(latest)!) latest = part.consensusTimestamp;
    }
    const text = utf8Decode(concatBytes(parts.map((p) => p.bytes)));
    if (text === null) return this.skip('BAD_UTF8', 'message bytes are not valid UTF-8', first.sequenceNumber, latest);
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch (e) {
      return this.skip('BAD_JSON', `message is not valid JSON: ${(e as Error).message}`, first.sequenceNumber, latest);
    }
    const result = validateHcsMessage(parsed);
    if (!result.ok) return this.skip('INVALID_MESSAGE', result.error, first.sequenceNumber, latest);
    return {
      kind: 'message',
      message: {
        topicId: this.topicId,
        message: result.message,
        consensusTimestamp: latest,
        sequenceNumber: first.sequenceNumber,
        hashscanUrl: hashscanMessageUrl(this.topicId, first.sequenceNumber),
        payerAccountId: first.payer,
        chunks: parts.length,
      },
    };
  }

  private skip(reason: SkipReason, error: string, sequenceNumber: number | null, consensusTimestamp: string | null): AssembleEvent {
    return {
      kind: 'skipped',
      skipped: {
        topicId: this.topicId,
        reason,
        error,
        sequenceNumber,
        consensusTimestamp,
        hashscanUrl: sequenceNumber === null ? null : hashscanMessageUrl(this.topicId, sequenceNumber),
      },
    };
  }

  private poison(key: string): void {
    this.poisoned.add(key);
    if (this.poisoned.size > this.maxPendingGroups) {
      this.poisoned.delete(this.poisoned.values().next().value!);
    }
  }

  private evictOverflow(): AssembleEvent[] {
    const events: AssembleEvent[] = [];
    while (this.groups.size > this.maxPendingGroups) {
      const [oldKey, oldGroup] = this.groups.entries().next().value!;
      this.groups.delete(oldKey);
      const firstPart = [...oldGroup.parts.values()][0];
      events.push(
        this.skip(
          'BAD_CHUNK',
          `dropped incomplete message (${oldGroup.parts.size} of ${oldGroup.total} chunks) to bound memory`,
          firstPart?.sequenceNumber ?? null,
          firstPart?.consensusTimestamp ?? null,
        ),
      );
    }
    return events;
  }
}

/** Stable key for a chunk group's initial transaction id, or null if malformed. */
function groupKey(initial: unknown): string | null {
  if (typeof initial === 'string') return initial.length > 0 && initial.length <= 200 ? initial : null;
  if (!isRecord(initial)) return null;
  const account = initial['account_id'];
  const validStart = initial['transaction_valid_start'];
  if (typeof account !== 'string' || typeof validStart !== 'string') return null;
  const nonce = typeof initial['nonce'] === 'number' ? initial['nonce'] : 0;
  return `${account}@${validStart}/${nonce}${initial['scheduled'] === true ? '?scheduled' : ''}`;
}

/** Error for a failed mirror-node page request. The poller retries these with backoff. */
export class MirrorNodeError extends Error {
  constructor(
    message: string,
    readonly url: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'MirrorNodeError';
  }
}

/** Options shared by {@link fetchMessages} and {@link pollTopic}. */
export type MirrorOptions = {
  /** Mirror node base URL. Default {@link MIRROR_NODE_TESTNET}. */
  baseUrl?: string;
  /** Fetch implementation. Default `globalThis.fetch`. */
  fetch?: FetchLike;
  /** Page size, 1 to 100. Default 100. */
  limit?: number;
  /** Safety cap on pages followed per call. Default 1000. */
  maxPages?: number;
  /** Aborts in-flight requests. */
  signal?: AbortSignalLike;
};

/** Result of {@link fetchMessages}. */
export type FetchMessagesResult = {
  messages: ReceivedMessage[];
  skipped: SkippedMessage[];
  /** Consensus timestamp of the last raw record read. Pass it back as `afterTimestamp` to continue. */
  lastTimestamp: string | undefined;
  /** Chunk groups still incomplete at the end of the read. */
  pendingChunkGroups: number;
};

function resolveFetch(options: MirrorOptions): FetchLike {
  const f = options.fetch ?? runtime.fetch;
  if (typeof f !== 'function') throw new TypeError('No fetch implementation available; pass options.fetch');
  return options.fetch ?? ((url, init) => runtime.fetch!(url, init));
}

function firstPageUrl(base: string, topicId: string, afterTimestamp: string | undefined, limit: number): string {
  let url = `${base}/api/v1/topics/${topicId}/messages?order=asc&limit=${limit}`;
  if (afterTimestamp !== undefined) url += `&timestamp=gt:${afterTimestamp}`;
  return url;
}

/** Resolves `links.next` against the base URL. Only same-origin links are followed. */
function nextPageUrl(base: string, next: unknown): string | null {
  if (typeof next !== 'string' || next.length === 0) return null;
  if (next.startsWith('/api/')) return base + next;
  if (next.startsWith(`${base}/api/`)) return next;
  return null;
}

/**
 * Reads pages from `afterTimestamp` onward, feeding each record to `assembler`
 * and calling `onPage` after each page with the events and the page's last
 * raw timestamp.
 */
async function readPages(
  topicId: string,
  afterTimestamp: string | undefined,
  assembler: ChunkAssembler,
  options: MirrorOptions,
  onPage: (events: AssembleEvent[], lastTimestamp: string | undefined) => Promise<void> | void,
): Promise<void> {
  assertTopicId(topicId);
  if (afterTimestamp !== undefined && !TIMESTAMP_RE.test(afterTimestamp)) {
    throw new TypeError(`afterTimestamp must look like 1764762000.123456789, got ${afterTimestamp}`);
  }
  const base = (options.baseUrl ?? MIRROR_NODE_TESTNET).replace(/\/+$/, '');
  const limit = options.limit ?? 100;
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new RangeError('limit must be an integer from 1 to 100');
  const maxPages = options.maxPages ?? 1000;
  const doFetch = resolveFetch(options);

  let url: string | null = firstPageUrl(base, topicId, afterTimestamp, limit);
  const seen = new Set<string>();
  for (let page = 0; url !== null && page < maxPages; page++) {
    if (seen.has(url)) break;
    seen.add(url);
    const init: { signal?: AbortSignalLike; headers: Record<string, string> } = { headers: { accept: 'application/json' } };
    if (options.signal) init.signal = options.signal;
    const response = await doFetch(url, init);
    if (!response.ok) throw new MirrorNodeError(`Mirror node returned HTTP ${response.status}`, url, response.status);
    let body: unknown;
    try {
      body = await response.json();
    } catch (e) {
      throw new MirrorNodeError(`Mirror node returned invalid JSON: ${(e as Error).message}`, url, response.status);
    }
    if (!isRecord(body) || !Array.isArray(body['messages'])) {
      throw new MirrorNodeError('Mirror node response has no messages array', url, response.status);
    }
    const events: AssembleEvent[] = [];
    let lastTimestamp: string | undefined;
    for (const raw of body['messages'] as unknown[]) {
      events.push(...assembler.push(raw));
      const ts = isRecord(raw) ? raw['consensus_timestamp'] : undefined;
      if (typeof ts === 'string' && TIMESTAMP_RE.test(ts)) lastTimestamp = ts;
    }
    await onPage(events, lastTimestamp);
    const links = body['links'];
    url = body['messages'].length === 0 ? null : nextPageUrl(base, isRecord(links) ? links['next'] : null);
  }
}

/**
 * Reads every message on a topic after `afterTimestamp` (exclusive) from the
 * mirror node, following `links.next` until the last page.
 *
 * Calls `GET {baseUrl}/api/v1/topics/{topicId}/messages?order=asc&limit=100&timestamp=gt:{afterTimestamp}`.
 * Messages are base64-decoded, reassembled from chunks and validated.
 * Malformed records are returned in `skipped` with a reason; they never throw.
 *
 * @throws MirrorNodeError if a page request fails or returns a non-JSON body;
 *   TypeError for a malformed topic id or timestamp.
 */
export async function fetchMessages(
  topicId: string,
  afterTimestamp?: string,
  options: MirrorOptions = {},
): Promise<FetchMessagesResult> {
  const assembler = new ChunkAssembler(topicId);
  const result: FetchMessagesResult = { messages: [], skipped: [], lastTimestamp: afterTimestamp, pendingChunkGroups: 0 };
  await readPages(topicId, afterTimestamp, assembler, options, (events, lastTimestamp) => {
    for (const event of events) {
      if (event.kind === 'message') result.messages.push(event.message);
      else result.skipped.push(event.skipped);
    }
    if (lastTimestamp !== undefined) result.lastTimestamp = lastTimestamp;
  });
  result.pendingChunkGroups = assembler.pendingGroups;
  return result;
}

/** Options for {@link pollTopic}. */
export type PollOptions = MirrorOptions & {
  /** Delay between polls when healthy. Default 1000 ms. */
  intervalMs?: number;
  /** Upper bound on the backoff delay after errors. Default 30000 ms. */
  maxBackoffMs?: number;
  /** Start after this consensus timestamp. Default: the start of the topic. */
  afterTimestamp?: string;
  /** Called for each skipped record. */
  onSkipped?: (skipped: SkippedMessage) => void;
  /**
   * Called when a poll fails (with the delay before the next try) or when a
   * handler throws (with `delayMs` 0; polling carries on).
   */
  onError?: (error: unknown, info: { attempt: number; delayMs: number }) => void;
};

function sleep(ms: number, signal: AbortSignalLike | undefined): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const onAbort = (): void => {
      runtime.clearTimeout(handle);
      resolve();
    };
    const handle = runtime.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Polls a topic on the mirror node about every `intervalMs` and calls
 * `onMessage` once per validated message, in the order messages complete.
 *
 * Keeps one {@link ChunkAssembler} for its lifetime, so chunked messages that
 * span polls still complete, and advances its cursor after each page. On a
 * failed poll it waits `intervalMs × 2^attempt` (capped at `maxBackoffMs`)
 * before retrying from the same cursor. If `onMessage` throws, the error goes
 * to `onError` and polling continues; the message is not redelivered.
 *
 * Resolves when `signal` aborts. Never rejects because of network errors.
 */
export async function pollTopic(
  topicId: string,
  onMessage: (message: ReceivedMessage) => void | Promise<void>,
  options: PollOptions = {},
): Promise<void> {
  const intervalMs = options.intervalMs ?? 1000;
  const maxBackoffMs = options.maxBackoffMs ?? 30_000;
  const { signal } = options;
  const assembler = new ChunkAssembler(topicId);
  let cursor = options.afterTimestamp;
  let failures = 0;

  while (!signal?.aborted) {
    let delayMs = intervalMs;
    try {
      await readPages(topicId, cursor, assembler, options, async (events, lastTimestamp) => {
        for (const event of events) {
          if (signal?.aborted) return;
          if (event.kind === 'skipped') {
            options.onSkipped?.(event.skipped);
            continue;
          }
          try {
            await onMessage(event.message);
          } catch (error) {
            options.onError?.(error, { attempt: 0, delayMs: 0 });
          }
        }
        if (lastTimestamp !== undefined) cursor = lastTimestamp;
      });
      failures = 0;
    } catch (error) {
      if (signal?.aborted) break;
      failures += 1;
      delayMs = Math.min(intervalMs * 2 ** failures, maxBackoffMs);
      options.onError?.(error, { attempt: failures, delayMs });
    }
    await sleep(delayMs, signal);
  }
}
