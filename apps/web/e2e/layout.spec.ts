import { expect, test, type Page } from '@playwright/test';

/** A recording fixture for the replay page's layout only (served by route interception, never shipped). */
const FIXTURE_RECORDING = {
  v: 1,
  recordedAt: '2026-12-05T10:00:00.000Z',
  network: 'hedera-testnet',
  loanId: '7',
  roundId: '3',
  bidTopicId: '0.0.4242',
  drandRound: 100,
  frames: [
    { t: 0, hf: 1.3, price: 60000, simulated: true, crash: false, phase: 'none', endT: null, bids: [] },
    {
      t: 400,
      hf: 1.03,
      price: 47600,
      simulated: true,
      crash: true,
      phase: 'bidding',
      endT: 30400,
      bids: [
        { id: '1', agentName: 'kestrel.rescuers.softlanding.eth', agentAccount: '0.0.5101', ciphertext: 'A'.repeat(400), hashscanUrl: 'https://hashscan.io/testnet/topic/0.0.4242/message/1', state: 'sealed', sequenceNumber: 1 },
        { id: '2', agentName: 'osprey.rescuers.softlanding.eth', agentAccount: '0.0.5102', ciphertext: 'B'.repeat(400), hashscanUrl: 'https://hashscan.io/testnet/topic/0.0.4242/message/2', state: 'sealed', sequenceNumber: 2 },
      ],
    },
  ],
  settlement: { txHash: `0x${'ab'.repeat(32)}`, url: `https://hashscan.io/testnet/transaction/0x${'ab'.repeat(32)}`, savedTusd: 3412.55 },
};

async function isolate(page: Page) {
  // No real network in this test: Hedera RPC fails, the mirror node is empty, drand is unreachable.
  await page.route('https://testnet.hashio.io/**', (r) => r.abort());
  await page.route('https://testnet.mirrornode.hedera.com/**', (r) => r.fulfill({ json: { messages: [], links: { next: null } } }));
  await page.route(/drand|api\.drand\.sh/, (r) => r.abort());
  await page.route('**/api/judge', (r) =>
    r.fulfill({ status: 503, json: { error: 'not_configured', message: 'Judge mode is not configured on this deployment yet.', replay: '/replay' } }),
  );
  await page.route('**/replays/judge-run.json', (r) => r.fulfill({ json: FIXTURE_RECORDING }));
}

/** Fails on horizontal scroll and on overlapping visible text, buttons or links. */
async function checkLayout(page: Page) {
  const overflow = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth,
  }));
  expect(overflow.scroll, 'page scrolls horizontally').toBeLessThanOrEqual(overflow.client);

  const overlaps = await page.evaluate(() => {
    const sel = 'h1, h2, h3, p, button, a, dt, dd, li > span, label';
    const els = [...document.querySelectorAll<HTMLElement>(sel)].filter((el) => {
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      if (r.width <= 2 || r.height <= 2) return false; // visually hidden
      if (cs.visibility === 'hidden' || Number(cs.opacity) === 0) return false;
      if (el.closest('[aria-hidden="true"]')) return false; // decorative
      if (el.closest('dialog, [role="dialog"]')) return false; // overlays are meant to cover
      if (!el.textContent?.trim()) return false;
      return true;
    });
    const found: string[] = [];
    for (let i = 0; i < els.length; i++) {
      for (let j = i + 1; j < els.length; j++) {
        const a = els[i]!;
        const b = els[j]!;
        if (a.contains(b) || b.contains(a)) continue;
        const ra = a.getBoundingClientRect();
        const rb = b.getBoundingClientRect();
        const w = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
        const h = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
        if (w > 2 && h > 2) {
          const fixed = (el: Element) => {
            for (let n: Element | null = el; n; n = n.parentElement) {
              const p = getComputedStyle(n).position;
              if (p === 'fixed' || p === 'sticky') return true;
            }
            return false;
          };
          if (fixed(a) !== fixed(b)) continue; // the sticky header over scrolled content is fine
          found.push(`${a.tagName}"${a.textContent!.trim().slice(0, 30)}" × ${b.tagName}"${b.textContent!.trim().slice(0, 30)}"`);
        }
      }
    }
    return found;
  });
  expect(overlaps, 'overlapping elements').toEqual([]);
}

for (const path of ['/', '/replay', '/lab/instruments', '/lab/call', '/agents', '/crash', '/tachi']) {
  test(`no horizontal scroll or overlap: ${path}`, async ({ page }) => {
    await isolate(page);
    await page.goto(path);
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(1500); // entrance animations
    await checkLayout(page);
  });
}

test('cockpit: judge decline offers the recorded replay, layout holds', async ({ page }) => {
  await isolate(page);
  await page.goto('/#cockpit');
  await page.getByRole('button', { name: 'Get a test loan' }).click();
  await expect(page.getByText('Judge mode is not configured on this deployment yet.')).toBeVisible();
  await expect(page.getByRole('link', { name: /Recorded replay/ }).first()).toBeVisible();
  await page.waitForTimeout(500);
  await checkLayout(page);
});

test('cockpit: judge mode opens a loan, then offers "Crash my loan (simulation)"', async ({ page }) => {
  await isolate(page);
  await page.route('**/api/judge', async (r) => {
    const body = r.request().postDataJSON() as { action: string };
    if (body.action === 'create') {
      return r.fulfill({
        json: {
          loanId: '42',
          borrower: '0x000000000000000000000000000000000000beef',
          delegate: { address: '0x00000000000000000000000000000000000000d1', privateKey: `0x${'11'.repeat(32)}` },
          txs: [{ label: 'Open loan', hash: `0x${'01'.repeat(32)}`, url: `https://hashscan.io/testnet/transaction/0x${'01'.repeat(32)}` }],
        },
      });
    }
    return r.fulfill({ json: { loanId: '42', txs: [{ label: 'Start crash simulation', hash: `0x${'02'.repeat(32)}`, url: `https://hashscan.io/testnet/transaction/0x${'02'.repeat(32)}` }] } });
  });
  await page.goto('/#cockpit');
  await page.getByRole('button', { name: 'Get a test loan' }).click();
  await expect(page.getByText(/Loan #42 is open on Hedera testnet/)).toBeVisible();
  await expect(page.getByRole('link', { name: /Open loan/ })).toHaveAttribute('href', /hashscan\.io\/testnet\/transaction\//);
  expect(new URL(page.url()).searchParams.get('loan')).toBe('42');
  const crash = page.getByRole('button', { name: 'Crash my loan (simulation)' });
  await expect(crash).toBeVisible();
  await crash.click();
  await expect(page.getByText(/Crash simulation started/)).toBeVisible();
  await checkLayout(page);
});

test('replay: plays with every label in place, layout holds', async ({ page }) => {
  await isolate(page);
  await page.goto('/replay');
  await page.getByRole('button', { name: 'Play recording' }).click();
  await page.waitForTimeout(1200);
  await expect(page.getByText('Recorded replay').first()).toBeVisible();
  await expect(page.getByText('Simulated price').first()).toBeVisible();
  await expect(page.getByText('Crash simulation').first()).toBeVisible();
  await checkLayout(page);
});
