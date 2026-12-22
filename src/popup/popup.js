/** Popup: start a sync (or live listening) for this tab, and reading settings. */

import './whats-new.js';
import { openLetter } from './letter.js';

// Shown once to people who update. Keys must match the version in package.json.
const NOTES = {
  '0.4.0': {
    letter: true, // the maker's letter comes first; its "What's new" button leads here
    title: 'A new look',
    items: [
      ['New logo and colours', 'An open Quran on its stand, in green, sand and blue.'],
      ['Redesigned verse card', 'The stripes along the bottom show where you are. Click them to jump to an ayah.'],
      ['Volume and speed', 'Both are now on the card. Speed unlocks once the whole video is synced.'],
      ['Settings on the card', 'Press the sliders button to change translation, script, text size and colours.'],
      ['Dark, light or matched to the video', 'Dark is the default. Change it under Colours.'],
      ['Better floating window', 'It fits the whole card, and the arrow keys work in it.'],
      ['How it works', 'A short explanation, here and in the card settings.'],
    ],
  },
  '0.3.0': {
    title: 'Syncs on your computer',
    items: [
      ['Works on any recitation', 'Press Sync verses and Ayah Sync listens to the video right here in Chrome. No daily limit, nothing uploaded.'],
      ['Faster', 'Verses show up a second or two after they are recited.'],
      ['Popular videos are ready', 'Well-known recitations are already synced and start straight away.'],
    ],
  },
  '0.2.1': {
    title: 'Works without setup',
    items: [
      ['No helper needed', 'Open a recitation, press Sync verses, and the Ayah Sync server does the rest.'],
      ['Popular videos are ready', 'Hundreds of well-known recitations are already synced and start straight away.'],
      ['Clearer status', 'If the video is paused, muted or sped up, the verse card now tells you what to change.'],
    ],
  },
};

const $ = (id) => document.getElementById(id);
const stages = {
  idle: $('stageIdle'),
  working: $('stageWorking'),
  ready: $('stageReady'),
  live: $('stageLive'),
  helper: $('stageHelper'),
};

const STAGE_TEXT = {
  queued: 'Starting…',
  listening: 'Listening to the video… keep it playing.',
  download: 'Fetching the audio…',
  transcribe: 'Recognising the recitation…',
  align: 'Timing every word…',
};
// How much of the bar each stage owns.
const STAGE_SPAN = { queued: [0, 0.03], listening: [0.03, 0.1], download: [0.03, 0.15], transcribe: [0.15, 0.85], align: [0.85, 1] };

const PREVIEW = {
  uthmani: ['بِسْمِ', 'ٱللَّهِ', 'ٱلرَّحْمَٰنِ', 'ٱلرَّحِيمِ'],
  indopak: ['بِسۡمِ', 'اللّٰهِ', 'الرَّحۡمٰنِ', 'الرَّحِيۡمِ'],
};
const MIN_SIZE = 16;
const MAX_SIZE = 44;

let tab = null;
let helper = null; // null = unknown, else {ok, model, device}
let state = null;
let curScript = 'uthmani';
let curSize = 24;

// ------------------------------------------------------------------- fonts
(function fonts() {
  const url = (f) => chrome.runtime.getURL(`fonts/${f}`);
  const style = document.createElement('style');
  style.textContent =
    `@font-face{font-family:'QLT-Uthmani';src:url('${url('uthmani.woff2')}') format('woff2');}` +
    `@font-face{font-family:'QLT-IndoPak';src:url('${url('indopak.woff2')}') format('woff2');}` +
    `@font-face{font-family:'QLT-Text';src:url('${url('figtree.woff2')}') format('woff2');font-weight:400 700;}`;
  document.head.appendChild(style);
})();

// ------------------------------------------------------------------ render
function clock(t) {
  t = Math.max(0, Math.round(t));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
}

function passageLabel(p, names) {
  const [s1, a1] = p.from.split(':');
  const [s2, a2] = p.to.split(':');
  const n1 = names[s1] || `Surah ${s1}`;
  if (s1 === s2) return { name: n1, ref: a1 === a2 ? `${s1}:${a1}` : `${s1}:${a1}–${a2}` };
  return { name: `${n1} – ${names[s2] || `Surah ${s2}`}`, ref: `${p.from}–${p.to}` };
}

function show(which) {
  for (const [k, el] of Object.entries(stages)) el.hidden = k !== which;
}

