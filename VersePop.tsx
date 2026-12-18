import { useEffect, useRef, useState } from 'react';
import { copyVerses } from './copyv';
import { createPortal } from 'react-dom';
import { BOOKS } from './books';
import type { BibleData } from './bible';
import { useBackClose } from './utils';

/* ================================================================
   v2.1.5 구절 창 (사용자 선택 ②): 해설 카드 안에서 구약 인용 · 관련 구절을 누르면
   해설 카드 위에 그 장이 창으로 뜸 — 누른 절은 노랗게, 위아래로 앞뒤 절도 봄
   - ✕ · 뒤로 버튼 · 바깥(어두운 곳) 톡 = 창만 닫힘 → 보던 해설 카드 그대로
   - 아래 탭 개수 · 보던 탭은 바뀌지 않음
   ================================================================ */
export type PopRef = { book: number; chapter: number; verse: number; endVerse?: number };

export default function VersePop({ data, at, onClose }: { data: BibleData; at: PopRef; onClose: () => void }) {
  useBackClose(true, onClose);
  const ch = data[at.book]?.[at.chapter - 1] || [];
  const a = at.verse, z = Math.max(at.endVerse ?? a, a);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [sel, setSel] = useState<number[]>([]);   // v2.1.9 누른 절 (복사용)
  const tog = (v: number) => setSel(s => (s.includes(v) ? s.filter(x => x !== v) : [...s, v].sort((p, q) => p - q)));
  useEffect(() => {
    const el = bodyRef.current?.querySelector<HTMLElement>(`[data-pv="${a}"]`);
    const b = bodyRef.current;
    if (el && b) b.scrollTop = Math.max(0, b.scrollTop + el.getBoundingClientRect().top - b.getBoundingClientRect().top - 90);   // 누른 절 위로 앞 절이 조금 보이게
  }, [a, at.book, at.chapter]);
  const unit = at.book === 18 ? '편' : '장';
  return createPortal(
    <div className="vpop-back" onClick={onClose}>
      <div className="vpop" onClick={e => e.stopPropagation()} role="dialog" aria-label="구절 보기">
        <div className="vpop-h">
          <span className="vpop-t">{BOOKS[at.book].name} {at.chapter}{unit} <b>{a}{z > a ? '-' + z : ''}절</b></span>
          <button className="vpop-x" onClick={onClose} aria-label="닫기">✕</button>
        </div>
        <div className="vpop-body" ref={bodyRef}>
          {ch.map((t, i) => (
            <p key={i} data-pv={i + 1} onClick={() => tog(i + 1)} className={'verse vpop-v' + (i + 1 >= a && i + 1 <= z ? ' hl-yellow' : '') + (sel.includes(i + 1) ? ' vpop-sel' : '')}>
              <span className="vnum">{i + 1}</span>{t}
            </p>
          ))}
        </div>
        {sel.length > 0
          ? <div className="vpop-acts">
              <button className="primary" onClick={() => { copyVerses(data, at.book, at.chapter, sel); setSel([]); }}>📋 복사 ({sel.length}절)</button>
              <button onClick={() => setSel([])}>선택 해제</button>
            </div>
          : <div className="vpop-foot muted small">절을 누르면 복사 · ✕ · 뒤로 · 바깥 = 닫기</div>}
      </div>
    </div>,
    document.body,
  );
}
