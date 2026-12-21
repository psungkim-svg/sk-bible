import { useEffect, useState, useSyncExternalStore } from 'react';
import { applyUpdate, BUILD_TIME, formatBuildTime, markUpdatedSeen, subscribeUpdate, updatedNotice, updateReady, updateVersion } from './pwa';
import { BibleData, loadBible } from './bible';
import { BOOKS } from './books';
import BookmarksView from './BookmarksView';
import Reader from './ReaderPage';   // v1.3.5: 새 이름 (GitHub에 Reader.tsx가 안 바뀌는 문제를 피하려고)
import SearchView from './SearchView';
import SettingsView from './SettingsView';
import ReadingView from './ReadingView';
import { closeXtab, navBack, openTab, Tab, useStore, xtabIndex } from './store';
import { initBackHandling, registerToast, setRootBack, useWakeLock } from './utils';

/* 아래 페이지 버튼 글씨: 한 화면에 5개가 항상 보이도록, 칸 너비에 맞춰 크기를 줄임 (최대 = 메뉴 글씨 크기) */
let measureCtx: CanvasRenderingContext2D | null = null;
/** v2.1.9 아래 탭이 이만큼까지는 한 화면에 다 보임 (새 탭이 생겨도 보던 탭이 밀려나지 않게) · 넘으면 옆으로 밀기 */
const FIT = 7;
function fitFont(text: string, maxPx: number, widthPx: number, bold: boolean) {
  if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d');
  if (!measureCtx) return maxPx;
  const fam = getComputedStyle(document.body).fontFamily || 'sans-serif';
  measureCtx.font = `${bold ? 700 : 400} 100px ${fam}`;
  const w = measureCtx.measureText(text).width;
  if (!w) return maxPx;
  return Math.max(9, Math.min(maxPx, Math.floor((widthPx * 100 / w) * 10) / 10));
}
function useWindowWidth() {
  const [w, setW] = useState(() => window.innerWidth);
  useEffect(() => {
    const on = () => setW(window.innerWidth);
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return w;
}

const THEME_COLORS = { light: '#7a2e2e', sepia: '#6b4a2b', dark: '#15171c' };

export default function App() {
  const [data, setData] = useState<BibleData | null>(null);
  const [error, setError] = useState('');
  const [toastMsg, setToastMsg] = useState('');
  const tab = useStore(s => s.tab);
  const settings = useStore(s => s.settings);
  const pages = useStore(s => s.pages);
  const winW = useWindowWidth();

  useEffect(() => { loadBible().then(setData).catch(e => setError(String(e.message || e))); }, []);

  useEffect(() => {
    let t: number;
    registerToast(msg => { setToastMsg(msg); clearTimeout(t); t = window.setTimeout(() => setToastMsg(''), 1800); });
    // 안드로이드 뒤로 버튼 → 이전 화면
    setRootBack(navBack);
    initBackHandling();
  }, []);

  // 테마/글자 적용
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = settings.theme;
    root.style.setProperty('--fs', settings.fontSize + 'px');
    root.style.setProperty('--menu', (settings.menuFontSize || 20) + 'px');
    root.style.setProperty('--desc', (settings.descFontSize || 20) + 'px');
    root.style.setProperty('--title', (settings.titleFontSize || 22) + 'px');
    root.style.setProperty('--lh', String(settings.lineHeight));
    root.style.setProperty('--dlh', String(settings.descLineHeight || 1.45));
    root.style.setProperty('--vg', settings.verseGap + 'px');
    root.style.setProperty('--side', settings.sideMargin + 'px');
    root.dataset.font = settings.fontFamily;
    root.dataset.vnum = settings.verseNumStyle;
    root.dataset.wrap = settings.wrapMode;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLORS[settings.theme]);
  }, [settings.theme, settings.fontSize, settings.lineHeight, settings.fontFamily, settings.verseGap, settings.sideMargin, settings.verseNumStyle, settings.wrapMode, settings.menuFontSize, settings.descFontSize, settings.titleFontSize, settings.descLineHeight]);

  // 페이지 개수를 줄였을 때
  useEffect(() => {
    if (typeof tab === 'number' && tab >= settings.pageCount) openTab(0, false);
  }, [settings.pageCount, tab]);

  useWakeLock(settings.keepAwake && typeof tab === 'number');

  // 페이지가 많을 때 지금 페이지 버튼이 보이도록
  useEffect(() => {
    if (typeof tab === 'number') document.querySelector('.bottom-nav .nav-btn.on')?.scrollIntoView({ inline: 'nearest', block: 'nearest', behavior: 'smooth' });
  }, [tab, settings.pageCount]);

  if (error) return <div className="splash"><div>⚠️ {error}</div><button onClick={() => location.reload()}>다시 시도</button></div>;
  if (!data) return <div className="splash"><div className="spinner" /><div>성경을 불러오는 중…</div></div>;

  const pageIdx = Array.from({ length: settings.pageCount }, (_, i) => i);
  const xt = xtabIndex(settings.pageCount);

  return (
    <div className="app">
      <main className="main">
        {pageIdx.map(i => <Reader key={i} index={i} data={data} active={tab === i} />)}
        <BookmarksView data={data} active={tab === 'bookmarks'} />
        <SearchView data={data} active={tab === 'search'} />
        <SettingsView active={tab === 'settings'} />
        <ReadingView data={data} active={tab === 'reading'} />
      </main>

      {/* 하단: 페이지마다 지금 읽는 곳(책 · 장 · 절)을 보여 줍니다 */}
      <nav className={'bottom-nav' + (settings.pageCount > FIT ? ' many' : '')}>
        {pageIdx.map(i => {
          const p = pages[i];
          const name = BOOKS[p.book].name;
          const cv = `${p.chapter}${p.book === 18 ? '편' : '장'} ${p.verse}절`;
          const cell = winW / Math.min(settings.pageCount, settings.pageCount > FIT ? 5 : FIT) - 10; // 칸 너비 - 여백
          const menu = settings.menuFontSize || 20;
          const fs = fitFont(name, menu, cell, true);
          const fsCv = fitFont(cv, menu, cell, tab === i);
          return (
            <button key={i} className={'nav-btn pg' + (tab === i ? ' on' : '')} onClick={() => openTab(i as Tab)}>
              <span className="pg-book" style={{ fontSize: fs }}>{name}</span>
              <span className="pg-cv" style={{ fontSize: fsCv }}>{cv}</span>
              {i === xt && <span className="pg-x" role="button" aria-label="새 탭 닫기" onClick={e => { e.stopPropagation(); closeXtab(); }}>✕</span>}
            </button>
          );
        })}
      </nav>

      <UpdateBar />
      <UpdatedNotice />
      {toastMsg && <div className="toast">{toastMsg}</div>}
    </div>
  );
}

