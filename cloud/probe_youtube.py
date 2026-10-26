"""
Can a Modal container download YouTube audio? (YouTube often blocks cloud IPs.)

Run: python -m modal run cloud/probe_youtube.py
"""
import modal

image = modal.Image.debian_slim(python_version="3.12").apt_install("ffmpeg", "curl", "unzip").run_commands("curl -fsSL https://deno.land/install.sh | sh -s -- -y").env({"PATH": "/root/.deno/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"}).pip_install("yt-dlp[default]", force_build=True)
app = modal.App("ayah-sync-probe", image=image)

VIDEOS = ["jEUu_bfiJHQ", "_RPZzKZsOSU", "Ld996fTwQlw", "5gjAk7dS824", "OPsVDf14ap4", "PMqCZr562VA", "QKGXGqe8SUo", "XN5MK2ihaX8", "aShCeEzSVCc", "osGA5r4fSk4"] * 2


@app.function(timeout=300)
def probe(video_id: str) -> str:
    import subprocess
    import time

    t = time.time()
    ver = subprocess.run(["yt-dlp", "--version"], capture_output=True, text=True).stdout.strip()
    r = subprocess.run(
        ["yt-dlp", "-f", "bestaudio", "-o", "/tmp/a.%(ext)s", "--no-playlist",
         f"https://www.youtube.com/watch?v={video_id}"],
        capture_output=True, text=True,
    )
    tail = (r.stdout + r.stderr).strip().splitlines()[-3:]
    if r.returncode == 0:
        return f"{video_id}: OK in {time.time() - t:.1f}s (yt-dlp {ver})"
    return f"{video_id}: blocked (yt-dlp {ver}) | " + tail[-1][:70]


@app.local_entrypoint()
def main():
    for line in probe.map(VIDEOS):
        print(line)
