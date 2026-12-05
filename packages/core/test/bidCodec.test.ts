/**
 * Tests for the Bid_Payload codec (tasks 6.1 and 6.2).
 *
 * Requirements 6.1, 6.2, 6.3, 6.4 and 7.4.
 */
import fc from 'fast-check';
import { bytesToHex, getAddress, hexToBytes, keccak256, slice, type Hex } from 'viem';
import { describe, expect, it } from 'vitest';
import {
  BID_PAYLOAD_LENGTH,
  MAX_BPS,
  commitment,
  decodeBid,
  encodeBid,
  type Bid,
} from '../src/bidCodec.js';

const UINT256_MAX = (1n << 256n) - 1n;

/** 20 random bytes as a lowercase or EIP-55 checksummed address. */
const addressArb = fc
  .tuple(fc.uint8Array({ minLength: 20, maxLength: 20 }), fc.boolean())
  .map(([bytes, checksum]) => {
    const lower = bytesToHex(bytes);
    return checksum ? getAddress(lower) : lower;
  });

/** 32 random bytes as 0x-prefixed hex, in lowercase or uppercase digits. */
const saltArb = fc
  .tuple(fc.uint8Array({ minLength: 32, maxLength: 32 }), fc.boolean())
  .map(([bytes, upper]) => {
    const hex = bytesToHex(bytes);
    return (upper ? '0x' + hex.slice(2).toUpperCase() : hex) as Hex;
  });

/** Every valid bid, with extra weight on boundary values. */
const bidArb: fc.Arbitrary<Bid> = fc.record({
  kind: fc.constantFrom<Bid['kind']>('rescue', 'liquidation'),
  roundId: fc.oneof(fc.constantFrom(0n, 1n, UINT256_MAX), fc.bigInt({ min: 0n, max: UINT256_MAX })),
  bidder: addressArb,
  bps: fc.oneof(fc.constantFrom(0, 1, MAX_BPS), fc.integer({ min: 0, max: MAX_BPS })),
  salt: saltArb,
});

/** The decoder's normal form of a bid: checksummed bidder, lowercase salt. */
function normalise(bid: Bid): Bid {
  return { ...bid, bidder: getAddress(bid.bidder), salt: bid.salt.toLowerCase() as Hex };
}

/** Runs the decoder and fails the test if it throws. */
function decodeNoThrow(input: unknown) {
  let result: ReturnType<typeof decodeBid> | undefined;
  expect(() => {
    result = decodeBid(input as Hex);
  }).not.toThrow();
  return result!;
}

describe('bidCodec round-trip (Requirement 6.3)', () => {
  it('decodeBid(encodeBid(bid)) equals bid for all valid bids', () => {
    // **Validates: Requirements 6.1, 6.2, 6.3**
    fc.assert(
      fc.property(bidArb, (bid) => {
        const payload = encodeBid(bid);
        expect((payload.length - 2) / 2).toBe(BID_PAYLOAD_LENGTH);
        const result = decodeBid(payload);
        expect(result).toEqual({ ok: true, bid: normalise(bid) });
        // Canonical: the decoded bid re-encodes to the same bytes, from hex or raw bytes.
        if (result.ok) expect(encodeBid(result.bid)).toBe(payload);
        expect(decodeBid(hexToBytes(payload))).toEqual(result);
      }),
      { numRuns: 1000 },
    );
  });

  it('commitment is keccak256 of the ABI tail (bytes 2..130) and ignores kind', () => {
    // **Validates: Requirements 7.4**
    fc.assert(
      fc.property(bidArb, (bid) => {
        const c = commitment(bid);
        expect(c).toBe(keccak256(slice(encodeBid(bid), 2)));
        const other = { ...bid, kind: bid.kind === 'rescue' ? 'liquidation' : 'rescue' } as Bid;
        expect(commitment(other)).toBe(c);
      }),
      { numRuns: 300 },
    );
  });
});

