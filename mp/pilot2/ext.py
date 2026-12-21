# 구글 밖 무료 AI (Groq, OpenRouter) 직접 호출 — write.lab 과 같은 모양의 결과 {'out','model','_s','tries'}
# 모델 이름 앞에 groq: / or: 를 붙이면 여기로, 아니면 기존 lab(서버 경유 구글)로.
import json, os, re, time, urllib.request
from write import lab as glab
K = lambda n: (open(os.path.expanduser(f'~/_t/{n}.key')).read().strip() if os.path.exists(os.path.expanduser(f'~/_t/{n}.key')) else '')
EP = {'groq': ('https://api.groq.com/openai/v1/chat/completions', 'groq'),
      'or': ('https://openrouter.ai/api/v1/chat/completions', 'openrouter')}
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
        m = re.search(r'try again in ([\d.]+)s', err or '')
        if o is not None or not m or float(m.group(1)) > 90: return o, err
        time.sleep(float(m.group(1)) + 2)
    return o, err
def _call(model, sys_, inp, mx=12000, effort='medium', t=600):
    pv, name = model.split(':', 1); url, kn = EP[pv]; key = K(kn)
    if not key: return None, f'{kn} 열쇠 없음'
    body = {'model': name, 'messages': [{'role': 'system', 'content': sys_}, {'role': 'user', 'content': inp}],
            'max_tokens': mx, 'temperature': 0.2}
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
def lab(sys_, inp, models, mx=12000, effort='medium', tag='x'):
    t = time.time(); tries = []; gm = []
    for m in models:
        if ':' in m and m.split(':', 1)[0] in EP:
            if gm: d = glab(sys_, inp, gm, mx, effort, tag); gm = []
            else: d = None
            if d and isinstance(d.get('out'), dict): return d
            if d: tries += d.get('tries') or [{'err': str(d)[:300]}]
            t1 = time.time(); o, err = call(m, sys_, inp, mx, effort)
            tries.append({'model': m, 'ms': int((time.time() - t1) * 1000), 'err': err})
            if o is not None: return {'out': o, 'model': m, 'tries': tries, '_s': round(time.time() - t)}
        else: gm.append(m)
    if gm:
        d = glab(sys_, inp, gm, mx, effort, tag)
        if isinstance(d.get('out'), dict): return d
        tries += d.get('tries') or [{'err': str(d)[:300]}]
    return {'error': '모두 실패', 'tries': tries, '_s': round(time.time() - t)}
