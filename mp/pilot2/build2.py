# 💡 새 모양 시범 — 절마다 자료 묶음 (AI 없음)
import json, gzip, os, re, sys, csv, subprocess
sys.path.insert(0, os.path.expanduser('~/_t/pilot'))
import build as B0
B0.CAP = 3500
from build import greek, lits, blocks, KB, DEFS, KNAME, SK
H = os.path.expanduser; P2 = H('~/_t/pilot2'); UW = H('~/_t/.cache/uw')
UWB = dict(enumerate('MAT MRK LUK JHN ACT ROM 1CO 2CO GAL EPH PHP COL 1TH 2TH 1TI 2TI TIT PHM HEB JAS 1PE 2PE 1JN 2JN 3JN JUD REV'.split(), 39))
TR = json.load(open(f'{SK}/tr-new-5.json')); TR.update(json.load(open(f'{SK}/tr-new-6.json')))
EASY = {}
for _ef in ('tr-easy-5.json', 'tr-easy-6.json'):
    if os.path.exists(f'{SK}/{_ef}'): EASY.update(json.load(open(f'{SK}/{_ef}')))
USFM = dict(UWB)   # 12/21 신약 27권 모두 (helloao 도 같은 USFM 이름)
KNAME[51] = '데살로니가전서'
_hao = {}
def hao(api, b, c):
    k = (api, b, c)
    if k not in _hao:
        f = f'{P2}/cache/{api}_{b}_{c}.json'; os.makedirs(f'{P2}/cache', exist_ok=True)
        if not os.path.exists(f):
            subprocess.run(['curl', '-s', '-o', f, f'https://bible.helloao.org/api/{api}/{USFM[b]}/{c}.json'])
        d = json.load(open(f)); out = {}
        for it in d['chapter']['content']:
            if it.get('type') == 'verse':
                t = ' '.join(x if isinstance(x, str) else x.get('text', '') for x in it['content'] if isinstance(x, (str, dict)))
                out[it['number']] = re.sub(r'\s+', ' ', t).strip()
        _hao[k] = out
    return _hao[k].get

def utn(b, c, v):
    out = []
    for r in csv.reader(open(f'{UW}/tn_{UWB[b]}.tsv'), delimiter='\t'):
        if len(r) > 6 and r[0] == f'{c}:{v}':
            note = re.sub(r'\[([^\]]*)\]\([^)]*\)', r'\1', r[6].replace('\\n', ' '))
            out.append((r[4], note))
    return out

def ust(b, c, v):
    s = open(f'{UW}/ust_{UWB[b]}.usfm').read()
    m = re.search(r'\\c %d\b(.*?)(?=\\c \d|\Z)' % c, s, re.S); ch = m.group(1)
    m = re.search(r'\\v %d\b(.*?)(?=\\v \d|\Z)' % v, ch, re.S); t = m.group(1) if m else ''
    t = re.sub(r'\\w ([^|]*)\|[^\\]*\\w\*', r'\1', t)
    t = re.sub(r'\\zaln-[se][^\\]*\\\*|\\zaln-e\\\*', '', t)
    t = re.sub(r'\\[a-z0-9-]+\*?', ' ', t)
    return re.sub(r'\s+', ' ', t).replace(' ,', ',').replace(' .', '.').strip()

