/**
 * `pnpm phone`: the Phone_Call_Service (Requirement 27) for any carrier (PHONE_PROVIDER). Runs
 * locally behind a free tunnel (cloudflared quick tunnel or ngrok free) because Vercel cannot hold
 * WebSockets. `npm run phone:call` starts this plus the tunnel and places one call.
 * Setup steps: docs/PHONE_CALL.md.
 */
import { watchMaydays } from './maydayWatch.js';
import { ConfigError, startPhoneService, type PhoneService } from './run.js';

const log = (line: string) => console.info(line);
// Inside `pnpm services` (PHONE_EMBEDDED=1) a phone misconfiguration must not stop the agents.
const embedded = process.env['PHONE_EMBEDDED'] === '1';

async function run(svc: PhoneService): Promise<void> {
  const port = await svc.listen();
  log('');
  log(`Listening on http://localhost:${port}`);
  for (const l of svc.banner()) log(l);
  log(`  Cockpit event stream .. ${svc.config.publicUrl}/events`);
  if (svc.provider === 'twilio') log(`  Twilio number voice webhook (inbound, HTTP POST): ${svc.config.publicUrl}/twiml/inbound`);
  log('');

  const abort = new AbortController();
  const bidTopic = svc.config.chain.bidTopicId;
  // PHONE_MAYDAY_CALLS=0: ring only on an explicit /trigger (a filmed take), never on every new round.
  if (bidTopic && process.env['PHONE_MAYDAY_CALLS'] !== '0') {
    const { createLiveChain } = await import('./live.js');
    const chain = createLiveChain(svc.config);
    void watchMaydays(
      bidTopic,
      svc.config.chain.mirrorUrl,
      { delegateOf: chain.delegateOf, agentAddress: chain.agentAddress, request: (r) => svc.scheduler.request(r), log },
      abort.signal,
    );
  }

  const shutdown = async () => {
    abort.abort();
    await svc.close();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

try {
  await run(await startPhoneService({ log }));
} catch (err) {
  if (!(err instanceof ConfigError)) throw err;
  console.error('Phone call service is not configured. Fix these in .env (see docs/PHONE_CALL.md):');
  for (const e of err.errors) console.error(`  - ${e}`);
  if (!embedded) process.exit(1);
}
