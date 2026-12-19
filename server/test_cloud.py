"""
Ground-truth check against the DEPLOYED cloud helper: stream a quran.com
recitation to /v1/piece in 15 s pieces (as the extension does, but as fast as
the server answers) and score the timeline against quran.com's word timings.

Usage:  python test_cloud.py [chapter] [recitation_id] [server] [piece to lose]
"""
import json
import re
import sys
import time
import urllib.request
import uuid

import numpy as np

import align
from quran_matcher import normalize_arabic

chapter = int(sys.argv[1]) if len(sys.argv) > 1 else 67
recitation = int(sys.argv[2]) if len(sys.argv) > 2 else 7
LOSE = int(sys.argv[4]) if len(sys.argv) > 4 else -1    # index of a piece to lose on the way
SERVER = sys.argv[3] if len(sys.argv) > 3 else "https://alivzxc--ayah-sync-api.us-east.modal.run"
UA = {"User-Agent": "Mozilla/5.0"}

meta = json.loads(urllib.request.urlopen(urllib.request.Request(
    f"https://api.quran.com/api/v4/chapter_recitations/{recitation}/{chapter}?segments=true", headers=UA)).read())["audio_file"]
mp3 = align.CACHE_DIR / f"gt_{recitation}_{chapter}.mp3"
if not mp3.exists():
    align.CACHE_DIR.mkdir(exist_ok=True)
    mp3.write_bytes(urllib.request.urlopen(urllib.request.Request(meta["audio_url"], headers=UA)).read())
audio = align.load_audio(mp3)
pcm = (np.clip(audio, -1, 1) * 32767).astype(np.int16)


def post(path, data, ctype):
    req = urllib.request.Request(SERVER + path, data=data, headers={"Content-Type": ctype}, method="POST")
    try:
        return json.loads(urllib.request.urlopen(req, timeout=300).read())
    except urllib.error.HTTPError as e:
        return json.loads(e.read() or b"{}") | {"status": e.code}


key = f"test:{chapter}:{recitation}:{uuid.uuid4().hex[:6]}"   # fresh key: never served from the saved results
t = time.time()
s = post("/v1/start", json.dumps({"key": key, "url": "", "duration": len(audio) / align.SR, "install": "test"}).encode(),
         "application/json")
print("start:", {k: v for k, v in s.items() if k != "timeline"}, f"{time.time() - t:.1f}s")
sid = s["session"]
step = 15 * align.SR
lat, tl = [], None
for k, p in enumerate(range(0, len(pcm), step)):
    chunk = pcm[p: p + step]
    final = p + step >= len(pcm)
    if k == LOSE:
        print(f"piece {k:2d}: not sent (--lose)")
        continue
    t = time.time()
    r = post(f"/v1/piece?session={sid}&seg=s0&t0={p / align.SR}&final={int(final)}", chunk.tobytes(),
             "application/octet-stream")
    lat.append(time.time() - t)
    if r.get("error"):
        print("piece error:", r)
        break
    tl = r["timeline"]
    print(f"piece {k:2d}: {lat[-1]:5.2f}s, {len(tl['ayahs'])} ayahs")
print(f"latency: first {lat[0]:.1f}s (includes GPU start-up), median {np.median(lat[1:]):.2f}s")

ours = {}
for e in tl["ayahs"]:
    disp = [w for w in re.split(r"\s+", e["arabic"].strip()) if w]
    ours.setdefault(e["ref"], [e["w"][i] for i, w in enumerate(disp) if normalize_arabic(w)])
errs = []
for v in meta["timestamps"]:
    got = ours.get(v["verse_key"])
    for seg in v["segments"]:
        if len(seg) == 3 and got and 1 <= seg[0] <= len(got):
            errs.append(abs(got[seg[0] - 1] - seg[1] / 1000))
errs = np.array(errs)
print(f"words {len(errs)} | within 200 ms {(errs <= .2).mean()*100:.1f}% | within 1 s {(errs <= 1).mean()*100:.1f}%")
again = post("/v1/start", json.dumps({"key": key, "url": "", "duration": len(audio) / align.SR, "install": "test"}).encode(),
             "application/json")
print("saved as finished for the next viewer:", again.get("complete"))
print("ayah sequence exact:", [e["ref"] for e in tl["ayahs"]] == [v["verse_key"] for v in meta["timestamps"]])
