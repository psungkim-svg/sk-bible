#!/usr/bin/env bash
set -e
ln -sfn "$PWD" ~/sk-bible
export GROQ_API_KEY="${GROQ_API_KEY:-$GROQ_KEY}"
mkdir -p ~/_t/pilot ~/_t/pilot2 ~/_t/arch
printf '%s' "${INTO_LAB_HASH2:-$LAB_KEY}" > ~/_t/lab.key
printf '%s' "${GROQ_API_KEY:-$GROQ_KEY}" > ~/_t/groq.key
rm -f ~/_t/pilot2/cache/skip.json
REL=https://github.com/psungkim-svg/sk-bible/releases/download/mp-data
for a in msrc_data msrc_extra uw; do
  [ -s ~/_t/arch/$a.tar.xz ] || curl -sSfL -o ~/_t/arch/$a.tar.xz "$REL/$a.tar.xz"
done
[ -f ~/_t/pilot2/prod/sent.json ] || { curl -sSfL -o /tmp/mp_state.tar.xz "$REL/mp_state.tar.xz" && tar -xJf /tmp/mp_state.tar.xz -C ~/_t; }
cp -f ~/sk-bible/mp/restore.py ~/_t/
cp -rf ~/sk-bible/mp/pilot/* ~/_t/pilot/
cp -rf ~/sk-bible/mp/pilot2/* ~/_t/pilot2/
python3 ~/_t/restore.py

cd ~/_t/pilot2
python3 -u - <<'PY'
import sys, os, json, time
from concurrent.futures import ThreadPoolExecutor
import prod as P

sample_gs = [
  (39, 10, [4, 9, 33, 34]),
  (39, 11, [1, 2, 7, 13]),
  (39, 11, [14, 25, 26]),
  (39, 12, [3, 4, 17, 18]),
  (39, 12, [27, 48, 49]),
  (39, 13, [5, 6, 9, 33]),
  (39, 13, [34, 37, 38, 41]),
  (39, 13, [42, 56]),
  (39, 14, [4]),
  (39, 15, [24, 35, 38]),
]
total_vs = sum(len(vs) for _, _, vs in sample_gs)
print(f"=== 30-CARD SAMPLE TEST START: {len(sample_gs)} groups, {total_vs} verses ===", flush=True)

for b, c, vs in sample_gs:
    for v in vs:
        for suf in ('.json', '.prog.json', '.j1.json', '.j2.json', '.final.json'):
            p = f'{P.P2}/outp/{b}_{c}_{v}{suf}'
            if os.path.exists(p): os.remove(p)

def _w(args):
    idx, (b, c, vs) = args
    models = P.GOOD[idx % len(P.GOOD):] + P.GOOD[:idx % len(P.GOOD)]
    for m in models:
        r = P.write_group(b, c, vs, m)
        if r == 'ok': return (idx, b, c, vs, 'ok')
        if r == 'quota': continue
    return (idx, b, c, vs, 'fail')

with ThreadPoolExecutor(2) as ex:
    for idx, b, c, vs, res in ex.map(_w, enumerate(sample_gs, 1)):
        print(f"  [{idx}/{len(sample_gs)}] Group {b}_{c} {vs} -> {res}", flush=True)

by_chap = {}
for b, c, vs in sample_gs:
    by_chap.setdefault((b, c), []).extend(vs)

print("=== RUNNING J1 (gemma-4-31b-it + BACKUP, effort=low, par=2) ===", flush=True)
for (b, c), vs in by_chap.items():
    P.jrun_j1(b, c, vs, P.LIGHT + P.BACKUP, 24000, chunk=15, par=2, tries=3, effort="low")

print("=== RUNNING J2 (Groq Qwen / GPT-OSS + Qwen Recheck, chunk=22) ===", flush=True)
for (b, c), vs in by_chap.items():
    for _ in range(3):
        if P.jrun(b, c, vs, 'j2', P.SECOND + P.BACKUP, 16000, chunk=22, par=1, tries=3, slp=2):
            break
        time.sleep(5)
    for v in vs:
        if P.ready(b, c, v):
            P.final(b, c, v)

fin = 0
empty_sum = 0; empty_bg = 0; empty_flow = 0; empty_parts = 0
tot_n0 = 0; tot_n1 = 0
sum_cnts = []; bg_cnts = []; flow_cnts = []
cards_push = []

for b, c, vs in sample_gs:
    for v in vs:
        fp = f'{P.P2}/outp/{b}_{c}_{v}.final.json'
        if not os.path.exists(fp):
            print(f"  [MISS] {b}_{c}_{v} not finalized", flush=True)
            continue
        fin += 1
        fc = json.load(open(fp))
        cards_push.append(fc)
        s_cnt = len(fc.get('sum') or [])
        b_cnt = len(fc.get('bg') or [])
        f_cnt = len(fc.get('flow') or [])
        p_cnt = len(fc.get('parts') or [])
        sum_cnts.append(s_cnt); bg_cnts.append(b_cnt); flow_cnts.append(f_cnt)
        if s_cnt == 0: empty_sum += 1
        if b_cnt == 0: empty_bg += 1
        if f_cnt == 0: empty_flow += 1
        if p_cnt == 0: empty_parts += 1
        n0, n1 = fc.get('n', [0, 0])
        tot_n0 += n0; tot_n1 += n1
        print(f"  Card {b}_{c}_{v}: n={n0}/{n1} | sum={s_cnt} bg={b_cnt} flow={f_cnt} parts={p_cnt}", flush=True)

print("\n=== 30-CARD SAMPLE FINAL REPORT (32 finalized cards) ===")
print(f"Total finalized sample cards: {fin}")
if fin > 0:
    print(f"Empty 말씀의 깊은 이해 (sum): {empty_sum}/{fin} ({empty_sum*100/fin:.1f}%) | avg sents: {sum(sum_cnts)/fin:.2f}")
    print(f"Empty 당시 배경 (bg):        {empty_bg}/{fin} ({empty_bg*100/fin:.1f}%) | avg sents: {sum(bg_cnts)/fin:.2f}")
    print(f"Empty 앞뒤 흐름 (flow):      {empty_flow}/{fin} ({empty_flow*100/fin:.1f}%) | avg sents: {sum(flow_cnts)/fin:.2f}")
    print(f"Empty 토막 (parts):          {empty_parts}/{fin} ({empty_parts*100/fin:.1f}%)")
    print(f"Average surviving sentences n[0]/n[1]: {tot_n0/fin:.1f} / {tot_n1/fin:.1f} ({tot_n0*100/max(1,tot_n1):.1f}%)")
    if empty_sum/fin <= 0.20 and empty_bg/fin <= 0.20 and empty_flow/fin <= 0.20:
        print("SAMPLE TARGET MET (all 3 sections <= 20% empty)! Uploading 32 repaired p1 cards to server...")
        P.push(cards_push)
PY
