/* ================================================================
   📜 직역 · 원문 설명 (신약) — v1.3.15 · 해설 개편 3단계
   - 서버가 2분마다 조금씩 미리 만들어 둠 (마태복음부터 · 헬라어 낱말 · 문법 · 사전만 보고 옮김 · 검사 거침)
   - 장을 펴면 그 장의 것을 한꺼번에 받아 폰에 저장 → 절을 누르면 바로 (인터넷 없어도)
   - 아직 다 만들지 않은 장은 하루 몇 번만 다시 물어봄
   ================================================================ */
import { ask } from './study';
import { cacheGet, cacheSet } from './aicache';
import { hasGnt } from './gntData';

export type LitNote = { w: string; t: string };
/** wm: v1.3.17 직역 어절마다 그 뜻이 나온 헬라어 낱말 번호들 (0부터) · 0 = 연결 못 함 · 없으면 아직 연결 안 됨 */
export type LitVerse = { lit: string; notes: LitNote[]; wm?: number[][] | 0 };
type LitChap = { v: Record<string, LitVerse>; n: number; t: number };
export const LIT_NS = 'sk-ai-lit-v3';   // v2.0.0: 새 규칙(한다체 · 좋은 모델)으로 처음부터 다시 만든 직역을 받도록
// (옛)    // v1.3.17: 고친 직역을 다시 받도록 (v1 에는 고장 난 직역이 남아 있을 수 있음)

const busy = new Map<string, Promise<LitChap | null>>();
// 다 받았고 직역마다 연결도 끝났으면 다시 묻지 않음 · 아니면 3시간마다 다시 물음
const done = (c: LitChap) => Object.keys(c.v).length >= c.n && Object.values(c.v).every(x => !x.lit || x.wm !== undefined);
const fresh = (c: LitChap | undefined) => !!c && (done(c) || Date.now() - c.t < 3 * 3600e3);

/** 이 장의 직역 (폰에 있으면 그것 · 없거나 덜 만들어졌으면 서버에 물음) */
export function loadLitChap(book: number, chapter: number, n: number): Promise<LitChap | null> {
  const k = `${book}:${chapter}`;
  const have = cacheGet<LitChap>(LIT_NS, k);
  if (fresh(have) || !hasGnt(book) || !n || typeof navigator !== 'undefined' && !navigator.onLine) return Promise.resolve(have || null);
  let p = busy.get(k);
  if (!p) {
    p = ask<{ v?: Record<string, LitVerse> }>({ step: 'lit-chap', q: 'x', b: book, c: chapter, n })
      .then(r => {
        const v = { ...(r.v || {}) };   // 서버 것이 기준 (서버에서 지우고 다시 만드는 절이 있으므로)
        const c = { v, n, t: Date.now() };
        if (Object.keys(v).length) cacheSet(LIT_NS, k, c);
        return c;
      })
      .catch(() => have || null)
      .finally(() => { setTimeout(() => busy.delete(k), 60e3); });
    busy.set(k, p);
  }
  return p;
}
/** 장을 펴면 미리 받아 둠 */
export function prefetchLitChap(book: number, chapter: number, n: number) {
  if (hasGnt(book)) loadLitChap(book, chapter, n).catch(() => {});
}

/* v1.3.16 📖 사전 풀이 한국어 번역 (Abbott-Smith → 한국어 · AI 번역 후 검사) — 낱말을 처음 누를 때 받아 폰에 저장 */
export const DEFKO_NS = 'sk-defko-v1';
type DefKo = { ko: string; t: number };
export async function loadDefKo(strong: string): Promise<string> {
  const have = cacheGet<DefKo>(DEFKO_NS, strong);
  if (have?.ko) return have.ko;
  if (have && Date.now() - have.t < 12 * 3600e3) return '';   // 아직 번역 안 됨 → 반나절 뒤에 다시 물음
  if (typeof navigator !== 'undefined' && !navigator.onLine) return '';
  try {
    const r = await ask<{ ko?: string }>({ step: 'defko', q: 'x', s: strong });
    const ko = typeof r.ko === 'string' ? r.ko : '';
    cacheSet(DEFKO_NS, strong, { ko, t: Date.now() });
    return ko;
  } catch { return ''; }
}
