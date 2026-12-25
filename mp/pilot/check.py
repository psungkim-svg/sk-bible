# 💡 시범 — ① 프로그램 검사 (AI 없음): 인용이 자료에 글자 그대로 있는지 · 헬라어가 구절에 있는지 · 따옴표 말이 직역에 있는지 · 성경 장절이 있는지
import json, os, re, sys, unicodedata
H = os.path.expanduser; P = H('~/_t/pilot')
KB = json.load(open(H('~/sk-bible/nkrv.json')))
AB = '창 출 레 민 신 수 삿 룻 삼상 삼하 왕상 왕하 대상 대하 스 느 에 욥 시 잠 전 아 사 렘 애 겔 단 호 욜 암 옵 욘 미 나 합 습 학 슥 말 마 막 눅 요 행 롬 고전 고후 갈 엡 빌 골 살전 살후 딤전 딤후 딛 몬 히 약 벧전 벧후 요일 요이 요삼 유 계'.split()

def norm(s):
    s = unicodedata.normalize('NFD', s)
    s = ''.join(ch for ch in s if unicodedata.category(ch) != 'Mn')   # 헬라어 악센트 · 숨표 제거
    s = s.lower().replace('’', "'").replace('‘', "'").replace('“', '"').replace('”', '"').replace('—', '-').replace('–', '-')
    s = re.sub(r'[^\w]+', ' ', s)   # 문장부호는 무시 (글자 · 숫자만 비교)
    return re.sub(r'\s+', ' ', s).strip()

def ref_text(r):
    m = re.match(r'^\s*(\d?\s?[가-힣]+)\s*(\d+)\s*[:장]\s*(\d+)(?:\s*[-~]\s*(\d+))?', r)
    if not m: return None
    ab = m.group(1).replace(' ', '')
    if ab not in AB: return None
    b = AB.index(ab); c = int(m.group(2)); v0 = int(m.group(3)); v1 = int(m.group(4) or v0)
    try: return ' '.join(KB[b][c - 1][v - 1] for v in range(v0, v1 + 1))
    except Exception: return None

GREEK = re.compile(r'[\u0370-\u03FF\u1F00-\u1FFF]+(?:[\u0370-\u03FF\u1F00-\u1FFF\s]*[\u0370-\u03FF\u1F00-\u1FFF]+)?')

# 무게 있는 말: 한국어 문장에 있으면 인용(영어)이나 이 절 · 앞뒤 절 직역에도 있어야 함 (AI 가 근거 없이 덧붙이는 말을 프로그램이 잡음)
TERMS = [
 ('성령', r'spirit|ghost|paraclete|comforter', '성령'), ('죄', r'\bsin|transgress|guilt|iniquit|trespass|aton|propitia|expia', '죄'),
 ('이스라엘', r'israel|jew|hebrew', '이스라엘'), ('하나님의 백성', r'people of god|god.s people|chosen people', '하나님의 백성'),
 ('하나님 나라', r'kingdom', '나라|왕국'), ('하늘나라', r'kingdom', '나라|왕국'), ('천국', r'kingdom|heaven', '왕국'),
 ('십자가', r'cross|crucif', '십자가'), ('은혜', r'grace|favou?r|gift', '은혜'), ('믿음', r'faith|belie|trust', '믿'),
 ('회개', r'repent|change of mind|metanoia', '회개|마음을 바꾸'), ('구원', r'sav|salvation|deliver|redeem|redemption', '구원'),
 ('영원', r'eternal|everlasting|for ever|forever|perpetual|permanent', '영원'), ('사랑', r'\blove|charity|beloved', '사랑'),
 ('겸손', r'humbl|humility|lowl|meek', '겸손'), ('용서', r'pardon|forgiv|remission|remit', '용서|놓아'),
 ('심판', r'judg|condemn|punish', '심판'), ('메시아', r'messiah|christ|anointed', '크리스토스'), ('부활', r'resurrect|rise again|risen|raised', '부활'),
 ('모든', r'\ball\b|every|whole|entire|universal', '모든'), ('모두', r'\ball\b|every|both|whole', '모두|모든'), ('가장', r'most|\w+est\b|supreme|highest|chief|first', '가장'),
 ('오직', r'only|alone|sole|exclusiv|nothing but', '오직|만'), ('반드시', r'must|necess|certain|surely|always', '반드시'),
 ('결코', r'never|by no means|not at all|in no wise', '결코|않'), ('즉시', r'immediate|at once|instant|straightway', '즉시|곧'),
 ('지체', r'immediate|delay|at once|tarry', '즉시'), ('완전히', r'utter|complete|entire|whol|perfect|altogether|total', '완전'),
 ('단호', r'stern|decided|resolute|firm|peremptor', '단호'), ('긴급', r'urgen|haste|immediate', '긴급'),
 ('결단', r'decid|decision|resolv', '결단'), ('한정', r'only|exclusiv|limit|restrict|confine', '한정'),
]
def term_check(t, qtext, meta):
    why = []
    body = re.sub(r'["“][^"”]*["”]', ' ', t)   # 직역 인용 부분은 따옴표 검사가 따로 봄
    q = qtext.lower(); lit = ' '.join([meta['lit']] + meta['lit_nb'])
    for ko, en, lit_re in TERMS:
        if ko in body and ko not in q and not re.search(en, q) and not re.search(lit_re, lit + ' ' + q):
            why.append(f'"{ko}" 이(가) 근거에 없음')
    return why