/** 새 버전이 준비되면 아래쪽에 "업데이트" 버튼 (누르면 업데이트, ✕는 이번만 숨김) */
function UpdateBar() {
  const ready = useSyncExternalStore(subscribeUpdate, updateReady);
  const ver = useSyncExternalStore(subscribeUpdate, updateVersion);
  const [hide, setHide] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!ready || hide) return null;
  return (
    <div className="update-bar">
      <button className="update-go" disabled={busy} onClick={() => { setBusy(true); applyUpdate(); }}>
        {busy ? '업데이트 중…' : <>🆕 새 버전{ver ? ` v${ver}` : ''}이 있습니다 · <b>눌러서 업데이트</b></>}
      </button>
      {!busy && <button className="update-x" onClick={() => setHide(true)} aria-label="나중에">✕</button>}
    </div>
  );
}

/** v2.1.19 업데이트가 끝난 뒤 처음 열면 첫 화면에 한 번: 버전 · 업데이트한 날짜와 시간(미국 동부) · 바뀐 점 */
function UpdatedNotice() {
  const [n] = useState(() => updatedNotice());
  const [open, setOpen] = useState(!!n);
  useEffect(() => { if (n) markUpdatedSeen(); }, [n]);   // 한 번 보여 주면 다음엔 안 나옴
  if (!n || !open) return null;
  return (
    <div className="upd-done-bg" onClick={() => setOpen(false)}>
      <div className="upd-done" role="dialog" aria-label="업데이트 완료" onClick={e => e.stopPropagation()}>
        <div className="upd-done-h">✅ 업데이트가 끝났습니다</div>
        <div className="upd-done-v">SK-성경 <b>v{n.version}</b></div>
        <div className="upd-done-t">{formatBuildTime(BUILD_TIME)}</div>
        {n.items.length > 0 && (
          <div className="upd-done-list">
            <div className="upd-done-s">바뀐 점</div>
            {n.items.map(([v, items]) => (
              <div key={v}>{n.items.length > 1 && <div className="upd-done-vv">v{v}</div>}<ul>{items.map(t => <li key={t}>{t}</li>)}</ul></div>
            ))}
          </div>
        )}
        <button className="upd-done-ok" onClick={() => setOpen(false)}>확인</button>
      </div>
    </div>
  );
}
