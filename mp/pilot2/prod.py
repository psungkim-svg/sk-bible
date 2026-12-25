# 💡 말씀 풀이 본 생산: 4절 묶음 쓰기(좋은 AI) → 프로그램 검사 → 구글 j1 검사 → Groq j2 검사 → 최종 카드 (prod/) → 서버 올리기(mp-put)
import json, os, re, sys, subprocess, time, datetime, threading, hashlib, glob, tarfile
from concurrent.futures import ThreadPoolExecutor
sys.path.insert(0, os.path.expanduser('~/_t/pilot')); sys.path.insert(0, os.path.expanduser('~/_t/pilot2'))
os.environ['MIND'] = '.cache/ing';   # meta(자료 묶음)는 다시 만들 수 있으니 저장 제외 폴더에 (용량)
os.environ['OUTD'] = 'outp'
from ext import lab, is_skipped, skip_add   # groq:/or: 는 직접, 나머지는 서버 경유 구글
import buildg as G, check2 as C
P2 = os.path.expanduser('~/_t/pilot2'); KEY = open(os.path.expanduser('~/_t/lab.key')).read().strip()
KB = json.load(open(os.path.expanduser('~/sk-bible/nkrv.json')))
GOOD = os.environ.get('GOOD', 'gemini-4-helium,gemini-3.8-flash,gemini-3-flash-preview,gemini-4-hydrogen,gemini-3.6-flash,gemini-3.5-flash,gemini-3.5-flash-lite').split(',')   # 12/23 직역(2,740절·눅20)이 크게 앞서 있어 좋은 구글 모델 5개를 💡 쓰기에 투입
LIGHT = ['gemma-4-31b-it']   # 구글 엄격 검사(j1) · stream 켜서 125초 끊김(524) 방지 (26B는 검사가 약해 제외)
BACKUP = ['gemini-4-helium', 'gemini-3.5-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite']   # gemma 가 두 번째에도 못 끝낸 묶음만 (15함정+실제탈락 100% 통과한 엄격 모델들)
SECOND = ['groq:qwen/qwen3.8-27b', 'groq:openai/gpt-oss-120b']   # 두 번째 검사관(j2): Qwen 다 쓰면 Groq GPT-OSS 120B (@cf 제외 — 앱 AI 한도 보호)
WID = os.environ.get('WID', 'he')
STAGE = os.environ.get('STAGE', 'A')   # 1단계: A 라벨(고등학생도 어려운 절)만 진행
LEVELS = json.load(open(f'{P2}/levels.json')) if os.path.exists(f'{P2}/levels.json') else {}
DEFECTS = json.load(open(f'{P2}/defects.json')) if os.path.exists(f'{P2}/defects.json') else {'p1': [], 'p2': [], 'snap': {}}
MD = f'{P2}/.cache/ing'
for d in ('ing', 'outp', 'prod', '.cache/ing'): os.makedirs(f'{P2}/{d}', exist_ok=True)

def save(path, obj, **kw):   # 도중에 멈춰도 파일이 깨지지 않게 (다른 이름으로 쓴 뒤 바꿈)
    tmp = f'{path}.{os.getpid()}.tmp'
    with open(tmp, 'w') as f: json.dump(obj, f, ensure_ascii=False, **kw)
    os.replace(tmp, path)
def load(path):
    with open(path) as f: return json.load(f)
def card_hash(c):
    return hashlib.sha256(json.dumps(c, sort_keys=True, ensure_ascii=False).encode('utf-8')).hexdigest()[:16]

def parse_ing(f):
    m = re.match(r'^(\d+)_(\d+)_([0-9.-]+)\.txt$', os.path.basename(f))
    if not m: return None
    b, c, s = int(m.group(1)), int(m.group(2)), m.group(3)
    if '-' in s and '.' not in s:
        v0, v1 = map(int, s.split('-', 1))
        return b, c, list(range(v0, v1 + 1))
    return b, c, [int(x) for x in re.split(r'[.-]', s) if x.isdigit()]

def gtag(b, c, vs):
    return f'{b}_{c}_{".".join(map(str, vs))}'

def meta_ok(k):
    try: return bool(load(f'{MD}/{k}.meta.json').get('lit'))
    except Exception: return False

def ensure_meta():
    have = {}
    for f in sorted(glob.glob(f'{P2}/ing/*_*_*.txt')):
        p = parse_ing(f)
        if not p: continue
        b, c, vs = p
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

_REW = [0, set()]
def rew_set():
    f = f'{P2}/prod/rewritten.json'
    if os.path.exists(f) and os.path.getmtime(f) != _REW[0]: _REW[0] = os.path.getmtime(f); _REW[1] = set(json.load(open(f)))
    return _REW[1]
