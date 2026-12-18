import { BibleData, buildCopyText, refLabel } from './bible';
import { getState } from './store';
import { copyText, toast } from './utils';

/* v2.1.9 어느 화면의 말씀이든 복사 (말씀 화면에서 꾹 눌러 복사하는 것과 같은 모양 · 설정의 '복사 형식' 그대로) */
function opts() {
  const s = getState().settings;
  return { bookStyle: s.copyBookStyle, refPosition: s.copyRefPosition, verseNumbers: s.copyVerseNumbers };
}

async function done(text: string) {
  toast((await copyText(text)) ? '복사했습니다 📋' : '복사하지 못했습니다');
}

/** 개역개정 절 복사. c2/v2 가 있으면 다음 장까지 (예: 1:20-2:3) */
export function copyVerses(data: BibleData, book: number, chapter: number, verses: number[], c2?: number, v2?: number) {
  const o = opts();
  if (c2 && c2 !== chapter && v2) {
    const parts: string[] = [];
    for (let c = chapter; c <= c2; c++) {
      const n = data[book]?.[c - 1]?.length || 0;
      const a = c === chapter ? verses[0] : 1, z = c === c2 ? Math.min(v2, n) : n;
      const vs: number[] = [];
      for (let v = a; v <= z; v++) vs.push(v);
      if (vs.length) parts.push(buildCopyText(data, book, c, vs, o));
    }
    return done(parts.join('\n\n'));
  }
  return done(buildCopyText(data, book, chapter, verses, o));
}

export function rangeVs(a: number, z?: number) {
  const out: number[] = [];
  for (let v = a; v <= Math.max(a, z ?? a); v++) out.push(v);
  return out;
}

/** 다른 번역(새번역 · BSB) 줄 복사: 번역 이름을 참조 옆에 */
export function copyOther(name: string, book: number, chapter: number, verses: number[], texts: string[]) {
  const o = opts();
  const label = `${refLabel(book, chapter, verses, o.bookStyle === 'short')} ${name}`;
  const num = o.verseNumbers === 'always' || (o.verseNumbers === 'auto' && verses.length > 1);
  const body = verses.map((v, i) => (num ? `${v} ` : '') + (texts[i] || '')).join('\n');
  return done(o.refPosition === 'top' ? `(${label})\n${body}` : `${body}\n(${label})`);
}
