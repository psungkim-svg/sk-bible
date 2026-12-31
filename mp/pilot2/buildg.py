# 💡 묶음: 한 번에 여러 절 (같은 단락) — 자료는 한 번만 넣음 + 앱 내장 자료(구약인용·관주·문단제목·용어/지명사전·STEPBible 원어문법) 및 공개 주석 18종·T4T·TW·각주 연결 (원문·직역 중심, 기존 한국어 역본 배제)
import json, os, re, sys
import build2 as B
from build import greek, lits, KB, DEFS, KNAME, MS, SRC, SK
P2 = B.P2; CAPG = int(os.environ.get('CAPG', '2000'))

ALL_BKS = '창세기 출애굽기 레위기 민수기 신명기 여호수아 사사기 룻기 사무엘상 사무엘하 열왕기상 열왕기하 역대상 역대하 에스라 느헤미야 에스더 욥기 시편 잠언 전도서 아가 이사야 예레미야 예레미야애가 에스겔 다니엘 호세아 요엘 아모스 오바댜 요나 미가 나훔 하박국 스바냐 학개 스가랴 말라기 마태복음 마가복음 누가복음 요한복음 사도행전 로마서 고린도전서 고린도후서 갈라디아서 에베소서 빌립보서 골로새서 데살로니가전서 데살로니가후서 디모데전서 디모데후서 디도서 빌레몬서 히브리서 야고보서 베드로전서 베드로후서 요한일서 요한이서 요한삼서 유다서 요한계시록'.split()
def _load_opt(fn):
    p = f'{SK}/{fn}'
    return json.load(open(p)) if os.path.exists(p) else {}
OTQ = _load_opt('otq.json')
XREF = _load_opt('xref.json')
BSBH = _load_opt('bsb-headings.json')
DCT = _load_opt('dict.json')
GEO = _load_opt('geo.json')
TYPE_KO = {'R': '지역', 'C': '도시·성읍', 'M': '산', 'W': '강·바다·호수', 'V': '골짜기', 'I': '섬', 'L': '장소'}

def _clean_habit_ko(s):
    if not isinstance(s, str) or not s: return ''
    return s.replace('세례 요한', '침례자 요한').replace('세례요한', '침례자 요한').replace('세례자 요한', '침례자 요한').replace('세례', '침례')

def _ref_ko(b, c, v1, v2=None):
    try:
        v2 = v2 or v1
        L_ref = lits(b, c) if b >= 39 else {}
        txts = []
        for v in range(v1, min(v2 + 1, len(KB[b][c - 1]) + 1)):
            if not (0 < v <= len(KB[b][c - 1])): continue
            lt = (L_ref.get(str(v)) or {}).get('lit', '') if L_ref else ''
            txts.append(lt if lt else _clean_habit_ko(KB[b][c - 1][v - 1]))
        if not txts: return ''
        ref = f'{ALL_BKS[b]} {c}:{v1}' + (f'-{v2}' if v2 > v1 else '')
        return f'{ref} "{" ".join(txts)}"'
    except Exception:
        return ''

def _load_ha(sub, bi, c):
    f = f'{MS}/ha/{sub}/{bi}_{c}.json'
    return json.load(open(f)) if os.path.exists(f) else {}

