/**
 * POST /api/llm: conversational phrasing for the Voice_Agent's template
 * replies. Claude via the Anthropic Messages API, ANTHROPIC_API_KEY
 * server-side only, 4 s timeout, template fallback, phrasing only
 * (Req 10.7, 11.10). Logic and limits live in handler.ts.
 */
import { logLlmCost } from '@/lib/server/ledger';
import { createLlmHandler } from './handler';

// Every billed Claude call is logged as a cost on the Agent_Ledger.
const handleLlmRequest = createLlmHandler({ onCost: logLlmCost });

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request): Promise<Response> {
  return handleLlmRequest(req);
}