def build(b, c, v):
    L = lits(b, c); gw = greek(b, c, v)
    kv = lambda x: KB[b][c - 1][x - 1] if 0 < x <= len(KB[b][c - 1]) else ''
    lit = (L.get(str(v)) or {}).get('lit', '')
    give, check = blocks(b, c, v)
    new = lambda x: (TR.get(str(b)) or [[]] * 99)[c - 1][x - 1] if x > 0 else ''
    lines = [f'[구절] {KNAME[b]} {c}:{v}', '헬라어: ' + ' '.join(w['w'] for w in gw),
             f'직역(📜 원문 해석의 문장 · 토막은 여기서 글자 그대로 잘라 씀): {lit}']
    for x, lab in ((v - 1, '앞 절'), (v + 1, '뒤 절')):
        if kv(x): lines.append(f'[{lab}] {c}:{x} 직역: {(L.get(str(x)) or {}).get("lit", "") or "(없음)"}')
    lines.append('[원문 낱말]')
    for w in gw: lines.append(f"- {w['w']} [{w['lem']} {w['tr']}] 문법 {w['m']} · 뜻: {w['ko']} · 영어: {w['en']}")
    lines.append('\n[자료]  (src 의 s 에는 자료 번호를, q 에는 그 자료의 원문을 한 글자도 바꾸지 말고 이어진 그대로)')
    # 번역 (쉬운 풀이의 근거)
    trs = [('T1', '개역개정', kv(v)), ('T2', '새번역', new(v)), ('T3', 'BSB', hao('BSB', b, c)(v, '')),
           ('T4', 'KJV', hao('eng_kjv', b, c)(v, '')), ('T5', 'NET', hao('eng_net', b, c)(v, ''))]
    for sid, name, t in trs:
        if t: lines.append(f'{sid} (번역 {name}): {t}'); check[sid] = {'name': name, 'text': t, 'kind': 'tr'}
    u = ust(b, c, v)
    if u: lines.append(f'T6 (UST · unfoldingWord 뜻풀이 번역): {u}'); check['T6'] = {'name': 'UST', 'text': u, 'kind': 'uw'}
    for n, (q, note) in enumerate(utn(b, c, v), 1):
        sid = f'U{n}'; lines.append(f'{sid} (UTN 번역 노트 · 헬라어 "{q}"): {note}'); check[sid] = {'name': 'UTN', 'text': note, 'kind': 'uw'}
    lines.append('')
    for sid, name, t in give:
        lines.append(f'{sid} ({name}):\n{t}\n'); check[sid]['kind'] = 'open' if name == 'Tyndale' else 'comm'
    seen = set()
    for w in gw:
        if re.match(r'^(T-|CONJ|P-|PREP|PRT)', w['m']) or w['id'] in seen: continue
        seen.add(w['id']); d = DEFS[w['i']] if w['i'] < len(DEFS) else ''
        if d:
            sid = 'L' + w['id']; lines.append(f'{sid} (낱말 사전 Abbott-Smith · {w["lem"]}):\n{d}\n')
            check[sid] = {'name': 'Abbott-Smith ' + w['lem'], 'text': d, 'kind': 'lex'}
    bon = '\n'.join(x for x in [(L.get(str(x)) or {}).get('lit', '') for x in range(max(1, v - 3), v + 4)] if x)
    check['본문'] = {'name': '본문 직역 (앞뒤 3절)', 'text': bon, 'kind': 'text'}
    meta = {'b': b, 'c': c, 'v': v, 'lit': lit, 'lit_nb': [(L.get(str(x)) or {}).get('lit', '') for x in (v - 1, v + 1)],
            'greek': [w['w'] for w in gw], 'lem': [w['lem'] for w in gw],
            'greek_nb': [w['w'] for x in (v - 1, v + 1) for w in greek(b, c, x)], 'check': check}
    return '\n'.join(lines), meta

PILOT = [(47, 2, 20), (39, 5, 3), (39, 5, 4), (39, 5, 8), (39, 6, 12), (39, 8, 22), (39, 11, 28), (39, 16, 18), (40, 1, 15), (40, 10, 45)]
if __name__ == '__main__':
    os.makedirs(f'{P2}/in', exist_ok=True)
    for b, c, v in PILOT:
        txt, meta = build(b, c, v); k = f'{b}_{c}_{v}'
        open(f'{P2}/in/{k}.txt', 'w').write(txt); json.dump(meta, open(f'{P2}/in/{k}.meta.json', 'w'), ensure_ascii=False)
        kinds = {}
        for s in meta['check'].values(): kinds[s['kind']] = kinds.get(s['kind'], 0) + 1
        print(k, len(txt), kinds, 'lit' if meta['lit'] else 'NO LIT')
