/**
 * Content script: the verse card.
 *
 * Two ways of knowing where the recitation is:
 *
 *   SYNCED  — the helper aligned the whole video once and gave us a word-level
 *             timeline. We read the page's video.currentTime every frame and
 *             look the word up. Exact; pausing, seeking and replaying just work.
 *
 *   LIVE    — for live streams. The helper reports the current ayah every few
 *             seconds and we estimate the word in between.
 *
 * The card lives in a Shadow DOM so page CSS can't touch it.
 */

const HOST_ID = '__qlt_card_host__';
const LEAD_S = 0.1; // light a word a touch before its first sound, as the eye expects

let host, shadow, els;
let dragState = null;
let showTranslation = true;
let script = 'uthmani'; // 'uthmani' | 'indopak'
let fontSize = 24; // Arabic text size (px)
let cardWidth = 380;
let lang = 'en'; // translation language
let trMap = {}; // ref -> translation text, for the non-English languages
let ambient = true; // tint the card with the video's (or page's) colours

// What is on the card right now.
let shown = null; // ayah object currently rendered
let builtText = '';
let wordEls = [];

// --- Synced mode --------------------------------------------------------------
let tl = null; // { ayahs:[{ref,t0,t1,w:[...],arabic,...}], duration, key, ... }
let tlRaf = null;
let tlIdx = -2;
let lastHref = location.href;
let inPip = false; // the card is in the always-on-top window
// The tab's own animation frames stop when it is in the background, which is
// exactly when the floating window is used — so drive updates with a timer
// there (tabs playing audio are not throttled).
const raf = (fn) => (inPip ? -setTimeout(fn, 50) : requestAnimationFrame(fn));
const caf = (id) => {
  if (id == null) return;
  if (id < 0) clearTimeout(-id);
  else cancelAnimationFrame(id);
};

// --- Live mode ----------------------------------------------------------------
let liveMatch = null;
let anchorWord = 0;
let anchorTime = 0;
let shownWord = -1; // never decreases within an ayah
let rate = 1.0;
let prevWord = 0;
let prevTime = 0;
let liveRaf = null;
let mediaPlaying = true;
const MAX_DRIFT_MS = 7000;
const MAX_LEAD = 4;

// =============================================================== preferences
let showNext = false;
let theme = 'dark'; // dark (the brand's own) | light | auto | video
const darkMedia = matchMedia('(prefers-color-scheme: dark)');
darkMedia.addEventListener('change', () => applyTheme());
chrome.storage?.local.get(['qltShowNext', 'showTranslation', 'qltScript', 'qltFontSize', 'qltCardWidth', 'qltAmbient', 'qltTheme', 'qltLang'], (v) => {
  if (v?.qltLang) lang = v.qltLang;
  theme = v?.qltTheme || (v?.qltAmbient === true ? 'video' : 'dark');
  ambient = theme === 'video';
  showTranslation = v?.showTranslation !== false;
  if (v?.qltScript) script = v.qltScript;
  showNext = !!v?.qltShowNext;
  if (v?.qltFontSize) fontSize = v.qltFontSize;
  if (v?.qltCardWidth) cardWidth = v.qltCardWidth;
  applyPrefs();
  rerender();
});
chrome.storage?.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes.showTranslation) showTranslation = changes.showTranslation.newValue !== false;
  if (changes.qltScript) script = changes.qltScript.newValue || 'uthmani';
  if (changes.qltShowNext) showNext = !!changes.qltShowNext.newValue;
  if (changes.qltFontSize) fontSize = changes.qltFontSize.newValue || 24;
  if (changes.qltCardWidth) cardWidth = changes.qltCardWidth.newValue || 380;
  if (changes.qltLang) {
    lang = changes.qltLang.newValue || 'en';
    trMap = {};
    rerender();
    loadTranslations(tl ? tl.ayahs.map((a) => a.ref) : shown ? [shown.ref, shown.__next?.ref] : []);
  }
  if (changes.qltTheme) {
    theme = changes.qltTheme.newValue || 'dark';
    applyTheme();
  }
  applyPrefs();
  if (changes.showTranslation || changes.qltScript || changes.qltShowNext) rerender();
  paintSettings();
});

function applyPrefs() {
  if (!host) return;
  host.style.setProperty('--ar-size', `${fontSize}px`);
  host.style.setProperty('--card-w', `${cardWidth}px`);
  host.style.setProperty(
    '--ar-font',
    script === 'indopak'
      ? "'QLT-IndoPak','Noto Naskh Arabic',serif"
      : "'QLT-Uthmani','Amiri Quran','Amiri',serif",
  );
}

function applyTheme() {
  ambient = theme === 'video';
  host?.setAttribute('data-theme', theme === 'dark' || (theme === 'auto' && darkMedia.matches) ? 'dark' : 'light');
  paintAmbient(true);
}

function paintSettings() {
  if (!els) return;
  els.setLang.value = showTranslation ? lang : 'off';
  els.setScript.value = script;
  els.setTheme.value = theme;
  els.setNext.checked = showNext;
  els.sizeVal.textContent = String(fontSize);
}

// The verse, the settings and How it works share one space (#panes). Going
// deeper slides left, going back slides right, and the card glides to its new
// height. Pressing again half way carries on from wherever it had got to.
const DEPTH = { body: 0, settings: 1, how: 2 };
const GLIDE = { duration: 300, easing: 'cubic-bezier(.32, .72, 0, 1)' };
let pane = 'body';
let gliding = [];

function showPane(next) {
  const last = pane;
  if (next === last) return;
  pane = next;
  const from = els.panes.offsetHeight;
  for (const a of gliding) a.cancel();
  gliding = [];
  for (const k in DEPTH) {
    els[k].classList.toggle('hidden', k !== next);
    els[k].classList.remove('leaving', 'warm');
  }
  const open = next !== 'body';
  els.gear.setAttribute('aria-expanded', String(open));
  // The header becomes "< Settings" while they are open.
  for (const e of [els.logo, els.where, els.gear]) e.classList.toggle('hidden', open);
  for (const e of [els.back, els.setTitle]) e.classList.toggle('hidden', !open);
  if (open) els.setTitle.textContent = next === 'how' ? 'How it works' : 'Settings';
  if (open) els.back.focus({ preventScroll: true });

  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const to = els.panes.offsetHeight;
  const dx = DEPTH[next] > DEPTH[last] ? 1 : -1;
  const old = els[last];
  old.classList.remove('hidden');
  old.classList.add('leaving'); // out of the flow, so only the new screen sets the height
  els.panes.classList.add('gliding');
  const run = (n, frames, o) => gliding.push(n.animate(frames, { ...GLIDE, ...o }));
  run(els.panes, [{ height: `${from}px` }, { height: `${to}px` }]);
  run(els[next], [{ transform: `translateX(${36 * dx}px)`, opacity: 0 }, { transform: 'none', opacity: 1 }]);
  run(old, [{ transform: 'none', opacity: 1 }, { transform: `translateX(${-36 * dx}px)`, opacity: 0 }], { duration: 170, fill: 'forwards' });
  for (const n of open ? [els.setTitle, ...(last === 'body' ? [els.back] : [])] : [els.logo, els.where, els.gear])
    run(n, [{ transform: `translateX(${10 * dx}px)`, opacity: 0 }, { transform: 'none', opacity: 1 }]);
  const mine = gliding;
  mine[0].finished.then(() => {
    if (gliding !== mine) return;
    old.classList.add('hidden');
    old.classList.remove('leaving');
    els.panes.classList.remove('gliding');
    for (const a of mine) a.cancel();
    gliding = [];
  }, () => {}); // cancelled by the next press
}

function rerender() {
  if (!els || !shown) return;
  const a = shown;
  shown = null;
  builtText = '';
  renderAyah(a, a.__next || null);
}

// ===================================================================== fonts
// Chrome ignores @font-face rules written inside a shadow root, so the card's
// fonts are registered on the document itself with the FontFace API. The bytes
// are fetched once and reused for the floating window's document.
const FONT_FILES = [
  ['QLT-Uthmani', 'uthmani.woff2', {}],
  ['QLT-IndoPak', 'indopak.woff2', {}],
  ['QLT-Text', 'figtree.woff2', { weight: '400 700' }],
];
let fontBytes = null; // Promise<[name, ArrayBuffer, descriptors][]>

