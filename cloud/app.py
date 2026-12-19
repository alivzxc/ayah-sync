"""
Ayah Sync cloud helper, on Modal (modal.com).

Same pipeline as the local helper in ../server, run on a rented GPU that is
only switched on while a video is being synced.

How a sync works
  1. The extension calls POST /v1/start with the video's key and length.
     - Already synced by anyone?  The saved timeline comes straight back.
     - YouTube video?  We also try to download it (fetch_and_align). YouTube
       blocks most cloud downloads, but when one gets through the whole video
       is synced in one go.
  2. Meanwhile the extension streams the audio it is playing to
     POST /v1/piece in ~15 s pieces (server/stream.py), and gets back the
     timeline so far after each one.
  3. Every result is saved by video key, so the next viewer starts instantly.

Limits that keep the bill bounded (see LIMITS below): a maximum video length,
new syncs per install per day, new syncs per day overall, and at most
MAX_GPUS GPUs at once (extra requests wait in Modal's queue). Set a spending
limit in the Modal dashboard as well.

Deploy:  python -m modal deploy cloud/app.py
"""
import hashlib
import json
import re
import sys
import time
import uuid
from pathlib import Path

import modal

ROOT = Path(__file__).resolve().parent.parent
MODELS = ["openai/whisper-large-v3-turbo", "jonatasgrosman/wav2vec2-large-xlsr-53-arabic"]

MAX_DURATION_S = 90 * 60      # longest video we sync
PER_INSTALL_PER_DAY = 10      # new (never-synced) videos one install may start per day
ALL_PER_DAY = 400             # new videos per day across everyone
MAX_GPUS = 2
PIECE_MAX_S = 30              # largest audio piece accepted in one request

app = modal.App("ayah-sync")
sessions = modal.Dict.from_name("ayah-sync-sessions", create_if_missing=True)
usage = modal.Dict.from_name("ayah-sync-usage", create_if_missing=True)
timelines = modal.Volume.from_name("ayah-sync-timelines", create_if_missing=True)


def _download_models():
    from huggingface_hub import snapshot_download
    for m in MODELS:
        snapshot_download(m)


_deno = ("curl -fsSL https://deno.land/install.sh | sh -s -- -y",)
_path = {"PATH": "/root/.deno/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"}

gpu_image = (
    modal.Image.debian_slim(python_version="3.12")
    .apt_install("ffmpeg")
    .pip_install("torch==2.6.0", "transformers==4.57.6", "numpy<2.3", "huggingface_hub")
    .env({"HF_HOME": "/models"})
    .run_function(_download_models)
    .add_local_file(ROOT / "server/align.py", "/root/server/align.py")
    .add_local_file(ROOT / "server/stream.py", "/root/server/stream.py")
    .add_local_file(ROOT / "server/ctc_align.py", "/root/server/ctc_align.py")
    .add_local_file(ROOT / "server/quran_matcher.py", "/root/server/quran_matcher.py")
    .add_local_file(ROOT / "server/engine.py", "/root/server/engine.py")
    .add_local_dir(ROOT / "src/data", "/root/src/data")
)
fetch_image = (
    modal.Image.debian_slim(python_version="3.12")
    .apt_install("ffmpeg", "curl", "unzip")
    .run_commands(*_deno)
    .env(_path)
    .pip_install("yt-dlp[default]")
)
web_image = modal.Image.debian_slim(python_version="3.12").pip_install("fastapi[standard]")


# ------------------------------------------------------------------ storage
def _file(key: str) -> str:
    yt = re.fullmatch(r"yt:([A-Za-z0-9_-]{11})", key)
    name = f"yt_{yt.group(1)}" if yt else "u_" + hashlib.sha1(key.encode()).hexdigest()[:20]
    return f"/tl/{name}.json"


def _read(key: str, reload: bool = True) -> dict:
    if reload:
        try:
            timelines.reload()
        except Exception:
            pass
    try:
        return json.loads(Path(_file(key)).read_text("utf-8"))
    except Exception:
        return {"complete": False, "segments": {}}


def _write(key: str, doc: dict):
    p = Path(_file(key))
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(doc, ensure_ascii=False), "utf-8")
    timelines.commit()


def _timeline(doc: dict, duration=None):
    import stream
    if doc.get("complete"):
        return doc["timeline"]
    return stream.merge(list(doc.get("segments", {}).values()), duration)


# ---------------------------------------------------------------------- GPU
@app.cls(gpu="L4", image=gpu_image, volumes={"/tl": timelines}, scaledown_window=90,
         max_containers=MAX_GPUS, timeout=900)
