"""
Streaming sync: build a video's timeline from audio pieces that arrive while it
plays, for when the server can't download the video itself (YouTube blocks
cloud servers).

The browser sends the audio it is playing in ~15 s pieces, each tagged with the
video time of its first sample. Pieces that follow on from each other form a
*segment* (a seek or pause starts a new one). For every new piece we

  1. transcribe the audio not yet committed to text (the last piece may have
     cut a word, so the newest Whisper chunk is redone next time),
  2. re-run the whole-video aligner (align.build_timeline) over a trailing
     window of the segment, and
  3. splice the window's ayahs onto what earlier windows already settled.

Re-using the whole-video aligner keeps one alignment algorithm for both modes.
The state is a plain dict, so the caller can keep it anywhere (memory locally,
a Modal Dict in the cloud) and keep the audio wherever it likes.
"""
import numpy as np

import align
from align import SR, split_at_silence, transcribe_chunks, build_timeline

WINDOW_S = 150.0     # audio re-aligned on every piece
SETTLE_S = 8.0       # ayahs starting this far into the window are taken from the new pass
MAX_TAIL_S = 60.0    # never transcribe more than this much uncommitted audio at once


def new_segment(t0: float) -> dict:
    """t0: video time (s) of the segment's first sample."""
    return {"t0": float(t0), "n": 0, "cut": 0, "chunks": [], "ayahs": []}


def add_piece(seg: dict, audio_all: np.ndarray, asr, matcher, ctc, multilingual=True, final=False):
    """Update `seg` now that its audio has grown. `audio_all` is the segment's
    audio (float32, 16 kHz) from sample seg["audio_from"] to now; afterwards
    seg["audio_from"] says how much of it the next call still needs.
    Returns the segment's ayahs, in video time."""
    base = seg.get("audio_from", 0)              # sample index of audio_all[0] within the segment
    seg["n"] = base + len(audio_all)
    cut = seg["cut"]

    # 1. transcribe what isn't committed yet
    tail = audio_all[cut - base:]
    if len(tail) > MAX_TAIL_S * SR:                # fell behind: commit the oldest part unheard
        skip = len(tail) - int(MAX_TAIL_S * SR)
        seg["chunks"].append({"s": cut, "e": cut + skip, "text": ""})
        cut += skip
        tail = tail[skip:]
    provisional = []
    if len(tail) >= SR * 0.5:
        heard = transcribe_chunks(asr, tail, multilingual)
        for ch in heard:
            provisional.append({"s": ch["s"] + cut, "e": ch["e"] + cut, "text": ch["text"]})
        # Every chunk but the newest ended in a quiet spot, so it is final.
        keep = provisional if final else provisional[:-1]
        if keep:
            seg["chunks"].extend(keep)
            seg["cut"] = keep[-1]["e"]
            provisional = provisional[len(keep):]

    # 2. re-align the trailing window
    w0 = window_start(seg)
    chunks = [c for c in seg["chunks"] if c["s"] >= w0] + provisional
    if not chunks:
        return seg["ayahs"]
    win_audio = audio_all[w0 - base:]
    rebased = [{"s": c["s"] - w0, "e": c["e"] - w0, "text": c["text"]} for c in chunks]
    tl = build_timeline(matcher, rebased, win_audio, ctc)
    shift = seg["t0"] + w0 / SR
    fresh = []
    for e in tl["ayahs"]:
        e = dict(e)
        e["t0"] = round(e["t0"] + shift, 2)
        e["t1"] = round(e["t1"] + shift, 2)
        e["w"] = [round(x + shift, 2) for x in e["w"]]
        fresh.append(e)

    # 3. splice onto what earlier windows settled
    settle = shift + SETTLE_S if w0 > 0 else -1.0
    old = [e for e in seg["ayahs"] if e["t0"] < settle]
    new = [e for e in fresh if e["t0"] >= settle]
    if old and new and new[0]["ref"] == old[-1]["ref"]:
        new = new[1:]
    if old and new and old[-1]["t1"] > new[0]["t0"]:
        old[-1] = {**old[-1], "t1": new[0]["t0"]}
    seg["ayahs"] = old + new
    seg["audio_from"] = min(w0, seg["cut"])     # later windows never start earlier
    return seg["ayahs"]


def window_start(seg: dict) -> int:
    """First sample of the alignment window: the start of the earliest committed
    chunk inside the last WINDOW_S seconds (chunk starts are quiet spots)."""
    limit = seg["n"] - WINDOW_S * SR
    for c in seg["chunks"]:
        if c["s"] >= limit:
            return min(c["s"], seg["cut"])
    return seg["cut"]


def merge(segments, duration=None):
    """Combine several segments' ayahs (a seek splits a viewing into segments,
    and different viewers cover different parts) into one timeline."""
    ayahs = sorted((e for s in segments for e in s), key=lambda e: e["t0"])
    out = []
    for e in ayahs:
        if out and e["t0"] < out[-1]["t1"] - 0.3:
            # Overlap: two passes heard the same stretch. Keep the one already
            # placed unless this one is the same ayah heard more fully.
            if e["ref"] == out[-1]["ref"] and (e["t1"] - e["t0"]) > (out[-1]["t1"] - out[-1]["t0"]):
                out[-1] = e
            continue
        out.append(e)
    passages = []
    for e in out:
        if passages and e["t0"] - passages[-1]["t1"] < 3.0:
            p = passages[-1]
            p.update(to=e["ref"], t1=e["t1"], ayahs=p["ayahs"] + 1)
        else:
            passages.append({"from": e["ref"], "to": e["ref"], "t0": e["t0"], "t1": e["t1"], "ayahs": 1})
    tl = {"ayahs": out, "passages": passages, "precise": True}
    if duration:
        tl["duration"] = duration
    return tl