def rew_add(ks):
    s = set(rew_set()) | set(ks)
    save(f'{P2}/prod/rewritten.json', sorted(s))

def is_target(b, c, v):
    if not LEVELS: return True
    return LEVELS.get(f'{b}_{c}_{v}', 'B') == STAGE

def done(b, c, v):
    k = f'{b}_{c}_{v}'
    if os.path.exists(f'{P2}/prod/{k}.json') or k in sent_set(): return True
    if os.path.exists(f'{P2}/outp/{k}.json'): return False   # 이미 만들어진 카드는 마저 검사·업로드
    return not is_target(b, c, v)   # 현 단계(A)가 아닌 절은 건너뛰되 완료로 간주해 pack·다음 장 진행이 막히지 않게

def pending_judge_count():
    S = sent_set()
    cnt = 0
    for f in glob.glob(f'{P2}/outp/*.json'):
        if f.endswith('.prog.json'): continue
        k = os.path.basename(f)[:-5]
        if not os.path.exists(f'{P2}/prod/{k}.json') and k not in S: cnt += 1
    return cnt

def pack(b, c):
    # 장에서 대상 절(A 및 이미 쓰인 절)이 모두 서버에 올라가면 작업 파일을 arch/mp/{b}_{c}.tar.xz 로 묶고 낱개는 지움
    n = len(KB[b][c - 1]); S = sent_set()
    for v in range(1, n + 1):
        k = f'{b}_{c}_{v}'
        if k in S: continue
        if is_target(b, c, v) or os.path.exists(f'{P2}/outp/{k}.json') or os.path.exists(f'{P2}/prod/{k}.json'):
            return
    fs = [f for d in ('outp', 'ing', 'prod') for f in glob.glob(f'{P2}/{d}/{b}_{c}_*')]
    if not fs: return
    os.makedirs(os.path.expanduser('~/_t/arch/mp'), exist_ok=True); dst = os.path.expanduser(f'~/_t/arch/mp/{b}_{c}.tar.xz')
    # 기존 압축에 있던 다른 절 파일도 보존하며 병합
    tmpd = f'{P2}/.cache/pack_{b}_{c}'
    os.makedirs(tmpd, exist_ok=True)
    if os.path.exists(dst):
        try:
            with tarfile.open(dst, 'r:xz') as t: t.extractall(tmpd)
        except Exception: pass
    for f in fs:
        rel = os.path.relpath(f, P2)
        os.makedirs(os.path.dirname(f'{tmpd}/{rel}'), exist_ok=True)
        subprocess.run(['cp', '-f', f, f'{tmpd}/{rel}'])
    all_arc = [os.path.join(r, fn) for r, _, fns in os.walk(tmpd) for fn in fns]
    with tarfile.open(dst + '.tmp', 'w:xz') as t:
        for af in sorted(all_arc): t.add(af, arcname=os.path.relpath(af, tmpd))
    os.replace(dst + '.tmp', dst)
    subprocess.run(['rm', '-rf', tmpd])
    for f in fs + glob.glob(f'{MD}/{b}_{c}_*'):
        try: os.remove(f)
        except Exception: pass
    print(f'  묶어 보관 {b}_{c} 파일 {len(fs)}개', flush=True)

DEADLINE = float(os.environ.get('DEADLINE', '0') or 0)
def tick():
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
    if ok: save(os.path.expanduser(f'~/_t/pilot/lit_{b}_{c}.json'), {'v': ok})
    return sorted(int(k) for k in ok)

def groups_a(b, c, vs):
    # 1) 이미 outp 에 만들어진 카드가 있는 절들은 먼저 처리
    existing = [v for v in vs if os.path.exists(f'{P2}/outp/{b}_{c}_{v}.json') and not os.path.exists(f'{P2}/prod/{b}_{c}_{v}.json') and f'{b}_{c}_{v}' not in sent_set()]
    out = [existing[i:i + 4] for i in range(0, len(existing), 4)]
    # 2) 새로 쓸 절은 A 라벨 절만 모아서 4절씩 묶음 (B/C 절이 섞이지 않게)
    todo_a = [v for v in vs if v not in existing and is_target(b, c, v) and not done(b, c, v)]
    for i in range(0, len(todo_a), 4):
        out.append(todo_a[i:i + 4])
    return out

LOCK = threading.Lock()

