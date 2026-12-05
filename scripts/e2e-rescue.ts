// End-to-end rescue (task 7.6). Run from the repo root:
//   pnpm e2e            Hedera testnet (needs .env secrets, see docs/NEEDS_ASH.md)
//   pnpm e2e:local      local anvil (chain id 296) + real drand, no secrets
// Add `--liquidation` to run the liquidation fallback instead of a rescue.
import '../services/src/env.js';
import { runE2E } from '../services/src/e2e.js';

const args = process.argv.slice(2);
const target = args.includes('--local') ? 'local' : 'testnet';
const scenario = args.includes('--liquidation') ? 'liquidation' : 'rescue';

try {
  const r = await runE2E({ target, scenario });
  console.log('\n' + JSON.stringify(r.summary, null, 2));
  process.exit(r.ok ? 0 : 1);
} catch (e) {
  console.error(`\ne2e ${scenario} failed: ${(e as Error).message}`);
  process.exit(1);
}
