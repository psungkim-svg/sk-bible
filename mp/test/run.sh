#!/bin/bash
python3 - << 'PY'
import glob, json, os, tarfile

P2 = os.path.expanduser('~/_t/pilot2')
ARCH = os.path.expanduser('~/_t/arch/mp')

def iter_progs():
    seen = set()
    for f in sorted(glob.glob(f'{P2}/outp/*.prog.json')):
        k = os.path.basename(f)[:-10]
        seen.add(k)
        try: yield k, json.load(open(f))
        except Exception: pass
    for tf in sorted(glob.glob(f'{ARCH}/*.tar.xz')):
        try:
            with tarfile.open(tf, 'r:xz') as t:
                for m in t.getmembers():
                    if m.name.endswith('.prog.json'):
                        k = os.path.basename(m.name)[:-10]
                        if k in seen: continue
                        seen.add(k)
                        yield k, json.load(t.extractfile(m))
        except Exception: pass

oss_bad = []
oss_tot = 0
oss_fail_cnt = 0
g26_verses = set()
g26_sents = 0

for k, pr in sorted(iter_progs(), key=lambda x: tuple(map(int, x[0].split('_')))):
    b, c, v = map(int, k.split('_'))
    for i, r in enumerate(pr.get('res', [])):
        j1 = r.get('j1') or {}
        j2 = r.get('j2') or {}
        if '26b' in str(j1.get('model', '')):
            g26_verses.add(k)
            g26_sents += 1
        if 'gpt-oss' in str(j2.get('model', '')):
            oss_tot += 1
            if not j2.get('ok'):
                oss_fail_cnt += 1
                if (c > 13 or (c == 13 and v >= 37)) and len(oss_bad) < 25:
                    oss_bad.append((k, i, r.get('sec'), r.get('t'), r.get('lit') or r.get('src'), j2.get('model'), j2.get('why'), j1.get('ok'), j1.get('why')))

print(f"=== SUMMARY ===")
print(f"gpt-oss total judged sents: {oss_tot}, failed: {oss_fail_cnt} ({100*oss_fail_cnt/max(1,oss_tot):.1f}%)")
print(f"gemma-26b judged verses: {len(g26_verses)}, sents: {g26_sents} -> {sorted(g26_verses)[:30]}")
print(f"\n=== GPT-OSS REJECTIONS FROM MATT 13:37+ (showing {len(oss_bad)}) ===")
for item in oss_bad:
    k, i, sec, t, src, m2, w2, ok1, w1 = item
    print(f"[{k} #{i} {sec}] ({m2}) j1_ok={ok1}")
    print(f"  문장: {t}")
    print(f"  근거/직역: {str(src)[:220]}")
    print(f"  gpt-oss 탈락이유: {w2}")
    if not ok1: print(f"  j1 탈락이유: {w1}")
PY
