/**
 * Composition root of the phone agent, for every carrier. `main.ts` (pnpm phone), the services
 * process and `scripts/phone-call.ts` (npm run phone:call) all start the agent through here.
 *
 * Carrier: PHONE_PROVIDER=twilio|exotel|vonage|telnyx, else the first configured one in the order
 * Ash settled on (twilio trial gather, exotel, vonage, telnyx). Every carrier runs the same
 * CallSession; the streaming ones add VAD, STT, TTS and barge-in (stream/voiceLoop.ts).
 */
import { join } from 'node:path';
import type { CallExecutor, LoanSnapshot } from '@soft-landing/core/voice/types';
import { createPublicClient, http, type PublicClient } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { EnsNameBook } from './ensNames.js';
import { brainFromConfig, type Brain } from './brain.js';
import { CallLog, type SubmitCall } from './callLog.js';
import { loadPhoneConfig, maskPhone, type PhoneConfig } from './config.js';
import { CallScheduler, createTwilioDialer, type Dialer, type ScheduleResult } from './dialer.js';
import { findDemoLoan, mirrorRescueFacts, readDeployments, REPO_ROOT } from './grounding.js';
import { createLiveChain, createLiveHcs, hederaTestnet, type LiveChain } from './live.js';
import { createExotelProvider, loadExotelConfig, type ExotelProvider } from './providers/exotel.js';
import { ExotelFlowCalls } from './providers/exotelFlow.js';
import { CallRegistry, createCarrierRoutes, exotelFlowKey, providerDialer } from './providers/routes.js';
import { createTelnyxProvider, loadTelnyxConfig } from './providers/telnyx.js';
import type { PhoneProvider, ProviderName } from './providers/types.js';
import { createVonageProvider, ensureVonageApplication, loadVonageConfig } from './providers/vonage.js';
import { createPhoneServer, type ExtraRoutes, type PhoneServer } from './server.js';
import { speechFromEnv } from './speech/index.js';
import type { Stt, Tts } from './speech/types.js';
import { TranscriptStore } from './transcript.js';

type Env = Record<string, string | undefined>;

export const CALL_LOG_DIR = join(REPO_ROOT, 'logs', 'calls');

export interface ChainLike {
  agentAddress: `0x${string}`;
  readSnapshot(loanId: string): Promise<LoanSnapshot>;
  delegateOf(loanId: string): Promise<string>;
  executor(loanId: string): CallExecutor;
}

export interface StartOptions {
  env?: Env;
  /** Overrides PHONE_PUBLIC_URL (the tunnel URL found at runtime). */
  publicUrl?: string;
  /** Tests and the dry run inject these instead of the live network. */
  fetchImpl?: typeof fetch;
  chain?: ChainLike;
  brain?: Brain;
  stt?: Stt | null;
  tts?: Tts | null;
  submitCall?: SubmitCall | null;
  transcriptDir?: string;
  /** Skip the loan discovery read (the dry run sets PHONE_LOAN_ID). */
  discoverLoan?: boolean;
  log?: (line: string) => void;
}

export interface PhoneService {
  config: PhoneConfig;
  provider: ProviderName;
  carrier: PhoneProvider | null;
  phone: PhoneServer;
  scheduler: CallScheduler;
  registry: CallRegistry;
  transcripts: TranscriptStore;
  callLog: CallLog;
  brain: Brain;
  speech: { stt: string; tts: string; notes: string[] };
  loanId: string | null;
  listen(port?: number): Promise<number>;
  /** Rings MY_PHONE about the loan (the scheduler's limits apply). */
  call(loanId?: string): Promise<ScheduleResult>;
  banner(): string[];
  close(): Promise<void>;
}

export class ConfigError extends Error {
  constructor(readonly errors: string[]) {
    super(`phone agent not configured:\n  - ${errors.join('\n  - ')}`);
  }
}

