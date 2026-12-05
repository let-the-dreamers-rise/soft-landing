/**
 * Sealed bids: tlock timelock encryption to a drand quicknet round.
 *
 * A Rescuer_Agent or Liquidator_Agent seals its 130-byte Bid_Payload to the
 * drand round recorded for the round's end time ({@link roundForEndTime}).
 * Nobody, including the borrower's own agent, can open it before drand
 * publishes that round's beacon. After that, anyone can open it from public
 * Bid_Topic data, which is what makes the permissionless reveal work.
 *
 * Requirements 6.5, 6.6 and 6.7.
 *
 * ## Compact ciphertext (what goes on HCS)
 *
 * tlock-js produces an ASCII-armored age file of about 736 characters for a
 * 130-byte payload. Most of that is fixed text: the armor lines, the age
 * version line, the decimal round, the quicknet chain hash and base64 line
 * breaks. {@link sealBid} keeps only the variable bytes and base64-encodes them:
 *
 * ```
 * offset  size  field
 * 0       1     version (0x01)
 * 1       4     drand round, uint32 big-endian
 * 5       128   tlock stanza body: U (96-byte G2 point) || V (16) || W (16)
 * 133     32    age header MAC (HMAC-SHA256)
 * 165     n+32  age payload: 16-byte HKDF nonce || ChaCha20-Poly1305 STREAM (n bytes + 16-byte tag)
 * ```
 *
 * For a 130-byte Bid_Payload that is 327 bytes, or 436 base64 characters
 * ({@link sealedBidLength}), about 43 percent of HCS's 1024-byte single-chunk
 * message limit, leaving room for a JSON envelope (round id, bidder) in the same
 * message. {@link openBid} rebuilds the exact age file before decrypting, and
 * {@link sealBid} checks that rebuild byte for byte at seal time, so a layout
 * change in tlock-js fails loudly instead of producing an unopenable bid.
 * {@link toArmored} converts back to standard armor for any age/tlock tool
 * (for example the `tle` CLI). The chain hash is implied: compact bids are
 * always quicknet.
 *
 * @module seal
 */
import { hexToBytes, isHex, type Hex } from 'viem';
import {
  Buffer,
  mainnetClient,
  timelockDecrypt,
  timelockEncrypt,
  type ChainClient,
  type ChainInfo,
} from 'tlock-js';

// ---------------------------------------------------------------------------------------------
// drand quicknet
// ---------------------------------------------------------------------------------------------

/**
 * drand quicknet (League of Entropy mainnet, 3-second unchained BLS on G1, RFC 9380).
 * Source: https://api.drand.sh/52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971/info
 */
export const QUICKNET = Object.freeze({
  chainHash: '52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971',
  publicKey:
    '83cf0f2896adee7eb8b5f01fcad3912212c437e0073e911fb90022d3e760183c8c4b450b6a0a6c3ac6a5776a2d1064510d1fec758c921cc22b0e17e63aaf4bcb5ed66304de9cf809bd274ca73bab4af5a6e9c76a4bc09e76eae8991ef5ece45a',
  /** Unix seconds of round 1. */
  genesisTime: 1692803367,
  /** Seconds between rounds. */
  period: 3,
  schemeID: 'bls-unchained-g1-rfc9380',
  baseUrl: 'https://api.drand.sh/52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971',
});

/** quicknet chain info in the shape drand-client and tlock-js expect. */
export const QUICKNET_CHAIN_INFO: ChainInfo = Object.freeze({
  public_key: QUICKNET.publicKey,
  period: QUICKNET.period,
  genesis_time: QUICKNET.genesisTime,
  hash: QUICKNET.chainHash,
  groupHash: 'f477d5c89f21a17c863a7f937c6a6d15859414d2be09cd448d4279af331c5d3e',
  schemeID: QUICKNET.schemeID,
  metadata: Object.freeze({ beaconID: 'quicknet' }),
});

/** A published drand beacon. For quicknet, `signature` is the 48-byte G1 BLS signature over sha256(round). */
export interface DrandBeacon {
  round: number;
  randomness: string;
  signature: string;
}

/**
 * A real quicknet beacon, recorded from
 * https://api.drand.sh/52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971/public/1000000
 * (published at Unix 1695803364). Tests and the settler integration test use it to decrypt
 * offline with full BLS verification against {@link QUICKNET}'s public key.
 */
export const QUICKNET_FIXTURE_BEACON: Readonly<DrandBeacon> = Object.freeze({
  round: 1_000_000,
  randomness: 'b22aad4794f7451896f7a371aa46106fd84d919f3f569acd5b2fddf1d1440af3',
  signature:
    '83ad29e4c409f9470fc2ef02f90214df49e02b441a1a241a82d622d9f608ef98fd8b11a029f1bee9d9e83b45088abe72',
});