function fetchFonts() {
  if (fontBytes) return fontBytes;
  fontBytes = Promise.all(
    FONT_FILES.map(async ([name, file, desc]) => {
      let buf;
      try {
        buf = await (await fetch(chrome.runtime.getURL(`fonts/${file}`))).arrayBuffer();
      } catch {
        // The page's own security policy blocked the request: get the bytes
        // through the service worker instead.
        const r = await chrome.runtime.sendMessage({ type: 'FONT_GET', file });
        const bin = atob(r?.b64 || '');
        buf = Uint8Array.from(bin, (c) => c.charCodeAt(0)).buffer;
      }
      return [name, buf, desc];
    }),
  );
  fontBytes.then((list) => window.postMessage({ qltFonts: list.map(([n, b, d]) => [n, b.slice(0), d]) }, location.origin)).catch(() => {});
  return fontBytes;
}

async function installFonts(win) {
  try {
    for (const [name, buf, desc] of await fetchFonts()) {
      if (!buf.byteLength) continue;
      const face = new win.FontFace(name, buf.slice(0), desc);
      await face.load();
      win.document.fonts.add(face);
    }
  } catch (e) {
    console.warn('[qlt] fonts not installed', e);
  }
}

// ====================================================================== card
// Generated by brand/mark/mark.mjs (themed).
const LOGO = `<svg class="logo" viewBox="0 3.8 64 60" aria-hidden="true"><path class="pg" d="M30.6 20.6C24.6 13.2 14.6 9.2 2 8.6L8.4 31.6C17.6 31.8 25.4 34.8 30.6 41.4Z"/><path class="pg" d="M33.4,20.6C39.4,13.2 49.4,9.2 62,8.6L60.33,14.6C48.52,15.46 39.13,19.43 33.4,26.5Z"/><path class="l2" d="M33.4,28C39.06,21.02 48.29,17.06 59.9,16.13L58.22,22.19C47.4,23.35 38.79,27.26 33.4,33.9Z"/><path class="l3" d="M33.4,35.4C38.71,28.84 47.17,24.96 57.79,23.74L56.08,29.86C46.26,31.29 38.43,35.1 33.4,41.3Z"/><path class="pg" d="M32 44.8L54 59H42.2L32 52.6L21.8 59H10Z"/></svg>`;

