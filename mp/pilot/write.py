# 💡 시범 — 좋은 AI 한 번으로 한 절 쓰기 (lab-raw)
import json, os, subprocess, sys, time
P = os.path.expanduser('~/_t/pilot'); KEY = open(os.path.expanduser('~/_t/lab.key')).read().strip()
GOOD = os.environ.get('GOOD', 'gemini-3-flash-preview,gemini-3.8-flash,gemini-3.6-flash').split(',')
def lab(sys_, inp, models, mx=12000, effort='medium', tag='x'):
    body = {'step': 'lab-raw', 'q': 'x', 'sys': sys_, 'input': inp, 'max': mx, 'effort': effort, 'models': models, 'stream': os.environ.get('STREAM', '1') == '1'}
    f = f'{P}/.cache/req/{tag}.json'; os.makedirs(f'{P}/.cache/req', exist_ok=True); open(f, 'w').write(json.dumps(body, ensure_ascii=False))
    t = time.time()
    r = subprocess.run(['curl', '-s', '--max-time', '620', '-X', 'POST', 'https://sk-bible.psungkim.workers.dev/api/ask', '-H', 'content-type: application/json',
                        '-H', 'x-sk-app: 1', '-H', 'x-sk-dev: sk-ask-lab', '-H', 'x-sk-lab: ' + KEY, '--data-binary', '@' + f], capture_output=True, text=True)
    try: d = json.loads(r.stdout)
    except Exception: d = {'err': r.stdout[:500]}
    d['_s'] = round(time.time() - t); return d
if __name__ == '__main__':
    os.makedirs(f'{P}/out', exist_ok=True)
    sysw = open(f'{P}/sys_write.txt').read()
    for k in sys.argv[1:]:
        if os.path.exists(f'{P}/out/{k}.json'): print(k, '이미 있음'); continue
        d = lab(sysw, open(f'{P}/in/{k}.txt').read(), GOOD, tag='w_' + k)
        if isinstance(d.get('out'), dict):
            json.dump({'card': d['out'], 'model': d.get('model'), 's': d['_s'], 'tries': d.get('tries')}, open(f'{P}/out/{k}.json', 'w'), ensure_ascii=False, indent=1)
            print(k, 'OK', d.get('model'), d['_s'], 's')
        else:
            json.dump(d, open(f'{P}/out/{k}.err.json', 'w'), ensure_ascii=False, indent=1)
            print(k, 'FAIL', d['_s'], 's', json.dumps(d, ensure_ascii=False)[:400])