function render() {
  // Helper status (top right)
  const h = $('helper');
  h.className = `helper ${helper == null ? '' : helper.ok ? 'on' : 'off'}`;
  $('helperText').textContent =
    helper == null ? 'Checking…' : !helper.ok ? 'Offline' : helper.cloud ? 'Cloud' : 'Helper on';
  h.hidden = !!helper?.builtIn; // the store version has no helper or server to report on
  h.title = helper?.ok
    ? helper.cloud
      ? 'Syncing on the Ayah Sync server'
      : `On this computer · ${helper.model || ''} · ${helper.device === 'cuda' ? 'GPU' : 'CPU'}`
    : '';

  if (!state) return;
  const sync = state.sync || { status: 'idle' };
  const mine = tab && sync.tabId === tab.id;
  const title = tab?.title?.replace(/ - YouTube$/, '') || 'This page';
  const problem = $('problem');
  problem.hidden = true;

  if (state.capturing) {
    show('live');
    const m = state.lastMatch;
    $('liveRef').textContent = m
      ? `${m.surahMeta?.englishName || `Surah ${m.surah}`} ${m.surah}:${m.ayah}`
      : 'Waiting for recitation…';
    if (state.error) {
      problem.hidden = false;
      problem.textContent = state.error;
    }
    return;
  }
  if (helper && !helper.ok && !(mine && sync.status === 'ready')) {
    show('helper');
    return;
  }
  if (mine && sync.status === 'working') {
    show('working');
    $('workTitle').textContent = title;
    $('workStage').textContent = STAGE_TEXT[sync.stage] || 'Working…';
    const [a, b] = STAGE_SPAN[sync.stage] || [0, 0];
    const pct = Math.round((a + (b - a) * (sync.pct || 0)) * 100);
    $('meterFill').style.width = `${pct}%`;
    $('meter').setAttribute('aria-valuenow', String(pct));
    return;
  }
  if (mine && sync.status === 'ready' && sync.summary) {
    show('ready');
    const s = sync.summary;
    const list = $('passages');
    list.textContent = '';
    for (const p of s.passages) {
      const { name, ref } = passageLabel(p, s.names || {});
      const li = document.createElement('li');
      const left = document.createElement('span');
      left.textContent = name;
      const right = document.createElement('span');
      right.innerHTML = `<span class="ref"></span><span class="at"></span>`;
      right.firstChild.textContent = ref;
      right.lastChild.textContent = clock(p.t0);
      li.append(left, right);
      list.append(li);
    }
    $('readyNote').textContent = sync.partial
      ? `${s.ayahs} ayah${s.ayahs === 1 ? '' : 's'} so far. Keep the video playing and the rest syncs as it goes.`
      : `${s.ayahs} ayah${s.ayahs === 1 ? '' : 's'}, every word timed. The card on the page follows the video.`;
    return;
  }

  show('idle');
  $('tabTitle').textContent = title;
  const usable = !!tab && /^https?:/.test(tab.url || '');
  $('syncBtn').disabled = !usable;
  $('liveBtn').hidden = !usable || !helper?.ok || !!helper.cloud || !!helper.builtIn; // live needs the local helper
  const err = (mine && sync.status === 'error' && sync.error) || state.error || (!usable && 'Open a page with a video to begin.');
  if (err) {
    problem.hidden = false;
    problem.textContent = err;
  }
}

function paintReading() {
  for (const b of $('scriptSeg').querySelectorAll('button')) {
    const on = b.dataset.v === curScript;
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', String(on));
  }
  // The preview shows the card's own highlight: recited, current, upcoming.
  const p = $('preview');
  p.classList.toggle('indopak', curScript === 'indopak');
  p.style.fontSize = `${Math.min(curSize, 30)}px`;
  p.textContent = '';
  PREVIEW[curScript].forEach((w, i) => {
    const s = document.createElement('span');
    s.textContent = w;
    if (i === 2) s.className = 'cur';
    if (i === 3) s.className = 'todo';
    p.append(s, ' ');
  });
  $('sizeVal').textContent = String(curSize);
}

// -------------------------------------------------------------------- data
async function refresh() {
  try {
    const res = await chrome.runtime.sendMessage({ type: 'GET_STATE' });
    if (res?.state) state = res.state;
  } catch {}
  render();
}

async function checkHelper() {
  try {
    helper = (await chrome.runtime.sendMessage({ type: 'PING_HELPER' })) || { ok: false };
  } catch {
    helper = { ok: false };
  }
  render();
}

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type === 'STATE') {
    state = msg.state;
    render();
  }
});

