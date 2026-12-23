# 💡 말씀 풀이 본 생산: 4절 묶음 쓰기(좋은 AI) → 프로그램 검사 → 가벼운 AI 검사 → 최종 카드 (prod/) → 서버 올리기(mp-put)
import json, os, sys, subprocess, time, datetime, threading
from concurrent.futures import ThreadPoolExecutor
sys.path.insert(0, os.path.expanduser('~/_t/pilot')); sys.path.insert(0, os.path.expanduser('~/_t/pilot2'))
os.environ['MIND'] = '.cache/ing';   # meta(자료 묶음)는 다시 만들 수 있으니 저장 제외 폴더에 (용량)
os.environ['OUTD'] = 'outp'
from ext import lab, is_skipped, skip_add   # groq:/or: 는 직접, 나머지는 서버 경유 구글
import buildg as G, check2 as C
P2 = os.path.expanduser('~/_t/pilot2'); KEY = open(os.path.expanduser('~/_t/lab.key')).read().strip()
KB = json.load(open(os.path.expanduser('~/sk-bible/nkrv.json')))
GOOD = os.environ.get('GOOD', 'gemini-4-helium,gemini-3.8-flash,gemini-3-flash-preview,gemini-4-hydrogen,gemini-3.6-flash').split(',')   # 12/23 직역(2,740절·눅20)이 크게 앞서 있어 좋은 구글 모델 5개를 💡 쓰기에 투입
LIGHT = ['gemma-4-31b-it', 'gemma-4-26b-a4b-it']   # 구글 엄격 검사(j1) · stream 켜서 125초 끊김(524) 방지 + 31B 바쁠 때 26B
BACKUP = ['gemini-helium', 'gemini-3.5-flash', 'gemini-3.6-flash']   # gemma 가 두 번째에도 못 끝낸 묶음만 (15함정+실제탈락 100% 통과한 엄격 모델들)
SECOND = ['groq:qwen/qwen3.8-27b', 'groq:openai/gpt-oss-120b', '@cf/openai/gpt-oss-120b']   # 12/23 두 번째 검사관(j2): Qwen 100번 다 쓰면 GPT-OSS 120B(15/15 통과)가 이어받음
WID = os.environ.get('WID', 'he')   # 12/21 심은 틀린 문장 시험: flash-lite 는 미묘한 덧붙임을 놓침 → 엄격한 검사관만
MD = f'{P2}/.cache/ing'
for d in ('ing', 'outp', 'prod', '.cache/ing'): os.makedirs(f'{P2}/{d}', exist_ok=True)
def save(path, obj, **kw):   # 도중에 멈춰도 파일이 깨지지 않게 (다른 이름으로 쓴 뒤 바꿈)
    tmp = f'{path}.{os.getpid()}.tmp'
    with open(tmp, 'w') as f: json.dump(obj, f, ensure_ascii=False, **kw)
    os.replace(tmp, path)
def load(path):
    with open(path) as f: return json.load(f)
def meta_ok(k):
    try: return bool(load(f'{MD}/{k}.meta.json').get('lit'))
    except Exception: return False
def ensure_meta():
    # 작업공간 초기화로 meta 가 사라졌으면 ing/*.txt (묶음 표시) 를 보고 다시 만든다 (AI 없음, 같은 자료 → 같은 결과)
    # 12/22 직역을 서버에서 먼저 받음 — 전에는 새 실행마다 직역이 빈 meta 를 만들어 검사관이 직역 문장 없이 검사했음
    import glob, re
    have = {}
    for f in sorted(glob.glob(f'{P2}/ing/*_*_*-*.txt')):
        m = re.match(r'(\d+)_(\d+)_(\d+)-(\d+)\.txt$', os.path.basename(f))
        if not m: continue
        b, c, v0, v1 = map(int, m.groups()); vs = list(range(v0, v1 + 1))
        if all(meta_ok(f'{b}_{c}_{v}') for v in vs): continue
        if (b, c) not in have: have[(b, c)] = set(getlit(b, c))
        if not have[(b, c)]: print('  직역을 못 받음 → 이번엔 검사 안 함', os.path.basename(f), flush=True); continue
        _, metas = G.build_group(b, c, vs)
        for x, mm in metas.items():
            if mm.get('lit'): save(f'{MD}/{b}_{c}_{x}.meta.json', mm)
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
def tick():   # 새 일을 시작하기 전마다 — 일이 계속 잘돼도 제시간에 끝나게
    if DEADLINE and time.time() >= DEADLINE: print('시간 끝 → 다음 실행에서 이어서', flush=True); sys.exit(0)
def nap(sec):
    tick()
    if DEADLINE: sec = min(sec, DEADLINE - time.time())
    time.sleep(max(0, sec))
    tick()
