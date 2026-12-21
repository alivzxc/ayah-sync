"""
Speed and accuracy of the on-device recogniser (Tilawa) on a Modal CPU,
through the same code the extension ships (scripts/test-tilawa.mjs).

Run: python -m modal run cloud/bench_tilawa.py
"""
from pathlib import Path

import modal

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / "server/cache"
FILES = ["gt_7_67.mp3", "gt_3_55.mp3", "gt_7_36.mp3", "gt_2_18.mp3", "Youtube__RPZzKZsOSU.webm"]
TRUTH = {"gt_7_67.mp3": "7 67", "gt_3_55.mp3": "3 55", "gt_7_36.mp3": "7 36", "gt_2_18.mp3": "2 18"}
LITE = Path.home() / ".cache/tilawa/tilawa-v3-lite-c16-l256-int8@1/model.onnx"

image = (
    modal.Image.debian_slim(python_version="3.12")
    .apt_install("ffmpeg", "curl", "ca-certificates")
    .run_commands("curl -fsSL https://deb.nodesource.com/setup_22.x | bash -", "apt-get install -y nodejs")
    .run_commands("mkdir -p /app && cd /app && npm init -y >/dev/null && "
                  "npm i --ignore-scripts @tilawa/core@2.5.1 onnxruntime-node@1.31.1")
    .add_local_file(LITE, "/root/.cache/tilawa/tilawa-v3-lite-c16-l256-int8@1/model.onnx")
    .add_local_file(ROOT / "scripts/test-tilawa.mjs", "/app/scripts/test-tilawa.mjs")
    .add_local_dir(ROOT / "src/lib", "/app/src/lib")
    .add_local_dir(ROOT / "src/data", "/app/src/data")
)
for f in FILES:
    image = image.add_local_file(CACHE / f, f"/audio/{f}")
app = modal.App("ayah-sync-bench-tilawa", image=image)


@app.function(cpu=2, memory=2048, timeout=1800)
def bench(f: str) -> str:
    import subprocess
    import time
    t = time.time()
    r = subprocess.run(["node", "scripts/test-tilawa.mjs", f"/audio/{f}", *TRUTH.get(f, "").split()],
                       cwd="/app", capture_output=True, text=True, env={"TILAWA_TELEMETRY": "0", "PATH": "/usr/bin:/bin"})
    return (r.stdout.strip().splitlines() or [r.stderr[-300:]])[-1] + f"  [wall {time.time() - t:.0f}s]"


@app.local_entrypoint()
def main():
    for line in bench.map(FILES):
        print("RESULT", line)