def _expand_q(full_t, q, before=120, after=320):
    if not full_t or not q: return q
    if len(full_t) <= 500: return full_t.replace('\n', ' ')
    seg = re.split(r'\.{2,}|…', str(q))[0].strip()
    idx = full_t.lower().find(seg[:30].lower()) if len(seg) >= 10 else -1
    if idx < 0: return str(q)
    return full_t[max(0, idx - before):min(len(full_t), idx + len(str(q)) + after)].replace('\n', ' ')

def _build_ent(b, c, v, i, r, meta):
    nb = meta.get('lit_nb') or ['', '']
    htxt = (meta['check'].get('H') or {}).get('text', '')[:220].replace('\n', ' ')
    hdr = f'== {b}_{c}:{v} 직역: {meta["lit"]} | 앞절: {nb[0]} | 뒤절: {nb[1]} | 문단제목: {htxt}'
    src_lines = []
    for s in r.get('src') or []:
        ck = meta['check'].get(str(s.get('s'))) or {}
        eq = _expand_q(ck.get('text', ''), str(s.get('q', '')))
        src_lines.append(f'   근거 [{ck.get("name", s.get("s"))}]: {eq}')
    if r['sec'] == '쉬운':
        tl = [f'[나 쉬운 풀이]: {r["t"]}', f'   직역 토막: {r["lit"]}'] + src_lines
    else:
        tl = [f'[가 {r["sec"]}]: {r["t"]}'] + src_lines
    return (f'{b}_{c}_{v}', i, hdr, tl)

def _call_judge_chunk(sysj, part, models, mx, effort, tag, tries=2):
    lines = []; head = None
    for n, (k, i, h, tl) in enumerate(part, 1):
        if h != head: lines += ['', h] if head else [h]; head = h
        lines.append(f'문장 {n} ' + tl[0]); lines += tl[1:]
    for t in range(tries):
        if t: time.sleep(10 * t)
        d = lab(sysj, '\n'.join(lines), models, mx=mx, effort=effort, tag=tag)
        od = d.get('out') if isinstance(d.get('out'), dict) else {}
        out = od.get('r') or od.get('v') or od.get('results')
        by = {int(x['i']): x for x in (out if isinstance(out, list) else []) if isinstance(x, dict) and str(x.get('i', '')).isdigit()}
        if all(n in by for n in range(1, len(part) + 1)):
            return by, d
        print('  검사 실패', tag, f'{len(by)}/{len(part)}', json.dumps(d, ensure_ascii=False)[:400], flush=True)
        if d.get('error') == '오늘 한도 다 씀': break
    return None, {}

def _save_judge_part(part, by, field, model_name):
    with LOCK:
        cache = {}
        for n, (k, i, h, tl) in enumerate(part, 1):
            if k not in cache: cache[k] = load(f'{P2}/outp/{k}.prog.json')
            x = by[n]
            ok_val = x.get('ok') is True or str(x.get('ok')).lower() == 'true'
            cache[k]['res'][i][field] = {'ok': ok_val, 'why': '' if ok_val else str(x.get('why', '')), 'model': model_name}
        for k, pr in cache.items(): save(f'{P2}/outp/{k}.prog.json', pr, indent=1)

def jrun_j1(b, c, vs, models, mx=24000, chunk=16, par=1, tries=3, effort='low'):
    ents = []
    for v in vs:
        k = f'{b}_{c}_{v}'; pr = load(f'{P2}/outp/{k}.prog.json'); meta = load(f'{MD}/{k}.meta.json')
        for i, r in enumerate(pr['res']):
            if r['prog'] or r.get('j1'): continue
            ents.append(_build_ent(b, c, v, i, r, meta))
    if not ents: return True
    sysj = open(f'{P2}/sys_judge2.txt').read()
    def one(a):
        part = ents[a:a + chunk]
        by, d = _call_judge_chunk(sysj, part, models, mx, effort, f'j1_{b}_{c}_{vs[0]}_{a}', tries=tries)
        if not by: return False
        _save_judge_part(part, by, 'j1', d.get('model'))
        bad = sum(1 for n in range(1, len(part) + 1) if not (by[n].get('ok') is True or str(by[n].get('ok')).lower() == 'true'))
        print(f'  j1 {d.get("model")} {d.get("_s")}s 불합격 {bad}/{len(part)}', flush=True)
        return True
    with ThreadPoolExecutor(par) as ex: res = list(ex.map(one, range(0, len(ents), chunk)))
    return all(res)

