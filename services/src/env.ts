// Loads ../.env (repo root) into process.env if present. Never overrides variables already set.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

for (const rel of ['../../.env', '../.env']) {
  const p = fileURLToPath(new URL(rel, import.meta.url));
  if (existsSync(p)) {
    process.loadEnvFile(p);
    break;
  }
}
export {};

