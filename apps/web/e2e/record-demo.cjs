// Records the live app journey at 1920x1080 for the demo video, logging when each beat happens.
//   node e2e/record-demo.cjs   -> OUT/journey.webm + OUT/marks.json (seconds from the start of the video)
const { chromium } = require('@playwright/test');
const fs = require('fs');
const BASE = process.env.BASE || 'https://soft-landing-topaz.vercel.app';
const OUT = process.env.OUT || 'C:/Users/ASHWIN GOYAL/OneDrive/Desktop/env/sl-video';
fs.mkdirSync(OUT, { recursive: true });
const marks = [];
let t0 = 0;
const mark = (name) => { const t = (Date.now() - t0) / 1000; marks.push({ name, t }); console.log(t.toFixed(1), name); fs.writeFileSync(OUT + '/marks.json', JSON.stringify(marks, null, 2)); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function glide(p, y, steps = 40) {
  for (let i = 0; i < steps; i++) { await p.mouse.wheel(0, y / steps); await sleep(40); }
}

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1920, height: 1080 }, colorScheme: 'dark', recordVideo: { dir: OUT, size: { width: 1920, height: 1080 } } });
  t0 = Date.now();
  const p = await ctx.newPage();
  await p.goto(BASE + '/app', { waitUntil: 'domcontentloaded' });
  await sleep(5000);
  mark('onboard');
  await sleep(2500);
  await p.getByRole('button', { name: /Start with a test wallet/ }).click();
  mark('wallet-created');
  await sleep(4000);
  await p.getByRole('button', { name: /Get free test funds/ }).click();
  mark('fund-click');
  await p.waitForFunction(() => /ready to borrow/i.test(document.body.innerText), null, { timeout: 180000 });
  mark('funded');
  await sleep(2500);
  await p.getByRole('link', { name: 'Borrow', exact: true }).first().click();
  await sleep(4500);
  mark('borrow-page');
  await sleep(3000);
  await p.getByRole('button', { name: /^Borrow \d/ }).click();
  mark('borrow-click');
  await p.waitForURL(/\/app\/loans\/\d+/, { timeout: 240000 });
  await sleep(5000);
  mark('loan-page');
  await sleep(3000);
  await p.getByRole('button', { name: /Crash the price/ }).click();
  mark('crash-click');
  // Wait for the round, then follow it to the end.
  let accepted = false;
  let roundSeen = false;
  const end = Date.now() + 360000;
  while (Date.now() < end) {
    await sleep(1000);
    const txt = await p.locator('main').innerText().catch(() => '');
    if (!roundSeen && /sealed|Bidding|bids? in|Rescue round/i.test(txt) && !/Stress-test this loan[\s\S]*$/.test('')) {
      if (/Sealed|sealed bid/i.test(txt)) { roundSeen = true; mark('round-open'); await p.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' })); }
    }
    if (!accepted && (await p.getByRole('button', { name: /Land it/ }).count())) {
      mark('consent-open');
      await sleep(3000);
      await p.getByRole('button', { name: /Land it/ }).click();
      accepted = true;
      mark('accepted');
    }
    if (/Rescued\s/i.test(txt) && /FEE PAID|Fee paid/i.test(txt)) { mark('outcome'); break; }
  }
  await sleep(8000);
  mark('outcome-hold-end');
  await p.goto(BASE + '/app/rescues', { waitUntil: 'domcontentloaded' });
  await sleep(6000);
  mark('rescues');
  await sleep(5000);
  await p.goto(BASE + '/agents', { waitUntil: 'domcontentloaded' });
  await sleep(6000);
  mark('agents');
  await glide(p, 1400, 80);
  await sleep(3000);
  await glide(p, 1400, 80);
  await sleep(3000);
  mark('agents-end');
  await p.goto('https://hashscan.io/testnet/topic/0.0.11756567', { waitUntil: 'domcontentloaded' });
  await sleep(9000);
  mark('hashscan-topic');
  await glide(p, 600, 40);
  await sleep(5000);
  mark('end');
  await p.close();
  await ctx.close();
  const vids = fs.readdirSync(OUT).filter((f) => f.endsWith('.webm'));
  const newest = vids.map((f) => ({ f, m: fs.statSync(OUT + '/' + f).mtimeMs })).sort((a, b) => b.m - a.m)[0];
  if (newest) fs.renameSync(OUT + '/' + newest.f, OUT + '/journey.webm');
  await b.close();
  console.log('saved', OUT + '/journey.webm');
})().catch((e) => { console.error('FAIL', e.message); process.exit(1); });