def jrun_j2_multi(verse_tuples):
    # 5-1 & 5-2: j1을 통과한 문장만 모아서 그룹 경계를 넘어 한 번에 22문장까지 (안 되면 18 → 16)
    ents = []
    for b, c, v in verse_tuples:
        k = f'{b}_{c}_{v}'; pr = load(f'{P2}/outp/{k}.prog.json'); meta = load(f'{MD}/{k}.meta.json')
        for i, r in enumerate(pr['res']):
            if r['prog'] or r.get('j2'): continue
            if not (r.get('j1') or {}).get('ok'): continue   # j1 통과한 문장만 Groq j2로!
            ents.append(_build_ent(b, c, v, i, r, meta))
    if not ents: return True
    sysj = open(f'{P2}/sys_judge2.txt').read()
    idx = 0; all_ok = True
    while idx < len(ents):
        tick()
        success = False
        for csz in (22, 18, 16):
            part = ents[idx:idx + csz]
            by, d = _call_judge_chunk(sysj, part, SECOND, mx=4096, effort='low', tag=f'j2_bat_{idx}_{csz}', tries=2)
            if by:
                used_m = d.get('model') or ''
                # 5-3: gpt-oss 불합격 문장은 qwen(또는 BACKUP)으로 재확인하여 멀쩡한 문장 오판 방지
                if 'gpt-oss' in used_m:
                    rej_ns = [n for n in range(1, len(part) + 1) if not (by[n].get('ok') is True or str(by[n].get('ok')).lower() == 'true')]
                    if rej_ns:
                        sub_part = [part[n - 1] for n in rej_ns]
                        re_models = ['groq:qwen/qwen3.8-27b'] + BACKUP
                        by_re, d_re = _call_judge_chunk(sysj, sub_part, re_models, mx=4096, effort='low', tag=f'j2_re_{idx}', tries=2)
                        if by_re:
                            rescued = 0
                            for sub_i, orig_n in enumerate(rej_ns, 1):
                                ro = by_re[sub_i]
                                if ro.get('ok') is True or str(ro.get('ok')).lower() == 'true': rescued += 1
                                by[orig_n] = ro
                            used_m = f'{used_m}+{d_re.get("model")}'
                            print(f'  gpt-oss 재확인({d_re.get("model")}): 불합격 {len(rej_ns)}개 중 {rescued}개 구제', flush=True)
                _save_judge_part(part, by, 'j2', used_m)
                bad = sum(1 for n in range(1, len(part) + 1) if not (by[n].get('ok') is True or str(by[n].get('ok')).lower() == 'true'))
                print(f'  j2 {used_m} {d.get("_s")}s 불합격 {bad}/{len(part)}', flush=True)
                idx += len(part); success = True; break
        if not success:
            all_ok = False; break
    return all_ok

def finalize_verse_if_ready(b, c, v):
    k = f'{b}_{c}_{v}'; pr = load(f'{P2}/outp/{k}.prog.json')
    for r in pr['res']:
        if r['prog']: continue
        j1 = r.get('j1')
        if not j1: return False
        if j1.get('ok') and not r.get('j2'): return False
    for r in pr['res']:
        if r['prog']: continue
        a = r.get('j1') or {}
        if not a.get('ok'):
            r['j'] = {'ok': False, 'why': a.get('why', ''), 'model': str(a.get('model', ''))}
        else:
            g = r.get('j2') or {}
            r['j'] = {'ok': bool(g.get('ok')), 'why': g.get('why', '') if not g.get('ok') else '', 'model': f"{a.get('model')}+{g.get('model')}"}
    save(f'{P2}/outp/{k}.prog.json', pr, indent=1)
    final(b, c, v)
    return True

