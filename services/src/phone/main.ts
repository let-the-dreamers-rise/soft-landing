/**
 * `pnpm phone`: the Phone_Call_Service (Requirement 27). Runs locally behind a free tunnel
 * (cloudflared quick tunnel or ngrok free) because Vercel cannot hold WebSockets.
 * Setup steps: docs/PHONE_CALL.md.
 */
import { createPublicClient, http } from 'viem';
import { sepolia } from 'viem/chains';
import { brainFromConfig } from './brain.js';
import { EnsNameBook } from './ensNames.js';
import { CallLog } from './callLog.js';
import { loadPhoneConfig, maskPhone } from './config.js';
import { CallScheduler, createTwilioDialer } from './dialer.js';
import { createLiveChain, createLiveHcs } from './live.js';
import { watchMaydays } from './maydayWatch.js';
import { createPhoneServer } from './server.js';

const log = (line: string) => console.info(line);
const loaded = loadPhoneConfig(process.env);
if (!loaded.ok) {
  console.error('Phone call service is not configured. Fix these in .env (see docs/PHONE_CALL.md):');
  for (const e of loaded.errors) console.error(`  - ${e}`);
  process.exit(1);
}
const config = loaded.config;

// Rescuer names come from the ENS fleet on Sepolia when ENS_ROOT is set (Requirement 20.6).
const ensRoot = process.env['ENS_ROOT']?.trim();
const nameBook = ensRoot
  ? new EnsNameBook(createPublicClient({ chain: sepolia, transport: http(process.env['SEPOLIA_RPC_URL']?.trim() || 'https://ethereum-sepolia-rpc.publicnode.com') }), ensRoot, config.agentNames)
  : null;
nameBook?.start();
const chain = createLiveChain(config, () => nameBook?.names ?? config.agentNames);
const hcs = await createLiveHcs(config, log);
const callLog = new CallLog({ submit: hcs.submitCall, log });
const brain = brainFromConfig(config.llm, { onCost: hcs.logCost });
const dialer = createTwilioDialer({
  accountSid: config.twilio.accountSid,
  authToken: config.twilio.authToken,
  from: config.twilio.from,
  publicUrl: config.publicUrl,
  record: config.twilio.record,
});
const scheduler = new CallScheduler({
  dialer,
  to: config.twilio.borrower,
  maxPerHour: config.maxCallsPerHour,
  onPlaced: (r) =>
    callLog.emit({
      callId: r.callSid,
      loanId: r.loanId,
      dir: 'outbound',
      event: 'placed',
      text: `Calling the borrower's phone ${maskPhone(config.twilio.borrower)} (${r.reason === 'mayday' ? `Mayday, round ${r.roundId}` : r.reason === 'crash' ? 'judge crashed the loan' : 'manual trigger'}).`,
    }),
  onFailed: (r, error) => log(`[phone] could not call for loan ${r.loanId}: ${error}`),
});

const phone = createPhoneServer({
  mode: config.mode,
  publicUrl: config.publicUrl,
  relayUrl: config.relayUrl,
  authToken: config.twilio.authToken,
  borrowerNumber: config.twilio.borrower,
  voice: config.twilio.voice,
  triggerSecret: config.triggerSecret,
  corsOrigin: config.corsOrigin,
  scheduler,
  dialer,
  log: callLog,
  session: { readSnapshot: chain.readSnapshot, executor: chain.executor, brain, log: callLog },
  defaultLoanId: () => config.defaultLoanId,
  captureDir: process.env['PHONE_CAPTURE_DIR']?.trim() || null,
  health: () => ({
    brain: brain.provider,
    model: brain.model,
    agent: chain.agentAddress,
    callTopic: config.hcs.callTopicId,
    mayday: Boolean(config.chain.bidTopicId),
    trigger: Boolean(config.triggerSecret),
    mode: config.mode,
    recording: config.twilio.record,
    activeCall: scheduler.isActive(),
    ensRoot: ensRoot ?? null,
    ensNames: nameBook ? nameBook.names.size : 0,
    ensError: nameBook?.lastError ?? null,
  }),
});

phone.server.listen(config.port, () => {
  log('');
  log(`Soft Landing phone agent on http://localhost:${config.port}  (Hedera testnet only)`);
  log(`  Public URL ............ ${config.publicUrl}`);
  log(`  Voice mode ............ ${config.mode === 'relay' ? `ConversationRelay at ${config.relayUrl}` : '<Gather> speech turns (works on a Twilio trial)'}`);
  log(`  Twilio number voice webhook (inbound, HTTP POST): ${config.publicUrl}/twiml/inbound`);
  log(`  Calls go to ........... ${maskPhone(config.twilio.borrower)} (your Verified_Number)`);
  log(`  Phone_Agent delegate .. ${chain.agentAddress}`);
  log(`  Brain ................. ${brain.provider}${brain.model ? ` (${brain.model})` : ' (deterministic templates)'}`);
  log(`  Call_Topic ............ ${config.hcs.callTopicId ?? 'not set: events stay in this log'}`);
  log(`  Mayday watch .......... ${config.chain.bidTopicId ? `Bid_Topic ${config.chain.bidTopicId}` : 'off (no BID_TOPIC_ID)'}`);
  log(`  Crash trigger ......... ${config.triggerSecret ? 'POST /trigger enabled' : 'off (no PHONE_TRIGGER_SECRET)'}`);
  log(`  Cockpit event stream .. ${config.publicUrl}/events`);
  log('');
});

const abort = new AbortController();
if (config.chain.bidTopicId) {
  void watchMaydays(
    config.chain.bidTopicId,
    config.chain.mirrorUrl,
    { delegateOf: chain.delegateOf, agentAddress: chain.agentAddress, request: (r) => scheduler.request(r), log },
    abort.signal,
  );
}

async function shutdown(): Promise<void> {
  abort.abort();
  await phone.close();
  await callLog.flush();
  process.exit(0);
}
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