class Syncer:
    @modal.enter()
    def load(self):
        sys.path.insert(0, "/root/server")
        import engine
        engine.load()
        self.engine = engine
        self.ctc = engine.ctc()

    @modal.method()
    def piece(self, sid: str, seg_id: str, t0: float, pcm: bytes, final: bool) -> dict:
        """Add one audio piece (16 kHz mono int16) to a viewing session."""
        import numpy as np
        import stream

        st = sessions.get(f"s/{sid}")
        if st is None:
            return {"error": "This sync session expired. Press Sync again."}
        doc = _read(st["key"])
        if doc.get("complete"):
            return {"timeline": doc["timeline"], "complete": True}

        seg = st["segs"].get(seg_id) or {**stream.new_segment(t0), "pieces": []}
        pcm, heard = stream.place(seg, t0, pcm)
        if heard is None:                          # a repeat of audio we already have
            return {"timeline": _timeline(doc, st.get("duration")), "complete": False}
        st.setdefault("heard", []).append(heard)
        start = seg["n"]
        sessions[f"a/{sid}/{seg_id}/{start}"] = pcm
        seg["pieces"].append([start, len(pcm) // 2])
        seg["n"] = start + len(pcm) // 2

        need = seg.get("audio_from", 0)
        parts = [sessions[f"a/{sid}/{seg_id}/{s}"] for s, n in seg["pieces"] if s + n > need]
        first = next(s for s, n in seg["pieces"] if s + n > need)
        audio = np.frombuffer(b"".join(parts), dtype=np.int16).astype(np.float32) / 32767
        audio = audio[need - first:]
        e = self.engine
        stream.add_piece(seg, audio, e.asr, e.matcher, self.ctc, e.MULTILINGUAL, final=final)
        new = np.frombuffer(pcm, dtype=np.int16).astype(np.float32) / 32767
        last = (seg["chunks"][-1]["text"][:40] if seg["chunks"] else "")
        print(f"piece {sid[:8]}/{seg_id} t0={t0:.1f} seg.t0={seg['t0']:.1f} secs={len(new) / 16000:.1f} "
              f"rms={float(np.sqrt((new ** 2).mean())):.3f} final={final} n={seg['n'] / 16000:.1f}s "
              f"cut={seg['cut'] / 16000:.1f}s ayahs={len(seg['ayahs'])} last_text={last!r}")

        # Forget audio no later piece can need.
        keep = []
        for s, n in seg["pieces"]:
            if s + n <= seg["audio_from"]:
                sessions.pop(f"a/{sid}/{seg_id}/{s}", None)
            else:
                keep.append([s, n])
        seg["pieces"] = keep
        st["segs"][seg_id] = seg
        sessions[f"s/{sid}"] = st

        doc = _read(st["key"])                     # another viewer may have written meanwhile
        if doc.get("complete"):
            return {"timeline": doc["timeline"], "complete": True}
        doc.setdefault("segments", {})[f"{sid}/{seg_id}"] = seg["ayahs"]
        doc["updated"] = time.time()
        # One viewing that heard the video start to finish settles it: the next
        # viewers get it at once and cost no GPU time.
        mine = [s["ayahs"] for s in st["segs"].values()]
        if any(mine) and stream.heard_all(st["heard"], st.get("duration")):
            tl = stream.merge(mine, st["duration"])
            tl["key"] = st["key"]
            _write(st["key"], {"complete": True, "timeline": tl, "updated": time.time(), "source": "viewing"})
            return {"timeline": tl, "complete": True}
        _write(st["key"], doc)
        tl = _timeline(doc, st.get("duration"))
        # Keep the card moving while the next pieces are processed: guess the
        # ayahs after what this viewer last heard.
        if seg["ayahs"] and tl["ayahs"] and tl["ayahs"][-1]["ref"] == seg["ayahs"][-1]["ref"]:
            tl["ayahs"] = tl["ayahs"] + stream.predict(tl["ayahs"], e.matcher)
        return {"timeline": tl, "complete": False}

    @modal.method()
    def whole(self, key: str, audio: bytes, duration: float) -> bool:
        """Sync a whole downloaded video in one go."""
        import tempfile
        import align
        e = self.engine
        with tempfile.NamedTemporaryFile(suffix=".media") as f:
            f.write(audio)
            f.flush()
            samples = align.load_audio(f.name)
        chunks = align.transcribe_chunks(e.asr, samples, e.MULTILINGUAL)
        tl = align.build_timeline(e.matcher, chunks, samples, self.ctc)
        tl.update(key=key, duration=round(duration or len(samples) / align.SR, 2))
        _write(key, {"complete": True, "timeline": tl, "updated": time.time()})
        return True


# -------------------------------------------------------------- download try
@app.function(image=fetch_image, timeout=300)
def fetch_and_align(url: str, key: str, duration: float) -> str:
    """Try to download the video (YouTube blocks most cloud servers); on
    success, sync the whole thing at once."""
    import glob
    import subprocess
    r = subprocess.run(["yt-dlp", "-f", "bestaudio/best", "--no-playlist", "-o", "/tmp/a.%(ext)s", url],
                       capture_output=True, text=True)
    files = glob.glob("/tmp/a.*")
    if r.returncode != 0 or not files:
        return "blocked: " + ((r.stderr or "").strip().splitlines() or ["?"])[-1][:160]
    Syncer().whole.remote(key, Path(files[0]).read_bytes(), duration)
    return "synced"


# ---------------------------------------------------------------------- web
@app.function(image=web_image, volumes={"/tl": timelines}, max_containers=3, scaledown_window=300,
              secrets=[modal.Secret.from_name("ayah-sync-admin")])
@modal.concurrent(max_inputs=40)
@modal.asgi_app()
def api():
    from fastapi import FastAPI, Request
    from fastapi.responses import JSONResponse

    web = FastAPI()

    def err(status, msg):
        return JSONResponse({"error": msg}, status_code=status)

    def saved(key):
        doc = _read(key)
        if doc.get("complete"):
            return doc["timeline"], True
        segs = doc.get("segments") or {}
        if not segs:
            return None, False
        # same rule as stream.merge (most complete viewing first), without
        # importing the GPU-side code
        out = []
        for seg in sorted(segs.values(), key=len, reverse=True):
            for e in seg:
                if not any(min(e["t1"], o["t1"]) - max(e["t0"], o["t0"]) > 0.3 for o in out):
                    out.append(e)
        out.sort(key=lambda e: e["t0"])
        return ({"ayahs": out, "passages": [], "precise": True} if out else None), False

    @web.get("/v1/health")
    def health():
        return {"ok": True, "model": MODELS[0], "device": "cloud", "v": 4}

    @web.post("/v1/start")
    async def start(req: Request):
        body = await req.json()
        key = str(body.get("key") or "")[:300]
        url = str(body.get("url") or "")[:500]
        install = re.sub(r"[^A-Za-z0-9-]", "", str(body.get("install") or ""))[:40] or "anon"
        try:
            duration = float(body.get("duration") or 0)
        except ValueError:
            duration = 0
        if not key:
            return err(400, "No video given.")
        timeline, complete = saved(key)
        if complete:
            return {"timeline": timeline, "complete": True}
        if duration > MAX_DURATION_S:
            return err(413, f"Videos longer than {MAX_DURATION_S // 60} minutes can't be synced yet.")
        day = time.strftime("%Y-%m-%d", time.gmtime())
        mine, everyone = usage.get(f"{install}:{day}", 0), usage.get(f"all:{day}", 0)
        if timeline is None:                       # brand-new video: counts towards the limits
            if mine >= PER_INSTALL_PER_DAY:
                return err(429, f"You've synced {PER_INSTALL_PER_DAY} new videos today, the daily limit. "
                                "Videos someone has already synced still work.")
            if everyone >= ALL_PER_DAY:
                return err(429, "Ayah Sync is very busy today. Videos already synced still work; "
                                "new ones can be synced again tomorrow.")
            usage[f"{install}:{day}"] = mine + 1
            usage[f"all:{day}"] = everyone + 1
        sid = uuid.uuid4().hex
        sessions[f"s/{sid}"] = {"key": key, "duration": duration, "segs": {}, "created": time.time(),
                                "samples": 0}
        if key.startswith("yt:") and timeline is None:
            fetch_and_align.spawn(url, key, duration)
        return {"session": sid, "timeline": timeline, "complete": False}

    @web.post("/v1/piece")
    async def piece(req: Request, session: str, seg: str, t0: float, final: int = 0):
        pcm = await req.body()
        if not pcm or len(pcm) > PIECE_MAX_S * 16000 * 2 or len(pcm) % 2:
            return err(400, "Bad audio piece.")
        st = sessions.get(f"s/{session}")
        if st is None:
            return err(404, "This sync session expired. Press Sync again.")
        st["samples"] = st.get("samples", 0) + len(pcm) // 2
        if st["samples"] > (max(st.get("duration") or 0, 60) + 300) * 16000 * 2:
            return err(429, "This session has sent more audio than the video is long.")
        sessions[f"s/{session}"] = st
        out = await Syncer().piece.remote.aio(session, seg[:40], t0, pcm, bool(final))
        if out.get("error"):
            return err(404, out["error"])
        return out

    @web.post("/v1/upload")
    async def upload(req: Request):
        """A whole-video timeline synced elsewhere (server/presync.py on a home
        connection, which YouTube doesn't block). Needs the admin token."""
        import hmac
        import os
        token = req.headers.get("authorization", "").removeprefix("Bearer ").strip()
        if not token or not hmac.compare_digest(token, os.environ.get("ADMIN_TOKEN", "")):
            return err(403, "Not allowed.")
        body = await req.json()
        key, tl = str(body.get("key") or ""), body.get("timeline")
        if not re.fullmatch(r"yt:[A-Za-z0-9_-]{11}", key) or not isinstance(tl, dict) or not tl.get("ayahs"):
            return err(400, "Bad upload.")
        _write(key, {"complete": True, "timeline": tl, "updated": time.time(), "source": "presync"})
        return {"ok": True, "ayahs": len(tl["ayahs"])}

    @web.get("/v1/timeline")
    def get_timeline(key: str):
        timeline, complete = saved(key)
        return {"timeline": timeline, "complete": complete}

    return web
