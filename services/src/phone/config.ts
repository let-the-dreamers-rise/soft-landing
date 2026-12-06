/**
 * Phone_Call_Service configuration (Requirement 27). Every value comes from env; nothing is
 * hard-coded except public testnet defaults. Hedera testnet only.
 *
 * Twilio: a trial account (TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN), its free trial number
 * (TWILIO_PHONE_NUMBER) and the Borrower's Verified_Number (BORROWER_PHONE_NUMBER).
 * PHONE_PUBLIC_URL is the https URL of the free tunnel that points at this process.
 */

import { PROVIDER_ORDER, type ProviderName } from './providers/types.js';

export const DEFAULT_PORT = 8787;
/** Twilio's Amazon Polly Indian English neural voice (Twilio TTS docs, Polly voices). */
export const TRIAL_VOICE = 'Polly.Kajal-Neural';
export const DEFAULT_RPC_URL = 'https://testnet.hashio.io/api';
export const DEFAULT_MIRROR_URL = 'https://testnet.mirrornode.hedera.com';
export const DEFAULT_MAX_CALLS_PER_HOUR = 6;
/** Claude model for phrasing (same default as /api/llm). */
export const DEFAULT_ANTHROPIC_MODEL = 'claude-haiku-5-5';
/** Gemini free-tier model (Google AI Studio pricing page, Dec 2026: free of charge on the free tier). */
export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';

export interface PhoneConfig {
  /** Carrier: PHONE_PROVIDER, else the first configured in PROVIDER_ORDER (twilio, exotel, vonage, telnyx). */
  provider: ProviderName;
  /**
   * gather (default): <Say> + <Gather input="speech"> turns, which Twilio trial accounts allow.
   * relay: <Connect><ConversationRelay> over a WebSocket, which trial accounts block (Twilio docs,
   * "Custom TwiML during trial"); use it on an upgraded account.
   */
  mode: 'gather' | 'relay';
  port: number;
  /** https origin of the tunnel, no trailing slash. */
  publicUrl: string;
  /** wss URL of the ConversationRelay socket. */
  relayUrl: string;
  twilio: {
    accountSid: string;
    authToken: string;
    /** The trial account's Twilio number, E.164. */
    from: string;
    /** The Borrower's Verified_Number, E.164. */
    borrower: string;
    /** Record outbound calls with Twilio call recording (default on). */
    record: boolean;
    /** Optional TTS voice for ConversationRelay; Twilio's default when unset. */
    voice: string | null;
    /**
     * TWILIO_TRIAL=1: place calls with only To, From and Url (a trial refuses StatusCallback,
     * Record and friends), accept unsigned webhooks from known calls, and speak en-IN.
     */
    trial: boolean;
    /** Say and Gather language (en-IN on a trial signed up in India, else en-US). */
    language: string;
  };
  /** Phone_Agent key: signs only as the Agent_Delegate of loans that name its address. */
  agentPrivateKey: `0x${string}`;
  /** Bearer secret for POST /trigger. Null disables the trigger. */
  triggerSecret: string | null;
  chain: {
    pool: `0x${string}`;
    feed: `0x${string}`;
    rpcUrl: string;
    mirrorUrl: string;
    bidTopicId: string | null;
  };
  hcs: {
    operatorId: string | null;
    operatorKey: string | null;
    /** Call_Topic for Call_Events. Falls back to LEDGER_TOPIC_ID. */
    callTopicId: string | null;
    ledgerTopicId: string | null;
    /** Ledger identity of the Voice_Agent (VOICE_AGENT_ACCOUNT_ID, else OPERATOR_ID). */
    agentAccountId: string | null;
  };
  /** Loan used for inbound calls until a trigger or Mayday names another. */
  defaultLoanId: string | null;
  maxCallsPerHour: number;
  /** Origin allowed to read the SSE event stream (the cockpit). */
  corsOrigin: string;
  llm: {
    anthropicKey: string | null;
    anthropicModel: string;
    anthropicPriceIn: number;
    anthropicPriceOut: number;
    geminiKey: string | null;
    geminiModel: string;
    geminiPriceIn: number;
    geminiPriceOut: number;
  };
  /** Display names for rescuer addresses, lower-case address to name (RESCUER_NAMES). */
  agentNames: Map<string, string>;
}

