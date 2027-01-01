# 💡 말씀 풀이 본 생산: 4절 묶음 쓰기(좋은 AI) → 프로그램 검사 → 구글 j1 검사 → Groq j2 검사 → 최종 카드 (prod/) → 서버 올리기(mp-put)
import json, os, re, sys, subprocess, time, datetime, threading, hashlib, glob, tarfile
from concurrent.futures import ThreadPoolExecutor
sys.path.insert(0, os.path.expanduser('~/_t/pilot')); sys.path.insert(0, os.path.expanduser('~/_t/pilot2'))
os.environ['MIND'] = '.cache/ing';   # meta(자료 묶음)는 다시 만들 수 있으니 저장 제외 폴더에 (용량)
os.environ['OUTD'] = 'outp'
from ext import lab, is_skipped, skip_add   # groq:/or: 는 직접, 나머지는 서버 경유 구글
import buildg as G, check2 as C, orig_ko as OKO
P2 = os.path.expanduser('~/_t/pilot2'); KEY = open(os.path.expanduser('~/_t/lab.key')).read().strip()
KB = json.load(open(os.path.expanduser('~/sk-bible/nkrv.json')))
GOOD = os.environ.get('GOOD', 'gemini-4-helium,gemini-3.8-flash,gemini-3-flash-preview,gemini-3.6-flash,gemini-3.5-flash,gemini-3.5-flash-lite,or:z-ai/glm-5.3:free').split(',')   # 12/23 직역(2,740절·눅20)이 크게 앞서 있어 좋은 구글 모델 5개를 💡 쓰기에 투입
LIGHT = ['gemma-4-31b-it']   # 구글 엄격 검사(j1) · stream 켜서 125초 끊김(524) 방지 (26B는 검사가 약해 제외)
BACKUP = ['gemini-4-helium', 'gemini-3.5-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite']   # gemma 가 두 번째에도 못 끝낸 묶음만 (15함정+실제탈락 100% 통과한 엄격 모델들)
SECOND = ['groq:qwen/qwen3.8-27b', 'groq:openai/gpt-oss-120b']   # 두 번째 검사관(j2): Qwen 다 쓰면 Groq GPT-OSS 120B (@cf 제외 — 앱 AI 한도 보호)
WID = os.environ.get('WID', 'he')
STAGE = os.environ.get('STAGE', 'A')   # 1단계: A 라벨(고등학생도 어려운 절)만 진행
LEVELS = json.load(open(f'{P2}/levels.json')) if os.path.exists(f'{P2}/levels.json') else {}
DEFECTS = json.load(open(f'{P2}/defects.json')) if os.path.exists(f'{P2}/defects.json') else {'p1': [], 'p2': [], 'snap': {}}
MD = f'{P2}/.cache/ing'
for d in ('ing', 'outp', 'prod', 'cache', '.cache/ing'): os.makedirs(f'{P2}/{d}', exist_ok=True)
EXTRA_DEF_F = f'{P2}/cache/extra_defects.json'
if os.path.exists(EXTRA_DEF_F):
    try:
        _ed = json.load(open(EXTRA_DEF_F))
        for _which in ('p1', 'p2'):
            for _k in _ed.get(_which, []):
                if _k not in DEFECTS.get(_which, []): DEFECTS.setdefault(_which, []).append(_k)
        _p1_set = set(DEFECTS.get('p1', []))
        DEFECTS['p2'] = [x for x in DEFECTS.get('p2', []) if x not in _p1_set]
        DEFECTS.setdefault('snap', {}).update(_ed.get('snap', {}))
    except Exception: pass

GATE_TRIES_F = f'{P2}/cache/gate_tries.json'
def gate_cap_reached(k):
    if not os.path.exists(GATE_TRIES_F): return False
    try: return int(json.load(open(GATE_TRIES_F)).get(k, 0)) >= 3
    except Exception: return False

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
    have = {}; cnt = 0
    for f in sorted(glob.glob(f'{P2}/ing/*_*_*.txt')):
        p = parse_ing(f)
        if not p: continue
        b, c, vs = p
        if all(meta_ok(f'{b}_{c}_{v}') for v in vs): continue
        if (b, c) not in have: have[(b, c)] = set(getlit(b, c))
        if not have[(b, c)]: continue
        _, metas = G.build_group(b, c, vs)
        for x, mm in metas.items():
            if mm.get('lit'): save(f'{MD}/{b}_{c}_{x}.meta.json', mm)
        cnt += 1
    if cnt: print(f'  meta 다시 만듦 ({cnt}묶음)', flush=True)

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
def rew_remove(ks):
    s = set(rew_set()) - set(ks)
    save(f'{P2}/prod/rewritten.json', sorted(s))

J2_EXH_F = '/tmp/j2_exhausted.json'
J2_DAY_F = f'{P2}/cache/j2_exhausted_day.json'
def mark_j2_exhausted():
    now = datetime.datetime.now(datetime.UTC).replace(tzinfo=None)
    day = now.strftime('%Y-%m-%d')
    ts = now.strftime('%Y-%m-%d %H:%M:%S UTC')
    if os.path.exists(J2_DAY_F):
        try:
            d0 = load(J2_DAY_F)
            if d0.get('day') == day and d0.get('ts'): ts = d0['ts']
        except Exception: pass
    save(J2_DAY_F, {'day': day, 'ts': ts})
    save(J2_EXH_F, {'day': day, 'ts': ts})
    return ts

def is_j2_exhausted():
    now = datetime.datetime.now(datetime.UTC).replace(tzinfo=None)
    day = now.strftime('%Y-%m-%d')
    if os.path.exists(J2_EXH_F):
        try:
            if load(J2_EXH_F).get('day') == day: return True
        except Exception: pass
    return False

def restore_unfinalized_baks():
    restored = []
    sent = set(sent_set())
    for bf in glob.glob(f'{P2}/prod/*.bak.json'):
        k = os.path.basename(bf)[:-9]
        pf = f'{P2}/prod/{k}.json'
        if not os.path.exists(pf):
            os.replace(bf, pf)
            sent.add(k)
            restored.append(k)
    if restored:
        save(f'{P2}/prod/sent.json', sorted(sent))
        rew_remove(restored)
        print(f'  미완료 재작성 기존 카드 복원 {len(restored)}건: {restored[:8]}', flush=True)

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
def clean_exit(msg):
    restore_unfinalized_baks()
    try: upload(0, 0)
    except Exception: pass
    print(msg, flush=True)
    sys.exit(0)