def check_sent(s, meta, where):
    why = []
    srcs = s.get('src') or []
    if not srcs: why.append('근거 없음')
    qtext = ''
    for x in srcs:
        sid, q = str(x.get('s', '')), str(x.get('q', ''))
        c = meta['check'].get(sid)
        if not c: why.append(f'없는 자료 번호 {sid}'); continue
        nq = norm(q)
        if len(nq) < 12: why.append(f'{sid} 인용이 너무 짧음'); continue
        if nq not in norm(c['text']): why.append(f'{sid} 인용이 자료에 없음: {q[:60]}')
        qtext += ' ' + q
    t = s.get('t', '')
    if all(str(x.get('s')) != '본문' for x in srcs): why += term_check(t, qtext, meta)
    # 헬라어: 이 구절 · 앞뒤 절 · 표제어 · 이 문장의 인용 안에 있어야 함
    pool = norm(' '.join(meta['greek'] + meta['greek_nb'] + meta['lem']) + ' ' + qtext)
    for g in GREEK.findall(t):   # 토막 제목의 헬라어(g)가 틀리면 제목 헬라어만 빼고 문장은 둠 (g_ok)
        for w in norm(g).split():
            if w and w not in pool.split(): why.append(f'헬라어 {w} 가 구절·인용에 없음')
    # 큰따옴표 안: 직역(이 절 · 앞뒤 절)이나 refs 의 개역개정 안에 그대로 있어야 함
    allowed = norm(' '.join([meta['lit']] + meta['lit_nb']) + ' ' + qtext)
    for r in s.get('refs') or []:
        rt = ref_text(r)
        if rt is None: why.append(f'장절을 찾을 수 없음 {r}')
        else: allowed += ' ' + norm(rt)
    for q in re.findall(r'["“]([^"”]{2,})["”]', t):
        if norm(q) not in allowed: why.append(f'따옴표 말이 직역·개역개정에 없음: {q[:40]}')
    return why

def run(k):
    meta = json.load(open(f'{P}/in/{k}.meta.json'))
    raw = json.load(open(f'{P}/out/{k}.json'))
    d = raw['card']; res = []
    def add(sec, s, extra=None):
        why = check_sent(s, meta, sec)
        res.append({'sec': sec, 't': s.get('t', ''), 'src': s.get('src', []), 'refs': s.get('refs', []), 'prog': why, **(extra or {})})
    for s in d.get('big', []): add('큰 그림', s)
    for p in d.get('parts', []):
        lit_ok = norm(p.get('lit', '')) in norm(meta['lit'])
        for s in p.get('sents', []): add('① ' + p.get('lit', ''), s, {'lit_ok': lit_ok, 'g': p.get('g', '')})
    for s in d.get('link', []): add('② 연결', s)
    for dbt in d.get('debates', []):
        for s in dbt.get('views', []): add('③ ' + dbt.get('issue', ''), s)
    json.dump(res, open(f'{P}/out/{k}.prog.json', 'w'), ensure_ascii=False, indent=1)
    bad = sum(1 for r in res if r['prog'])
    print(k, '문장', len(res), '프로그램이 버림', bad)
    for r in res:
        if r['prog']: print('   ✗', r['sec'][:20], '|', r['t'][:50], '|', '; '.join(r['prog'])[:200])
    return res

if __name__ == '__main__':
    for k in sys.argv[1:]: run(k)
