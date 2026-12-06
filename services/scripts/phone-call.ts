/**
 * `npm run phone:call`: starts the phone agent, a free Cloudflare quick tunnel, and places ONE call
 * to MY_PHONE through PHONE_PROVIDER (or the first configured carrier: twilio, exotel, vonage,
 * telnyx). Waits for the call to end, then prints the transcript path (logs/calls/<id>.json).
 *
 *   npm run phone:call                 real call (9 AM to 9 PM IST only, transactional)
 *   npm run phone:call -- --dry-run    no keys, no network calls to carriers: builds every carrier's
 *                                      request and runs a SIMULATED call through each one
 *   options: --provider <name>  --loan <id>  --port <n>  --any-hour (skip the IST window, real calls only)
 *            --ignore-env (dry run without reading .env)
 */
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createPublicClient, http, type PublicClient } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { maskPhone, providerConfigured } from '../src/phone/config.js';
import { outboundCallForm } from '../src/phone/dialer.js';
import { findDemoLoan, mirrorRescueFacts, readDeployments } from '../src/phone/grounding.js';
import { createLiveChain, hederaTestnet } from '../src/phone/live.js';
import { exotelFlowForm, exotelStreamForm, loadExotelConfig } from '../src/phone/providers/exotel.js';
import { exotelFlowKey } from '../src/phone/providers/routes.js';
import { telnyxDialBody, loadTelnyxConfig } from '../src/phone/providers/telnyx.js';
import { PROVIDER_ORDER, type ProviderName } from '../src/phone/providers/types.js';
import { vonageCallBody } from '../src/phone/providers/vonage.js';
import { CALL_LOG_DIR, ConfigError, startPhoneService, type PhoneService } from '../src/phone/run.js';
import { scriptedStt, simulatedCarriers, simulatedChain, toneTts } from '../src/phone/sim.js';
import { createBrain } from '../src/phone/brain.js';
import { cloudflaredBin, startTunnel, waitReachable, type Tunnel } from '../src/phone/tunnel.js';
import { loadEnv } from './lib.js';

const args = process.argv.slice(2);
// PowerShell's npm wrapper eats a bare `--`, so `npm run phone:call -- --dry-run` reaches npm as its
// own --dry-run flag, which npm hands to scripts as npm_config_dry_run. Honour both.
const flag = (n: string) => args.includes(`--${n}`) || (n === 'dry-run' && process.env['npm_config_dry_run'] === 'true');
const opt = (n: string) => {
  const i = args.indexOf(`--${n}`);
  return i >= 0 ? (args[i + 1] ?? null) : null;
};
const log = (l: string) => console.info(l);
const mask = (s: string) => s.replace(/\+?\d{10,15}/g, (m) => `[${maskPhone(m)}]`);

/** 09:00 to 21:00 in India (IST, UTC+5:30): the window for a transactional test call. */
export function inIstCallWindow(now = new Date()): boolean {
  const ist = new Date(now.getTime() + 5.5 * 3_600_000);
  const h = ist.getUTCHours();
  return h >= 9 && h < 21;
}

// ---------------------------------------------------------------------------
// Dry run
// ---------------------------------------------------------------------------

const SIM_PHONE = '+910000000000';

