# 큰 고정 자료(주석 16종 · uW 노트 · Abbott-Smith)를 한 덩어리 압축에서 풀기 — 이미 풀려 있으면 건너뜀
import os, subprocess
T = os.path.expanduser('~/_t')
def ensure():
    for arc, into, chk in [('msrc_data', '.cache/msrc', 'data/bh'), ('msrc_extra', '.cache/msrc', 'data/ha/matthew-henry'), ('uw', '.cache', 'uw/tn_MAT.tsv')]:
        if os.path.exists(f'{T}/{into}/{chk}'): continue
        if not os.path.exists(f'{T}/arch/{arc}.tar.xz'): continue
        os.makedirs(f'{T}/{into}', exist_ok=True)
        subprocess.run(['tar', '-xJf', f'{T}/arch/{arc}.tar.xz', '-C', f'{T}/{into}'], check=True)
if __name__ == '__main__': ensure()