def tick():
    if is_j2_exhausted() and 'judge' not in sys.argv and 'sample10' not in sys.argv and 'init_v3' not in sys.argv:
        ts = load(J2_EXH_F).get('ts', '') if os.path.exists(J2_EXH_F) else ''
        clean_exit(f'j2 오늘 한도 다 씀 ({ts}) → 쓰기 멈추고 정상 종료(exit 0)')
    if DEADLINE and time.time() >= DEADLINE:
        clean_exit('시간 끝 → 통과 카드 확인 후 다음 실행에서 이어서(exit 0)')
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
    for v in vs:
        if os.path.exists(f'{P2}/outp/{b}_{c}_{v}.json') and not os.path.exists(f'{P2}/outp/{b}_{c}_{v}.prog.json'):
            try: C.run(f'{b}_{c}_{v}')
            except Exception: pass
    todo_a = [v for v in vs if is_target(b, c, v) and not done(b, c, v) and not gate_cap_reached(f'{b}_{c}_{v}') and not os.path.exists(f'{P2}/outp/{b}_{c}_{v}.prog.json')]
    return [todo_a[i:i + 4] for i in range(0, len(todo_a), 4)]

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
        if t: time.sleep(30 * t)
        d = lab(sysj, '\n'.join(lines), models, mx=mx, effort=effort, tag=tag)
        od = d.get('out') if isinstance(d.get('out'), dict) else {}
        out = od.get('r') or od.get('v') or od.get('results')
        by = {int(x['i']): x for x in (out if isinstance(out, list) else []) if isinstance(x, dict) and str(x.get('i', '')).isdigit()}
        if all(n in by for n in range(1, len(part) + 1)):
            return by, d
        print('  검사 실패', tag, f'{len(by)}/{len(part)}', json.dumps(d, ensure_ascii=False)[:400], flush=True)
        if d.get('error') == '오늘 한도 다 씀':
            if str(tag).startswith('j2_'):
                ts = mark_j2_exhausted()
                print(f'  [j2 한도 소진] 오늘 한도 다 씀 (소진 시각: {ts})', flush=True)
            break
    return None, d if 'd' in locals() else {}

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
        if idx > 0: time.sleep(15)
        success = False
        for csz in (12, 10, 8):
            if is_j2_exhausted(): break
            part = ents[idx:idx + csz]
            by, d = _call_judge_chunk(sysj, part, SECOND, mx=2048, effort='low', tag=f'j2_bat_{idx}_{csz}', tries=2)
            if by:
                used_m = d.get('model') or ''
                # 5-3: gpt-oss 불합격 문장은 qwen(또는 BACKUP)으로 재확인하여 멀쩡한 문장 오판 방지
                if 'gpt-oss' in used_m:
                    rej_ns = [n for n in range(1, len(part) + 1) if not (by[n].get('ok') is True or str(by[n].get('ok')).lower() == 'true')]
                    if rej_ns:
                        sub_part = [part[n - 1] for n in rej_ns]
                        re_models = ['groq:qwen/qwen3.8-27b'] + BACKUP
                        by_re, d_re = _call_judge_chunk(sysj, sub_part, re_models, mx=2048, effort='low', tag=f'j2_re_{idx}', tries=2)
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
        if is_j2_exhausted():
            all_ok = False; break
    return all_ok

_LIT_MAP_CACHE = {}
def _get_lit_str(b, c, v, cd):
    if (b, c) not in _LIT_MAP_CACHE:
        try:
            _LIT_MAP_CACHE[(b, c)] = G.lits(b, c) or {}
        except Exception:
            _LIT_MAP_CACHE[(b, c)] = {}
    lm = _LIT_MAP_CACHE[(b, c)]
    ent = lm.get(str(v)) or lm.get(v)
    if isinstance(ent, dict) and ent.get('lit'):
        return ent['lit']
    if isinstance(ent, str) and ent:
        return ent
    return ' '.join((p.get('lit') or '').strip() for p in (cd.get('parts') or []))

def fix_card_habit_ko(cd, b=None, c=None, v=None):
    if not isinstance(cd, dict): return False
    changed = False
    if b is not None and c is not None and v is not None:
        try:
            kor = KB[b][c - 1][v - 1]
            lit = _get_lit_str(b, c, v, cd)
            ucd = OKO.transform_card(cd, b, c, v, kor, str(lit or ''))
            if ucd != cd:
                cd.clear(); cd.update(ucd); changed = True
        except Exception:
            pass
    for sec in ('sum', 'bg', 'flow'):
        for item in (cd.get(sec) or []):
            if not isinstance(item, dict): continue
            old = item.get('t', '')
            new = C.fix_habit_ko(old)
            if new != old: item['t'] = new; changed = True
    for p in (cd.get('parts') or []):
        if not isinstance(p, dict): continue
        old_e = p.get('easy', '')
        new_e = C.fix_habit_ko(old_e)
        if new_e != old_e: p['easy'] = new_e; changed = True
        for m in (p.get('mean') or []):
            if not isinstance(m, dict): continue
            old_m = m.get('t', '')
            new_m = C.fix_habit_ko(old_m)
            if new_m != old_m: m['t'] = new_m; changed = True
    for d in (cd.get('deb') or []):
        if not isinstance(d, dict): continue
        old_i = d.get('issue', '')
        new_i = C.fix_habit_ko(old_i)
        if new_i != old_i: d['issue'] = new_i; changed = True
        for vw in (d.get('views') or []):
            if not isinstance(vw, dict): continue
            old_v = vw.get('t', '')
            new_v = C.fix_habit_ko(old_v)
            if new_v != old_v: vw['t'] = new_v; changed = True
    return changed

def card_gate_check(card, expected_parts=None):
    sums = [x for x in (card.get('sum') or []) if isinstance(x, dict) and (x.get('t') or '').strip()]
    sum_chars = sum(len((x.get('t') or '').strip()) for x in sums)
    bgs = [x for x in (card.get('bg') or []) if isinstance(x, dict) and (x.get('t') or '').strip()]
    flows = [x for x in (card.get('flow') or []) if isinstance(x, dict) and (x.get('t') or '').strip()]
    parts = [p for p in (card.get('parts') or []) if isinstance(p, dict) and (p.get('lit') or '').strip()]
    reasons = []
    if len(sums) < 3 or sum_chars < 260:
        reasons.append(f'깊은이해 {len(sums)}문장/{sum_chars}자')
    if len(bgs) < 1:
        reasons.append('맥락 0문장')
    if len(flows) < 1:
        reasons.append('흐름 0문장')
    if not parts:
        reasons.append('parts 0개')
    else:
        if expected_parts is not None and len(parts) < expected_parts:
            reasons.append(f'토막누락 {len(parts)}/{expected_parts}개')
        if any(not (p.get('easy') or '').strip() or C.norm(p.get('easy', '')) == C.norm(p.get('lit', '')) for p in parts):
            reasons.append('쉬운풀이 직역복제/누락')
        if any(len([m for m in (p.get('mean') or []) if isinstance(m, dict) and (m.get('t') or '').strip()]) < 1 for p in parts):
            reasons.append('토막의미 0문장')
    return (len(reasons) == 0), ', '.join(reasons)

def prog_can_survive_gate(pr):
    res = (pr or {}).get('res') or []
    if not res: return False
    alive = lambda r: not r.get('prog') and (not r.get('j1') or r['j1'].get('ok')) and (not r.get('j2') or r['j2'].get('ok'))
    sums = [r for r in res if r.get('sec') == '요약' and alive(r)]
    sum_chars = sum(len((r.get('t') or '').strip()) for r in sums)
    bgs = [r for r in res if r.get('sec') == '배경' and alive(r)]
    flows = [r for r in res if r.get('sec') == '흐름' and alive(r)]
    part_ns = sorted({r['part'] for r in res if 'part' in r and r.get('sec') == '쉬운' and (r.get('lit') or '').strip()})
    if len(sums) < 3 or sum_chars < 260 or len(bgs) < 1 or len(flows) < 1 or not part_ns:
        return False
    for n in part_ns:
        e = [r for r in res if r.get('part') == n and r.get('sec') == '쉬운' and alive(r) and (r.get('t') or '').strip() and C.norm(r.get('t', '')) != C.norm(r.get('lit', ''))]
        m = [r for r in res if r.get('part') == n and r.get('sec') == '의미' and alive(r) and (r.get('t') or '').strip()]
        if not e or not m:
            return False
    return True

def finalize_verse_if_ready(b, c, v):
    k = f'{b}_{c}_{v}'; pr = load(f'{P2}/outp/{k}.prog.json')
    if not prog_can_survive_gate(pr):
        return bool(final(b, c, v))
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
    return bool(final(b, c, v))

