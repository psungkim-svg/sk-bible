#!/bin/bash
# GitHub 서버에서 한 번 실행 (약 50분) — 작업 폴더를 ~/_t 모양으로 만들고 일꾼 3개를 동시에 돌림
set -u
REPO="$GITHUB_WORKSPACE"
if [ -z "${LAB_KEY:-}" ] || [ -z "${GROQ_KEY:-}" ] || [ -z "${OPENROUTER_KEY:-}" ]; then echo "열쇠(Secrets)가 아직 없음 → 이번엔 쉼"; exit 0; fi
mkdir -p ~/_t/pilot ~/_t/pilot2 ~/_t/arch
cp "$REPO"/mp/pilot/* ~/_t/pilot/; cp "$REPO"/mp/pilot2/* ~/_t/pilot2/; cp "$REPO"/mp/restore.py ~/_t/
[ -e ~/sk-bible ] || ln -s "$REPO" ~/sk-bible
printf '%s' "$LAB_KEY" > ~/_t/lab.key; printf '%s' "$GROQ_KEY" > ~/_t/groq.key; printf '%s' "$OPENROUTER_KEY" > ~/_t/openrouter.key
REL="https://github.com/${GITHUB_REPOSITORY}/releases/download/mp-data"
[ -f ~/_t/arch/msrc_extra.tar.xz ] && [ $(wc -c < ~/_t/arch/msrc_extra.tar.xz) -lt 5000000 ] && rm -f ~/_t/arch/msrc_extra.tar.xz
for a in msrc_data msrc_extra uw; do [ -s ~/_t/arch/$a.tar.xz ] || curl -sSfL -o ~/_t/arch/$a.tar.xz "$REL/$a.tar.xz"; done
if [ ! -d ~/_t/pilot2/outp ]; then
  echo "캐시 없음 → 처음 상태(mp_state)를 받음"
  curl -sSfL "$REL/mp_state.tar.xz" | tar -xJ -C ~/_t
fi
python3 ~/_t/restore.py
[ "${GITHUB_EVENT_NAME:-}" = push ] && [ -s "$REPO/mp/kick" ] && MINUTES=$(head -n1 "$REPO/mp/kick" | awk '{print $1}' | tr -dc 0-9)
echo "이번 실행: ${MINUTES:-50}분"
export DEADLINE=$(( $(date +%s) + ${MINUTES:-50} * 60 ))
cd ~/_t/pilot2
if [ ! -f .cache/sample10_v3.json ]; then
python3 -u -c '
import json, os, glob
import prod as P
os.makedirs(".cache", exist_ok=True)
vs_all = P.getlit(39, 25)
gs = [g for g in P.groups_a(39, 25, vs_all) if not all(P.done(39, 25, v) for v in g)][:3]
cards_v3 = []
for g in gs:
    r = P.write_one_group(39, 25, g)
    if r == "ok":
        P.jrun_j1(39, 25, g, P.LIGHT + P.BACKUP, 24000, chunk=15, par=2, tries=2, effort="low")
        for v in g:
            k = f"39_25_{v}"
            if os.path.exists(f"outp/{k}.prog.json"):
                pr = json.load(open(f"outp/{k}.prog.json"))
                sums = [x["t"] for x in pr["res"] if x["sec"] == "요약" and not x["prog"] and (x.get("j1") or {}).get("ok", True)]
                if sums:
                    cards_v3.append({"k": k, "n_sent": len(sums), "n_char": sum(len(t) for t in sums), "sents": sums})
if len(cards_v3) >= 10:
    json.dump(cards_v3[:10], open(".cache/sample10_v3.json", "w"), ensure_ascii=False, indent=1)
print("=== [3]-㈒ 새 기준 표본 10장 말씀의 깊은 이해 문장 수·글자수 ===")
for idx, item in enumerate(cards_v3[:10], 1):
    print(f"  {idx}. {item["k"]}: {item["n_sent"]}문장 / {item["n_char"]}자 (문장별: {[len(t) for t in item["sents"]]})")
    for s_i, stxt in enumerate(item["sents"], 1):
        print(f"     [{s_i}] ({len(stxt)}자) {stxt}")
'
fi
WID=he python3 -u prod.py > run_he.log 2>&1 &
sleep 20; WID=glm GOOD=or:z-ai/glm-5.3:free python3 -u prod.py > run_glm.log 2>&1 &
python3 -u prod.py judge > run_judge.log 2>&1 &
wait
for f in run_he run_glm run_judge; do echo "===== $f"; cut -c1-300 $f.log | tail -60; cat $f.log >> ${f#run_}_all.log; done
tail -c 300000 he_all.log > t && mv t he_all.log; tail -c 300000 glm_all.log > t && mv t glm_all.log; tail -c 300000 judge_all.log > t && mv t judge_all.log
python3 -u - <<'PY'
import json, os, glob, re
sent = set(json.load(open('prod/sent.json'))) if os.path.exists('prod/sent.json') else set()
levels = json.load(open('levels.json')) if os.path.exists('levels.json') else {}
a_total = sum(1 for v in levels.values() if v == 'A') or 3264
a_done = sum(1 for k in sent if levels.get(k) == 'A')
jlog = open('run_judge.log', errors='ignore').read() if os.path.exists('run_judge.log') else ''
j2_ok = sum(1 for ln in jlog.splitlines() if re.search(r'^\s*j2\s+\S+', ln))
j2_exh = json.load(open('.cache/j2_exhausted_day.json')) if os.path.exists('.cache/j2_exhausted_day.json') else {}
print(f"올라간 절: {len(sent)}")
print(f"[보고1] 오늘 올라간 절 수 (sent.json 기준): {len(sent)} (완료된 A 절: {a_done})")
print(f"[보고2] 이번 실행 j2 검사 성공 건수: {j2_ok}")
print(f"[보고3] j2 한도 소진 여부와 시각: {'소진 (' + j2_exh.get('ts','') + ')' if j2_exh else '미소진'}")
print(f"[보고4] 남은 A 절 수 (3,264 - 완료된 A 절): {a_total - a_done} ({a_total} - {a_done})")
PY
