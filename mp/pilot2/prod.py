# 💡 말씀 풀이 본 생산: 4절 묶음 쓰기(좋은 AI) → 프로그램 검사 → 가벼운 AI 검사 → 최종 카드 (prod/) → 서버 올리기(mp-put)
import json, os, sys, subprocess, time, datetime
sys.path.insert(0, os.path.expanduser('~/_t/pilot')); sys.path.insert(0, os.path.expanduser('~/_t/pilot2'))
os.environ['MIND'] = '.cache/ing';   # meta(자료 묶음)는 다시 만들 수 있으니 저장 제외 폴더에 (용량)
os.environ['OUTD'] = 'outp'
from ext import lab   # groq:/or: 는 직접, 나머지는 서버 경유 구글
import buildg as G, check2 as C
P2 = os.path.expanduser('~/_t/pilot2'); KEY = open(os.path.expanduser('~/_t/lab.key')).read().strip()
KB = json.load(open(os.path.expanduser('~/sk-bible/nkrv.json')))
GOOD = os.environ.get('GOOD', 'gemini-4-helium').split(',')   # 12/22 gemini-helium 은 엄격 검사관 몫으로 남김 (쓰기가 쓰면 검사가 막힘)
LIGHT = ['gemma-4-31b-it', 'gemini-helium', 'or:google/gemma-4-31b-it:free']
SECOND = ['groq:qwen/qwen3.8-27b']   # 12/21 두 번째 검사관: 엄격 검사 + 이것 둘 다 통과해야 ok
WID = os.environ.get('WID', 'he')   # 12/21 심은 틀린 문장 시험: flash-lite 는 미묘한 덧붙임을 놓침 → 엄격한 검사관만
MD = f'{P2}/.cache/ing'
for d in ('ing', 'outp', 'prod', '.cache/ing'): os.makedirs(f'{P2}/{d}', exist_ok=True)
def ensure_meta():
    # 작업공간 초기화로 meta 가 사라졌으면 ing/*.txt (묶음 표시) 를 보고 다시 만든다 (AI 없음, 같은 자료 → 같은 결과)
    import glob, re
    for f in glob.glob(f'{P2}/ing/*_*_*-*.txt'):
        m = re.match(r'(\d+)_(\d+)_(\d+)-(\d+)\.txt$', os.path.basename(f)); b, c, v0, v1 = map(int, m.groups())
        if all(os.path.exists(f'{MD}/{b}_{c}_{v}.meta.json') for v in range(v0, v1 + 1)): continue
        _, metas = G.build_group(b, c, list(range(v0, v1 + 1)))
        for x, mm in metas.items(): json.dump(mm, open(f'{MD}/{b}_{c}_{x}.meta.json', 'w'), ensure_ascii=False)
        print('  meta 다시 만듦', os.path.basename(f), flush=True)
_SENT = [0, set()]
def sent_set():
    f = f'{P2}/prod/sent.json'
    if os.path.exists(f) and os.path.getmtime(f) != _SENT[0]: _SENT[0] = os.path.getmtime(f); _SENT[1] = set(json.load(open(f)))
    return _SENT[1]
def done(b, c, v): return os.path.exists(f'{P2}/prod/{b}_{c}_{v}.json') or f'{b}_{c}_{v}' in sent_set()
def pack(b, c):
    # 장 전체가 서버에 올라가면 그 장의 작업 파일을 arch/mp/{b}_{c}.tar.xz 하나로 묶고 낱개는 지움 (작업공간 용량·파일 수 한도)
    import glob, tarfile
    n = len(KB[b][c - 1]); S = sent_set()
    if not all(f'{b}_{c}_{v}' in S for v in range(1, n + 1)): return
    fs = [f for d in ('outp', 'ing', 'prod') for f in glob.glob(f'{P2}/{d}/{b}_{c}_*')]
    if not fs: return
    os.makedirs(os.path.expanduser('~/_t/arch/mp'), exist_ok=True); dst = os.path.expanduser(f'~/_t/arch/mp/{b}_{c}.tar.xz')
    with tarfile.open(dst + '.tmp', 'w:xz') as t:
        for f in fs: t.add(f, arcname=os.path.relpath(f, P2))
    os.replace(dst + '.tmp', dst)
    for f in fs + glob.glob(f'{MD}/{b}_{c}_*'): os.remove(f)
    print(f'  묶어 보관 {b}_{c} 파일 {len(fs)}개', flush=True)
DEADLINE = float(os.environ.get('DEADLINE', '0') or 0)   # GitHub 자동 실행: 이 시각(초)이 되면 하던 일을 멈추고 끝냄
def nap(sec):
    if DEADLINE:
        left = DEADLINE - time.time()
        if left <= 0: print('시간 끝 → 다음 실행에서 이어서', flush=True); sys.exit(0)
        sec = min(sec, left)
    time.sleep(max(0, sec))
    if DEADLINE and time.time() >= DEADLINE: print('시간 끝 → 다음 실행에서 이어서', flush=True); sys.exit(0)
