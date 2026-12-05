// Loads the repo-root .env and .env.agents (agent keys written by agents:setup) into process.env if
// present. Never overrides variables already set.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

for (const name of ['.env', '.env.agents']) {
  const p = fileURLToPath(new URL(`../../${name}`, import.meta.url));
  if (existsSync(p)) process.loadEnvFile(p);
}
export {};
