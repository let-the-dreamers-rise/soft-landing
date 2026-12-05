/**
 * Deployed addresses and topic ids the cockpit reads (Hedera testnet only).
 * Values come from NEXT_PUBLIC_* env vars, filled from the README deployment table.
 * Nothing is hard-coded: when a value is missing the cockpit says so instead of faking data.
 */
import { isAddress } from 'viem';
import { HEDERA_TESTNET_RPC_URL } from './chain';

export interface Deployment {
  pool: `0x${string}`;
  feed: `0x${string}`;
  /** Bid_Topic id, for example 0.0.67890. */
  bidTopicId: string;
  /** Mirror node base URL. */
  mirrorUrl: string;
  rpcUrl: string;
  /** Loan the cockpit follows by default. */
  defaultLoanId: string | null;
}

export interface RawDeployment {
  pool?: string;
  feed?: string;
  bidTopicId?: string;
  mirrorUrl?: string;
  rpcUrl?: string;
  defaultLoanId?: string;
}

const TOPIC_ID = /^0\.0\.\d{1,12}$/;
const UINT = /^\d{1,18}$/;
export const DEFAULT_MIRROR_URL = 'https://testnet.mirrornode.hedera.com';

export type DeploymentResult = { ok: true; deployment: Deployment } | { ok: false; missing: string[] };

/** Validates raw values. Reports every missing or malformed field by name. */
export function parseDeployment(raw: RawDeployment): DeploymentResult {
  const missing: string[] = [];
  const pool = raw.pool?.trim() ?? '';
  const feed = raw.feed?.trim() ?? '';
  const topic = raw.bidTopicId?.trim() ?? '';
  if (!isAddress(pool, { strict: false })) missing.push('NEXT_PUBLIC_POOL_ADDRESS');
  if (!isAddress(feed, { strict: false })) missing.push('NEXT_PUBLIC_FEED_ADDRESS');
  if (!TOPIC_ID.test(topic)) missing.push('NEXT_PUBLIC_BID_TOPIC_ID');
  if (missing.length) return { ok: false, missing };
  const loan = raw.defaultLoanId?.trim();
  return {
    ok: true,
    deployment: {
      pool: pool as `0x${string}`,
      feed: feed as `0x${string}`,
      bidTopicId: topic,
      mirrorUrl: raw.mirrorUrl?.trim() || DEFAULT_MIRROR_URL,
      rpcUrl: raw.rpcUrl?.trim() || HEDERA_TESTNET_RPC_URL,
      defaultLoanId: loan && UINT.test(loan) ? loan : null,
    },
  };
}

/** Reads the public env. Each variable is named literally so Next inlines it into the client bundle. */
export function deploymentFromEnv(): DeploymentResult {
  return parseDeployment({
    pool: process.env.NEXT_PUBLIC_POOL_ADDRESS,
    feed: process.env.NEXT_PUBLIC_FEED_ADDRESS,
    bidTopicId: process.env.NEXT_PUBLIC_BID_TOPIC_ID,
    mirrorUrl: process.env.NEXT_PUBLIC_MIRROR_URL,
    rpcUrl: process.env.NEXT_PUBLIC_RPC_URL,
    defaultLoanId: process.env.NEXT_PUBLIC_DEMO_LOAN_ID,
  });
}