def api(body, t=420):
    r = subprocess.run(['curl', '-s', '--max-time', str(t), '-X', 'POST', 'https://sk-bible.psungkim.workers.dev/api/ask', '-H', 'content-type: application/json', '-H', 'x-sk-app: 1',
                        '-H', 'x-sk-dev: sk-ask-lab', '-H', 'x-sk-lab: ' + KEY, '-d', json.dumps(body, ensure_ascii=False)], capture_output=True, text=True)
    try: return json.loads(r.stdout or '{}')
    except Exception: return {'error': (r.stdout or '')[:300]}
def getlit(b, c):
    n = len(KB[b][c - 1]); v = (api({'step': 'lit-chap', 'q': 'x', 'b': b, 'c': c, 'n': n}).get('v') or {})
    ok = {k: x for k, x in v.items() if (x or {}).get('lit')}
    if ok: save(os.path.expanduser(f'~/_t/pilot/lit_{b}_{c}.json'), {'v': ok})   # 못 받았으면 있던 것을 지우지 않음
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
LOCK = threading.Lock()
def jrun(b, c, vs, models, field, mx, chunk, par=1, tries=2, effort='low'):
    ents = []   # (k, i, verse_header, text_lines)
    for v in vs:
        k = f'{b}_{c}_{v}'; pr = load(f'{P2}/outp/{k}.prog.json'); meta = load(f'{MD}/{k}.meta.json')
        for i, r in enumerate(pr['res']):
            if r['prog'] or r.get(field): continue
            if field == 'j1' and r.get('j2') and not r['j2'].get('ok'): continue   # 이미 Groq 에서 탈락 → 엄격 검사 아낌 (결과는 같음)
            if r['sec'] == '쉬운': tl = [f'[나 쉬운 풀이]: {r["t"]}', f'   직역 토막: {r["lit"]}']
            else: tl = [f'[가 {r["sec"]}]: {r["t"]}'] + [f'   근거 [{meta["check"].get(str(s.get("s")), {}).get("name", s.get("s"))}]: {s.get("q")}' for s in r['src']]
            ents.append((k, i, f'== {c}:{v} 직역: {meta["lit"]}', tl))
    if not ents: return True
    sysj = open(f'{P2}/sys_judge2.txt').read()
    def one(a):   # 문장 묶음 하나 — 끝난 것은 바로 저장 (다음에 그 문장은 다시 안 함)
        part = ents[a:a + chunk]; lines = []; head = None
        for n, (k, i, h, tl) in enumerate(part, 1):
            if h != head: lines += ['', h] if head else [h]; head = h
            lines.append(f'문장 {n} ' + tl[0]); lines += tl[1:]
        for t in range(tries):
            if t: time.sleep(10 * t)
            d = lab(sysj, '\n'.join(lines), models, mx=mx, effort=effort, tag=f'{field}_{b}_{c}_{vs[0]}_{a}')
            out = (d.get('out') or {}).get('r') if isinstance(d.get('out'), dict) else None
            by = {int(x['i']): x for x in (out if isinstance(out, list) else []) if isinstance(x, dict) and str(x.get('i', '')).isdigit()}
            if all(n in by for n in range(1, len(part) + 1)): break
            print('  검사 실패', field, f'{len(by)}/{len(part)}', json.dumps(d, ensure_ascii=False)[:500], flush=True)
            if d.get('error') == '오늘 한도 다 씀': break
        else: return False
        with LOCK:
            cache = {}
            for n, (k, i, h, tl) in enumerate(part, 1):
                if k not in cache: cache[k] = load(f'{P2}/outp/{k}.prog.json')
                x = by[n]; cache[k]['res'][i][field] = {'ok': x.get('ok') is True or str(x.get('ok')).lower() == 'true', 'why': str(x.get('why', '')), 'model': d.get('model')}
            for k, pr in cache.items(): save(f'{P2}/outp/{k}.prog.json', pr, indent=1)
        bad = sum(1 for n in range(1, len(part) + 1) if not (by[n].get('ok') is True or str(by[n].get('ok')).lower() == 'true'))
        print(f'  {field} {d.get("model")} {d.get("_s")}s 불합격 {bad}/{len(part)}', flush=True)
        return True
    with ThreadPoolExecutor(par) as ex: res = list(ex.map(one, range(0, len(ents), chunk)))
    return all(res)