function ensureCard() {
  if (host && host.isConnected) return;

  host = document.createElement('div');
  host.id = HOST_ID;
  host.style.cssText = 'all:initial; position:fixed; z-index:2147483647; top:76px; right:24px;';
  shadow = host.attachShadow({ mode: 'open' });

  const font = (f) => chrome.runtime.getURL(`fonts/${f}`);
  shadow.innerHTML = `
    <style>
      @font-face { font-family:'QLT-Uthmani'; src:url('${font('uthmani.woff2')}') format('woff2'); font-display:swap; }
      @font-face { font-family:'QLT-IndoPak'; src:url('${font('indopak.woff2')}') format('woff2'); font-display:swap; }
      @font-face { font-family:'QLT-Text'; src:url('${font('figtree.woff2')}') format('woff2'); font-weight:400 700; font-display:swap; }

      :host {
        all: initial;
        --ar-size: 24px; --card-w: 380px;
        --ar-font: 'QLT-Uthmani','Amiri Quran','Amiri',serif;
        --paper: #fffdf6; --paper-2: #f3eee0; --ink: #13241b; --ink-2: #4c5b52; --ink-3: #9aa297;
        --rule: #e5dfce; --green: #0a6638; --on-green: #fffdf6; --mark-page: #0a6638;
        --s1: #0a6638; --s2: #d3a94f; --s3: #2f86c1; --wash: #f3dfb0; --bad: #b3402e;
        --shadow: 0 18px 44px -14px rgba(12,34,22,.42), 0 2px 6px rgba(12,34,22,.16);
      }
      :host([data-theme="dark"]) {
        --paper: #0e2118; --paper-2: #183126; --ink: #f7f3e6; --ink-2: #b3c1b7; --ink-3: #6f8378;
        --rule: #27402f; --green: #7cc997; --on-green: #0b2115; --mark-page: #fffdf6;
        --s1: #58b579; --s2: #e6c98f; --s3: #6db7e8; --wash: #5b4b22; --bad: #ef9a88;
        --shadow: 0 18px 44px -14px rgba(0,0,0,.75), 0 2px 6px rgba(0,0,0,.45);
      }
      /* "Match the video": the card takes a deep tint of the video's colours. */
      :host([data-ambient]) {
        --paper: #1b1a17; --paper-2: rgba(255,255,255,.1); --ink: #f7f3e6; --ink-2: rgba(247,243,230,.76);
        --ink-3: rgba(247,243,230,.44); --rule: rgba(255,255,255,.15); --green: #a5e3c0; --on-green: #10231a; --mark-page: #fffdf6;
        --s1: #8fd6a8; --s2: #ecd29a; --s3: #8cc9f0; --wash: rgba(236,201,122,.3); --bad: #ffb3a3;
        --shadow: 0 18px 44px -14px rgba(0,0,0,.75), 0 2px 6px rgba(0,0,0,.45);
        transition: --qlt-g1 1.4s ease, --qlt-g2 1.4s ease;
      }
      :host([data-ambient]) .card { background: linear-gradient(135deg, var(--qlt-g1, #1b1a17), var(--qlt-g2, #1b1a17)); }
      * { box-sizing: border-box; margin: 0; }
      .card {
        position: relative; width: var(--card-w); max-width: calc(100vw - 16px);
        background: var(--paper); color: var(--ink); border-radius: 20px; overflow: hidden;
        box-shadow: var(--shadow); font: 400 14px/1.5 'QLT-Text', system-ui, 'Segoe UI', sans-serif;
      }
      svg { display: block; }
      button { all: unset; box-sizing: border-box; cursor: pointer; }
      button:focus-visible, select:focus-visible, input:focus-visible { outline: 2px solid var(--green); outline-offset: 1px; }

      .bar { display: flex; align-items: center; gap: 10px; padding: 13px 10px 6px 18px; cursor: grab; user-select: none; }
      .bar:active { cursor: grabbing; }
      .logo { width: 25px; height: 25px; flex: none; }
      .logo .pg { fill: var(--mark-page); } .logo .l2 { fill: var(--s2); } .logo .l3 { fill: var(--s3); }
      .where { flex: 1; min-width: 0; display: flex; align-items: baseline; gap: 7px; white-space: nowrap; overflow: hidden;
        font-size: 15px; line-height: 1.3; font-weight: 650; letter-spacing: -.015em; }
      .where .nm { overflow: hidden; text-overflow: ellipsis; }
      .where b { color: var(--green); font-weight: 600; font-variant-numeric: tabular-nums; letter-spacing: 0; }
      .where .err { color: var(--bad); }
      .ib { width: 30px; height: 30px; display: grid; place-items: center; color: var(--ink-2); border-radius: 9px; flex: none; }
      .ib:hover { background: var(--paper-2); color: var(--ink); }
      .ib[aria-expanded="true"] { background: var(--paper-2); color: var(--green); }
      .ib svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: square; stroke-linejoin: miter; }
      .back { display: flex; align-items: center; gap: 5px; height: 30px; margin-left: -8px; padding: 0 11px 0 7px; border-radius: 9px;
        background: var(--paper-2); color: var(--ink); font-size: 13px; font-weight: 600; }
      .back:hover { color: var(--green); }
      .back svg { width: 15px; height: 15px; fill: none; stroke: currentColor; stroke-width: 1.8; }
      .ctl { display: flex; position: relative; z-index: 8; }
      /* Buttons ease in and out, and give a little when pressed. */
      .ib, .back, .play, .go, .give span:last-child, select { transition: background-color .16s ease, color .16s ease, filter .16s ease, transform .22s cubic-bezier(.3, 1.4, .5, 1); }
      .ib:active, .back:active, .play:active { transform: scale(.92); transition-duration: .16s, .16s, .16s, .07s; }

      .panes { position: relative; display: flow-root; }
      .panes.gliding { overflow: hidden; }
      .leaving { position: absolute; left: 0; right: 0; top: 0; pointer-events: none; }
      .warm { opacity: .001; }
      .body { padding: 2px 20px 18px; }
      .status { color: var(--ink-2); padding: 8px 0 2px; }
      .arabic { direction: rtl; text-align: right; font-family: var(--ar-font); font-size: var(--ar-size); line-height: 2.05; color: var(--ink); }
      .arabic .w { color: var(--ink-3); border-radius: 4px; padding: 0 1px; transition: color .18s ease; }
      .arabic .w.done { color: var(--ink); }
      /* Shorter than the line box, so it never touches the line above. */
      .arabic .w.cur { color: var(--ink); background: linear-gradient(var(--wash), var(--wash)) center 58% / 100% 64% no-repeat; }
      /* Ayah number in its own drawn ring: fonts disagree on whether the
         end-of-ayah sign encloses its digits, so we don't rely on it. */
      .arabic .end { display: inline-flex; align-items: center; justify-content: center;
        min-width: 1.9em; height: 1.9em; padding: 0 .3em; margin-right: .35em; vertical-align: middle;
        border: 1.5px solid var(--green); border-radius: 999px; color: var(--green);
        font: 600 .46em/1 'QLT-Text', system-ui, sans-serif; direction: rtl; }
      .trans { font-size: 15px; line-height: 1.5; color: var(--ink-2); margin-top: 6px; text-wrap: pretty;
        font-family: 'QLT-Text', 'QLT-IndoPak', system-ui, 'Segoe UI', 'Nirmala UI', sans-serif; }
      .trans:lang(ur) { font-size: 17px; line-height: 1.9; }
      .next { margin-top: 12px; padding-top: 10px; border-top: 1px solid var(--rule); }
      .next .lbl { font-size: 12px; font-weight: 600; color: var(--ink-3); }
      .next .arabic { font-size: calc(var(--ar-size) * .72); line-height: 1.95; color: var(--ink-3);
        display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
      .hidden { display: none !important; }

      /* The livery line: three stripes that fill as the video plays, cut at
         every ayah like the gaps in the mark. Click to jump. */
      .ribbon { position: relative; height: 19px; cursor: pointer; overflow: hidden; }
      .ribbon .span, .ribbon .fill { position: absolute; top: 5px; height: 9px;
        background: linear-gradient(var(--s1) 0 4px, transparent 4px 5px, var(--s2) 5px 7px, transparent 7px 8px, var(--s3) 8px 9px); }
      .ribbon .span { opacity: .26; }
      .ribbon .fill { left: 0; }
      .ribbon .tick { position: absolute; top: 5px; width: 2px; height: 9px; margin-left: -1px; background: var(--paper); z-index: 1; }
      :host([data-ambient]) .ribbon .tick { background: var(--qlt-g2); }
      .ribbon .head { position: absolute; top: 2px; width: 3px; height: 15px; margin-left: -1px; background: var(--ink); transform: skewX(-14deg); z-index: 2; }

      .tools { display: flex; align-items: center; gap: 2px; padding: 3px 10px 10px 12px; position: relative; z-index: 7; }
      .tools .sp { flex: 1; }
      .play { flex: none; width: 38px; height: 30px; display: grid; place-items: center; border-radius: 9px; background: var(--green); color: var(--on-green); margin: 0 3px; }
      .play:hover { filter: brightness(1.12); }
      .play svg { width: 14px; height: 14px; fill: currentColor; }
      select { font: 600 12.5px/1.2 'QLT-Text', system-ui, 'Segoe UI', sans-serif; color: var(--ink); background: var(--paper-2);
        border: 0; border-radius: 9px; height: 30px; padding: 0 8px; cursor: pointer; margin: 0; }
      select { color-scheme: light; }
      select option { color: #13241b; background: #fffdf6; }
      :host([data-theme="dark"]) select, :host([data-ambient]) select { color-scheme: dark; }
      :host([data-theme="dark"]) select option, :host([data-ambient]) select option { color: #f7f3e6; background: #183126; }
      select:disabled { opacity: .45; cursor: not-allowed; }
      #speed { appearance: none; width: 48px; text-align: center; text-align-last: center; padding: 0; background: none; color: var(--ink-2); font-variant-numeric: tabular-nums; }
      #speed:not(:disabled):hover { background: var(--paper-2); color: var(--ink); }
      #vol { appearance: none; flex: 0 1 74px; min-width: 0; width: 74px; height: 20px; background: none; cursor: pointer; margin: 0 6px 0 2px; }
      #vol::-webkit-slider-runnable-track { height: 3px; background: linear-gradient(90deg, var(--green) var(--v, 100%), var(--rule) var(--v, 100%)); }
      #vol::-webkit-slider-thumb { appearance: none; width: 5px; height: 15px; margin-top: -6px; background: var(--green); transform: skewX(-14deg); }

      .set { padding: 2px 20px 14px; }
      .set label, .set .rowx { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 42px; border-bottom: 1px solid var(--rule); color: var(--ink); }
      .set .go { width: 100%; cursor: pointer; }
      .set .go:hover { color: var(--green); }
      .set .go svg { width: 16px; height: 16px; margin-right: 6px; fill: none; stroke: currentColor; stroke-width: 1.6; }
      .how { padding: 0 20px 14px; }
      .how ol { list-style: none; padding: 0; counter-reset: s; }
      .how li { counter-increment: s; position: relative; padding: 10px 0 10px 32px; border-bottom: 1px solid var(--rule); color: var(--ink-2); font-size: 13.5px; line-height: 1.45; }
      .how li::before { content: counter(s); position: absolute; left: 0; top: 8px; font-size: 19px; line-height: 1.3; font-weight: 650; color: var(--green); }
      .how li b { display: block; font-size: 14.5px; font-weight: 650; color: var(--ink); }
      .how p { margin-top: 11px; font-size: 13px; line-height: 1.45; color: var(--ink-2); }
      .set select { max-width: 178px; }
      .set input[type=checkbox] { appearance: none; width: 36px; height: 20px; border-radius: 6px; background: var(--ink-3); position: relative; cursor: pointer; flex: none; }
      .set input[type=checkbox]::after { content: ''; position: absolute; inset: 3px auto 3px 3px; width: 14px; border-radius: 3px; background: var(--paper); transition: transform .15s ease; }
      :host([data-ambient]) .set input[type=checkbox]::after { background: var(--qlt-g1); }
      .set input[type=checkbox]:checked { background: var(--green); }
      .set input[type=checkbox]:checked::after { transform: translateX(16px); }
      .size { display: flex; align-items: center; gap: 2px; font-weight: 600; font-variant-numeric: tabular-nums; }
      .give { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-top: 14px; padding: 12px 14px;
        border-radius: 12px; background: #0a6638; color: #fffdf6; text-decoration: none; line-height: 1.35; font-size: 13px; }
      .give b { display: block; font-size: 14.5px; font-weight: 650; }
      .give span:last-child { background: #e6c98f; color: #13241b; font-weight: 650; border-radius: 8px; padding: 8px 12px; white-space: nowrap; }
      .give:hover span:last-child { background: #f1dcae; }

      .card.pip { width: 100%; max-width: none; min-height: 100vh; border-radius: 0; box-shadow: none; }
      .card.pip .bar { cursor: default; }
      .card.pip .rz { display: none; }
      .rz { position: absolute; z-index: 6; }
      .rz.e { right: 0; top: 30px; bottom: 14px; width: 7px; cursor: ew-resize; }
      .rz.w { left: 0; top: 30px; bottom: 14px; width: 7px; cursor: ew-resize; }
      .rz.se { right: 0; bottom: 0; width: 14px; height: 14px; cursor: nwse-resize; }
      .rz.sw { left: 0; bottom: 0; width: 14px; height: 14px; cursor: nesw-resize; }
      @media (prefers-reduced-motion: reduce) { * { transition: none !important; } }
    </style>
    <div class="card" role="complementary" aria-label="Quran verse">
      <div class="bar" id="bar">
        ${LOGO}
        <button class="ctl back hidden" id="back" title="Back"><svg viewBox="0 0 16 16"><path d="M10 3.5 5.5 8l4.5 4.5"/></svg>Back</button>
        <div class="where" id="where">Ayah Sync</div>
        <div class="where hidden" id="setTitle">Settings</div>
        <div class="ctl">
          <button class="ib" id="gear" title="Settings" aria-label="Settings" aria-expanded="false"><svg viewBox="0 0 16 16"><path d="M2 4.5h6M12 4.5h2M2 11.5h2M8 11.5h6"/><path d="M8.5 2.5h3v4h-3zM4.5 9.5h3v4h-3z"/></svg></button>
          <button class="ib" id="pop" title="Keep on top of other tabs and apps" aria-label="Keep on top"><svg viewBox="0 0 16 16"><path d="M2 3h12v9.5H2z"/><path d="M8 7.5h4v3H8z" fill="currentColor" stroke="none"/></svg></button>
          <button class="ib" id="close" title="Close" aria-label="Close"><svg viewBox="0 0 16 16"><path d="m4 4 8 8M12 4l-8 8"/></svg></button>
        </div>
      </div>
      <div class="panes" id="panes">
      <div class="body" id="body">
        <div class="status" id="status">Starting…</div>
        <div id="verse" class="hidden">
          <div class="arabic" id="arabic" lang="ar"></div>
          <div class="trans" id="trans" dir="auto"></div>
          <div class="next hidden" id="nextWrap">
            <div class="lbl">Next</div>
            <div class="arabic" id="nextArabic" lang="ar"></div>
          </div>
        </div>
      </div>
      <div class="set hidden" id="settings">
        <label>Translation
          <select id="setLang">
            <option value="off">Hidden</option>
            <option value="en">English</option><option value="ur">اردو</option><option value="id">Bahasa Indonesia</option>
            <option value="bn">বাংলা</option><option value="tr">Türkçe</option><option value="fr">Français</option>
          </select></label>
        <label>Arabic script
          <select id="setScript"><option value="uthmani">Uthmani</option><option value="indopak">IndoPak</option></select></label>
        <div class="rowx">Arabic size
          <span class="size"><button class="ib" id="sizeDown" aria-label="Smaller Arabic"><svg viewBox="0 0 16 16"><path d="M3.5 8h9"/></svg></button><span id="sizeVal">24</span><button class="ib" id="sizeUp" aria-label="Larger Arabic"><svg viewBox="0 0 16 16"><path d="M3.5 8h9M8 3.5v9"/></svg></button></span></div>
        <label>Colours
          <select id="setTheme"><option value="dark">Dark</option><option value="light">Light</option><option value="auto">Same as my device</option><option value="video">Match the video</option></select></label>
        <label>Show the next verse<input type="checkbox" id="setNext" /></label>
        <button class="rowx go" id="howBtn">How it works<svg viewBox="0 0 16 16"><path d="M6 3.5 10.5 8 6 12.5"/></svg></button>
        <a class="give" href="https://ko-fi.com/alivzxc" target="_blank" rel="noopener noreferrer">
          <span><b>Sadaqah Jariyah</b>Support Ayah Sync and keep it free</span><span>Give on Ko-fi</span></a>
      </div>
      <div class="how hidden" id="how"><ol>${__HOW__.map(([t, d]) => `<li><b>${t}</b>${d}</li>`).join('')}</ol><p>It can make mistakes, mostly when a reciter repeats a part. Please check with a mushaf.</p></div>
      </div>
      <div class="ribbon hidden" id="ribbon" title="Jump to an ayah">
        <div id="spans"></div><div class="fill" id="fill"></div><div class="head" id="head"></div>
      </div>
      <div class="tools">
        <button class="ib seek hidden" id="prev" title="Previous ayah" aria-label="Previous ayah"><svg viewBox="0 0 16 16"><path d="M10 3.5 5.5 8l4.5 4.5"/></svg></button>
        <button class="play" id="playBtn" title="Pause" aria-label="Pause">
          <svg id="icoPause" viewBox="0 0 16 16"><path d="M3 2h3.6v12H3zM9.4 2H13v12H9.4z"/></svg>
          <svg id="icoPlay" class="hidden" viewBox="0 0 16 16"><path d="M3.5 1.5v13L14 8z"/></svg>
        </button>
        <button class="ib seek hidden" id="nextBtn" title="Next ayah" aria-label="Next ayah"><svg viewBox="0 0 16 16"><path d="M6 3.5 10.5 8 6 12.5"/></svg></button>
        <button class="ib seek hidden" id="again" title="Repeat this ayah" aria-label="Repeat this ayah"><svg viewBox="0 0 16 16"><path d="M3.2 8a4.8 4.8 0 1 0 1.5-3.5"/><path d="M3 2.2v3h3"/></svg></button>
        <span class="sp"></span>
        <select id="speed" class="media hidden" aria-label="Playback speed"><option value="0.5">0.5×</option><option value="0.75">0.75×</option><option value="1">1×</option><option value="1.25">1.25×</option><option value="1.5">1.5×</option><option value="2">2×</option></select>
        <button class="ib media hidden" id="mute" title="Mute" aria-label="Mute"><svg viewBox="0 0 16 16"><path d="M2 6v4h2.6L8 12.8V3.2L4.6 6z"/><path id="waves" d="M10.6 5.6a3.4 3.4 0 0 1 0 4.8M12.4 3.8a6 6 0 0 1 0 8.4"/><path id="muted" class="hidden" d="m11 6 4 4M15 6l-4 4"/></svg></button>
        <input type="range" id="vol" class="media hidden" min="0" max="1" step="0.02" aria-label="Volume" />
      </div>
      <div class="rz w" data-dir="w"></div><div class="rz e" data-dir="e"></div>
      <div class="rz sw" data-dir="sw"></div><div class="rz se" data-dir="se"></div>
    </div>`;

  document.documentElement.appendChild(host);
  pane = 'body';
  gliding = [];
  const $ = (id) => shadow.getElementById(id);
  els = {
    logo: shadow.querySelector('.logo'), how: $('how'), panes: $('panes'), back: $('back'), setTitle: $('setTitle'), body: $('body'), settings: $('settings'), gear: $('gear'), setLang: $('setLang'), setScript: $('setScript'), setTheme: $('setTheme'), setNext: $('setNext'), sizeVal: $('sizeVal'),
    speed: $('speed'), mute: $('mute'), vol: $('vol'), waves: $('waves'), muted: $('muted'), media: shadow.querySelectorAll('.media'),
    ribbon: $('ribbon'), spans: $('spans'), fill: $('fill'), head: $('head'),
    bar: $('bar'), where: $('where'), seek: shadow.querySelectorAll('.seek'),
    prev: $('prev'), again: $('again'), next: $('nextBtn'), close: $('close'), pop: $('pop'), play: $('playBtn'), icoPlay: $('icoPlay'), icoPause: $('icoPause'), card: shadow.querySelector('.card'),
    status: $('status'), verse: $('verse'), arabic: $('arabic'), trans: $('trans'),
    nextWrap: $('nextWrap'), nextArabic: $('nextArabic'),
  };

  // Draw the hidden screens once, unseen, while nothing else is happening. The
  // Urdu and Bengali names load system fonts, which made the first press stick.
  requestIdleCallback(() => {
    if (!els || pane !== 'body') return;
    const warm = [els.settings, els.how];
    for (const n of warm) { n.classList.add('leaving', 'warm'); n.classList.remove('hidden'); }
    requestAnimationFrame(() => requestAnimationFrame(() => {
      for (const n of warm) {
        if (!n.classList.contains('warm')) continue; // opened in the meantime
        n.classList.add('hidden');
        n.classList.remove('leaving', 'warm');
      }
    }));
  }, { timeout: 3000 });

  els.close.addEventListener('click', () => {
    if (tl) {
      clearTimeline();
      chrome.runtime.sendMessage({ type: 'SYNC_CLEAR' }).catch(() => {});
    } else {
      chrome.runtime.sendMessage({ type: 'STOP' }).catch(() => {});
    }
    hideCard();
  });
  // The page's own shortcuts (YouTube: arrows seek, M mutes) must not fire
  // while someone is using the card's controls. The floating window has its own
  // shortcuts (Space, arrows), so there only sliders and menus keep their keys.
  host.addEventListener('keydown', (e) => {
    if (host.ownerDocument === document || /^(SELECT|INPUT)$/.test(e.composedPath()[0]?.tagName)) e.stopPropagation();
  });
  const save = (o) => chrome.storage?.local.set(o);
  els.gear.addEventListener('click', () => showPane('settings'));
  els.back.addEventListener('click', () => showPane(pane === 'how' ? 'settings' : 'body')); // How it works -> Settings -> verse
  $('howBtn').addEventListener('click', () => showPane('how'));
  for (const e of [els.settings, els.back]) e.addEventListener('keydown', (k) => k.key === 'Escape' && els.back.click());
  els.setLang.addEventListener('change', () =>
    save(els.setLang.value === 'off' ? { showTranslation: false } : { showTranslation: true, qltLang: els.setLang.value }));
  els.setScript.addEventListener('change', () => save({ qltScript: els.setScript.value }));
  els.setTheme.addEventListener('change', () => save({ qltTheme: els.setTheme.value }));
  els.setNext.addEventListener('change', () => save({ qltShowNext: els.setNext.checked }));
  $('sizeDown').addEventListener('click', () => save({ qltFontSize: Math.max(16, fontSize - 2) }));
  $('sizeUp').addEventListener('click', () => save({ qltFontSize: Math.min(44, fontSize + 2) }));
  els.speed.addEventListener('change', () => {
    const v = findVideo();
    if (v) v.playbackRate = Number(els.speed.value);
  });
  els.vol.addEventListener('input', () => {
    const v = findVideo();
    if (!v) return;
    v.volume = Number(els.vol.value);
    v.muted = v.volume === 0;
    paintMedia(v);
  });
  els.mute.addEventListener('click', () => {
    const v = findVideo();
    if (!v) return;
    v.muted = !v.muted;
    if (!v.muted && v.volume === 0) v.volume = 0.5;
    paintMedia(v);
  });
  els.pop.addEventListener('click', togglePip);
  els.play.addEventListener('click', toggleMedia);
  els.prev.addEventListener('click', () => seekAyah(-1));
  els.again.addEventListener('click', () => seekAyah(0));
  els.next.addEventListener('click', () => seekAyah(1));
  els.ribbon.addEventListener('click', (e) => {
    const v = findVideo();
    if (!tl || !v) return;
    const r = els.ribbon.getBoundingClientRect();
    const t = ((e.clientX - r.left) / r.width) * tl.duration;
    // Snap to the start of the ayah under the pointer.
    const i = ayahIndexAt(t);
    v.currentTime = Math.max(0, (i >= 0 ? tl.ayahs[i].t0 : t) - 0.05);
  });

  // Resize from either side edge or the bottom corners (height follows content).
  let rz = null;
  shadow.querySelectorAll('.rz').forEach((h) => {
    h.addEventListener('mousedown', (e) => {
      const r = host.getBoundingClientRect();
      const west = h.dataset.dir.includes('w');
      rz = { west, fixedX: west ? r.right : r.left };
      host.style.left = `${r.left}px`;
      host.style.top = `${r.top}px`;
      host.style.right = 'auto';
      e.preventDefault();
      e.stopPropagation();
    });
  });
  // Drag by the header.
  els.bar.addEventListener('mousedown', (e) => {
    if (e.target.closest('.ctl')) return;
    const r = host.getBoundingClientRect();
    dragState = { dx: e.clientX - r.left, dy: e.clientY - r.top };
    e.preventDefault();
  });
  window.addEventListener('mousemove', (e) => {
    if (!host) return;
    if (rz) {
      if (rz.west) {
        cardWidth = Math.round(Math.min(760, Math.max(280, rz.fixedX - e.clientX)));
        host.style.left = `${rz.fixedX - cardWidth}px`;
      } else {
        cardWidth = Math.round(Math.min(760, Math.max(280, e.clientX - rz.fixedX)));
      }
      host.style.setProperty('--card-w', `${cardWidth}px`);
    } else if (dragState) {
      host.style.left = `${e.clientX - dragState.dx}px`;
      host.style.top = `${e.clientY - dragState.dy}px`;
      host.style.right = 'auto';
    }
  });
  window.addEventListener('mouseup', () => {
    if (!host || (!rz && !dragState)) return;
    const save = { cardPos: { left: host.style.left, top: host.style.top } };
    if (rz) save.qltCardWidth = cardWidth;
    rz = null;
    dragState = null;
    if (host.style.left) chrome.storage?.local.set(save);
  });

  applyPrefs();
  paintSettings();
  installFonts(window);
  registerAmbientProps(window);
  applyTheme();
  chrome.storage?.local.get('cardPos', (v) => {
    const p = v?.cardPos;
    if (!p || !host || !p.left) return;
    const left = Math.min(Math.max(parseInt(p.left, 10) || 0, 0), window.innerWidth - 200);
    const top = Math.min(Math.max(parseInt(p.top, 10) || 0, 0), window.innerHeight - 100);
    host.style.left = `${left}px`;
    host.style.top = `${top}px`;
    host.style.right = 'auto';
  });
}

