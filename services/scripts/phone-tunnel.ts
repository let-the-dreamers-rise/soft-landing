/**
 * `npm run phone:tunnel`: a free Cloudflare quick tunnel to the phone agent's port. Prints the
 * public URL to put in PHONE_PUBLIC_URL and keeps running until Ctrl+C.
 */
import { startTunnel } from '../src/phone/tunnel.js';
import { loadEnv } from './lib.js';

loadEnv();
const i = process.argv.indexOf('--port');
const port = Number((i >= 0 ? process.argv[i + 1] : null) ?? (process.env['PHONE_PORT'] || 8787));
console.info(`Starting a Cloudflare quick tunnel to http://127.0.0.1:${port} (free, no account)...`);
try {
  const t = await startTunnel(port);
  console.info('');
  console.info(`  Public URL: ${t.url}`);
  console.info(`  Media socket base: ${t.url.replace(/^https:/, 'wss:')}`);
  console.info('');
  console.info(`  For pnpm phone, set PHONE_PUBLIC_URL=${t.url} in .env (npm run phone:call does this for you).`);
  console.info('  The URL changes every time the tunnel restarts. Ctrl+C to stop.');
  const stop = () => {
    t.stop();
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  t.child.on('exit', (code) => {
    console.error(`cloudflared exited (${code}).`);
    process.exit(1);
  });
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
}
