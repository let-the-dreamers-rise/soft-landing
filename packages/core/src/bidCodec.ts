/**
 * Bid_Payload codec for Soft Landing rescue and liquidation bids.
 *
 * A Bid_Payload is the canonical byte string that a Rescuer_Agent or
 * Liquidator_Agent seals with tlock and posts to the HCS Bid_Topic. It is
 * exactly 130 bytes:
 *
 * ```
 * offset  size  field
 * 0       1     version  (0x01)
 * 1       1     kind     (0x00 rescue, 0x01 liquidation)
 * 2       32    roundId  uint256, big-endian
 * 34      32    bidder   address, left-padded with 12 zero bytes
 * 66      32    bps      uint16, left-padded with 30 zero bytes
 * 98      32    salt     bytes32
 * ```
 *
 * Bytes 2..130 are exactly Solidity's `abi.encode(uint256 roundId, address
 * bidder, uint16 bps, bytes32 salt)`, so the on-chain Bid_Commitment is the
 * keccak256 of that tail (see {@link commitment}). The pool's
 * `reveal(roundId, bidder, bps, salt)` recomputes the same hash.
 *
 * Requirements 6.1, 6.2, 6.3, 6.4 and 7.4.
 *
 * @module bidCodec
 */
import {
  bytesToBigInt,
  bytesToHex,
  concatHex,
  encodeAbiParameters,
  getAddress,
  hexToBytes,
  isAddress,
  isHex,
  keccak256,
  numberToHex,
  type Address,
  type Hex,
} from 'viem';

/** Which auction a bid belongs to: a Rescue_Round fee or a Liquidation_Auction discount. */
export type BidKind = 'rescue' | 'liquidation';

/**
 * A Rescue_Bid or Liquidation_Bid in decoded form.
 *
 * - `roundId`: the pool's round id (uint256).
 * - `bidder`: the bidder's EVM address. {@link decodeBid} returns it EIP-55 checksummed.
 * - `bps`: the rescue fee or liquidation discount in basis points, an integer from 0 to 10000.
 * - `salt`: 32 random bytes that hide the bid inside its commitment. {@link decodeBid} returns it lowercase.
 */
export type Bid = {
  kind: BidKind;
  roundId: bigint;
  bidder: `0x${string}`;
  bps: number;
  salt: `0x${string}`;
};

/** Version byte at offset 0 of every Bid_Payload produced by this codec. */
export const BID_PAYLOAD_VERSION = 0x01;

/** Exact length of a Bid_Payload in bytes: version (1) + kind (1) + four ABI words (128). */
export const BID_PAYLOAD_LENGTH = 130;

/** Largest allowed fee or discount: 10000 bps is 100 percent. */
export const MAX_BPS = 10_000;

/** Kind byte written at offset 1 for each {@link BidKind}. */
export const BID_KIND_CODE: Readonly<Record<BidKind, number>> = Object.freeze({
  rescue: 0x00,
  liquidation: 0x01,
});

/** Machine-readable reason a byte string is not a valid Bid_Payload. */
export type BidDecodeErrorCode =
  | 'INVALID_INPUT'
  | 'BAD_LENGTH'
  | 'BAD_VERSION'
  | 'UNKNOWN_KIND'
  | 'DIRTY_ADDRESS_PADDING'
  | 'DIRTY_BPS_PADDING'
  | 'BPS_OUT_OF_RANGE';

/**
 * Result of {@link decodeBid}. On failure, `code` is stable for programmatic
 * handling and `error` is a human-readable reason the Settler and Cockpit_UI
 * can show next to an invalid bid.
 */
export type DecodeBidResult =
  | { ok: true; bid: Bid }
  | { ok: false; code: BidDecodeErrorCode; error: string };

/** ABI layout of the committed fields, identical to the Solidity `abi.encode` call. */
const COMMITTED_FIELDS = [
  { name: 'roundId', type: 'uint256' },
  { name: 'bidder', type: 'address' },
  { name: 'bps', type: 'uint16' },
  { name: 'salt', type: 'bytes32' },
] as const;