describe('bidCodec rejects malformed bytes (Requirement 6.4)', () => {
  it('random byte strings of any length never throw, and wrong lengths give BAD_LENGTH', () => {
    // **Validates: Requirements 6.4**
    fc.assert(
      fc.property(fc.uint8Array({ minLength: 0, maxLength: 300 }), (bytes) => {
        for (const input of [bytes, bytesToHex(bytes)]) {
          const result = decodeNoThrow(input);
          if (bytes.length !== BID_PAYLOAD_LENGTH) {
            expect(result).toMatchObject({ ok: false, code: 'BAD_LENGTH' });
          }
          if (!result.ok) expect(result.error.length).toBeGreaterThan(0);
        }
      }),
      { numRuns: 1000 },
    );
  });

  it('random 130-byte strings decode only when canonical, and then re-encode to the same bytes', () => {
    // **Validates: Requirements 6.2, 6.4**
    // Bias the header and padding towards valid values so the accept path is exercised too.
    const payloadArb = fc
      .tuple(
        fc.uint8Array({ minLength: BID_PAYLOAD_LENGTH, maxLength: BID_PAYLOAD_LENGTH }),
        fc.boolean(),
        fc.boolean(),
      )
      .map(([bytes, cleanHeader, cleanPadding]) => {
        const b = Uint8Array.from(bytes);
        if (cleanHeader) {
          b[0] = 0x01;
          b[1] = b[1]! & 1;
        }
        if (cleanPadding) {
          b.fill(0, 2 + 32, 2 + 32 + 12);
          b.fill(0, 2 + 64, 2 + 64 + 30);
          b[2 + 94] = b[2 + 94]! % 0x28; // high bps byte at most 0x27, so bps <= 0x27ff
        }
        return b;
      });
    fc.assert(
      fc.property(payloadArb, (bytes) => {
        const result = decodeNoThrow(bytes);
        const bps = (bytes[2 + 94]! << 8) | bytes[2 + 95]!;
        const canonical =
          bytes[0] === 0x01 &&
          bytes[1]! <= 1 &&
          bytes.subarray(2 + 32, 2 + 44).every((x) => x === 0) &&
          bytes.subarray(2 + 64, 2 + 94).every((x) => x === 0) &&
          bps <= MAX_BPS;
        expect(result.ok).toBe(canonical);
        if (result.ok) expect(encodeBid(result.bid)).toBe(bytesToHex(bytes));
      }),
      { numRuns: 1000 },
    );
  });

  it('a single mutated header or padding byte gives the matching error code', () => {
    // **Validates: Requirements 6.4**
    const cases: { offset: fc.Arbitrary<number>; code: string }[] = [
      { offset: fc.constant(0), code: 'BAD_VERSION' },
      { offset: fc.constant(1), code: 'UNKNOWN_KIND' },
      { offset: fc.integer({ min: 2 + 32, max: 2 + 43 }), code: 'DIRTY_ADDRESS_PADDING' },
      { offset: fc.integer({ min: 2 + 64, max: 2 + 93 }), code: 'DIRTY_BPS_PADDING' },
    ];
    for (const { offset, code } of cases) {
      fc.assert(
        fc.property(bidArb, offset, fc.integer({ min: 2, max: 255 }), (bid, at, value) => {
          const bytes = hexToBytes(encodeBid(bid));
          // 2..255 is never the valid version (0x01), a valid kind (0x00, 0x01) or zero padding.
          bytes[at] = value;
          const result = decodeNoThrow(bytes);
          expect(result).toMatchObject({ ok: false, code });
        }),
        { numRuns: 200 },
      );
    }
  });

  it('bps above 10000 gives BPS_OUT_OF_RANGE', () => {
    // **Validates: Requirements 6.4**
    fc.assert(
      fc.property(bidArb, fc.integer({ min: MAX_BPS + 1, max: 0xffff }), (bid, bps) => {
        const bytes = hexToBytes(encodeBid(bid));
        bytes[2 + 94] = bps >> 8;
        bytes[2 + 95] = bps & 0xff;
        expect(decodeNoThrow(bytes)).toMatchObject({ ok: false, code: 'BPS_OUT_OF_RANGE' });
      }),
      { numRuns: 300 },
    );
  });

  it('non-byte inputs give INVALID_INPUT and never throw', () => {
    // **Validates: Requirements 6.4**
    fc.assert(
      fc.property(fc.anything(), (input) => {
        if (input instanceof Uint8Array) return;
        expect(decodeNoThrow(input)).toMatchObject({ ok: false });
      }),
      { numRuns: 500 },
    );
    for (const input of ['', '0x0', '0xzz', '01'.repeat(130), 'not hex']) {
      expect(decodeNoThrow(input)).toMatchObject({ ok: false, code: 'INVALID_INPUT' });
    }
  });
});

describe('bidCodec examples', () => {
  const bidder = '0x1234567890123456789012345678901234567890';
  const salt = `0x${'11'.repeat(32)}` as Hex;

  it('fixed commitment vector matches Solidity abi.encode + keccak256', () => {
    // **Validates: Requirements 7.4**
    // Solidity tests assert the same hash. Cross-checked with Foundry:
    //   cast keccak $(cast abi-encode "f(uint256,address,uint16,bytes32)" \
    //     7 0x1234567890123456789012345678901234567890 150 0x1111...1111)
    //
    //   roundId = 7
    //   bidder  = 0x1234567890123456789012345678901234567890
    //   bps     = 150
    //   salt    = 0x1111111111111111111111111111111111111111111111111111111111111111
    //   keccak256(abi.encode(uint256(7), bidder, uint16(150), salt))
    //     = 0xb437238159e002647564519a7c18b70c0b5c71dabbbec9d1cdaae0eced084715
    const bid: Bid = { kind: 'rescue', roundId: 7n, bidder, bps: 150, salt };
    expect(commitment(bid)).toBe('0xb437238159e002647564519a7c18b70c0b5c71dabbbec9d1cdaae0eced084715');
    expect(encodeBid(bid)).toBe(
      '0x0100' +
        '0000000000000000000000000000000000000000000000000000000000000007' +
        '0000000000000000000000001234567890123456789012345678901234567890' +
        '0000000000000000000000000000000000000000000000000000000000000096' +
        '1111111111111111111111111111111111111111111111111111111111111111',
    );
    expect(slice(encodeBid({ ...bid, kind: 'liquidation' }), 0, 2)).toBe('0x0101');
  });

  it('encodeBid throws on fields it cannot encode', () => {
    const ok: Bid = { kind: 'rescue', roundId: 1n, bidder, bps: 100, salt };
    expect(() => encodeBid({ ...ok, bps: MAX_BPS + 1 })).toThrow(RangeError);
    expect(() => encodeBid({ ...ok, bps: 1.5 })).toThrow(RangeError);
    expect(() => encodeBid({ ...ok, roundId: -1n })).toThrow(RangeError);
    expect(() => encodeBid({ ...ok, roundId: UINT256_MAX + 1n })).toThrow(RangeError);
    expect(() => encodeBid({ ...ok, salt: '0x11' })).toThrow(TypeError);
    expect(() => encodeBid({ ...ok, bidder: '0x1234' })).toThrow(TypeError);
    expect(() => encodeBid({ ...ok, kind: 'other' as Bid['kind'] })).toThrow(TypeError);
  });

  it('wrong length gives a descriptive error', () => {
    const result = decodeBid('0x01');
    expect(result).toEqual({ ok: false, code: 'BAD_LENGTH', error: 'Bid_Payload must be 130 bytes, got 1' });
  });
});
