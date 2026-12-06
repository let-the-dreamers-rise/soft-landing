/**
 * Server-only link from Judge_Mode to the Phone_Call_Service (Requirement 27.1).
 *
 * PHONE_AGENT_ADDRESS: the Phone_Agent's public address. Judge loans opened with
 *   `{ action: 'create', phone: true }` name it as Agent_Delegate, so the phone call can act within
 *   the mandate. No key for it ever lives on this server.
 * PHONE_PUBLIC_URL + PHONE_TRIGGER_SECRET: where to POST /trigger when such a loan is crashed, so
 *   the phone rings straight away instead of waiting for the Mayday.
 */

export interface PhoneLink {
  agentAddress: `0x${string}`;
  /** Null when the trigger is not configured: the Mayday watch still calls. */
  notify: ((loanId: string) => Promise<PhoneNotifyResult>) | null;
}

export type PhoneNotifyResult = { status: 'placed' | 'skipped' | 'failed' | 'unreachable'; reason?: string };

export const PHONE_NOTIFY_TIMEOUT_MS = 2500;

export function phoneLinkFromEnv(env: Record<string, string | undefined> = process.env, fetchImpl: typeof fetch = globalThis.fetch): PhoneLink | null {
  const address = env.PHONE_AGENT_ADDRESS?.trim() ?? '';
  if (!/^0x[0-9a-fA-F]{40}$/.test(address)) return null;
  const url = env.PHONE_PUBLIC_URL?.trim().replace(/\/+$/, '') ?? '';
  const secret = env.PHONE_TRIGGER_SECRET?.trim() ?? '';
  const notify = /^https:\/\//.test(url) && secret.length >= 16 ? (loanId: string) => notifyPhone(url, secret, loanId, fetchImpl) : null;
  return { agentAddress: address as `0x${string}`, notify };
}

export async function notifyPhone(
  baseUrl: string,
  secret: string,
  loanId: string,
  fetchImpl: typeof fetch,
  timeoutMs = PHONE_NOTIFY_TIMEOUT_MS,
): Promise<PhoneNotifyResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(`${baseUrl}/trigger`, {
      method: 'POST',
      headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/json' },
      body: JSON.stringify({ loanId, reason: 'crash' }),
      signal: controller.signal,
    });
    const body = (await res.json().catch(() => ({}))) as { status?: unknown; reason?: unknown; error?: unknown };
    const status = body.status === 'placed' || body.status === 'skipped' || body.status === 'failed' ? body.status : 'unreachable';
    const reason = typeof body.reason === 'string' ? body.reason : typeof body.error === 'string' ? body.error : res.ok ? undefined : `HTTP ${res.status}`;
    return reason ? { status, reason } : { status };
  } catch {
    return { status: 'unreachable', reason: controller.signal.aborted ? 'timeout' : 'network' };
  } finally {
    clearTimeout(timer);
  }
}
