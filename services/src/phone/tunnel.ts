/**
 * Free public URL for the phone agent: a Cloudflare quick tunnel (`cloudflared tunnel --url`),
 * no account needed. Carriers reach our webhooks and wss media socket through it.
 * https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/do-more-with-tunnels/trycloudflare/
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';

export const QUICK_TUNNEL_RE = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/;

/** cloudflared on PATH, CLOUDFLARED_BIN, or the winget install location on Windows. */
export function cloudflaredBin(env: Record<string, string | undefined> = process.env): string {
  const explicit = env['CLOUDFLARED_BIN']?.trim();
  if (explicit) return explicit;
  for (const p of ['C:\\Program Files (x86)\\cloudflared\\cloudflared.exe', 'C:\\Program Files\\cloudflared\\cloudflared.exe']) {
    if (process.platform === 'win32' && existsSync(p)) return p;
  }
  return 'cloudflared';
}

export interface Tunnel {
  url: string;
  child: ChildProcess;
  stop(): void;
}

/** Starts a quick tunnel to http://127.0.0.1:<port> and resolves with its https URL. */
export function startTunnel(port: number, o: { bin?: string; timeoutMs?: number; log?: (l: string) => void } = {}): Promise<Tunnel> {
  const bin = o.bin ?? cloudflaredBin();
  return new Promise((resolve, reject) => {
    const child = spawn(bin, ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${port}`], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let done = false;
    let tail = '';
    const timer = setTimeout(() => fail(new Error(`cloudflared printed no trycloudflare.com URL within ${(o.timeoutMs ?? 45_000) / 1000} s. Last output: ${tail.slice(-300)}`)), o.timeoutMs ?? 45_000);
    const fail = (err: Error) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      child.kill();
      reject(err);
    };
    const onData = (b: Buffer) => {
      const s = b.toString('utf8');
      tail = (tail + s).slice(-2000);
      const m = QUICK_TUNNEL_RE.exec(tail);
      if (m && !done) {
        done = true;
        clearTimeout(timer);
        resolve({ url: m[0], child, stop: () => child.kill() });
      }
    };
    child.stdout?.on('data', onData);
    child.stderr?.on('data', onData);
    child.on('error', (err) =>
      fail(new Error(`could not start cloudflared (${err.message}). Install it: winget install --id Cloudflare.cloudflared, or set CLOUDFLARED_BIN.`)),
    );
    child.on('exit', (code) => fail(new Error(`cloudflared exited with code ${code}. Last output: ${tail.slice(-300)}`)));
  });
}

/** Polls <url>/healthz until the tunnel serves it (new quick-tunnel hostnames take a few seconds to resolve). */
export async function waitReachable(url: string, o: { timeoutMs?: number; fetchImpl?: typeof fetch } = {}): Promise<boolean> {
  const f = o.fetchImpl ?? globalThis.fetch;
  const end = Date.now() + (o.timeoutMs ?? 60_000);
  while (Date.now() < end) {
    try {
      const r = await f(`${url}/healthz`, { signal: AbortSignal.timeout(5000) });
      if (r.ok) return true;
    } catch {
      // DNS not there yet
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  return false;
}