async function dryRun(): Promise<number> {
  log('Soft Landing phone agent: DRY RUN. No call is placed, no carrier or speech service is contacted. Carriers, speech and the loan below are SIMULATED unless marked live.');
  log('');
  const env = process.env;
  log('1. Your .env (names only, values never printed):');
  for (const p of PROVIDER_ORDER) log(`   ${p.padEnd(7)} ${providerConfigured(env, p) ? 'credentials present' : 'not configured'}`);
  log(`   MY_PHONE ${env['MY_PHONE'] || env['BORROWER_PHONE_NUMBER'] ? 'set' : 'not set'}, ANTHROPIC_API_KEY ${env['ANTHROPIC_API_KEY'] ? 'set' : 'not set (templates speak)'}`);
  log(`   cloudflared: ${cloudflaredBin()}`);
  log('');

  const failures: string[] = [];
  const check = (ok: boolean, what: string) => {
    log(`   ${ok ? 'ok  ' : 'FAIL'} ${what}`);
    if (!ok) failures.push(what);
  };

  log('2. Request each carrier would receive (simulated credentials):');
  const req = { to: SIM_PHONE, loanId: '7', streamToken: 'dry-run-token' };
  const pub = 'https://dry-run.trycloudflare.com';
  const tw = outboundCallForm({ accountSid: `AC${'0'.repeat(32)}`, authToken: 'x', from: '+15550000000', publicUrl: pub, record: false, trial: true }, req);
  log(`   twilio  POST /2010-04-01/Accounts/AC.../Calls.json  ${mask([...tw.keys()].join(', '))}`);
  check([...tw.keys()].join(',') === 'To,From,Url', 'twilio trial call carries only To, From, Url');
  const ex = loadExotelConfig({ EXOTEL_API_KEY: 'k', EXOTEL_API_TOKEN: 't', EXOTEL_SID: 'acct', EXOTEL_CALLER_ID: '08000000000', EXOTEL_FLOW_APP_ID: '4242' });
  if (!ex.ok) throw new Error(ex.errors.join('; '));
  const exs = exotelStreamForm(ex.config, pub, req);
  log(`   exotel  POST https://api.in.exotel.com/v1/Accounts/acct/Calls/connect.json  From=[${maskPhone(exs.get('From'))}] StreamType=${exs.get('StreamType')} StreamUrl=${exs.get('StreamUrl')}`);
  check(exs.get('From') === SIM_PHONE && !exs.has('To') && exs.get('StreamType') === 'bidirectional', 'exotel AgentStream: borrower in From, no To, bidirectional');
  log(`   exotel  (fallback) Url=${exotelFlowForm(ex.config, pub, req).get('Url')}`);
  const vb = vonageCallBody({ from: '123456789' }, pub, req);
  log(`   vonage  POST https://api.nexmo.com/v1/calls  ${mask(JSON.stringify(vb).replace(/Bearer [^"]+/, 'Bearer <token>'))}`);
  const tc = loadTelnyxConfig({ TELNYX_API_KEY: 'KEYdryrun', TELNYX_CONNECTION_ID: '1234567890', TELNYX_FROM: '+15550000000' });
  if (!tc.ok) throw new Error(tc.errors.join('; '));
  log(`   telnyx  POST https://api.telnyx.com/v2/calls  ${mask(JSON.stringify(telnyxDialBody(tc.config, pub, req)))}`);
  log('');

  log('3. Live Hedera testnet read (read-only, no keys needed):');
  const dep = readDeployments(env);
  if (!dep) log('   deployments/testnet.json not found; skipped');
  else {
    try {
      const client = createPublicClient({ chain: hederaTestnet, transport: http(env['HEDERA_RPC_URL'] || 'https://testnet.hashio.io/api', { timeout: 8000 }) }) as unknown as PublicClient;
      const key = env['PHONE_AGENT_PRIVATE_KEY'] || env['E2E_DELEGATE_KEY'];
      const agent = key ? privateKeyToAccount((key.startsWith('0x') ? key : `0x${key}`) as `0x${string}`).address : '0x0000000000000000000000000000000000000000';
      const bk = env['E2E_BORROWER_KEY'];
      const borrower = bk ? privateKeyToAccount((bk.startsWith('0x') ? bk : `0x${bk}`) as `0x${string}`).address : null;
      const found = await findDemoLoan(client, dep.pool, agent, borrower);
      log(`   LendingPool ${dep.pool}: demo loan ${found ? `${found.loanId} (${found.why})` : 'none for this agent yet'}`);
      if (found) {
        const chain = createLiveChain({ agentPrivateKey: `0x${randomBytes(32).toString('hex')}`, chain: { pool: dep.pool, feed: dep.feed, rpcUrl: 'https://testnet.hashio.io/api' }, agentNames: new Map() } as never);
        const s = await chain.readSnapshot(found.loanId);
        log(`   loan ${found.loanId}: health factor ${(Number(s.hf) / 1e18).toFixed(3)}, round ${s.round ? `${s.round.id} (${s.round.phase})` : 'none open'}`);
        for (const f of await mirrorRescueFacts(env['NEXT_PUBLIC_MIRROR_URL'] || 'https://testnet.mirrornode.hedera.com', dep.pool, found.loanId, { timeoutMs: 6000 })) log(`   mirror node: ${f}`);
      }
    } catch (err) {
      log(`   could not read Hedera testnet (${err instanceof Error ? err.message.slice(0, 120) : String(err)}); the simulated calls below do not need it`);
    }
  }
  log('');

  log('4. SIMULATED calls through the real server, scheduler, carrier adapters, VAD and conversation loop:');
  const dir = join(CALL_LOG_DIR, 'dry-run');
  const pem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const base = { MY_PHONE: SIM_PHONE, PHONE_PUBLIC_URL: pub, PHONE_AGENT_PRIVATE_KEY: `0x${randomBytes(32).toString('hex')}`, PHONE_LOAN_ID: '7', PHONE_PORT: '0' };
  const carrierEnv: Record<'exotel' | 'vonage' | 'telnyx', Record<string, string>> = {
    exotel: { EXOTEL_API_KEY: 'k', EXOTEL_API_TOKEN: 't', EXOTEL_SID: 'acct', EXOTEL_CALLER_ID: '08000000000' },
    vonage: { VONAGE_APPLICATION_ID: '11111111-2222-4333-8444-555555555555', VONAGE_PRIVATE_KEY: pem.replace(/\n/g, '\\n') },
    telnyx: { TELNYX_API_KEY: 'KEYdryrun', TELNYX_CONNECTION_ID: '1234567890', TELNYX_FROM: '+15550000000' },
  };
  const lines = ['what are the bids', 'land it', 'confirm', 'goodbye'];
  for (const provider of ['exotel', 'vonage', 'telnyx'] as const) {
    let port = 0;
    const sim = simulatedCarriers({ localPort: () => port, script: lines.map(() => ({ speakMs: 700 })), speedUp: 8, turnTimeoutMs: 8000, log: () => {} });
    const chain = simulatedChain();
    const turnLogs: string[] = [];
    const svc = await startPhoneService({
      env: { ...base, ...carrierEnv[provider], PHONE_PROVIDER: provider },
      fetchImpl: sim.fetchImpl,
      chain,
      brain: createBrain({}),
      stt: scriptedStt(lines, 40),
      tts: toneTts({ delayMs: 30 }),
      submitCall: null,
      transcriptDir: dir,
      discoverLoan: false,
      log: (l) => {
        if (l.startsWith('[latency]')) turnLogs.push(l);
      },
    });
    port = await svc.listen(0);
    const placed = await svc.call();
    const r = placed.status === 'placed' ? await sim.results[0]! : null;
    await new Promise((res) => setTimeout(res, 200));
    const t = placed.status === 'placed' ? svc.transcripts.snapshot(placed.callSid) : null;
    if (t) svc.transcripts.end(t.callId);
    await svc.close();
    check(Boolean(r && r.errors.length === 0 && r.audioFramesIn > 0), `${provider}: call placed, media socket opened, agent audio came back (${r?.audioFramesIn ?? 0} frames, ${r?.marksEchoed ?? 0} marks)`);
    check(chain.executed.length === 1, `${provider}: "land it" + "confirm" executed exactly one accept (SIMULATED chain)`);
    check(Boolean(t && t.turns.length >= 3), `${provider}: transcript ${t ? join('logs', 'calls', 'dry-run', `${t.callId}.json`) : '(none)'} with ${t?.turns.length ?? 0} timed turns`);
    for (const l of turnLogs.slice(0, 2)) log(`        ${l}`);
  }

  // Exotel flow fallback: AgentStream refused, DTMF turns over the Gather + Passthru URLs.
  {
    const fetchImpl: typeof fetch = async (url, init) => {
      if (String(url).includes('/Calls/connect')) {
        const stream = new URLSearchParams(String(init?.body ?? '')).has('StreamUrl');
        return stream
          ? new Response(JSON.stringify({ RestException: { Status: 403, Message: 'SIMULATED: stream not enabled' } }), { status: 403 })
          : new Response(JSON.stringify({ Call: { Sid: 'dryrunflow01' } }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    };
    const chain = simulatedChain();
    const svc = await startPhoneService({
      env: { ...base, ...carrierEnv.exotel, EXOTEL_FLOW_APP_ID: '4242', PHONE_PROVIDER: 'exotel' },
      fetchImpl,
      chain,
      brain: createBrain({}),
      stt: null,
      tts: null,
      submitCall: null,
      transcriptDir: dir,
      discoverLoan: false,
      log: () => {},
    });
    const port = await svc.listen(0);
    const placed = await svc.call();
    const k = exotelFlowKey('t');
    const get = (p: string, q: Record<string, string>) => fetch(`http://127.0.0.1:${port}${p}?${new URLSearchParams({ k, CallSid: 'dryrunflow01', ...q })}`);
    await get('/exotel/gather', {});
    for (const d of ['"3"', '"9"']) {
      await get('/exotel/passthru', { digits: d });
      await get('/exotel/gather', {});
    }
    await svc.close();
    check(placed.status === 'placed' && chain.executed.length === 1, 'exotel flow fallback: refused stream fell back to the flow; keys 3 then 9 executed one accept');
  }

  // Twilio trial gather: To/From/Url only, unsigned webhooks for the live CallSid.
  {
    const fetchImpl: typeof fetch = async (url) =>
      String(url).includes('api.twilio.com') ? new Response(JSON.stringify({ sid: `CA${'d'.repeat(32)}` }), { status: 201 }) : new Response('{}', { status: 404 });
    const chain = simulatedChain();
    const svc = await startPhoneService({
      env: { ...base, PHONE_PROVIDER: 'twilio', TWILIO_TRIAL: '1', TWILIO_ACCOUNT_SID: `AC${'0'.repeat(32)}`, TWILIO_AUTH_TOKEN: 'dry-run', TWILIO_PHONE_NUMBER: '+15550000000' },
      fetchImpl,
      chain,
      brain: createBrain({}),
      submitCall: null,
      transcriptDir: dir,
      discoverLoan: false,
      log: () => {},
    });
    const port = await svc.listen(0);
    const placed = await svc.call();
    const post = (p: string, form: Record<string, string>) =>
      fetch(`http://127.0.0.1:${port}${p}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form).toString() }).then((r) => r.text());
    const sid = `CA${'d'.repeat(32)}`;
    const first = await post('/twiml/outbound?loan=7', { CallSid: sid, To: SIM_PHONE, From: '+15550000000' });
    await post('/twiml/gather?loan=7&dir=outbound', { CallSid: sid, SpeechResult: 'land it' });
    await post('/twiml/gather?loan=7&dir=outbound', { CallSid: sid, SpeechResult: 'confirm' });
    await svc.close();
    check(placed.status === 'placed' && /Polly\.Kajal-Neural/.test(first) && /language="en-IN"/.test(first) && chain.executed.length === 1, 'twilio trial gather: en-IN Kajal voice, unsigned webhooks for the live call, land it + confirm executed one accept');
  }

  log('');
  if (failures.length) {
    log(`DRY RUN FAILED: ${failures.length} check(s) failed.`);
    return 1;
  }
  log('DRY RUN PASSED. For a real call: set the carrier keys and MY_PHONE in .env (docs/PHONE_CALL.md), then npm run phone:call');
  return 0;
}

// ---------------------------------------------------------------------------
// Real call
// ---------------------------------------------------------------------------

async function realCall(): Promise<number> {
  const provider = opt('provider') as ProviderName | null;
  if (provider) process.env['PHONE_PROVIDER'] = provider;
  if (!flag('any-hour') && !inIstCallWindow()) {
    log('It is outside 9 AM to 9 PM IST. Test calls go out only in that window (pass --any-hour to override for your own number).');
    return 2;
  }
  const port = Number(opt('port') ?? (process.env['PHONE_PORT'] || 8787));
  let tunnel: Tunnel | null = null;
  let svc: PhoneService | null = null;
  const cleanup = async () => {
    await svc?.close().catch(() => {});
    tunnel?.stop();
  };
  process.on('SIGINT', () => void cleanup().then(() => process.exit(130)));
  try {
    // Bind first, so a busy port fails before any tunnel or call exists.
    const probe = (await import('node:net')).createServer();
    await new Promise<void>((resolve, reject) => probe.once('error', reject).listen(port, '127.0.0.1', () => probe.close(() => resolve())));
    log(`Starting a Cloudflare quick tunnel to port ${port}...`);
    tunnel = await startTunnel(port, { log });
    log(`  ${tunnel.url}`);
    svc = await startPhoneService({ publicUrl: tunnel.url, log });
    await svc.listen(port);
    for (const l of svc.banner()) log(l);
    log('Waiting for the tunnel to serve /healthz...');
    if (!(await waitReachable(tunnel.url))) throw new Error('the tunnel URL never answered /healthz (DNS or cloudflared problem)');
    const loan = opt('loan') ?? svc.loanId;
    log(`Calling ${maskPhone(svc.config.twilio.borrower)} through ${svc.provider} about loan ${loan ?? '(none)'}...`);
    const started = Date.now();
    const r = await svc.call(loan ?? undefined);
    log(`  ${JSON.stringify(r)}`);
    const outcome: Record<string, unknown> = { at: new Date().toISOString(), provider: svc.provider, loan, result: r };
    if (r.status === 'placed') {
      // Wait for the call to finish (the scheduler frees the line on the final status or socket close).
      const limit = Date.now() + 6 * 60_000;
      await new Promise((res) => setTimeout(res, 5000));
      while (svc.scheduler.isActive() && Date.now() < limit) await new Promise((res) => setTimeout(res, 1000));
      const rec = svc.registry.byCall(r.callSid);
      const t = svc.transcripts.snapshot(r.callSid);
      if (t) outcome['transcript'] = svc.transcripts.end(r.callSid);
      outcome['mode'] = rec?.mode ?? (svc.provider === 'twilio' ? 'gather' : null);
      outcome['fallbackReason'] = rec?.fallbackReason ?? null;
      outcome['carrierStatus'] = rec?.status ?? null;
      outcome['streamConnected'] = rec ? Boolean(rec.streamStartedAt) : null;
      outcome['durationS'] = Math.round((Date.now() - started) / 1000);
      outcome['turns'] = t?.turns.length ?? 0;
      outcome['summary'] = t?.summary ?? null;
    }
    mkdirSync(CALL_LOG_DIR, { recursive: true });
    const file = join(CALL_LOG_DIR, 'last-run.json');
    writeFileSync(file, `${JSON.stringify(outcome, null, 2)}\n`);
    log(`Result written to ${file}`);
    await cleanup();
    return r.status === 'placed' ? 0 : 1;
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error('Not configured. Fix these in .env (docs/PHONE_CALL.md):');
      for (const e of err.errors) console.error(`  - ${e}`);
    } else console.error(err instanceof Error ? err.message : String(err));
    await cleanup();
    return 1;
  }
}

// --ignore-env: prove the dry run needs no .env at all (no keys, no addresses).
if (!(flag('dry-run') && flag('ignore-env'))) loadEnv();
const code = flag('dry-run') ? await dryRun() : await realCall();
process.exit(code);
