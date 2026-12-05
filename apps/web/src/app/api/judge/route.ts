/**
 * POST /api/judge: Judge_Mode (Req 13). Logic and limits in lib/server/judge/handler.ts.
 * Hedera testnet only; the project key stays on the server.
 */
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { createLiveJudgeChain, judgeEnv } from '@/lib/server/judge/chain';
import { createJudgeHandler } from '@/lib/server/judge/handler';
import { JudgeLimiter } from '@/lib/server/judge/limits';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

function dailyBudgetTinybar(): bigint {
  const hbar = Number(process.env.JUDGE_DAILY_HBAR_BUDGET ?? '60');
  return BigInt(Math.max(0, Math.floor((Number.isFinite(hbar) ? hbar : 60) * 1e8)));
}

const env = judgeEnv();
const handle = createJudgeHandler({
  chain: env ? createLiveJudgeChain(env) : null,
  limiter: new JudgeLimiter({ dailyBudgetTinybar: dailyBudgetTinybar() }),
  newDelegate: () => {
    const privateKey = generatePrivateKey();
    return { privateKey, address: privateKeyToAccount(privateKey).address };
  },
});

export async function POST(req: Request): Promise<Response> {
  return handle(req);
}
