import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { test, type Page } from '@playwright/test';

/**
 * Design review screenshots (docs/UI_AUDIT.md). Not an assertion suite: it saves full-page
 * captures of every route at 360, 768 and 1440 px into docs/ui-screens/<SCREENS_SET>/.
 * Run: SCREENS=1 SCREENS_SET=after pnpm exec playwright test e2e/screens.spec.ts --project=desktop-1440
 * Network is isolated the same way as layout.spec.ts, so nothing touches a real chain.
 */
const ENABLED = process.env.SCREENS === '1';
const SET = process.env.SCREENS_SET ?? 'after';
const OUT = path.resolve(__dirname, '../../../docs/ui-screens', SET);

const ROUTES: Array<[string, string]> = [
  ['home', '/'],
  ['replay', '/replay'],
  ['judge', '/judge'],
  ['judge-wallet', '/judge/wallet'],
  ['agents', '/agents'],
  ['crash', '/crash'],
  ['tachi', '/tachi'],
  ['lab-call', '/lab/call'],
  ['lab-instruments', '/lab/instruments'],
  ['lab-agents', '/lab/agents'],
  ['lab-tachi', '/lab/tachi'],
  ['not-found', '/no-such-page'],
];

const WIDTHS: Array<[number, number]> = [
  [360, 780],
  [768, 1024],
  [1440, 900],
];

async function isolate(page: Page) {
  await page.route('https://testnet.hashio.io/**', (r) => r.abort());
  await page.route('https://testnet.mirrornode.hedera.com/**', (r) => r.fulfill({ json: { messages: [], links: { next: null } } }));
  await page.route(/drand|api\.drand\.sh/, (r) => r.abort());
  await page.route('**/api/judge', (r) =>
    r.fulfill({ status: 503, json: { error: 'not_configured', message: 'Judge mode is not configured on this deployment yet.', replay: '/replay' } }),
  );
}

test.describe('design screenshots', () => {
  test.skip(!ENABLED, 'set SCREENS=1 to capture design screenshots');
  test.setTimeout(240_000);

  for (const [name, route] of ROUTES) {
    test(`capture ${name}`, async ({ page }) => {
      mkdirSync(OUT, { recursive: true });
      await isolate(page);
      for (const [w, h] of WIDTHS) {
        await page.setViewportSize({ width: w, height: h });
        await page.goto(route);
        await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
        await page.waitForTimeout(2600); // entrance motion and the hero decrypt
        // The viewport shot is what a visitor sees first; the full page shows the rest.
        await page.screenshot({ path: path.join(OUT, `${name}-${w}-fold.png`) });
        await page.screenshot({ path: path.join(OUT, `${name}-${w}.png`), fullPage: true });
      }
    });
  }
});
