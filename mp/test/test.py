# 💡 시험 (GitHub Actions · mp-test 브랜치) — 검사관 후보 · 새 쓰기 모델 · 39_6_12 확인. 앱에는 아무것도 올리지 않음
import os, sys, json, time, shutil, traceback
from concurrent.futures import ThreadPoolExecutor
H = os.path.expanduser
sys.path.insert(0, H('~/_t/pilot2')); sys.path.insert(0, H('~/_t/pilot'))
os.environ['WID'] = 'test'
import prod as P, ext, check2 as C
import buildg as G
_api = P.api
def api(body, t=420):
    if body.get('step') == 'mp-put': raise RuntimeError('시험에서는 올리지 않음')
    return _api(body, t)
P.api = api; P.upload = lambda *a: None; P.pack = lambda *a: None
STEPS = os.environ.get('STEPS', 'state,loff,crash,judge,writer').split(',')
SYSJ = open(f'{P.P2}/sys_judge2.txt').read()
def say(*a): print(*a, flush=True)

def step_state():
    od = f'{P.P2}/outp'
    w = [f for f in os.listdir(od) if f.endswith('.json') and not f.endswith('.prog.json')]
    pj = [f for f in os.listdir(od) if f.endswith('.prog.json')]
    pr = [f for f in os.listdir(f'{P.P2}/prod') if f.count('_') == 2 and f.endswith('.json')]
    sent = P.sent_set()
    wait = [f for f in pj if f[:-10] not in sent and not os.path.exists(f'{P.P2}/prod/{f[:-10]}.json')]
    say('쓴 절', len(w), '· 프로그램 검사', len(pj), '· 카드', len(pr), '· 올린 절', len(sent), '· 검사 대기', len(wait))
    say('대기 중', sorted(x[:-10] for x in wait)[:80])

def step_loff():
    before = api({'step': 'lab-meta', 'q': 'x'}, 60)
    after = api({'step': 'lab-meta', 'q': 'x', 'set': {'loff': '1'}}, 60)
    say('설정 전', json.dumps(before, ensure_ascii=False)[:400]); say('설정 후', json.dumps(after, ensure_ascii=False)[:400])

def step_crash():
    k = '39_6_12'; f = f'{P.P2}/outp/{k}.json'
    if not os.path.exists(f): say(k, '파일 없음'); return
    card = P.load(f).get('card')
    def kind(x): return type(x).__name__ + (f'[{", ".join(sorted({type(y).__name__ for y in x}))}]' if isinstance(x, list) else '')
    say(k, 'card', kind(card), {a: kind(b) for a, b in card.items()} if isinstance(card, dict) else str(card)[:300])
    if isinstance(card, dict):
        for p in card.get('parts') or []: say('  part', {a: kind(b) for a, b in p.items()} if isinstance(p, dict) else str(p)[:200])
    P.ensure_meta()
    try: C.run(k); say(k, '새 검사 통과 (멈추지 않음)')
    except Exception: traceback.print_exc()

# ---------- 검사관 시험 ----------
def judge_input(part):
    lines = []; head = None
    for n, e in enumerate(part, 1):
        h = f'== {e["c"]}:{e["v"]} 직역: {e["full"]}'
        if h != head: lines += ['', h] if head else [h]; head = h
        if e['sec'] == '쉬운': lines += [f'문장 {n} [나 쉬운 풀이]: {e["t"]}', f'   직역 토막: {e["lit"]}']
        else: lines += [f'문장 {n} [가 {e["sec"]}]: {e["t"]}'] + [f'   근거 [{a}]: {q}' for a, q in e['src']]
    return '\n'.join(lines)
def via_server(model, gthink, stream=False):
    def f(inp, tag):
        d = api({'step': 'lab-raw', 'q': 'x', 'sys': SYSJ, 'input': inp, 'max': 12000, 'effort': 'low', 'models': [model], 'gthink': gthink, 'stream': stream}, 620)
        return d
    return f
def via_ext(model, mx, effort):
    def f(inp, tag): return ext.lab(SYSJ, inp, [model], mx=mx, effort=effort, tag=tag)
    return f
