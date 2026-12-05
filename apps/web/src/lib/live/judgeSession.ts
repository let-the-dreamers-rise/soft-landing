/**
 * The visitor's Judge_Mode session: the test loan id and the session Agent_Delegate key
 * (Req 13.1). Kept in sessionStorage, so it lives for this tab only and never leaves the browser
 * except to sign Hedera testnet transactions the on-chain mandate allows.
 */
export interface JudgeTx {
  label: string;
  hash: string;
  url: string;
}

export interface JudgeSession {
  loanId: string;
  delegateAddress: `0x${string}`;
  /** Null for a phone loan: the Phone_Agent is the delegate and its key stays on the phone server (Req 27). */
  delegateKey: `0x${string}` | null;
  /** True when the Phone_Agent is the loan's delegate: the agent calls the Borrower's phone. */
  phoneAgent?: boolean;
  createdAt: number;
  txs: JudgeTx[];
}

const KEY = 'softlanding.judge.v1';
const listeners = new Set<() => void>();
let cache: { raw: string | null; value: JudgeSession | null } = { raw: null, value: null };

export function parseSession(raw: string | null): JudgeSession | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<JudgeSession>;
    if (
      typeof v.loanId === 'string' &&
      /^\d{1,18}$/.test(v.loanId) &&
      ((typeof v.delegateKey === 'string' && /^0x[0-9a-fA-F]{64}$/.test(v.delegateKey)) || (v.phoneAgent === true && v.delegateKey === null)) &&
      typeof v.delegateAddress === 'string' &&
      /^0x[0-9a-fA-F]{40}$/.test(v.delegateAddress)
    ) {
      return {
        loanId: v.loanId,
        delegateKey: v.phoneAgent === true ? null : (v.delegateKey as `0x${string}`),
        phoneAgent: v.phoneAgent === true,
        delegateAddress: v.delegateAddress as `0x${string}`,
        createdAt: typeof v.createdAt === 'number' ? v.createdAt : 0,
        txs: Array.isArray(v.txs) ? v.txs.filter((t): t is JudgeTx => typeof t?.hash === 'string' && typeof t?.label === 'string' && typeof t?.url === 'string') : [],
      };
    }
  } catch {
    // corrupt entry
  }
  return null;
}

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

export function getJudgeSession(): JudgeSession | null {
  const raw = storage()?.getItem(KEY) ?? null;
  if (raw !== cache.raw) cache = { raw, value: parseSession(raw) };
  return cache.value;
}

export function getServerJudgeSession(): JudgeSession | null {
  return null;
}

export function setJudgeSession(session: JudgeSession | null): void {
  const s = storage();
  if (!s) return;
  if (session) s.setItem(KEY, JSON.stringify(session));
  else s.removeItem(KEY);
  for (const l of [...listeners]) l();
}

export function subscribeJudgeSession(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
