# 💡 말씀 풀이 시범 — 절마다 자료 묶음 만들기 (AI 없음)
import json, gzip, os, re, sys
H = os.path.expanduser
import sys as _s; _s.path.insert(0, os.path.expanduser('~/_t')); import restore as _r; _r.ensure()
SK = H('~/sk-bible'); MS = H('~/_t/.cache/msrc/data'); P = H('~/_t/pilot')
KB = json.load(open(f'{SK}/nkrv.json'))
G = json.load(gzip.open(f'{SK}/gnt.json.gz'))
LEX, DEFS = G['lex'], G['defs']
KNAME = dict(enumerate('마태복음 마가복음 누가복음 요한복음 사도행전 로마서 고린도전서 고린도후서 갈라디아서 에베소서 빌립보서 골로새서 데살로니가전서 데살로니가후서 디모데전서 디모데후서 디도서 빌레몬서 히브리서 야고보서 베드로전서 베드로후서 요한일서 요한이서 요한삼서 유다서 요한계시록'.split(), 39))
SRC = [  # (id, 폴더, 이름)
    ('vws', 'bh', "Vincent 낱말 연구"), ('egt', 'bh', "Expositor's Greek Testament"), ('bengel', 'bh', 'Bengel'),
    ('cambridge', 'bh', 'Cambridge Bible'), ('ellicott', 'bh', 'Ellicott'), ('meyer', 'bh', 'Meyer'),
    ('tyndale', 'ha', 'Tyndale'), ('calvincommentaries', 'ha', 'Calvin'), ('luther', 'ha', 'Luther'),
    ('barnes', 'ha', 'Barnes'), ('john-gill', 'ha', 'Gill'), ('adam-clarke', 'ha', 'Clarke'),
    ('jamieson-fausset-brown', 'ha', 'JFB'),
    ('matthew-henry', 'ha', 'Matthew Henry'),
    ('tsk', 'ha', 'Treasury of Scripture Knowledge'),
    ('easton', 'ha', 'Easton 성경 사전'),
    ('family', 'ha', 'Family Bible Notes'),
    ('pnt', 'ha', "People's NT Commentary"),
]
CAP = 7000   # 주석 하나에서 줄 글자 수 (너무 길면 AI 가 앞부분만 봄)


G_CASE = {'N': '주격', 'G': '속격', 'D': '여격', 'A': '대격', 'V': '호격'}
G_NUM = {'S': '단수', 'P': '복수'}
G_GEN = {'M': '남성', 'F': '여성', 'N': '중성'}
G_TENSE = {'P': '현재', 'I': '미완료', 'F': '미래', 'A': '부정과거', 'R': '완료', 'L': '과거완료', 'X': ''}
G_VOICE = {'A': '능동태', 'M': '중간태', 'P': '수동태', 'E': '중간/수동태', 'D': '중간태(디포넌트)', 'O': '수동태(디포넌트)', 'N': '중간/수동태(디포넌트)', 'Q': '능동태', 'X': ''}
G_MOOD = {'I': '직설법', 'S': '가정법', 'O': '희구법', 'M': '명령법', 'N': '부정사', 'P': '분사', 'R': '분사(명령)'}
G_POS = {'N': '명사', 'A': '형용사', 'T': '관사', 'P': '인칭대명사', 'R': '관계대명사', 'C': '상호대명사', 'D': '지시대명사', 'K': '상관대명사', 'I': '의문대명사', 'X': '부정대명사', 'Q': '상관의문사', 'F': '재귀대명사', 'S': '소유대명사'}
G_WORD = {'CONJ': '접속사', 'CONJ-N': '부정접속사', 'COND': '조건접속사', 'PREP': '전치사', 'ADV': '부사', 'ADV-N': '부정부사', 'ADV-I': '의문부사', 'ADV-C': '비교급부사', 'ADV-S': '최상급부사', 'PRT': '불변사', 'PRT-N': '부정어', 'PRT-I': '의문불변사', 'INJ': '감탄사', 'HEB': '히브리어음역', 'ARAM': '아람어음역', 'ARAM-T': '아람어음역'}

def _cng(s):
    out = []
    for ch in s:
        if ch in G_CASE and not out: out.append(G_CASE[ch])
        elif ch in G_NUM and not any(x in ('단수', '복수') for x in out): out.append(G_NUM[ch])
        elif ch in G_GEN: out.append(G_GEN[ch])
    return out

def decode_greek(code):
    if not code: return ''
    if code in G_WORD: return G_WORD[code]
    parts = code.split('-')
    pos = parts[0]
    if pos == 'V':
        tvm = parts[1] if len(parts) > 1 else ''
        sec = ''
        if tvm.startswith('2'): sec = '제2 '; tvm = tvm[1:]
        tense = (sec + G_TENSE.get(tvm[0], '')) if tvm else ''
        voice = G_VOICE.get(tvm[1], '') if len(tvm) > 1 else ''
        mood = G_MOOD.get(tvm[2], '') if len(tvm) > 2 else ''
        rest = parts[2] if len(parts) > 2 else ''
        tail = [rest[0] + '인칭', G_NUM.get(rest[1], '')] if re.match(r'^[123]', rest) and len(rest) > 1 else _cng(rest)
        return ' '.join(x for x in ['동사', tense.strip(), voice, mood, *tail] if x)
    if pos == 'N' and len(parts) > 1 and parts[1] == 'PRI': return '고유명사'
    name = G_POS.get(pos, code)
    p1 = parts[1] if len(parts) > 1 else ''
    extra = []
    if re.match(r'^[123]', p1):
        extra.append(p1[0] + '인칭'); p1 = p1[1:]
        if pos == 'S' and len(p1) == 4: p1 = p1[1:]
    tail = _cng(p1)
    suf = '비교급' if len(parts) > 2 and parts[2] == 'C' else ('최상급' if len(parts) > 2 and parts[2] == 'S' else '')
    return ' '.join(x for x in [name, *extra, *tail, suf] if x)