const UINT256_MAX = (1n << 256n) - 1n;
const KIND_BY_CODE: ReadonlyMap<number, BidKind> = new Map(
  (Object.entries(BID_KIND_CODE) as [BidKind, number][]).map(([kind, code]) => [code, kind]),
);

/** Header bytes (version, kind) before the ABI-encoded tail. */
const HEADER_LENGTH = 2;
/** Offsets inside the ABI tail. Each ABI word is 32 bytes. */
const ADDRESS_WORD = 32;
const BPS_WORD = 64;
const SALT_WORD = 96;

/**
 * Throws a descriptive `TypeError` or `RangeError` if `bid` cannot be encoded.
 * Encoding invalid input is a programming error in the caller, so the encoder
 * throws instead of returning a result.
 */
function assertEncodable(bid: Bid): void {
  if (!Object.hasOwn(BID_KIND_CODE, bid.kind)) {
    throw new TypeError(`Bid kind must be "rescue" or "liquidation", got ${JSON.stringify(bid.kind)}`);
  }
  if (typeof bid.roundId !== 'bigint' || bid.roundId < 0n || bid.roundId > UINT256_MAX) {
    throw new RangeError(`Bid roundId must be a bigint in [0, 2^256 - 1], got ${String(bid.roundId)}`);
  }
  if (typeof bid.bidder !== 'string' || !isAddress(bid.bidder)) {
    throw new TypeError(`Bid bidder must be a 20-byte address with a valid checksum, got ${String(bid.bidder)}`);
  }
  if (!Number.isInteger(bid.bps) || bid.bps < 0 || bid.bps > MAX_BPS) {
    throw new RangeError(`Bid bps must be an integer in [0, ${MAX_BPS}], got ${String(bid.bps)}`);
  }
  if (typeof bid.salt !== 'string' || !isHex(bid.salt, { strict: true }) || bid.salt.length !== 66) {
    throw new TypeError(`Bid salt must be 32 bytes of 0x-prefixed hex, got ${String(bid.salt)}`);
  }
}

/**
 * `abi.encode(uint256 roundId, address bidder, uint16 bps, bytes32 salt)` for a validated bid.
 * The salt is lowercased first because viem copies bytes32 hex digits verbatim, and the
 * payload must have one canonical hex form.
 */
function encodeCommittedFields(bid: Bid): Hex {
  const salt = bid.salt.toLowerCase() as Hex;
  return encodeAbiParameters(COMMITTED_FIELDS, [bid.roundId, bid.bidder as Address, bid.bps, salt]);
}

/** True if every byte in `bytes[start, end)` is zero. */
function allZero(bytes: Uint8Array, start: number, end: number): boolean {
  for (let i = start; i < end; i++) {
    if (bytes[i] !== 0) return false;
  }
  return true;
}

/** Builds a failed {@link DecodeBidResult}. */
function fail(code: BidDecodeErrorCode, error: string): DecodeBidResult {
  return { ok: false, code, error };
}

/**
 * Encodes a Rescue_Bid or Liquidation_Bid into its canonical 130-byte
 * Bid_Payload: `0x01 || kind || abi.encode(roundId, bidder, uint16 bps, salt)`.
 *
 * @param bid - The bid to encode. `bidder` may be lowercase or checksummed.
 * @returns The Bid_Payload as 0x-prefixed hex (262 characters).
 * @throws TypeError or RangeError if any field is out of range or malformed.
 */
export function encodeBid(bid: Bid): Hex {
  assertEncodable(bid);
  return concatHex([
    numberToHex(BID_PAYLOAD_VERSION, { size: 1 }),
    numberToHex(BID_KIND_CODE[bid.kind], { size: 1 }),
    encodeCommittedFields(bid),
  ]);
}