def final(b, c, v):
    k = f'{b}_{c}_{v}'; pr = json.load(open(f'{P2}/outp/{k}.prog.json')); meta = json.load(open(f'{MD}/{k}.meta.json'))
    raw = json.load(open(f'{P2}/outp/{k}.json')); res = pr['res']; ck = meta['check']
    ok = lambda r: not r['prog'] and r.get('j', {}).get('ok')
    S = lambda r: [{'n': ck.get(str(s.get('s')), {}).get('name', str(s.get('s'))), 'q': str(s.get('q', ''))[:400]} for s in r.get('src') or []]
    T = lambda r: {'t': r['t'], 's': S(r)}
    card = {'sum': [T(r) for r in res if r['sec'] == '요약' and ok(r)], 'parts': [], 'bg': [T(r) for r in res if r['sec'] == '배경' and ok(r)],
            'flow': [T(r) for r in res if r['sec'] == '흐름' and ok(r)], 'deb': []}
    for n in sorted({r['part'] for r in res if 'part' in r}):
        e = [r for r in res if r.get('part') == n and r['sec'] == '쉬운']
        if not e or not e[0].get('lit'): continue
        mean_ok = [T(r) for r in res if r.get('part') == n and r['sec'] == '의미' and ok(r)]
        if ok(e[0]):
            easy_t = e[0]['t']
        elif mean_ok:
            # 쉬운 풀이만 탈락하고 의미 문장들은 통과한 경우: 토막 직역과 통과한 의미가 통째로 날아가지 않도록 직역으로 안전 대체
            easy_t = e[0]['lit']
        else:
            continue
        card['parts'].append({'lit': e[0]['lit'], 'easy': easy_t, 'warn': bool(e[0].get('warn')), 'mean': mean_ok})
    gl = [r for r in res if r['sec'] == '갈림' and ok(r)]
    for i in sorted({r['di'] for r in gl}):
        rs = [r for r in gl if r['di'] == i]
        if len(rs) >= 2: card['deb'].append({'issue': rs[0]['issue'], 'views': [T(r) for r in rs]})
    if not card['deb']:
        for p in card['parts']: p['warn'] = False
    tot = len(res); bad = sum(1 for r in res if not ok(r))
    card['m'] = raw.get('model'); card['d'] = datetime.datetime.now(datetime.UTC).replace(tzinfo=None).strftime('%Y-%m-%d'); card['n'] = [tot - bad, tot]
    prod_p = f'{P2}/prod/{k}.json'
    if not (card['sum'] or card['parts']) and os.path.exists(prod_p):
        print(f'  새 카드 빈칸 → 기존 카드 유지 {k}', flush=True)
        return load(prod_p)
    save(prod_p, card)
    if os.path.exists(f'{P2}/prod/sent.json'):
        st = set(load(f'{P2}/prod/sent.json'))
        if k in st:
            st.discard(k); save(f'{P2}/prod/sent.json', sorted(st))
    return card

def upload(b, c):
    keys = sorted(f[:-5] for f in os.listdir(f'{P2}/prod') if f.endswith('.json') and f.count('_') == 2)
    sent = set(json.load(open(f'{P2}/prod/sent.json'))) if os.path.exists(f'{P2}/prod/sent.json') else set()
    todo = [k for k in keys if k not in sent]
    for i in range(0, len(todo), 8):
        part = todo[i:i + 8]
        r = api({'step': 'mp-put', 'q': 'x', 'items': [{'b': int(k.split('_')[0]), 'c': int(k.split('_')[1]), 'v': int(k.split('_')[2]), 'card': json.load(open(f'{P2}/prod/{k}.json'))} for k in part]})
        if r.get('ok'): sent |= set(part); save(f'{P2}/prod/sent.json', sorted(sent))
        else: print('  올리기 실패', str(r)[:200], flush=True); return

SKIP = set()
def write_group(b, c, vs, model):
    txt, metas = G.build_group(b, c, vs); g = gtag(b, c, vs)
    open(f'{P2}/ing/{g}.txt', 'w').write(txt)
    for x, m in metas.items(): save(f'{MD}/{b}_{c}_{x}.meta.json', m)
    d = lab(open(f'{P2}/sys_write2g.txt').read(), txt, [model], mx=30000, effort='high', tag='p_' + g)
    out = d.get('out') if isinstance(d.get('out'), dict) else None
    if isinstance(out, dict) and not isinstance(out.get('verses'), list) and (isinstance(out.get('parts'), list) or isinstance(out.get('summary'), list)):
        out = {'verses': [{**out, 'v': out.get('v') or vs[0]}]}
    if not (out and isinstance(out.get('verses'), list)):
        err = json.dumps(d, ensure_ascii=False); print('  쓰기 실패', g, model, err[:240], flush=True)
        if ('429' in err and 'PerDay' in err) or 'per-day' in err or 'per day' in err.lower() or '오늘 한도' in err: skip_add(model); return 'quota'
        if 'JSON 아님' in err or '읽지 못' in err or out is not None: return 'fail'
        return 'busy'
    got = []
    for x in out['verses']:
        try: v = int(x.get('v', 0))
        except Exception: continue
        if v in vs:
            # 4-1: 빈 칸 방지 — 요약·배경·흐름·토막이 비어 있으면 불완전 응답으로 간주
            if not (x.get('summary') and x.get('background') and x.get('flow') and x.get('parts')):
                print(f'  빈 칸 있음 {b}_{c}_{v} ({d.get("model")}) → 다시 쓰기 대상', flush=True); continue
            save(f'{P2}/outp/{b}_{c}_{v}.json', {'card': x, 'model': d.get('model'), 's': d['_s']}, indent=1); got.append(v)
    print(f'  {g} {d.get("model")} {d["_s"]}s 받은 절 {got}', flush=True)
    if not got: return 'fail'
    if set(got) == set(vs): open(f'{P2}/ing/{g}.txt', 'w').write('')
    return 'ok'