def greek(b, c, v):
    try: s = G['books'][str(b)][c - 1][v - 1]
    except Exception: return []
    out = []
    for w in s.split(' '):
        p = w.split('|')
        if len(p) < 3: continue
        i = int(p[1], 36); L = LEX[i] if i < len(LEX) else None
        out.append({'w': p[0], 'm': p[2], 'lem': L[1] if L else '', 'tr': L[2] if L else '', 'id': L[0] if L else '',
                    'ko': L[4] if L else '', 'kd': L[5] if L else '', 'en': L[6] if L else '', 'gm': decode_greek(p[2]), 'i': i})
    return out

def lits(b, c):
    f = f'{P}/lit_{b}_{c}.json'
    return json.load(open(f))['v'] if os.path.exists(f) else {}

def blocks(b, c, v):
    """절 v 에 대한 주석들: AI 에게 줄 본문(v) + 검사용 본문(v-1..v+1)"""
    bi = b - 39; give, check = [], {}
    for n, (cid, fold, name) in enumerate(SRC, 1):
        f = f'{MS}/{fold}/{cid}/{bi}_{c}.json'
        if not os.path.exists(f): continue
        d = json.load(open(f))
        t = d.get(str(v), '')
        allt = '\n'.join(d.get(str(x), '') for x in (v - 1, v, v + 1))
        if len(t) < 40: continue
        sid = f'S{n}'
        give.append((sid, name, t[:CAP] + (' …(줄임)' if len(t) > CAP else '')))
        check[sid] = {'name': name, 'text': allt}
    return give, check

def build(b, c, v):
    L = lits(b, c); gw = greek(b, c, v)
    kv = lambda x: KB[b][c - 1][x - 1] if 0 < x <= len(KB[b][c - 1]) else ''
    lit = (L.get(str(v)) or {}).get('lit', '')
    give, check = blocks(b, c, v)
    lines = [f'[구절] {KNAME[b]} {c}:{v}', f'헬라어: ' + ' '.join(w['w'] for w in gw),
             f'직역(앱의 📜 원문 해석에 있는 문장 · 토막은 이 문장에서 그대로 잘라 씀): {lit}',
             f'개역개정: {kv(v)}']
    for x, lab in ((v - 1, '앞 절'), (v + 1, '뒤 절')):
        if kv(x): lines.append(f'[{lab}] {c}:{x} 직역: {(L.get(str(x)) or {}).get("lit", "") or "(없음)"} / 개역개정: {kv(x)}')
    lines.append('[원문 낱말]')
    for w in gw:
        lines.append(f"- {w['w']} [{w['lem']} {w['tr']}, {w['id']}] 문법 {w['m']} · 뜻: {w['ko']} · 영어: {w['en']}")
    # 낱말 사전 (관사 · 접속사 · 대명사 · 전치사 빼고)
    lexsrc = {}
    for w in gw:
        if re.match(r'^(T-|CONJ|P-|PREP|PRT)', w['m']) or w['id'] in lexsrc: continue
        d = DEFS[w['i']] if w['i'] < len(DEFS) else ''
        if d: lexsrc[w['id']] = (w['lem'], d[:1500])
    lines.append('[자료]  (src 의 s 에는 이 번호를, q 에는 그 자료의 영어 원문을 한 글자도 바꾸지 말고 이어진 그대로 붙여 넣음)')
    for sid, name, t in give: lines.append(f'{sid} ({name}):\n{t}\n')
    for k, (lem, d) in lexsrc.items():
        sid = 'L' + k; lines.append(f'{sid} (낱말 사전 Abbott-Smith · {lem}):\n{d}\n'); check[sid] = {'name': 'Abbott-Smith ' + lem, 'text': d}
    bon = '\n'.join(x for x in [(L.get(str(v - 1)) or {}).get('lit', ''), lit, (L.get(str(v + 1)) or {}).get('lit', '')] if x)
    check['본문'] = {'name': '본문 직역 (앞 절 · 이 절 · 뒤 절)', 'text': bon}
    meta = {'b': b, 'c': c, 'v': v, 'lit': lit, 'lit_nb': [(L.get(str(x)) or {}).get('lit', '') for x in (v - 1, v + 1)],
            'greek': [w['w'] for w in gw], 'lem': [w['lem'] for w in gw],
            'greek_nb': [w['w'] for x in (v - 1, v + 1) for w in greek(b, c, x)], 'check': check}
    return '\n'.join(lines), meta

PILOT = [(39, 5, 3), (39, 5, 4), (39, 5, 8), (39, 6, 12), (39, 8, 22), (39, 11, 28), (39, 16, 18), (40, 1, 15), (40, 10, 45), (47, 2, 20)]
if __name__ == '__main__':
    os.makedirs(f'{P}/in', exist_ok=True)
    for b, c, v in PILOT:
        txt, meta = build(b, c, v); k = f'{b}_{c}_{v}'
        open(f'{P}/in/{k}.txt', 'w').write(txt); json.dump(meta, open(f'{P}/in/{k}.meta.json', 'w'), ensure_ascii=False)
        print(k, len(txt), 'srcs', len([s for s in meta['check'] if s.startswith('S')]), 'lit' if meta['lit'] else 'NO LIT')
