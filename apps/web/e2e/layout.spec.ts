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
    /** The part of an element's box that is actually on screen: clipped by every scrolling or clipping ancestor. */
    const visibleRect = (el: Element) => {
      const r = el.getBoundingClientRect();
      let left = r.left;
      let top = r.top;
      let right = r.right;
      let bottom = r.bottom;
      for (let n = el.parentElement; n; n = n.parentElement) {
        const cs = getComputedStyle(n);
        if (cs.overflowX !== 'visible' || cs.overflowY !== 'visible') {
          const c = n.getBoundingClientRect();
          left = Math.max(left, c.left);
          top = Math.max(top, c.top);
          right = Math.min(right, c.right);
          bottom = Math.min(bottom, c.bottom);
        }
      }
      return { left, top, right, bottom, width: right - left, height: bottom - top };
    };
    const els = [...document.querySelectorAll<HTMLElement>(sel)].filter((el) => {
      const r = visibleRect(el);
      const cs = getComputedStyle(el);
      if (r.width <= 2 || r.height <= 2) return false; // visually hidden or scrolled out of its container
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
        const ra = visibleRect(a);
        const rb = visibleRect(b);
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

for (const path of ['/', '/replay', '/judge', '/judge/wallet', '/lab/instruments', '/lab/call', '/lab/agents', '/agents', '/crash', '/tachi']) {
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
  await page.getByRole('button', { name: 'Get a test loan', exact: true }).click();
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
  await page.getByRole('button', { name: 'Get a test loan', exact: true }).click();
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

/** Call_Events as the mirror node serves them (base64 JSON), for the phone panel only. */
function callTopicPage(loanId: string) {
  const now = Math.floor(Date.now() / 1000);
  const events = [
    ['placed', "Calling the borrower's phone ending 0000 (judge crashed the loan).", null, null],
    ['ringing', "The borrower's phone is ringing.", null, null],
    ['answered', "Call connected (outbound) with the borrower's phone ending 0000.", null, null],
    ['said', "Hi, it's your Soft Landing agent. Your loan is about to be liquidated: its health factor is 1.03, and liquidation starts at 1. The bids are open. Rescuer ending 3 f a 9 won with a 2.1 percent fee. Say land it to accept.", null, null],
    ['heard', 'Land it.', 'land_it', null],
    ['said', 'Land it and accept the rescue. Say confirm to proceed.', null, null],
    ['heard', 'Confirm.', 'confirm', null],
    ['action', 'Done on Hedera testnet: accept the winning rescue.', 'land_it', `0x${'cd'.repeat(32)}`],
    ['said', 'Landed. Rescuer ending 3 f a 9 repaid part of your debt for a 2.1 percent fee. Your health factor is now 1.25. The HashScan link is in the cockpit.', null, null],
  ] as const;
  return {
    messages: events.map(([event, text, intent, txId], seq) => ({
      consensus_timestamp: `${now - 60 + seq}.000000000`,
      message: Buffer.from(
        JSON.stringify({ type: 'call', v: 1, callId: 'CA00000000000000000000000000000001', loanId, seq, event, dir: 'outbound', text, intent, txId, at: (now - 60 + seq) * 1000 }),
      ).toString('base64'),
      sequence_number: seq + 1,
      topic_id: '0.0.4343',
      payer_account_id: '0.0.5005',
      chunk_info: null,
    })),
    links: { next: null },
  };
}

test('cockpit: a phone loan shows the live phone call transcript, layout holds (Req 27.17)', async ({ page }, testInfo) => {
  await isolate(page);
  // Served on every poll: React strict mode runs effects twice in dev, and the feed merges repeats.
  await page.route('https://testnet.mirrornode.hedera.com/api/v1/topics/0.0.4343/messages**', (r) => r.fulfill({ json: callTopicPage('42') }));
  await page.route('**/api/judge', async (r) => {
    const body = r.request().postDataJSON() as { action: string; phone?: boolean };
    if (body.action === 'create') {
      expect(body.phone).toBe(true);
      return r.fulfill({
        json: {
          loanId: '42',
          borrower: '0x000000000000000000000000000000000000beef',
          delegate: { address: '0x00000000000000000000000000000000000a6e17', privateKey: null },
          phoneAgent: true,
          txs: [{ label: 'Open loan', hash: `0x${'01'.repeat(32)}`, url: `https://hashscan.io/testnet/transaction/0x${'01'.repeat(32)}` }],
        },
      });
    }
    return r.fulfill({ json: { loanId: '42', phone: { status: 'placed' }, txs: [] } });
  });
  await page.goto('/#cockpit');
  await page.getByRole('button', { name: 'Get a test loan (agent calls my phone)' }).click();
  await expect(page.getByText(/with the phone agent as its delegate/)).toBeVisible();
  await page.getByRole('button', { name: 'Crash my loan (simulation)' }).click();
  await expect(page.getByText(/Your phone is ringing/)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Phone call' })).toBeVisible();
  await expect(page.getByText('command: land it')).toBeVisible();
  await expect(page.getByRole('link', { name: /View on HashScan/ })).toHaveAttribute('href', `https://hashscan.io/testnet/transaction/0x${'cd'.repeat(32)}`);
  await expect(page.getByText(/Recorded with Twilio call recording/)).toBeVisible();
  await page.waitForTimeout(600);
  await checkLayout(page);
  // For a human look at both widths (test-results is not committed).
  await page.getByRole('region', { name: 'Phone call' }).screenshot({ path: testInfo.outputPath('phone-panel.png'), animations: 'disabled' });
});