def final(b, c, v):
    k = f'{b}_{c}_{v}'; pr = json.load(open(f'{P2}/outp/{k}.prog.json')); meta = json.load(open(f'{MD}/{k}.meta.json'))
    raw = json.load(open(f'{P2}/outp/{k}.json')); res = pr['res']; ck = meta['check']
    ok = lambda r: not r['prog'] and r.get('j', {}).get('ok')
    S = lambda r: [{'n': ck.get(str(s.get('s')), {}).get('name', str(s.get('s'))), 'q': str(s.get('q', ''))[:400]} for s in r.get('src') or []]
    T = lambda r: {'t': C.fix_habit_ko(r['t']), 's': S(r)}
    card = {'sum': [T(r) for r in res if r['sec'] == '요약' and ok(r)], 'parts': [], 'bg': [T(r) for r in res if r['sec'] == '배경' and ok(r)],
            'flow': [T(r) for r in res if r['sec'] == '흐름' and ok(r)], 'deb': []}
    all_part_ns = sorted({r['part'] for r in res if 'part' in r and r.get('sec') == '쉬운' and (r.get('lit') or '').strip()})
    for n in all_part_ns:
        e = [r for r in res if r.get('part') == n and r['sec'] == '쉬운']
        if not e or not e[0].get('lit'): continue
        mean_ok = [T(r) for r in res if r.get('part') == n and r['sec'] == '의미' and ok(r)]
        if ok(e[0]) and C.norm(e[0].get('t', '')) != C.norm(e[0].get('lit', '')) and mean_ok:
            easy_t = C.fix_habit_ko(e[0]['t'])
        else:
            continue
        card['parts'].append({'lit': e[0]['lit'], 'easy': easy_t, 'warn': bool(e[0].get('warn')), 'mean': mean_ok})
    gl = [r for r in res if r['sec'] == '갈림' and ok(r)]
    for i in sorted({r['di'] for r in gl}):
        rs = [r for r in gl if r['di'] == i]
        if len(rs) >= 2: card['deb'].append({'issue': C.fix_habit_ko(rs[0]['issue']), 'views': [T(r) for r in rs]})
    if not card['deb']:
        for p in card['parts']: p['warn'] = False
    fix_card_habit_ko(card, b, c, v)
    tot = len(res); bad = sum(1 for r in res if not ok(r))
    card['m'] = raw.get('model'); card['d'] = datetime.datetime.now(datetime.UTC).replace(tzinfo=None).strftime('%Y-%m-%d'); card['n'] = [tot - bad, tot]
    sum_chars = sum(len((x.get('t') or '').strip()) for x in card['sum'])
    prod_p = f'{P2}/prod/{k}.json'
    bak_p = f'{P2}/prod/{k}.bak.json'
    ok_gate, gate_why = card_gate_check(card, expected_parts=len(all_part_ns))
    if not ok_gate:
        gt = load(GATE_TRIES_F) if os.path.exists(GATE_TRIES_F) else {}
        gt[k] = int(gt.get(k, 0)) + 1
        save(GATE_TRIES_F, gt)
        if os.path.exists(bak_p):
            print(f'  [최종확정 게이트 차단] {b}_{c} ({k}) 재작성 실패 (시도 {gt[k]}/3) — 검사 탈락 {bad}/{tot} ({gate_why} → 기존 카드 복원)', flush=True)
            os.replace(bak_p, prod_p)
            sent = set(sent_set()); sent.add(k); save(f'{P2}/prod/sent.json', sorted(sent))
            rew_remove([k])
        else:
            print(f'  [최종확정 게이트 차단] {b}_{c} ({k}) 신규 확정 보류 (시도 {gt[k]}/3) — 검사 탈락 {bad}/{tot} ({gate_why} → 미완료 유지)', flush=True)
            if gt[k] >= 3:
                print(f'  [최종확정 게이트 3회 상한] {k} — 목록에 남기고 다음으로 이동', flush=True)
        for fn in (f'{P2}/outp/{k}.json', f'{P2}/outp/{k}.prog.json'):
            if os.path.exists(fn):
                try: os.remove(fn)
                except Exception: pass
        return None
    if os.path.exists(bak_p): os.remove(bak_p)
    save(prod_p, card)
    return card

def upload(b, c):
    keys = sorted(f[:-5] for f in os.listdir(f'{P2}/prod') if f.endswith('.json') and not f.endswith('.bak.json') and f.count('_') == 2)
    sent = set(json.load(open(f'{P2}/prod/sent.json'))) if os.path.exists(f'{P2}/prod/sent.json') else set()
    todo = []
    for k in keys:
        if k in sent: continue
        try:
            cd = load(f'{P2}/prod/{k}.json')
            kb, kc, kv = map(int, k.split('_'))
            if fix_card_habit_ko(cd, kb, kc, kv):
                save(f'{P2}/prod/{k}.json', cd, indent=1)
            ok_gate, gate_why = card_gate_check(cd)
            if not ok_gate:
                print(f'  [업로드 방어선 경고] {k}: {gate_why} → mp-put 및 sent 제외', flush=True)
                continue
            todo.append(k)
        except Exception as e:
            print(f'  [업로드 방어선 경고] {k} 읽기 실패 ({e}) → 제외', flush=True)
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
    d = lab(open(f'{P2}/sys_write2g.txt').read(), txt, [model], mx=30000, effort=('medium' if model.startswith('or:') else 'high'), tag='p_' + g)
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
            # 4-1 & [3]: 네 칸 모두 완결 + 쉬운 풀이 직역 복제 금지 + 말씀의 깊은 이해 분량(3~5문장, 300~600자) 확인
            if not (x.get('summary') and x.get('background') and x.get('flow') and x.get('parts')):
                print(f'  빈 칸 있음 {b}_{c}_{v} ({d.get("model")}) → 다시 쓰기 대상', flush=True); continue
            sum_list = [s for s in (x.get('summary') or []) if isinstance(s, dict) and (s.get('t') or '').strip()]
            sum_chars = sum(len((s.get('t') or '').strip()) for s in sum_list)
            bg_list = [s for s in (x.get('background') or []) if isinstance(s, dict) and (s.get('t') or '').strip()]
            fl_list = [s for s in (x.get('flow') or []) if isinstance(s, dict) and (s.get('t') or '').strip()]
            pts = [p for p in (x.get('parts') or []) if isinstance(p, dict) and (p.get('lit') or '').strip()]
            if len(sum_list) < 3 or sum_chars < 260:
                print(f'  깊은 이해 분량 미달 {b}_{c}_{v} ({len(sum_list)}문장/{sum_chars}자, {d.get("model")}) → 다시 쓰기 대상', flush=True); continue
            if len(bg_list) < 2 or len(fl_list) < 2 or not pts:
                print(f'  배경/흐름/토막 분량 미달 {b}_{c}_{v} (배경 {len(bg_list)}/흐름 {len(fl_list)}/토막 {len(pts)}, {d.get("model")}) → 다시 쓰기 대상', flush=True); continue
            if any(not (p.get('easy') or '').strip() or C.norm(p.get('easy', '')) == C.norm(p.get('lit', '')) or not (p.get('meaning') or []) for p in pts):
                print(f'  쉬운풀이 직역복제 또는 토막의미 누락 {b}_{c}_{v} ({d.get("model")}) → 다시 쓰기 대상', flush=True); continue
            save(f'{P2}/outp/{b}_{c}_{v}.json', {'card': x, 'model': d.get('model'), 's': d['_s']}, indent=1); got.append(v)
    print(f'  {g} {d.get("model")} {d["_s"]}s 받은 절 {got}', flush=True)
    if not got: return 'fail'
    if set(got) == set(vs): open(f'{P2}/ing/{g}.txt', 'w').write('')
    return 'ok'