CONFIGS = {
    'qwen(지금)': (via_ext('groq:qwen/qwen3.8-27b', 950, 'low'), 22, 1),
    'gpt-oss-120b': (via_ext('groq:openai/gpt-oss-120b', 4000, 'medium'), 22, 1),
    'gpt-oss-20b': (via_ext('groq:openai/gpt-oss-20b', 4000, 'medium'), 22, 1),
    'gemma31(지금)': (via_server('gemma-4-31b-it', ''), 15, 3),
    'gemma31-minimal': (via_server('gemma-4-31b-it', 'minimal'), 15, 3),
    'gemma26': (via_server('gemma-4-26b-a4b-it', ''), 15, 3),
    'gemma26-minimal': (via_server('gemma-4-26b-a4b-it', 'minimal'), 15, 3),
    'S-기본A': (via_server('gemma-4-31b-it', '', True), 12, 3),
    'S-끔A': (via_server('gemma-4-31b-it', 'minimal', True), 12, 3),
    'S-기본B': (via_server('gemma-4-31b-it', '', True), 12, 3),
    'S-끔B': (via_server('gemma-4-31b-it', 'minimal', True), 12, 3),
}
def run_config(name, S):
    fn, size, par = CONFIGS[name]; verdict = {}; times = []; fails = []; think = []; codes = []
    def one(a):
        part = S[a:a + size]; inp = judge_input(part)
        for t in range(10):
            t0 = time.time(); d = fn(inp, f'jt_{name}_{a}'); dt = time.time() - t0
            out = (d.get('out') or {}).get('r') if isinstance(d.get('out'), dict) else None
            by = {int(x['i']): x for x in (out if isinstance(out, list) else []) if isinstance(x, dict) and str(x.get('i', '')).isdigit()}
            if all(n in by for n in range(1, len(part) + 1)):
                times.append(dt); think.append((d.get('usage') or {}).get('thoughts_tokens'))
                for n, e in enumerate(part, 1): verdict[e['id']] = (by[n].get('ok') is True or str(by[n].get('ok')).lower() == 'true', str(by[n].get('why', '')))
                return
            x = json.dumps(d, ensure_ascii=False); fails.append(x[:250])
            code = [c for c in ('503', '524', '429', 'empty', 'timeout') if c in x[:600]]; codes.append(code[0] if code else '기타')
            time.sleep(min(60, 10 * (t + 1)))
    with ThreadPoolExecutor(par) as ex: list(ex.map(one, range(0, len(S), size)))
    say('VERD ' + json.dumps({'name': name, 'v': {k: int(v[0]) for k, v in verdict.items()}}, ensure_ascii=False))
    say(f'[{name}] 실패 종류 {sorted((c, codes.count(c)) for c in set(codes))}')
    say(f'[{name}] 끝 · 묶음 {len(times)}/{(len(S) + size - 1) // size} · 실패 {len(fails)} · 걸린 초 {[round(x) for x in times]} · 생각 토큰 {think}')
    for x in fails[:3]: say(f'[{name}] 실패 예: {x}')
    return name, verdict
def report(S, name, verdict):
    fake = [e for e in S if e['label'] == 'fake' and e['id'] in verdict]; real = [e for e in S if e['label'] == 'real' and e['id'] in verdict]
    missed = [e for e in fake if verdict[e['id']][0]]; flagged = [e for e in real if not verdict[e['id']][0]]
    say(f'## {name}: 틀린 것 {len(fake) - len(missed)}/{len(fake)} 잡음 · 맞는 것 {len(flagged)}/{len(real)} 지적')
    for e in missed: say(f'   놓침 {e["id"]} ({e["kind"]}) {e["t"][:60]}')
    for e in flagged: say(f'   지적 {e["id"]} {e["t"][:50]} → {verdict[e["id"]][1][:90]}')
def step_judge():
    S = json.load(open(H('~/_t/test/judge_set.json')))
    names = [n for n in os.environ.get('JUDGES', ','.join(CONFIGS)).split(',') if n in CONFIGS]
    groq = [n for n in names if n.startswith(('qwen', 'gpt'))]; goo = [n for n in names if n not in groq]
    out = []
    def seq(ns): return [run_config(n, S) for n in ns]
    with ThreadPoolExecutor(2) as ex:
        a, b = ex.submit(seq, groq), ex.submit(seq, goo)
        out = a.result() + b.result()
    for name, v in out: report(S, name, v)
    res = {n: v for n, v in out}
    for pair in (('gpt-oss-120b', 'gpt-oss-20b'),):
        if all(p in res for p in pair):
            v = {k: (res[pair[0]][k][0] and res[pair[1]].get(k, (False, ''))[0], res[pair[0]][k][1] or res[pair[1]].get(k, (False, ''))[1]) for k in res[pair[0]] if k in res[pair[1]]}
            report(S, '둘 다 통과해야 (' + ' + '.join(pair) + ')', v)

