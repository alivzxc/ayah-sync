// Store pictures from the real card (needs `node harness/serve.mjs` running).
//   node store/make-shots.mjs  -> store/screens/*.png (1280x800), store/promo/*.png
import puppeteer from 'puppeteer-core';
import { bare, COL } from '../brand/mark/mark.mjs';
const b = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
const FONT = `@font-face{font-family:F;src:url(/fonts/figtree.woff2);font-weight:400 700}`;
const band = (h) => `<i style="position:absolute;left:0;right:0;bottom:${h}px;height:46px;background:linear-gradient(#e6c98f 0 24px,transparent 24px 30px,#6db7e8 30px 42px,transparent 42px)"></i>`;
const shots = [
  { f: '01-every-word', dark: true, t: 24, h: 'Follow every word as it is recited', p: 'Open a recitation on YouTube and press Sync.' },
  { f: '02-your-language', t: 56, lang: 'ur', h: 'Read the meaning in your language', p: 'English, Urdu, Indonesian, Bengali, Turkish and French.' },
  { f: '03-settings', dark: true, t: 24, gear: true, h: 'Set it up the way you read', p: 'Uthmani or IndoPak script, text size and colours.' },
  { f: '04-light', t: 95, theme: 'light', h: 'Pause, repeat or jump to any ayah', p: 'Click the stripes and the video goes there.' },
];
await Promise.all(shots.map(async (s) => {
  const ctx = await b.createBrowserContext(), g = await ctx.newPage();
  await g.setViewport({ width: 1280, height: 800 });
  await g.evaluateOnNewDocument((l) => sessionStorage.setItem('qltLocal', JSON.stringify(l)), { ...(s.lang && { qltLang: s.lang }), ...(s.theme && { qltTheme: s.theme }) });
  await g.goto(`http://localhost:5190/card?tl=gt_7_67.timeline.json&media=gt_7_67.mp3&t=${s.t}`);
  await g.waitForFunction(() => document.getElementById('__qlt_card_host__')?.shadowRoot.querySelector('#arabic .w'));
  await g.evaluate((s, logo, band, FONT) => {
    const H = document.getElementById('__qlt_card_host__');
    document.querySelector('.stage').style.cssText = 'position:absolute;opacity:0;pointer-events:none';
    const ink = s.dark ? '#fffdf6' : '#13241b';
    document.body.style.cssText = `margin:0;height:800px;overflow:hidden;background:${s.dark ? '#0a6638' : '#fffdf6'}`;
    document.body.insertAdjacentHTML('beforeend', `<style>${FONT}</style><div style="position:absolute;left:76px;top:0;height:690px;width:440px;display:flex;flex-direction:column;justify-content:center;font-family:F;color:${ink}"><div style="width:84px">${logo}</div><h1 style="font-size:56px;line-height:1.06;letter-spacing:-.03em;font-weight:650;margin:30px 0 20px;text-wrap:balance">${s.h}</h1><p style="font-size:23px;line-height:1.4;margin:0;color:${ink};opacity:.85">${s.p}</p></div>${band}`);
    H.style.zoom = 1.6;
    if (s.gear) H.shadowRoot.getElementById('gear').click();
    H.shadowRoot.activeElement?.blur();
  }, s, bare(s.dark ? COL.onDark : COL.onLight), band(36), FONT);
  await new Promise((r) => setTimeout(r, 900));
  await g.evaluate(() => { const H = document.getElementById('__qlt_card_host__'); const h = H.shadowRoot.querySelector('.card').offsetHeight; H.style.right = 'auto'; H.style.left = `${590 / 1.6}px`; H.style.top = `${Math.max(24, (690 - h * 1.6) / 2) / 1.6}px`; });
  await new Promise((r) => setTimeout(r, 300));
  await g.screenshot({ path: `store/screens/${s.f}.png` });
}));
for (const [w, h, f, m, fs] of [[440, 280, 'small-440x280', 104, 46], [1400, 560, 'marquee-1400x560', 210, 104]]) {
  const g = await b.newPage(); await g.setViewport({ width: w, height: h });
  await g.goto('http://localhost:5190/harness/store-test.html');
  await g.evaluate((x) => { document.body.innerHTML = x; }, `<style>${FONT}</style><div style="position:fixed;inset:0;background:#0a6638;display:flex;align-items:center;justify-content:center;gap:${fs * .5}px;padding-bottom:${h * .12}px;box-sizing:border-box;font:650 ${fs}px F;letter-spacing:-.035em;color:#fffdf6"><div style="width:${m}px;line-height:0">${bare(COL.onDark)}</div>Ayah Sync</div><div style="position:fixed;inset:0;transform-origin:bottom;transform:scaleY(${h < 300 ? .55 : 1})">${band(h * .07)}</div>`);
  await g.evaluate(() => document.fonts.ready); await new Promise((r) => setTimeout(r, 300));
  await g.screenshot({ path: `store/promo/${f}.png` });
}
await b.close();
