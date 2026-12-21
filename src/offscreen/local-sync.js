/**
 * On-device sync: Tilawa (@tilawa/core, MIT) recognises the recitation in the
 * audio the page plays, right here in the extension. Nothing is uploaded.
 *
 * The model (25 MB), the Quran reference and the ONNX runtime all ship inside
 * the extension (public/tilawa, public/ort; scripts/fetch-tilawa.mjs), so
 * nothing is downloaded at run time either.
 *
 * Messages (from the service worker):
 *   LOCAL_INIT                      load the model once        -> {ok} | {error}
 *   LOCAL_RESET {key}               a new video
 *   LOCAL_PIECE {seg, t0, pcm, final}  16 kHz int16 audio (base64) -> {timeline}
 */
import { createTilawa, loadWebModel } from '@tilawa/core/web';
import { SegmentTrack, mergeSegments, predictNext, quranData } from '../lib/tilawa-timeline.js';
import uthmani from '../data/quran-uthmani.json';
import indopak from '../data/quran-indopak.json';
import english from '../data/quran-en.json';
import surahs from '../data/surahs.json';

const SR = 16000;
const MAX_PAD_S = 30; // longer gaps start a new segment
let ready = null; // Promise<{tilawa, data}>
let video = { key: null, duration: 0, segs: new Map(), all: [] };

const url = (p) => chrome.runtime.getURL(p);

function load() {
  ready ||= (async () => {
    const reference = await (await fetch(url('tilawa/ref-v3.json'))).json();
    const bytes = new Uint8Array(await (await fetch(url('tilawa/lite.onnx'))).arrayBuffer());
    // Hand Tilawa the bundled model as if it were already cached: it checks the
    // size (and sha256) and never touches the network.
    const storage = {
      get: async (k) => (k.startsWith('tilawa-v3-lite-') ? bytes : null),
      put: async () => {},
      delete: async () => {},
      keys: async () => [],
    };
    const model = await loadWebModel({ tier: 'lite', storage, providers: ['wasm'], wasmPaths: url('ort/') });
    const tilawa = await createTilawa({ model, reference, wordVerifier: false, telemetry: false });
    return { tilawa, data: quranData({ uthmani, indopak, english, surahs, reference }) };
  })();
  ready.catch(() => (ready = null)); // let a later attempt retry
  return ready;
}

function reset(key, duration) {
  for (const s of video.all) s.session.dispose?.();
  video = { key, duration, segs: new Map(), all: [] };
}

async function piece({ seg, t0, pcm, final }) {
  const { tilawa, data } = await load();
  const bin = atob(pcm);
  const i16 = new Int16Array(bin.length >> 1);
  for (let i = 0; i < i16.length; i++) i16[i] = (bin.charCodeAt(2 * i) | (bin.charCodeAt(2 * i + 1) << 8)) << 16 >> 16;
  let audio = Float32Array.from(i16, (x) => x / 32768);

  let s = video.segs.get(seg);
  // A piece lost on the way becomes silence, so later words keep their times;
  // a long gap starts a fresh segment.
  if (s && !s.ended) {
    const gap = t0 - (s.track.t0 + s.n / SR);
    if (gap > MAX_PAD_S) s.ended = true;
    else if (gap > 0.05) {
      const pad = new Float32Array(Math.round(gap * SR));
      await s.session.pushAudio(pad, SR);
      s.n += pad.length;
    } else if (gap < -0.05) audio = audio.subarray(Math.min(audio.length, Math.round(-gap * SR)));
  }
  if (!s || s.ended) {
    const session = tilawa.startFreeRecitation();
    const fresh = { session, track: new SegmentTrack(t0), n: 0, ended: false };
    session.subscribe((e) => fresh.track.add(e));
    video.segs.set(seg, fresh);
    video.all.push(fresh);
    s = fresh;
  }
  if (audio.length) {
    await s.session.pushAudio(audio, SR);
    s.n += audio.length;
  }
  if (final && !s.ended) {
    s.ended = true;
    await s.session.end();
  }

  const mine = s.track.ayahs(data);
  const tl = mergeSegments(video.all.map((x) => (x === s ? mine : x.track.ayahs(data))), video.duration);
  // Keep the card going into the next verse until it is heard.
  const next = final ? [] : predictNext(mine, data);
  if (next.length && !tl.ayahs.some((a) => a.t1 > next[0].t0)) tl.ayahs.push(...next);
  return tl;
}

let queue = Promise.resolve();
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.target !== 'offscreen') return;
  if (msg.type === 'LOCAL_INIT') {
    load().then(
      () => sendResponse({ ok: true }),
      (err) => sendResponse({ error: String(err?.message || err).slice(0, 200) }),
    );
    return true;
  }
  if (msg.type === 'LOCAL_RESET') {
    reset(msg.key, msg.duration);
    sendResponse({ ok: true });
    return false;
  }
  if (msg.type === 'LOCAL_PIECE') {
    // One piece at a time, in order.
    queue = queue
      .then(() => piece(msg))
      .then(
        (timeline) => sendResponse({ timeline }),
        (err) => sendResponse({ error: String(err?.message || err).slice(0, 200) }),
      );
    return true;
  }
});
