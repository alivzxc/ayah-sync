"""
Ground-truth check for streaming sync: play a quran.com recitation into
stream.py in pieces, the way the extension sends it, and score the result
against quran.com's word timings (same scoring as test_align.py).

Usage:  python test_stream.py [chapter] [recitation_id] [piece_s] [start_s]
"""
import json
import os
import re
import sys
import time
import urllib.request

import numpy as np

import engine
import align
import stream
from quran_matcher import normalize_arabic

chapter = int(sys.argv[1]) if len(sys.argv) > 1 else 67
recitation = int(sys.argv[2]) if len(sys.argv) > 2 else 7
piece_s = float(sys.argv[3]) if len(sys.argv) > 3 else 15.0
start_s = float(sys.argv[4]) if len(sys.argv) > 4 else 0.0     # simulate joining mid-video

UA = {"User-Agent": "Mozilla/5.0"}
meta = json.loads(urllib.request.urlopen(urllib.request.Request(
    f"https://api.quran.com/api/v4/chapter_recitations/{recitation}/{chapter}?segments=true", headers=UA)).read())["audio_file"]
mp3 = align.CACHE_DIR / f"gt_{recitation}_{chapter}.mp3"
if not mp3.exists():
    align.CACHE_DIR.mkdir(exist_ok=True)
    mp3.write_bytes(urllib.request.urlopen(urllib.request.Request(meta["audio_url"], headers=UA)).read())

engine.load()
ctc = engine.ctc()
audio = align.load_audio(mp3)
# The browser sends 16-bit samples.
audio = (np.clip(audio, -1, 1) * 32767).astype(np.int16).astype(np.float32) / 32767

s0 = int(start_s * align.SR)
seg = stream.new_segment(start_s)
step = int(piece_s * align.SR)
lat, first_hit = [], None
for k, p in enumerate(range(s0, len(audio), step)):
    end = min(len(audio), p + step)
    final = end >= len(audio)
    have = audio[s0 + seg.get("audio_from", 0): end]
    t = time.time()
    ayahs = stream.add_piece(seg, have, engine.asr, engine.matcher, ctc, engine.MULTILINGUAL, final=final)
    lat.append(time.time() - t)
    now = end / align.SR
    covered = ayahs[-1]["t1"] if ayahs else start_s
    if first_hit is None and ayahs:
        first_hit = now - start_s
    print(f"piece {k:3d} -> {now:7.1f}s | {lat[-1]:5.2f}s | {len(ayahs):3d} ayahs, covered to {covered:7.1f}s "
          f"(behind by {now - covered:5.1f}s) | kept audio {(end - s0 - seg.get('audio_from', 0)) / align.SR:5.0f}s")

tl = stream.merge([seg["ayahs"]])
print(f"\nper-piece processing: median {np.median(lat):.2f}s, max {max(lat):.2f}s, total {sum(lat):.1f}s "
      f"for {(len(audio) - s0) / align.SR:.0f}s of audio | first ayah after {first_hit:.0f}s of listening")

ours = {}
for e in tl["ayahs"]:
    disp = [w for w in re.split(r"\s+", e["arabic"].strip()) if w]
    real = [e["w"][i] for i, w in enumerate(disp) if normalize_arabic(w)]
    ours.setdefault(e["ref"], real)
errs, missing, total = [], 0, 0
for v in meta["timestamps"]:
    segs = [s for s in v["segments"] if len(s) == 3 and s[1] / 1000 >= start_s + 20]
    got = ours.get(v["verse_key"])
    total += len(segs)
    if got is None:
        missing += len(segs)
        continue
    for wi, s_ms, _ in segs:
        if 1 <= wi <= len(got):
            errs.append(abs(got[wi - 1] - s_ms / 1000))
errs = np.array(errs)
print(f"words compared {len(errs)}/{total} (missing {missing})")
print(f"start-time error: median {np.median(errs)*1000:.0f} ms | p90 {np.percentile(errs,90)*1000:.0f} ms | max {errs.max()*1000:.0f} ms")
for thr in (0.2, 0.5, 1.0):
    print(f"  within {int(thr*1000)} ms: {(errs <= thr).mean()*100:.1f}%")
exp = [v["verse_key"] for v in meta["timestamps"] if v["timestamp_from"] / 1000 >= start_s + 20]
got = [e["ref"] for e in tl["ayahs"] if e["t0"] >= start_s + 20]
print("ayah sequence exact (after the first 20 s):", got == exp, "| extra:", [r for r in got if r not in exp][:8],
      "| missing:", [r for r in exp if r not in got][:8])