def write_any(b, c, g, cl):
    # 7. GLM 속도 조절: 검사 대기열이 쌓이면 GLM 쓰기를 잠시 멈춰 검사 속도에 맞춤
    if WID == 'or' or all(m.startswith('or:') for m in GOOD):
        while pending_judge_count() >= 12:
            print(f'  검사 대기열 {pending_judge_count()}절 → GLM 쓰기 잠시 멈춤(60s)', flush=True)
            nap(60)
    res = []
    for m in GOOD:
        if m in SKIP or is_skipped(m): SKIP.add(m); continue
        if m.startswith('or:') and pending_judge_count() >= 12: continue
        tick(); open(cl, 'w').write(WID)
        r = write_group(b, c, g, m)
        if r == 'ok': return 'ok'
        if r == 'quota': SKIP.add(m); skip_add(m); continue
        res.append(r)
    if not res: return 'quota'
    return 'busy' if 'busy' in res else 'fail'

def run_prog_checks(b, c, vs):
    for v in vs:
        k = f'{b}_{c}_{v}'; pj, oj = f'{P2}/outp/{k}.prog.json', f'{P2}/outp/{k}.json'
        if not os.path.exists(oj): continue
        if os.path.exists(pj) and os.path.getmtime(pj) >= os.path.getmtime(oj): continue
        try: C.run(k)
        except Exception as e: print('  검사 오류', v, type(e).__name__, e, flush=True)

def write_one_group(b, c, g):
    for attempt in range(3):
        need = [v for v in g if not os.path.exists(f'{P2}/outp/{b}_{c}_{v}.json')]
        if not need: break
        cl = f'{P2}/ing/{gtag(b, c, g)}.claim'
        if os.path.exists(cl) and time.time() - os.path.getmtime(cl) < 1800 and open(cl).read() != WID: return 'claimed'
        r = write_any(b, c, need, cl)
        try: os.remove(cl)
        except Exception: pass
        if r == 'quota': return r
        if r in ('busy', 'fail') and attempt < 2:
            time.sleep(8 * (attempt + 1)); continue
        if r in ('busy', 'fail'): return r
    run_prog_checks(b, c, g)
    return 'ok' if all(os.path.exists(f'{P2}/outp/{b}_{c}_{v}.prog.json') for v in g) else 'fail'

_LIVE_CHAP = {}
def live_chap(b, c):
    if (b, c) not in _LIVE_CHAP:
        _LIVE_CHAP[(b, c)] = api({'step': 'mp-get', 'q': 'x', 'b': b, 'c': c}).get('v') or {}
    return _LIVE_CHAP[(b, c)]

def defect_groups(which):
    # 6. 결함 카드 다시 쓰기: p1(n[0]==0 44장) 최우선, p2(반쪽 카드) 1단계와 병행
    rw = rew_set()
    by_bc = {}
    for k in DEFECTS.get(which, []):
        if k in rw: continue
        b, c, v = map(int, k.split('_'))
        by_bc.setdefault((b, c), []).append(v)
    out = []
    for (b, c), vs in sorted(by_bc.items()):
        vs = sorted(vs)
        for i in range(0, len(vs), 4):
            out.append((b, c, vs[i:i + 4]))
    return out

def rewrite_defect_group(b, c, vs):
    lits_ok = set(getlit(b, c))
    valid_vs = []
    snap = DEFECTS.get('snap', {})
    lv = live_chap(b, c)
    for v in vs:
        k = f'{b}_{c}_{v}'
        if v not in lits_ok: continue
        cur_live = lv.get(str(v))
        # 덮어쓰기 규칙: 서버 카드가 우리가 올린 그대로일 때만 덮어쓰기 (수동 편집 보존)
        if cur_live and snap.get(k) and card_hash(cur_live) != snap[k]:
            print(f'  수동 편집 감지 → 보존 {k}', flush=True)
            rew_add([k]); continue
        valid_vs.append(v)
    if not valid_vs:
        rew_add([f'{b}_{c}_{v}' for v in vs]); return 'ok'
    # 새 카드가 검사를 통과해 final() 될 때까지 기존 prod/{k}.json 은 지우지 않고 보존 (6번 안전 규칙)
    for v in valid_vs:
        k = f'{b}_{c}_{v}'
        for fn in (f'{P2}/outp/{k}.json', f'{P2}/outp/{k}.prog.json'):
            if os.path.exists(fn): os.remove(fn)
    r = write_one_group(b, c, valid_vs)
    if r == 'ok':
        rew_add([f'{b}_{c}_{v}' for v in valid_vs])
    return r

