# 💡 새 모양 — 프로그램 검사 (AI 없음)
import json, os, re, sys
sys.path.insert(0, os.path.expanduser('~/_t/pilot'))
from check import norm, check_sent, TERMS
P2 = os.path.expanduser('~/_t/pilot2')
STRONG = {'comm', 'lex', 'text', 'uw', 'open', 'tr'}

def fix_habit_ko(s):
    if not isinstance(s, str) or not s: return ''
    s = re.sub(r'(\([^)]*?)개역(?:개정|한글)([^)]*\))', r'\1개역성경\2', s)
    if '세례' not in s: return s
    parens = []
    def _save(m):
        parens.append(m.group(0))
        return f'\x00P{len(parens)-1}\x00'
    t = re.sub(r'\([^)]*개역[^)]*\)', _save, s)
    t = t.replace('세례 요한', '침례자 요한').replace('세례요한', '침례자 요한').replace('세례자 요한', '침례자 요한').replace('세례', '침례')
    return re.sub(r'\x00P(\d+)\x00', lambda m: parens[int(m.group(1))], t)

def src_ok(srcs, meta):
    why, qtext = [], ''
    for x in srcs or []:
        sid, q = str(x.get('s', '')), str(x.get('q', ''))
        c = meta['check'].get(sid)
        if not c: why.append(f'없는 자료 {sid}'); continue
        min_l = 3 if sid == '본문' else 6
        if len(norm(q)) < min_l: why.append(f'{sid} 인용이 너무 짧음'); continue
        ct = norm(c['text'])
        segs = [norm(re.sub(r'^(?:개역성경|개역개정|새번역|쉬운성경|본문|문단\s*제목)?\s*\d*[:장]?\d*절?\s*(?:직역|제목|개역성경|개역개정)?\s*:', '', sg.strip())) for sg in re.split(r'\.{2,}|…|\||/', q)]
        segs = [sg for sg in segs if len(sg) >= (3 if sid == '본문' else 4)]
        if not segs or not all(sg in ct for sg in segs): why.append(f'{sid} 인용이 자료에 없음: {q[:50]}')
        qtext += ' ' + q
    return why, qtext

def kind_rule(s, meta, sec):
    if sec in ('흐름', '갈림'): return []
    ks = {meta['check'].get(str(x.get('s')), {}).get('kind') for x in s.get('src') or []}
    return [] if ks & STRONG else ['근거가 번역·UTN·UST·Tyndale 뿐 (옛 주석·사전·본문 필요)']

NEG = re.compile(
    r'아니|아닙|아님|않|없|못|말라|마라|말아'
    r'|(?<![까버])지(?:도|는|를|만)?\s?(?:마십|마세|마시[오옵고며라기길]|마소서|마옵|맙시|말자|말고|말며|말기|말지|말도록|말게|말\s?것|마요|마(?![가-힣]))'
    r'|(?:걱정|염려|두려워|근심|놀라|의심)(?:은|는|하지)?\s?(?:마십|마세|마시[오옵]|마옵|마소서|맙시|마요|말고|마(?![가-힣]))')
NEG_MSG = '부정(아니다/않다) 이 직역과 다름'
INH_NEG = re.compile(r'부인|거절|거부|금하|막|버리|어기|배반|불법|불신|불순종|불의|거짓|모르|잃|잊|삼가|피하|떠나|원수|죄|악|외에|빼고|제외')
RESTR_POS = re.compile(r'오직|만|뿐|외에|빼고|제외')
def neg_diff(lit, easy):
    l_neg = bool(NEG.search(lit or ''))
    e_plain = re.sub(r'\[[^\]]*\]', ' ', easy or '')
    e_neg = bool(NEG.search(e_plain))
    if l_neg == e_neg: return False
    if not l_neg and e_neg and INH_NEG.search(lit or ''): return False
    if l_neg and not e_neg and RESTR_POS.search(easy or ''): return False
    return True

def easy_check(p, meta):
    why = []
    lit, easy = p.get('lit', ''), p.get('easy', '')
    if not easy: return ['쉬운 풀이 없음']
    if norm(easy) == norm(lit):
        why.append('쉬운 풀이가 직역과 똑같음(쉬운 말로 풀어 쓰지 않음)')
    if not p.get('easy_src') and meta.get('lit'):
        p['easy_src'] = [{'s': '본문', 'q': meta['lit']}]
    w, qtext = src_ok(p.get('easy_src'), meta); why += w
    if not p.get('easy_src'): why.append('쉬운 풀이 근거 없음')
    plain = re.sub(r'\[[^\]]*\]', ' ', easy); br = ' '.join(re.findall(r'\[([^\]]*)\]', easy))
    q = qtext.lower()
    for ko, en, lit_re in TERMS:
        if ko in plain and not re.search(lit_re, lit) and ko not in qtext:
            why.append(f'"{ko}" 가 직역에 없는데 [ ] 없이 들어감')
        elif ko in br and not re.search(en, q) and ko not in qtext and not re.search(lit_re, lit):
            why.append(f'[{ko}] 가 근거에 없음')
    if neg_diff(lit, easy): why.append(NEG_MSG)
    return why