function carrierFor(config: PhoneConfig, env: Env, o: StartOptions, log: (l: string) => void): Promise<PhoneProvider> {
  const base = { publicUrl: config.publicUrl, log, ...(o.fetchImpl ? { fetchImpl: o.fetchImpl } : {}) };
  switch (config.provider) {
    case 'exotel': {
      const c = loadExotelConfig(env);
      if (!c.ok) throw new ConfigError(c.errors);
      return Promise.resolve(createExotelProvider({ ...base, config: c.config }));
    }
    case 'vonage': {
      const c = loadVonageConfig(env);
      if (!c.ok) throw new ConfigError(c.errors);
      return (async () => {
        let cfg = c.config;
        if (!cfg.canCall) {
          if (!cfg.apiKey || !cfg.apiSecret) throw new ConfigError(['VONAGE_APPLICATION_ID and VONAGE_PRIVATE_KEY_PATH, or VONAGE_API_KEY and VONAGE_API_SECRET to create them']);
          const app = await ensureVonageApplication({
            apiKey: cfg.apiKey,
            apiSecret: cfg.apiSecret,
            name: 'soft-landing-phone',
            answerUrl: `${config.publicUrl}/vonage/answer`,
            eventUrl: `${config.publicUrl}/vonage/event`,
            ...(o.fetchImpl ? { fetchImpl: o.fetchImpl } : {}),
          });
          log(`[vonage] created a Voice application. Add to .env: VONAGE_APPLICATION_ID=${app.id} and VONAGE_PRIVATE_KEY_PATH=${app.privateKeyPath}`);
          const again = loadVonageConfig({ ...env, VONAGE_APPLICATION_ID: app.id, VONAGE_PRIVATE_KEY_PATH: app.privateKeyPath });
          if (!again.ok) throw new ConfigError(again.errors);
          cfg = again.config;
        }
        return createVonageProvider({ ...base, config: cfg });
      })();
    }
    case 'telnyx': {
      const c = loadTelnyxConfig(env);
      if (!c.ok) throw new ConfigError(c.errors);
      return Promise.resolve(createTelnyxProvider({ ...base, config: c.config }));
    }
    case 'twilio':
      throw new Error('twilio is wired separately');
  }
}

