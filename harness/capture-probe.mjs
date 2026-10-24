// Can a page script read a YouTube video's audio with video.captureStream()?
// Run: node harness/capture-probe.mjs [url]
import puppeteer from 'puppeteer-core';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const url = process.argv[2] || 'https://www.youtube.com/watch?v=jEUu_bfiJHQ';
const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: false,
  userDataDir: mkdtempSync(join(tmpdir(), 'qlt-cap-')),
  args: ['--no-first-run', '--no-default-browser-check', '--window-size=1200,800'],
  defaultViewport: null,
});
const page = await browser.newPage();
await page.goto(url, { waitUntil: 'domcontentloaded' });
for (let i = 0; i < 40; i++) {
  const st = await page.evaluate(() => { const v = document.querySelector('video'); return v ? { t: v.currentTime, paused: v.paused, ad: !!document.querySelector('.ad-showing'), consent: location.host.includes('consent') } : null; });
  if (i % 5 === 0) console.log('state', JSON.stringify(st));
  if (st && !st.ad && st.t > 1) break;
  await page.evaluate(() => { const b = [...document.querySelectorAll('button')].find((x) => /accept all|reject all|skip/i.test(x.textContent)); if (b) b.click(); const v = document.querySelector('video'); if (v && v.paused) v.play().catch(() => {}); });
  await new Promise((r) => setTimeout(r, 1500));
}
const out = await page.evaluate(async () => {
  const v = document.querySelector('video');
  if (!v) return { error: 'no video' };
  v.muted = false;
  await v.play().catch(() => {});
  const stream = v.captureStream();
  const ctx = new AudioContext();
  const startState = ctx.state;
  const src = ctx.createMediaStreamSource(stream);
  const proc = ctx.createScriptProcessor(4096, 1, 1);
  let frames = 0;
  let energy = 0;
  const marks = [];
  proc.onaudioprocess = (e) => {
    const d = e.inputBuffer.getChannelData(0);
    frames += d.length;
    for (let i = 0; i < d.length; i += 8) energy += d[i] * d[i];
    if (marks.length < 400) marks.push([ctx.currentTime, v.currentTime]);
  };
  src.connect(proc);
  proc.connect(ctx.destination); // silent: the processor writes nothing to its output
  const t0 = v.currentTime;
  await new Promise((r) => setTimeout(r, 6000));
  // Audio clock vs video clock: do they advance together?
  const a = marks[5];
  const b = marks[marks.length - 1];
  return {
    tracks: stream.getAudioTracks().length,
    sampleRate: ctx.sampleRate,
    seconds: frames / ctx.sampleRate,
    rms: Math.sqrt(energy / Math.max(1, frames / 8)),
    videoAdvanced: v.currentTime - t0,
    clockDrift: a && b ? (b[0] - a[0]) - (b[1] - a[1]) : null,
    stillAudible: !v.muted && v.volume > 0,
    startState, endState: ctx.state,
  };
});
console.log(url, JSON.stringify(out));
await browser.close();