def snap_parts_to_lit(parts, full_lit):
    """직역 토막들이 (괄호)나 [대괄호] 누락 등으로 살짝 어긋났을 때 원문 직역(full_lit)의 정확한 조각으로 자동 정렬"""
    if not parts or not full_lit: return
    cov = ' '.join(p.get('lit', '') for p in parts)
    if norm(cov) == norm(full_lit) and all(norm(p.get('lit', '')) in norm(full_lit) for p in parts):
        return
    words = full_lit.split()
    n_p = len(parts)
    if n_p == 1:
        parts[0]['lit'] = full_lit
        return
    if len(words) < n_p:
        parts[0]['lit'] = full_lit
        for p in parts[1:]: p['lit'] = ''
        return
    # 각 토막의 끝 어절을 words에서 찾거나 비례 배분하여 정확히 full_lit을 빈틈없이 분할
    cuts = [0]
    lens = [max(1, len(p.get('lit', ''))) for p in parts]
    tot_l = sum(lens)
    acc = 0
    for idx in range(n_p - 1):
        acc += lens[idx]
        target_w = max(cuts[-1] + 1, min(len(words) - (n_p - 1 - idx), round(len(words) * acc / tot_l)))
        # 주변 2어절 안에서 마지막 글자가 일치하거나 쉼표/마침표로 끝나는 지점 우선
        best_w = target_w
        p_tail = norm(parts[idx].get('lit', ''))[-3:]
        for cand in range(max(cuts[-1] + 1, target_w - 2), min(len(words) - (n_p - 1 - idx) + 1, target_w + 3)):
            w_tail = norm(' '.join(words[cuts[-1]:cand]))[-3:]
            if p_tail and w_tail == p_tail:
                best_w = cand; break
        cuts.append(best_w)
    cuts.append(len(words))
    for idx in range(n_p):
        parts[idx]['lit'] = ' '.join(words[cuts[idx]:cuts[idx + 1]])

def _list(x): return x if isinstance(x, list) else []
def _sent(x):
    if not isinstance(x, dict): return {'t': fix_habit_ko(x if isinstance(x, str) else ''), 'src': []}
    y = dict(x); y['src'] = [s for s in _list(x.get('src')) if isinstance(s, dict)]; y['refs'] = [r for r in _list(x.get('refs')) if isinstance(r, str)]
    y['t'] = fix_habit_ko(y.get('t') if isinstance(y.get('t'), str) else '')
    return y
def clean(d):
    d = d if isinstance(d, dict) else {}
    out = {k: [_sent(s) for s in _list(d.get(k))] for k in ('summary', 'background', 'flow')}
    parts = []
    for p in _list(d.get('parts')):
        if not isinstance(p, dict): continue
        q = dict(p); q['lit'] = q.get('lit') if isinstance(q.get('lit'), str) else ''; q['easy'] = fix_habit_ko(q.get('easy') if isinstance(q.get('easy'), str) else '')
        q['easy_src'] = [s for s in _list(p.get('easy_src')) if isinstance(s, dict)]; q['meaning'] = [_sent(s) for s in _list(p.get('meaning'))]
        parts.append(q)
    out['parts'] = parts
    out['debates'] = [{'issue': fix_habit_ko(str(x.get('issue', ''))), 'views': [_sent(s) for s in _list(x.get('views'))]} for x in _list(d.get('debates')) if isinstance(x, dict)]
    return out

def run(k):
    meta = json.load(open(f'{P2}/' + os.environ.get('MIND', 'in') + f'/{k}.meta.json'))
    if not meta.get('lit'): raise RuntimeError('직역이 비어 있어 검사하지 않음')
    oj_path = f'{P2}/' + os.environ.get('OUTD','out') + f'/{k}.json'
    raw_obj = json.load(open(oj_path))
    d = clean(raw_obj.get('card'))
    snap_parts_to_lit(d.get('parts', []), meta['lit'])
    raw_obj['card'] = d
    with open(oj_path + '.tmp', 'w') as f: json.dump(raw_obj, f, ensure_ascii=False, indent=1)
    os.replace(oj_path + '.tmp', oj_path)
    res = []
    def add(sec, s, extra=None):
        why = ([] if s.get('t', '').strip() else ['문장 없음']) + check_sent(s, meta, sec) + kind_rule(s, meta, sec)
        res.append({'sec': sec, 't': s.get('t', ''), 'src': s.get('src', []), 'refs': s.get('refs', []), 'prog': why, **(extra or {})})
    for s in d.get('summary', []): add('요약', s)
    cover = ''
    for n, p in enumerate(d.get('parts', [])):
        if not p.get('lit'): continue
        lit_ok = bool(p.get('lit')) and norm(p['lit']) in norm(meta['lit']); cover += ' ' + p.get('lit', '')
        res.append({'sec': '쉬운', 'part': n, 'lit': p.get('lit', ''), 'lit_ok': lit_ok, 'g': p.get('g', ''), 't': p.get('easy', ''),
                    'src': p.get('easy_src', []), 'warn': bool(p.get('warn')), 'prog': ([] if lit_ok else ['직역 토막이 직역에 없음']) + easy_check(p, meta)})
        for s in p.get('meaning', []): add('의미', s, {'part': n})
    for s in d.get('background', []): add('배경', s)
    for s in d.get('flow', []): add('흐름', s)
    for i, dbt in enumerate(d.get('debates', [])):
        for s in dbt.get('views', []): add('갈림', s, {'issue': dbt.get('issue', ''), 'di': i})
    full = norm(cover) == norm(meta['lit'])
    pj = f'{P2}/' + os.environ.get('OUTD','out') + f'/{k}.prog.json'
    with open(pj + '.tmp', 'w') as f: json.dump({'res': res, 'cover': full}, f, ensure_ascii=False, indent=1)
    os.replace(pj + '.tmp', pj)
    bad = [r for r in res if r['prog']]
    print(k, '문장', len(res), '버림', len(bad), '| 토막이 직역 전체를 덮음' if full else '| ⚠ 토막이 직역 전체를 덮지 않음')
    for r in bad: print('   ✗', r['sec'], '|', r['t'][:50], '|', '; '.join(r['prog'])[:220])
if __name__ == '__main__':
    for k in sys.argv[1:]: run(k)