def write_any(b, c, g, cl):
    # [1]-㈎: 60초 무한 대기 제거 — 최대 30초 × 2회까지만 기다리고 대기열이 안 줄면 이 묶음을 건너뛰고 다음 장으로 이동
    if WID in ('or', 'glm') or all(m.startswith('or:') for m in GOOD):
        for _w in range(2):
            if pending_judge_count() < 60: break
            print(f'  검사 대기열 {pending_judge_count()}절 → 30초 대기 ({_w + 1}/2)', flush=True)
            nap(30)
        if pending_judge_count() >= 60:
            print(f'  검사 대기열 {pending_judge_count()}절 → 대기 상한(30s×2) 도달, 이 묶음 건너뛰고 다음 장으로 이동', flush=True)
            return 'skip_queue'
    res = []
    for m in GOOD:
        if m in SKIP or is_skipped(m): SKIP.add(m); continue
        if m.startswith('or:') and pending_judge_count() >= 60: return 'skip_queue'
        tick(); open(cl, 'w').write(WID)
        r = write_group(b, c, g, m)
        if r == 'ok': return 'ok'
        if r == 'quota': SKIP.add(m); skip_add(m); continue
        if r == 'busy': SKIP.add(m)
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
        if r in ('quota', 'skip_queue'): return r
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

def is_defect_pending(k):
    pf = f'{P2}/prod/{k}.json'
    if not os.path.exists(pf): return True
    snap = DEFECTS.get('snap', {})
    if k in snap:
        try: return card_hash(load(pf)) == snap[k]
        except Exception: return True
    return k not in rew_set()

def defect_groups(which):
    # 6. 결함 카드 다시 쓰기: p1(n[0]==0 44장) 최우선, p2(반쪽 카드) 1단계와 병행
    by_bc = {}
    for k in DEFECTS.get(which, []):
        if not is_defect_pending(k) or gate_cap_reached(k): continue
        b, c, v = map(int, k.split('_'))
        by_bc.setdefault((b, c), []).append(v)
    out = []
    for (b, c), vs in sorted(by_bc.items()):
        vs = sorted(vs)
        for i in range(0, len(vs), 4):
            out.append((b, c, vs[i:i + 4]))
    return out

CHAP_REW_TRIES = {}
def rewrite_defect_group(b, c, vs):
    ckey = f'{b}_{c}'
    if CHAP_REW_TRIES.get(ckey, 0) >= 3:
        return 'skip_chap'
    lits_ok = set(getlit(b, c))
    valid_vs = []
    snap = DEFECTS.get('snap', {})
    lv = live_chap(b, c)
    for v in vs:
        k = f'{b}_{c}_{v}'
        if v not in lits_ok: continue
        cur_live = lv.get(str(v))
        if cur_live and snap.get(k) and card_hash(cur_live) != snap[k]:
            print(f'  수동 편집/교체 완료 감지 → 보존 {k}', flush=True)
            rew_add([k]); continue
        valid_vs.append(v)
    if not valid_vs:
        rew_add([f'{b}_{c}_{v}' for v in vs]); return 'ok'
    for v in valid_vs:
        k = f'{b}_{c}_{v}'
        pf_prog = f'{P2}/outp/{k}.prog.json'
        if os.path.exists(pf_prog):
            try:
                pr = load(pf_prog)
                res_l = pr.get('res') or []
                all_judged = all(r.get('prog') or (r.get('j1') and (not r['j1'].get('ok') or r.get('j2'))) for r in res_l)
                if all_judged:
                    for fn in (f'{P2}/outp/{k}.json', pf_prog):
                        if os.path.exists(fn): os.remove(fn)
            except Exception: pass
    while CHAP_REW_TRIES.get(ckey, 0) < 3:
        CHAP_REW_TRIES[ckey] = CHAP_REW_TRIES.get(ckey, 0) + 1
        try_no = CHAP_REW_TRIES[ckey]
        if is_j2_exhausted():
            print(f'  {ckey} 재작성 {try_no}회 실패 {valid_vs} — j2 한도 소진', flush=True)
            if try_no >= 3:
                print(f'  {ckey} 재작성 3회 실패 — j2 한도 소진 (3회 상한 도달, 결함 목록에 남겨 두고 종료)', flush=True)
                ts = load(J2_EXH_F).get('ts', '') if os.path.exists(J2_EXH_F) else ''
                clean_exit(f'j2 오늘 한도 다 씀 ({ts}) → 재작성 멈추고 정상 종료(exit 0)')
            continue
        need_write = [v for v in valid_vs if not os.path.exists(f'{P2}/outp/{b}_{c}_{v}.prog.json')]
        if need_write:
            r = write_one_group(b, c, valid_vs)
            if r != 'ok':
                why = 'j2 한도 소진' if is_j2_exhausted() else ('모델 한도 소진' if r == 'quota' else ('검사 대기열 초과' if r == 'skip_queue' else f'초안/기계검사 실패({r})'))
                print(f'  {ckey} 재작성 {try_no}회 실패 {valid_vs} — {why}', flush=True)
                if try_no >= 3:
                    print(f'  {ckey} 재작성 3회 실패 — {why} (목록에 남겨 두고 다음 장으로 이동)', flush=True)
                if r in ('quota', 'skip_queue'): return r
                continue
        passed_vs = []
        for v in valid_vs:
            k = f'{b}_{c}_{v}'
            pr = load(f'{P2}/outp/{k}.prog.json')
            tot_s = len(pr.get('res') or [])
            bad_s = sum(1 for x in (pr.get('res') or []) if x.get('prog'))
            if not prog_can_survive_gate(pr):
                print(f'  {ckey} ({k}) 재작성 {try_no}회 실패 — 기계검사 4칸 완결 미달 (탈락 {bad_s}/{tot_s})', flush=True)
                for fn in (f'{P2}/outp/{k}.json', f'{P2}/outp/{k}.prog.json'):
                    if os.path.exists(fn): os.remove(fn)
            else:
                passed_vs.append(v)
        if not passed_vs:
            if try_no >= 3:
                print(f'  {ckey} 재작성 3회 실패 — 기계검사 탈락 (목록에 남겨 두고 다음 장으로 이동)', flush=True)
            continue
        ok1 = jrun_j1(b, c, passed_vs, LIGHT + BACKUP, 24000, chunk=15, par=1, tries=2, effort='low')
        if not ok1:
            print(f'  {ckey} 재작성 {try_no}회 실패 {passed_vs} — j1 검사 실패', flush=True)
            if try_no >= 3:
                print(f'  {ckey} 재작성 3회 실패 — j1 검사 실패 (목록에 남겨 두고 다음 장으로 이동)', flush=True)
            continue
        j2_vs = []
        for v in passed_vs:
            k = f'{b}_{c}_{v}'
            pr = load(f'{P2}/outp/{k}.prog.json')
            if not prog_can_survive_gate(pr):
                print(f'  {ckey} ({k}) 재작성 {try_no}회 실패 — j1 후 4칸 완결 미달 (j2 생략)', flush=True)
                for fn in (f'{P2}/outp/{k}.json', f'{P2}/outp/{k}.prog.json'):
                    if os.path.exists(fn): os.remove(fn)
            else:
                j2_vs.append(v)
        if not j2_vs:
            if try_no >= 3:
                print(f'  {ckey} 재작성 3회 실패 — j1 불합격 (목록에 남겨 두고 다음 장으로 이동)', flush=True)
            continue
        jrun_j2_multi([(b, c, v) for v in j2_vs])
        if is_j2_exhausted():
            print(f'  {ckey} 재작성 {try_no}회 실패 {j2_vs} — j2 한도 소진', flush=True)
            if try_no >= 3:
                print(f'  {ckey} 재작성 3회 실패 — j2 한도 소진 (3회 상한 도달, 결함 목록에 남겨 두고 종료)', flush=True)
                ts = load(J2_EXH_F).get('ts', '') if os.path.exists(J2_EXH_F) else ''
                clean_exit(f'j2 오늘 한도 다 씀 ({ts}) → 재작성 멈추고 정상 종료(exit 0)')
            continue
        sent = set(sent_set())
        for v in j2_vs:
            k = f'{b}_{c}_{v}'
            if os.path.exists(f'{P2}/prod/{k}.json') and not os.path.exists(f'{P2}/prod/{k}.bak.json'):
                os.replace(f'{P2}/prod/{k}.json', f'{P2}/prod/{k}.bak.json')
            sent.discard(k)
        save(f'{P2}/prod/sent.json', sorted(sent))
        all_ok = True
        for v in j2_vs:
            k = f'{b}_{c}_{v}'
            finalize_verse_if_ready(b, c, v)
            if is_defect_pending(k):
                all_ok = False
                for fn in (f'{P2}/outp/{k}.json', f'{P2}/outp/{k}.prog.json'):
                    if os.path.exists(fn): os.remove(fn)
            else:
                rew_add([k])
        upload(b, c)
        if all_ok and len(j2_vs) == len(valid_vs):
            return 'ok'
        if try_no >= 3:
            print(f'  {ckey} 재작성 3회 실패 — 검사 탈락 (목록에 남겨 두고 다음 장으로 이동)', flush=True)
    return 'fail'

