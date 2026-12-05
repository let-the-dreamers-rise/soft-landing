// Writes services/test/fixtures/settler-round.json: one Rescue_Round's Bid_Topic messages in the
// mirror node's REST format, with bids sealed to drand quicknet round 1,000,000 (whose beacon is
// pinned in @soft-landing/core as QUICKNET_FIXTURE_BEACON). Run once:
//   pnpm --filter @soft-landing/services exec tsx scripts/record-settler-fixture.ts
import { writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { QUICKNET, encodeBid, encodeHcsMessage, fixtureChainClient, sealBid, type HcsMessage } from '@soft-landing/core';

const ROUND = 1_000_000;
const endTime = QUICKNET.genesisTime + (ROUND - 1) * QUICKNET.period; // first second round 1e6 is out
const roundId = 1n;
const fixture = fixtureChainClient();

const A = '0x00000000000000000000000000000000000000a1' as const;
const B = '0x00000000000000000000000000000000000000b2' as const;
const C = '0x00000000000000000000000000000000000000c3' as const;
const D = '0x00000000000000000000000000000000000000d4' as const;
const E = '0x00000000000000000000000000000000000000e5' as const;
const salt = (n: number) => `0x${n.toString(16).padStart(64, '0')}` as const;

const bids = [
  { bidder: A, bps: 80, salt: salt(1), at: endTime - 20, note: 'valid' },
  { bidder: B, bps: 40, salt: salt(2), at: endTime - 10, note: 'valid, lowest' },
  { bidder: C, bps: 10, salt: salt(3), at: endTime + 2, note: 'late: after endTime' },
  { bidder: E, bps: 30, salt: salt(5), at: endTime - 5, note: 'payload bidder differs from posting bidder', postAs: D },
];

const records: { consensus_timestamp: string; message: string; sequence_number: number; payer_account_id: string }[] = [];
let seq = 0;
const push = (msg: HcsMessage, at: number) => {
  records.push({
    consensus_timestamp: `${at}.000000001`,
    message: Buffer.from(encodeHcsMessage(msg)).toString('base64'),
    sequence_number: ++seq,
    payer_account_id: '0.0.1001',
  });
};

push({ type: 'mayday', v: 1, roundId: '1', loanId: '1', endTime, drandRound: ROUND, kind: 'rescue' }, endTime - 30);
for (const b of bids) {
  const ct = await sealBid(encodeBid({ kind: 'rescue', roundId, bidder: b.bidder, bps: b.bps, salt: b.salt }), ROUND, fixture);
  push({ type: 'bid', v: 1, roundId: '1', bidder: b.postAs ?? b.bidder, ct }, b.at);
}
// Garbage ciphertext from D (after its mismatched bid, so the first bid for D is the mismatched one).
push({ type: 'bid', v: 1, roundId: '1', bidder: '0x00000000000000000000000000000000000000f6', ct: 'not-a-tlock-ciphertext' }, endTime - 3);

const out = fileURLToPath(new URL('../test/fixtures/settler-round.json', import.meta.url));
mkdirSync(fileURLToPath(new URL('../test/fixtures/', import.meta.url)), { recursive: true });
writeFileSync(
  out,
  JSON.stringify({ topicId: '0.0.5005', roundId: '1', endTime, drandRound: ROUND, bids: bids.map(({ at: _a, ...b }) => b), messages: records }, null, 2) + '\n',
);
console.log(`wrote ${out} (${records.length} messages)`);