/** Largest round the compact encoding stores (uint32): about 408 years of quicknet rounds. */
export const MAX_SEAL_ROUND = 0xffff_ffff;

/**
 * The drand quicknet round for a round end time: the first round published at or after `endSec`.
 *
 * `round = ceil((endSec − genesis) / 3) + 1`, the same integer steps the Lending_Pool uses, so the
 * round in the Mayday message, the round agents seal to and the round stored on-chain agree.
 *
 * @param endSec - Round end time in Unix seconds (an integer at or after quicknet genesis).
 * @throws RangeError if `endSec` is not an integer or is before genesis (Solidity would underflow).
 */
export function roundForEndTime(endSec: number | bigint): number {
  const end = typeof endSec === 'bigint' ? endSec : Number.isSafeInteger(endSec) ? BigInt(endSec) : null;
  if (end === null) throw new RangeError(`endSec must be an integer number of seconds, got ${String(endSec)}`);
  const elapsed = end - BigInt(QUICKNET.genesisTime);
  if (elapsed < 0n) {
    throw new RangeError(`endSec ${end} is before drand quicknet genesis ${QUICKNET.genesisTime}`);
  }
  const period = BigInt(QUICKNET.period);
  const round = (elapsed + period - 1n) / period + 1n;
  if (round > BigInt(MAX_SEAL_ROUND)) throw new RangeError(`endSec ${end} is beyond the last sealable round`);
  return Number(round);
}

/** Unix seconds at which quicknet publishes `round` (genesis + (round − 1) · 3). */
export function roundTimeSec(round: number): number {
  assertRound(round);
  return QUICKNET.genesisTime + (round - 1) * QUICKNET.period;
}

// ---------------------------------------------------------------------------------------------
// Chain clients
// ---------------------------------------------------------------------------------------------

let defaultClient: ChainClient | undefined;

/**
 * The shared HTTP client for quicknet at api.drand.sh, with beacon verification against the
 * pinned chain hash and public key. (tlock-js calls quicknet its "mainnet" client.)
 */
export function quicknetClient(): ChainClient {
  defaultClient ??= mainnetClient();
  return defaultClient;
}

/**
 * An offline {@link ChainClient} that serves recorded beacons. Beacon verification stays on, so a
 * fixture can only decrypt with real signatures. A round with no recorded beacon answers like the
 * drand HTTP API does for an unpublished round (HTTP 425 Too Early), which {@link openBid} reports
 * as {@link TooEarlyError}.
 *
 * @param beacons - Recorded beacons, for example {@link QUICKNET_FIXTURE_BEACON}.
 * @param info - Chain info; defaults to quicknet.
 */
