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
export type LitVerse = { lit: string; notes: LitNote[] };
type LitChap = { v: Record<string, LitVerse>; n: number; t: number };
export const LIT_NS = 'sk-ai-lit-v1';

const busy = new Map<string, Promise<LitChap | null>>();
const fresh = (c: LitChap | undefined) => !!c && (Object.keys(c.v).length >= c.n || Date.now() - c.t < 3 * 3600e3);

/** 이 장의 직역 (폰에 있으면 그것 · 없거나 덜 만들어졌으면 서버에 물음) */
export function loadLitChap(book: number, chapter: number, n: number): Promise<LitChap | null> {
  const k = `${book}:${chapter}`;
  const have = cacheGet<LitChap>(LIT_NS, k);
  if (fresh(have) || !hasGnt(book) || !n || typeof navigator !== 'undefined' && !navigator.onLine) return Promise.resolve(have || null);
  let p = busy.get(k);
  if (!p) {
    p = ask<{ v?: Record<string, LitVerse> }>({ step: 'lit-chap', q: 'x', b: book, c: chapter, n })
      .then(r => {
        const v = { ...(have?.v || {}), ...(r.v || {}) };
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
