/**
 * Decision_Record codec: a Rescuer_Agent's public, tamper-evident record of why it bid (or did not
 * bid) in one Rescue_Round (Requirement 25).
 *
 * A Decision_Record is canonical compact JSON (fixed key order, no whitespace), UTF-8 encoded.
 * Big integers (round id, WAD health factor, WAD price, debt) travel as decimal strings so nothing
 * loses precision. The agent seals the bytes with tlock to the same drand round as its bid
 * ({@link sealDecisionRecord}) and posts a {@link SealedDecisionMessage} to the Decision_Topic
 * before the round end time, so nobody can read any decision until the round's beacon is
 * published (Requirement 25.4). After that, anyone can open it with {@link openDecisionRecord}.
 *
 * Record fields:
 *
 * - `version`: 1.
 * - `roundId`: the pool's round id.
 * - `agent`: the agent's EVM address (the bidder) or Hedera account id.
 * - `inputs`: the live data the decision used: `hf` (WAD), `price` (WAD, debt units per collateral
 *   unit), `debt` (18-decimal tUSD), `maxFeeBps` (the round's snapshot Max_Rescue_Fee) and an
 *   optional `volatility` (annualised, as a fraction: 0.6 is 60 %).
 * - `decision`: `'bid'` or `'no_bid'`. `feeBps` is present exactly when the decision is `'bid'`.
 * - `source`: `'llm'` (the LLM's fee, inside Fee_Bounds), `'llm_clamped'` (the LLM's fee was
 *   outside Fee_Bounds and the nearest bound was used, Requirement 25.5) or `'deterministic'`
 *   (the strategy's fallback, Requirement 25.6).
 * - `rationale`: at most {@link MAX_RATIONALE_CHARS} characters.
 * - `model`, `tokenCost`: the LLM model id and token usage with its cost, when an LLM was called.
 *
 * Requirements 25.3, 25.4, 25.5, 25.6 and 25.8.
 *
 * @module decisionRecord
 */
import type { ChainClient } from 'tlock-js';
import { openBid, sealBid, sealedRound } from './seal.js';

/** Version written in every Decision_Record. */
export const DECISION_RECORD_VERSION = 1;

/** Longest rationale allowed, in characters (UTF-16 code units, as `String.length` counts). */
export const MAX_RATIONALE_CHARS = 280;

/** Longest model id accepted. */
export const MAX_MODEL_CHARS = 100;

/** Largest fee in basis points. */
const MAX_FEE_BPS = 10_000;
const UINT256_MAX = (1n << 256n) - 1n;
const DECIMAL_RE = /^(0|[1-9][0-9]{0,77})$/;
const EVM_ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
const ACCOUNT_ID_RE = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/;

/** TextEncoder and TextDecoder from the runtime (the package targets ES2022 with no DOM or Node typings). */
const runtime = globalThis as unknown as {
  TextEncoder: new () => { encode(input: string): Uint8Array };
  TextDecoder: new (label: string, options: { fatal: boolean }) => { decode(input: Uint8Array): string };
};

/** Where the chosen fee came from. */
export type DecisionSource = 'llm' | 'llm_clamped' | 'deterministic';

/** The two possible decisions. */
export type DecisionKind = 'bid' | 'no_bid';

/** The live data a decision was based on. */
export type DecisionInputs = {
  /** Health_Factor at decision time, WAD. */
  hf: bigint;
  /** Collateral price, WAD (debt units per whole collateral unit). */
  price: bigint;
  /** Loan debt, 18-decimal tUSD. */
  debt: bigint;
  /** The round's snapshot Max_Rescue_Fee, bps. */
  maxFeeBps: number;
  /** Annualised volatility as a fraction (0.6 is 60 %), when the strategy used one. */
  volatility?: number;
};

/** LLM token usage and its cost, logged to the Agent_Ledger as an inference cost. */
export type TokenCost = {
  inputTokens: number;
  outputTokens: number;
  /** Cost in millionths of a US dollar (integer). */
  costUsdMicros: number;
};