def build_group(b, c, vs):
    L = lits(b, c); kv = lambda x: KB[b][c - 1][x - 1] if 0 < x <= len(KB[b][c - 1]) else ''
    bi = b - 39
    t4t_ch = _load_ha('t4t', bi, c)
    fn_ch = _load_ha('footnotes', bi, c)
    tw_ch = _load_ha('tw', bi, c)

    check = {}; lines = [f'[구절들] {KNAME[b]} {c}:{",".join(map(str, vs))}  (아래 대상 구절마다 따로 완전한 풀이를 씀 · 모든 용어는 원문과 본문 직역 기준)']
    ctx_vs = sorted({x for v in vs for x in (v - 2, v - 1, v + 1, v + 2) if 0 < x <= len(KB[b][c - 1]) and x not in vs})
    ctx_lines = []
    if ctx_vs:
        lines.append('[주변 문맥 구절 (본문 직역)]')
        for x in ctx_vs:
            lit_x = (L.get(str(x)) or {}).get('lit', '')
            if not lit_x: continue
            cl = f'- {c}:{x} 직역: {lit_x}'
            lines.append(cl); ctx_lines.append(cl)
    for v in vs:
        gw = greek(b, c, v)
        kor_v = kv(v)
        lines.append(f'\n== {c}:{v} ==\n헬라어: ' + ' '.join(w['w'] for w in gw))
        lines.append(f'직역({c}:{v} · 토막은 여기서 글자 그대로): {(L.get(str(v)) or {}).get("lit", "")}')
        if kor_v:
            lines.append(f'개역성경({c}:{v} · 원문과 번역이 다를 때 괄호 안 대조 설명에만 참조): {kor_v}')
        w_items = []
        for w in gw:
            kd_s = f"({w['kd']})" if w.get('kd') else ''
            en_s = f" / {w['en']}" if w.get('en') else ''
            gm_s = w.get('gm') or w['m']
            w_items.append(f"{w['w']} [{w['lem']} {w['tr']}, {gm_s}] 뜻: {w['ko']}{kd_s}{en_s}")
        wtxt = ' | '.join(w_items)
        wk = f'W_{v}'
        lines.append(f'{wk} (STEPBible 원문 낱말·문법 분석 {c}:{v}): {wtxt}')
        check[wk] = {'name': 'STEPBible 원문·문법', 'text': wtxt, 'kind': 'lex'}

    lines.append('\n[자료]  (src 의 s 에는 자료 번호를, q 에는 그 자료의 원문을 한 글자도 바꾸지 말고 이어진 그대로 15~400자)')
    h_parts = []
    for src_h, label in [(BSBH, 'BSB')]:
        ch_h = (src_h.get(str(b)) or {}).get(str(c)) or []
        for item in ch_h:
            if isinstance(item, list) and len(item) >= 2:
                par = f' ({item[2]})' if len(item) > 2 and item[2] else ''
                h_parts.append(f'{label} {c}:{item[0]}절 제목: {item[1]}{par}')
    htxt = ' / '.join(h_parts)
    if htxt:
        lines.append(f'H (문단 제목 · {KNAME[b]} {c}장): {htxt}')
        check['H'] = {'name': '문단 제목', 'text': htxt, 'kind': 'text'}

    new_tr = lambda x: (B.TR.get(str(b)) or [[]] * 99)[c - 1][x - 1]
    easy_tr = lambda x: ((getattr(B, 'EASY', {}) or {}).get(str(b)) or [[]] * 99)[c - 1][x - 1] if getattr(B, 'EASY', None) else ''
    for v in vs:
        # 기존 한국어 역본(T1 개역개정, T2 새번역, T7 쉬운성경)은 작성 AI 프롬프트(lines)에는 절대 넣지 않고, 기존 대기열 호환용 check 사전에만 유지
        for sid, name, t in [
            ('T1', '개역개정', kv(v)),
            ('T2', '새번역', new_tr(v)),
            ('T7', '쉬운성경', easy_tr(v)),
        ]:
            if t: check[f'{sid}_{v}'] = {'name': name, 'text': t, 'kind': 'tr'}
        for sid, name, t in [
            ('T3', 'BSB', B.hao('BSB', b, c)(v, '')),
            ('T4', 'KJV', B.hao('eng_kjv', b, c)(v, '')),
            ('T5', 'NET', B.hao('eng_net', b, c)(v, '')),
        ]:
            if t: k = f'{sid}_{v}'; lines.append(f'{k} ({name} {c}:{v}): {t}'); check[k] = {'name': name, 'text': t, 'kind': 'tr'}
        u = B.ust(b, c, v)
        if u: k = f'T6_{v}'; lines.append(f'{k} (UST 뜻풀이 번역 {c}:{v}): {u}'); check[k] = {'name': 'UST', 'text': u, 'kind': 'uw'}
        t4 = t4t_ch.get(str(v), '')
        if t4: k = f'T8_{v}'; lines.append(f'{k} (T4T 번역가용 뜻풀이 성경 {c}:{v}): {t4}'); check[k] = {'name': 'T4T 뜻풀이 성경', 'text': t4, 'kind': 'uw'}
        fn_t = fn_ch.get(str(v), '')
        if fn_t: k = f'FN_{v}'; lines.append(f'{k} (성경 원문·해설 각주 {c}:{v}): {fn_t}'); check[k] = {'name': '성경 원문·해설 각주', 'text': fn_t, 'kind': 'uw'}
        tw_t = tw_ch.get(str(v), '')
        if tw_t: k = f'TW_{v}'; lines.append(f'{k} (unfoldingWord 성경 핵심 용어 사전 {c}:{v}): {tw_t}'); check[k] = {'name': 'unfoldingWord 용어 사전', 'text': tw_t, 'kind': 'lex'}
        for n, (q, note) in enumerate(B.utn(b, c, v), 1):
            k = f'U{v}_{n}'; lines.append(f'{k} (UTN 번역 노트 {c}:{v} · "{q}"): {note}'); check[k] = {'name': 'UTN', 'text': note, 'kind': 'uw'}
        ot_list = OTQ.get(f'{b}.{c}.{v}') or []
        if ot_list:
            ot_strs = []
            for item in ot_list[:5]:
                ob, oc, ov1, ov2 = item[0], item[1], item[2], item[3]
                kind_lbl = '구약 배경·암시' if (len(item) > 4 and item[4]) else '구약 직접 인용'
                r_s = _ref_ko(ob, oc, ov1, ov2)
                if r_s: ot_strs.append(f'[{kind_lbl}] {r_s}')
            if ot_strs:
                k = f'OT_{v}'; ott = ' | '.join(ot_strs)
                lines.append(f'{k} (구약 인용·배경 원문 {c}:{v}): {ott}')
                check[k] = {'name': '구약 원문', 'text': ott, 'kind': 'text'}
        xr_str = XREF.get(f'{b}.{c}.{v}', '')
        if xr_str:
            toks = xr_str.split()
            parsed = []
            for tok in toks:
                m = re.match(r'^(\d+)\.(\d+)\.(\d+)(?:-(\d+))?$', tok)
                if m:
                    parsed.append((int(m.group(1)), int(m.group(2)), int(m.group(3)), int(m.group(4) or m.group(3))))
            chosen = parsed[:3]
            if len(parsed) > 3:
                is_gosp = 39 <= b <= 42
                for xb, xc, xv1, xv2 in parsed[3:]:
                    is_ot = any(q[0] == xb and q[1] == xc and xv1 <= q[3] and xv2 >= q[2] for q in ot_list)
                    is_par = is_gosp and 39 <= xb <= 42 and xb != b
                    if is_ot or is_par:
                        chosen.append((xb, xc, xv1, xv2))
                        if len(chosen) >= 5: break
            xr_items = [r_s for xb, xc, xv1, xv2 in chosen if (r_s := _ref_ko(xb, xc, xv1, min(xv2, xv1 + 2)))]
            if xr_items:
                k = f'X_{v}'; xrt = ' | '.join(xr_items)
                lines.append(f'{k} (관주 · 관련 성경 구절 {c}:{v}): {xrt}')
                check[k] = {'name': '관주', 'text': xrt, 'kind': 'text'}

    d_entries = {}
    ck = f'{b}.{c}'
    vset = set(vs) | {x for v in vs for x in (v - 1, v + 1)}
    v_search_text = ' '.join(((L.get(str(x)) or {}).get('lit', '') + ' ' + _clean_habit_ko(kv(x))) for x in vset)
    dch = (DCT.get('ch') or {}).get(ck) or []
    dt_list = DCT.get('t') or []
    for i in range(0, len(dch) - 1, 2):
        tidx, vn = dch[i], dch[i + 1]
        if vn in vset and 0 <= tidx < len(dt_list):
            t_it = dt_list[tidx]
            t_name = _clean_habit_ko(t_it[0])
            t_desc = _clean_habit_ko(t_it[2])
            d_entries[f'용어:{t_name}'] = f'{t_name}: {t_desc}'
    for t_it in dt_list:
        if len(t_it) >= 3 and len(t_it[0]) >= 2:
            t_name = _clean_habit_ko(t_it[0])
            if (t_name in v_search_text or t_it[0] in v_search_text) and f'용어:{t_name}' not in d_entries:
                d_entries[f'용어:{t_name}'] = f'{t_name}: {_clean_habit_ko(t_it[2])}'
    gch = (GEO.get('ch') or {}).get(ck) or [[], []]
    gpl = GEO.get('pl') or []
    dpm = DCT.get('pm') or []
    for pidx, vn in (gch[0] if gch else []):
        if vn in vset and 0 <= pidx < len(gpl):
            pl = gpl[pidx]
            pm = dpm[pidx] if pidx < len(dpm) and dpm[pidx] else ''
            tk = TYPE_KO.get(pl[3], '지명')
            desc = f'{pl[0]} ({tk})' + (f' — 현재 위치: {pm}' if pm else '')
            d_entries[f'지명:{pl[0]}'] = desc
    if d_entries:
        lines.append('')
        for dn, (_, dtxt) in enumerate(d_entries.items(), 1):
            k = f'D{dn}'; lines.append(f'{k} (성경 용어·지명 사전): {dtxt}')
            check[k] = {'name': '성경 사전', 'text': dtxt, 'kind': 'lex'}

    lines.append('')
    for n, (cid, fold, name) in enumerate(SRC, 1):
        f = f'{MS}/{fold}/{cid}/{bi}_{c}.json'
        if not os.path.exists(f): continue
        d = json.load(open(f)); seen = []
        for v in vs:
            t = d.get(str(v), '')
            if t and t not in seen: seen.append(t)
        t = '\n'.join(seen)
        if len(t) < 30: continue
        cap_here = 1600 if cid in ('tsk', 'easton', 'family', 'pnt') else CAPG
        k = f'S{n}'; lines.append(f'{k} ({name}):\n{t[:cap_here]}{" …(줄임)" if len(t) > cap_here else ""}\n')
        all_vs = sorted({x for v in vs for x in (v - 1, v, v + 1) if x > 0})
        allt = '\n'.join(d.get(str(x), '') for x in all_vs)
        check[k] = {'name': name, 'text': allt, 'kind': 'comm'}
    seenl = set()
    for v in vs:
        for w in greek(b, c, v):
            if re.match(r'^(T-|CONJ|P-|PREP|PRT)', w['m']) or w['lem'] in ('εἰμί','λέγω','αὐτός','οὗτος','ὅς','τις','πᾶς') or w['id'] in seenl: continue
            seenl.add(w['id']); d = DEFS[w['i']] if w['i'] < len(DEFS) else ''
            if d: k = 'L' + w['id']; lines.append(f'{k} (Abbott-Smith · {w["lem"]}):\n{d[:650]}\n'); check[k] = {'name': 'Abbott-Smith ' + w['lem'], 'text': d, 'kind': 'lex'}
    bon_vs = sorted({x for v in vs for x in range(max(1, v - 3), min(len(KB[b][c - 1]), v + 3) + 1)})
    bon_parts = []
    for x in bon_vs:
        lx = (L.get(str(x)) or {}).get('lit', '')
        kx = kv(x)
        if not lx: continue
        bon_parts.append(f'{c}:{x} 직역: {lx}')
        bon_parts.append(lx.strip())
        if kx:
            bon_parts.append(f'{c}:{x} 개역성경: {kx}')
            bon_parts.append(kx.strip())
    if htxt: bon_parts.append(htxt)
    bon_parts.extend(ctx_lines)
    check['본문'] = {'name': '본문 직역·문맥', 'text': '\n'.join(bon_parts), 'kind': 'text'}
    metas = {}
    for v in vs:
        metas[v] = {'b': b, 'c': c, 'v': v, 'lit': (L.get(str(v)) or {}).get('lit', ''), 'lit_nb': [(L.get(str(x)) or {}).get('lit', '') for x in (v - 1, v + 1)],
                    'greek': [w['w'] for w in greek(b, c, v)], 'lem': [w['lem'] for w in greek(b, c, v)],
                    'greek_nb': [w['w'] for x in (v - 1, v + 1) for w in greek(b, c, x)], 'check': check}
    return '\n'.join(lines), metas
if __name__ == '__main__':
    b, c = int(sys.argv[1]), int(sys.argv[2]); vs = [int(x) for x in sys.argv[3].split(',')]
    txt, metas = build_group(b, c, vs); g = f'{b}_{c}_{"-".join(map(str, vs))}'
    os.makedirs(f'{P2}/ing', exist_ok=True); open(f'{P2}/ing/{g}.txt', 'w').write(txt)
    for v, m in metas.items(): json.dump(m, open(f'{P2}/ing/{b}_{c}_{v}.meta.json', 'w'), ensure_ascii=False)
    print(g, len(txt))