export type ConfigResult = { ok: true; config: PhoneConfig } | { ok: false; errors: string[] };

const E164 = /^\+[1-9]\d{6,14}$/;
const ACCOUNT_SID = /^AC[0-9a-fA-F]{32}$/;
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const KEY = /^0x[0-9a-fA-F]{64}$/;
const TOPIC = /^0\.0\.\d{1,12}$/;
const ACCOUNT = /^0\.0\.\d{1,12}$/;
const UINT = /^\d{1,18}$/;

type Env = Record<string, string | undefined>;

function get(env: Env, ...names: string[]): string | null {
  for (const n of names) {
    const v = env[n]?.trim();
    if (v) return v;
  }
  return null;
}

function num(env: Env, name: string, fallback: number): number {
  const raw = env[name]?.trim();
  const v = raw ? Number(raw) : NaN;
  return Number.isFinite(v) && v >= 0 ? v : fallback;
}

/** Parses RESCUER_NAMES="0xabc…=Undercutter,0xdef…=Steady". Bad entries are ignored. */
export function parseAgentNames(raw: string | null): Map<string, string> {
  const out = new Map<string, string>();
  for (const part of (raw ?? '').split(',')) {
    const [addr, name] = part.split('=').map((s) => s.trim());
    if (addr && name && ADDRESS.test(addr) && /^[\w .-]{1,32}$/.test(name)) out.set(addr.toLowerCase(), name);
  }
  return out;
}

/** "+919876543210" reads "ending 3210". Used everywhere a number would be logged or shown. */
export function maskPhone(n: string | null | undefined): string {
  const digits = String(n ?? '').replace(/\D/g, '');
  return digits.length >= 4 ? `ending ${digits.slice(-4)}` : 'unknown number';
}

/** Normalises a Twilio-style number for comparison: "+91 98765-43210" becomes "+919876543210". */
export function normaliseE164(n: string | null | undefined): string {
  const s = String(n ?? '').trim();
  return s.startsWith('+') ? `+${s.slice(1).replace(/\D/g, '')}` : s.replace(/\D/g, '');
}

/** True when the carrier's credentials are present in env. */
export function providerConfigured(env: Env, p: ProviderName): boolean {
  switch (p) {
    case 'twilio':
      return Boolean(get(env, 'TWILIO_ACCOUNT_SID'));
    case 'exotel':
      return Boolean(get(env, 'EXOTEL_API_KEY'));
    case 'vonage':
      return Boolean(get(env, 'VONAGE_APPLICATION_ID', 'VONAGE_API_KEY'));
    case 'telnyx':
      return Boolean(get(env, 'TELNYX_API_KEY'));
  }
}

/** PHONE_PROVIDER when set, else the first carrier with credentials in PROVIDER_ORDER, else twilio. */
export function resolveProvider(env: Env): { provider: ProviderName | null; reason: string } {
  const raw = get(env, 'PHONE_PROVIDER')?.toLowerCase();
  if (raw) {
    return (PROVIDER_ORDER as readonly string[]).includes(raw)
      ? { provider: raw as ProviderName, reason: 'PHONE_PROVIDER' }
      : { provider: null, reason: `PHONE_PROVIDER must be one of ${PROVIDER_ORDER.join(', ')}` };
  }
  const first = PROVIDER_ORDER.find((p) => providerConfigured(env, p));
  return { provider: first ?? 'twilio', reason: first ? `first configured in ${PROVIDER_ORDER.join(' > ')}` : 'default' };
}

export interface LoadOptions {
  /** Pool and feed from deployments/testnet.json, used when env does not name them. */
  deployments?: { pool: string; feed: string } | null;
}

