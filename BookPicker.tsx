import { useState } from 'react';
import { BibleData, parseRef, Ref, refLabel } from './bible';
import { BOOKS } from './books';
import { useBackClose } from './utils';
import { BookIntro } from './ChapterTop';

interface Props {
  data: BibleData;
  currentBook: number;
  currentChapter?: number;
  initialBook?: number | null;
  onSelect: (r: Ref) => void;
  onClose: () => void;
}

export default function BookPicker({ data, currentBook, currentChapter, initialBook, onSelect, onClose }: Props) {
  const [testament, setTestament] = useState<'OT' | 'NT'>(BOOKS[currentBook].testament);
  // initialBook이 없으면 현재 책의 장 선택부터, null이면 책 목록부터 연다 (뒤로 누르면 책 목록으로)
  const [book, setBook] = useState<number | null>(initialBook === undefined ? currentBook : initialBook);
  const [q, setQ] = useState('');
  useBackClose(true, () => (book !== null ? setBook(null) : onClose()));

  const parsed = q.trim() ? parseRef(q, data) : null;
  const go = () => { if (parsed) onSelect(parsed); };

  return (
    <div className="overlay">
      <div className="ov-head">
        <button className="icon-btn" onClick={() => (book !== null ? setBook(null) : onClose())} aria-label="뒤로">
          <svg viewBox="0 0 24 24" width="22" height="22"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" /></svg>
        </button>
        <div className="ov-title">{book === null ? '성경 선택' : `${BOOKS[book].name} — 장 선택`}</div>
        <button className="icon-btn" onClick={onClose} aria-label="닫기">✕</button>
      </div>

      <div className="quick">
        <input
          value={q}
          onChange={e => setQ(e.target.value)}
          onKeyDown={e => e.key === 'Enter' && go()}
          placeholder="빠른 이동  예) 요3:16 · 시23 · 롬8:28"
          enterKeyHint="go"
        />
        <button className="primary" disabled={!parsed} onClick={go}>이동</button>
      </div>
      {q.trim() && (
        <div className="quick-hint">
          {parsed ? <>→ <b>{refLabel(parsed.book, parsed.chapter, parsed.verse ? [parsed.verse] : undefined)}</b></> : '책 이름과 장을 입력하세요 (예: 창1, 요한복음 3:16)'}
        </div>
      )}

      {book === null ? (
        <>
          <div className="seg">
            <button className={testament === 'OT' ? 'on' : ''} onClick={() => setTestament('OT')}>구약 (39)</button>
            <button className={testament === 'NT' ? 'on' : ''} onClick={() => setTestament('NT')}>신약 (27)</button>
          </div>
          <div className="book-grid">
            {BOOKS.map((b, i) => b.testament !== testament ? null : (
              <button key={i} className={'book-btn ' + b.testament + (i === currentBook ? ' cur' : '')} onClick={() => setBook(i)}>
                <span className="abbr">{b.abbr}</span>
                <span className={'full len' + Math.min(b.name.length, 7)}>{b.name}</span>
              </button>
            ))}
          </div>
        </>
      ) : (
        <>
          <div className="picker-intro">
            <BookIntro data={data} book={book} compact onGo={(c, v) => onSelect({ book, chapter: c, verse: v })} />
          </div>
          <div className="chap-grid">
            {data[book].map((_, i) => (
              <button key={i} className={i + 1 === currentChapter ? 'cur' : undefined} onClick={() => onSelect({ book, chapter: i + 1 })}>{i + 1}</button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