/**
 * Decodes a Bid_Payload back into a bid. Never throws: any input that is not
 * a canonical Bid_Payload produces `{ ok: false, code, error }`.
 *
 * Rejects wrong length, unknown version, unknown kind, non-zero ABI padding in
 * the address or bps words, and bps above {@link MAX_BPS}. Rejecting dirty
 * padding keeps the encoding canonical, so each bid has exactly one payload.
 *
 * @param payload - The Bid_Payload as 0x-prefixed hex or raw bytes, for example
 *   the plaintext returned by tlock decryption.
 * @returns The decoded bid, with `bidder` checksummed and `salt` lowercase.
 */
export function decodeBid(payload: Hex | Uint8Array): DecodeBidResult {
  let bytes: Uint8Array;
  if (payload instanceof Uint8Array) {
    bytes = payload;
  } else if (typeof payload === 'string' && isHex(payload, { strict: true }) && payload.length % 2 === 0) {
    bytes = hexToBytes(payload);
  } else {
    return fail('INVALID_INPUT', 'Bid_Payload must be a Uint8Array or even-length 0x-prefixed hex');
  }

  if (bytes.length !== BID_PAYLOAD_LENGTH) {
    return fail('BAD_LENGTH', `Bid_Payload must be ${BID_PAYLOAD_LENGTH} bytes, got ${bytes.length}`);
  }
  const version = bytes[0]!;
  if (version !== BID_PAYLOAD_VERSION) {
    return fail('BAD_VERSION', `Unsupported Bid_Payload version 0x${hex2(version)}, expected 0x01`);
  }
  const kind = KIND_BY_CODE.get(bytes[1]!);
  if (kind === undefined) {
    return fail('UNKNOWN_KIND', `Unknown bid kind 0x${hex2(bytes[1]!)}, expected 0x00 (rescue) or 0x01 (liquidation)`);
  }

  const abi = bytes.subarray(HEADER_LENGTH);
  if (!allZero(abi, ADDRESS_WORD, ADDRESS_WORD + 12)) {
    return fail('DIRTY_ADDRESS_PADDING', 'Bidder word has non-zero bytes above the 20-byte address');
  }
  if (!allZero(abi, BPS_WORD, BPS_WORD + 30)) {
    return fail('DIRTY_BPS_PADDING', 'Bps word has non-zero bytes above the uint16 value');
  }
  const bps = (abi[BPS_WORD + 30]! << 8) | abi[BPS_WORD + 31]!;
  if (bps > MAX_BPS) {
    return fail('BPS_OUT_OF_RANGE', `Bid bps must be at most ${MAX_BPS}, got ${bps}`);
  }

  return {
    ok: true,
    bid: {
      kind,
      roundId: bytesToBigInt(abi.subarray(0, ADDRESS_WORD)),
      bidder: getAddress(bytesToHex(abi.subarray(ADDRESS_WORD + 12, BPS_WORD))),
      bps,
      salt: bytesToHex(abi.subarray(SALT_WORD, SALT_WORD + 32)),
    },
  };
}

/**
 * Computes the Bid_Commitment the bidder records in the Lending_Pool before
 * the round ends. Matches Solidity:
 *
 * ```solidity
 * keccak256(abi.encode(roundId, bidder, uint16(bps), salt))
 * ```
 *
 * This equals keccak256 of bytes 2..130 of the bid's Bid_Payload. The kind byte
 * is not hashed: the pool derives the auction type from `roundId`, so the
 * LendingPool must give rescue rounds and liquidation auctions distinct ids.
 *
 * @param bid - The bid to commit to.
 * @returns The 32-byte commitment as 0x-prefixed hex.
 * @throws TypeError or RangeError if any field is out of range or malformed.
 */
export function commitment(bid: Bid): Hex {
  assertEncodable(bid);
  return keccak256(encodeCommittedFields(bid));
}

/** Formats a byte as two lowercase hex digits. */
function hex2(byte: number): string {
  return byte.toString(16).padStart(2, '0');
}