/** Pause or resume the recitation from the card. In synced mode the video is
 *  on this page; in live mode it may be in another tab, so ask the worker. */
function toggleMedia() {
  const v = tl ? findVideo() : null;
  if (v) {
    if (v.paused) v.play().catch(() => {});
    else v.pause();
  } else {
    chrome.runtime.sendMessage({ type: 'MEDIA_TOGGLE' }).catch(() => {});
  }
}

// Volume and speed follow the video, whoever changes them. Speed stays at 1x
// until the video is fully synced: we can only time audio at normal speed.
let mediaShown = '';
function paintMedia(v) {
  const vol = v.muted ? 0 : v.volume;
  const locked = !!tl?.partial;
  const now = `${vol}|${v.playbackRate}|${locked}`;
  if (now === mediaShown) return;
  mediaShown = now;
  els.vol.value = vol;
  els.vol.style.setProperty('--v', `${vol * 100}%`);
  els.waves.classList.toggle('hidden', vol === 0);
  els.muted.classList.toggle('hidden', vol !== 0);
  els.mute.title = vol === 0 ? 'Unmute' : 'Mute';
  els.mute.setAttribute('aria-label', els.mute.title);
  els.speed.value = String(v.playbackRate);
  els.speed.disabled = locked;
  els.speed.title = locked ? 'Speed unlocks when the whole video is synced' : 'Playback speed';
}