export function loadPhoneConfig(env: Env, opts: LoadOptions = {}): ConfigResult {
  const errors: string[] = [];
  const picked = resolveProvider(env);
  if (!picked.provider) errors.push(picked.reason);
  const provider: ProviderName = picked.provider ?? 'twilio';
  const isTwilio = provider === 'twilio';
  const req = (name: string, re: RegExp, value: string | null, hint: string): string => {
    if (!value) errors.push(`${name} is missing (${hint})`);
    else if (!re.test(value)) errors.push(`${name} is malformed (${hint})`);
    return value ?? '';
  };

  const trial = /^(1|true|yes)$/i.test(get(env, 'TWILIO_TRIAL') ?? '');
  let accountSid = '';
  let authToken = '';
  let from = '';
  if (isTwilio) {
    accountSid = req('TWILIO_ACCOUNT_SID', ACCOUNT_SID, get(env, 'TWILIO_ACCOUNT_SID'), 'AC followed by 32 hex characters, from the Twilio Console');
    authToken = get(env, 'TWILIO_AUTH_TOKEN') ?? '';
    if (!authToken) errors.push('TWILIO_AUTH_TOKEN is missing (Twilio Console, Account info)');
    from = req('TWILIO_PHONE_NUMBER', E164, normaliseE164(get(env, 'TWILIO_PHONE_NUMBER')) || null, 'your free trial number in E.164, for example +15551234567');
    if (trial && from.startsWith('+91')) {
      errors.push('TWILIO_PHONE_NUMBER must be the number Twilio gave your trial (a non-Indian number), not your own +91 phone');
    }
  }
  const borrower = req(
    'BORROWER_PHONE_NUMBER',
    E164,
    normaliseE164(get(env, 'BORROWER_PHONE_NUMBER', 'MY_PHONE')) || null,
    'your own verified number in E.164, for example +919876543210 (MY_PHONE works too)',
  );

  let publicUrl = get(env, 'PHONE_PUBLIC_URL') ?? '';
  let relayUrl = '';
  if (!publicUrl) {
    errors.push('PHONE_PUBLIC_URL is missing (the https URL your cloudflared or ngrok tunnel prints)');
  } else {
    try {
      const u = new URL(publicUrl);
      if (u.protocol !== 'https:') errors.push('PHONE_PUBLIC_URL must start with https:// (Twilio needs TLS for wss)');
      if (u.search || u.hash) errors.push('PHONE_PUBLIC_URL must not have a query or fragment');
      publicUrl = `${u.origin}${u.pathname.replace(/\/+$/, '')}`;
      relayUrl = `${publicUrl.replace(/^https:/, 'wss:')}/relay`;
    } catch {
      errors.push('PHONE_PUBLIC_URL is not a valid URL');
    }
  }

  // The e2e delegate key is the Agent_Delegate of the demo loans, so it can stand in for the Phone_Agent.
  const rawKey = get(env, 'PHONE_AGENT_PRIVATE_KEY', 'E2E_DELEGATE_KEY');
  const agentPrivateKey = req('PHONE_AGENT_PRIVATE_KEY', KEY, rawKey && !rawKey.startsWith('0x') ? `0x${rawKey}` : rawKey, '0x + 64 hex; run pnpm phone:keygen') as `0x${string}`;
  const pool = req('POOL_ADDRESS', ADDRESS, get(env, 'POOL_ADDRESS', 'NEXT_PUBLIC_POOL_ADDRESS', 'LENDING_POOL_ADDRESS') ?? opts.deployments?.pool ?? null, 'LendingPool address on Hedera testnet') as `0x${string}`;
  const feed = req('FEED_ADDRESS', ADDRESS, get(env, 'FEED_ADDRESS', 'NEXT_PUBLIC_FEED_ADDRESS', 'SIMULATED_FEED_ADDRESS') ?? opts.deployments?.feed ?? null, 'SimulatedFeed address on Hedera testnet') as `0x${string}`;

  const trigger = get(env, 'PHONE_TRIGGER_SECRET');
  if (trigger && trigger.length < 16) errors.push('PHONE_TRIGGER_SECRET must be at least 16 characters');

  const optional = (name: string, re: RegExp, value: string | null): string | null => {
    if (value && !re.test(value)) {
      errors.push(`${name} is malformed`);
      return null;
    }
    return value;
  };
  const bidTopicId = optional('BID_TOPIC_ID', TOPIC, get(env, 'BID_TOPIC_ID', 'NEXT_PUBLIC_BID_TOPIC_ID'));
  const ledgerTopicId = optional('LEDGER_TOPIC_ID', TOPIC, get(env, 'LEDGER_TOPIC_ID'));
  const callTopicId = optional('CALL_TOPIC_ID', TOPIC, get(env, 'CALL_TOPIC_ID')) ?? ledgerTopicId;
  const operatorId = optional('OPERATOR_ID', ACCOUNT, get(env, 'OPERATOR_ID'));
  const agentAccountId = optional('VOICE_AGENT_ACCOUNT_ID', ACCOUNT, get(env, 'VOICE_AGENT_ACCOUNT_ID')) ?? operatorId;
  const defaultLoanId = optional('PHONE_LOAN_ID', UINT, get(env, 'PHONE_LOAN_ID', 'NEXT_PUBLIC_DEMO_LOAN_ID'));

  const rpcUrl = get(env, 'HEDERA_RPC_URL', 'NEXT_PUBLIC_RPC_URL') ?? DEFAULT_RPC_URL;
  if (!/testnet/i.test(rpcUrl)) {
    errors.push('HEDERA_RPC_URL must be a Hedera testnet relay (testnet only)');
  }

  const modeRaw = (get(env, 'PHONE_MODE') ?? 'gather').toLowerCase();
  if (modeRaw !== 'gather' && modeRaw !== 'relay') errors.push('PHONE_MODE must be gather or relay');
  const mode: 'gather' | 'relay' = modeRaw === 'relay' ? 'relay' : 'gather';
  const recordRaw = get(env, 'PHONE_RECORD_CALLS');

  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    config: {
      provider,
      mode,
      port: Math.trunc(num(env, 'PHONE_PORT', DEFAULT_PORT)) || DEFAULT_PORT,
      publicUrl,
      relayUrl,
      twilio: {
        accountSid,
        authToken,
        from,
        borrower,
        // Trial accounts strip recording, so it is on by default only in relay mode (upgraded accounts).
        // A trial refuses Record, so it is never sent there.
        record: trial ? false : recordRaw ? recordRaw === 'true' : mode === 'relay',
        voice: get(env, 'PHONE_TTS_VOICE') ?? (trial ? TRIAL_VOICE : null),
        trial,
        language: get(env, 'PHONE_LANGUAGE') ?? (trial || borrower.startsWith('+91') ? 'en-IN' : 'en-US'),
      },
      agentPrivateKey,
      triggerSecret: trigger,
      chain: { pool, feed, rpcUrl, mirrorUrl: get(env, 'NEXT_PUBLIC_MIRROR_URL', 'MIRROR_URL') ?? DEFAULT_MIRROR_URL, bidTopicId },
      hcs: { operatorId, operatorKey: get(env, 'OPERATOR_KEY'), callTopicId, ledgerTopicId, agentAccountId },
      defaultLoanId,
      maxCallsPerHour: Math.max(1, Math.trunc(num(env, 'PHONE_MAX_CALLS_PER_HOUR', DEFAULT_MAX_CALLS_PER_HOUR))),
      corsOrigin: get(env, 'PHONE_CORS_ORIGIN') ?? '*',
      llm: {
        anthropicKey: get(env, 'ANTHROPIC_API_KEY'),
        anthropicModel: get(env, 'ANTHROPIC_MODEL') ?? DEFAULT_ANTHROPIC_MODEL,
        anthropicPriceIn: num(env, 'ANTHROPIC_PRICE_IN_PER_MTOK', 0.1),
        anthropicPriceOut: num(env, 'ANTHROPIC_PRICE_OUT_PER_MTOK', 0.5),
        geminiKey: get(env, 'GEMINI_API_KEY'),
        geminiModel: get(env, 'GEMINI_MODEL') ?? DEFAULT_GEMINI_MODEL,
        // Free tier: no charge. Set these if you move the key to a paid tier.
        geminiPriceIn: num(env, 'GEMINI_PRICE_IN_PER_MTOK', 0),
        geminiPriceOut: num(env, 'GEMINI_PRICE_OUT_PER_MTOK', 0),
      },
      agentNames: parseAgentNames(get(env, 'RESCUER_NAMES')),
    },
  };
}
