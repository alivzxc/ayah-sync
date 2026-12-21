/**
 * Turns Tilawa's word positions into the timeline the verse card follows.
 *
 * Tilawa (@tilawa/core) listens to a segment of audio and keeps saying which
 * word of the Quran is being recited ("position" events, timed on its own
 * audio clock). Here those positions become ayahs with a start time for every
 * displayed word, in video time.
 *
 * Shared by the extension (offscreen document) and the Node test
 * (scripts/test-tilawa.mjs), so what is measured is what ships.
 */

const LAG_S = 0.1; // Tilawa reports a word about this long after it starts
const MIN_CONF = 0.5;
const DEFAULT_PACE = 0.7; // seconds per word, until we have measured the reciter

const hasLetters = (w) => /[\u0621-\u064A\u0671]/.test(w);

/** Words of an ayah as the card shows them (stop marks are their own tokens). */
export const displayWords = (text) => (text || '').split(/\s+/).filter(Boolean);

/** One run of continuous audio (a seek or pause starts another). */
export class SegmentTrack {
  /** t0: video time of the segment's first sample. */
  constructor(t0) {
    this.t0 = t0;
    this.obs = []; // [ms, surah, ayah, word]
  }

  add(e) {
    if (e?.type !== 'position' || !e.observed?.[0]) return;
    if (e.state !== 'locked' && e.state !== 'ambiguous') return;
    const o = e.observed[0];
    if ((o.confidence ?? 1) < MIN_CONF) return;
    this.obs.push([e.timeMs, o.word.surah, o.word.ayah, o.word.word]);
  }

  /** Ayahs heard in this segment. `data.words(ref)` gives Tilawa's word count. */
  ayahs(data) {
    // 1. Runs of the same ayah.
    let runs = [];
    for (const [ms, s, a, w] of this.obs) {
      const ref = `${s}:${a}`;
      let r = runs.at(-1);
      if (!r || r.ref !== ref) runs.push((r = { ref, first: new Map() }));
      if (!r.first.has(w)) r.first.set(w, ms);
    }
    // 2. Drop flickers (a moment on another ayah while locking on or between
    //    verses), then join what they split.
    const enough = (r) => r.first.size >= Math.min(2, data.words(r.ref) || 2);
    runs = runs.filter(enough);
    // A verse on its own, far from the verses around it, is believed only if
    // most of it was heard: a short wrong guess can't pass.
    const near = (x, y) => {
      const [s1, a1] = x.ref.split(':').map(Number);
      const [s2, a2] = y.ref.split(':').map(Number);
      return (s1 === s2 && Math.abs(a1 - a2) <= 3) || (s1 === 1) !== (s2 === 1); // al-Fatiha starts a rak'ah
    };
    const solid = (r) => r.first.size >= Math.max(4, 0.6 * (data.words(r.ref) || 0));
    runs = runs.filter((r, i) => solid(r) || (runs[i - 1] && near(runs[i - 1], r)) || (runs[i + 1] && near(r, runs[i + 1])));
    const joined = [];
    for (const r of runs) {
      const p = joined.at(-1);
      if (p && p.ref === r.ref) for (const [w, ms] of r.first) p.first.has(w) || p.first.set(w, ms);
      else joined.push(r);
    }

    // 3. A time for every word.
    const out = [];
    joined.forEach((r, i) => {
      const n = data.words(r.ref);
      if (!n) return;
      const known = [...r.first].filter(([w]) => w >= 1 && w <= n).sort((x, y) => x[0] - y[0]);
      if (!known.length) return;
      const sec = (ms) => this.t0 + ms / 1000 - LAG_S;
      const steps = [];
      for (let k = 1; k < known.length; k++) {
        const dw = known[k][0] - known[k - 1][0];
        const dt = (known[k][1] - known[k - 1][1]) / 1000;
        if (dw > 0 && dt > 0) steps.push(dt / dw);
      }
      steps.sort((x, y) => x - y);
      const pace = Math.min(1.5, Math.max(0.3, steps.length ? steps[steps.length >> 1] : DEFAULT_PACE));

      const t = new Array(n).fill(null);
      for (const [w, ms] of known) t[w - 1] = sec(ms);
      // Fill words Tilawa skipped past: between two known words share the
      // time out; before the first / after the last, step at the reciter's pace.
      let firstK = t.findIndex((x) => x != null);
      for (let k = firstK - 1; k >= 0; k--) t[k] = t[k + 1] - pace;
      for (let k = firstK + 1; k < n; k++) {
        if (t[k] != null) continue;
        let j = k;
        while (j < n && t[j] == null) j++;
        if (j < n) for (let m = k; m < j; m++) t[m] = t[k - 1] + ((t[j] - t[k - 1]) * (m - k + 1)) / (j - k + 1);
        else for (let m = k; m < n; m++) t[m] = t[m - 1] + pace;
        k = j;
      }
      for (let k = 1; k < n; k++) if (t[k] < t[k - 1] + 0.05) t[k] = t[k - 1] + 0.05;

      const meta = data.ayah(r.ref);
      if (!meta) return;
      // Spread over the displayed words: a stop mark shares its word's time.
      const shown = displayWords(meta.arabic);
      const real = shown.filter(hasLetters).length;
      const w = [];
      let idx = -1;
      for (const tok of shown) {
        if (hasLetters(tok)) idx++;
        const at = real === n ? Math.max(0, idx) : Math.round((Math.max(0, idx) * (n - 1)) / Math.max(1, real - 1));
        w.push(+t[Math.min(n - 1, at)].toFixed(2));
      }
      out.push({ ...meta, t0: w[0], t1: +(t[n - 1] + pace).toFixed(2), w, pace });
    });
    for (let k = 0; k + 1 < out.length; k++) if (out[k].t1 > out[k + 1].t0) out[k].t1 = out[k + 1].t0;
    return out;
  }
}

