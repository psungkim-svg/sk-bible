# 작업공간 용량 줄이기 (12/21): 큰 자료는 ~/_t/arch/*.tar.xz 로 보관, 쓸 때는 ~/_t/.cache/ 에 풀어 씀 (.cache 는 저장 제외)
import os, subprocess
T = os.path.expanduser('~/_t')
def ensure():
    for arc, dst, into in (('msrc_data', '.cache/msrc/data', '.cache/msrc'), ('uw', '.cache/uw', '.cache')):
        if not os.path.isdir(f'{T}/{dst}'):
            os.makedirs(f'{T}/{into}', exist_ok=True)
            subprocess.run(['tar', '-xJf', f'{T}/arch/{arc}.tar.xz', '-C', f'{T}/{into}'], check=True)
if __name__ == '__main__': ensure(); print('ok')
