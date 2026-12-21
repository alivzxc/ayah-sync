// On-device sync (Tilawa) against quran.com word timings, through the same
// timeline code the extension ships. Feeds audio in 1.5 s pieces like the
// extension and also measures how soon each word reached the card.
// Usage: node scripts/test-tilawa.mjs <audio> [recitation chapter]
import { createTilawa } from '@tilawa/core/node';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { SegmentTrack, mergeSegments, quranData, displayWords } from '../src/lib/tilawa-timeline.js';

const j = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'));
const data = quranData({
  uthmani: j('../src/data/quran-uthmani.json'), indopak: j('../src/data/quran-indopak.json'),
  english: j('../src/data/quran-en.json'), surahs: j('../src/data/surahs.json'),
  reference: j('../node_modules/@tilawa/core/assets/ref-v3.json'),
});
const [file, rec, ch] = process.argv.slice(2);
const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-ac', '1', '-ar', '16000', '-f', 'f32le', '-'], { maxBuffer: 1 << 30 });
const pcm = new Float32Array(raw.buffer, raw.byteOffset, raw.length / 4);
const tilawa = await createTilawa({ telemetry: false, tier: 'lite', wordVerifier: false });
const s = tilawa.startFreeRecitation();
const track = new SegmentTrack(0);
s.subscribe((e) => track.add(e));
const seenAt = new Map(); // "ref:i" -> audio second it first reached the card
const PIECE = 24000;
const t = Date.now();
for (let i = 0; i < pcm.length; i += PIECE) {
  await s.pushAudio(pcm.subarray(i, i + PIECE), 16000);
  const now = Math.min(pcm.length, i + PIECE) / 16000;
  for (const a of track.ayahs(data)) a.w.forEach((_, k) => seenAt.has(`${a.ref}:${k}`) || seenAt.set(`${a.ref}:${k}`, now));
}
await s.end();
const took = (Date.now() - t) / 1000;
await tilawa.dispose();
const tl = mergeSegments([track.ayahs(data)], pcm.length / 16000);
const out = { file: file.split('/').pop(), speed: +(pcm.length / 16000 / took).toFixed(1), ayahs: tl.ayahs.length };
if (rec) {
  const m = await (await fetch(`https://api.quran.com/api/v4/chapter_recitations/${rec}/${ch}?segments=true`, { headers: { 'User-Agent': 'Mozilla/5.0' } })).json();
  const ours = new Map();
  for (const a of tl.ayahs) if (!ours.has(a.ref)) {
    const real = displayWords(a.arabic).map((w, k) => [w, a.w[k], k]).filter(([w]) => /[\u0621-\u064A\u0671]/.test(w));
    ours.set(a.ref, real);
  }
  const err = [], late = [];
  let words = 0;
  for (const v of m.audio_file.timestamps) for (const sg of v.segments) {
    if (sg.length !== 3) continue;
    words++;
    const got = ours.get(v.verse_key)?.[sg[0] - 1];
    if (!got) continue;
    err.push(Math.abs(got[1] - sg[1] / 1000));
    late.push(seenAt.get(`${v.verse_key}:${got[2]}`) - sg[1] / 1000);
  }
  late.sort((a, b) => a - b);
  const truth = m.audio_file.timestamps.map((v) => v.verse_key);
  Object.assign(out, {
    found: `${truth.filter((k) => ours.has(k)).length}/${truth.length}`,
    extra: tl.ayahs.map((a) => a.ref).filter((k) => !truth.includes(k)).join(' ') || 'none',
    within_200ms: (err.filter((x) => x <= 0.2).length / words * 100).toFixed(1) + '%',
    within_1s: (err.filter((x) => x <= 1).length / words * 100).toFixed(1) + '%',
    on_card_after_s: { median: late[late.length >> 1]?.toFixed(1), p90: late[Math.floor(late.length * 0.9)]?.toFixed(1) },
  });
} else out.sequence = tl.passages.map((p) => `${p.from}-${p.to}`).join(', ');
console.log(JSON.stringify(out));
