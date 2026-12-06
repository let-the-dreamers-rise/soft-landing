// Self-test of the phone's standing "land it" order on a live testnet loan, without a call:
// polls the loan every 2 s and accepts the winner the moment its consent window opens.
//   cd services; npx tsx scripts/test-autoland.ts <loanId>
import '../src/env.js';
import { loadPhoneConfig } from '../src/phone/config.js';
import { readDeployments } from '../src/phone/grounding.js';
import { createLiveChain } from '../src/phone/live.js';

const loanId = process.argv[2] ?? '8';
const loaded = loadPhoneConfig(process.env as never, { deployments: readDeployments(process.env as never) });
if (!loaded.ok) throw new Error(loaded.errors.join('; '));
const chain = createLiveChain(loaded.config);
const t0 = Date.now();
const deadline = t0 + 6 * 60_000;
let last = '';
while (Date.now() < deadline) {
  const s = await chain.readSnapshot(loanId).catch((e: unknown) => (console.log('read err', String(e).slice(0, 120)), null));
  if (s) {
    const tag = `${s.round?.id}:${s.round?.phase}:${s.winner ? s.winner.feeBps : '-'} hf=${Number(s.hf / 10n ** 15n) / 1000}`;
    if (tag !== last) console.log(((Date.now() - t0) / 1000).toFixed(0) + 's', tag), (last = tag);
    if (s.round?.phase === 'consent' && s.winner) {
      const r = await chain.executor(loanId).execute({ type: 'execute', intent: { type: 'land_it' } as never, amountWei: null });
      console.log('EXECUTE', JSON.stringify(r, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)).slice(0, 400));
      if (r.ok) process.exit(0);
    }
  }
  await new Promise((r) => setTimeout(r, 2000));
}
console.log('TIMEOUT');
process.exit(1);