def recheck_neg_and_26b():
    return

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
    idle_rounds = 0
    while True:
        did = 0
        ensure_meta()
        if all(is_skipped(m) for m in SECOND):
            mark_j2_exhausted()
            for f in sorted(glob.glob(f'{P2}/outp/*.prog.json')):
                k = os.path.basename(f)[:-10]
                if not os.path.exists(f'{P2}/prod/{k}.json') and k not in sent_set():
                    b, c, v = map(int, k.split('_'))
                    if finalize_verse_if_ready(b, c, v): did += 1
            ts = load(J2_EXH_F).get('ts', '') if os.path.exists(J2_EXH_F) else ''
            clean_exit(f'j2 오늘 한도 다 씀 ({ts}) → 통과 카드 확인·업로드 후 judge 즉시 정상 종료(exit 0)')
        gs = []
        for f in glob.glob(f'{P2}/ing/*_*_*.txt'):
            p = parse_ing(f)
            if p: gs.append(p)
        j2_ready = []
        touched_chaps = set()
        for pf in sorted(glob.glob(f'{P2}/outp/*.prog.json')):
            k = os.path.basename(pf)[:-10]
            if os.path.exists(f'{P2}/prod/{k}.json') or k in sent_set() or not meta_ok(k): continue
            pr = load(pf)
            b, c, v = map(int, k.split('_'))
            if not prog_can_survive_gate(pr):
                final(b, c, v)
                continue
            unjudged_j1 = [r for r in pr.get('res', []) if not r.get('prog') and not r.get('j1')]
            need_j2 = [r for r in pr.get('res', []) if not r.get('prog') and (r.get('j1') or {}).get('ok') and not r.get('j2')]
            if not unjudged_j1 and need_j2:
                j2_ready.append((b, c, v))
                touched_chaps.add((b, c))
            elif not unjudged_j1 and not need_j2:
                if finalize_verse_if_ready(b, c, v): did += 1
        if j2_ready:
            jrun_j2_multi(j2_ready)
            for fb, fc, fv in j2_ready:
                if finalize_verse_if_ready(fb, fc, fv): did += 1
            upload(0, 0)
            j2_ready = []
            if is_j2_exhausted():
                ts = load(J2_EXH_F).get('ts', '') if os.path.exists(J2_EXH_F) else ''
                clean_exit(f'j2 오늘 한도 다 씀 ({ts}) → 통과 카드 업로드 완료 후 judge 정상 종료(exit 0)')
        for b, c, vs_raw in sorted(gs):
            if is_j2_exhausted(): break
            g_key = (b, c, tuple(vs_raw))
            vs = [v for v in vs_raw if os.path.exists(f'{P2}/outp/{b}_{c}_{v}.prog.json') and meta_ok(f'{b}_{c}_{v}')]
            todo_raw = [v for v in vs if not os.path.exists(f'{P2}/prod/{b}_{c}_{v}.json') and f'{b}_{c}_{v}' not in sent_set()]
            todo = []
            for v in todo_raw:
                pr_v = load(f'{P2}/outp/{b}_{c}_{v}.prog.json')
                if not prog_can_survive_gate(pr_v):
                    final(b, c, v)
                else:
                    todo.append(v)
            if not todo: continue
            tick()
            # 5-1: 구글 j1을 먼저 실행
            ok1 = jrun_j1(b, c, todo, LIGHT + BACKUP, 24000, chunk=15, par=1, tries=3, effort='low')
            if not ok1 and fails.get(g_key, 0) >= 1:
                ok1 = jrun_j1(b, c, todo, BACKUP, 24000, chunk=20, tries=2, effort='high')
            if ok1:
                for v in todo:
                    pr_v = load(f'{P2}/outp/{b}_{c}_{v}.prog.json')
                    if prog_can_survive_gate(pr_v):
                        j2_ready.append((b, c, v))
                    else:
                        final(b, c, v)
                touched_chaps.add((b, c))
            else:
                fails[g_key] = fails.get(g_key, 0) + 1
            # 그룹이 너무 많이 쌓이기 전에 6그룹마다 j2 일괄 실행
            if len(j2_ready) >= 4:
                jrun_j2_multi(j2_ready)
                for fb, fc, fv in j2_ready:
                    if finalize_verse_if_ready(fb, fc, fv): did += 1
                upload(0, 0)
                j2_ready = []
                if is_j2_exhausted():
                    ts = load(J2_EXH_F).get('ts', '') if os.path.exists(J2_EXH_F) else ''
                    clean_exit(f'j2 오늘 한도 다 씀 ({ts}) → 통과 카드 업로드 완료 후 judge 정상 종료(exit 0)')
        if j2_ready:
            jrun_j2_multi(j2_ready)
            for fb, fc, fv in j2_ready:
                if finalize_verse_if_ready(fb, fc, fv): did += 1
            upload(0, 0)
            if is_j2_exhausted():
                ts = load(J2_EXH_F).get('ts', '') if os.path.exists(J2_EXH_F) else ''
                clean_exit(f'j2 오늘 한도 다 씀 ({ts}) → 통과 카드 업로드 완료 후 judge 정상 종료(exit 0)')
        for b, c in sorted(touched_chaps):
            try: pack(b, c)
            except Exception as e: print('  묶기 오류', e, flush=True)
        if is_j2_exhausted():
            ts = load(J2_EXH_F).get('ts', '') if os.path.exists(J2_EXH_F) else ''
            clean_exit(f'j2 오늘 한도 다 씀 ({ts}) → 통과 카드 업로드 완료 후 judge 정상 종료(exit 0)')
        if not did:
            idle_rounds += 1
            if idle_rounds >= 4:
                clean_exit('judge 대기열 없음 (유휴 4회) → 정상 종료(exit 0)')
            nap(30)
        else:
            idle_rounds = 0