export function fixtureChainClient(
  beacons: readonly DrandBeacon[] = [QUICKNET_FIXTURE_BEACON],
  info: ChainInfo = QUICKNET_CHAIN_INFO,
): ChainClient {
  const byRound = new Map(beacons.map((b) => [b.round, { ...b }]));
  const baseUrl = `fixture://${info.hash}`;
  const chain: ReturnType<ChainClient['chain']> = { baseUrl, info: async () => info };
  return {
    options: { disableBeaconVerification: false, noCache: true },
    chain: () => chain,
    async get(round: number) {
      const beacon = byRound.get(round);
      if (!beacon) throw new Error(`Error response fetching ${baseUrl}/public/${round} - got 425`);
      return { ...beacon };
    },
    async latest() {
      const rounds = [...byRound.keys()];
      if (rounds.length === 0) throw new Error(`Error response fetching ${baseUrl}/public/latest - got 404`);
      return { ...byRound.get(Math.max(...rounds))! };
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------------------------

/** Decryption was attempted before drand published the target round (Requirement 6.7). */
export class TooEarlyError extends Error {
  /** The drand round the ciphertext is sealed to, when known. */
  readonly round: number | undefined;

  constructor(round?: number, options?: { cause?: unknown }) {
    super('drand round not yet published', options);
    this.name = 'TooEarlyError';
    this.round = round;
  }
}

/** The ciphertext is not a valid compact sealed bid (or tlock-js produced an unexpected layout). */
export class SealedBidFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SealedBidFormatError';
  }
}

// ---------------------------------------------------------------------------------------------
// Seal and open
// ---------------------------------------------------------------------------------------------

const COMPACT_VERSION = 0x01;
const ROUND_BYTES = 4;
const STANZA_BYTES = 128;
const MAC_BYTES = 32;
const COMPACT_HEADER_BYTES = 1 + ROUND_BYTES + STANZA_BYTES + MAC_BYTES; // 165
const NONCE_BYTES = 16;
const TAG_BYTES = 16;
const STREAM_CHUNK = 64 * 1024;

const AGE_VERSION = 'age-encryption.org/v1';
const ARMOR_HEADER = '-----BEGIN AGE ENCRYPTED FILE-----';
const ARMOR_FOOTER = '-----END AGE ENCRYPTED FILE-----';
/** One quicknet tlock recipient, as written by tlock-js 0.9 (age header up to and including the MAC line). */
const AGE_HEADER_RE =
  /^age-encryption\.org\/v1\n-> tlock (\d+) ([0-9a-f]{64})\n((?:[A-Za-z0-9+/]{64}\n)*[A-Za-z0-9+/]{1,63})\n--- ([A-Za-z0-9+/]{43})\n/;
const BASE64_RE = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

/**
 * Length in characters of the compact ciphertext {@link sealBid} returns for an `n`-byte payload.
 * `sealedBidLength(130)` is 436, well under HCS's 1024-byte single-chunk limit.
 */
export function sealedBidLength(payloadBytes: number): number {
  if (!Number.isSafeInteger(payloadBytes) || payloadBytes < 1) {
    throw new RangeError(`payloadBytes must be a positive integer, got ${String(payloadBytes)}`);
  }
  const chunks = Math.ceil(payloadBytes / STREAM_CHUNK);
  const bytes = COMPACT_HEADER_BYTES + NONCE_BYTES + payloadBytes + TAG_BYTES * chunks;
  return 4 * Math.ceil(bytes / 3);
}

/**
 * Seals a Bid_Payload to a drand quicknet round with tlock (Requirement 6.5).
 *
 * @param payload - Bytes to seal, usually `encodeBid(bid)` (130 bytes), as bytes or 0x-hex.
 * @param round - Target quicknet round, from {@link roundForEndTime} of the round's end time.
 * @param client - drand client; defaults to {@link quicknetClient}. Encryption needs only chain
 *   info, never a beacon, so sealing works for any future round.
 * @returns Compact base64 ciphertext for the Bid_Topic (see the module docs for the layout).
 * @throws RangeError for a bad round or payload, SealedBidFormatError if the client is not quicknet.
 */
export async function sealBid(payload: Uint8Array | Hex, round: number, client: ChainClient = quicknetClient()): Promise<string> {
  const bytes = toBytes(payload);
  // tlock-js writes no STREAM chunk (and no tag) for an empty plaintext; a bid is never empty.
  if (bytes.length === 0) throw new RangeError('Payload must not be empty');
  assertRound(round);
  const info = await client.chain().info();
  if (info.hash !== QUICKNET.chainHash) {
    throw new SealedBidFormatError(`Compact sealed bids are quicknet only; client chain hash is ${info.hash}`);
  }
  const armored = await timelockEncrypt(round, Buffer.from(bytes), client);
  const age = dearmor(armored);
  const compact = compactFromAge(age);
  if (ageFromCompact(compact) !== age) {
    throw new SealedBidFormatError('tlock-js produced an age layout the compact encoding cannot rebuild');
  }
  return compact;
}

/**
 * Opens a sealed bid once its drand round is published (Requirement 6.6).
 *
 * @param ciphertext - Compact ciphertext from {@link sealBid}, or a standard armored tlock file.
 * @param client - drand client; defaults to {@link quicknetClient}.
 * @returns The original payload bytes.
 * @throws TooEarlyError if the target round is not yet published (Requirement 6.7).
 *   SealedBidFormatError for malformed compact input. Any other tlock or network error passes through.
 */
export async function openBid(ciphertext: string, client: ChainClient = quicknetClient()): Promise<Uint8Array> {
  const age = isArmored(ciphertext) ? ciphertext.trimStart() : ageFromCompact(ciphertext);
  try {
    return new Uint8Array(await timelockDecrypt(age, client));
  } catch (err) {
    if (isTooEarly(err)) throw new TooEarlyError(tooEarlyRound(err) ?? safeRound(ciphertext), { cause: err });
    throw err;
  }
}

/** The quicknet round a sealed bid is locked to, read without decrypting. */
export function sealedRound(ciphertext: string): number {
  const age = isArmored(ciphertext) ? dearmor(ciphertext) : ageFromCompact(ciphertext);
  const m = AGE_HEADER_RE.exec(age);
  if (!m) throw new SealedBidFormatError('Not a quicknet tlock ciphertext');
  return Number(m[1]);
}

/** Converts a compact sealed bid to a standard ASCII-armored age file, for any age/tlock tool. */
export function toArmored(compact: string): string {
  const b64 = Buffer.from(ageFromCompact(compact), 'binary').toString('base64');
  const body = chunk64(b64);
  const lastLine = body.slice(body.lastIndexOf('\n') + 1);
  return `${ARMOR_HEADER}\n${body}\n${lastLine.length === 64 ? '\n' : ''}${ARMOR_FOOTER}\n`;
}

// ---------------------------------------------------------------------------------------------
// Internals
// ---------------------------------------------------------------------------------------------

function assertRound(round: number): void {
  if (!Number.isSafeInteger(round) || round < 1 || round > MAX_SEAL_ROUND) {
    throw new RangeError(`drand round must be an integer in [1, ${MAX_SEAL_ROUND}], got ${String(round)}`);
  }
}

function toBytes(payload: Uint8Array | Hex): Uint8Array {
  if (payload instanceof Uint8Array) return payload;
  if (typeof payload === 'string' && isHex(payload, { strict: true }) && payload.length % 2 === 0) {
    return hexToBytes(payload);
  }
  throw new TypeError('Payload must be a Uint8Array or even-length 0x-prefixed hex');
}

function isArmored(text: string): boolean {
  return typeof text === 'string' && text.trimStart().startsWith(ARMOR_HEADER);
}

/** Armored age text to the binary age file as a latin1 string (the form tlock-js parses). */
function dearmor(armored: string): string {
  const lines = armored.trim().split('\n');
  if (lines[0] !== ARMOR_HEADER || lines[lines.length - 1] !== ARMOR_FOOTER) {
    throw new SealedBidFormatError('Armored ciphertext is missing the age header or footer');
  }
  return Buffer.from(lines.slice(1, -1).join(''), 'base64').toString('binary');
}

function compactFromAge(age: string): string {
  const m = AGE_HEADER_RE.exec(age);
  if (!m || m[2] !== QUICKNET.chainHash) throw new SealedBidFormatError('Unexpected tlock age header');
  const round = Number(m[1]);
  const stanza = Buffer.from(m[3]!.replace(/\n/g, ''), 'base64');
  const mac = Buffer.from(m[4]!, 'base64');
  const body = Buffer.from(age.slice(m[0].length), 'binary');
  if (stanza.length !== STANZA_BYTES || mac.length !== MAC_BYTES) {
    throw new SealedBidFormatError('Unexpected tlock stanza or MAC length');
  }
  const out = new Uint8Array(COMPACT_HEADER_BYTES + body.length);
  out[0] = COMPACT_VERSION;
  new DataView(out.buffer).setUint32(1, round, false);
  out.set(stanza, 1 + ROUND_BYTES);
  out.set(mac, 1 + ROUND_BYTES + STANZA_BYTES);
  out.set(body, COMPACT_HEADER_BYTES);
  return Buffer.from(out).toString('base64');
}

/** Rebuilds the exact binary age file (latin1 string) tlock-js wrote, from the compact form. */
function ageFromCompact(compact: string): string {
  if (typeof compact !== 'string' || compact.length % 4 !== 0 || !BASE64_RE.test(compact)) {
    throw new SealedBidFormatError('Sealed bid must be canonical base64');
  }
  const bytes = new Uint8Array(Buffer.from(compact, 'base64'));
  if (bytes.length < COMPACT_HEADER_BYTES + NONCE_BYTES + 1 + TAG_BYTES) {
    throw new SealedBidFormatError(`Sealed bid is too short (${bytes.length} bytes)`);
  }
  if (bytes[0] !== COMPACT_VERSION) {
    throw new SealedBidFormatError(`Unsupported sealed bid version 0x${bytes[0]!.toString(16).padStart(2, '0')}`);
  }
  const round = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(1, false);
  if (round < 1) throw new SealedBidFormatError('Sealed bid round must be at least 1');
  const stanza = bytes.subarray(1 + ROUND_BYTES, 1 + ROUND_BYTES + STANZA_BYTES);
  const mac = bytes.subarray(1 + ROUND_BYTES + STANZA_BYTES, COMPACT_HEADER_BYTES);
  const body = bytes.subarray(COMPACT_HEADER_BYTES);
  return (
    `${AGE_VERSION}\n-> tlock ${round} ${QUICKNET.chainHash}\n${chunk64(unpaddedBase64(stanza))}\n` +
    `--- ${unpaddedBase64(mac)}\n${Buffer.from(body).toString('binary')}`
  );
}

function unpaddedBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64').replace(/=+$/, '');
}

function chunk64(text: string): string {
  return (text.match(/.{1,64}/g) ?? []).join('\n');
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** tlock-js's clock check ("It's too early to decrypt") or the drand HTTP API's 425 Too Early. */
function isTooEarly(err: unknown): boolean {
  const message = errorMessage(err);
  return /too early/i.test(message) || /\bgot 425\b/.test(message);
}

function tooEarlyRound(err: unknown): number | undefined {
  const m = /decryptable at round (\d+)/.exec(errorMessage(err)) ?? /\/public\/(\d+)/.exec(errorMessage(err));
  return m ? Number(m[1]) : undefined;
}

function safeRound(ciphertext: string): number | undefined {
  try {
    return sealedRound(ciphertext);
  } catch {
    return undefined;
  }
}
