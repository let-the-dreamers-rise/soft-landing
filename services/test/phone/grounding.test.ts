/** Live grounding helpers: deployments file, demo-loan discovery and mirror-node rescue facts. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { keccak256, toBytes } from 'viem';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { findDemoLoan, mirrorRescueFacts, readDeployments, REPO_ROOT, RESCUE_SETTLED_TOPIC } from '../../src/phone/grounding.js';

const POOL = `0x${'a'.repeat(40)}` as const;
const FEED = `0x${'b'.repeat(40)}` as const;
const AGENT = '0x00000000000000000000000000000000000A6E17';
const BORROWER = '0x00000000000000000000000000000000000B0B00';
const OTHER = '0x0000000000000000000000000000000000000001';

describe('readDeployments', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'sl-deploy-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const write = (name: string, body: string) => {
    const f = join(dir, name);
    writeFileSync(f, body);
    return f;
  };

  it('reads pool and feed from a good file named by DEPLOYMENTS_FILE', () => {
    const file = write('good.json', JSON.stringify({ chainId: 296, contracts: { LendingPool: POOL, SimulatedFeed: FEED } }));
    expect(readDeployments({ DEPLOYMENTS_FILE: file })).toEqual({ pool: POOL, feed: FEED, file });
  });

  it('reads <root>/deployments/testnet.json when DEPLOYMENTS_FILE is unset', () => {
    mkdirSync(join(dir, 'deployments'));
    const file = join(dir, 'deployments', 'testnet.json');
    writeFileSync(file, JSON.stringify({ chainId: 296, contracts: { LendingPool: POOL, SimulatedFeed: FEED } }));
    expect(readDeployments({}, dir)).toEqual({ pool: POOL, feed: FEED, file });
  });

  it('is null for the wrong chainId, a malformed file, bad addresses or a missing file', () => {
    expect(readDeployments({ DEPLOYMENTS_FILE: write('main.json', JSON.stringify({ chainId: 295, contracts: { LendingPool: POOL, SimulatedFeed: FEED } })) })).toBeNull();
    expect(readDeployments({ DEPLOYMENTS_FILE: write('bad.json', '{ not json') })).toBeNull();
    expect(readDeployments({ DEPLOYMENTS_FILE: write('addr.json', JSON.stringify({ chainId: 296, contracts: { LendingPool: '0x123', SimulatedFeed: FEED } })) })).toBeNull();
    expect(readDeployments({ DEPLOYMENTS_FILE: write('nofeed.json', JSON.stringify({ chainId: 296, contracts: { LendingPool: POOL } })) })).toBeNull();
    expect(readDeployments({ DEPLOYMENTS_FILE: join(dir, 'missing.json') })).toBeNull();
    expect(readDeployments({}, dir)).toBeNull();
  });

  it('reads the real repo file (Hedera testnet, chain 296)', () => {
    const d = readDeployments({});
    expect(d).not.toBeNull();
    expect(d!.file).toBe(join(REPO_ROOT, 'deployments', 'testnet.json'));
    expect(d!.pool).toMatch(/^0x[0-9a-fA-F]{40}$/);
    expect(d!.feed).toMatch(/^0x[0-9a-fA-F]{40}$/);
  });
});

interface FakeLoan {
  borrower: string;
  debt: bigint;
  delegate: string;
}

function fakeClient(loans: FakeLoan[]) {
  const read: bigint[] = [];
  const client = {
    readContract: async (args: { functionName: string; args?: readonly unknown[]; address: string }) => {
      expect(args.address).toBe(POOL);
      if (args.functionName === 'loanCount') return BigInt(loans.length);
      const id = args.args![0] as bigint;
      read.push(id);
      const l = loans[Number(id) - 1]!;
      return { borrower: l.borrower, collateral: 1n, debt: l.debt, mandate: { delegate: l.delegate }, reserve: 0n, openRoundId: 0n };
    },
  };
  return { client: client as unknown as Parameters<typeof findDemoLoan>[0], read };
}

describe('findDemoLoan', () => {
  it('prefers the newest loan whose delegate matches, case-insensitively', async () => {
    const { client } = fakeClient([
      { borrower: BORROWER, debt: 5n, delegate: AGENT },
      { borrower: BORROWER, debt: 5n, delegate: AGENT.toLowerCase() },
      { borrower: BORROWER, debt: 5n, delegate: OTHER },
    ]);
    expect(await findDemoLoan(client, POOL, AGENT.toUpperCase().replace('0X', '0x'), BORROWER)).toEqual({ loanId: '2', why: 'delegate' });
  });

  it('skips loans with zero debt', async () => {
    const { client } = fakeClient([
      { borrower: OTHER, debt: 5n, delegate: AGENT },
      { borrower: OTHER, debt: 0n, delegate: AGENT },
    ]);
    expect(await findDemoLoan(client, POOL, AGENT, null)).toEqual({ loanId: '1', why: 'delegate' });
  });

  it('falls back to the newest loan of the borrower', async () => {
    const { client } = fakeClient([
      { borrower: BORROWER, debt: 5n, delegate: OTHER },
      { borrower: BORROWER.toLowerCase(), debt: 5n, delegate: OTHER },
      { borrower: BORROWER, debt: 0n, delegate: OTHER },
      { borrower: OTHER, debt: 5n, delegate: OTHER },
    ]);
    expect(await findDemoLoan(client, POOL, AGENT, BORROWER)).toEqual({ loanId: '2', why: 'borrower' });
  });

  it('is null when nothing matches, with no loans or without a borrower', async () => {
    expect(await findDemoLoan(fakeClient([{ borrower: OTHER, debt: 5n, delegate: OTHER }]).client, POOL, AGENT, BORROWER)).toBeNull();
    expect(await findDemoLoan(fakeClient([{ borrower: BORROWER, debt: 5n, delegate: OTHER }]).client, POOL, AGENT, null)).toBeNull();
    expect(await findDemoLoan(fakeClient([]).client, POOL, AGENT, BORROWER)).toBeNull();
  });

  it('scans at most `scan` loans back from loanCount', async () => {
    const loans: FakeLoan[] = Array.from({ length: 30 }, () => ({ borrower: OTHER, debt: 5n, delegate: OTHER }));
    loans[0] = { borrower: OTHER, debt: 5n, delegate: AGENT };
    const { client, read } = fakeClient(loans);
    expect(await findDemoLoan(client, POOL, AGENT, null, 12)).toBeNull();
    expect(read).toHaveLength(12);
    expect(read[0]).toBe(30n);
    expect(read.at(-1)).toBe(19n);
    const all = fakeClient(loans);
    expect(await findDemoLoan(all.client, POOL, AGENT, null)).toEqual({ loanId: '1', why: 'delegate' });
    expect(all.read).toHaveLength(30);
  });
});

describe('RESCUE_SETTLED_TOPIC', () => {
  it('is the keccak256 of the event signature', () => {
    expect(RESCUE_SETTLED_TOPIC).toBe(keccak256(toBytes('RescueSettled(uint256,uint256,address,uint16,uint256,uint256,uint256)')));
    expect(RESCUE_SETTLED_TOPIC).toMatch(/^0x[0-9a-f]{64}$/);
  });
});

describe('mirrorRescueFacts', () => {
  const MIRROR = 'https://testnet.mirrornode.hedera.com/';
  const pad = (n: number) => `0x${n.toString(16).padStart(64, '0')}`;
  const log = (loan: number, tx: string, ts: string) => ({ topics: [RESCUE_SETTLED_TOPIC, pad(1), pad(loan)], transaction_hash: tx, timestamp: ts });

  function fetchOk(body: unknown, urls: string[] = []) {
    return (async (url: string) => {
      urls.push(url);
      return new Response(JSON.stringify(body), { status: 200 });
    }) as unknown as typeof fetch;
  }

  it('asks the mirror node for this pool and topic, and reports the count and the last settlement', async () => {
    const urls: string[] = [];
    const facts = await mirrorRescueFacts(MIRROR, POOL, '18', {
      fetchImpl: fetchOk(
        {
          logs: [
            log(18, '0xabc1234beef', '1796530631.123456789'),
            log(7, '0xffff', '1796530000.0'),
            log(18, '0x0000aaaa', '1796520000.0'),
          ],
        },
        urls,
      ),
    });
    expect(urls).toHaveLength(1);
    // The mirror node needs a timestamp range (at most 7 days) to filter by topic.
    const nowS = Math.floor(Date.now() / 1000);
    expect(urls[0]).toMatch(new RegExp(`^https://testnet\\.mirrornode\\.hedera\\.com/api/v1/contracts/${POOL}/results/logs\\?topic0=${RESCUE_SETTLED_TOPIC}&timestamp=gte:(\\d+)&timestamp=lte:(\\d+)&order=desc&limit=100$`));
    const [, gte, lte] = /gte:(\d+)&timestamp=lte:(\d+)/.exec(urls[0]!)!;
    expect(Number(lte) - Number(gte)).toBe(6 * 86_400);
    expect(Math.abs(Number(lte) - nowS)).toBeLessThan(60);
    const when = new Date(1796530631 * 1000).toISOString().replace('T', ' ').slice(0, 16);
    expect(facts).toEqual([
      'The Hedera mirror node shows 2 settled rescues for loan 18.',
      `The last one settled at ${when} UTC, transaction hash ending beef.`,
    ]);
  });

  it('says one settled rescue in words, and matches the padded loan id case-insensitively', async () => {
    const l = log(255, '0x12345678', '1796530631.0');
    l.topics[2] = l.topics[2]!.toUpperCase().replace('0X', '0x');
    const facts = await mirrorRescueFacts(MIRROR, POOL, '255', { fetchImpl: fetchOk({ logs: [l] }) });
    expect(facts[0]).toBe('The Hedera mirror node shows one settled rescue for loan 255.');
    expect(facts[1]).toContain('transaction hash ending 5678');
  });

  it('omits the time line when the log has no timestamp, and the tail when it has no hash', async () => {
    expect(await mirrorRescueFacts(MIRROR, POOL, '3', { fetchImpl: fetchOk({ logs: [{ topics: [RESCUE_SETTLED_TOPIC, pad(1), pad(3)] }] }) })).toEqual([
      'The Hedera mirror node shows one settled rescue for loan 3.',
    ]);
    const noHash = await mirrorRescueFacts(MIRROR, POOL, '3', { fetchImpl: fetchOk({ logs: [{ topics: [RESCUE_SETTLED_TOPIC, pad(1), pad(3)], timestamp: '0.0' }] }) });
    expect(noHash[1]).toBe('The last one settled at 1970-01-01 00:00 UTC.');
  });

  it('says no settled rescue when none match', async () => {
    expect(await mirrorRescueFacts(MIRROR, POOL, '9', { fetchImpl: fetchOk({ logs: [log(8, '0x1', '1.0')] }) })).toEqual([
      'The Hedera mirror node shows no settled rescue for loan 9 in the last 6 days.',
    ]);
    expect(await mirrorRescueFacts(MIRROR, POOL, '9', { fetchImpl: fetchOk({}) })).toEqual(['The Hedera mirror node shows no settled rescue for loan 9 in the last 6 days.']);
  });

  it('returns [] on an HTTP error, a timeout, a network error or garbage', async () => {
    const http500 = (async () => new Response('oops', { status: 500 })) as unknown as typeof fetch;
    expect(await mirrorRescueFacts(MIRROR, POOL, '1', { fetchImpl: http500 })).toEqual([]);
    const garbage = (async () => new Response('<html>', { status: 200 })) as unknown as typeof fetch;
    expect(await mirrorRescueFacts(MIRROR, POOL, '1', { fetchImpl: garbage })).toEqual([]);
    const down = (async () => {
      throw new TypeError('fetch failed');
    }) as unknown as typeof fetch;
    expect(await mirrorRescueFacts(MIRROR, POOL, '1', { fetchImpl: down })).toEqual([]);
    const hang = ((_url: string, init: RequestInit) =>
      new Promise<Response>((_res, rej) => init.signal!.addEventListener('abort', () => rej(init.signal!.reason)))) as unknown as typeof fetch;
    const t0 = Date.now();
    expect(await mirrorRescueFacts(MIRROR, POOL, '1', { fetchImpl: hang, timeoutMs: 50 })).toEqual([]);
    expect(Date.now() - t0).toBeLessThan(1000);
  });
});