let playShown = null;
function setPlayIcon(playing) {
  if (!els || playShown === playing) return;
  playShown = playing;
  els.icoPause.classList.toggle('hidden', !playing);
  els.icoPlay.classList.toggle('hidden', playing);
  els.play.title = playing ? 'Pause' : 'Play';
  els.play.setAttribute('aria-label', els.play.title);
}

// Pop the card into an always-on-top window so it stays visible over other
// tabs and other applications; closing that window puts it back on the page.
function togglePip() {
  if (!host) return;
  if (!inPip) {
    const r = host.getBoundingClientRect();
    host.dataset.pipW = Math.round(Math.max(320, r.width));
    host.dataset.pipH = Math.round(Math.max(220, r.height + 44));
    delete host.dataset.pipGone;
  }
  // Handled synchronously by pip-bridge.js in the page's script world, so this
  // click still counts as the gesture Chrome requires.
  document.dispatchEvent(new Event('qlt-pip-toggle'));
}

document.addEventListener('qlt-pip-opened', () => {
  if (!host) return;
  inPip = true;
  host.dataset.pos = host.style.cssText;
  host.style.cssText =
    'all:initial; display:block;' +
    ['--ar-size', '--card-w', '--ar-font', '--qlt-g1', '--qlt-g2']
      .map((k) => `${k}:${host.style.getPropertyValue(k)};`)
      .join('');
  els.card.classList.add('pip');
  restartLoops();
});
document.addEventListener('qlt-pip-closed', () => {
  inPip = false;
  if (!host || host.dataset.pipGone) return;
  host.style.cssText = host.dataset.pos || '';
  els.card.classList.remove('pip');
  applyPrefs();
  restartLoops();
});
document.addEventListener('qlt-pip-error', () => {
  if (els) els.pop.title = 'Floating window is not available in this browser';
});
// Keys pressed in the floating window: space pauses, arrows step through ayahs.
document.addEventListener('qlt-pip-key', () => {
  const key = host?.dataset.pipKey;
  if (key === 'space') toggleMedia();
  else if (key === 'prev') seekAyah(-1);
  else if (key === 'next') seekAyah(1);
});

function restartLoops() {
  caf(tlRaf);
  caf(liveRaf);
  tlRaf = liveRaf = null;
  if (tl) tlRaf = raf(tlTick);
  if (liveMatch) liveRaf = raf(liveTick);
}

function hideCard() {
  if (inPip && host) {
    host.dataset.pipGone = '1';
    inPip = false;
    document.dispatchEvent(new Event('qlt-pip-toggle')); // closes the window
  }
  caf(liveRaf);
  liveRaf = null;
  liveMatch = null;
  shown = null;
  builtText = '';
  wordEls = [];
  playShown = null;
  mediaShown = '';
  clearInterval(ambientTimer);
  ambientTimer = null;
  if (host && host.parentNode) host.parentNode.removeChild(host);
  host = shadow = els = null;
}

function setStatus(text, tone) {
  if (!els) return;
  els.verse.classList.add('hidden');
  els.status.classList.remove('hidden');
  els.status.textContent = text;
  els.where.innerHTML = `<span class="nm ${tone || ''}">Ayah Sync</span>`;
  shown = null;
  builtText = '';
}

// =================================================================== ambient
// Sample the video (or, failing that, the page) and tint the card to match.
let ambientTimer = null;
let ambientCanvas = null;

function registerAmbientProps(win) {
  for (const name of ['--qlt-g1', '--qlt-g2']) {
    try {
      win.CSS.registerProperty({ name, syntax: '<color>', inherits: true, initialValue: '#1b1a17' });
    } catch {} // already registered
  }
}

/** Keep the hue, cap the saturation and pull the lightness down so light text
 *  stays readable on top. */
function deepen([r, g, b], light) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  const l = (max + min) / 2;
  const sat = d ? d / (1 - Math.abs(2 * l - 1)) : 0;
  return `hsl(${h.toFixed(0)} ${(Math.min(sat, 0.5) * 100).toFixed(0)}% ${light}%)`;
}

function sampleVideo() {
  const v = findVideo();
  if (!v || v.tagName !== 'VIDEO' || !v.videoWidth) return null;
  try {
    ambientCanvas ||= document.createElement('canvas');
    ambientCanvas.width = ambientCanvas.height = 8;
    const ctx = ambientCanvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(v, 0, 0, 8, 8);
    const px = ctx.getImageData(0, 0, 8, 8).data; // throws if the video is cross-origin
    const a = [0, 0, 0];
    const b = [0, 0, 0];
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        const i = (y * 8 + x) * 4;
        const t = x + y < 8 ? a : b; // top-left half vs bottom-right half
        t[0] += px[i]; t[1] += px[i + 1]; t[2] += px[i + 2];
      }
    }
    const na = 36;
    const nb = 28;
    return [a.map((c) => c / na), b.map((c) => c / nb)];
  } catch {
    return null;
  }
}

