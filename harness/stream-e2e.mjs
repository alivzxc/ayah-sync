// End-to-end check of streaming sync: real Chrome + the test build of the
// extension (dist-test, pointed at server/cloud_local.py) + a real YouTube
// video. Compares what the extension builds while the video plays with the
// whole-video timeline the local helper made for the same video.
//
// Run: node harness/stream-e2e.mjs [videoId] [seconds] [seekTo]
import puppeteer from 'puppeteer-core';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const id = process.argv[2] || 'jEUu_bfiJHQ';
const seconds = Number(process.argv[3] || 120);
const seekTo = process.argv[4] != null ? Number(process.argv[4]) : null;
const ext = resolve(process.env.QLT_DIST || 'dist-test');
const ref = JSON.parse(readFileSync(`server/cache/Youtube_${id}.json`, 'utf8'));

const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: false,
  userDataDir: mkdtempSync(join(tmpdir(), 'qlt-e2e-')),
  args: ['--no-first-run', '--no-default-browser-check', '--autoplay-policy=no-user-gesture-required', '--window-size=1280,860'],
  defaultViewport: null,
  enableExtensions: [ext],
  pipe: true,
});
const isSw = (t) => t.type() === 'service_worker' && t.url().startsWith('chrome-extension://');
const swTarget = await browser.waitForTarget(isSw, { timeout: 20000 });
const sw = await swTarget.worker();
const page = await browser.newPage();
await page.goto(`https://www.youtube.com/watch?v=${id}`, { waitUntil: 'domcontentloaded' });

const vstate = () =>
  page.evaluate(() => {
    const v = document.querySelector('video');
    return v ? { t: v.currentTime, d: v.duration, paused: v.paused, ad: !!document.querySelector('.ad-showing') } : null;
  });
// Fresh profiles get pre-roll ads: skip them, or reload until there is none.
let ready = false;
for (let attempt = 0; attempt < 8 && !ready; attempt++) {
  for (let i = 0; i < 12; i++) {
    const st = await vstate().catch(() => null);
    if (st && !st.ad && st.t > 0.5 && !st.paused && Math.abs(st.d - ref.duration) < 5) {
      ready = true;
      break;
    }
    await page
      .evaluate(() => {
        const b = [...document.querySelectorAll('button')].find((x) => /accept all|reject all|^skip/i.test(x.textContent.trim()));
        if (b) b.click();
        const v = document.querySelector('video');
        if (v && v.paused) v.play().catch(() => {});
      })
      .catch(() => {});
    await new Promise((r) => setTimeout(r, 1500));
  }
  if (!ready) await page.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
}
if (!ready) {
  console.log('could not get the video playing without an ad');
  await browser.close();
  process.exit(2);
}
if (seekTo != null) await page.evaluate((t) => (document.querySelector('video').currentTime = t), seekTo);
await page.bringToFront();

const pageUrl = page.url();
console.log('TL_MEDIA:', JSON.stringify(await sw.evaluate(async () => { const [t] = await chrome.tabs.query({ active: true, currentWindow: true }); try { return await chrome.tabs.sendMessage(t.id, { type: 'TL_MEDIA' }); } catch (e) { return String(e); } })));
await sw.evaluate(async (url) => {
  const [t] = await chrome.tabs.query({ active: true, currentWindow: true });
  return self.qltStartSync(false, { id: t.id, url });
}, pageUrl);
await new Promise((r) => setTimeout(r, 4000));
console.log('sync state:', JSON.stringify(await sw.evaluate(async () => (await chrome.storage.session.get('qltState')).qltState?.sync)));
console.log('active tabs:', JSON.stringify(await sw.evaluate(async () => (await chrome.tabs.query({ active: true, currentWindow: true })).map((t) => t.url))));
const t0 = Date.now();
console.log('sync started at video time', (await vstate()).t.toFixed(1));

