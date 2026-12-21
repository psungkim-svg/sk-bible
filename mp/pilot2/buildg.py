# 💡 묶음: 한 번에 여러 절 (같은 단락) — 자료는 한 번만 넣음
import json, os, re, sys
import build2 as B
from build import greek, lits, KB, DEFS, KNAME, MS, SRC
P2 = B.P2; CAPG = int(os.environ.get('CAPG', '5000'))
def build_group(b, c, vs):
    L = lits(b, c); kv = lambda x: KB[b][c - 1][x - 1] if 0 < x <= len(KB[b][c - 1]) else ''
    check = {}; lines = [f'[구절들] {KNAME[b]} {c}:{vs[0]}-{vs[-1]}  (아래 각 절마다 따로 풀이를 씀)']
    v0 = vs[0] - 1
    if kv(v0): lines.append(f'[앞 절] {c}:{v0} 직역: {(L.get(str(v0)) or {}).get("lit", "")}')
    for v in vs:
        gw = greek(b, c, v)
        lines.append(f'\n== {c}:{v} ==\n헬라어: ' + ' '.join(w['w'] for w in gw))
        lines.append(f'직역({c}:{v} · 토막은 여기서 글자 그대로): {(L.get(str(v)) or {}).get("lit", "")}')
        lines.append('낱말: ' + ' · '.join(f"{w['w']}[{w['lem']} {w['m']} {w['ko']}]" for w in gw))
    v9 = vs[-1] + 1
    if kv(v9): lines.append(f'\n[뒤 절] {c}:{v9} 직역: {(L.get(str(v9)) or {}).get("lit", "")}')
    lines.append('\n[자료]  (src 의 s 에는 자료 번호를, q 에는 그 자료의 원문을 한 글자도 바꾸지 말고 이어진 그대로 15~120자)')
    new = lambda x: (B.TR.get(str(b)) or [[]] * 99)[c - 1][x - 1]
    for v in vs:
        for sid, name, t in [('T1', '개역개정', kv(v)), ('T2', '새번역', new(v)), ('T3', 'BSB', B.hao('BSB', b, c)(v, '')), ('T4', 'KJV', B.hao('eng_kjv', b, c)(v, '')), ('T5', 'NET', B.hao('eng_net', b, c)(v, ''))]:
            if t: k = f'{sid}_{v}'; lines.append(f'{k} ({name} {c}:{v}): {t}'); check[k] = {'name': name, 'text': t, 'kind': 'tr'}
        u = B.ust(b, c, v)
        if u: k = f'T6_{v}'; lines.append(f'{k} (UST {c}:{v}): {u}'); check[k] = {'name': 'UST', 'text': u, 'kind': 'uw'}
        for n, (q, note) in enumerate(B.utn(b, c, v), 1):
            k = f'U{v}_{n}'; lines.append(f'{k} (UTN {c}:{v} · "{q}"): {note}'); check[k] = {'name': 'UTN', 'text': note, 'kind': 'uw'}
    lines.append('')
    bi = b - 39
    for n, (cid, fold, name) in enumerate(SRC, 1):
        f = f'{MS}/{fold}/{cid}/{bi}_{c}.json'
        if not os.path.exists(f): continue
        d = json.load(open(f)); seen = []
        for v in vs:
            t = d.get(str(v), '')
            if t and t not in seen: seen.append(t)
        t = '\n'.join(seen)
        if len(t) < 40: continue
        k = f'S{n}'; lines.append(f'{k} ({name}):\n{t[:CAPG]}{" …(줄임)" if len(t) > CAPG else ""}\n')
        allt = '\n'.join(d.get(str(x), '') for x in range(vs[0] - 1, vs[-1] + 2))
        check[k] = {'name': name, 'text': allt, 'kind': 'open' if name == 'Tyndale' else 'comm'}
    seenl = set()
    for v in vs:
        for w in greek(b, c, v):
            if re.match(r'^(T-|CONJ|P-|PREP|PRT)', w['m']) or w['id'] in seenl: continue
            seenl.add(w['id']); d = DEFS[w['i']] if w['i'] < len(DEFS) else ''
            if d: k = 'L' + w['id']; lines.append(f'{k} (Abbott-Smith · {w["lem"]}):\n{d[:900]}\n'); check[k] = {'name': 'Abbott-Smith ' + w['lem'], 'text': d, 'kind': 'lex'}
    bon = '\n'.join(x for x in [(L.get(str(x)) or {}).get('lit', '') for x in range(max(1, vs[0] - 3), vs[-1] + 4)] if x)
    check['본문'] = {'name': '본문 직역', 'text': bon, 'kind': 'text'}
    metas = {}
    for v in vs:
        metas[v] = {'b': b, 'c': c, 'v': v, 'lit': (L.get(str(v)) or {}).get('lit', ''), 'lit_nb': [(L.get(str(x)) or {}).get('lit', '') for x in (v - 1, v + 1)],
                    'greek': [w['w'] for w in greek(b, c, v)], 'lem': [w['lem'] for w in greek(b, c, v)],
                    'greek_nb': [w['w'] for x in (v - 1, v + 1) for w in greek(b, c, x)], 'check': check}
    return '\n'.join(lines), metas
if __name__ == '__main__':
    b, c = int(sys.argv[1]), int(sys.argv[2]); vs = [int(x) for x in sys.argv[3].split(',')]
    txt, metas = build_group(b, c, vs); g = f'{b}_{c}_{vs[0]}-{vs[-1]}'
    os.makedirs(f'{P2}/ing', exist_ok=True); open(f'{P2}/ing/{g}.txt', 'w').write(txt)
    for v, m in metas.items(): json.dump(m, open(f'{P2}/ing/{b}_{c}_{v}.meta.json', 'w'), ensure_ascii=False)
    print(g, len(txt))
