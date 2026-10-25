// Real extension + live cloud server, on a plain local page (no YouTube, so
// no ads): plays a cached recitation and reports what the page captured,
// what the background worker did, and what the server sent back.
// Needs `node harness/serve.mjs` running. Run: node harness/plain-e2e.mjs [seconds]
import puppeteer from 'puppeteer-core';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const seconds = Number(process.argv[2] || 120);
const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: false,
  userDataDir: mkdtempSync(join(tmpdir(), 'qlt-plain-')),
  args: ['--no-first-run', '--no-default-browser-check', '--autoplay-policy=no-user-gesture-required', '--window-size=1100,800'],
  defaultViewport: null,
  enableExtensions: [resolve(process.env.QLT_DIST || 'dist')],
  pipe: true,
});
const swTarget = await browser.waitForTarget((t) => t.type() === 'service_worker' && t.url().startsWith('chrome-extension://'), { timeout: 20000 });
const sw = await swTarget.worker();
const page = await browser.newPage();
await page.goto('http://localhost:5190/harness/plain.html', { waitUntil: 'domcontentloaded' });
await page.evaluate(() => document.querySelector('video').play().catch((e) => (window.__playErr = String(e))));
await page.waitForFunction(() => document.querySelector('video').currentTime > 2, { timeout: 20000 }).catch(async () => {
  console.log('not playing:', await page.evaluate(() => ({ err: window.__playErr, rs: document.querySelector('video').readyState, e: document.querySelector('video').error?.message, src: document.querySelector('video').currentSrc })));
  process.exit(1);
});
const url = page.url();
await sw.evaluate(async (u) => {
  const [t] = await chrome.tabs.query({ active: true, currentWindow: true });
  self.qltStartSync(true, { id: t.id, url: u });
}, url);
const t0 = Date.now();
while (Date.now() - t0 < seconds * 1000) {
  await new Promise((r) => setTimeout(r, 10000));
  const p = await page.evaluate(() => {
    const r = document.getElementById('__qlt_card_host__')?.shadowRoot;
    const st = r?.getElementById('status');
    return {
      t: document.querySelector('video').currentTime.toFixed(1),
      cap: document.documentElement.getAttribute('data-ayah-sync'),
      card: r?.getElementById('where')?.textContent,
      status: st && !st.classList.contains('hidden') ? st.textContent.slice(0, 40) : null,
    };
  });
  const w = await sw.evaluate(() => self.qltDebug()).catch((e) => ({ swError: String(e) }));
  console.log(JSON.stringify({ page: p, worker: { ...w, stream: w.stream ? 'set' : null } }));
}
await browser.close();