function samplePage() {
  for (const el of [document.body, document.documentElement]) {
    const m = el && getComputedStyle(el).backgroundColor.match(/[\d.]+/g);
    if (m && (m.length < 4 || Number(m[3]) > 0.5)) {
      const c = m.slice(0, 3).map(Number);
      return [c, c];
    }
  }
  return null;
}

function paintAmbient(restart) {
  if (restart) {
    clearInterval(ambientTimer);
    ambientTimer = null;
  }
  if (!host) return;
  if (!ambient) {
    host.removeAttribute('data-ambient');
    return;
  }
  const cols = sampleVideo() || samplePage();
  if (cols) {
    host.setAttribute('data-ambient', '');
    host.style.setProperty('--qlt-g1', deepen(cols[0], 20));
    host.style.setProperty('--qlt-g2', deepen(cols[1], 12));
  }
  ambientTimer ||= setInterval(() => paintAmbient(false), 1200);
}

// ============================================================ render an ayah
const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const arNum = (n) => String(n).replace(/\d/g, (d) => AR_DIGITS[d]);
// Timelines cached before the text was cleaned can still carry private-use
// pause signs (only quran.com's own font draws them) and invisible marks.
const clean = (t) => t.replace(/[-​-‏﻿]/g, '').replace(/[  ]/g, ' ');
const arabicOf = (a) => clean(script === 'indopak' && a.arabicIndopak ? a.arabicIndopak : a.arabic || '');

/** English comes with the ayah; other languages are fetched from the extension's
 *  own bundled files (through the service worker) and fall back to English
 *  until they arrive. */
const translationOf = (a) => (lang !== 'en' && trMap[a.ref]) || a.translation || '';

function loadTranslations(refs) {
  refs = [...new Set(refs.filter((r) => r && !trMap[r]))];
  if (lang === 'en' || !refs.length) return;
  const asked = lang;
  chrome.runtime
    .sendMessage({ type: 'TR_GET', lang, refs })
    .then((r) => {
      if (!r?.map || asked !== lang) return;
      Object.assign(trMap, r.map);
      rerender();
    })
    .catch(() => {});
}

/** Build the card for `a` (only when it differs from what is shown). */
function renderAyah(a, next) {
  if (!showNext) next = null; // the next-verse preview is opt-in (it made the card jump)
  ensureCard();
  const text = arabicOf(a);
  if (shown && shown.ref === a.ref && text === builtText && shown.__next === next) return;
  if (lang !== 'en' && !trMap[a.ref]) loadTranslations([a.ref, next?.ref]);
  a.__next = next;
  shown = a;
  builtText = text;

  els.status.classList.add('hidden');
  els.verse.classList.remove('hidden');
  const meta = a.surahMeta || {};
  const name = meta.englishName || `Surah ${a.surah}`;
  els.where.innerHTML = a.basmala
    ? `<span class="nm">${name}</span><b>Opening</b>`
    : `<span class="nm">${name}</span><b>${a.surah}:${a.ayah}</b>`;
  els.where.title = meta.englishNameTranslation || '';

  els.arabic.textContent = '';
  const words = text.split(/\s+/).filter(Boolean);
  wordEls = words.map((w) => {
    const span = document.createElement('span');
    span.className = 'w';
    span.textContent = w;
    els.arabic.append(span, ' ');
    return span;
  });
  if (!a.basmala) {
    const end = document.createElement('span');
    end.className = 'end';
    end.textContent = arNum(a.ayah);
    els.arabic.append(end);
  }

  const tr = translationOf(a);
  els.trans.textContent = tr;
  els.trans.lang = trMap[a.ref] ? lang : 'en'; // English until the other language arrives
  els.trans.classList.toggle('hidden', !showTranslation || !tr || !!a.basmala);

  const nextText = next ? arabicOf(next) : '';
  els.nextWrap.classList.toggle('hidden', !nextText);
  if (nextText) els.nextArabic.textContent = nextText;
}

/** cur = index of the word being recited (-1: none yet, Infinity: all done). */
function paintWords(cur) {
  for (let i = 0; i < wordEls.length; i++) {
    const el = wordEls[i];
    const state = i < cur ? 1 : i === cur ? 2 : 0;
    if (el._s === state) continue;
    el._s = state;
    el.classList.toggle('done', state === 1);
    el.classList.toggle('cur', state === 2);
  }
}

// =============================================================== synced mode
function videoKey(href) {
  try {
    const u = new URL(href);
    const yt =
      (/(^|\.)youtube\.com$/.test(u.hostname) && (u.searchParams.get('v') || (u.pathname.match(/^\/(?:shorts|embed|live)\/([\w-]{11})/) || [])[1])) ||
      (u.hostname === 'youtu.be' && u.pathname.slice(1, 12));
    return yt ? `yt:${yt}` : u.origin + u.pathname;
  } catch {
    return href;
  }
}

function findVideo() {
  let best = null;
  let bestArea = -1;
  for (const m of document.querySelectorAll('video, audio')) {
    if (!isFinite(m.duration) || m.duration <= 0) continue;
    const r = m.getBoundingClientRect();
    const area = r.width * r.height;
    if (area > bestArea) {
      best = m;
      bestArea = area;
    }
  }
  return best;
}