def v3_init_once():
    flag = f'{P2}/cache/v3_clean_done.json'
    if os.path.exists(flag): return
    print('=== [초기화] D1 라이브 카드 동기화 및 [3] 이전 미완료 임시파일 정리 ===', flush=True)
    sent = set(sent_set())
    restored_d1 = 0
    for c in range(1, 29):
        lv = live_chap(39, c)
        for v_s, card in lv.items():
            k = f'39_{c}_{v_s}'
            pf, bf = f'{P2}/prod/{k}.json', f'{P2}/prod/{k}.bak.json'
            if os.path.exists(bf) and not os.path.exists(pf):
                os.replace(bf, pf)
            elif not os.path.exists(pf):
                save(pf, card, indent=1)
                restored_d1 += 1
            if os.path.exists(bf): os.remove(bf)
            sent.add(k)
    save(f'{P2}/prod/sent.json', sorted(sent))
    snap = DEFECTS.get('snap', {})
    real_rew = []
    for k in set(DEFECTS.get('p1', [])) | set(DEFECTS.get('p2', [])):
        pf = f'{P2}/prod/{k}.json'
        if os.path.exists(pf) and k in snap and card_hash(load(pf)) != snap[k]:
            real_rew.append(k)
    save(f'{P2}/prod/rewritten.json', sorted(real_rew))
    removed_outp = 0
    for f in glob.glob(f'{P2}/outp/*.json'):
        bn = os.path.basename(f)
        k = bn[:-10] if bn.endswith('.prog.json') else bn[:-5]
        if not os.path.exists(f'{P2}/prod/{k}.json') or is_defect_pending(k):
            try: os.remove(f); removed_outp += 1
            except Exception: pass
    for f in glob.glob(f'{P2}/ing/*'):
        try: os.remove(f)
        except Exception: pass
    skip_f = f'{P2}/cache/skip.json'
    if os.path.exists(skip_f):
        try:
            sk = load(skip_f)
            for mk in list(sk.keys()):
                if mk.startswith('groq:') or mk == 'gemini-3.5-flash-lite':
                    sk.pop(mk, None)
            save(skip_f, sk)
        except Exception: pass
    save(flag, {'ts': datetime.datetime.now(datetime.UTC).replace(tzinfo=None).strftime('%Y-%m-%d %H:%M:%S UTC'),
                'restored_d1': restored_d1, 'sent_total': len(sent), 'real_rew': len(real_rew), 'removed_outp': removed_outp})
    print(f'  D1 복원: {restored_d1}절 | 총 sent: {len(sent)}절 | 실제 재작성 완료: {len(real_rew)}절 | 구버전 outp 정리: {removed_outp}개', flush=True)

def sync_d1_missing():
    sent = set(sent_set())
    if len(sent) < 797:
        for c in range(1, 29):
            lv = live_chap(39, c)
            for v_s, card in lv.items():
                k = f'39_{c}_{v_s}'
                pf = f'{P2}/prod/{k}.json'
                if not os.path.exists(pf): save(pf, card, indent=1)
                sent.add(k)
        save(f'{P2}/prod/sent.json', sorted(sent))

def run_sample10():
    v3_init_once()
    sync_d1_missing()
    sf = f'{P2}/cache/sample10_v3.json'
    cur = load(sf) if os.path.exists(sf) else []
    if len(cur) < 10:
        cards_v3 = []
        for pf in sorted(glob.glob(f'{P2}/outp/*.prog.json')):
            k = os.path.basename(pf)[:-10]
            pr = load(pf)
            sums = [x['t'] for x in pr.get('res', []) if x.get('sec') == '요약' and not x.get('prog') and (x.get('j1') or {}).get('ok', True)]
            if len(sums) >= 3 and sum(len(t) for t in sums) >= 260:
                cards_v3.append({'k': k, 'n_sent': len(sums), 'n_char': sum(len(t) for t in sums), 'sents': sums})
        if len(cards_v3) >= 10:
            save(sf, cards_v3[:10], indent=1)
        elif cards_v3:
            save(sf, cards_v3, indent=1)
    if os.path.exists(sf):
        cards_v3 = load(sf)
        print(f'=== [3]-㈒ 새 기준 표본 {len(cards_v3[:10])}장 말씀의 깊은 이해 문장 수·글자수 ===', flush=True)
        for idx, item in enumerate(cards_v3[:10], 1):
            lens = [len(t) for t in item['sents']]
            print(f'  {idx}. {item["k"]}: {item["n_sent"]}문장 / {item["n_char"]}자 (문장별 글자수: {lens})', flush=True)
            for s_i, stxt in enumerate(item['sents'], 1):
                print(f'     [{s_i}] ({len(stxt)}자) {stxt}', flush=True)

def audit_and_trace_once():
    flag = f'{P2}/cache/gate_audit_done_v1.json'
    if os.path.exists(flag): return
    for c in (24, 25):
        lv = live_chap(39, c)
        for v_s, card in lv.items():
            k = f'39_{c}_{v_s}'
            pf = f'{P2}/prod/{k}.json'
            if not os.path.exists(pf): save(pf, card, indent=1)
    sent = set(sent_set())
    print('=== [작업 3] 절별 단계 추적 (39_25_1, 39_24_32, 39_1_23) ===', flush=True)
    for k in ('39_25_1', '39_24_32', '39_1_23'):
        b, c, v = map(int, k.split('_'))
        oj, pj, prd = f'{P2}/outp/{k}.json', f'{P2}/outp/{k}.prog.json', f'{P2}/prod/{k}.json'
        has_draft = os.path.exists(oj) or os.path.exists(pj)
        if os.path.exists(pj):
            pr = load(pj)
            res = pr.get('res') or []
            p_ok = [r for r in res if not r.get('prog')]
            j1_done = [r for r in p_ok if r.get('j1')]
            j1_ok = [r for r in p_ok if (r.get('j1') or {}).get('ok')]
            j2_done = [r for r in j1_ok if r.get('j2')]
            j2_ok = [r for r in j1_ok if (r.get('j2') or {}).get('ok')]
            j2_sum_ok = [r for r in j2_ok if r.get('sec') == '요약']
            s_draft = f'예(기계통과 {len(p_ok)}/{len(res)}문장)'
            s_j1 = f'완료(합격 {len(j1_ok)}/{len(p_ok)}문장)' if len(j1_done) == len(p_ok) else f'대기({len(j1_done)}/{len(p_ok)}문장)'
            if not j1_ok:
                s_j2 = '대상없음(1차합격 0문장)'
            elif len(j2_done) < len(j1_ok):
                s_j2 = f'대기({len(j2_done)}/{len(j1_ok)}문장 완료)'
            else:
                s_j2 = f'완료(합격 {len(j2_ok)}/{len(j1_ok)}문장, 깊은이해 {len(j2_sum_ok)}문장)'
        else:
            s_draft = '예(원본만)' if has_draft else '아니오(초안없음)'
            s_j1 = '미실행(초안없음)'
            s_j2 = '미실행(초안없음)'
        if os.path.exists(prd):
            cd = load(prd)
            sums = cd.get('sum') or []
            sch = sum(len((x.get('t') or '').strip()) for x in sums if isinstance(x, dict))
            s_fin = f'있음(sum {len(sums)}문장/{sch}자, 재작성대기={"예" if is_defect_pending(k) else "아니오"})'
        else:
            s_fin = '미확정(prod 없음)'
        d1_c = live_chap(b, c).get(str(v))
        if d1_c:
            d1_s = d1_c.get('sum') or []
            d1_ch = sum(len((x.get('t') or '').strip()) for x in d1_s if isinstance(x, dict))
            s_srv = f'반영됨(D1 sum {len(d1_s)}문장/{d1_ch}자, sent={"포함" if k in sent else "미포함"})'
        else:
            s_srv = f'미반영(D1 없음, sent={"포함" if k in sent else "미포함"})'
        print(f'  - {k}: 초안 있음={s_draft} | 1차 검사 통과={s_j1} | 2차 검사 대기·완료={s_j2} | 최종 확정={s_fin} | 서버 반영 여부={s_srv}', flush=True)

    zero_ks = []
    new_reg = []
    ed = load(EXTRA_DEF_F) if os.path.exists(EXTRA_DEF_F) else {'p1': [], 'snap': {}}
    for fn in os.listdir(f'{P2}/prod'):
        if not fn.endswith('.json') or fn.endswith('.bak.json') or fn.count('_') != 2: continue
        k = fn[:-5]
        try:
            cd = load(f'{P2}/prod/{fn}')
            if len(cd.get('sum') or []) == 0:
                zero_ks.append(k)
                if k not in DEFECTS.get('p1', []):
                    DEFECTS.setdefault('p1', []).append(k)
                    new_reg.append(k)
                if k not in ed.get('p1', []):
                    ed.setdefault('p1', []).append(k)
                h = card_hash(cd)
                DEFECTS.setdefault('snap', {})[k] = h
                ed.setdefault('snap', {})[k] = h
        except Exception: pass
    zero_ks.sort(key=lambda x: tuple(map(int, x.split('_'))))
    new_reg.sort(key=lambda x: tuple(map(int, x.split('_'))))
    save(EXTRA_DEF_F, ed)
    if zero_ks:
        rew_remove(zero_ks)
    print(f'=== [작업 1] sum 0문장 카드 점검 및 결함 재작성 등록 ===', flush=True)
    print(f'sum 0문장 카드 {len(zero_ks)}절: {", ".join(zero_ks)}', flush=True)
    print(f'  신규 결함 재작성 추가 등록({len(new_reg)}절): {", ".join(new_reg) if new_reg else "없음(기존 p1 포함)"}', flush=True)
    ensure_meta()
    for pf in sorted(glob.glob(f'{P2}/outp/*.prog.json')):
        k = os.path.basename(pf)[:-10]
        if os.path.exists(f'{P2}/prod/{k}.json') or not meta_ok(k): continue
        pr = load(pf)
        unjudged_j1 = [r for r in pr.get('res', []) if not r.get('prog') and not r.get('j1')]
        need_j2 = [r for r in pr.get('res', []) if not r.get('prog') and (r.get('j1') or {}).get('ok') and not r.get('j2')]
        if not unjudged_j1 and not need_j2:
            b, c, v = map(int, k.split('_'))
            finalize_verse_if_ready(b, c, v)
    save(flag, {'ts': datetime.datetime.now(datetime.UTC).replace(tzinfo=None).strftime('%Y-%m-%d %H:%M:%S UTC'),
                'zero_cnt': len(zero_ks), 'new_reg': new_reg})

