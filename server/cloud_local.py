"""
A stand-in for the cloud helper (cloud/app.py) that runs on this computer, for
testing the extension's streaming sync without deploying.

Same /v1 endpoints, state kept in memory, no download attempt (as if YouTube
blocked it). Build the extension against it with:

    set VITE_CLOUD_URL=http://127.0.0.1:8791 && npm run build

Run: python cloud_local.py
"""
import json
import threading
import time
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

import numpy as np

import engine
import stream

PORT = 8791
lock = threading.Lock()
sessions = {}       # sid -> {key, duration, segs: {seg_id: seg}, audio: {seg_id: np.ndarray}}
saved = {}          # key -> {seg name: ayahs}
log = []


class H(BaseHTTPRequestHandler):
    def _send(self, code, obj):
        body = json.dumps(obj, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *a):
        pass

    def do_GET(self):
        u = urlsplit(self.path)
        if u.path == "/v1/health":
            return self._send(200, {"ok": True, "model": engine.MODEL_ID, "device": "cloud"})
        if u.path == "/v1/log":
            return self._send(200, log[-200:])
        self._send(404, {"error": "not found"})

    def do_POST(self):
        u = urlsplit(self.path)
        n = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(n)
        if u.path == "/v1/start":
            b = json.loads(raw or b"{}")
            sid = uuid.uuid4().hex
            sessions[sid] = {"key": b["key"], "duration": b.get("duration"), "segs": {}, "audio": {}}
            have = saved.get(b["key"])
            tl = stream.merge(list(have.values()), b.get("duration")) if have else None
            log.append({"t": time.time(), "start": b["key"], "duration": b.get("duration")})
            return self._send(200, {"session": sid, "timeline": tl, "complete": False})
        if u.path == "/v1/piece":
            q = {k: v[0] for k, v in parse_qs(u.query).items()}
            st = sessions.get(q.get("session"))
            if st is None:
                return self._send(404, {"error": "This sync session expired. Press Sync again."})
            seg_id, t0, final = q["seg"], float(q["t0"]), q.get("final") == "1"
            pcm = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32767
            t = time.time()
            with lock:
                seg = st["segs"].get(seg_id)
                if seg is None:
                    seg = st["segs"][seg_id] = stream.new_segment(t0)
                    st["audio"][seg_id] = np.zeros(0, np.float32)
                else:
                    gap = t0 - (seg["t0"] + seg["n"] / stream.SR)
                    log.append({"seg": seg_id, "gap_s": round(gap, 3)})
                a = np.concatenate([st["audio"][seg_id], pcm])
                stream.add_piece(seg, a, engine.asr, engine.matcher, ctc, engine.MULTILINGUAL, final=final)
                # keep only what the next piece needs
                drop = seg["audio_from"] - (seg["n"] - len(a))
                st["audio"][seg_id] = a[max(0, drop):]
                saved.setdefault(st["key"], {})[f"{q['session']}/{seg_id}"] = seg["ayahs"]
                tl = stream.merge(list(saved[st["key"]].values()), st["duration"])
            log.append({"piece": seg_id, "t0": t0, "secs": round(len(pcm) / stream.SR, 2), "final": final,
                        "took": round(time.time() - t, 2), "ayahs": len(tl["ayahs"])})
            return self._send(200, {"timeline": tl, "complete": False})
        self._send(404, {"error": "not found"})


if __name__ == "__main__":
    engine.load()
    ctc = engine.ctc()
    print(f"cloud stand-in on http://127.0.0.1:{PORT}")
    ThreadingHTTPServer(("127.0.0.1", PORT), H).serve_forever()
