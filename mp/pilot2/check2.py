# 💡 새 모양 — 프로그램 검사 (AI 없음)
import json, os, re, sys
sys.path.insert(0, os.path.expanduser('~/_t/pilot'))
from check import norm, check_sent, TERMS
P2 = os.path.expanduser('~/_t/pilot2')
STRONG = {'comm', 'lex', 'text'}

def src_ok(srcs, meta):
    why, qtext = [], ''
    for x in srcs or []:
        sid, q = str(x.get('s', '')), str(x.get('q', ''))
        c = meta['check'].get(sid)
        if not c: why.append(f'없는 자료 {sid}'); continue
        if len(norm(q)) < 6: why.append(f'{sid} 인용이 너무 짧음'); continue
        if norm(q) not in norm(c['text']): why.append(f'{sid} 인용이 자료에 없음: {q[:50]}')
        qtext += ' ' + q
    return why, qtext

def kind_rule(s, meta, sec):
    if sec in ('흐름', '갈림'): return []
    ks = {meta['check'].get(str(x.get('s')), {}).get('kind') for x in s.get('src') or []}
    return [] if ks & STRONG else ['근거가 번역·UTN·UST·Tyndale 뿐 (옛 주석·사전·본문 필요)']

NEG = re.compile(r'아니|아닙|아님|않|없|못|말라|마라')
def easy_check(p, meta):
    why = []
    lit, easy = p.get('lit', ''), p.get('easy', '')
    if not easy: return ['쉬운 풀이 없음']
    w, qtext = src_ok(p.get('easy_src'), meta); why += w
    if not p.get('easy_src'): why.append('쉬운 풀이 근거 없음')
    plain = re.sub(r'\[[^\]]*\]', ' ', easy); br = ' '.join(re.findall(r'\[([^\]]*)\]', easy))
    q = qtext.lower()
    for ko, en, lit_re in TERMS:
        if ko in plain and not re.search(lit_re, lit) and ko not in qtext:
            why.append(f'"{ko}" 가 직역에 없는데 [ ] 없이 들어감')
        elif ko in br and not re.search(en, q) and ko not in qtext and not re.search(lit_re, lit):
            why.append(f'[{ko}] 가 근거에 없음')
    if bool(NEG.search(lit)) != bool(NEG.search(plain)): why.append('부정(아니다/않다) 이 직역과 다름')
    return why

def run(k):
    meta = json.load(open(f'{P2}/' + os.environ.get('MIND', 'in') + f'/{k}.meta.json'))
    d = json.load(open(f'{P2}/' + os.environ.get('OUTD','out') + f'/{k}.json'))['card']; res = []
    def add(sec, s, extra=None):
        why = check_sent(s, meta, sec) + kind_rule(s, meta, sec)
        res.append({'sec': sec, 't': s.get('t', ''), 'src': s.get('src', []), 'refs': s.get('refs', []), 'prog': why, **(extra or {})})
    for s in d.get('summary', []): add('요약', s)
    cover = ''
    for n, p in enumerate(d.get('parts', [])):
        lit_ok = bool(p.get('lit')) and norm(p['lit']) in norm(meta['lit']); cover += ' ' + p.get('lit', '')
        res.append({'sec': '쉬운', 'part': n, 'lit': p.get('lit', ''), 'lit_ok': lit_ok, 'g': p.get('g', ''), 't': p.get('easy', ''),
                    'src': p.get('easy_src', []), 'warn': bool(p.get('warn')), 'prog': ([] if lit_ok else ['직역 토막이 직역에 없음']) + easy_check(p, meta)})
        for s in p.get('meaning', []): add('의미', s, {'part': n})
    for s in d.get('background', []): add('배경', s)
    for s in d.get('flow', []): add('흐름', s)
    for i, dbt in enumerate(d.get('debates', [])):
        for s in dbt.get('views', []): add('갈림', s, {'issue': dbt.get('issue', ''), 'di': i})
    full = norm(cover) == norm(meta['lit'])
    json.dump({'res': res, 'cover': full}, open(f'{P2}/' + os.environ.get('OUTD','out') + f'/{k}.prog.json', 'w'), ensure_ascii=False, indent=1)
    bad = [r for r in res if r['prog']]
    print(k, '문장', len(res), '버림', len(bad), '| 토막이 직역 전체를 덮음' if full else '| ⚠ 토막이 직역 전체를 덮지 않음')
    for r in bad: print('   ✗', r['sec'], '|', r['t'][:50], '|', '; '.join(r['prog'])[:220])
if __name__ == '__main__':
    for k in sys.argv[1:]: run(k)