/** One Rescuer_Agent decision for one Rescue_Round. */
export type DecisionRecord = {
  version: 1;
  roundId: bigint;
  agent: string;
  inputs: DecisionInputs;
  decision: DecisionKind;
  /** Present exactly when `decision === 'bid'`. Integer bps. */
  feeBps?: number;
  source: DecisionSource;
  rationale: string;
  model?: string;
  tokenCost?: TokenCost;
};

/** Machine-readable reason a Decision_Record is invalid. */
export type DecisionRecordErrorCode = 'INVALID_INPUT' | 'BAD_UTF8' | 'BAD_JSON' | 'INVALID_RECORD';

/** Result of {@link decodeDecisionRecord}. Never thrown. */
export type DecodeDecisionResult =
  | { ok: true; record: DecisionRecord }
  | { ok: false; code: DecisionRecordErrorCode; error: string };

/** Thrown by {@link encodeDecisionRecord} for a record that cannot be encoded. */
export class DecisionRecordError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DecisionRecordError';
  }
}

// ---------------------------------------------------------------------------------------------
// Validation (shared by encode and decode)
// ---------------------------------------------------------------------------------------------

const RECORD_KEYS = ['version', 'roundId', 'agent', 'inputs', 'decision', 'feeBps', 'source', 'rationale', 'model', 'tokenCost'];
const REQUIRED_KEYS = ['version', 'roundId', 'agent', 'inputs', 'decision', 'source', 'rationale'];
const INPUT_KEYS = ['hf', 'price', 'debt', 'maxFeeBps', 'volatility'];
const TOKEN_KEYS = ['inputTokens', 'outputTokens', 'costUsdMicros'];
const SOURCES: readonly DecisionSource[] = ['llm', 'llm_clamped', 'deterministic'];

type Wire = Record<string, unknown>;

function isRecord(x: unknown): x is Record<string, unknown> {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}

function isBps(x: unknown): x is number {
  return typeof x === 'number' && Number.isInteger(x) && x >= 0 && x <= MAX_FEE_BPS;
}

function isSafeUint(x: unknown): x is number {
  return typeof x === 'number' && Number.isSafeInteger(x) && x >= 0;
}

function isUint256(x: unknown): x is bigint {
  return typeof x === 'bigint' && x >= 0n && x <= UINT256_MAX;
}

function unknownKey(obj: Record<string, unknown>, allowed: readonly string[]): string | undefined {
  return Object.keys(obj).find((k) => !allowed.includes(k));
}

/** A rationale is at most 280 characters with no control characters (use {@link toRationale} to clean text). */
function rationaleError(x: unknown): string | null {
  if (typeof x !== 'string') return 'rationale must be a string';
  if (x.length > MAX_RATIONALE_CHARS) return `rationale must be at most ${MAX_RATIONALE_CHARS} characters, got ${x.length}`;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(x)) return 'rationale must not contain control characters';
  return null;
}

