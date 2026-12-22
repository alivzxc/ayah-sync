#!/bin/bash
D=C:/dev/quran-live-translate/brand/mark; U=/c/dev/quran-live-translate/brand/mark/$2; rm -f "$U"
"/c/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" --headless=new --disable-gpu --no-first-run --default-background-color=00000000 --user-data-dir="C:/dev/.edge-shot" --hide-scrollbars --window-size=$3,$4 --virtual-time-budget=2500 --screenshot="$D/$2" "${1/#@/file:///$D/}" >/dev/null 2>&1
for i in $(seq 20); do [ -f "$U" ] && break; sleep .5; done