def judge(b, c, vs, again=False):
    ok2 = jrun(b, c, vs, SECOND, 'j2', 950, chunk=16)   # Groq: Qwen(출력 950)·GPT-OSS(TPM 8000) 모두 안전한 16문장씩
    ok1 = jrun(b, c, vs, LIGHT, 'j1', 24000, chunk=12, par=2, tries=3)   # 12/23 구글: stream 켜서 524 방지 · 12문장씩 2개 동시(503 경합 완화)
    if not ok1 and again: ok1 = jrun(b, c, vs, BACKUP, 'j1', 24000, chunk=20, tries=2, effort='high')
    if not (ok1 and ok2): return False
    for v in vs:
        k = f'{b}_{c}_{v}'; pr = load(f'{P2}/outp/{k}.prog.json')
        for r in pr['res']:
            if r['prog']: continue
            a, g = r.get('j1') or {}, r.get('j2') or {}
            r['j'] = {'ok': bool(a.get('ok') and g.get('ok')), 'why': ' / '.join(x.get('why', '') for x in (a, g) if not x.get('ok')), 'model': f"{a.get('model')}+{g.get('model')}"}
        save(f'{P2}/outp/{k}.prog.json', pr, indent=1)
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
    save(f'{P2}/prod/{k}.json', card)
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
SKIP = set()   # 오늘 한도를 다 쓴 쓰기 모델 (이번 실행 동안)
def write_group(b, c, vs, model):
    txt, metas = G.build_group(b, c, vs); g = f'{b}_{c}_{vs[0]}-{vs[-1]}'
    open(f'{P2}/ing/{g}.txt', 'w').write(txt)
    for x, m in metas.items(): save(f'{MD}/{b}_{c}_{x}.meta.json', m)
    d = lab(open(f'{P2}/sys_write2g.txt').read(), txt, [model], mx=30000, tag='p_' + g)
    out = d.get('out') if isinstance(d.get('out'), dict) else None
    if isinstance(out, dict) and not isinstance(out.get('verses'), list) and (isinstance(out.get('parts'), list) or isinstance(out.get('summary'), list)):
        out = {'verses': [{**out, 'v': out.get('v') or vs[0]}]}   # 1절짜리 묶음에서 verses 감싸기 없이 바로 카드를 돌려준 경우
    if not (out and isinstance(out.get('verses'), list)):
        err = json.dumps(d, ensure_ascii=False); print('  쓰기 실패', g, model, err[:240], flush=True)
        if ('429' in err and 'PerDay' in err) or 'per-day' in err or 'per day' in err.lower() or '오늘 한도' in err: skip_add(model); return 'quota'
        if 'JSON 아님' in err or '읽지 못' in err or out is not None: return 'fail'   # 답은 왔는데 모양이 틀림 → 이 묶음은 다음에
        return 'busy'
    got = []
    for x in out['verses']:
        try: v = int(x.get('v', 0))
        except Exception: continue
        if v in vs: save(f'{P2}/outp/{b}_{c}_{v}.json', {'card': x, 'model': d.get('model'), 's': d['_s']}, indent=1); got.append(v)
    print(f'  {g} {d.get("model")} {d["_s"]}s 받은 절 {got}', flush=True)
    if not got: return 'fail'
    if set(got) == set(vs): open(f'{P2}/ing/{g}.txt', 'w').write('')   # 쓴 뒤엔 입력 자료 필요 없음 (용량) — 파일은 표시로 남김
    return 'ok'
def write_any(b, c, g, cl):   # 한 모델이 안 되면 바로 다음 모델로
    res = []
    for m in GOOD:
        if m in SKIP or is_skipped(m): SKIP.add(m); continue
        tick(); open(cl, 'w').write(WID)
        r = write_group(b, c, g, m)
        if r == 'ok': return 'ok'
        if r == 'quota': SKIP.add(m); skip_add(m); continue
        res.append(r)
    if not res: return 'quota'
    return 'busy' if 'busy' in res else 'fail'
def chapter(b, c):
    vs = getlit(b, c)
    if not vs: return 'nolit'
    for g in groups(vs):
        if all(done(b, c, v) for v in g): continue
        need = [v for v in g if not os.path.exists(f'{P2}/outp/{b}_{c}_{v}.json')]
        if need:
            cl = f'{P2}/ing/{b}_{c}_{g[0]}-{g[-1]}.claim'
            if os.path.exists(cl) and time.time() - os.path.getmtime(cl) < 1800 and open(cl).read() != WID: continue   # 다른 쓰기 일꾼이 쓰는 중
            r = write_any(b, c, g, cl)
            try: os.remove(cl)
            except Exception: pass
            if r in ('quota', 'busy'): return r
            if r == 'fail': nap(30); continue
        have = [v for v in g if os.path.exists(f'{P2}/outp/{b}_{c}_{v}.json')]
        for v in have:
            k = f'{b}_{c}_{v}'; pj, oj = f'{P2}/outp/{k}.prog.json', f'{P2}/outp/{k}.json'
            if os.path.exists(pj) and os.path.getmtime(pj) >= os.path.getmtime(oj): continue   # 이미 검사함 (검사관 결과 지우지 않기)
            try: C.run(k)
            except Exception as e: print('  검사 오류', v, type(e).__name__, e, flush=True)
    return 'ok'   # 검사관(judge_loop)이 따로 돌며 검사 → 최종 카드 → 올리기
