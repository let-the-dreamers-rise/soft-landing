import { defineConfig, devices } from '@playwright/test';

const PORT = 3107;

/**
 * Layout checks at phone (360 px) and desktop (1440 px) widths (Req 14.2). The dev server runs
 * with a placeholder deployment so the live cockpit renders; every network call to Hedera, the
 * mirror node and drand is intercepted in the tests, so nothing touches a real network.
 */
export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: { baseURL: `http://localhost:${PORT}`, trace: 'off' },
  projects: [
    { name: 'phone-360', use: { ...devices['Desktop Chrome'], viewport: { width: 360, height: 780 }, deviceScaleFactor: 2, hasTouch: true } },
    { name: 'desktop-1440', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
  ],
  webServer: {
    command: `pnpm exec next dev -p ${PORT}`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: false,
    timeout: 180_000,
    env: {
      NEXT_PUBLIC_POOL_ADDRESS: '0x00000000000000000000000000000000000a11ce',
      NEXT_PUBLIC_FEED_ADDRESS: '0x00000000000000000000000000000000000f33d0',
      NEXT_PUBLIC_BID_TOPIC_ID: '0.0.4242',
      NEXT_PUBLIC_DEMO_LOAN_ID: '',
      // Phone call panel (Req 27.17): the Call_Topic is served by route interception in the tests.
      NEXT_PUBLIC_PHONE_CALLS: '1',
      NEXT_PUBLIC_CALL_TOPIC_ID: '0.0.4343',
    },
  },
});
