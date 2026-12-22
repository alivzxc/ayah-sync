/**
 * End-to-end check of the store build in a real Chrome with a throwaway
 * profile: open a page with a recitation, press the toolbar icon, press Sync,
 * and wait for ayahs. Records every request the extension makes.
 *   node harness/serve.mjs   (in another terminal), then  node scripts/test-store.mjs
 */
import puppeteer from 'puppeteer-core';
import { rmSync } from 'node:fs';
import { resolve } from 'node:path';
const profile = resolve('node_modules/.store-test');
const b = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, pipe: true,
  enableExtensions: true, userDataDir: profile, args: ['--autoplay-policy=no-user-gesture-required', '--window-size=1280,800'],
});
const out = { requests: [], errors: [] };
try {
  const id = await b.installExtension(resolve('dist-store'));
  const page = await b.newPage();
  await page.goto('http://localhost:5190/harness/store-test.html');
  await page.bringToFront();
  out.cardBefore = await page.evaluate(() => !!document.getElementById('__qlt_card_host__'));
  const sw = await (await b.waitForTarget((t) => t.type() === 'service_worker' && t.url().includes(id), { timeout: 10000 })).worker();
  sw.on('console', (m) => out.errors.push(m.text()));
  await sw.evaluate(() => { self.__f = []; const f = self.fetch; self.fetch = (u, o) => { self.__f.push(String(u?.url || u)); return f(u, o); }; });
  const ext = (await b.extensions()).get(id);
  await ext.triggerAction(page);
  const pt = await b.waitForTarget((t) => t.url().includes('popup.html'), { timeout: 10000 });
  const popup = await pt.asPage();
  await popup.waitForSelector('#syncBtn:not([disabled])', { visible: true, timeout: 8000 });
  out.popup = await popup.evaluate(() => ({ live: !document.getElementById('liveBtn').hidden, helper: !document.getElementById('helper').hidden, theme: document.documentElement.dataset.theme, whatsNew: !!document.querySelector('.wn-card') }));
  await page.evaluate(() => document.querySelector('video').play());
  await popup.evaluate(() => document.getElementById('syncBtn').click());
  const t0 = Date.now();
  const read = () => page.evaluate(() => { const r = document.getElementById('__qlt_card_host__')?.shadowRoot; return r && { where: r.getElementById('where').textContent.trim(), status: r.getElementById('status').textContent, words: r.querySelectorAll('#arabic .w').length, theme: document.getElementById('__qlt_card_host__').dataset.theme, t: document.querySelector('video').currentTime }; });
  let c;
  while (Date.now() - t0 < 45000) { c = await read(); if (c?.words) break; await new Promise((r) => setTimeout(r, 500)); }
  out.firstVerse = { after: +((Date.now() - t0) / 1000).toFixed(1), ...c };
  await new Promise((r) => setTimeout(r, 12000));
  out.later = await read();
  out.requests = (await sw.evaluate(() => self.__f)).filter((u) => !u.startsWith('chrome-extension'));
} catch (e) { out.failed = e.stack?.slice(0, 500); }
await b.close();
rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
console.log(JSON.stringify(out, null, 1));
