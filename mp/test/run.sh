#!/bin/bash
# 💡 시험 실행 (mp-test 브랜치에서만) — 앱에는 아무것도 올리지 않고, 캐시도 저장하지 않음
set -u
REPO="$GITHUB_WORKSPACE"
mkdir -p ~/_t/pilot ~/_t/pilot2 ~/_t/arch ~/_t/test
cp "$REPO"/mp/pilot/* ~/_t/pilot/; cp "$REPO"/mp/pilot2/* ~/_t/pilot2/; cp "$REPO"/mp/restore.py ~/_t/; cp "$REPO"/mp/test/* ~/_t/test/
[ -e ~/sk-bible ] || ln -s "$REPO" ~/sk-bible
printf '%s' "$LAB_KEY" > ~/_t/lab.key; printf '%s' "$GROQ_KEY" > ~/_t/groq.key
REL="https://github.com/${GITHUB_REPOSITORY}/releases/download/mp-data"
for a in msrc_data uw; do [ -s ~/_t/arch/$a.tar.xz ] || curl -sSfL -o ~/_t/arch/$a.tar.xz "$REL/$a.tar.xz"; done
[ -d ~/_t/pilot2/outp ] || curl -sSfL "$REL/mp_state.tar.xz" | tar -xJ -C ~/_t
python3 ~/_t/restore.py
cd ~/_t/pilot2 && timeout 3300 python3 -u ~/_t/test/test.py 2>&1 | cut -c1-600
