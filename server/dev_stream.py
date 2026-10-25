"""
Developer loop for streaming sync on a cached video: feed it to stream.py in
15 s pieces and compare with the whole-video timeline the local helper made.

Usage:  python dev_stream.py <cache key, e.g. Youtube_jEUu_bfiJHQ> [piece_s]
"""
import json
import sys

import numpy as np

import align
import engine
import stream

key = sys.argv[1]
piece_s = float(sys.argv[2]) if len(sys.argv) > 2 else 15.0
path = next(p for p in align.CACHE_DIR.glob(key + ".*") if p.suffix not in (".json", ".part") and ".chunks" not in p.name)
ref = json.loads((align.CACHE_DIR / f"{key}.json").read_text("utf-8"))
audio = align.load_audio(path)
engine.load()
ctc = engine.ctc()
seg = stream.new_segment(0.0)
step = int(piece_s * align.SR)
for p in range(0, len(audio), step):
    end = min(len(audio), p + step)
    stream.add_piece(seg, audio[seg.get("audio_from", 0): end], engine.asr, engine.matcher, ctc,
                     engine.MULTILINGUAL, final=end >= len(audio))
    print(f"{end / align.SR:6.1f}s  w0={stream.window_start(seg) / align.SR:6.1f}  "
          + " ".join(f"{a['ref']}@{a['t0']:.0f}" for a in seg["ayahs"][-4:]))
got = {a["ref"]: a for a in seg["ayahs"]}
print("\nmissing:", [a["ref"] for a in ref["ayahs"] if a["ref"] not in got])
print("start off by >2s:", [(a["ref"], round(got[a["ref"]]["t0"] - a["t0"], 1)) for a in ref["ayahs"]
                             if a["ref"] in got and abs(got[a["ref"]]["t0"] - a["t0"]) > 2])
