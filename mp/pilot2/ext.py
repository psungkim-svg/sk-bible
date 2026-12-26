# 구글 밖 무료 AI (Groq, OpenRouter) 직접 호출 — write.lab 과 같은 모양의 결과 {'out','model','_s','tries'}
# 모델 이름 앞에 groq: / or: 를 붙이면 여기로, 아니면 기존 lab(서버 경유 구글)로.
import datetime, json, os, re, time, urllib.request
from write import lab as glab
K = lambda n: (open(os.path.expanduser(f'~/_t/{n}.key')).read().strip() if os.path.exists(os.path.expanduser(f'~/_t/{n}.key')) else '')
EP = {'groq': ('https://api.groq.com/openai/v1/chat/completions', 'groq'),
      'or': ('https://openrouter.ai/api/v1/chat/completions', 'openrouter')}
SKIPF = os.path.expanduser('~/_t/pilot2/cache/skip.json')
SKIP_TSF = os.path.expanduser('~/_t/pilot2/cache/skip_ts.json')
def _day(m):
    now = datetime.datetime.now(datetime.UTC).replace(tzinfo=None)
    return (now - datetime.timedelta(hours=8)).strftime('%Y-%m-%d') if not (':' in m and m.split(':', 1)[0] in EP) else now.strftime('%Y-%m-%d')
def _load_skip():
    try: return json.load(open(SKIPF))
    except Exception: return {}
def _load_skip_ts():
    try: return json.load(open(SKIP_TSF))
    except Exception: return {}
def is_skipped(m):
    return _load_skip().get(m) == _day(m)
def skip_add(m):
    try:
        os.makedirs(os.path.dirname(SKIPF), exist_ok=True)
        day = _day(m)
        now_ts = datetime.datetime.now(datetime.UTC).replace(tzinfo=None).strftime('%Y-%m-%d %H:%M:%S UTC')
        d = _load_skip(); d[m] = day
        tmp = f'{SKIPF}.{os.getpid()}.tmp'
        with open(tmp, 'w') as f: json.dump(d, f, ensure_ascii=False)
        os.replace(tmp, SKIPF)
        ts_d = _load_skip_ts()
        if not isinstance(ts_d.get(m), dict) or ts_d[m].get('day') != day:
            ts_d[m] = {'day': day, 'ts': now_ts}
            tmp2 = f'{SKIP_TSF}.{os.getpid()}.tmp'
            with open(tmp2, 'w') as f: json.dump(ts_d, f, ensure_ascii=False)
            os.replace(tmp2, SKIP_TSF)
    except Exception: pass
def _is_rpd(err):
    s = (err or '').lower()
    return ('429' in s and any(k in s for k in ('perday', 'per-day', 'per day', 'rpd', 'requests per day'))) or '오늘 한도' in s
def _json(s):
    s = re.sub(r'^```(?:json)?\s*|\s*```$', '', (s or '').strip())
    try: return json.loads(s)
    except Exception: pass
    i, j = s.find('{'), s.rfind('}')
    if i >= 0 and j > i:
        try: return json.loads(s[i:j + 1])
        except Exception: return None
def call(model, sys_, inp, mx=12000, effort='medium', t=600):
    for k in range(4):
        o, err = _call(model, sys_, inp, mx, effort, t)
        if _is_rpd(err): skip_add(model); return None, err
        if o is not None: return o, err
        if 'temporarily rate-limited' in (err or '').lower() and k < 3:
            time.sleep(8 * (k + 1)); continue
        if 'groq 413' in (err or '').lower() and 'tokens per minute' in (err or '').lower() and k < 2:
            time.sleep(22 * (k + 1)); continue
        m = re.search(r'try again in ([\d.]+)s', err or '')
        if not m or float(m.group(1)) > 90: return o, err
        time.sleep(float(m.group(1)) + 2)
    return o, err
def _call(model, sys_, inp, mx=12000, effort='medium', t=600):
    pv, name = model.split(':', 1); url, kn = EP[pv]; key = K(kn)
    if not key: return None, f'{kn} 열쇠 없음'
    body = {'model': name, 'messages': [{'role': 'system', 'content': sys_}, {'role': 'user', 'content': inp}],
            'max_tokens': max(mx, 2048) if (pv == 'groq' and 'gpt-oss' in name) else mx, 'temperature': 0.2}
    if pv == 'groq' and 'gpt-oss' in name: body['reasoning_effort'] = effort
    if pv == 'or': body['reasoning'] = {'effort': effort}
    body['response_format'] = {'type': 'json_object'}
    req = urllib.request.Request(url, json.dumps(body, ensure_ascii=False).encode(), {
        'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json', 'User-Agent': 'Mozilla/5.0',
        'HTTP-Referer': 'https://sk-bible.psungkim.workers.dev', 'X-Title': 'SK-bible'})
    try:
        with urllib.request.urlopen(req, timeout=t) as r: d = json.loads(r.read())
    except urllib.error.HTTPError as e: return None, f'{pv} {e.code}: {e.read()[:400].decode("utf8", "ignore")}'
    except Exception as e: return None, f'{pv} {e}'
    if d.get('error'): return None, f'{pv}: {str(d["error"])[:400]}'
    txt = ((d.get('choices') or [{}])[0].get('message') or {}).get('content')
    o = _json(txt)
    if not isinstance(o, dict): return None, f'{pv} JSON 아님: {(txt or "")[:200]}'
    return o, None
def _mark_glab(d):
    for tr in (d.get('tries') or []) if isinstance(d, dict) else []:
        if isinstance(tr, dict) and tr.get('model') and _is_rpd(tr.get('err', '')):
            skip_add(tr['model'])
def lab(sys_, inp, models, mx=12000, effort='medium', tag='x'):
    models = [m for m in models if not is_skipped(m)]
    if not models: return {'error': '오늘 한도 다 씀', 'tries': [], '_s': 0}
    t = time.time(); tries = []; gm = []
    for m in models:
        if ':' in m and m.split(':', 1)[0] in EP:
            if gm: d = glab(sys_, inp, gm, mx, effort, tag); _mark_glab(d); gm = []
            else: d = None
            if d and isinstance(d.get('out'), dict): return d
            if d: tries += d.get('tries') or [{'err': str(d)[:300]}]
            t1 = time.time(); o, err = call(m, sys_, inp, mx, effort)
            tries.append({'model': m, 'ms': int((time.time() - t1) * 1000), 'err': err})
            if o is not None: return {'out': o, 'model': m, 'tries': tries, '_s': round(time.time() - t)}
        else: gm.append(m)
    if gm:
        d = glab(sys_, inp, gm, mx, effort, tag); _mark_glab(d)
        if isinstance(d.get('out'), dict): return d
        tries += d.get('tries') or [{'err': str(d)[:300]}]
    return {'error': '모두 실패', 'tries': tries, '_s': round(time.time() - t)}