# ---------- 새 쓰기 모델 시험 ----------
def step_writer():
    b, c = 39, int(os.environ.get('WCH', '8')); g = [1, 2, 3, 4]
    P.getlit(b, c)
    txt, metas = G.build_group(b, c, g)
    for x, m in metas.items(): P.save(f'{P.MD}/{b}_{c}_{x}.meta.json', m)
    models = os.environ.get('WMODELS', 'gemini-3.6-flash,gemini-3.8-flash,gemini-3-flash-preview,gemini-4-hydrogen,gemini-3.5-flash,gemini-4-helium').split(',')
    sysw = open(f'{P.P2}/sys_write2g.txt').read()
    def write(m):
        for t in range(3):
            d = ext.lab(sysw, txt, [m], mx=30000, tag='wt_' + m)
            if isinstance(d.get('out'), dict) and isinstance(d['out'].get('verses'), list): return m, d
            err = json.dumps(d, ensure_ascii=False)
            say(f'[{m}] 쓰기 실패 {d.get("_s")}s {err[:300]}')
            if 'PerDay' in err or '오늘 한도' in err: break
            time.sleep(30)
        return m, None
    with ThreadPoolExecutor(len(models)) as ex: outs = list(ex.map(write, models))
    os.makedirs(H('~/_t/test/out'), exist_ok=True)
    for m, d in outs:
        if not d: continue
        say(f'\n=== {m} · 쓰기 {d.get("_s")}s · 생각 {(d.get("usage") or {}).get("thoughts_tokens")} 토큰')
        vs = []
        for x in d['out']['verses']:
            try: v = int(x.get('v', 0))
            except Exception: continue
            if v in g:
                k = f'{b}_{c}_{v}'
                for f in (f'{P.P2}/outp/{k}.prog.json', f'{P.P2}/prod/{k}.json'):
                    if os.path.exists(f): os.remove(f)
                P.save(f'{P.P2}/outp/{k}.json', {'card': x, 'model': m, 's': d['_s']}); vs.append(v)
        try:
            for v in vs: C.run(f'{b}_{c}_{v}')
            ok = False
            for t in range(3):
                ok = P.judge(b, c, vs)
                if ok: break
            if not ok: say(f'[{m}] 검사를 못 끝냄'); continue
            tot = prog = j2 = j1 = final = 0; per = []
            for v in vs:
                k = f'{b}_{c}_{v}'; pr = P.load(f'{P.P2}/outp/{k}.prog.json'); card = P.final(b, c, v)
                for r in pr['res']:
                    tot += 1
                    if r['prog']: prog += 1; continue
                    if r.get('j2') and not r['j2']['ok']: j2 += 1
                    elif r.get('j1') and not r['j1']['ok']: j1 += 1
                per.append(f'{v}절 {card["n"][0]}/{card["n"][1]}{"" if pr["cover"] else " (직역 토막 빠짐)"} 토막 {len(card["parts"])}'); final += card['n'][0]
            say(f'## {m}: 문장 {tot} · 프로그램 버림 {prog} · Groq 탈락 {j2} · 구글 탈락 {j1} · 최종 {final} ({round(100 * final / max(1, tot))}%) · ' + ' · '.join(per))
            card = P.load(f'{P.P2}/prod/{b}_{c}_{vs[0]}.json') if vs else {}
            for s in card.get('sum', []): say('   [요약]', s['t'])
            for p in card.get('parts', []):
                say('   [쉬운]', p['easy'])
                for s in p['mean']: say('      -', s['t'])
            for s in card.get('bg', []): say('   [배경]', s['t'])
            for s in card.get('flow', []): say('   [흐름]', s['t'])
            for dd in card.get('deb', []): say('   [갈림]', dd['issue'], ' / '.join(s['t'][:60] for s in dd['views']))
            for v in vs:
                k = f'{b}_{c}_{v}'
                shutil.copy(f'{P.P2}/outp/{k}.prog.json', H(f'~/_t/test/out/{m}_{k}.prog.json'))
        except Exception:
            traceback.print_exc()

for s in STEPS:
    say(f'\n########## {s}  ({time.strftime("%H:%M:%S", time.gmtime())} UTC)')
    try: globals()['step_' + s]()
    except Exception: traceback.print_exc()
say('\n끝', time.strftime('%H:%M:%S', time.gmtime()), 'UTC')