def recheck_neg_and_26b():
    # 1) recheck_neg + 2) 5-4: gemma-4-26b-a4b-it가 한 j1 판정은 gemma-4-31b-it로 다시 돌리기
    defect_all = set(DEFECTS.get('p1', [])) | set(DEFECTS.get('p2', []))
    # arch/mp 안의 파일 중 26b가 판정한 파일(결함 카드 재작성 대상 제외)을 outp로 꺼냄
    arch_dir = os.path.expanduser('~/_t/arch/mp')
    if os.path.isdir(arch_dir):
        for tf in sorted(glob.glob(f'{arch_dir}/*.tar.xz')):
            try:
                with tarfile.open(tf, 'r:xz') as t:
                    progs = [m for m in t.getmembers() if m.name.endswith('.prog.json')]
                    need_extract = []
                    for m in progs:
                        k = os.path.basename(m.name)[:-10]
                        if k in defect_all or os.path.exists(f'{P2}/outp/{k}.prog.json'): continue
                        pr = json.load(t.extractfile(m))
                        if any((r.get('j1') or {}).get('model') == 'gemma-4-26b-a4b-it' for r in pr.get('res', [])):
                            need_extract.append(k)
                    if need_extract:
                        for m in t.getmembers():
                            for k in need_extract:
                                if os.path.basename(m.name) in (f'{k}.json', f'{k}.prog.json'):
                                    t.extract(m, P2)
            except Exception: pass
    recheck_by_bc = {}
    for f in sorted(glob.glob(f'{P2}/outp/*.prog.json')):
        k = os.path.basename(f)[:-10]
        if k in defect_all: continue
        pr = load(f); changed = False
        for r in pr['res']:
            if r['sec'] == '쉬운' and C.NEG_MSG in r['prog'] and not C.neg_diff(r['lit'], r['t']):
                r['prog'] = [w for w in r['prog'] if w != C.NEG_MSG]
                if not r['prog']: changed = True
            if (r.get('j1') or {}).get('model') == 'gemma-4-26b-a4b-it':
                r.pop('j1', None); r.pop('j', None); changed = True
            if (r.get('j2') or {}).get('model') == 'groq:openai/gpt-oss-120b' and not (r.get('j2') or {}).get('ok') and (r.get('j1') or {}).get('ok'):
                r.pop('j2', None); r.pop('j', None); changed = True
        if not changed: continue
        b, c, v = map(int, k.split('_'))
        pj = f'{P2}/prod/{k}.json'
        if os.path.exists(pj):
            if k in sent_set():
                live = live_chap(b, c).get(str(v))
                if live and live != load(pj): continue
                sent = set(sent_set()); sent.discard(k); save(f'{P2}/prod/sent.json', sorted(sent))
            os.remove(pj)
        save(f, pr, indent=1)
        recheck_by_bc.setdefault((b, c), []).append(v)
        print('  재검사 등록(26b/gpt-oss/neg)', k, flush=True)
    for (b, c), rvs in sorted(recheck_by_bc.items()):
        rvs = sorted(set(rvs))
        for i in range(0, len(rvs), 4):
            chunk = rvs[i:i + 4]
            open(f'{P2}/ing/{gtag(b, c, chunk)}.txt', 'w').write('')

def judge_loop():
    recheck_neg_and_26b()
    ensure_meta()
    fails = {}
    while True:
        did = 0
        ensure_meta()
        gs = []
        for f in glob.glob(f'{P2}/ing/*_*_*.txt'):
            p = parse_ing(f)
            if p: gs.append(p)
        j2_ready = []
        touched_chaps = set()
        for b, c, vs_raw in sorted(gs):
            g_key = (b, c, tuple(vs_raw))
            vs = [v for v in vs_raw if os.path.exists(f'{P2}/outp/{b}_{c}_{v}.prog.json') and meta_ok(f'{b}_{c}_{v}')]
            todo = [v for v in vs if not os.path.exists(f'{P2}/prod/{b}_{c}_{v}.json') and f'{b}_{c}_{v}' not in sent_set()]
            if not todo: continue
            tick()
            # 5-1: 구글 j1을 먼저 실행
            ok1 = jrun_j1(b, c, todo, LIGHT + BACKUP, 24000, chunk=15, par=2, tries=3, effort='low')
            if not ok1 and fails.get(g_key, 0) >= 1:
                ok1 = jrun_j1(b, c, todo, BACKUP, 24000, chunk=20, tries=2, effort='high')
            if ok1:
                for v in todo: j2_ready.append((b, c, v))
                touched_chaps.add((b, c))
            else:
                fails[g_key] = fails.get(g_key, 0) + 1
            # 그룹이 너무 많이 쌓이기 전에 6그룹마다 j2 일괄 실행
            if len(j2_ready) >= 16:
                jrun_j2_multi(j2_ready)
                for fb, fc, fv in j2_ready:
                    if finalize_verse_if_ready(fb, fc, fv): did += 1
                upload(0, 0)
                j2_ready = []
        if j2_ready:
            jrun_j2_multi(j2_ready)
            for fb, fc, fv in j2_ready:
                if finalize_verse_if_ready(fb, fc, fv): did += 1
            upload(0, 0)
        for b, c in sorted(touched_chaps):
            try: pack(b, c)
            except Exception as e: print('  묶기 오류', e, flush=True)
        if not did: nap(45)