/** Checks a record in its decoded (bigint) form. Returns an error string or null. */
function recordError(r: unknown): string | null {
  if (!isRecord(r)) return 'record must be an object';
  const extra = unknownKey(r, RECORD_KEYS);
  if (extra !== undefined) return `unexpected field "${extra}"`;
  for (const key of REQUIRED_KEYS) if (r[key] === undefined) return `missing field "${key}"`;
  if (r['version'] !== DECISION_RECORD_VERSION) return `unsupported version ${String(r['version'])}, expected 1`;
  if (!isUint256(r['roundId'])) return 'roundId must be a uint256 bigint';
  const agent = r['agent'];
  if (typeof agent !== 'string' || !(EVM_ADDRESS_RE.test(agent) || ACCOUNT_ID_RE.test(agent))) {
    return 'agent must be a 0x-prefixed 20-byte address or a Hedera account id like 0.0.1234';
  }
  const inputs = r['inputs'];
  if (!isRecord(inputs)) return 'inputs must be an object';
  const extraInput = unknownKey(inputs, INPUT_KEYS);
  if (extraInput !== undefined) return `inputs: unexpected field "${extraInput}"`;
  for (const key of ['hf', 'price', 'debt'] as const) {
    if (!isUint256(inputs[key])) return `inputs.${key} must be a uint256 bigint`;
  }
  if (!isBps(inputs['maxFeeBps'])) return `inputs.maxFeeBps must be an integer from 0 to ${MAX_FEE_BPS}`;
  const vol = inputs['volatility'];
  if (vol !== undefined && !(typeof vol === 'number' && Number.isFinite(vol) && vol >= 0)) {
    return 'inputs.volatility must be a finite number at or above 0';
  }
  const decision = r['decision'];
  if (decision !== 'bid' && decision !== 'no_bid') return 'decision must be "bid" or "no_bid"';
  const fee = r['feeBps'];
  if (decision === 'bid' && !isBps(fee)) return `feeBps must be an integer from 0 to ${MAX_FEE_BPS} when decision is "bid"`;
  if (decision === 'no_bid' && fee !== undefined) return 'feeBps must be absent when decision is "no_bid"';
  if (!SOURCES.includes(r['source'] as DecisionSource)) return 'source must be "llm", "llm_clamped" or "deterministic"';
  const rationale = rationaleError(r['rationale']);
  if (rationale) return rationale;
  const model = r['model'];
  if (model !== undefined && !(typeof model === 'string' && model.length >= 1 && model.length <= MAX_MODEL_CHARS)) {
    return `model must be a non-empty string of at most ${MAX_MODEL_CHARS} characters`;
  }
  const cost = r['tokenCost'];
  if (cost !== undefined) {
    if (!isRecord(cost)) return 'tokenCost must be an object';
    const extraCost = unknownKey(cost, TOKEN_KEYS);
    if (extraCost !== undefined) return `tokenCost: unexpected field "${extraCost}"`;
    for (const key of TOKEN_KEYS) {
      if (!isSafeUint(cost[key])) return `tokenCost.${key} must be a non-negative safe integer`;
    }
  }
  return null;
}

/** Builds the canonical wire object (fixed key order, bigints as decimal strings). */
function toWire(r: DecisionRecord): Wire {
  const inputs: Wire = {
    hf: r.inputs.hf.toString(),
    price: r.inputs.price.toString(),
    debt: r.inputs.debt.toString(),
    maxFeeBps: r.inputs.maxFeeBps,
  };
  if (r.inputs.volatility !== undefined) inputs['volatility'] = r.inputs.volatility === 0 ? 0 : r.inputs.volatility;
  const wire: Wire = {
    version: r.version,
    roundId: r.roundId.toString(),
    agent: r.agent,
    inputs,
    decision: r.decision,
  };
  if (r.feeBps !== undefined) wire['feeBps'] = r.feeBps;
  wire['source'] = r.source;
  wire['rationale'] = r.rationale;
  if (r.model !== undefined) wire['model'] = r.model;
  if (r.tokenCost !== undefined) {
    wire['tokenCost'] = {
      inputTokens: r.tokenCost.inputTokens,
      outputTokens: r.tokenCost.outputTokens,
      costUsdMicros: r.tokenCost.costUsdMicros,
    };
  }
  return wire;
}

/** Parses a decimal string field into a bigint, or returns undefined if it is not canonical. */
function decimal(x: unknown): bigint | undefined {
  return typeof x === 'string' && DECIMAL_RE.test(x) ? BigInt(x) : undefined;
}

/** Converts a parsed wire object back into a record (bigints restored). Unvalidated. */
function fromWire(w: Record<string, unknown>): unknown {
  const inputsWire = w['inputs'];
  let inputs: unknown = inputsWire;
  if (isRecord(inputsWire)) {
    inputs = { ...inputsWire, hf: decimal(inputsWire['hf']), price: decimal(inputsWire['price']), debt: decimal(inputsWire['debt']) };
  }
  return { ...w, roundId: decimal(w['roundId']), inputs };
}

// ---------------------------------------------------------------------------------------------
// Encode and decode
// ---------------------------------------------------------------------------------------------

/**
 * Validates a Decision_Record without encoding it.
 *
 * @returns null if valid, otherwise a descriptive error.
 */
export function validateDecisionRecord(record: unknown): string | null {
  return recordError(record);
}

/**
 * Encodes a Decision_Record as canonical compact JSON.
 *
 * @throws DecisionRecordError with a descriptive message if any field is invalid.
 */
export function encodeDecisionRecordJson(record: DecisionRecord): string {
  const error = recordError(record);
  if (error) throw new DecisionRecordError(`Cannot encode Decision_Record: ${error}`);
  return JSON.stringify(toWire(record));
}