export async function startPhoneService(o: StartOptions = {}): Promise<PhoneService> {
  const env: Env = { ...(o.env ?? process.env), ...(o.publicUrl ? { PHONE_PUBLIC_URL: o.publicUrl } : {}) };
  const log = o.log ?? ((l: string) => console.info(l));
  const deployments = readDeployments(env);
  const loaded = loadPhoneConfig(env, { deployments });
  if (!loaded.ok) throw new ConfigError(loaded.errors);
  const config = loaded.config;

  // Rescuer names come from the ENS fleet on Sepolia when ENS_ROOT is set (Requirement 20.6).
  const ensRoot = process.env['ENS_ROOT']?.trim();
  const nameBook = !o.chain && ensRoot
    ? new EnsNameBook(createPublicClient({ chain: sepolia, transport: http(process.env['SEPOLIA_RPC_URL']?.trim() || 'https://ethereum-sepolia-rpc.publicnode.com') }) as never, ensRoot, config.agentNames)
    : null;
  nameBook?.start();
  const chain: ChainLike = o.chain ?? (createLiveChain(config, () => nameBook?.names ?? config.agentNames) as LiveChain);
  const hcs = o.submitCall !== undefined ? { submitCall: o.submitCall, logCost: () => {} } : await createLiveHcs(config, log);
  const callLog = new CallLog({ submit: hcs.submitCall, log });
  const brain = o.brain ?? brainFromConfig(config.llm, { onCost: hcs.logCost, ...(o.fetchImpl ? { fetchImpl: o.fetchImpl } : {}) });

  // Speech for the streaming carriers.
  const sel = o.stt !== undefined || o.tts !== undefined ? null : speechFromEnv(env);
  const stt = o.stt !== undefined ? o.stt : (sel?.stt ?? null);
  const tts = o.tts !== undefined ? o.tts : (sel?.tts ?? null);
  const speech = { stt: stt?.name ?? 'none', tts: tts?.name ?? 'none', notes: sel?.notes ?? [] };

  const transcripts = new TranscriptStore({
    dir: o.transcriptDir ?? CALL_LOG_DIR,
    log: callLog,
    defaults: { provider: config.provider, stt: stt?.name ?? null, tts: tts?.name ?? null, brain: brain.model ?? brain.provider },
  });

  // The demo loan: PHONE_LOAN_ID, else the newest loan that names the Phone_Agent as delegate.
  let loanId = config.defaultLoanId;
  if (!loanId && o.discoverLoan !== false) {
    try {
      const client = createPublicClient({ chain: hederaTestnet, transport: http(config.chain.rpcUrl, { timeout: 8000 }) }) as unknown as PublicClient;
      const borrowerKey = env['E2E_BORROWER_KEY']?.trim();
      const borrowerAddr = borrowerKey ? privateKeyToAccount((borrowerKey.startsWith('0x') ? borrowerKey : `0x${borrowerKey}`) as `0x${string}`).address : null;
      const found = await findDemoLoan(client, config.chain.pool, chain.agentAddress, borrowerAddr);
      if (found) {
        loanId = found.loanId;
        log(`[phone] demo loan ${loanId} (${found.why === 'delegate' ? 'its Agent_Delegate is the Phone_Agent' : "the e2e borrower's loan"})`);
      }
    } catch (err) {
      log(`[phone] could not look up the demo loan on Hedera testnet: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  const registry = new CallRegistry();
  const extraFacts = (id: string) => mirrorRescueFacts(config.chain.mirrorUrl, config.chain.pool, id, o.fetchImpl ? { fetchImpl: o.fetchImpl } : {});
  const sessionBase = { readSnapshot: chain.readSnapshot, executor: chain.executor, brain, log: callLog, extraFacts };

  let carrier: PhoneProvider | null = null;
  let dialer: Dialer;
  if (config.provider === 'twilio') {
    dialer = createTwilioDialer({
      accountSid: config.twilio.accountSid,
      authToken: config.twilio.authToken,
      from: config.twilio.from,
      publicUrl: config.publicUrl,
      record: config.twilio.record,
      trial: config.twilio.trial,
      ...(o.fetchImpl ? { fetchImpl: o.fetchImpl } : {}),
    });
  } else {
    carrier = await carrierFor(config, env, o, log);
    dialer = providerDialer(carrier, registry, (rec) => {
      if (rec.callId) {
        transcripts.meta(rec.callId, { provider: rec.provider, mode: rec.mode ?? 'unknown', loanId: rec.loanId, borrower: maskPhone(config.twilio.borrower), fallbackReason: rec.fallbackReason });
      }
    });
  }

  const scheduler = new CallScheduler({
    dialer,
    to: config.twilio.borrower,
    maxPerHour: config.maxCallsPerHour,
    // A trial sends no status callbacks: free the line after the trial's 10-minute call cap.
    ...(config.provider === 'twilio' && config.twilio.trial ? { activeTimeoutMs: 11 * 60_000 } : {}),
    onPlaced: (r) =>
      callLog.emit({
        callId: r.callSid,
        loanId: r.loanId,
        dir: 'outbound',
        event: 'placed',
        text: `Calling the borrower's phone ${maskPhone(config.twilio.borrower)} through ${config.provider} (${r.reason === 'mayday' ? `Mayday, round ${r.roundId}` : r.reason === 'crash' ? 'judge crashed the loan' : 'manual trigger'}).`,
      }),
    onFailed: (r, error) => log(`[phone] could not call for loan ${r.loanId}: ${error}`),
  });

  let extra: ExtraRoutes | undefined;
  if (carrier) {
    const exo = config.provider === 'exotel' ? loadExotelConfig(env) : null;
    const flowKey = exo?.ok && exo.config.flowAppId ? exotelFlowKey(exo.config.apiToken) : null;
    const flowCalls = flowKey
      ? new ExotelFlowCalls({
          session: { ...sessionBase, defaultLoanId: () => loanId },
          loanOf: (sid) => registry.byCall(sid)?.loanId ?? null,
          borrower: config.twilio.borrower,
        })
      : null;
    extra = createCarrierRoutes({
      provider: carrier as ExotelProvider,
      registry,
      borrower: config.twilio.borrower,
      stt,
      tts,
      session: sessionBase,
      defaultLoanId: () => loanId,
      transcripts,
      connected: (id, loan) => scheduler.connected(id, loan),
      ended: (id) => scheduler.ended(id),
      flow: flowCalls && flowKey ? { calls: flowCalls, key: flowKey } : null,
      log,
    });
  }

  const phone = createPhoneServer({
    mode: config.mode,
    publicUrl: config.publicUrl,
    relayUrl: config.relayUrl,
    authToken: config.twilio.authToken,
    borrowerNumber: config.twilio.borrower,
    voice: config.twilio.voice,
    trial: config.twilio.trial,
    language: config.twilio.language,
    twilioEnabled: config.provider === 'twilio',
    ...(extra ? { extra } : {}),
    triggerSecret: config.triggerSecret,
    corsOrigin: config.corsOrigin,
    scheduler,
    dialer,
    log: callLog,
    session: sessionBase,
    defaultLoanId: () => loanId,
    captureDir: env['PHONE_CAPTURE_DIR']?.trim() || null,
    logLine: log,
    health: () => ({
      provider: config.provider,
      brain: brain.provider,
      model: brain.model,
      stt: speech.stt,
      tts: speech.tts,
      agent: chain.agentAddress,
      loan: loanId,
      callTopic: config.hcs.callTopicId,
      mayday: Boolean(config.chain.bidTopicId),
      trigger: Boolean(config.triggerSecret),
      mode: config.provider === 'twilio' ? config.mode : 'stream',
      trial: config.twilio.trial,
      activeCall: scheduler.isActive(),
    }),
  });

  const flowKeyLine = (() => {
    if (config.provider !== 'exotel') return null;
    const exo = loadExotelConfig(env);
    return exo.ok && exo.config.flowAppId ? exotelFlowKey(exo.config.apiToken) : null;
  })();

  return {
    config,
    provider: config.provider,
    carrier,
    phone,
    scheduler,
    registry,
    transcripts,
    callLog,
    brain,
    speech,
    get loanId() {
      return loanId;
    },
    listen(port = config.port) {
      return new Promise((resolve, reject) => {
        phone.server.once('error', reject);
        phone.server.listen(port, env['PHONE_HOST']?.trim() || '127.0.0.1', () => {
          const a = phone.server.address();
          resolve(typeof a === 'object' && a ? a.port : port);
        });
      });
    },
    async call(id) {
      const target = id ?? loanId;
      if (!target) return { status: 'failed', error: 'no loan: set PHONE_LOAN_ID or open a phone loan in the cockpit' };
      return scheduler.request({ loanId: target, roundId: null, reason: 'manual' });
    },
    banner() {
      const lines = [
        `Soft Landing phone agent (Hedera testnet only), carrier ${config.provider}`,
        `  Public URL ............ ${config.publicUrl}`,
        `  Calls go to ........... ${maskPhone(config.twilio.borrower)}`,
        `  Phone_Agent delegate .. ${chain.agentAddress}`,
        `  Demo loan ............. ${loanId ?? 'none found (set PHONE_LOAN_ID)'}`,
        `  Brain ................. ${brain.provider}${brain.model ? ` (${brain.model})` : ' (deterministic templates)'}`,
        `  Call_Topic ............ ${config.hcs.callTopicId ?? 'not set: events stay in this log and logs/calls/'}`,
      ];
      if (config.provider === 'twilio') {
        lines.push(`  Twilio mode ........... ${config.mode}${config.twilio.trial ? ' (trial: To/From/Url only, unsigned webhooks from known calls accepted)' : ''}, voice ${config.twilio.voice ?? 'default'}, ${config.twilio.language}`);
      } else {
        lines.push(`  Speech ................ STT ${speech.stt}, TTS ${speech.tts}`);
        for (const n of speech.notes) lines.push(`    note: ${n}`);
        if (carrier?.media) lines.push(`  Media socket .......... ${config.publicUrl.replace(/^https:/, 'wss:')}${carrier.media.path}`);
        if (flowKeyLine) {
          lines.push(`  Exotel flow Gather URL  ${config.publicUrl}/exotel/gather?k=${flowKeyLine}`);
          lines.push(`  Exotel flow Passthru .. ${config.publicUrl}/exotel/passthru?k=${flowKeyLine}`);
        }
      }
      return lines;
    },
    async close() {
      await phone.close();
      transcripts.close();
      await callLog.flush();
    },
  };
}
