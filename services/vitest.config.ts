import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const core = (p: string) => fileURLToPath(new URL(`../packages/core/src/${p}`, import.meta.url));

export default defineConfig({
  resolve: {
    // Tests run against the core sources, so no build step is needed first. Subpaths such as
    // @soft-landing/core/voice/types map to their source files.
    alias: [
      { find: /^@soft-landing\/core\/(.+)$/, replacement: core('$1.ts') },
      { find: /^@soft-landing\/core$/, replacement: core('index.ts') },
    ],
  },
  test: {
    include: ['test/**/*.test.ts', 'src/**/*.test.ts'],
    environment: 'node',
    testTimeout: 30_000,
  },
});
