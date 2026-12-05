/**
 * Standalone entry for the Rescue_Quote_API: `pnpm --filter @soft-landing/services quote`.
 * The services process (task 7.4) can instead call startQuoteApiFromEnv with its own Agent_Ledger sink.
 *
 * Quote sales are posted to LEDGER_TOPIC_ID with QUOTE_LEDGER_OPERATOR_ID / QUOTE_LEDGER_OPERATOR_KEY when set,
 * else with OPERATOR_ID / OPERATOR_KEY. Without a key or topic they stay in memory and a warning is printed.
 */
import { createHieroSubmit, HcsLedgerSink } from './hcsLedger.js';
import { startQuoteApiFromEnv } from './index.js';

const env = process.env;
const topic = env['LEDGER_TOPIC_ID'];
const id = env['QUOTE_LEDGER_OPERATOR_ID'] || env['OPERATOR_ID'];
const key = env['QUOTE_LEDGER_OPERATOR_KEY'] || env['OPERATOR_KEY'];
const ledger = topic && id && key ? new HcsLedgerSink(topic, await createHieroSubmit(id, key)) : undefined;

const started = await startQuoteApiFromEnv(env, ledger);
if (!started) {
  console.error('QUOTE_AGENTS is empty: nothing to serve. See .env.example.');
  process.exit(1);
}
