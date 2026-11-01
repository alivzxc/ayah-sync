"""
Pre-sync popular videos from this computer and add them to the Ayah Sync
server's library, so anyone who opens them gets the whole video synced
instantly (no listening, no cloud GPU time).

Why here and not on the server: YouTube blocks downloads from cloud servers
but not from home connections.

Usage (from the server folder, or double-click presync.bat):
    python presync.py <youtube links, playlist links, or a .txt file of links> [...]
    python presync.py --force <link>        re-sync even if the server has it

Each video: update check -> skip if the server already has it -> download
(yt-dlp) -> whole-video sync on this GPU -> upload. Needs server/.presync_token.
"""
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
FAILED = HERE / "presync_lists" / ".failed"     # video ids that crashed once already
DONE = HERE / "presync_lists" / ".done"         # video ids uploaded from this computer
SERVER = "https://alivzxc--ayah-sync-api.us-east.modal.run"
YT_ID = re.compile(r"(?:[?&]v=|youtu\.be/|/shorts/|/embed/|/live/)([A-Za-z0-9_-]{11})")


def say(*a):
    print(*a, flush=True)


def update_ytdlp():
    """YouTube changes often; an out-of-date yt-dlp is the usual cause of failures."""
    say("Checking yt-dlp is up to date…")
    subprocess.run([sys.executable, "-m", "pip", "install", "-q", "-U", "yt-dlp[default]"], check=False)
    import yt_dlp
    say(f"  yt-dlp {yt_dlp.version.__version__}")


def expand(args):
    """Links, playlist links and .txt files -> unique YouTube video ids, in order."""
    import yt_dlp
    ids = []
    for a in args:
        p = Path(a)
        if p.suffix == ".txt" and p.exists():
            ids += expand([l.strip() for l in p.read_text("utf-8").splitlines() if l.strip() and not l.startswith("#")])
            continue
        if "list=" in a and "v=" not in a or "/playlist" in a:
            with yt_dlp.YoutubeDL({"quiet": True, "extract_flat": True, "no_warnings": True}) as y:
                info = y.extract_info(a, download=False)
            got = [e["id"] for e in info.get("entries") or [] if e and e.get("id")]
            say(f"Playlist '{info.get('title', a)}': {len(got)} videos")
            ids += got
            continue
        m = YT_ID.search(a) or re.fullmatch(r"([A-Za-z0-9_-]{11})", a)
        if m:
            ids.append(m.group(1))
        else:
            say(f"  ? not a YouTube link: {a}")
    seen, out = set(), []
    for i in ids:
        if i not in seen:
            seen.add(i)
            out.append(i)
    return out


def on_server(vid):
    with urllib.request.urlopen(f"{SERVER}/v1/timeline?key=yt:{vid}", timeout=60) as r:
        return json.loads(r.read()).get("complete", False)


def upload(vid, tl, token):
    body = json.dumps({"key": f"yt:{vid}", "timeline": tl}, ensure_ascii=False).encode()
    req = urllib.request.Request(f"{SERVER}/v1/upload", data=body, method="POST", headers={
        "Content-Type": "application/json", "Authorization": f"Bearer {token}"})
    with urllib.request.urlopen(req, timeout=120) as r:
        return json.loads(r.read())


def main():
    args = sys.argv[1:]
    force = "--force" in args
    args = [a for a in args if a not in ("--force", "--check-server")]
    if not args:
        say(__doc__)
        return
    token_file = HERE / ".presync_token"
    if not token_file.exists():
        say("Missing server/.presync_token (the upload key). Ask Claude to set it up.")
        return
    token = token_file.read_text().strip()

    update_ytdlp()
    ids = expand(args)
    say(f"\n{len(ids)} video(s) to check.\n")

    import engine
    import align
    loaded = False
    done = skipped = failed = 0
    for n, vid in enumerate(ids, 1):
        tag = f"[{n}/{len(ids)}] {vid}"
        try:
            if FAILED.exists() and FAILED.read_text().split().count(vid) >= 2:
                say(f"{tag}: crashed twice before, skipping")
                failed += 1
                continue
            if not force and DONE.exists() and vid in DONE.read_text().split():
                skipped += 1
                continue
            # (Asking the server costs about a minute per video because it reloads
            # its library, so the local .done list is the skip check; only the
            # server could have it otherwise via another computer, which is rare.)
            if not force and "--check-server" in sys.argv and on_server(vid):
                say(f"{tag}: already in the library, skipping")
                skipped += 1
                continue
            if not loaded:
                engine.load()
                ctc = engine.ctc()
                loaded = True
            t = time.time()
            tl = align.align_url(engine.asr, engine.matcher, ctc, f"https://www.youtube.com/watch?v={vid}",
                                 engine.MULTILINGUAL, force=force)
            if not tl.get("ayahs"):
                say(f"{tag}: no Quran recitation recognised, not uploaded")
                failed += 1
                continue
            r = upload(vid, tl, token)
            DONE.parent.mkdir(exist_ok=True)
            with DONE.open("a") as f:
                f.write(vid + " ")
            passages = ", ".join(f"{p['from']}–{p['to']}" for p in tl.get("passages", []))
            say(f"{tag}: synced {r['ayahs']} ayahs ({passages}) in {time.time() - t:.0f}s, uploaded ✓")
            done += 1
        except urllib.error.HTTPError as e:
            say(f"{tag}: server said {e.code} {e.read()[:200]!r}")
            failed += 1
        except Exception as e:
            msg = str(e).splitlines()[-1][:200] if str(e) else type(e).__name__
            say(f"{tag}: failed: {msg}")
            failed += 1
            if "CUDA" in str(e) or "device-side" in str(e):
                # A CUDA error leaves the GPU unusable for this process: note the
                # video (a second crash skips it) and start over; finished videos
                # are skipped because the server already has them.
                FAILED.parent.mkdir(exist_ok=True)
                with FAILED.open("a") as f:
                    f.write(vid + "\n")
                say("Graphics card error: restarting and carrying on…\n")
                os.execv(sys.executable, [sys.executable, "-u", *sys.argv])
    say(f"\nDone: {done} added, {skipped} already there, {failed} failed.")


if __name__ == "__main__":
    main()
