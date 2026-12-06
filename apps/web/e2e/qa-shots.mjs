// QA screenshots of every page at phone and desktop width, dark and light (not a test; run by hand).
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const base = process.env.QA_BASE ?? 'http://localhost:3000';
const out = process.env.QA_OUT ?? 'D:/Downloads/sl-qa';
mkdirSync(out, { recursive: true });
const pages = ['/', '/judge', '/agents', '/crash', '/replay', '/tachi', '/lab/call'];
const sizes = [
  { name: '390', width: 390, height: 844 },
  { name: '1440', width: 1440, height: 900 },
];
const browser = await chromium.launch();
for (const scheme of ['dark', 'light']) {
  for (const s of sizes) {
    const ctx = await browser.newContext({ viewport: { width: s.width, height: s.height }, colorScheme: scheme, reducedMotion: 'no-preference' });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    for (const p of pages) {
      await page.goto(base + p, { waitUntil: 'networkidle', timeout: 45000 }).catch(() => {});
      await page.waitForTimeout(2500);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      const file = `${out}/${scheme}-${s.name}${p === '/' ? '-home' : p.replaceAll('/', '-')}.png`;
      await page.screenshot({ path: file, fullPage: false });
      console.log(`${scheme} ${s.name} ${p} overflow=${overflow}px errors=${errors.length ? errors.join(' | ').slice(0, 200) : 0}`);
      errors.length = 0;
    }
    await ctx.close();
  }
}
await browser.close();
