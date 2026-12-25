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
import json, os, time
import prod as P

p1_gs = P.defect_groups('p1')
sample_gs = []
tot_v = 0
for b, c, vs in p1_gs:
    sample_gs.append((b, c, vs))
    tot_v += len(vs)
    if tot_v >= 32: break

print(f"=== 30-CARD SAMPLE TEST START: {len(sample_gs)} groups, {tot_v} verses ===", flush=True)
written_vs = []
for idx, (b, c, vs) in enumerate(sample_gs, 1):
    print(f"[{idx}/{len(sample_gs)}] Writing group {b}_{c} {vs}...", flush=True)
    r = P.rewrite_defect_group(b, c, vs)
    print(f"  -> write result: {r}", flush=True)
    for v in vs:
        if os.path.exists(f'{P.P2}/outp/{b}_{c}_{v}.prog.json'):
            written_vs.append((b, c, v))

print(f"\n=== RUNNING J1 (gemma-4-31b-it) ON {len(written_vs)} VERSES ===", flush=True)
by_bc = {}
for b, c, v in written_vs:
    by_bc.setdefault((b, c), []).append(v)
for (b, c), vs in sorted(by_bc.items()):
    ok1 = P.jrun_j1(b, c, vs, P.LIGHT + P.BACKUP, 24000, chunk=16, par=1, tries=3, effort="high")
    if not ok1:
        ok1 = P.jrun_j1(b, c, vs, P.BACKUP, 24000, chunk=20, tries=2, effort='high')

print(f"\n=== RUNNING J2 (Groq Qwen / GPT-OSS + Qwen Recheck, chunk=22) ON {len(written_vs)} VERSES ===", flush=True)
P.jrun_j2_multi(written_vs)

cards = []
for b, c, v in written_vs:
    if P.finalize_verse_if_ready(b, c, v):
        k = f'{b}_{c}_{v}'
        cards.append((k, P.load(f'{P.P2}/prod/{k}.json')))

print(f"\n=== 30-CARD SAMPLE FINAL REPORT ({len(cards)} finalized cards) ===", flush=True)
n_cards = max(1, len(cards))
empty_sum = sum(1 for _, c in cards if not c.get('sum'))
empty_bg = sum(1 for _, c in cards if not c.get('bg'))
empty_flow = sum(1 for _, c in cards if not c.get('flow'))
empty_parts = sum(1 for _, c in cards if not c.get('parts'))
avg_sum = sum(len(c.get('sum') or []) for _, c in cards) / n_cards
avg_bg = sum(len(c.get('bg') or []) for _, c in cards) / n_cards
avg_flow = sum(len(c.get('flow') or []) for _, c in cards) / n_cards
avg_n0 = sum((c.get('n') or [0,0])[0] for _, c in cards) / n_cards
avg_n1 = sum((c.get('n') or [0,0])[1] for _, c in cards) / n_cards

print(f"Total finalized sample cards: {len(cards)}", flush=True)
print(f"Empty 말씀의 깊은 이해 (sum): {empty_sum}/{len(cards)} ({100*empty_sum/n_cards:.1f}%) | avg sents: {avg_sum:.2f}", flush=True)
print(f"Empty 당시 배경 (bg):        {empty_bg}/{len(cards)} ({100*empty_bg/n_cards:.1f}%) | avg sents: {avg_bg:.2f}", flush=True)
print(f"Empty 앞뒤 흐름 (flow):      {empty_flow}/{len(cards)} ({100*empty_flow/n_cards:.1f}%) | avg sents: {avg_flow:.2f}", flush=True)
print(f"Empty 토막 (parts):          {empty_parts}/{len(cards)} ({100*empty_parts/n_cards:.1f}%)", flush=True)
print(f"Average surviving sentences n[0]/n[1]: {avg_n0:.1f} / {avg_n1:.1f} ({100*avg_n0/max(1,avg_n1):.1f}%)", flush=True)

if len(cards) >= 25 and (empty_sum/n_cards <= 0.20) and (empty_bg/n_cards <= 0.20) and (empty_flow/n_cards <= 0.20):
    print("SAMPLE TARGET ACHIEVED (all 3 sections <= 20% empty)! Uploading rewritten p1 cards...", flush=True)
    P.upload(0, 0)
PY