if __name__ == '__main__':
    ensure_meta()
    if 'judge' in sys.argv: judge_loop()
    order = [(b, c) for b in range(39, 66) for c in range(1, len(KB[b]) + 1)]
    while True:
        st = 'done'
        # 6. 최우선: n[0]==0 44장(p1) 먼저 다시 쓰기
        p1_gs = defect_groups('p1')
        if p1_gs and WID != 'or':
            for b, c, vs in p1_gs:
                tick()
                print(f'{datetime.datetime.now(datetime.UTC).replace(tzinfo=None):%m-%d %H:%M} [빈카드 재작성] {b}_{c} {vs}', flush=True)
                st = rewrite_defect_group(b, c, vs)
                if st in ('quota', 'busy'): break
                if st == 'fail': nap(20)
            if st in ('quota', 'busy'):
                nap(180); continue
        # 1단계(A 라벨) 진행 + 반쪽 카드(p2) 병행
        p2_gs = defect_groups('p2')
        p2_idx = 0
        a_written = 0
        for b, c in order:
            n = len(KB[b][c - 1])
            if all(done(b, c, v) for v in range(1, n + 1)): continue
            tick()
            vs = getlit(b, c)
            if not vs: st = 'done'; break   # 직역이 아직 없는 장
            gs = groups_a(b, c, vs)
            if not gs: continue
            print(f'{datetime.datetime.now(datetime.UTC).replace(tzinfo=None):%m-%d %H:%M} {b}_{c} (A묶음 {len(gs)}개)', flush=True)
            for g in gs:
                if all(done(b, c, v) for v in g): continue
                tick()
                st = write_one_group(b, c, g)
                if st in ('quota', 'busy'): break
                if st == 'fail': nap(30); continue
                if st == 'ok':
                    a_written += 1
                    # A 묶음 2개마다 반쪽 카드(p2) 1묶음 병행 재작성
                    if WID != 'or' and a_written % 2 == 0 and p2_idx < len(p2_gs):
                        db, dc, dvs = p2_gs[p2_idx]; p2_idx += 1
                        print(f'{datetime.datetime.now(datetime.UTC).replace(tzinfo=None):%m-%d %H:%M} [반쪽카드 병행] {db}_{dc} {dvs}', flush=True)
                        rewrite_defect_group(db, dc, dvs)
            if st in ('quota', 'busy'): break
        # 만약 1단계 A절이 직역 대기 등으로 멈췄는데 p2(반쪽 카드)가 남아 있으면 이어서 진행
        if st == 'done' and WID != 'or' and p2_idx < len(p2_gs):
            for db, dc, dvs in p2_gs[p2_idx:]:
                tick()
                print(f'{datetime.datetime.now(datetime.UTC).replace(tzinfo=None):%m-%d %H:%M} [반쪽카드 재작성] {db}_{dc} {dvs}', flush=True)
                st = rewrite_defect_group(db, dc, dvs)
                if st in ('quota', 'busy'): break
        nxt = datetime.datetime.now(datetime.UTC).replace(tzinfo=None).replace(hour=0 if GOOD[0].startswith('or:') else 8, minute=5, second=0, microsecond=0)
        if nxt <= datetime.datetime.now(datetime.UTC).replace(tzinfo=None): nxt += datetime.timedelta(days=1)
        wait = (nxt - datetime.datetime.now(datetime.UTC).replace(tzinfo=None)).total_seconds() if st == 'quota' else ((600 if GOOD[0].startswith('or:') else 180) if st == 'busy' else 1800)
        print(f'쉼 {st} {int(wait/60)}분', flush=True); nap(wait)