// ----------------------------------------------------------------- actions
const send = (type, extra) => chrome.runtime.sendMessage({ type, ...extra }).then(() => setTimeout(refresh, 120));
$('syncBtn').addEventListener('click', () => send('SYNC_START'));
$('resyncBtn').addEventListener('click', () => send('SYNC_START', { force: true }));
$('clearBtn').addEventListener('click', () => send('SYNC_CLEAR'));
$('liveBtn').addEventListener('click', () => send('START'));
$('stopBtn').addEventListener('click', () => send('STOP'));
$('retryBtn').addEventListener('click', () => {
  helper = null;
  render();
  checkHelper();
});

// ---------------------------------------------------------------- settings
const darkMedia = matchMedia('(prefers-color-scheme: dark)');
darkMedia.addEventListener('change', () => paintTheme());
function paintTheme() {
  const t = $('theme').value;
  document.documentElement.dataset.theme = t === 'light' || (t === 'auto' && !darkMedia.matches) ? 'light' : 'dark';
}
chrome.storage.local.get(['showTranslation', 'qltScript', 'qltFontSize', 'qltAmbient', 'qltTheme', 'qltLang'], (v) => {
  $('theme').value = v?.qltTheme || (v?.qltAmbient === true ? 'video' : 'dark');
  paintTheme();
  $('lang').value = v?.qltLang || 'en';
  $('showTrans').checked = v?.showTranslation !== false;
  curScript = v?.qltScript || 'uthmani';
  curSize = v?.qltFontSize || 24;
  paintReading();
});
$('showTrans').addEventListener('change', (e) => chrome.storage.local.set({ showTranslation: e.target.checked }));
$('lang').addEventListener('change', (e) => chrome.storage.local.set({ qltLang: e.target.value }));
$('theme').addEventListener('change', (e) => {
  chrome.storage.local.set({ qltTheme: e.target.value });
  paintTheme();
});
$('scriptSeg').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  curScript = b.dataset.v;
  chrome.storage.local.set({ qltScript: curScript });
  paintReading();
});
const resize = (d) => {
  curSize = Math.min(MAX_SIZE, Math.max(MIN_SIZE, curSize + d));
  chrome.storage.local.set({ qltFontSize: curSize });
  paintReading();
};
$('sizeDown').addEventListener('click', () => resize(-2));
$('sizeUp').addEventListener('click', () => resize(2));

// ------------------------------------------------------------ letter, how it works
$('letterBtn').addEventListener('click', () => openLetter({ lang: $('lang').value }));
$('howBtn').addEventListener('click', () => {
  const how = document.createElement('div');
  how.className = 'how';
  how.innerHTML =
    '<button class="how-back" type="button"><svg viewBox="0 0 16 16"><path d="M10 3.5 5.5 8l4.5 4.5"/></svg>Back</button><h2>How it works</h2><ol>' +
    __HOW__.map(([t, d]) => `<li><b>${t}</b>${d}</li>`).join('') +
    '</ol><p>It can make mistakes, mostly when a reciter repeats a part. Please check with a mushaf.</p>';
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const slide = (from, to) => how.animate([{ transform: from }, { transform: to }], { duration: calm ? 0 : 320, easing: 'cubic-bezier(.32, .72, 0, 1)', fill: 'both' });
  let closing = false;
  const close = () => {
    if (closing) return;
    closing = true;
    slide(getComputedStyle(how).transform, 'translateX(100%)').finished.then(() => how.remove());
    document.removeEventListener('keydown', onKey, true);
    $('howBtn').focus({ preventScroll: true });
  };
  const onKey = (e) => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    close();
  };
  how.firstChild.addEventListener('click', close);
  document.addEventListener('keydown', onKey, true);
  document.body.append(how);
  slide('translateX(100%)', 'none');
  how.firstChild.focus({ preventScroll: true });
});

// -------------------------------------------------------------------- boot
(async () => {
  try {
    [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  } catch {}
  // Paint from the last saved state at once; the worker may be waking up.
  try {
    const r = await chrome.storage.session.get('qltState');
    if (r?.qltState) state = r.qltState;
  } catch {}
  state ||= { capturing: false, sync: { status: 'idle' } };
  render();
  refresh();
  checkHelper();
  const news = await window.WhatsNew.init({
    version: chrome.runtime.getManifest().version,
    notes: NOTES,
    storage: chrome.storage.local,
    key: 'qltSeenVersion',
    userDataKeys: ['qltInstall', 'qltScript', 'qltFontSize', 'qltAmbient', 'qltLang', 'showTranslation'],
    host: document.body,
  });
  setTimeout(() => {
    if (news.pending?.letter) openLetter({ lang: $('lang').value, onNews: () => news.show() });
    else news.show();
  }, 450);
})();
