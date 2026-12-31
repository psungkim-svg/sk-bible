import { createContext, ReactNode, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { BibleData } from './bible';
import { goTo, openInNewTab } from './store';
import { copyOther, copyVerses, rangeVs } from './copyv';
import VersePop, { PopRef } from './VersePop';
import { parseRef } from './bible';
import {
  askEasy, askLex, askPlain, type PlainAi, type GDebate, type GQa, type GAsk, askTerm, askInto, type IntoAi, type IntoLine, type IntoMemo, type IntoQa, INTO_SHORT, type EasyAi, easyInputs, type DeepProgress, askGrounded, cacheGet, cacheSet, getXrefs, LexAi, NS, passageLabel, TermAi, VerseAi,
  XRef, xrefLabel, XREF_MB, xrefReady, xrefText, getMp, mpCached, type MpCard, type MpLine,
} from './study';
import { PtList } from './Pt';
import { useStore } from './store';
import { getTranslation, TRANSLATIONS } from './translations';
import { useBackClose } from './utils';
import OrigBox from './OrigBox';
import OriginalView from './OriginalView';
import { hasGnt } from './gntData';
import { Chev } from './ToolIcons';
import { BOOKS } from './books';
import OTQ from './otq.json';

type TabId = 'explain' | 'xref' | 'lex';
interface Props {
  data: BibleData; book: number; chapter: number; verses: number[]; page: number;
  onClose: () => void; initialTab?: TabId;
  /** 이 카드가 있는 탭을 지금 보고 있는지 (다른 탭에서 뒤로 버튼을 누르면 이 카드가 아니라 그 탭이 반응하게) */
  active?: boolean;
  /** 절을 짧게 눌렀을 때: 아래에서 올라오는 카드 */
  sheet?: { actions: ReactNode; onPrev?: () => void; onNext?: () => void };
}

/** 카드에서는 아직 없는 해설을 1초 머문 뒤에만 AI로 만듦 (빠르게 넘길 때 무료 한도 아끼기) */
const DwellCtx = createContext(0);
function useDwell(skip: boolean, n: number) {
  const ms = useContext(DwellCtx);
  const [ok, setOk] = useState(skip || !ms || n > 0);
  useEffect(() => {
    if (ok || skip || !ms) { if (!ok) setOk(true); return; }
    const t = setTimeout(() => setOk(true), ms);
    return () => clearTimeout(t);
  }, [ok, skip, ms]);
  return ok || n > 0;
}

/** 절을 누르면 나오는 해설: AI 해설 · 관련 구절 · 낱말과 인물 */
export default function StudyView({ data, book, chapter, verses, page, onClose, initialTab, sheet, active = true }: Props) {
  const v = [...verses].sort((a, b) => a - b).slice(0, 12);
  const [tab, setTab] = useState<TabId>(initialTab || 'explain');
  // 낱말·인물은 그 탭을 처음 열 때 요청 (해설 AI와 자리 다툼을 줄여 해설이 빨라짐)
  const [seen, setSeen] = useState<Record<string, boolean>>({ [initialTab || 'explain']: true });
  useEffect(() => { setSeen(o => (o[tab] ? o : { ...o, [tab]: true })); }, [tab]);
  const [tall, setTall] = useState(false);
  useBackClose(active, onClose);
  const label = passageLabel(book, chapter, v);
  const ch = data[book][chapter - 1];

  const tabs = (
    <div className="seg study-tabs">
      <button className={tab === 'explain' ? 'on' : ''} onClick={() => setTab('explain')}>💡 해설</button>
      <button className={tab === 'xref' ? 'on' : ''} onClick={() => setTab('xref')}>🔗 관련 성경 구절</button>
      <button className={tab === 'lex' ? 'on' : ''} onClick={() => setTab('lex')}>📚 낱말·인물</button>
    </div>
  );
  const body = (
    <div className="study-body" key={`${book}:${chapter}:${v.join(',')}`}>
      {/* 해설 탭: 번역 비교는 아래 버튼 안에 접어 둠 · 관련 구절 · 낱말 탭은 개역개정만 짧게 */}
      {tab !== 'explain' && (
        <div className="orig-kor">
          <TrRow name="개역개정" verses={v} texts={v.map(x => ch[x - 1])} cp={{ data, book, chapter }} />
        </div>
      )}
      {/* 해설 · 관련 구절은 미리 만들어 두고, 낱말 탭은 처음 열 때 만듦 */}
      <div hidden={tab !== 'explain'}><ExplainTab data={data} book={book} chapter={chapter} verses={v} kor={v.map(x => ch[x - 1])}
        onGo={r => { onClose(); goTo(page, { book: r.book, chapter: r.chapter, verse: r.verse ?? 1 }); }} /></div>
      <div hidden={tab !== 'xref'}><XrefPop data={data} book={book} chapter={chapter} verses={v} /></div>
      <div hidden={tab !== 'lex'}>{seen.lex && <LexTab data={data} book={book} chapter={chapter} verses={v} />}</div>
    </div>
  );

  if (sheet) {
    return (
      <DwellCtx.Provider value={1000}>
        <div className={'vsheet study' + (tall ? ' tall' : '')}>
          <button className="vs-grip" onClick={() => setTall(t => !t)} aria-label={tall ? '카드 줄이기' : '카드 늘리기'}><span /></button>
          {/* v1.3.12: 카드에는 해설만 (아래 버튼 줄 없앰 · 닫기는 폰의 뒤로 가기) · 복사·낱말·인물 등은 길게 눌러서 */}
          <div className="vs-scroll">{body}</div>
        </div>
      </DwellCtx.Provider>
    );
  }

  return (
    <div className="overlay study">
      <div className="ov-head">
        <button className="icon-btn" onClick={onClose} aria-label="뒤로">
          <svg viewBox="0 0 24 24" width="22" height="22"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" /></svg>
        </button>
        <div className="ov-title">해설 · {label}</div>
        <button className="icon-btn" onClick={onClose} aria-label="닫기">✕</button>
      </div>
      {tabs}
      {body}
    </div>
  );
}

/* ---------- 번역 비교: 새번역(표준새번역 개정판) · BSB (인터넷 될 때만) ---------- */
const TR_OFF = '인터넷이 연결되면 새번역 · BSB · KJV가 함께 보입니다';

/** 번역 한 줄: 이름표를 첫 줄 앞에 붙여서 자리를 줄임 */
function TrRow({ name, note, verses, texts, cp }: { name: string; note?: string; verses: number[]; texts: string[] | undefined; cp?: { data?: BibleData; book: number; chapter: number } }) {
  const one = verses.length === 1;
  return (
    <div className="tr-row">
      {cp && texts && texts.some(Boolean) && <button className="cp-btn" aria-label="복사" onClick={e => { e.stopPropagation(); if (cp.data) copyVerses(cp.data, cp.book, cp.chapter, verses); else copyOther(name, cp.book, cp.chapter, verses, texts); }}>📋</button>}
      <span className="tr-name" title={note}>{name}</span>
      {!texts
        ? <span className="muted"> 불러오는 중…</span>
        : verses.map((x, i) => texts[i]
          ? <span key={x} className={one ? '' : 'tr-v'}>{!one && <b className="vref">{x}</b>}{!one && ' '}{texts[i]} </span>
          : null)}
    </div>
  );
}

function TrCompare({ book, chapter, verses }: { book: number; chapter: number; verses: number[] }) {
  const [rows, setRows] = useState<Record<string, string[] | null>>({});
  const [err, setErr] = useState('');
  useEffect(() => {
    let alive = true;
    setRows({}); setErr('');
    if (!navigator.onLine) { setRows(Object.fromEntries(TRANSLATIONS.map(t => [t.id, null]))); setErr(TR_OFF); return; }
    TRANSLATIONS.forEach(t => {
      getTranslation(t.id, book, chapter, verses)
        .then(r => { if (alive) setRows(o => ({ ...o, [t.id]: r })); })
        .catch(() => { if (alive) { setRows(o => ({ ...o, [t.id]: null })); setErr(TR_OFF); } });
    });
    return () => { alive = false; };
  }, [book, chapter, verses.join(',')]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      {TRANSLATIONS.map(t => rows[t.id] === null ? null
        : <TrRow key={t.id} name={t.name} note={t.note} verses={verses} texts={rows[t.id] || undefined} cp={{ book, chapter }} />)}
      {err && <div className="muted tr-err">{err}</div>}
    </>
  );
}

/* ---------- 공통: AI 요청 + 폰에 저장 ---------- */
function useAi<T>(ns: string, key: string, max: number, run: (s: AbortSignal, phase: (p: string) => void) => Promise<T>) {
  const [val, setVal] = useState<T | undefined>(() => cacheGet<T>(ns, key));
  const [state, setState] = useState<'idle' | 'loading' | 'error'>('idle');
  const [err, setErr] = useState('');
  const [n, setN] = useState(0);
  const [phase, setPhase] = useState('');
  const go = useDwell(!!val, n);
  useEffect(() => {
    if (val && n === 0) return;
    if (!go) { setState('loading'); return; }
    const ctl = new AbortController();
    setState('loading'); setPhase('');
    run(ctl.signal, p => { if (!ctl.signal.aborted) setPhase(p); })
      .then(r => { setVal(r); cacheSet(ns, key, r, max); setState('idle'); })
      .catch(e => { if (!ctl.signal.aborted) { setErr((e as Error).message); setState('error'); } });
    return () => ctl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [n, key, go]);
  const update = (v: T) => { setVal(v); cacheSet(ns, key, v, max); };
  return { val, state, err, phase, update, again: () => setN(x => x + 1) };
}

function AiStatus({ state, err, has, again, wait }: { state: string; err: string; has: boolean; again: () => void; wait: string }) {
  if (state === 'loading' && !has) return <div className="busy" style={{ padding: '10px 0' }}><div className="spinner small" /> {wait}</div>;
  if (state === 'error' && !has) return <div className="ai-err">⚠️ {err} <button className="link-btn" onClick={again}>다시 시도</button></div>;
  return null;
}

/* ---------- ① 깊은 해설 (v1.9: 주석 원문에서 고른 문장 + 번역만) ---------- */
export type Go = (r: { book: number; chapter: number; verse?: number }) => void;

export function RefLink({ text, data, onGo }: { text: string; data: BibleData; onGo: Go }) {
  const r = parseRef(text.replace(/\s*\(.*\)\s*$/, ''), data);
  return r ? <button className="ref-link" onClick={() => onGo(r)}>{text}</button> : <b className="ref-plain">{text}</b>;
}

/** 깊은 해설: 여러 부분을 동시에 요청하고, 끝난 부분부터 바로 보여 줌 */
export function useDeep(ns: string, key: string, run: (s: AbortSignal, on: (p: DeepProgress) => void) => Promise<VerseAi>) {
  const [val, setVal] = useState<VerseAi | undefined>(() => cacheGet<VerseAi>(ns, key));
  const [prog, setProg] = useState<DeepProgress | null>(null);
  const [state, setState] = useState<'idle' | 'loading' | 'error'>('idle');
  const [err, setErr] = useState('');
  const [n, setN] = useState(0);
  const go = useDwell(!!val, n);
  useEffect(() => {
    if (val && n === 0) return;
    if (!go) { setState('loading'); return; }
    const ctl = new AbortController();
    setState('loading'); setProg(null); setErr('');
    run(ctl.signal, p => { if (!ctl.signal.aborted) setProg(p); })
      .then(r => { if (ctl.signal.aborted) return; const keep = { ...r, asks: val?.asks }; setVal(keep); if (!r.partial) cacheSet(ns, key, keep); setState('idle'); setProg(null); })
      .catch(e => { if (!ctl.signal.aborted) { setErr((e as Error).message); setState('error'); setProg(null); } });
    return () => ctl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [n, key, go]);
  const update = (v: VerseAi) => { setVal(v); cacheSet(ns, key, v); };
  return { val, prog, state, err, update, again: () => setN(x => x + 1) };
}

/** v1.12 📖 쉽게 정리 — 아래 주석 문장(원문 확인됨)만 가지고 3~5문장 · 문장마다 출처 (출처 없는 문장은 서버에서 버림) */
const shortWho = (w: string) => w.replace(/^교부들의 해설.*$/, '교부들').replace(/\s*(주석|스터디 노트|노트|성경 주)$/, '');
export function EasySummary({ kind, ekey, label, ai }: { kind: 'c' | 'v'; ekey: string; label: string; ai: VerseAi }) {
  const [st, setSt] = useState<{ v?: EasyAi; state: 'loading' | 'idle' | 'error'; err?: string }>(() => {
    const hit = cacheGet<EasyAi>(NS.easy, ekey);
    return hit ? { v: hit, state: 'idle' } : { state: 'loading' };
  });
  const enough = easyInputs(ai).length >= 2;
  useEffect(() => {
    const hit = cacheGet<EasyAi>(NS.easy, ekey);
    if (hit) { setSt({ v: hit, state: 'idle' }); return; }
    if (!enough) { setSt({ state: 'idle' }); return; }
    const ctl = new AbortController();
    setSt({ state: 'loading' });
    askEasy(kind, ekey, label, ai, ctl.signal)
      .then(v => { if (!ctl.signal.aborted) setSt({ v, state: 'idle' }); })
      .catch(e => { if (!ctl.signal.aborted) setSt({ state: 'error', err: (e as Error).message }); });
    return () => ctl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ekey, enough]);
  if (st.state === 'idle' && !st.v?.lines.length) return null;
  return (
    <div className="easy-box">
      <div className="easy-h">📖 쉽게 정리 <span className="ai-note">주석 문장만으로</span></div>
      {st.state === 'loading' && <Waiting text="정리 중…" />}
      {st.state === 'error' && <div className="ai-err">⚠️ {st.err}</div>}
      {st.v && st.v.lines.length > 0 && (
        <ul className="easy-list">
          {st.v.lines.map((l, i) => <li key={i}>{l.ko} <span className="easy-src">{l.who.map(shortWho).join(' · ')}</span></li>)}
        </ul>
      )}
    </div>
  );
}

/** v1.3.3 💡 쉬운 풀이(2~3문장) + ⭐ 왜 중요한가(1문장) — 구절 해설 맨 위 (📖 쉽게 정리 대신) */
export function PlainBox({ ekey, label, ai }: { ekey: string; label: string; ai: VerseAi }) {
  const [st, setSt] = useState<{ v?: PlainAi; state: 'loading' | 'idle' | 'error'; err?: string }>(() => {
    const hit = cacheGet<PlainAi>(NS.plain, ekey);
    return hit ? { v: hit, state: 'idle' } : { state: 'loading' };
  });
  const [n, setN] = useState(0);
  const enough = easyInputs(ai).length >= 2;
  useEffect(() => {
    const hit = n === 0 && cacheGet<PlainAi>(NS.plain, ekey);
    if (hit) { setSt({ v: hit, state: 'idle' }); return; }
    if (!enough) { setSt({ state: 'idle' }); return; }
    const ctl = new AbortController();
    setSt({ state: 'loading' });
    askPlain(ekey, label, ai, ctl.signal, n > 0)
      .then(v => { if (!ctl.signal.aborted) setSt({ v, state: 'idle' }); })
      .catch(e => { if (!ctl.signal.aborted) setSt({ state: 'error', err: (e as Error).message }); });
    return () => ctl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ekey, enough, n]);
  const v = st.v;
  const has = !!v && v.plain.length > 0;
  const whoOf = (ls: { who: string[] }[]) => [...new Set(ls.flatMap(l => l.who))].map(shortWho).join(' · ');
  return (
    <div className="easy-box plain-box">
      <div className="easy-h">💡 쉬운 풀이 <span className="ai-note">주석 문장만으로</span></div>
      {st.state === 'loading' && <Waiting text="풀이 중…" />}
      {st.state === 'error' && <div className="ai-err">⚠️ {st.err} <button className="link-btn" onClick={() => setN(x => x + 1)}>다시 시도</button></div>}
      {st.state === 'idle' && !has && <p className="desc muted plain-none">풀이 준비 중{enough && <> · <button className="link-btn" onClick={() => setN(x => x + 1)}>다시 시도</button></>}</p>}
      {has && <p className="plain-p">{v!.plain.map(l => l.ko).join(' ')} <span className="easy-src">{whoOf(v!.plain)}</span></p>}
      {has && v!.why && (
        <div className="why-row">
          <div className="why-h">⭐ 왜 중요한가</div>
          <p className="plain-p">{v!.why.ko} <span className="easy-src">{whoOf([v!.why])}</span></p>
        </div>
      )}
    </div>
  );
}

export function Waiting({ text }: { text: string }) {
  return <div className="deep-wait"><div className="spinner small" /> {text}</div>;
}

/* ---------- ⚖️ 해석이 갈리는 곳: 실제로 다를 때만 ----------
   - 서로 다른 주석가의 견해가 2개 이상
   - 견해끼리 말이 많이 겹치면(같은 말 반복 · 같은 결론) 숨김
   - 조금이라도 애매하면 숨기는 쪽 */
function bigrams(t: string) {
  const s = t.replace(/[\s.,·:;!?"'()\[\]“”‘’—-]+/g, '');
  const out = new Set<string>();
  for (let i = 0; i < s.length - 1; i++) out.add(s.slice(i, i + 2));
  return out;
}
function words(t: string) { return new Set(t.toLowerCase().match(/[a-z]{4,}/g) || []); }
function overlap(a: Set<string>, b: Set<string>) {
  if (!a.size || !b.size) return 1;
  let n = 0;
  a.forEach(x => { if (b.has(x)) n++; });
  return n / Math.min(a.size, b.size);
}
export function realDebates(ds: GDebate[] | undefined): GDebate[] {
  return (ds || []).flatMap(d => {
    if (!d.issue?.trim()) return [];
    const seen = new Set<string>();
    const vs = (d.views || []).filter(v => v.who && v.ko?.trim() && !seen.has(v.who) && (seen.add(v.who), true));
    if (vs.length < 2) return [];
    for (let i = 0; i < vs.length; i++) for (let j = i + 1; j < vs.length; j++) {
      if (overlap(bigrams(vs[i].ko), bigrams(vs[j].ko)) > 0.45) return [];
      if (vs[i].en && vs[j].en && overlap(words(vs[i].en), words(vs[j].en)) > 0.5) return [];
    }
    return [{ ...d, views: vs }];
  });
}

/** ⚖️ 해석이 갈리는 곳 — 있으면 해설 맨 위에 (중요하니까) */
export function DebateBox({ debates, noOrig }: { debates: GDebate[]; noOrig?: boolean }) {
  if (!debates.length) return null;
  return (
    <div className="debate-top">
      <div className="debate-h">⚖️ 해석이 갈리는 곳 <span className="ai-note">주석가마다 다르게 봄</span></div>
      {debates.map((d, i) => (
        <div key={i} className="debate-item">
          <div className="deep-issue">{d.issue}</div>
          {noOrig ? <ul className="pt-list">{d.views.map((x, j) => <li key={j} className="pt"><span className="pt-ko">{x.ko}</span> <span className="easy-src">{x.who}</span></li>)}</ul> : <PtList pts={d.views} />}
        </div>
      ))}
    </div>
  );
}

/** 주석가별 · 궁금증 — 장 해설이 씀 (해석이 갈리는 곳은 맨 위 DebateBox로) */
export function GroundedBody({ ai, prog, titles, noDebates }: { ai: VerseAi; prog: DeepProgress | null; titles: { comm: string; qa: string }; noDebates?: boolean }) {
  const commWait = prog ? prog.comm.filter(c => c.state === 'wait').map(c => c.who) : [];
  return (
    <>
      {(ai.comm.length > 0 || commWait.length > 0) && (
        <><div className="ai-sec">{titles.comm}</div>
          {ai.comm.map((c, i) => (
            <div key={i} className="deep-box"><div className="deep-who">{c.who}</div><PtList pts={c.pts} /></div>
          ))}
          {commWait.length > 0 && <Waiting text={prog?.collecting && commWait.length === prog.comm.length ? '주석 자료를 모으는 중…' : `${commWait.join(' · ')} 번역 중…`} />}</>
      )}
      {prog && prog.qa === 'wait' && <><div className="ai-sec">{titles.qa}</div><Waiting text={prog.collecting ? '기다리는 중…' : '찾는 중…'} /></>}
      {ai.qa.length > 0 && (
        <><div className="ai-sec">{titles.qa}</div>
          {ai.qa.map((x, i) => (
            <div key={i} className="deep-qa"><div className="deep-q">Q. {x.q}</div><div className="deep-a"><span className="pt-src">{x.who}</span><PtList pts={x.pts} /></div></div>
          ))}</>
      )}
      {!noDebates && realDebates(ai.debates).length > 0 && (
        <><div className="ai-sec">⚖️ 해석이 갈리는 곳</div>
          {realDebates(ai.debates).map((d, i) => (
            <div key={i} className="deep-box">
              <div className="deep-issue">{d.issue}</div>
              <PtList pts={d.views} />
            </div>
          ))}</>
      )}
    </>
  );
}

/** 눌러서 펼치는 칸 (▶ 닫힘 · ▼ 열림 · isOpen/onToggle 주면 한 번에 하나만 열리게 제어) */
function Fold({ title, note, children, open: init = false, isOpen, onToggle }: { title: string; note?: string; children: ReactNode; open?: boolean; isOpen?: boolean; onToggle?: () => void }) {
  const [innerOpen, setInnerOpen] = useState(init);
  const open = isOpen !== undefined ? isOpen : innerOpen;
  const toggle = onToggle || (() => setInnerOpen(o => !o));
  // 위에 열려 있던 칸이 닫히며 화면이 당겨져도, 방금 누른 제목은 누른 자리에 그대로 있게 함
  const btn = useRef<HTMLButtonElement>(null);
  const tapY = useRef<number | null>(null);
  useLayoutEffect(() => {
    const el = btn.current, y = tapY.current;
    tapY.current = null;
    if (!el || y === null) return;
    const moved = el.getBoundingClientRect().top - y;
    if (Math.abs(moved) < 1) return;
    let box = el.parentElement;
    while (box && !/auto|scroll/.test(getComputedStyle(box).overflowY)) box = box.parentElement;
    (box || document.scrollingElement)?.scrollBy({ top: moved, behavior: 'instant' });
  }, [open]);
  return (
    <div className={'fold' + (open ? ' open' : '')}>
      <button ref={btn} className="fold-btn" aria-expanded={open} onClick={() => { tapY.current = btn.current?.getBoundingClientRect().top ?? null; toggle(); }}>
        <span className="fold-t">{title}</span>{note && <span className="fold-note">{note}</span>}<Chev open={open} />
      </button>
      {open && <div className="fold-body">{children}</div>}
    </div>
  );
}

/** ❓ 궁금증 풀이 — 질문만 보이고, 누르면 답이 펼쳐짐 */
function QaItem({ x }: { x: GQa }) {
  const [open, setOpen] = useState(false);
  return (
    <div className={'qa-item' + (open ? ' open' : '')}>
      <button className="qa-q" onClick={() => setOpen(o => !o)}><Chev open={open} /><span>{x.q}</span></button>
      {open && <div className="qa-a"><span className="pt-src">{x.who}</span><PtList pts={x.pts} /></div>}
    </div>
  );
}

/* 💡 해설 탭 순서 (v2.1.17: 🔗 → 💡 말씀 풀이 → 📜 → 📕 → 📖 → 💬 · 📚 주석풀이 없앰)
   옛 순서 (v2.1):
   📍 이 단락의 배경 → 📜 원문 해석 (신약만) → 📚 주석풀이 (⚖️ 해석이 갈리는 곳 → 주석 10가지 바탕 풀이 → ❓ 궁금증 풀이) → 💬 묻기 → 📖 번역 비교
   옛 🔎 더 알아보기(주석가 3명 인용)는 없앰.
   다음 단계에서 맨 위에 📜 원문 해석 · 🙏 말씀 이해하기가 생기면 📚 주석풀이는 아래로 내려가 접힘 */
type ExplainFoldId = 'xref' | 'mp' | 'orig' | 'otq' | 'tr';
function ExplainTab({ data, book, chapter, verses, kor, onGo }: { data: BibleData; book: number; chapter: number; verses: number[]; kor: string[]; onGo: Go }) {
  void onGo;
  const key = `${book}:${chapter}:${verses.join(',')}`;
  const [origOpen, setOrigOpen] = useState(false);
  const [openFold, setOpenFold] = useState<ExplainFoldId | null>(null);
  const toggleFold = (id: ExplainFoldId) => setOpenFold(cur => (cur === id ? null : id));
  useEffect(() => { setOrigOpen(false); setOpenFold(null); }, [key]);
  return (
    <>
      {/* v2.1.6 🔗 관련 구절 — 해설 맨 위 접힌 칸 (사용자 요청) · 누르면 창으로 (보던 해설 그대로) */}
      <Fold title="🔗 관련 성경 구절" note="이 절과 연결된 성경 말씀 · 누르면 창으로" isOpen={openFold === 'xref'} onToggle={() => toggleFold('xref')}>
        <XrefPop data={data} book={book} chapter={chapter} verses={verses} />
      </Fold>

      {/* v2.1.21 💡 말씀 풀이 — 미리 만든 카드가 있는 신약 절만 (한 절을 골랐을 때) · 처음엔 닫혀 있음 */}
      {book >= 39 && verses.length === 1 && (
        <MalsseumPuli book={book} chapter={chapter} verse={verses[0]} isOpen={openFold === 'mp'} onToggle={() => toggleFold('mp')} />
      )}

      {/* v2.1.14 📍 이 단락의 배경은 없앰 (사용자 12/20: 지금까지 만든 것 모두 삭제) */}

      {/* 📜 원문 해석 (구약 · 신약) — 처음엔 닫혀 있음 · AI 없이 바로 · 원어 AI 해설은 버튼을 누를 때만 */}
      <Fold title="📜 원문 해석" note={hasGnt(book) ? '헬라어 낱말 · 누르면 사전' : '히브리어 낱말 · 문법 · 뜻'} isOpen={openFold === 'orig'} onToggle={() => toggleFold('orig')}>
        <OrigBox book={book} chapter={chapter} verses={verses} kor={kor} />
        <div className="ai-foot" style={{ marginTop: 10 }}>
          <button onClick={() => setOrigOpen(true)}>🔍 단어별 분석 · AI 원어 해설 보기</button>
        </div>
      </Fold>
      {origOpen && (
        <OriginalView data={data} book={book} chapter={chapter} verses={verses} onClose={() => setOrigOpen(false)} />
      )}

      {/* v2.1.2 📕 구약 인용 (신약 절) · 신약에서 인용 (구약 절) — BSB 각주 · AI 없이 · 인터넷 없이 */}
      <OtQuotes data={data} book={book} chapter={chapter} verses={verses} isOpen={openFold === 'otq'} onToggle={() => toggleFold('otq')} />

      {/* 📖 번역 비교 */}
      <Fold title="📖 번역 비교" note="새번역 · BSB · KJV" isOpen={openFold === 'tr'} onToggle={() => toggleFold('tr')}>
        <div className="orig-kor">
          <TrRow name="개역개정" verses={verses} texts={kor} cp={{ data, book, chapter }} />
          <TrCompare book={book} chapter={chapter} verses={verses} />
        </div>
      </Fold>

      {/* 💬 이 구절에 대해 묻기 */}
      <AskMore data={data} book={book} chapter={chapter} verses={verses} vkey={key} />
    </>
  );
}

/* ---------- v2.1.17 💡 말씀 풀이 ----------
   말씀의 깊은 이해 → 토막으로 읽기 (직역 → 쉬운 풀이 → 의미) → 당시 배경 → 앞뒤 흐름 → ⚠ 해석·번역이 갈리는 곳
   문장마다 "근거" 를 누르면 그 문장이 나온 자료(주석·사전·번역)의 원문 */
function useMp(book: number, chapter: number, verse: number) {
  const [card, setCard] = useState<MpCard | undefined>(() => mpCached(book, chapter)?.[verse]);
  useEffect(() => {
    let live = true;
    setCard(mpCached(book, chapter)?.[verse]);
    getMp(book, chapter).then(v => { if (live) setCard(v[verse]); });
    return () => { live = false; };
  }, [book, chapter, verse]);
  return card;
}
function MpSent({ x, cls }: { x: MpLine; cls?: string }) {
  const [open, setOpen] = useState(false);
  const has = !!x.s?.length;
  return (
    <div className={'mp-s ' + (cls || '')}>
      {x.t}{has && <button className={'mp-src-btn' + (open ? ' on' : '')} onClick={() => setOpen(o => !o)} aria-label="이 문장의 근거 보기">근거</button>}
      {open && has && <div className="mp-src">{x.s!.map((s, i) => <p key={i}><b>{s.n}</b> <span lang="en">{s.q}</span></p>)}</div>}
    </div>
  );
}
function MalsseumPuli({ book, chapter, verse, isOpen, onToggle }: { book: number; chapter: number; verse: number; isOpen?: boolean; onToggle?: () => void }) {
  const c = useMp(book, chapter, verse);
  if (!c || !(c.parts?.length || c.sum?.length)) return null;
  const deb = (c.deb || []).filter(d => d.views?.length >= 2);
  return (
    <Fold title="💡 말씀 풀이" note="쉽게 · 근거 있는 문장만" isOpen={isOpen} onToggle={onToggle}>
      <div className="mp">
        {!!c.sum?.length && <><div className="mp-h">말씀의 깊은 이해</div>{c.sum.map((x, i) => <MpSent key={i} x={x} />)}</>}
        {!!c.parts?.length && <div className="mp-h">토막으로 읽기</div>}
        {c.parts.map((p, i) => (
          <div className="mp-part" key={i}>
            <div className="mp-lit"><b>직역</b> {p.lit}</div>
            <div className="mp-easy"><b>쉬운 풀이</b> {p.easy}{p.warn && deb.length > 0 && <span className="mp-warn"> ⚠ 아래 참고</span>}</div>
            {(p.mean || []).map((x, j) => <div className="mp-mean" key={j}><b>의미</b> <MpSent x={x} /></div>)}
          </div>
        ))}
        {!!c.bg?.length && <><div className="mp-h">당시 배경</div>{c.bg.map((x, i) => <MpSent key={i} x={x} />)}</>}
        {!!c.flow?.length && <><div className="mp-h">앞뒤 흐름</div>{c.flow.map((x, i) => <MpSent key={i} x={x} />)}</>}
        {deb.length > 0 && (
          <div className="mp-deb">
            <div className="mp-h warn">⚠ 해석·번역이 갈리는 곳</div>
            {deb.map((d, i) => <div key={i} className="mp-deb-1"><div className="mp-issue">{d.issue}</div>{d.views.map((x, j) => <MpSent key={j} x={x} cls="mp-view" />)}</div>)}
          </div>
        )}
        <div className="mp-foot">주석·사전·번역 자료를 바탕으로 AI가 쓰고, 한 문장씩 근거를 검사해 통과한 것만 보입니다. 성경 본문이 아닌 참고 풀이입니다.</div>
      </div>
    </Fold>
  );
}

function XrefPop({ data, book, chapter, verses }: { data: BibleData; book: number; chapter: number; verses: number[] }) {
  const [pop, setPop] = useState<PopRef | null>(null);
  return (
    <>
      <XrefTab data={data} book={book} chapter={chapter} verses={verses} openLabel="창으로 보기"
        onTab={x => openInNewTab({ book: x.book, chapter: x.chapter, verse: x.verse })}
        onOpen={x => setPop({ book: x.book, chapter: x.chapter, verse: x.verse, endVerse: x.endChapter === x.chapter ? x.endVerse : undefined })} />
      {pop && <VersePop data={data} at={pop} onClose={() => setPop(null)} />}
    </>
  );
}

/* ---------- 📜 말씀 속으로 ---------- */
function quotesOf(ls: IntoLine[], memo: IntoMemo[]): IntoMemo[] {
  const ids = [...new Set(ls.flatMap(l => l.src || []))];
  return ids.map(id => memo.find(m => m.id === id)).filter((m): m is IntoMemo => !!m);
}
const MemoCtx = createContext<IntoMemo[]>([]);
/** 한 덩어리(문단) — 문장들 + 출처 이름 + "원문"(근거가 된 주석 영어 문장) */
function IntoPara({ ls, className }: { ls: IntoLine[]; className?: string }) {
  const memo = useContext(MemoCtx);
  const always = useStore(s => s.settings.showOrig);
  const [open, setOpen] = useState(false);
  if (!ls.length) return null;
  const who = [...new Set(ls.flatMap(l => l.who))].map(shortWho).join(' · ');
  const qs = quotesOf(ls, memo);
  const show = always || open;
  return (
    <div className={'into-p ' + (className || '')}>
      {ls.map(l => l.ko).join(' ')} <span className="easy-src">{who}</span>
      {!always && qs.length > 0 && <button className={'pt-orig-btn' + (open ? ' on' : '')} onClick={() => setOpen(o => !o)} aria-label="근거가 된 주석 원문 보기">원문</button>}
      {show && qs.length > 0 && <div className="into-orig" lang="en">{qs.map(q => <p key={q.id}><b>{shortWho(q.who)}</b> {q.quote}</p>)}</div>}
    </div>
  );
}
function IntoBox({ st }: { st: { val?: IntoAi; state: string; err: string; phase: string; again: () => void } }) {
  const v = st.val;
  const c = v?.card;
  return (
    <div className="easy-box into-box">
      {st.state === 'loading' && !c && (
        <>
          <Waiting text={st.phase || '준비 중…'} />
          <p className="desc small muted into-wait-note">아직 미리 만들어 두지 않은 구절이라 20초쯤 걸립니다 · 한 번 만들면 다음부터 바로 나옵니다</p>
        </>
      )}
      {st.state === 'error' && !c && <div className="ai-err">⚠️ {st.err} <button className="link-btn" onClick={st.again}>다시 시도</button></div>}
      {c && (
        <MemoCtx.Provider value={v!.memo || []}>
          {c.setting.length > 0 && (
            <div className="into-sec">
              <div className="into-h">이 말씀의 배경</div>
              <IntoPara ls={c.setting} />
            </div>
          )}
          {c.whys.length > 0 && (
            <div className="into-sec">
              <div className="into-h">왜?</div>
              {c.whys.map((w, i) => (
                <div key={i} className="into-why">
                  <div className="into-q">{w.q}</div>
                  <IntoPara ls={w.a} />
                </div>
              ))}
            </div>
          )}
          {c.pictures.length > 0 && (
            <div className="into-sec">
              <div className="into-h">비유로 보면</div>
              {c.pictures.map((l, i) => <IntoPara key={i} ls={[l]} className="into-pic" />)}
            </div>
          )}
          {c.flow.length > 0 && (
            <div className="into-sec">
              <div className="into-h">정리하면</div>
              <ol className="into-flow">
                {c.flow.map((l, i) => <li key={i}><IntoPara ls={[l]} /></li>)}
              </ol>
            </div>
          )}
          <p className="desc small src-line">{INTO_SHORT}</p>
        </MemoCtx.Provider>
      )}
    </div>
  );
}

/* ---------- v2.1.2 📕 구약 인용 ----------
   BSB(공개) 각주가 밝힌 구약 출처: 0 = 인용 · 1 = 참고(비슷한 말씀) · [구약 책, 장, 절, 끝 절, 종류]
   구약 절에서는 거꾸로 "이 말씀을 인용한 신약" */
type OtRef = [number, number, number, number, number];
const OTQ_N = OTQ as unknown as Record<string, OtRef[]>;
let OTQ_REV: Map<string, { b: number; c: number; v: number; kind: number }[]> | null = null;
function otqRev() {
  if (!OTQ_REV) {
    OTQ_REV = new Map();
    for (const [k, list] of Object.entries(OTQ_N)) {
      const [b, c, v] = k.split('.').map(Number);
      for (const [ob, oc, a, z, kind] of list) for (let x = a; x <= z; x++) {
        const key = `${ob}.${oc}.${x}`;
        const arr = OTQ_REV.get(key) || [];
        if (!arr.some(y => y.b === b && y.c === c && y.v === v)) arr.push({ b, c, v, kind });
        OTQ_REV.set(key, arr);
      }
    }
  }
  return OTQ_REV;
}
function OtQuotes({ data, book, chapter, verses, isOpen, onToggle }: { data: BibleData; book: number; chapter: number; verses: number[]; isOpen?: boolean; onToggle?: () => void }) {
  const nt = book >= 39;
  type Row = { key: string; label: string; kind: number; text: string; go: PopRef; from?: number };
  const [pop, setPop] = useState<PopRef | null>(null);
  const rows: Row[] = [];
  const seen = new Set<string>();
  for (const v of verses) {
    if (nt) {
      for (const [ob, oc, a, z, kind] of OTQ_N[`${book}.${chapter}.${v}`] || []) {
        const key = `${ob}.${oc}.${a}-${z}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const ch = data[ob]?.[oc - 1];
        if (!ch) continue;
        const end = Math.min(z, a + 2);
        const text = Array.from({ length: end - a + 1 }, (_, i) => ch[a + i - 1]).filter(Boolean).join(' ') + (z > end ? ' …' : '');
        rows.push({ key, label: `${BOOKS[ob].name} ${oc}:${a}${z > a ? '-' + z : ''}`, kind, text, go: { book: ob, chapter: oc, verse: a, endVerse: z }, from: verses.length > 1 ? v : undefined });
      }
    } else {
      for (const x of otqRev().get(`${book}.${chapter}.${v}`) || []) {
        const key = `${x.b}.${x.c}.${x.v}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const text = data[x.b]?.[x.c - 1]?.[x.v - 1];
        if (!text) continue;
        rows.push({ key, label: `${BOOKS[x.b].name} ${x.c}:${x.v}`, kind: x.kind, text, go: { book: x.b, chapter: x.c, verse: x.v }, from: verses.length > 1 ? v : undefined });
      }
    }
  }
  if (!rows.length) return null;
  rows.sort((p, q) => p.kind - q.kind);
  return (
    <Fold title={nt ? '📕 구약 인용' : '📕 신약에서 인용'} note={nt ? '이 말씀이 가져온 구약 · 누르면 창으로' : '이 말씀을 가져온 신약 · 누르면 창으로'} open isOpen={isOpen} onToggle={onToggle}>
      <div className="otq">
        {rows.map(r => (
          <div key={r.key} className="otq-row">
            <div className="otq-h">
              <button className="ref-link" onClick={() => setPop(r.go)}>{r.label}</button>
              <span className={'otq-tag' + (r.kind ? ' see' : '')}>{r.kind ? '참고' : (nt ? '인용' : '인용됨')}</span>
              {r.from !== undefined && <span className="muted small">({r.from}절)</span>}
              <button className="cp-btn" aria-label="복사" onClick={() => copyVerses(data, r.go.book, r.go.chapter, rangeVs(r.go.verse, r.go.endVerse))}>📋</button>
            </div>
            <div className="otq-t">{r.text}</div>
          </div>
        ))}
        <p className="desc small src-line">인용 = 신약이 그 구약 말씀을 가져와 씀 · 참고 = 비슷한 말씀 · 출처: BSB 각주 (공개)</p>
      </div>
      {pop && <VersePop data={data} at={pop} onClose={() => setPop(null)} />}
    </Fold>
  );
}

/** ❓ 궁금증 풀이 — 질문만 보이고, 누르면 답이 펼쳐짐 */
function IntoQaItem({ x, memo }: { x: IntoQa; memo: IntoMemo[] }) {
  const [open, setOpen] = useState(false);
  return (
    <div className={'qa-item' + (open ? ' open' : '')}>
      <button className="qa-q" onClick={() => setOpen(o => !o)}><Chev open={open} /><span>{x.q}</span></button>
      {open && <div className="qa-a"><MemoCtx.Provider value={memo}><IntoPara ls={x.a} /></MemoCtx.Provider></div>}
    </div>
  );
}

/** 💬 이 구절에 대해 묻기 — AI가 답을 쓰지 않고, 주석 원문에서 답이 되는 문장을 찾아 번역 */
function AskMore({ data, book, chapter, verses, vkey }: { data: BibleData; book: number; chapter: number; verses: number[]; vkey: string }) {
  // 예전에 물어본 것(구절 해설 안에 저장됨)은 그대로 보여 주고, 새로 묻는 것은 따로 저장
  const old = cacheGet<VerseAi>(NS.verse, vkey)?.asks || [];
  const [mine, setMine] = useState<GAsk[]>(() => cacheGet<GAsk[]>(NS.ask, vkey) || []);
  const asks = [...old, ...mine];
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const send = async () => {
    const question = q.trim();
    if (!question || busy) return;
    setBusy(true); setErr('');
    try {
      const r = await askGrounded(data, book, chapter, verses, question);
      const next = [...mine, { q: question, quotes: r.quotes || [] }];
      setMine(next); cacheSet(NS.ask, vkey, next, 400);
      setQ('');
    } catch (e) { setErr((e as Error).message); }
    setBusy(false);
  };
  return (
    <div className="ai-card">
      <div className="ai-head">💬 이 구절에 대해 묻기 <span className="ai-note">주석에서 답 찾기</span></div>
      {asks.map((x, i) => (
        <div key={i} className="deep-qa">
          <div className="deep-q">Q. {x.q}</div>
          <div className="deep-a">{x.quotes?.length ? <PtList pts={x.quotes} /> : <span className="muted">주석에 직접 답이 없습니다</span>}</div>
        </div>
      ))}
      <div className="term-ask ask-more">
        <textarea value={q} onChange={e => setQ(e.target.value)} rows={3} placeholder="궁금한 점을 적어 주세요 (예: 여기서 '세상'은 누구를 말하나요?)" />
        <button className="primary" disabled={!q.trim() || busy} onClick={send}>{busy ? '…' : '묻기'}</button>
      </div>
      {busy && <div className="busy" style={{ padding: '8px 0' }}><div className="spinner small" /> 찾는 중… (20~40초)</div>}
      {err && <div className="ai-err">⚠️ {err}</div>}
    </div>
  );
}

/** v2.1.12 '탭으로 보기' 아이콘 (아래 탭 줄에 새 탭이 생김) */
export function TabIcon() {
  return (
    <svg className="tab-ic" viewBox="0 0 24 24" width="1em" height="1em" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round">
      <path d="M3 8h7l2-3h9v14H3z" /><path d="M12 10v6M9 13h6" />
    </svg>
  );
}

/* ---------- ③ 관련 구절 ---------- */
function XrefTab({ data, book, chapter, verses, onOpen, openLabel, onTab }: { data: BibleData; book: number; chapter: number; verses: number[]; onOpen: (x: XRef) => void; openLabel?: string; onTab?: (x: XRef) => void }) {
  const [cur, setCur] = useState(verses[0]);
  const [list, setList] = useState<XRef[] | null>(null);
  const [err, setErr] = useState('');
  const [open, setOpen] = useState<number | null>(null);
  useEffect(() => {
    let alive = true;
    setList(null); setErr(''); setOpen(null);
    getXrefs(book, chapter, cur)
      .then(l => { if (alive) setList(l); })
      .catch(() => { if (alive) setErr(navigator.onLine ? '관련 성경 구절 자료를 받지 못했습니다. 잠시 뒤 다시 열어 주세요.' : '처음 한 번은 인터넷이 필요합니다. (받은 뒤에는 인터넷 없이도 보입니다)'); });
    return () => { alive = false; };
  }, [book, chapter, cur]);

  return (
    <div>
      {verses.length > 1 && (
        <div className="chips scroll-x">
          {verses.map(x => <button key={x} className={'chip' + (x === cur ? ' on' : '')} onClick={() => setCur(x)}>{chapter}:{x}</button>)}
        </div>
      )}
      {!list && !err && <div className="busy"><div className="spinner small" /> 관련 성경 구절을 찾는 중… {!xrefReady() && <span className="muted">(처음 한 번 약 {XREF_MB}MB)</span>}</div>}
      {err && <div className="ai-err">⚠️ {err}</div>}
      {list && list.length === 0 && <div className="ai-err">관련 성경 구절 없음</div>}
      {list && list.length > 0 && <div className="local-head">관련 성경 구절 {list.length}곳 (많이 연결된 순서)</div>}
      {list?.map((x, i) => (
        <div key={i} className="ai-verse xref" onClick={() => setOpen(open === i ? null : i)}>
          <div className="ref">{xrefLabel(x)}</div>
          <div className={'txt' + (open === i ? '' : ' clamp')}>{xrefText(data, x)}</div>
          {open === i && (
            <div className="acts">
              <button onClick={e => { e.stopPropagation(); copyVerses(data, x.book, x.chapter, rangeVs(x.verse, x.endChapter === x.chapter ? x.endVerse : undefined), x.endChapter, x.endVerse); }}>📋 복사</button>
              <button onClick={e => { e.stopPropagation(); onOpen(x); }}>{openLabel || '이 말씀으로 가기 →'}</button>
              {onTab && <button onClick={e => { e.stopPropagation(); onTab(x); }}>탭으로 보기</button>}
            </div>
          )}
        </div>
      ))}
      <p className="desc small src-line">출처: OpenBible.info (CC BY)</p>
    </div>
  );
}

/* ---------- ④ 낱말 풀이 + ⑤ 인물·지명 ---------- */
function LexTab({ data, book, chapter, verses }: { data: BibleData; book: number; chapter: number; verses: number[] }) {
  const key = `${book}:${chapter}:${verses.join(',')}`;
  const { val: ai, state, err, again } = useAi<LexAi>(NS.lex, key, 150, s => askLex(data, book, chapter, verses, s));
  const [q, setQ] = useState('');
  const [term, setTerm] = useState<string | null>(null);
  return (
    <div>
      <div className="ai-card">
        <div className="ai-head"><span className="ai-badge">AI</span> 어려운 낱말 풀이</div>
        <AiStatus state={state} err={err} has={!!ai} again={again} wait="찾는 중… (10~20초)" />
        {ai && ai.words.length === 0 && <div className="ai-err">어려운 낱말 없음</div>}
        {ai?.words.map((w, i) => (
          <div key={i} className="lex-row">
            <b className="lex-w">{w.w}</b> <span className="lex-arrow">→</span> <span>{w.mean}</span>
            {w.note && <div className="lex-note">{w.note}</div>}
          </div>
        ))}
      </div>

      {ai && ai.names.length > 0 && (
        <div className="ai-card">
          <div className="ai-head"><span className="ai-badge">AI</span> 인물 · 지명</div>
          {ai.names.map((n, i) => (
            <div key={i} className="name-card">
              <div className="name-top"><b>{n.name}</b> <span className="kind">{n.kind}</span></div>
              <div className="name-desc">{n.desc}</div>
              {n.refs && n.refs.length > 0 && <div className="name-refs">📖 {n.refs.join(' · ')}</div>}
            </div>
          ))}
        </div>
      )}
      {ai && state !== 'loading' && <div className="ai-foot" style={{ marginTop: -8, marginBottom: 12 }}><button onClick={again}>↻ 다시 찾기</button></div>}

      <div className="ai-card">
        <div className="ai-head"><span className="ai-badge">AI</span> 직접 물어보기</div>
        <div className="term-ask">
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="낱말·인물·지명 (예: 궁창, 아브라함, 가버나움)"
            onKeyDown={e => { if (e.key === 'Enter' && q.trim()) setTerm(q.trim()); }} enterKeyHint="search" />
          <button className="primary" disabled={!q.trim()} onClick={() => setTerm(q.trim())}>찾기</button>
        </div>
        {term && <TermAnswer key={term} term={term} where={passageLabel(book, chapter, verses)} />}
      </div>
    </div>
  );
}

function TermAnswer({ term, where }: { term: string; where: string }) {
  const { val, state, err, again } = useAi<TermAi>(NS.term, term, 100, s => askTerm(term, where, s));
  return (
    <div className="name-card" style={{ marginTop: 10 }}>
      <AiStatus state={state} err={err} has={!!val} again={again} wait={`"${term}" 찾는 중…`} />
      {val && (
        <>
          <div className="name-top"><b>{val.title || term}</b> {val.kind && <span className="kind">{val.kind}</span>}</div>
          <div className="name-desc">{val.desc}</div>
          {val.refs && val.refs.length > 0 && <div className="name-refs">📖 {val.refs.join(' · ')}</div>}
        </>
      )}
    </div>
  );
}
