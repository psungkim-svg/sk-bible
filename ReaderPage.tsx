import { Fragment, memo, ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { BibleData, buildCopyText, refLabel } from './bible';
import { BOOKS } from './books';
import {
  addBookmark, addMemory, goBack, goTo, HlColor, setHighlight, setSettings, updatePage, useStore,
} from './store';
import ChapterStudy from './ChapterStudy';
import { copyText, toast, useBackClose } from './utils';
import BookPicker from './BookPicker';
import ToolIcons, { Chev, setAuto, useAuto } from './ToolIcons';
import StudyView from './StudyView';
import { MapCard, BookIntro, ChapterMore } from './ChapterTop';
import { WordBox } from './Words';
import { getHeads, Head } from './headings';
import { pingRead } from './paras';
import { prefetchIntoChap } from './study';
import { prefetchLitChap } from './litData';

interface Props { index: number; data: BibleData; active: boolean; }

/* v1.3.3 형광펜은 한 가지(노랑)만 — 누르면 칠하고, 이미 칠한 곳을 다시 누르면 지움 */
const HL: HlColor = 'yellow';

export default function Reader({ index, data, active }: Props) {
  const page = useStore(s => s.pages[index]);
  const settings = useStore(s => s.settings);
  const highlights = useStore(s => s.highlights);
  const bookmarks = useStore(s => s.bookmarks);

  const { book, chapter } = page;
  const verses = data[book]?.[chapter - 1] ?? [];
  const isPsalm = book === 18;

  const [selected, setSelected] = useState<number[]>([]);
  const [anchor, setAnchor] = useState<number | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerBook, setPickerBook] = useState<number | null>(null);
  const [flashV, setFlashV] = useState<number | undefined>();
  const [studyOpen, setStudyOpen] = useState<number[] | null>(null);
  const [studyTab, setStudyTab] = useState<'explain' | 'xref' | 'lex'>('explain');
  /* 절을 짧게 누르면 아래에서 올라오는 해설 카드 */
  const [cardV, setCardV] = useState<number | null>(null);
  const [bgOpen, setBgOpen] = useState(false);
  useEffect(() => { setBgOpen(false); }, [book, chapter]);
  /* 📘 장 깊은 해설 */
  const [chapOpen, setChapOpen] = useState(false);
  const showWords = settings.showWords;
  const openChap = useMemo(() => () => setChapOpen(true), []);
  // v1.4 장 맨 위: 📝 읽기 전 요약(항상 보임) → [장 전체 더 알아보기 ▸] 하나에 배경·지명·지도·인물·장 깊은 해설·(1장) 책 소개
  const unit = book === 18 ? '편' : '장';
  const topSlot = useMemo<ReactNode>(() => (
    <>
      {/* v2.1.3 사용자 요청: 📝 읽기 전 요약은 뺌 (모든 책) */}
      <ChapterMore book={book} chapter={chapter}>
        {() => (
          <>
            {settings.showTopic && (
              <div className="cm-sec">
                <button className={'cr-btn' + (bgOpen ? ' open' : '')} onClick={() => setBgOpen(o => !o)}>
                  <span className="cr-t">🗺️ {chapter === 1 || data[book].length === 1 ? '책 전체 지도' : `${chapter}${unit} 지도`}</span><Chev open={bgOpen} />
                </button>
                {bgOpen && <MapCard data={data} book={book} chapter={chapter} onVerse={v => goTo(index, { book, chapter, verse: v })} />}
              </div>
            )}
            {showWords && <WordBox book={book} chapter={chapter} onVerse={v => goTo(index, { book, chapter, verse: v })} />}
            <div className="cm-sec">
              <button className="cr-btn" onClick={openChap}>
                <span className="cr-t">📘 {unit} 깊은 해설<span className="cr-sub">해석이 갈리는 곳 · 쉽게 정리 · 흐름 · 주석가별 · 궁금증 · 성경 전체 이야기 속에서</span></span><Chev open={false} />
              </button>
            </div>
            {chapter === 1 && <BookIntro data={data} book={book} compact onGo={(c, v) => goTo(index, { book, chapter: c, verse: v ?? 1 })} />}
          </>
        )}
      </ChapterMore>
    </>
  ), [data, book, chapter, bgOpen, index, showWords, active, settings.showTopic]); // eslint-disable-line react-hooks/exhaustive-deps
  // 🌙 5초 넘게 펴 둔 장만 "읽음"으로 알림 (넘겨 보기만 한 장은 빼고)
  useEffect(() => {
    if (!active) return;
    const t = setTimeout(() => pingRead(book, chapter), 5000);
    // 📖 말씀 속으로: 이 장에서 미리 만들어진 것을 받아 둠 (넘겨 보기만 하는 장은 빼려고 0.8초 뒤)
    const t2 = setTimeout(() => { prefetchIntoChap(book, chapter, verses.length); prefetchLitChap(book, chapter, verses.length); }, 800);
    return () => { clearTimeout(t); clearTimeout(t2); };
  }, [active, book, chapter]); // eslint-disable-line react-hooks/exhaustive-deps

  const scrollRef = useRef<HTMLDivElement>(null);

  // 북마크된 절 표시용
  const bookmarked = useMemo(() => {
    const set = new Set<number>();
    for (const b of bookmarks) if (b.book === book && b.chapter === chapter) b.verses.forEach(v => set.add(v));
    return set;
  }, [bookmarks, book, chapter]);

  /* ---------- 위치 복원 / 이동 시 스크롤 ---------- */
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const v = page.verse;
    if (!v || v <= 1) { el.scrollTop = 0; }
    else {
      const target = el.querySelector<HTMLElement>(`[data-v="${v}"]`);
      if (target) el.scrollTop = target.offsetTop - 12;
    }
    if (page.flash) {
      setFlashV(page.flash);
      const t = setTimeout(() => setFlashV(undefined), 2200);
      updatePage(index, { flash: undefined });
      return () => clearTimeout(t);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page.nav, book, chapter]);

  // 장이 바뀌면 선택 해제
  useEffect(() => { setSelected([]); setAnchor(null); setCardV(null); }, [book, chapter]);
  // 다른 페이지로 가면 선택 해제
  // v2.1.3 다른 탭으로 가도 열어 둔 해설 카드는 그대로 (돌아오면 그대로 있음) · 고른 절만 풂
  useEffect(() => { if (!active) setSelected([]); }, [active]);

  /* ---------- 읽던 위치 자동 저장 ---------- */
  const saveTimer = useRef<number>();
  const onScroll = () => {
    clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      const el = scrollRef.current;
      if (!el) return;
      const items = el.querySelectorAll<HTMLElement>('[data-v]');
      const top = el.scrollTop + 16;
      let lo = 0, hi = items.length - 1, found = 1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const it = items[mid];
        if (it.offsetTop + it.offsetHeight > top) { found = mid + 1; hi = mid - 1; } else lo = mid + 1;
      }
      if (el.scrollTop < 8) found = 1;
      if (found !== page.verse) updatePage(index, { verse: found });
    }, 300);
  };

  /* ---------- 장 이동 ---------- */
  const neighbor = (dir: 1 | -1, b0 = book, c0 = chapter): { book: number; chapter: number } | null => {
    let b = b0, c = c0 + dir;
    if (c < 1) { if (b === 0) return null; b -= 1; c = data[b].length; }
    else if (c > data[b].length) { if (b === 65) return null; b += 1; c = 1; }
    return { book: b, chapter: c };
  };
  const step = (dir: 1 | -1) => {
    const n = neighbor(dir);
    if (n) goTo(index, { ...n, verse: 1 }, { record: false, flash: false });
  };

  /* ---------- 좌우로 밀어서 장 넘기기 (손가락을 따라 부드럽게) ---------- */
  const pagerRef = useRef<HTMLDivElement>(null);
  const ghostRef = useRef<HTMLDivElement>(null);
  const [ghost, setGhost] = useState<{ dir: 1 | -1; book: number; chapter: number } | null>(null);
  const animating = useRef(false);
  const swipedAt = useRef(0);
  const live = useRef({ book, chapter, swipe: settings.swipe, hasSel: false, neighbor, step });
  live.current = { book, chapter, swipe: settings.swipe, hasSel: selected.length > 0 || cardV !== null, neighbor, step };

  const setX = (x: number, dir: number, withGhost: boolean, transition = '') => {
    const sc = scrollRef.current, gh = ghostRef.current, w = pagerRef.current?.clientWidth ?? 360;
    if (sc) { sc.style.transition = transition; sc.style.transform = x ? `translateX(${x}px)` : ''; }
    if (gh && withGhost) { gh.style.transition = transition; gh.style.transform = `translateX(${x + dir * w}px)`; }
  };
  const DUR = 240;
  const EASE = `transform ${DUR}ms cubic-bezier(.22,.8,.3,1)`;

  const commit = (dir: 1 | -1) => {
    const w = pagerRef.current?.clientWidth ?? 360;
    animating.current = true;
    setX(-dir * w, dir, true, EASE);
    window.setTimeout(() => {
      flushSync(() => { live.current.step(dir); setGhost(null); });
      setX(0, dir, false, 'none');
      animating.current = false;
    }, DUR + 10);
  };
  const cancel = (dir: number) => {
    animating.current = true;
    setX(0, dir, true, EASE);
    window.setTimeout(() => { setGhost(null); setX(0, dir, false, 'none'); animating.current = false; }, DUR + 10);
  };
  /** 버튼으로 장을 넘길 때도 같은 효과 */
  const animStep = (dir: 1 | -1) => {
    if (animating.current) return;
    const n = neighbor(dir);
    if (!n) return;
    if (!settings.swipe) { step(dir); return; }
    flushSync(() => setGhost({ dir, ...n }));
    setX(0, dir, true, 'none');
    void ghostRef.current?.offsetWidth; // 위치 적용 후 움직이기
    commit(dir);
  };

  useEffect(() => {
    const el = pagerRef.current;
    if (!el) return;
    let sx = 0, sy = 0, dx = 0, curDir = 0, lastX = 0, lastT = 0, vel = 0;
    let lock: 'h' | 'v' | null = null;
    let hasNb = false;
    const onStart = (e: TouchEvent) => {
      if (animating.current || e.touches.length > 1 || !live.current.swipe || live.current.hasSel) { lock = 'v'; return; }
      const t = e.touches[0];
      sx = lastX = t.clientX; sy = t.clientY; lastT = e.timeStamp;
      dx = 0; curDir = 0; vel = 0; lock = null;
    };
    const onMove = (e: TouchEvent) => {
      if (lock === 'v') return;
      const t = e.touches[0];
      const mx = t.clientX - sx, my = t.clientY - sy;
      if (!lock) {
        if (Math.abs(mx) < 10 && Math.abs(my) < 10) return;
        if (Math.abs(my) * 1.1 >= Math.abs(mx)) { lock = 'v'; return; }
        lock = 'h';
        sx = t.clientX - Math.sign(mx) * 2;
      }
      e.preventDefault();
      dx = t.clientX - sx;
      const dir: 1 | -1 = dx < 0 ? 1 : -1;
      if (dir !== curDir) {
        curDir = dir;
        const nb = live.current.neighbor(dir);
        hasNb = !!nb;
        flushSync(() => setGhost(nb ? { dir, ...nb } : null));
      }
      const dt = e.timeStamp - lastT;
      if (dt > 0) vel = 0.7 * ((t.clientX - lastX) / dt) + 0.3 * vel;
      lastX = t.clientX; lastT = e.timeStamp;
      setX(hasNb ? dx : dx * 0.25, dir, hasNb, 'none');
    };
    const onEnd = () => {
      if (lock !== 'h') { lock = null; return; }
      lock = null;
      swipedAt.current = Date.now();
      const w = el.clientWidth;
      const dir: 1 | -1 = dx < 0 ? 1 : -1;
      const fling = Math.abs(vel) > 0.35 && Math.abs(dx) > 30 && Math.sign(vel) === Math.sign(dx);
      if (hasNb && (Math.abs(dx) > w * 0.25 || fling)) commit(dir);
      else cancel(dir);
    };
    el.addEventListener('touchstart', onStart, { passive: true });
    el.addEventListener('touchmove', onMove, { passive: false });
    el.addEventListener('touchend', onEnd);
    el.addEventListener('touchcancel', onEnd);
    return () => {
      el.removeEventListener('touchstart', onStart);
      el.removeEventListener('touchmove', onMove);
      el.removeEventListener('touchend', onEnd);
      el.removeEventListener('touchcancel', onEnd);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ---------- 두 손가락으로 글자 크기 (화면 전체가 커지지 않고 글자만 커져서 줄이 다시 맞춰짐) ---------- */
  const [fsBadge, setFsBadge] = useState(false);
  const pinchAnchor = useRef<{ el: HTMLElement; off: number } | null>(null);
  const fsLive = useRef(settings.fontSize);
  fsLive.current = settings.fontSize;
  useEffect(() => {
    const el = pagerRef.current;
    if (!el) return;
    let d0 = 0, fs0 = 0, on = false, hideT = 0;
    const dist = (e: TouchEvent) => Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY) || 1;
    const start = (e: TouchEvent) => {
      if (e.touches.length !== 2) return;
      on = true; d0 = dist(e); fs0 = fsLive.current;
      // 밀어 넘기던 중이면 제자리로
      setX(0, 1, true, ''); setGhost(null);
      // 두 손가락 가운데에 있던 절이 그 자리에 머물게
      const sc = scrollRef.current;
      const mx = (e.touches[0].clientX + e.touches[1].clientX) / 2, my = (e.touches[0].clientY + e.touches[1].clientY) / 2;
      const v = (document.elementFromPoint(mx, my) as HTMLElement | null)?.closest<HTMLElement>('[data-v]');
      pinchAnchor.current = sc && v ? { el: v, off: v.offsetTop - sc.scrollTop } : null;
      clearTimeout(hideT); setFsBadge(true);
      e.preventDefault();
    };
    const move = (e: TouchEvent) => {
      if (!on || e.touches.length !== 2) return;
      e.preventDefault();
      const fs = Math.min(40, Math.max(13, Math.round(fs0 * Math.pow(dist(e) / d0, 0.6))));
      if (fs !== fsLive.current) setSettings({ fontSize: fs });
    };
    const end = (e: TouchEvent) => {
      if (!on || e.touches.length >= 2) return;
      on = false;
      hideT = window.setTimeout(() => { setFsBadge(false); pinchAnchor.current = null; }, 900);
    };
    el.addEventListener('touchstart', start, { passive: false });
    el.addEventListener('touchmove', move, { passive: false });
    el.addEventListener('touchend', end);
    el.addEventListener('touchcancel', end);
    return () => {
      el.removeEventListener('touchstart', start); el.removeEventListener('touchmove', move);
      el.removeEventListener('touchend', end); el.removeEventListener('touchcancel', end); clearTimeout(hideT);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useLayoutEffect(() => {
    const a = pinchAnchor.current, sc = scrollRef.current;
    if (a && sc && a.el.isConnected) sc.scrollTop = a.el.offsetTop - a.off;
  }, [settings.fontSize]);

  /* ---------- 절 누르기: 짧게 = 해설 카드, 길게 = 범위 선택 시작 (그다음 누른 절까지 이어서) ---------- */
  const lp = useRef<{ timer?: number; fired: boolean; x: number; y: number }>({ fired: false, x: 0, y: 0 });
  const onVerseTouchStart = (v: number, e: React.TouchEvent) => {
    const t = e.touches[0];
    lp.current.fired = false;
    lp.current.x = t.clientX; lp.current.y = t.clientY;
    clearTimeout(lp.current.timer);
    lp.current.timer = window.setTimeout(() => {
      lp.current.fired = true;
      selectRange(v);
      navigator.vibrate?.(25);
    }, 480);
  };
  const onVerseTouchMove = (e: React.TouchEvent) => {
    const t = e.touches[0];
    if (Math.abs(t.clientX - lp.current.x) > 10 || Math.abs(t.clientY - lp.current.y) > 10) clearTimeout(lp.current.timer);
  };
  const onVerseTouchEnd = () => clearTimeout(lp.current.timer);

  const toggle = (v: number) => {
    if (lp.current.fired) { lp.current.fired = false; return; }
    if (Date.now() - swipedAt.current < 350) return; // 밀어 넘기는 중 실수로 눌린 것
    if (selected.length) {
      // 범위 고르는 중: 처음 길게 누른 절 ~ 지금 누른 절
      if (selected.length === 1 && selected[0] === v) { clearSel(); return; }
      rangeTo(v);
      return;
    }
    setCardV(v);
  };
  const rangeTo = (v: number) => {
    const a = anchor ?? v;
    const [s, e] = a < v ? [a, v] : [v, a];
    const r: number[] = [];
    for (let i = s; i <= e; i++) r.push(i);
    setSelected(r);
  };
  const selectRange = (v: number) => {
    setCardV(null);
    if (selected.length && anchor !== null) { rangeTo(v); return; }
    setSelected([v]);
    setAnchor(v);
  };

  const clearSel = () => { setSelected([]); setAnchor(null); };

  /* ---------- ⏬ 자동 스크롤 ---------- */
  const auto = useAuto();
  const [atEnd, setAtEnd] = useState(false);
  useEffect(() => { setAtEnd(false); }, [book, chapter]);
  const autoRun = active && auto.on && !auto.paused && !atEnd && !selected.length && cardV === null && !studyOpen && !chapOpen && !pickerOpen;
  useEffect(() => {
    if (!autoRun) return;
    const el = scrollRef.current;
    if (!el) return;
    // 속도 1~10 → 1초에 움직이는 거리 (글씨 크기 · 줄 간격에 맞춰)
    const pxs = (4 + (settings.scrollSpeed - 1) * 4) * (settings.fontSize * settings.lineHeight) / 33;
    let raf = 0, last = performance.now(), pos = el.scrollTop;
    const step = (now: number) => {
      const dt = Math.min(100, now - last); last = now;
      if (Math.abs(el.scrollTop - pos) > 3) pos = el.scrollTop; // 손으로 움직였으면 거기서부터
      pos += pxs * dt / 1000;
      el.scrollTop = pos;
      if (el.scrollTop + el.clientHeight >= el.scrollHeight - 2) { setAtEnd(true); return; }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    // 화면을 만지면 잠시 멈춤
    const pause = () => setAuto({ paused: true });
    el.addEventListener('touchstart', pause, { passive: true });
    el.addEventListener('wheel', pause, { passive: true });
    return () => { cancelAnimationFrame(raf); el.removeEventListener('touchstart', pause); el.removeEventListener('wheel', pause); };
  }, [autoRun, settings.scrollSpeed, settings.fontSize, settings.lineHeight, book, chapter]);
  const speed = (d: number) => setSettings({ scrollSpeed: Math.min(10, Math.max(1, settings.scrollSpeed + d)) });
  const lastChapter = book === 65 && chapter === data[65].length;
  useBackClose(active && selected.length > 0, clearSel);

  const copyOpts = { bookStyle: settings.copyBookStyle, refPosition: settings.copyRefPosition, verseNumbers: settings.copyVerseNumbers };
  /** vs: 대상 절, keep: 카드에서는 닫지 않음 */
  const doCopy = async (vs = selected, keep = false) => {
    const text = buildCopyText(data, book, chapter, vs, copyOpts);
    toast((await copyText(text)) ? '복사했습니다 📋' : '복사하지 못했습니다');
    if (!keep) clearSel();
  };
  const doBookmark = (vs = selected, keep = false) => {
    const ok = addBookmark(book, chapter, vs);
    toast(ok ? `북마크 추가: ${refLabel(book, chapter, vs, true)}` : '이미 북마크에 있습니다');
    if (!keep) clearSel();
  };
  const doMemorize = (vs = selected, keep = false) => {
    const ok = addMemory(book, chapter, vs);
    toast(ok ? `암송 카드에 담았습니다 🧠 (북마크 → 암송)` : '이미 암송 카드에 있습니다');
    if (!keep) clearSel();
  };
  const isHl = (vs: number[]) => vs.length > 0 && vs.every(v => !!highlights[`${book}:${chapter}:${v}`]);
  const doHighlight = (vs = selected, keep = false) => {
    const off = isHl(vs);
    setHighlight(book, chapter, vs, off ? null : HL);
    toast(off ? '형광펜을 지웠습니다' : '형광펜을 칠했습니다');
    if (!keep) clearSel();
  };

  // 카드가 열리거나 다음 절로 바뀌면 그 절이 카드 위쪽에 보이게
  useEffect(() => {
    if (cardV === null) return;
    const el = scrollRef.current;
    const t = el?.querySelector<HTMLElement>(`[data-v="${cardV}"]`);
    if (!el || !t) return;
    const visTop = el.scrollTop, visBot = el.scrollTop + el.clientHeight * 0.28;
    if (t.offsetTop < visTop + 4 || t.offsetTop + Math.min(t.offsetHeight, el.clientHeight * 0.2) > visBot) {
      el.scrollTo({ top: Math.max(0, t.offsetTop - 12), behavior: 'smooth' });
    }
  }, [cardV]);
  const shownSel = useMemo(() => (cardV !== null ? [cardV] : selected), [cardV, selected]);
  const closeCard = () => { setCardV(null); };

  const sortedSel = [...selected].sort((a, b) => a - b);
  const chapUnit = isPsalm ? '편' : '장';

  return (
    <div className={'reader' + (active ? '' : ' inactive')}>
      <header className="rhead">
        <button className="icon-btn" disabled={!page.history.length} onClick={() => goBack(index)} aria-label="이전 위치">
          <svg viewBox="0 0 24 24" width="22" height="22"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </button>
        <button className="title-btn" onClick={() => { clearSel(); setPickerBook(book); setPickerOpen(true); }}>
          <span className="title-txt">{BOOKS[book].name} {chapter}{chapUnit}</span>
          <svg viewBox="0 0 24 24" width="16" height="16"><path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" /></svg>
        </button>
        <span className="head-sp-l" aria-hidden="true" />
        <button className="title-btn book-sel-mid" aria-label="성경 선택" onClick={() => { clearSel(); setPickerBook(null); setPickerOpen(true); }}>
          <span className="title-txt">성경 선택</span>
          <svg viewBox="0 0 24 24" width="16" height="16"><path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" /></svg>
        </button>
        <span className="head-sp-r" aria-hidden="true" />
        <ToolIcons />
      </header>

      <div className="pager" ref={pagerRef}>
        <div className={'scroll' + (cardV !== null ? ' with-sheet' : '')} ref={scrollRef} onScroll={onScroll}
          onClickCapture={cardV !== null ? (e => { e.stopPropagation(); e.preventDefault(); setCardV(null); }) : undefined}>{/* v2.1.4 해설 카드가 열려 있을 때 성경 쪽 아무 데나 톡 치면 카드만 닫힘 */}
          <ChapterBody
            data={data} book={book} chapter={chapter} highlights={highlights} bookmarked={bookmarked}
            selected={shownSel} flashV={flashV}
            topSlot={topSlot} showHeadings={settings.showHeadings} showTopic={settings.showTopic}
            handlers={{
              onClick: toggle,
              onTouchStart: onVerseTouchStart,
              onTouchMove: onVerseTouchMove,
              onTouchEnd: onVerseTouchEnd,
              onContext: selectRange,
            }}
          />
          <div className="chap-nav">
            <button onClick={() => animStep(-1)} disabled={book === 0 && chapter === 1}>‹ 이전 {chapUnit}</button>
            <button onClick={() => animStep(1)} disabled={book === 65 && chapter === data[65].length}>다음 {chapUnit} ›</button>
          </div>
        </div>
        {ghost && (
          <div className="scroll ghost" ref={ghostRef} style={{ transform: `translateX(${ghost.dir * 100}%)` }} aria-hidden>
            <GhostBody data={data} book={ghost.book} chapter={ghost.chapter} highlights={highlights} showHeadings={settings.showHeadings} showTopic={settings.showTopic} />
          </div>
        )}
      </div>

      {selected.length > 0 && (
        <div className="selbar">
          <div className="selbar-top">
            <span className="sel-label">{refLabel(book, chapter, sortedSel, true)}</span>
            <span className="sel-hint">끝 절을 누르세요</span>
            <button className="x-btn" onClick={clearSel} aria-label="선택 해제">✕</button>
          </div>
            <div className="selbar-actions">
              <button onClick={() => doCopy()}><Ico d="M8 8h11v13H8zM5 16V3h11" />복사</button>
              <button onClick={() => doBookmark()}><Ico d="M6 3h12v18l-6-5-6 5z" />북마크</button>
              <button className={isHl(selected) ? 'hl-on' : ''} onClick={() => doHighlight()}><Ico d="M4 20h7M14 4l6 6-9 9H5v-6z" />{isHl(selected) ? '형광펜 지우기' : '형광펜'}</button>
              <button onClick={() => { setStudyTab('xref'); setStudyOpen(sortedSel); clearSel(); }}><Ico d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />관련 성경 구절</button>
              <button onClick={() => { setStudyTab('explain'); setStudyOpen(sortedSel); clearSel(); }}><Ico d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z" />해설</button>
              <button onClick={() => { setStudyTab('lex'); setStudyOpen(sortedSel); clearSel(); }}><Ico d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2zM4 21V5M8 7h7M8 11h5" />낱말·인물</button>
              <button onClick={() => doMemorize()}><Ico d="M4 5h16v12H4zM8 21h8M12 17v4M8 10h8M8 13h5" />암송</button>
            </div>
        </div>
      )}

      {active && auto.on && !selected.length && (
        <div className="auto-bar">
          {atEnd ? (
            <>
              <span className="ab-end">장 끝</span>
              {!lastChapter && <button className="ab-next" onClick={() => { setAtEnd(false); setAuto({ paused: false }); animStep(1); }}>다음 {chapUnit}으로 ›</button>}
            </>
          ) : (
            <button className="ab-play" onClick={() => setAuto({ paused: !auto.paused })} aria-label={auto.paused ? '계속' : '멈춤'}>
              {auto.paused
                ? <svg viewBox="0 0 24 24" width="22" height="22"><path d="M8 5l11 7-11 7z" fill="currentColor" /></svg>
                : <svg viewBox="0 0 24 24" width="22" height="22"><path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" fill="currentColor" /></svg>}
            </button>
          )}
          {!atEnd && <>
            <button className="ab-sp" onClick={() => speed(-1)} disabled={settings.scrollSpeed <= 1} aria-label="느리게">−</button>
            <span className="ab-speed">속도 {settings.scrollSpeed}</span>
            <button className="ab-sp" onClick={() => speed(1)} disabled={settings.scrollSpeed >= 10} aria-label="빠르게">+</button>
          </>}
          <button className="ab-x" onClick={() => setAuto({ on: false })} aria-label="자동 스크롤 끄기">✕</button>
        </div>
      )}

      {fsBadge && <div className="fs-badge">글자 크기 <b>{settings.fontSize}</b>pt</div>}

      {cardV !== null && (
        <StudyView data={data} book={book} chapter={chapter} verses={[cardV]} page={index} active={active} onClose={closeCard}
          sheet={{
            actions: null,
            onPrev: cardV > 1 ? () => { setCardV(cardV - 1); } : undefined,
            onNext: cardV < verses.length ? () => { setCardV(cardV + 1); } : undefined,
          }} />
      )}

      {studyOpen && (
        <StudyView data={data} book={book} chapter={chapter} verses={studyOpen} page={index} active={active} initialTab={studyTab}
          onClose={() => setStudyOpen(null)} />
      )}


      {chapOpen && <ChapterStudy data={data} book={book} chapter={chapter} page={index} active={active} onClose={() => setChapOpen(false)} />}

      {pickerOpen && (
        <BookPicker
          data={data}
          currentBook={book}
          currentChapter={chapter}
          initialBook={pickerBook}
          onClose={() => setPickerOpen(false)}
          onSelect={ref => { setPickerOpen(false); goTo(index, { book: ref.book, chapter: ref.chapter, verse: ref.verse ?? 1 }); }}
        />
      )}
    </div>
  );
}

interface BodyProps {
  data: BibleData;
  book: number;
  chapter: number;
  highlights: Record<string, HlColor>;
  bookmarked?: Set<number>;
  selected?: number[];
  flashV?: number;
  limit?: number;
  onRetryParas?: () => void;
  topSlot?: ReactNode;
  bgOpen?: boolean;
  onTopicClick?: () => void;
  onChapStudy?: () => void;
  showHeadings?: boolean;
  showTopic?: boolean;
  handlers?: {
    onClick: (v: number) => void;
    onTouchStart: (v: number, e: React.TouchEvent) => void;
    onTouchMove: (e: React.TouchEvent) => void;
    onTouchEnd: () => void;
    onContext: (v: number) => void;
  };
}

/** 한 장의 본문 (지금 장 + 밀 때 옆에서 따라 들어오는 장) */
const ChapterBody = memo(function ChapterBody({ data, book, chapter, highlights, bookmarked, selected = [], flashV, limit, topSlot, showHeadings, handlers: h }: BodyProps) {
  const all = data[book]?.[chapter - 1] ?? [];
  const verses = limit ? all.slice(0, limit) : all;
  const headAt = new Map<number, Head[]>();
  if (showHeadings) for (const hd of getHeads(book, chapter)) headAt.set(hd.v, [...(headAt.get(hd.v) ?? []), hd]);
  return (
    <>
      <h2 className="chap-title">{BOOKS[book].name} {chapter}{book === 18 ? '편' : '장'}</h2>
      {topSlot}
      <div className="verses">
        {verses.map((t, i) => {
          const v = i + 1;
          const head = headAt.get(v);
          const hl = highlights[`${book}:${chapter}:${v}`];
          const m = t.match(/^(\[[^\]]+\])\s*(.*)$/); // 시편 표제 등
          return (
            <Fragment key={v}>
            {head?.map((hd, j) => (
              <h3 key={j} className="sec-head">{hd.title}{hd.refs && <span className="sec-refs">({hd.refs})</span>}</h3>
            ))}
            <p
              data-v={v}
              className={'verse' + (selected.includes(v) ? ' sel' : '') + (hl ? ' hl-' + hl : '') + (flashV === v ? ' flash' : '')}
              onClick={h && (() => h.onClick(v))}
              onTouchStart={h && (e => h.onTouchStart(v, e))}
              onTouchMove={h?.onTouchMove}
              onTouchEnd={h?.onTouchEnd}
              onContextMenu={h && (e => { e.preventDefault(); h.onContext(v); })}
            >
              <span className="vnum">{v}{bookmarked?.has(v) && <span className="bm-dot" />}</span>
              {m ? <><span className="vtitle">{m[1]}</span> {m[2]}</> : t}
            </p>
            </Fragment>
          );
        })}
      </div>
    </>
  );
});

/** 옆에서 따라 들어오는 장 (소제목도 함께) */
function GhostBody(p: { data: BibleData; book: number; chapter: number; highlights: Record<string, HlColor>; showHeadings: boolean; showTopic: boolean }) {
  return <ChapterBody {...p} limit={60} />;
}

function Ico({ d }: { d: string }) {
  return <svg viewBox="0 0 24 24" width="22" height="22"><path d={d} fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" /></svg>;
}

/* ---------- 🔍 관찰 돕기 ---------- */