def api(body, t=420):
    r = subprocess.run(['curl', '-s', '--max-time', str(t), '-X', 'POST', 'https://sk-bible.psungkim.workers.dev/api/ask', '-H', 'content-type: application/json', '-H', 'x-sk-app: 1',
                        '-H', 'x-sk-dev: sk-ask-lab', '-H', 'x-sk-lab: ' + KEY, '-d', json.dumps(body, ensure_ascii=False)], capture_output=True, text=True)
    try: return json.loads(r.stdout or '{}')
    except Exception: return {'error': (r.stdout or '')[:300]}
def getlit(b, c):
    n = len(KB[b][c - 1]); v = (api({'step': 'lit-chap', 'q': 'x', 'b': b, 'c': c, 'n': n}).get('v') or {})
    ok = {k: x for k, x in v.items() if (x or {}).get('lit')}
    json.dump({'v': ok}, open(os.path.expanduser(f'~/_t/pilot/lit_{b}_{c}.json'), 'w'), ensure_ascii=False)
    return sorted(int(k) for k in ok)
def groups(vs):
    runs, cur = [], []
    for v in vs:
        if cur and v != cur[-1] + 1: runs.append(cur); cur = []
        cur.append(v)
    if cur: runs.append(cur)
    out = []
    for r in runs:
        k = -(-len(r) // 4); size = [len(r) // k + (1 if i < len(r) % k else 0) for i in range(k)]; i = 0
        for s in size: out.append(r[i:i + s]); i += s
    return out
SECN = {'요약': '해설', '의미': '해설', '배경': '해설', '흐름': '해설', '갈림': '해설'}
def jrun(b, c, vs, models, field, mx, chunk=10**9, effort='low'):
    ents = []   # (k, i, verse_header, text_lines)
    for v in vs:
        k = f'{b}_{c}_{v}'; pr = json.load(open(f'{P2}/outp/{k}.prog.json')); meta = json.load(open(f'{MD}/{k}.meta.json'))
        for i, r in enumerate(pr['res']):
            if r['prog'] or r.get(field): continue
            if r['sec'] == '쉬운': tl = [f'[나 쉬운 풀이]: {r["t"]}', f'   직역 토막: {r["lit"]}']
            else: tl = [f'[가 {r["sec"]}]: {r["t"]}'] + [f'   근거 [{meta["check"].get(str(s.get("s")), {}).get("name", s.get("s"))}]: {s.get("q")}' for s in r['src']]
            ents.append((k, i, f'== {c}:{v} 직역: {meta["lit"]}', tl))
    for a in range(0, len(ents), chunk):
        part = ents[a:a + chunk]; lines = []; head = None
        for n, (k, i, h, tl) in enumerate(part, 1):
            if h != head: lines += ['', h] if head else [h]; head = h
            lines.append(f'문장 {n} ' + tl[0]); lines += tl[1:]
        d = lab(open(f'{P2}/sys_judge2.txt').read(), '\n'.join(lines), models, mx=mx, effort=effort, tag=f'{field}_{b}_{c}_{vs[0]}_{a}')
        out = (d.get('out') or {}).get('r') if isinstance(d.get('out'), dict) else None
        if not out: print('  검사 실패', field, json.dumps(d, ensure_ascii=False)[:700], flush=True); return False
        by = {int(x.get('i', 0)): x for x in out if str(x.get('i', '')).isdigit()}
        if len(by) < len(part): print('  검사 답 모자람', field, len(by), '/', len(part), flush=True); return False
        cache = {}
        for n, (k, i, h, tl) in enumerate(part, 1):
            pr = cache.setdefault(k, json.load(open(f'{P2}/outp/{k}.prog.json')))
            x = by[n]; pr['res'][i][field] = {'ok': bool(x.get('ok')), 'why': x.get('why', ''), 'model': d.get('model')}
        for k, pr in cache.items(): json.dump(pr, open(f'{P2}/outp/{k}.prog.json', 'w'), ensure_ascii=False, indent=1)
        print(f'  {field} {d.get("model")} {d.get("_s")}s 불합격 {sum(1 for x in by.values() if not x.get("ok"))}/{len(part)}', flush=True)
    return True
def judge(b, c, vs):
    if not jrun(b, c, vs, SECOND, 'j2', 950, chunk=22): return False   # Groq: 한 번 출력 1000토큰 한도 → 22문장씩
    if not jrun(b, c, vs, LIGHT, 'j1', 12000): return False
    for v in vs:
        k = f'{b}_{c}_{v}'; pr = json.load(open(f'{P2}/outp/{k}.prog.json'))
        for r in pr['res']:
            if r['prog']: continue
            a, g = r.get('j1') or {}, r.get('j2') or {}
            r['j'] = {'ok': bool(a.get('ok') and g.get('ok')), 'why': ' / '.join(x.get('why', '') for x in (a, g) if not x.get('ok')), 'model': f"{a.get('model')}+{g.get('model')}"}
        json.dump(pr, open(f'{P2}/outp/{k}.prog.json', 'w'), ensure_ascii=False, indent=1)
    return True
def final(b, c, v):
    k = f'{b}_{c}_{v}'; pr = json.load(open(f'{P2}/outp/{k}.prog.json')); meta = json.load(open(f'{MD}/{k}.meta.json'))
    raw = json.load(open(f'{P2}/outp/{k}.json')); res = pr['res']; ck = meta['check']
    ok = lambda r: not r['prog'] and r.get('j', {}).get('ok')
    S = lambda r: [{'n': ck.get(str(s.get('s')), {}).get('name', str(s.get('s'))), 'q': str(s.get('q', ''))[:300]} for s in r.get('src') or []]
    T = lambda r: {'t': r['t'], 's': S(r)}
    card = {'sum': [T(r) for r in res if r['sec'] == '요약' and ok(r)], 'parts': [], 'bg': [T(r) for r in res if r['sec'] == '배경' and ok(r)],
            'flow': [T(r) for r in res if r['sec'] == '흐름' and ok(r)], 'deb': []}
    for n in sorted({r['part'] for r in res if 'part' in r}):
        e = [r for r in res if r.get('part') == n and r['sec'] == '쉬운']
        if not e or not ok(e[0]): continue
        card['parts'].append({'lit': e[0]['lit'], 'easy': e[0]['t'], 'warn': bool(e[0].get('warn')), 'mean': [T(r) for r in res if r.get('part') == n and r['sec'] == '의미' and ok(r)]})
    gl = [r for r in res if r['sec'] == '갈림' and ok(r)]
    for i in sorted({r['di'] for r in gl}):
        rs = [r for r in gl if r['di'] == i]
        if len(rs) >= 2: card['deb'].append({'issue': rs[0]['issue'], 'views': [T(r) for r in rs]})
    if not card['deb']:
        for p in card['parts']: p['warn'] = False   # '⚠ 아래 참고' 가 가리킬 곳이 없으면 표시 안 함
    tot = len(res); bad = sum(1 for r in res if not ok(r))
    card['m'] = raw.get('model'); card['d'] = datetime.datetime.now(datetime.UTC).replace(tzinfo=None).strftime('%Y-%m-%d'); card['n'] = [tot - bad, tot]
    json.dump(card, open(f'{P2}/prod/{k}.json', 'w'), ensure_ascii=False)
    return card
def upload(b, c):
    keys = sorted(f[:-5] for f in os.listdir(f'{P2}/prod') if f.endswith('.json') and f.count('_') == 2)   # 못 올린 것은 모두 (앞 장 포함)
    sent = set(json.load(open(f'{P2}/prod/sent.json'))) if os.path.exists(f'{P2}/prod/sent.json') else set()
    todo = [k for k in keys if k not in sent]
    for i in range(0, len(todo), 8):
        part = todo[i:i + 8]
        r = api({'step': 'mp-put', 'q': 'x', 'items': [{'b': int(k.split('_')[0]), 'c': int(k.split('_')[1]), 'v': int(k.split('_')[2]), 'card': json.load(open(f'{P2}/prod/{k}.json'))} for k in part]})
        if r.get('ok'): sent |= set(part); json.dump(sorted(sent), open(f'{P2}/prod/sent.json', 'w'))
        else: print('  올리기 실패', str(r)[:200], flush=True); return
def write_group(b, c, vs):
    txt, metas = G.build_group(b, c, vs); g = f'{b}_{c}_{vs[0]}-{vs[-1]}'
    open(f'{P2}/ing/{g}.txt', 'w').write(txt)
    for x, m in metas.items(): json.dump(m, open(f'{MD}/{b}_{c}_{x}.meta.json', 'w'), ensure_ascii=False)
    d = lab(open(f'{P2}/sys_write2g.txt').read(), txt, GOOD, mx=30000, tag='p_' + g)
    out = d.get('out') if isinstance(d.get('out'), dict) else None
    if not (out and isinstance(out.get('verses'), list)):
        err = json.dumps(d, ensure_ascii=False); print('  쓰기 실패', g, err[:240], flush=True)
        if ('429' in err and 'PerDay' in err) or 'per-day' in err or 'per day' in err.lower(): return 'quota'
        if 'upstream' in err or ' 503' in err or 'high demand' in err or '모두' in err: return 'busy'
        return 'fail'
    got = []
    for x in out['verses']:
        try: v = int(x.get('v', 0))
        except Exception: continue
        if v in vs: json.dump({'card': x, 'model': d.get('model'), 's': d['_s']}, open(f'{P2}/outp/{b}_{c}_{v}.json', 'w'), ensure_ascii=False, indent=1); got.append(v)
    print(f'  {g} {d.get("model")} {d["_s"]}s 받은 절 {got}', flush=True)
    if set(got) == set(vs): open(f'{P2}/ing/{g}.txt', 'w').write('')   # 쓴 뒤엔 입력 자료 필요 없음 (용량) — 파일은 표시로 남김
    return 'ok'
def chapter(b, c):
    vs = getlit(b, c)
    if not vs: return 'nolit'
    for g in groups(vs):
        if all(done(b, c, v) for v in g): continue
        need = [v for v in g if not os.path.exists(f'{P2}/outp/{b}_{c}_{v}.json')]
        if need:
            cl = f'{P2}/ing/{b}_{c}_{g[0]}-{g[-1]}.claim'
            if os.path.exists(cl) and time.time() - os.path.getmtime(cl) < 1800 and open(cl).read() != WID: continue   # 다른 쓰기 일꾼이 쓰는 중
            open(cl, 'w').write(WID)
            for _ in range(20):
                r = write_group(b, c, g)
                if r != 'busy': break
                open(cl, 'w').write(WID); nap(120)
            try: os.remove(cl)
            except Exception: pass
            if r in ('quota', 'busy'): return 'quota' if r == 'quota' else 'busy'
            if r == 'fail': nap(30); continue
        have = [v for v in g if os.path.exists(f'{P2}/outp/{b}_{c}_{v}.json')]
        for v in have:
            k = f'{b}_{c}_{v}'; pj, oj = f'{P2}/outp/{k}.prog.json', f'{P2}/outp/{k}.json'
            if os.path.exists(pj) and os.path.getmtime(pj) >= os.path.getmtime(oj): continue   # 이미 검사함 (검사관 결과 지우지 않기)
            try: C.run(k)
            except Exception as e: print('  검사 오류', v, e, flush=True)
    return 'ok'   # 검사관(judge_loop)이 따로 돌며 검사 → 최종 카드 → 올리기
def judge_loop():
    import glob, re
    while True:
        did = 0
        gs = []
        for f in glob.glob(f'{P2}/ing/*_*_*-*.txt'):
            m = re.match(r'(\d+)_(\d+)_(\d+)-(\d+)\.txt$', os.path.basename(f))
            if m: gs.append(tuple(map(int, m.groups())))
        for b, c, v0, v1 in sorted(gs):
            vs = [v for v in range(v0, v1 + 1) if os.path.exists(f'{P2}/outp/{b}_{c}_{v}.prog.json')]
            todo = [v for v in vs if not os.path.exists(f'{P2}/prod/{b}_{c}_{v}.json')]
            if not todo: continue
            print(f'{datetime.datetime.now(datetime.UTC):%H:%M} 검사 {b}_{c}_{v0}-{v1}', flush=True)
            if judge(b, c, todo):
                for v in todo: final(b, c, v)
                upload(0, 0); did += 1
                try: pack(b, c)
                except Exception as e: print('  묶기 오류', e, flush=True)
            else: nap(60)   # 붐빔은 실패해도 한도를 안 씀 → 자주 다시 시도
        if not did: nap(120)
if __name__ == '__main__':
    ensure_meta()
    if 'judge' in sys.argv: judge_loop()
    order = [(b, c) for b in range(39, 66) for c in range(1, len(KB[b]) + 1)]
    while True:
        st = 'done'
        for b, c in order:
            n = len(KB[b][c - 1])
            if all(done(b, c, v) for v in range(1, n + 1)): continue
            print(f'{datetime.datetime.now(datetime.UTC).replace(tzinfo=None):%m-%d %H:%M} {b}_{c}', flush=True)
            st = chapter(b, c)
            if st in ('quota', 'busy'): break
            if st == 'nolit': st = 'done'; break   # 직역이 아직 없는 장 → 여기서 멈추고 기다림
        nxt = datetime.datetime.now(datetime.UTC).replace(tzinfo=None).replace(hour=0 if GOOD[0].startswith('or:') else 8, minute=5, second=0, microsecond=0)
        if nxt <= datetime.datetime.now(datetime.UTC).replace(tzinfo=None): nxt += datetime.timedelta(days=1)
        wait = (nxt - datetime.datetime.now(datetime.UTC).replace(tzinfo=None)).total_seconds() if st == 'quota' else (600 if st == 'busy' else 1800)
        print(f'쉼 {st} {int(wait/60)}분', flush=True); nap(wait)
