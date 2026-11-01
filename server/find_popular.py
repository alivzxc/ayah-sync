"""
Build a pre-sync list: the most-viewed recitation videos for well-known
reciters, found with YouTube search (run at home; the server is blocked).

Usage:  python find_popular.py [per_reciter] [out.txt]
Writes presync_lists/popular.txt by default, grouped by reciter, ready for
presync.bat / presync.py.
"""
import sys
from pathlib import Path

import yt_dlp

PER = int(sys.argv[1]) if len(sys.argv) > 1 else 12
OUT = Path(sys.argv[2]) if len(sys.argv) > 2 else Path(__file__).resolve().parent / "presync_lists" / "popular.txt"

RECITERS = [
    "Yasser Al-Dosari", "Mishary Rashid Alafasy", "Abdul Rahman Al-Sudais", "Maher Al-Muaiqly",
    "Saud Al-Shuraim", "Saad Al-Ghamdi", "Abdul Basit Abdul Samad", "Mahmoud Khalil Al-Husary",
    "Mohamed Siddiq Al-Minshawi", "Ahmed Al-Ajmi", "Nasser Al-Qatami", "Islam Sobhi",
    "Abdullah Al-Juhany", "Bandar Baleela", "Idris Abkar", "Hazza Al-Balushi", "Raad Al-Kurdi",
    "Muhammad Al-Luhaidan", "Abu Bakr Al-Shatri", "Fares Abbad", "Hani Ar-Rifai",
    "Muhammad Ayyub", "Omar Hisham Al-Arabi", "Salman Al-Utaybi", "Ali Jaber",
    "Abdulrahman Al-Ossi", "Sherif Mostafa", "Muhammad Al-Kurdi", "Ahmad Al-Nufais",
    "Abdullah Al-Mousa",
]
MIN_S, MAX_S = 120, 90 * 60          # skip shorts and very long streams
SKIP_WORDS = ("lecture", "khutbah", "khutba", "bayan", "nasheed", "reaction", "story", "podcast", "live", "#shorts")


def search(q, n):
    opts = {"quiet": True, "no_warnings": True, "extract_flat": True, "skip_download": True}
    with yt_dlp.YoutubeDL(opts) as y:
        # YouTube's own search with "sort by view count" (sp=CAM%3D)
        info = y.extract_info(f"https://www.youtube.com/results?search_query={q}&sp=CAM%253D", download=False)
    return (info.get("entries") or [])[: n * 4]


def main():
    lines, seen = [], set()
    for r in RECITERS:
        got = []
        for e in search(f"{r} quran recitation".replace(" ", "+"), PER):
            vid, title, dur = e.get("id"), (e.get("title") or ""), e.get("duration") or 0
            if not vid or vid in seen or len(vid) != 11:
                continue
            if not (MIN_S <= dur <= MAX_S) or any(w in title.lower() for w in SKIP_WORDS):
                continue
            seen.add(vid)
            got.append((e.get("view_count") or 0, vid, title, dur))
            if len(got) >= PER:
                break
        print(f"{r}: {len(got)}", flush=True)
        lines.append(f"\n# {r}")
        for views, vid, title, dur in got:
            lines.append(f"https://www.youtube.com/watch?v={vid}  # {views:,} views, {dur // 60}m, {title[:80]}")
    OUT.parent.mkdir(exist_ok=True)
    OUT.write_text("# Most-viewed recitations per reciter (find_popular.py). Lines starting with # are ignored.\n"
                   + "\n".join(lines) + "\n", "utf-8")
    print(f"\n{len(seen)} videos -> {OUT}")


if __name__ == "__main__":
    main()