def quality_upgrade_v4_once():
    flag = f'{P2}/cache/quality_v4_done.json'
    if os.path.exists(flag): return
    print('=== [품질 개편 v4] 서버 23절 침례 용어 즉시 교정 및 1·2순위 미달 카드 재작성 등록 ===', flush=True)
    sent = set(sent_set())
    serye_fixed = []
    for b, chs in [(39, range(1, 29)), (40, range(1, 17))]:
        for c in chs:
            lv = live_chap(b, c)
            for v_s, d1_cd in lv.items():
                k = f'{b}_{c}_{v_s}'
                pf = f'{P2}/prod/{k}.json'
                cd = load(pf) if os.path.exists(pf) else d1_cd
                ch_d1 = fix_card_habit_ko(d1_cd)
                ch_loc = fix_card_habit_ko(cd)
                if ch_d1 or ch_loc or not os.path.exists(pf):
                    target_cd = d1_cd if ch_d1 else cd
                    fix_card_habit_ko(target_cd)
                    save(pf, target_cd, indent=1)
                if ch_d1 or ch_loc:
                    serye_fixed.append(k)
                sent.add(k)
    save(f'{P2}/prod/sent.json', sorted(sent))
    # prod 폴더 내 나머지 파일도 세례 -> 침례 전수 교정
    for fn in sorted(os.listdir(f'{P2}/prod')):
        if not fn.endswith('.json') or fn.endswith('.bak.json') or fn.count('_') != 2: continue
        k = fn[:-5]
        pf = f'{P2}/prod/{fn}'
        try:
            cd = load(pf)
            if fix_card_habit_ko(cd):
                save(pf, cd, indent=1)
                if k not in serye_fixed: serye_fixed.append(k)
        except Exception: pass
    serye_fixed.sort(key=lambda x: tuple(map(int, x.split('_'))))
    uploaded_serye = 0
    for i in range(0, len(serye_fixed), 8):
        part = serye_fixed[i:i + 8]
        items = [{'b': int(k.split('_')[0]), 'c': int(k.split('_')[1]), 'v': int(k.split('_')[2]), 'card': load(f'{P2}/prod/{k}.json')} for k in part]
        r = api({'step': 'mp-put', 'q': 'x', 'items': items})
        if r.get('ok'): uploaded_serye += len(part)
        else: print('  침례 교정 업로드 실패:', str(r)[:200], flush=True)
    print(f'  [침례 용어 일괄 교정 및 서버 반영 완료] {uploaded_serye}/{len(serye_fixed)}절: {", ".join(serye_fixed)}', flush=True)

    # 1순위(p1: sum==0 또는 배경0/흐름0/직역복제/의미0) 및 2순위(p2: sum 1~2문장 또는 260자 미만) 분류·등록
    ed = load(EXTRA_DEF_F) if os.path.exists(EXTRA_DEF_F) else {'p1': [], 'p2': [], 'snap': {}}
    p1_list = list(DEFECTS.get('p1', []))
    p2_list = list(DEFECTS.get('p2', []))
    snap = DEFECTS.setdefault('snap', {})
    ed_snap = ed.setdefault('snap', {})
    p1_sum0_cnt = 0
    p1_sec_cnt = 0
    p2_short_cnt = 0
    ok_4sec_cnt = 0
    all_requeue = []
    for fn in sorted(os.listdir(f'{P2}/prod')):
        if not fn.endswith('.json') or fn.endswith('.bak.json') or fn.count('_') != 2: continue
        k = fn[:-5]
        try:
            cd = load(f'{P2}/prod/{fn}')
            sums = [x for x in (cd.get('sum') or []) if isinstance(x, dict) and (x.get('t') or '').strip()]
            sum_chars = sum(len((x.get('t') or '').strip()) for x in sums)
            ok_gate, _ = card_gate_check(cd)
            h = card_hash(cd)
            if len(sums) == 0:
                p1_sum0_cnt += 1
                if k not in p1_list: p1_list.append(k)
                snap[k] = h; ed_snap[k] = h; all_requeue.append(k)
            elif len(sums) < 3 or sum_chars < 260:
                p2_short_cnt += 1
                if k not in p1_list and k not in p2_list: p2_list.append(k)
                snap[k] = h; ed_snap[k] = h; all_requeue.append(k)
            elif not ok_gate:
                p1_sec_cnt += 1
                if k not in p1_list: p1_list.append(k)
                snap[k] = h; ed_snap[k] = h; all_requeue.append(k)
            else:
                ok_4sec_cnt += 1
        except Exception: pass
    p1_set = set(p1_list)
    p2_list = [x for x in p2_list if x not in p1_set]
    p1_list.sort(key=lambda x: tuple(map(int, x.split('_'))))
    p2_list.sort(key=lambda x: tuple(map(int, x.split('_'))))
    DEFECTS['p1'] = p1_list
    DEFECTS['p2'] = p2_list
    ed['p1'] = p1_list
    ed['p2'] = p2_list
    save(EXTRA_DEF_F, ed)
    if all_requeue:
        rew_remove(all_requeue)
    save(GATE_TRIES_F, {})
    print(f'  [재작성 우선순위 등록] 1순위(p1) 총 {len(p1_list)}절 (sum 0문장 {p1_sum0_cnt}절 + 빈칸·직역복제 {p1_sec_cnt}절) | 2순위(p2) {len(p2_list)}절 (1~2문장 {p2_short_cnt}절) | 4칸 완결 통과: {ok_4sec_cnt}절', flush=True)

    # 대기열(outp) 중 4칸 완결 기준 미달 초안 정리 및 생존 초안 용어 교정
    cleaned_q = 0
    kept_q = 0
    for pf in sorted(glob.glob(f'{P2}/outp/*.prog.json')):
        k = os.path.basename(pf)[:-10]
        oj = f'{P2}/outp/{k}.json'
        try:
            pr = load(pf)
            for r in pr.get('res') or []:
                if isinstance(r.get('t'), str): r['t'] = C.fix_habit_ko(r['t'])
            if not prog_can_survive_gate(pr):
                for fn in (oj, pf):
                    if os.path.exists(fn): os.remove(fn)
                cleaned_q += 1
            else:
                save(pf, pr, indent=1)
                if os.path.exists(oj):
                    raw_o = load(oj)
                    if isinstance(raw_o.get('card'), dict):
                        raw_o['card'] = C.clean(raw_o['card'])
                        save(oj, raw_o, indent=1)
                kept_q += 1
        except Exception: pass
    print(f'  [검사 대기열 정리] 4칸 미달 초안 {cleaned_q}개 정리 (재작성 예정) | 4칸 완결 대기열 {kept_q}개 유지', flush=True)
    save(flag, {'ts': datetime.datetime.now(datetime.UTC).replace(tzinfo=None).strftime('%Y-%m-%d %H:%M:%S UTC'),
                'serye_fixed': serye_fixed, 'p1_cnt': len(p1_list), 'p2_cnt': len(p2_list), 'ok_4sec_cnt': ok_4sec_cnt, 'cleaned_q': cleaned_q, 'kept_q': kept_q})