/**
 * Encodes a Decision_Record as UTF-8 bytes of its canonical JSON, ready for {@link sealDecisionRecord}.
 *
 * @throws DecisionRecordError with a descriptive message if any field is invalid.
 */
export function encodeDecisionRecord(record: DecisionRecord): Uint8Array {
  return new runtime.TextEncoder().encode(encodeDecisionRecordJson(record));
}

/**
 * Decodes a Decision_Record from UTF-8 bytes or a JSON string. Never throws.
 *
 * Rejects invalid UTF-8, invalid JSON, unknown or missing fields, non-canonical decimal strings,
 * a `feeBps` that does not match the decision, an unknown source, and a rationale over 280 characters.
 */
export function decodeDecisionRecord(input: Uint8Array | string): DecodeDecisionResult {
  let text: string;
  if (typeof input === 'string') {
    text = input;
  } else if (input instanceof Uint8Array) {
    try {
      text = new runtime.TextDecoder('utf-8', { fatal: true }).decode(input);
    } catch {
      return { ok: false, code: 'BAD_UTF8', error: 'Decision_Record bytes are not valid UTF-8' };
    }
  } else {
    return { ok: false, code: 'INVALID_INPUT', error: 'Decision_Record must be a Uint8Array or a JSON string' };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (e) {
    return { ok: false, code: 'BAD_JSON', error: `Decision_Record is not valid JSON: ${(e as Error).message}` };
  }
  if (!isRecord(parsed)) return { ok: false, code: 'INVALID_RECORD', error: 'Decision_Record must be a JSON object' };
  for (const key of ['roundId'] as const) {
    if (parsed[key] !== undefined && decimal(parsed[key]) === undefined) {
      return { ok: false, code: 'INVALID_RECORD', error: `${key} must be a canonical decimal string` };
    }
  }
  if (isRecord(parsed['inputs'])) {
    for (const key of ['hf', 'price', 'debt'] as const) {
      const value = parsed['inputs'][key];
      if (value !== undefined && decimal(value) === undefined) {
        return { ok: false, code: 'INVALID_RECORD', error: `inputs.${key} must be a canonical decimal string` };
      }
    }
  }
  const record = fromWire(parsed);
  const error = recordError(record);
  if (error) return { ok: false, code: 'INVALID_RECORD', error };
  return { ok: true, record: normalise(record as DecisionRecord) };
}

/** Rebuilds the record with only defined optional fields, in canonical key order. */
function normalise(r: DecisionRecord): DecisionRecord {
  const inputs: DecisionInputs = { hf: r.inputs.hf, price: r.inputs.price, debt: r.inputs.debt, maxFeeBps: r.inputs.maxFeeBps };
  if (r.inputs.volatility !== undefined) inputs.volatility = r.inputs.volatility;
  const out: DecisionRecord = { version: 1, roundId: r.roundId, agent: r.agent, inputs, decision: r.decision, source: r.source, rationale: r.rationale };
  if (r.feeBps !== undefined) out.feeBps = r.feeBps;
  if (r.model !== undefined) out.model = r.model;
  if (r.tokenCost !== undefined) out.tokenCost = { ...r.tokenCost };
  return out;
}

/**
 * Cuts free text down to a valid rationale: control characters become spaces, runs of whitespace
 * collapse, and the result is trimmed to {@link MAX_RATIONALE_CHARS} characters (never splitting a
 * surrogate pair).
 */
export function toRationale(text: string): string {
  // eslint-disable-next-line no-control-regex
  let s = String(text).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (s.length > MAX_RATIONALE_CHARS) {
    s = s.slice(0, MAX_RATIONALE_CHARS);
    const last = s.charCodeAt(s.length - 1);
    if (last >= 0xd800 && last <= 0xdbff) s = s.slice(0, -1);
    s = s.trimEnd();
  }
  return s;
}

// ---------------------------------------------------------------------------------------------
// Sealing and the Decision_Topic envelope
// ---------------------------------------------------------------------------------------------

/**
 * The message a Rescuer_Agent posts to the Decision_Topic: the record sealed with tlock to the
 * round's drand round. Only `roundId`, `agent` and `drandRound` are public before the beacon.
 */
export type SealedDecisionMessage = {
  type: 'sealed_decision';
  v: 1;
  roundId: string;
  agent: string;
  drandRound: number;
  ct: string;
};

/** Largest ciphertext accepted in a {@link SealedDecisionMessage}. */
export const MAX_SEALED_DECISION_CT = 8192;

/**
 * Seals a Decision_Record to a drand quicknet round (the same round as the agent's bid) and wraps
 * it in a {@link SealedDecisionMessage}.
 *
 * @throws DecisionRecordError for an invalid record; RangeError for a bad round.
 */
export async function sealDecisionRecord(
  record: DecisionRecord,
  drandRound: number,
  client?: ChainClient,
): Promise<SealedDecisionMessage> {
  const bytes = encodeDecisionRecord(record);
  const ct = client ? await sealBid(bytes, drandRound, client) : await sealBid(bytes, drandRound);
  return { type: 'sealed_decision', v: 1, roundId: record.roundId.toString(), agent: record.agent, drandRound, ct };
}

/** Result of {@link validateSealedDecisionMessage}. */
export type SealedDecisionResult = { ok: true; message: SealedDecisionMessage } | { ok: false; error: string };

/**
 * Checks a parsed Decision_Topic message. Confirms the ciphertext is locked to the round it claims,
 * without decrypting. Never throws.
 */
export function validateSealedDecisionMessage(x: unknown): SealedDecisionResult {
  if (!isRecord(x)) return { ok: false, error: 'message must be an object' };
  const extra = unknownKey(x, ['type', 'v', 'roundId', 'agent', 'drandRound', 'ct']);
  if (extra !== undefined) return { ok: false, error: `unexpected field "${extra}"` };
  if (x['type'] !== 'sealed_decision') return { ok: false, error: 'type must be "sealed_decision"' };
  if (x['v'] !== 1) return { ok: false, error: 'v must be 1' };
  const roundId = x['roundId'];
  if (typeof roundId !== 'string' || decimal(roundId) === undefined || BigInt(roundId) > UINT256_MAX) {
    return { ok: false, error: 'roundId must be a uint256 decimal string' };
  }
  const agent = x['agent'];
  if (typeof agent !== 'string' || !(EVM_ADDRESS_RE.test(agent) || ACCOUNT_ID_RE.test(agent))) {
    return { ok: false, error: 'agent must be an EVM address or Hedera account id' };
  }
  const drandRound = x['drandRound'];
  if (!isSafeUint(drandRound) || drandRound < 1) return { ok: false, error: 'drandRound must be a positive integer' };
  const ct = x['ct'];
  if (typeof ct !== 'string' || ct.length === 0 || ct.length > MAX_SEALED_DECISION_CT) {
    return { ok: false, error: `ct must be a non-empty string of at most ${MAX_SEALED_DECISION_CT} characters` };
  }
  try {
    if (sealedRound(ct) !== drandRound) return { ok: false, error: 'ct is sealed to a different drand round than drandRound' };
  } catch (e) {
    return { ok: false, error: `ct is not a sealed tlock ciphertext: ${(e as Error).message}` };
  }
  return { ok: true, message: { type: 'sealed_decision', v: 1, roundId, agent, drandRound, ct } };
}

/**
 * Opens a sealed Decision_Record once its drand round is published, and checks that the record
 * matches the envelope's round id and agent.
 *
 * @throws TooEarlyError before the round's beacon is published (Requirement 25.4);
 *   DecisionRecordError if the plaintext is not a valid record for this envelope.
 */
export async function openDecisionRecord(message: SealedDecisionMessage, client?: ChainClient): Promise<DecisionRecord> {
  const bytes = client ? await openBid(message.ct, client) : await openBid(message.ct);
  const result = decodeDecisionRecord(bytes);
  if (!result.ok) throw new DecisionRecordError(`Sealed Decision_Record is invalid: ${result.error}`);
  if (result.record.roundId.toString() !== message.roundId || result.record.agent.toLowerCase() !== message.agent.toLowerCase()) {
    throw new DecisionRecordError('Sealed Decision_Record round id or agent does not match its envelope');
  }
  return result.record;
}
