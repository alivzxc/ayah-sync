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

WINDOW_S = 90.0      # audio re-aligned on every piece
SETTLE_S = 8.0       # ayahs starting this far into the window are taken from the new pass
MAX_PAD_S = 120.0    # longest run of lost audio replaced with silence
HOLE_S = 4.0         # a whole viewing may miss this much at any one spot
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

    # 3. splice onto what earlier windows settled. A new pass may *correct*
    #    an ayah (a different one heard at the same moment wins), but an ayah
    #    an earlier pass found is never simply dropped because this pass
    #    missed it -- re-aligning a growing window is not perfectly stable.
    settle = shift + SETTLE_S if w0 > 0 else -1.0
    old = [e for e in seg["ayahs"] if e["t0"] < settle]
    new = [e for e in fresh if e["t0"] >= settle]

    def overlap(a, b):
        return min(a["t1"], b["t1"]) - max(a["t0"], b["t0"]) > 0.3

    survivors = [e for e in seg["ayahs"] if e["t0"] >= settle and not any(overlap(e, n) for n in new)]
    tail = sorted(new + survivors, key=lambda e: e["t0"])
    merged = []
    for e in old + tail:
        if merged and e["ref"] == merged[-1]["ref"] and e["t0"] - merged[-1]["t1"] < 2:
            continue                                  # the same ayah from both passes
        if merged and merged[-1]["t1"] > e["t0"]:
            merged[-1] = {**merged[-1], "t1": e["t0"]}
        merged.append(e)
    seg["ayahs"] = merged
    seg["audio_from"] = min(w0, seg["cut"])     # later windows never start earlier
    return seg["ayahs"]


def place(seg: dict, t0: float, pcm: bytes):
    """Fit an int16 piece starting at video time t0 onto the end of `seg`.
    A piece lost on the way is replaced with silence, so later ayahs keep their
    times; audio the segment already has (a piece sent twice) is cut off.
    Returns (pcm to append, the [start, end] video time really heard or None)."""
    have = seg["t0"] + seg["n"] / SR
    gap = round((t0 - have) * SR)
    heard = pcm
    if gap < -0.05 * SR:
        heard = pcm[-gap * 2:]
        gap = 0
    elif gap <= 0.05 * SR:
        gap = 0
    if not heard:
        return b"", None
    gap = min(gap, int(MAX_PAD_S * SR))
    start = have + gap / SR
    return bytes(gap * 2) + heard, [start, start + len(heard) / 2 / SR]


def heard_all(spans, duration) -> bool:
    """Did this viewing hear the whole video? (Pauses may lose a moment.)"""
    if not duration or not spans:
        return False
    at = 0.0
    for a, b in sorted(spans):
        if a - at > HOLE_S:
            return False
        at = max(at, b)
    return duration - at <= HOLE_S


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
    and different viewers cover different parts) into one timeline. The most
    complete segment is trusted first; others only fill the gaps it leaves."""
    out = []
    for seg in sorted(segments, key=len, reverse=True):
        for e in seg:
            if not any(min(e["t1"], o["t1"]) - max(e["t0"], o["t0"]) > 0.3 for o in out):
                out.append(e)
    out.sort(key=lambda e: e["t0"])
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


def predict(ayahs, matcher, count=2):
    """Guess the ayahs that come after the last one heard, timed at the
    reciter's recent pace, so the card can keep going while the server is
    still catching up. Marked "predicted"; the next real result replaces them.
    Stops at the end of a surah (what comes next there is anyone's guess)."""
    import re as _re
    if not ayahs:
        return []
    recent = [a for a in ayahs[-6:] if len(a["w"]) >= 3]
    per_word = sorted((a["t1"] - a["t0"]) / len(a["w"]) for a in recent)
    pace = per_word[len(per_word) // 2] if per_word else 0.7
    gaps = sorted(b["t0"] - a["t1"] for a, b in zip(ayahs[-6:], ayahs[-5:]) if 0 <= b["t0"] - a["t1"] < 6)
    gap = gaps[len(gaps) // 2] if gaps else 0.8
    out, last = [], ayahs[-1]
    for _ in range(count):
        surah, n = (int(x) for x in last["ref"].split(":"))
        ref = f"{surah}:{n + 1}"
        if ref not in matcher.arabic:
            break
        words = [w for w in _re.split(r"\s+", matcher.arabic[ref].strip()) if w]
        t0 = last["t1"] + gap
        e = {**matcher._ayah(ref), "t0": round(t0, 2), "t1": round(t0 + pace * len(words), 2),
             "w": [round(t0 + pace * i, 2) for i in range(len(words))], "predicted": True}
        out.append(e)
        last = e
    return out