def recheck_neg():
    # 12/22 '마십시오·마세요·말아라' 를 부정문으로 고침 → 그 규칙 때문에만 버렸던 쉬운 풀이를 되살려 AI 검사를 받게 함
    import glob
    for f in sorted(glob.glob(f'{P2}/outp/*.prog.json')):
        k = os.path.basename(f)[:-10]; pr = load(f); back = []
        for r in pr['res']:
            if r['sec'] == '쉬운' and C.NEG_MSG in r['prog'] and not C.neg_diff(r['lit'], r['t']):
                r['prog'] = [w for w in r['prog'] if w != C.NEG_MSG]
                if not r['prog']: back.append(r['t'])
        if not back: continue
        pj = f'{P2}/prod/{k}.json'
        if os.path.exists(pj):
            if k in sent_set():   # 이미 앱에 있는 카드: 서버 카드가 우리가 올린 그대로일 때만 다시 만듦 (빼 둔 문장을 되살리지 않게)
                b, c, v = map(int, k.split('_'))
                live = (api({'step': 'mp-get', 'q': 'x', 'b': b, 'c': c}).get('v') or {}).get(str(v))
                if live != load(pj): continue
                sent = set(sent_set()); sent.discard(k); save(f'{P2}/prod/sent.json', sorted(sent))
            os.remove(pj)
        save(f, pr, indent=1)
        print('  되살림', k, '|', ' / '.join(back)[:120], flush=True)
def judge_loop():
    import glob, re
    recheck_neg()
    fails = {}
    while True:
        did = 0
        gs = []
        for f in glob.glob(f'{P2}/ing/*_*_*-*.txt'):
            m = re.match(r'(\d+)_(\d+)_(\d+)-(\d+)\.txt$', os.path.basename(f))
            if m: gs.append(tuple(map(int, m.groups())))
        for g in sorted(gs):
            b, c, v0, v1 = g
            vs = [v for v in range(v0, v1 + 1) if os.path.exists(f'{P2}/outp/{b}_{c}_{v}.prog.json') and meta_ok(f'{b}_{c}_{v}')]
            todo = [v for v in vs if not os.path.exists(f'{P2}/prod/{b}_{c}_{v}.json') and f'{b}_{c}_{v}' not in sent_set()]
            if not todo: continue
            tick()
            print(f'{datetime.datetime.now(datetime.UTC):%H:%M} 검사 {b}_{c}_{v0}-{v1}', flush=True)
            try:
                if judge(b, c, todo, fails.get(g, 0) >= 1):
                    for v in todo: final(b, c, v)
                    upload(0, 0); did += 1
                    try: pack(b, c)
                    except Exception as e: print('  묶기 오류', e, flush=True)
                else: fails[g] = fails.get(g, 0) + 1; nap(15)   # 못 끝낸 문장만 다음에 다시
            except Exception as e: print('  검사 오류', g, type(e).__name__, e, flush=True); nap(15)
        if not did: nap(60)
if __name__ == '__main__':
    ensure_meta()
    if 'judge' in sys.argv: judge_loop()
    order = [(b, c) for b in range(39, 66) for c in range(1, len(KB[b]) + 1)]
    while True:
        st = 'done'
        for b, c in order:
            n = len(KB[b][c - 1])
            if all(done(b, c, v) for v in range(1, n + 1)): continue
            tick()
            print(f'{datetime.datetime.now(datetime.UTC).replace(tzinfo=None):%m-%d %H:%M} {b}_{c}', flush=True)
            st = chapter(b, c)
            if st in ('quota', 'busy'): break
            if st == 'nolit': st = 'done'; break   # 직역이 아직 없는 장 → 여기서 멈추고 기다림
        nxt = datetime.datetime.now(datetime.UTC).replace(tzinfo=None).replace(hour=0 if GOOD[0].startswith('or:') else 8, minute=5, second=0, microsecond=0)
        if nxt <= datetime.datetime.now(datetime.UTC).replace(tzinfo=None): nxt += datetime.timedelta(days=1)
        wait = (nxt - datetime.datetime.now(datetime.UTC).replace(tzinfo=None)).total_seconds() if st == 'quota' else ((600 if GOOD[0].startswith('or:') else 180) if st == 'busy' else 1800)   # OpenRouter 는 실패도 하루 50번에 들어감 → 천천히
        print(f'쉼 {st} {int(wait/60)}분', flush=True); nap(wait)