function ayahIndexAt(t) {
  const a = tl.ayahs;
  let lo = 0;
  let hi = a.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (a[mid].t0 <= t) {
      ans = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return ans;
}

function clock(t) {
  t = Math.max(0, Math.round(t));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
}

function loadTimeline(timeline) {
  if (!timeline?.ayahs?.length) return;
  caf(liveRaf);
  liveRaf = null;
  liveMatch = null;
  tl = timeline;
  tlIdx = -2;
  lastHref = location.href;
  ensureCard();
  loadTranslations(tl.ayahs.map((a) => a.ref));
  for (const e of [...els.seek, ...els.media]) e.classList.remove('hidden');
  els.ribbon.classList.remove('hidden');
  // Ribbon: a line per recited passage, a notch at each ayah start.
  const pct = (t) => `${Math.min(100, (t / tl.duration) * 100).toFixed(3)}%`;
  els.spans.textContent = '';
  for (const p of tl.passages || []) {
    const s = document.createElement('div');
    s.className = 'span';
    s.style.left = pct(p.t0);
    s.style.width = pct(p.t1 - p.t0);
    els.spans.append(s);
  }
  // Past ~90 cuts the stripes would dissolve into dots.
  for (const a of tl.ayahs.length > 90 ? [] : tl.ayahs) {
    const k = document.createElement('div');
    k.className = 'tick';
    k.style.left = pct(a.t0);
    els.spans.append(k);
  }
  caf(tlRaf);
  tlRaf = raf(tlTick);
}

function clearTimeline() {
  caf(tlRaf);
  tlRaf = null;
  tl = null;
  tlIdx = -2;
  if (els) {
    for (const e of [...els.seek, ...els.media]) e.classList.add('hidden');
    els.ribbon.classList.add('hidden');
  }
}

function tlTick() {
  if (!tl) return;
  tlRaf = raf(tlTick);

  // Single-page sites swap videos without reloading: a new URL means this
  // timeline no longer describes what is playing.
  if (location.href !== lastHref) {
    if (videoKey(location.href) !== videoKey(lastHref)) {
      stopStreaming();
      clearTimeline();
      hideCard();
      helloTimeline();
      return;
    }
    lastHref = location.href;
  }

  const v = findVideo();
  if (!v || !els) return;
  // Something else is in the player (an ad, the next video): don't pretend.
  if (Math.abs(v.duration - tl.duration) > 5) {
    if (tlIdx !== -3) {
      tlIdx = -3;
      setStatus('Waiting for the video to play…', 'wait');
    }
    return;
  }

  setPlayIcon(!v.paused);
  paintMedia(v);
  const t = v.currentTime + LEAD_S;
  const i = ayahIndexAt(t);
  els.fill.style.width = els.head.style.left = `${Math.min(100, (v.currentTime / tl.duration) * 100)}%`;

  if (i < 0 && tl.partial && tl.ayahs[0].t0 - t > 1) {
    if (tlIdx !== -4) {
      tlIdx = -4;
      setStatus('Listening… the verses show up a few seconds behind the first time.', 'wait');
    }
    return;
  }
  if (i < 0) {
    // Before the first ayah: show what is coming.
    const first = tl.ayahs[0];
    renderAyah(first, tl.ayahs[1] || null);
    paintWords(-1);
    tlIdx = -1;
    return;
  }
  const a = tl.ayahs[i];
  // Streaming sync: past what has been heard so far, say so instead of
  // leaving the last known ayah up.
  if (tl.partial && t > a.t1 + 1.5 && !(tl.ayahs[i + 1] && tl.ayahs[i + 1].t0 - t < 1)) {
    if (tlIdx !== -4) {
      tlIdx = -4;
      setStatus('Listening… the verses show up a few seconds behind the first time.', 'wait');
    }
    return;
  }
  renderAyah(a, tl.ayahs[i + 1] || null);
  tlIdx = i;

  // Word under the playhead (last word whose start has passed).
  const w = a.w;
  let wi = -1;
  for (let k = 0; k < w.length; k++) {
    if (w[k] <= t) wi = k;
    else break;
  }
  // A long gap after the ayah (next rak'ah, a pause): everything is recited.
  if (t > a.t1 + 0.6) wi = Infinity;
  // The IndoPak script occasionally splits words differently: scale the index.
  if (wi !== Infinity && wi >= 0 && wordEls.length !== w.length && w.length > 1) {
    wi = Math.round((wi * (wordEls.length - 1)) / (w.length - 1));
  }
  paintWords(wi);
}

function seekAyah(dir) {
  const v = findVideo();
  if (!tl || !v) return;
  const t = v.currentTime + LEAD_S;
  let i = ayahIndexAt(t);
  if (dir === 0) i = Math.max(0, i);
  else if (dir < 0) i = i <= 0 ? 0 : t - tl.ayahs[i].t0 > 2 ? i : i - 1;
  else i = Math.min(tl.ayahs.length - 1, i + 1);
  v.currentTime = Math.max(0, tl.ayahs[i].t0 - 0.05);
  if (v.paused && dir === 0) v.play().catch(() => {});
}

/** Ask the service worker whether this page's video already has a timeline. */
function helloTimeline() {
  chrome.runtime
    .sendMessage({ type: 'TL_HELLO', url: location.href })
    .then((r) => {
      if (r?.timeline) loadTimeline(r.timeline);
    })
    .catch(() => {});
}

// ================================================================= live mode
function showLive(m) {
  liveMatch = m;
  const ayahChanged = !shown || shown.ref !== m.ref;
  renderAyah(m, m.next || null);
  const now = performance.now();
  if (ayahChanged) {
    prevWord = m.word || 0;
    prevTime = now;
    rate = 1.0;
    shownWord = m.word || 0;
  } else {
    const dt = (now - prevTime) / 1000;
    const dw = (m.word || 0) - prevWord;
    if (dt > 0.5 && dw > 0) rate = Math.min(3, Math.max(0.4, rate * 0.5 + (dw / dt) * 0.5));
    prevWord = m.word || 0;
    prevTime = now;
  }
  anchorWord = m.word || 0;
  anchorTime = now;
  if (liveRaf == null) liveRaf = raf(liveTick);
}

function liveTick() {
  if (!els || !liveMatch || wordEls.length === 0) {
    liveRaf = null;
    return;
  }
  liveRaf = raf(liveTick);
  if (!mediaPlaying) {
    anchorTime = performance.now(); // resume from here, no jump
    return;
  }
  const elapsed = performance.now() - anchorTime;
  const drift = elapsed > MAX_DRIFT_MS ? 0 : (elapsed / 1000) * rate;
  const target = Math.min(anchorWord + drift, anchorWord + MAX_LEAD, wordEls.length - 1);
  shownWord = Math.min(Math.max(shownWord, Math.floor(target)), wordEls.length - 1); // forward only
  paintWords(shownWord);
}

// Reports this page's play/pause so the live estimate freezes with the video.
let mediaArmed = false;
let reportedPlaying = null;
function reportMedia() {
  let playing = false;
  for (const m of document.querySelectorAll('video, audio')) {
    if (!m.paused && !m.ended && m.readyState >= 2) playing = true;
  }
  if (playing !== reportedPlaying) {
    reportedPlaying = playing;
    chrome.runtime.sendMessage({ type: 'MEDIA_STATE', playing }).catch(() => {});
  }
}
function armMediaWatch() {
  if (mediaArmed) return reportMedia();
  mediaArmed = true;
  setInterval(reportMedia, 500);
  reportMedia();
}

const LIVE_STATUS = {
  'loading-model': 'Connecting to the helper…',
  listening: 'Listening for recitation…',
  stopped: 'Stopped.',
};

// ========================================================= cloud streaming
// When the cloud helper can't download a video itself, we send it the audio
// the video is playing, in ~15 s pieces tagged with the video time of their
// first sample. A pause, seek or ad ends the current *segment*; playback that
// carries on smoothly continues it.
const PIECE_S = 6;
const FIRST_PIECE_S = 8; // the first result needs a few words to place the recitation
const OUT_SR = 16000;
let cap = null;
let streamAck = '';
let streamAcks = 0;
// What the capture is doing, readable from the page for troubleshooting.
const capState = (x) => import.meta.env.VITE_STORE || document.documentElement.setAttribute('data-ayah-sync', x);

function startStreaming(duration, opts = {}) {
  capState(cap ? 'already running' : 'starting');
  if (cap) return;
  const v = findVideo();
  if (!v) return setStatus('No video found on this page.', 'err');
  let stream;
  try {
    stream = v.captureStream();
  } catch {
    return setStatus('This site does not let extensions hear its video. Use the local helper instead.', 'err');
  }
  const ctx = new AudioContext();
  cap = { pieceS: opts.pieceS || PIECE_S, firstS: opts.firstS || FIRST_PIECE_S, v, duration, stream, ctx, node: null, seg: null, segN: 0, segT0: 0, segSamples: 0, lastEnd: -1, buf: [], bufLen: 0, bufT0: 0, pos: 0, pieces: 0 };
  const mine = cap;
  cap.lastBatch = performance.now();
  cap.watch = setInterval(() => watchCapture(mine), 1000);
  if (ctx.state === 'suspended') {
    ctx.resume().catch(() => {});
    setTimeout(() => {
      if (cap === mine && ctx.state === 'suspended') {
        setStatus('Click this card to start syncing.', 'wait');
        host?.addEventListener('pointerdown', () => ctx.resume(), { once: true });
      }
    }, 800);
  }
  // The worklet runs on the audio thread, so a busy page can't make it drop
  // samples (the main-thread ScriptProcessor did, constantly, on YouTube).
  ctx.audioWorklet
    .addModule(chrome.runtime.getURL('worklet/page-capture-worklet.js'))
    .then(() => {
      if (cap !== mine) return;
      const node = new AudioWorkletNode(ctx, 'qlt-page-capture', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
      node.port.onmessage = (e) => onCapturedBatch(e.data);
      const mute = ctx.createGain();
      mute.gain.value = 0; // keeps the graph running; the page's own audio is untouched
      node.connect(mute).connect(ctx.destination);
      // Chrome moves an AudioContext whose output is pure silence onto a slow,
      // low-power clock after ~30 s, and the capture then falls behind the
      // video and drops audio. A constant far below hearing keeps it real-time.
      const keepAwake = ctx.createConstantSource();
      keepAwake.offset.value = 1e-6;
      keepAwake.connect(ctx.destination);
      keepAwake.start();
      cap.node = node;
      capState('worklet ready');
      hook();
    })
    .catch((err) => {
      capState(`error: ${err}`);
      setStatus('Could not start listening to this video.', 'err');
    });

  // YouTube swaps the audio track when an ad starts or ends (and on some
  // seeks): re-attach to whichever track is current.
  const hook = () => {
    if (cap !== mine || !cap.node) return;
    const tracks = stream.getAudioTracks().filter((t) => t.readyState === 'live');
    if (!tracks.length) return;
    const track = tracks[tracks.length - 1];
    if (cap.trackId === track.id) return;
    try {
      cap.src?.disconnect();
    } catch {}
    cap.src = ctx.createMediaStreamSource(new MediaStream([track]));
    cap.src.connect(cap.node);
    cap.trackId = track.id;
    capState(`listening ctx=${ctx.state}`);
    track.addEventListener('ended', hook, { once: true });
  };
  stream.addEventListener('removetrack', hook);
  stream.addEventListener('addtrack', hook);
}

/** Says why nothing is being heard instead of showing "Listening…" forever,
 * and restarts a capture that has gone quiet while the video plays. */
function watchCapture(c) {
  if (cap !== c) return clearInterval(c.watch);
  const v = c.v;
  const now = performance.now();
  if (v.paused || v.ended) {
    // No audio arrives while paused, so the last part has to be sent from here.
    flushPiece(true);
    c.seg = null;
  }
  const loud = now - (c.lastSound || 0) < 8000;
  let why = '';
  if (isAdPlaying()) why = 'Waiting for the ad to finish…';
  else if (v.ended) why = 'The video has ended.';
  else if (v.paused) why = 'Press play to keep syncing.';
  else if (v.playbackRate !== 1) why = 'Set the video speed to Normal to sync it.';
  else if (c.ctx.state === 'suspended') why = 'Click this card to start syncing.';
  if (why || v.seeking || v.readyState < 3) c.lastBatch = now;
  if (now - c.lastBatch > 8000) {
    const restarts = (c.stalls || 0) + 1;
    if (restarts <= 3) {
      const { duration, pieceS, firstS } = c;
      stopStreaming();
      startStreaming(duration, { pieceS, firstS });
      if (cap) {
        cap.stalls = restarts;
        cap.segN = c.segN; // the server keeps segments by name
      }
      return;
    }
    why = 'Cannot hear this video. Reload the page and press Sync again.';
  } else if (!why && c.pieces >= 2 && !loud) {
    why = 'The video is silent. Check that it is not muted.';
  }
  const text = why || 'Listening… keep the video playing.';
  if (!tl && c.said !== text) {
    c.said = text;
    setStatus(text, 'wait');
  }
}

function stopStreaming() {
  if (!cap) return;
  clearInterval(cap.watch);
  flushPiece(true);
  try {
    cap.ctx?.close();
  } catch {}
  cap = null;
}

function isAdPlaying() {
  return !!document.querySelector('.ad-showing, .ad-interrupting');
}

function onCapturedBatch({ data, end, rate }) {
  if (!cap) return;
  cap.lastBatch = performance.now();
  for (let i = 0; i < data.length; i += 64) {
    if (Math.abs(data[i]) > 0.002) {
      cap.lastSound = cap.lastBatch;
      break;
    }
  }
  cap.rx = (cap.rx || 0) + data.length;
  cap.firstStart ??= end - data.length;
  cap.span = end - cap.firstStart;
  cap.maxDelay = Math.max(cap.maxDelay || 0, cap.ctx.currentTime - end / rate);
  const v = cap.v;
  const inRate = rate;
  if (v.paused || v.seeking || v.ended || v.playbackRate !== 1 || isAdPlaying() || !isConnectedVideo(v)) {
    flushPiece(true);
    cap.seg = null;
    cap.lastEnd = end;
    return;
  }
  // Which moment of the video is this? The batch reached us a little after it
  // was captured; measure that delay on the audio clock and take it off the
  // video's current position.
  const delay = cap.ctx.currentTime - end / inRate;
  const t0 = v.currentTime - delay - data.length / inRate;
  cap.lastEnd = end;
  const expected = cap.segT0 + cap.segSamples / OUT_SR;
  const drift = t0 - expected;
  // A short hiccup (the player stalling for a moment, a dropped batch) is
  // bridged with silence so the segment carries on; only a real jump --
  // a seek the events above missed -- starts a new one.
  if (!cap.seg || drift < -0.6 || drift > 2) {
    if (cap.seg) cap.restarts = `${cap.restarts || ''} ${drift.toFixed(2)}@${v.currentTime.toFixed(0)}`.slice(-120);
    flushPiece(true);
    cap.seg = `s${cap.segN++}`;
    cap.segT0 = Math.max(0, t0);
    cap.segSamples = 0;
    cap.pos = 0;
  } else if (drift > 0.15) {
    const pad = new Int16Array(Math.round(drift * OUT_SR));
    if (!cap.bufLen) cap.bufT0 = expected;
    cap.buf.push(pad);
    cap.bufLen += pad.length;
    cap.segSamples += pad.length;
    cap.padded = (cap.padded || 0) + drift;
  }
  // Resample to 16 kHz (linear) as 16-bit samples.
  const step = inRate / OUT_SR;
  const out = new Int16Array(Math.ceil((data.length - cap.pos) / step));
  let k = 0;
  for (let x = cap.pos; x < data.length - 1; x += step) {
    const i = Math.floor(x);
    const f = x - i;
    const s = data[i] * (1 - f) + data[i + 1] * f;
    out[k++] = Math.max(-32768, Math.min(32767, Math.round(s * 32767)));
  }
  cap.pos = Math.max(0, cap.pos + k * step - data.length);
  if (!cap.bufLen) cap.bufT0 = cap.segT0 + cap.segSamples / OUT_SR;
  cap.buf.push(out.subarray(0, k));
  capState(`${cap.seg} pieces=${cap.pieces} buffered=${(cap.bufLen / OUT_SR).toFixed(1)}s t=${v.currentTime.toFixed(1)} padded=${(cap.padded || 0).toFixed(2)}s acks=${streamAcks} last=${streamAck} rx/span=${(cap.rx / cap.span).toFixed(3)} maxDelay=${(cap.maxDelay || 0).toFixed(2)} vt-ct=${(v.currentTime - cap.ctx.currentTime).toFixed(2)} restarts:${cap.restarts || ''}`);
  cap.bufLen += k;
  cap.segSamples += k;
  const target = (cap.pieces ? cap.pieceS : cap.firstS) * OUT_SR;
  if (cap.bufLen >= target) flushPiece(false);
}

function isConnectedVideo(v) {
  return v.isConnected && (!cap.duration || Math.abs(v.duration - cap.duration) <= 5);
}

function flushPiece(final) {
  if (!cap || !cap.bufLen || !cap.seg) return;
  if (final && cap.bufLen < OUT_SR * 1.5) {
    // Too short to recognise anything: drop it.
    cap.buf = [];
    cap.bufLen = 0;
    return;
  }
  const pcm = new Int16Array(cap.bufLen);
  let o = 0;
  for (const b of cap.buf) {
    pcm.set(b, o);
    o += b.length;
  }
  cap.buf = [];
  cap.bufLen = 0;
  cap.pieces++;
  const bytes = new Uint8Array(pcm.buffer);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  chrome.runtime
    .sendMessage({ type: 'STREAM_PIECE', seg: cap.seg, t0: +cap.bufT0.toFixed(3), final, pcm: btoa(bin) })
    .catch(() => {});
}

// ================================================================== messages
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === 'TL_MEDIA') {
    const v = findVideo();
    sendResponse({ src: v ? v.currentSrc || v.src || '' : '', duration: v ? v.duration : 0, ad: isAdPlaying() });
    return;
  }
  switch (msg?.type) {
    case 'TL_LOAD':
      loadTimeline(msg.timeline);
      if (msg.timeline && !msg.timeline.partial) stopStreaming();
      break;
    case 'STREAM_START':
      startStreaming(msg.duration, { pieceS: msg.pieceS, firstS: msg.firstS });
      break;
    case 'STREAM_STOP':
      stopStreaming();
      break;
    case 'STREAM_ACK':
      // The background worker's word on each piece (shown in the page's
      // data-ayah-sync attribute, for troubleshooting).
      streamAck = msg.ok ? `ok:${msg.ayahs}` : `failed: ${msg.error}`;
      streamAcks++;
      break;
    case 'TL_CLEAR':
      stopStreaming();
      clearTimeline();
      hideCard();
      break;
    case 'TL_PROGRESS':
      if (tl) break;
      ensureCard();
      setStatus(msg.text, msg.error ? 'err' : 'wait');
      break;

    case 'CARD_SHOW':
      if (tl) break;
      ensureCard();
      setStatus(LIVE_STATUS[msg.status] || 'Starting…', 'wait');
      break;
    case 'CARD_STATUS':
      if (tl) break;
      ensureCard();
      if (msg.status === 'error') setStatus(msg.error || 'Something went wrong.', 'err');
      else if (!shown) setStatus(LIVE_STATUS[msg.status] || '', 'wait');
      break;
    case 'CARD_UPDATE':
      if (!tl && msg.match) showLive(msg.match);
      break;
    case 'CARD_HIDE':
      if (!tl) hideCard();
      break;
    case 'CARD_MEDIA': {
      const was = mediaPlaying;
      mediaPlaying = msg.playing !== false;
      if (mediaPlaying && !was) anchorTime = performance.now();
      if (!tl) setPlayIcon(mediaPlaying);
      break;
    }
    case 'CARD_TOGGLE_MEDIA': {
      // Live mode: the card (possibly on another tab) asked this tab to pause/resume.
      const m = findVideo();
      if (m) {
        if (m.paused) m.play().catch(() => {});
        else m.pause();
      }
      break;
    }
    case 'CARD_WATCH_MEDIA':
      armMediaWatch();
      break;
  }
});

// A reloaded page (or a tab opened before the extension) picks its sync back up.
helloTimeline();