def quality_upgrade_v5_once():
    flag = f'{P2}/cache/quality_v5b_done.json'
    if os.path.exists(flag): return
    print('=== [품질 개편 v5] 마태복음 1:1부터 전 구절 헬라어 원문 기준 통일 및 (개역성경 번역 차이) 괄호 병기 일괄 반영 ===', flush=True)
    sent = set(sent_set())
    updated_ks = []
    for b, chs in [(39, range(1, 29)), (40, range(1, 17))]:
        for c in chs:
            lv = live_chap(b, c)
            for v_s, d1_cd in lv.items():
                v = int(v_s)
                k = f'{b}_{c}_{v}'
                pf = f'{P2}/prod/{k}.json'
                cd = load(pf) if os.path.exists(pf) else d1_cd
                ch_d1 = fix_card_habit_ko(d1_cd, b, c, v)
                ch_loc = fix_card_habit_ko(cd, b, c, v)
                if ch_d1 or ch_loc or not os.path.exists(pf):
                    target_cd = cd if os.path.exists(pf) else d1_cd
                    fix_card_habit_ko(target_cd, b, c, v)
                    save(pf, target_cd, indent=1)
                if ch_d1 or ch_loc:
                    updated_ks.append(k)
                sent.add(k)
    save(f'{P2}/prod/sent.json', sorted(sent))
    for fn in sorted(os.listdir(f'{P2}/prod')):
        if not fn.endswith('.json') or fn.endswith('.bak.json') or fn.count('_') != 2: continue
        k = fn[:-5]
        pf = f'{P2}/prod/{fn}'
        try:
            b, c, v = map(int, k.split('_'))
            cd = load(pf)
            if fix_card_habit_ko(cd, b, c, v):
                save(pf, cd, indent=1)
                if k not in updated_ks: updated_ks.append(k)
        except Exception: pass
    updated_ks.sort(key=lambda x: tuple(map(int, x.split('_'))))
    uploaded_cnt = 0
    for i in range(0, len(updated_ks), 8):
        part = updated_ks[i:i + 8]
        items = [{'b': int(k.split('_')[0]), 'c': int(k.split('_')[1]), 'v': int(k.split('_')[2]), 'card': load(f'{P2}/prod/{k}.json')} for k in part]
        r = api({'step': 'mp-put', 'q': 'x', 'items': items})
        if r.get('ok'): uploaded_cnt += len(part)
        else: print('  원문·개역 대조 업로드 실패:', str(r)[:200], flush=True)
    print(f'  [원문 기준 + 개역성경 괄호 대조 서버 반영 완료] {uploaded_cnt}/{len(updated_ks)}절 업데이트', flush=True)
    save(flag, {'ts': datetime.datetime.now(datetime.UTC).replace(tzinfo=None).strftime('%Y-%m-%d %H:%M:%S UTC'),
                'updated_cnt': len(updated_ks), 'uploaded_cnt': uploaded_cnt})

if __name__ == '__main__':
    v3_init_once()
    sync_d1_missing()
    quality_upgrade_v4_once()
    quality_upgrade_v5_once()
    if 'init_v3' in sys.argv:
        audit_and_trace_once()
        sys.exit(0)
    if 'sample10' in sys.argv:
        run_sample10()
        sys.exit(0)
    ensure_meta()
    if 'judge' in sys.argv: judge_loop()
    tick()
    order = [(b, c) for b in range(39, 66) for c in range(1, len(KB[b]) + 1)]
    st = 'done'
    # 6 & [2]: 마 1~23장 기존 카드 재작성 — 빈칸(0문장, p1) 먼저 -> 반쪽 카드(p2) 순서로 1단계 신규 작성과 1:1 교차 (장당 최대 3회 상한)
    p2_gs = defect_groups('p1') + defect_groups('p2')
    p2_idx = 0
    a_written = 0
    skip_q_streak = 0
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
            if st == 'skip_queue':
                skip_q_streak += 1
                break   # [1]-㈎: 이 묶음을 건너뛰고 다음 장으로 이동
            skip_q_streak = 0
            if st in ('quota', 'busy'): break
            if st == 'fail': nap(15); continue
            if st == 'ok':
                a_written += 1
                # 신규 작성 1묶음마다 재작성 1묶음 교차 (장당 3회 초과 장은 자동 건너뜀)
                while WID not in ('or', 'glm') and p2_idx < len(p2_gs):
                    db, dc, dvs = p2_gs[p2_idx]; p2_idx += 1
                    if CHAP_REW_TRIES.get(f'{db}_{dc}', 0) >= 3: continue
                    print(f'{datetime.datetime.now(datetime.UTC).replace(tzinfo=None):%m-%d %H:%M} [기존카드 재작성] {db}_{dc} {dvs}', flush=True)
                    rst = rewrite_defect_group(db, dc, dvs)
                    if rst != 'skip_chap': break
        if st in ('quota', 'busy') or skip_q_streak >= 2: break
    # 만약 1단계 A절이 직역 대기 등으로 멈췄는데 재작성 대상이 남아 있으면 장당 3회 상한 안에서 진행
    if st == 'done' and WID not in ('or', 'glm') and p2_idx < len(p2_gs):
        for db, dc, dvs in p2_gs[p2_idx:]:
            tick()
            if CHAP_REW_TRIES.get(f'{db}_{dc}', 0) >= 3: continue
            print(f'{datetime.datetime.now(datetime.UTC).replace(tzinfo=None):%m-%d %H:%M} [기존카드 재작성] {db}_{dc} {dvs}', flush=True)
            rst = rewrite_defect_group(db, dc, dvs)
            if rst in ('quota', 'busy', 'skip_queue'): break
    clean_exit(f'이번 실행 쓰기 마침 ({st}, WID={WID}) → 정상 종료(exit 0)')
