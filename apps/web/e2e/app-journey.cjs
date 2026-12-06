// End-to-end journey through the self-serve app against the live site (real Hedera testnet). Run by hand:
//   node e2e/app-journey.cjs   (BASE=http://localhost:3000 to test a local build)
const { chromium } = require('@playwright/test');
const BASE = process.env.BASE || 'https://soft-landing-topaz.vercel.app';
const shots = process.env.QA_OUT || 'D:/Downloads/sl-qa/app-e2e';
require('fs').mkdirSync(shots, { recursive: true });
const t0 = Date.now();
const log = (...a) => console.log(((Date.now() - t0) / 1000).toFixed(0) + 's', ...a);
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
  p.on('pageerror', (e) => log('PAGEERROR', e.message));
  p.on('console', (m) => { if (m.type() === 'error') log('CONSOLE', m.text().slice(0, 200)); });
  await p.goto(BASE + '/app', { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(4000);
  await p.screenshot({ path: shots + '/01-onboard.png' });
  await p.getByRole('button', { name: /Start with a test wallet/ }).click();
  await p.waitForTimeout(3000);
  await p.screenshot({ path: shots + '/02-overview.png' });
  await p.getByRole('button', { name: /Get free test funds/ }).click();
  await p.waitForFunction(() => /ready to borrow/i.test(document.body.innerText) || /error|failed|could not|couldn/i.test([...document.querySelectorAll('[class*=notice]')].map((n) => n.textContent).join(' ')), null, { timeout: 180000 });
  log('fund:', (await p.locator('[class*=notice]').allInnerTexts()).join(' | ').slice(0, 300));
  await p.screenshot({ path: shots + '/03-funded.png' });
  await p.goto(BASE + '/app/borrow', { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(6000);
  await p.screenshot({ path: shots + '/04-borrow.png', fullPage: true });
  await p.getByRole('button', { name: /^Borrow \d/ }).click();
  await p.waitForURL(/\/app\/loans\/\d+/, { timeout: 240000 }).catch(async (e) => {
    log('borrow notices:', (await p.locator('[class*=notice]').allInnerTexts()).join(' | '));
    await p.screenshot({ path: shots + '/04b-borrow-fail.png', fullPage: true });
    throw e;
  });
  log('loan url', p.url());
  await p.waitForTimeout(6000);
  await p.screenshot({ path: shots + '/05-loan.png', fullPage: true });
  await p.getByRole('button', { name: /Crash the price/ }).click();
  log('crash clicked');
  const end = Date.now() + 330000;
  let i = 0;
  while (Date.now() < end) {
    await p.waitForTimeout(10000);
    i++;
    const txt = await p.locator('main').innerText().catch(() => '');
    await p.screenshot({ path: shots + `/06-rescue-${String(i).padStart(2, '0')}.png`, fullPage: true });
    log('tick', i, txt.replace(/\s+/g, ' ').match(/(Rescue|round|bid|reveal|consent|settled|rescued|closed)[^.]{0,70}/gi)?.slice(0, 3).join(' / '));
    if (await p.getByRole('button', { name: /Land it/ }).count()) {
      await p.getByRole('button', { name: /Land it/ }).click();
      log('accepted');
    }
    if (/rescued by|You kept|kept by you|Rescue complete|Landed/i.test(txt)) { log('DONE'); break; }
  }
  for (const r of ['rescues', 'activity', 'agents', 'wallet', 'loans', '']) {
    await p.goto(BASE + '/app/' + r, { waitUntil: 'domcontentloaded' });
    await p.waitForTimeout(6000);
    await p.screenshot({ path: shots + `/08-${r || 'overview'}.png`, fullPage: true });
  }
  const m = await b.newPage({ viewport: { width: 390, height: 844 } });
  await m.goto(BASE + '/app', { waitUntil: 'domcontentloaded' });
  await m.waitForTimeout(4000);
  await m.screenshot({ path: shots + '/09-mobile.png', fullPage: true });
  await b.close();
  log('finished');
})().catch((e) => { console.error('FAIL', e.message); process.exit(1); });