// Sample the card while it plays.
const refAt = (t) => {
  let a = null;
  for (const x of ref.ayahs) if (x.t0 <= t) a = x;
  if (!a || t > a.t1 + 0.6) return null;
  let wi = -1;
  a.w.forEach((w, k) => w <= t && (wi = k));
  return { ref: a.ref, wi };
};
const samples = [];
let firstShown = null;
while (Date.now() - t0 < seconds * 1000) {
  await new Promise((r) => setTimeout(r, 1000));
  await page.evaluate(() => [...document.querySelectorAll('button')].find((x) => /^skip/i.test(x.textContent.trim()))?.click()).catch(() => {});
  const s = await page
    .evaluate(() => {
      const root = document.getElementById('__qlt_card_host__')?.shadowRoot;
      const v = document.querySelector('video');
      if (!root || !v) return null;
      const words = [...root.querySelectorAll('#arabic .w')];
      const verse = root.getElementById('verse');
      return {
        t: v.currentTime,
        status: root.getElementById('status')?.classList.contains('hidden') ? null : root.getElementById('status')?.textContent,
        where: root.getElementById('where')?.textContent.trim(),
        cur: words.findIndex((w) => w.classList.contains('cur')),
        verseShown: verse && !verse.classList.contains('hidden'),
        cap: document.documentElement.getAttribute('data-ayah-sync'),
        stop: document.documentElement.dataset.qltStop,
      };
    })
    .catch(() => null);
  if (!s) continue;
  if (samples.length % 5 === 0) console.log('cap', s.cap, s.stop || '');
  if (s.verseShown && firstShown == null) firstShown = (Date.now() - t0) / 1000;
  samples.push(s);
}

// The timeline the extension ended up with.
const got = await sw.evaluate(async () => {
  const all = await chrome.storage.session.get(null);
  const k = Object.keys(all).find((x) => x.startsWith('qltTL_'));
  return k ? all[k].timeline : null;
});
const log = await fetch('http://127.0.0.1:8791/v1/log').then((r) => r.json()).catch(() => []);
await browser.close();

console.log(`card first showed a verse ${firstShown?.toFixed(0)} s after pressing Sync`);
const shownRefs = samples.filter((s) => s.verseShown).map((s) => s.where);
console.log('statuses seen:', [...new Set(samples.map((s) => s.status).filter(Boolean))]);
if (!got) {
  console.log('no timeline delivered');
  process.exit(1);
}
console.log(`timeline: ${got.ayahs.length} ayahs, partial=${got.partial}, refs ${got.ayahs.map((a) => a.ref).join(' ')}`);
// Word-start differences against the reference, for ayahs both have.
const refBy = Object.fromEntries(ref.ayahs.map((a) => [a.ref, a]));
const diffs = [];
for (const a of got.ayahs) {
  const r = refBy[a.ref];
  if (!r || r.w.length !== a.w.length) continue;
  a.w.forEach((w, k) => diffs.push(w - r.w[k]));
}
diffs.sort((x, y) => x - y);
const q = (p) => diffs[Math.floor(p * (diffs.length - 1))];
const abs = diffs.map(Math.abs);
console.log(`words compared ${diffs.length} | signed diff (ours - ref) median ${(q(0.5) * 1000).toFixed(0)} ms, p10 ${(q(0.1) * 1000).toFixed(0)}, p90 ${(q(0.9) * 1000).toFixed(0)}`);
console.log(`within 200 ms: ${((abs.filter((x) => x <= 0.2).length / abs.length) * 100).toFixed(1)}% | within 1 s: ${((abs.filter((x) => x <= 1).length / abs.length) * 100).toFixed(1)}%`);
const pieces = log.filter((l) => l.piece);
console.log(`pieces: ${pieces.length}, processing median ${pieces.map((p) => p.took).sort((a, b) => a - b)[Math.floor(pieces.length / 2)]}s, gaps between pieces (s): ${log.filter((l) => l.gap_s != null).map((l) => l.gap_s).join(' ')}`);
// Card vs reference at the sampled moments.
let agree = 0;
let n = 0;
for (const s of samples) {
  if (!s.verseShown) continue;
  const r = refAt(s.t + 0.1);
  if (!r) continue;
  n++;
  if (s.where && s.where.includes(r.ref.split(':')[1])) agree++;
}
console.log(`card showed the right ayah at ${agree}/${n} sampled moments`);
