// End-to-end rehearsal of a gather-mode call without ringing anyone: sends signed Twilio webhooks
// to the local phone service exactly as Twilio would, and prints what the agent says.
//   cd services; npx tsx scripts/sim-call.ts <loanId>
import '../src/env.js';
import { twilioSignature } from '../src/phone/twilioSignature.js';

const loanId = process.argv[2] ?? '9';
const pub = process.env['PHONE_PUBLIC_URL']!.replace(/\/$/, '');
const token = process.env['TWILIO_AUTH_TOKEN']!;
const to = process.env['MY_PHONE'] ?? process.env['TWILIO_TO'] ?? '';
const from = process.env['TWILIO_FROM'] ?? process.env['TWILIO_PHONE_NUMBER'] ?? '';
const sid = 'CAsim' + Date.now().toString(16);
const t0 = Date.now();
const stamp = () => ((Date.now() - t0) / 1000).toFixed(0).padStart(3) + 's';

async function post(path: string, params: Record<string, string>): Promise<string> {
  const sig = twilioSignature(token, pub + path, params);
  const r = await fetch('http://localhost:8787' + path, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-twilio-signature': sig },
    body: new URLSearchParams(params).toString(),
  });
  const xml = await r.text();
  const says = [...xml.matchAll(/<Say[^>]*>([^<]*)<\/Say>/g)].map((m) => m[1]);
  for (const s of says) console.log(stamp(), 'AGENT:', s.replace(/&apos;/g, "'").slice(0, 200));
  if (!says.length && r.status !== 200) console.log(stamp(), 'HTTP', r.status, xml.slice(0, 200));
  return xml;
}

const base = { CallSid: sid, To: to, From: from, AccountSid: process.env['TWILIO_ACCOUNT_SID'] ?? '' };
await post(`/twiml/outbound?loan=${loanId}`, base);
const g = `/twiml/gather?loan=${loanId}&dir=outbound`;
for (const said of ['How is my loan?', 'What are the beats?', 'and it']) {
  await new Promise((r) => setTimeout(r, 6000));
  console.log(stamp(), 'ASH:', said);
  await post(g, { ...base, SpeechResult: said, Confidence: '0.6' });
}
while (Date.now() - t0 < 240_000) {
  await new Promise((r) => setTimeout(r, 12_000));
  const xml = await post(g, { ...base });
  if (/Landed/.test(xml) || /<Hangup/.test(xml)) break;
}
console.log(stamp(), 'done');
