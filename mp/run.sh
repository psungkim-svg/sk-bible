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
python3 -u prod.py init_v3
[ -f prod/sent.json ] && cp -f prod/sent.json /tmp/sent_start.json || echo "[]" > /tmp/sent_start.json
WID=he python3 -u prod.py > run_he.log 2>&1 &
if grep -q "$(date -u +%Y-%m-%d)" cache/j2_exhausted_day.json 2>/dev/null; then S1=5; S2=10; else S1=20; S2=60; fi
sleep $S1; WID=glm GOOD=or:z-ai/glm-5.3:free python3 -u prod.py > run_glm.log 2>&1 &
sleep $S2; python3 -u prod.py judge > run_judge.log 2>&1 &
wait
python3 -u prod.py sample10
for f in run_he run_glm run_judge; do echo "===== $f"; cut -c1-300 $f.log | tail -60; cat $f.log >> ${f#run_}_all.log; done
tail -c 300000 he_all.log > t && mv t he_all.log; tail -c 300000 glm_all.log > t && mv t glm_all.log; tail -c 300000 judge_all.log > t && mv t judge_all.log
python3 -u - <<'PY'
import json, os, glob, re, datetime
sent = set(json.load(open('prod/sent.json'))) if os.path.exists('prod/sent.json') else set()
sent_start = set(json.load(open('/tmp/sent_start.json'))) if os.path.exists('/tmp/sent_start.json') else set(sent)
sent_inc = len(sent) - len(sent_start)
levels = json.load(open('levels.json')) if os.path.exists('levels.json') else {}
a_total = sum(1 for v in levels.values() if v == 'A') or 3264
a_done = sum(1 for k in sent if levels.get(k) == 'A')
hlog = open('run_he.log', errors='ignore').read() if os.path.exists('run_he.log') else ''
glog = open('run_glm.log', errors='ignore').read() if os.path.exists('run_glm.log') else ''
jlog = open('run_judge.log', errors='ignore').read() if os.path.exists('run_judge.log') else ''
today_utc = datetime.datetime.now(datetime.UTC).replace(tzinfo=None).strftime('%Y-%m-%d')
sk = json.load(open('cache/skip.json')) if os.path.exists('cache/skip.json') else {}
sk_ts = json.load(open('cache/skip_ts.json')) if os.path.exists('cache/skip_ts.json') else {}
j2_exh = json.load(open('cache/j2_exhausted_day.json')) if os.path.exists('cache/j2_exhausted_day.json') else {}
def fmt_m(m):
    if sk.get(m) == today_utc:
        ts = (sk_ts.get(m) or {}).get('ts') if isinstance(sk_ts.get(m), dict) and (sk_ts.get(m) or {}).get('day') == today_utc else (j2_exh.get('ts') or f'{today_utc} UTC')
        return f'소진 ({ts})'
    return '미소진'
new_std_cnt = 0
zero_sum_cnt = 0
for fn in os.listdir('prod') if os.path.isdir('prod') else []:
    if not fn.endswith('.json') or fn.endswith('.bak.json') or fn.count('_') != 2: continue
    try:
        cd = json.load(open(f'prod/{fn}'))
        sums = cd.get('sum') or []
        sch = sum(len((x.get('t') or '').strip()) for x in sums if isinstance(x, dict))
        if len(sums) == 0: zero_sum_cnt += 1
        if len(sums) >= 3 and sch >= 300: new_std_cnt += 1
    except Exception: pass
q_cnt = 0
for f in glob.glob('outp/*.json'):
    if f.endswith('.prog.json'): continue
    k = os.path.basename(f)[:-5]
    if not os.path.exists(f'prod/{k}.json') and k not in sent: q_cnt += 1
wait_loops = sum(1 for ln in (hlog + '\n' + glog).splitlines() if '잠시 멈춤(60s)' in ln or '30초 대기' in ln)
print(f"올라간 절: {len(sent)}")
print(f"[보고1] 오늘 올라간 절 수 (sent.json 기준): {len(sent)} (완료된 A 절: {a_done})")
print(f"[보고2] 이번 실행에 새로 확정된 절 수 (sent 증분): {sent_inc} ({len(sent_start)} → {len(sent)})")
print(f"[보고3] j2 모델별 한도 소진: qwen={fmt_m('groq:qwen/qwen3.8-27b')} | gpt-oss={fmt_m('groq:openai/gpt-oss-120b')}")
print(f"[보고4] 남은 A 절 수 (3,264 - 완료된 A 절): {a_total - a_done} ({a_total} - {a_done})")
print(f"[확인] 새 기준 카드 수(sum 3문장 이상·300자 이상): {new_std_cnt}절 | sum 0문장 카드 수: {zero_sum_cnt}절 | 현재 검사 대기열 절 수: {q_cnt}절")
print(f"[검증] 대기 루프 횟수: {wait_loops}")
PY