/** Several segments (and viewings) → one timeline; the most complete wins overlaps. */
export function mergeSegments(lists, duration) {
  const out = [];
  for (const seg of [...lists].sort((a, b) => b.length - a.length)) {
    for (const e of seg) {
      if (!out.some((o) => Math.min(e.t1, o.t1) - Math.max(e.t0, o.t0) > 0.3)) out.push(e);
    }
  }
  out.sort((a, b) => a.t0 - b.t0);
  const passages = [];
  for (const e of out) {
    const p = passages.at(-1);
    if (p && e.t0 - p.t1 < 3) Object.assign(p, { to: e.ref, t1: e.t1, ayahs: p.ayahs + 1 });
    else passages.push({ from: e.ref, to: e.ref, t0: e.t0, t1: e.t1, ayahs: 1 });
  }
  const tl = { ayahs: out, passages, precise: true, source: 'device' };
  if (duration) tl.duration = duration;
  return tl;
}

/** The ayah after the last one heard, timed at the reciter's pace, so the
 * card keeps going until it is heard. Not past the end of a surah. */
export function predictNext(ayahs, data) {
  const last = ayahs.at(-1);
  if (!last) return [];
  const [s, a] = last.ref.split(':').map(Number);
  const ref = `${s}:${a + 1}`;
  const meta = data.ayah(ref);
  if (!meta) return [];
  const shown = displayWords(meta.arabic);
  const pace = last.pace || DEFAULT_PACE;
  const t0 = last.t1 + 0.6;
  let k = -1;
  const w = shown.map((tok) => +(t0 + pace * (hasLetters(tok) ? ++k : Math.max(0, k))).toFixed(2));
  return [{ ...meta, t0: w[0], t1: +(w.at(-1) + pace).toFixed(2), w, predicted: true }];
}

/** Lookups over the bundled Quran text, in the shape the timeline needs. */
export function quranData({ uthmani, indopak, english, surahs, reference }) {
  const counts = new Map();
  for (const a of reference.ayahs) counts.set(`${a.s}:${a.a}`, a.w.length);
  const bySurah = new Map(surahs.map((s) => [s.number, s]));
  return {
    words: (ref) => counts.get(ref) || 0,
    ayah(ref) {
      if (!uthmani[ref]) return null;
      const [surah, ayah] = ref.split(':').map(Number);
      return {
        ref,
        surah,
        ayah,
        arabic: uthmani[ref],
        arabicIndopak: indopak[ref] || '',
        translation: english[ref] || '',
        surahMeta: bySurah.get(surah) || null,
      };
    },
  };
}
