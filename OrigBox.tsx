/* 📜 원문 해석 (신약) — 낱말마다 한국어 뜻 · 누르면 사전 창 · 사본 차이 (v1.3.14) · 직역 · 원문 설명 (v1.3.15)
   v1.3.16: 직역 · 원문 설명을 헬라어 낱말 위로 · 사전 창에 한국어 번역(먼저)과 영어 원문(접힘)
   v1.3.17: 직역의 말을 누르면 그 말이 나온 헬라어 낱말이 표시됨 (헬라어 낱말을 눌러도 직역의 그 말이 표시됨)
   v2.0.0: AI가 쓴 원문 설명은 보이지 않음 (출처 있는 고전 주석에서만 · 사용자 결정) · 직역은 "원문 직역(참고)"
           이름 괄호는 카드마다 처음 한 번만 (예: 예수스(예수) … 예수스) */
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { EDS_NOTE, type GLex, type GWord, type VarNote, chapLen, hasGnt, loadDef, loadLex, loadVerses, morphLong, morphTag, verseNotes, wordKo } from './gntData';
import { type LitVerse, loadDefKo, loadLitChap } from './litData';
import { decodeMorph } from './morph';
import { getVerseWords, type OrigWord } from './orig';
import { useBackClose } from './utils';

type Loaded = { lex: GLex[]; vs: GWord[][] };

export default function OrigBox({ book, chapter, verses, kor }: { book: number; chapter: number; verses: number[]; kor: string[] }) {
  if (!hasGnt(book)) return <OtOrigBox book={book} chapter={chapter} verses={verses} />;
  return <NtOrigBox book={book} chapter={chapter} verses={verses} kor={kor} />;
}

function OtOrigBox({ book, chapter, verses }: { book: number; chapter: number; verses: number[] }) {
  const [st, setSt] = useState<{ vs?: OrigWord[][]; err?: string }>({});
  const [pick, setPick] = useState<{ w: OrigWord; v: number; j: number } | null>(null);
  const vkey = verses.join(',');
  useEffect(() => {
    let live = true;
    setSt({});
    setPick(null);
    Promise.all(verses.map(v => getVerseWords(book, chapter, v)))
      .then(vs => { if (live) setSt({ vs }); })
      .catch(() => { if (live) setSt({ err: '원문 자료를 읽지 못했습니다. 인터넷에 한 번 연결된 뒤 다시 열어 주세요.' }); });
    return () => { live = false; };
  }, [book, chapter, vkey]); // eslint-disable-line react-hooks/exhaustive-deps

  if (st.err) return <div className="gnt-err">{st.err}</div>;
  if (!st.vs) return <div className="gnt-wait">원문을 펴는 중…</div>;
  const vs = st.vs;
  const hasAram = vs.some(ws => ws.some(w => w[4]?.startsWith('A')));
  return (
    <div className="gnt">
      {vs.map((ws, i) => (
        <div key={verses[i]} className="gnt-verse">
          {verses.length > 1 && <div className="gnt-vno">{chapter}:{verses[i]}</div>}
          {ws.length === 0 ? <div className="gnt-wait">이 절은 히브리어 본문이 없습니다.</div> : (
            <div className="gnt-words" dir="rtl">
              {ws.map((w, j) => {
                const tag = decodeMorph(w[4], false);
                return (
                  <button key={j} className={'gw' + (pick && pick.v === verses[i] && pick.j === j ? ' hl' : '')}
                    onClick={() => setPick({ w, v: verses[i], j })}>
                    <span className="gw-g heb" dir="rtl">{w[0]}</span>
                    <span className="gw-k en">{w[2] || w[6] || '\u00a0'}</span>
                    {tag && <span className="gw-t">{tag}</span>}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      ))}
      <div className="gnt-foot">
        낱말을 누르면 원형 · 발음 · 문법 · 기본 뜻이 열립니다.
        <br />원문 자료: STEPBible.org TAHOT ({hasAram ? '히브리어 · 아람어' : '히브리어'} 레닌그라드 사본, CC BY 4.0)
      </div>
      {pick && <OtLexPop w={pick.w} onClose={() => setPick(null)} />}
    </div>
  );
}

function OtLexPop({ w, onClose }: { w: OrigWord; onClose: () => void }) {
  useBackClose(true, onClose);
  const gram = decodeMorph(w[4], false) || w[4];
  const sn = (w[3] || '').replace(/^H0*/, 'H');
  return createPortal(
    <div className="lexpop-bg" onClick={onClose}>
      <div className="lexpop" onClick={e => e.stopPropagation()} role="dialog">
        <button className="lexpop-x" onClick={onClose} aria-label="닫기">✕</button>
        <div className="lexpop-g heb" dir="rtl">{w[0]}</div>
        <div className="lexpop-lem">
          {w[5] && <>원형 <b className="heb" dir="rtl">{w[5]}</b> </>}
          {w[1] && <span className="lexpop-tr">{w[1]}</span>}
          {sn && <span className="lexpop-sn">{sn}</span>}
        </div>
        <div className="lexpop-row">
          <span>뜻</span>
          <div>
            <b>{w[2] || w[6] || '(없음)'}</b>
            {w[6] && w[2] && w[6] !== w[2] && <> · 사전 기본 뜻: <b>{w[6]}</b></>}
          </div>
        </div>
        {gram && <div className="lexpop-row"><span>문법</span><div>{gram}</div></div>}
        <div className="lexpop-src">원문 자료: STEPBible.org TAHOT ({w[4]?.startsWith('A') ? '아람어' : '히브리어'} 레닌그라드 사본, CC BY 4.0)</div>
      </div>
    </div>,
    document.body,
  );
}

function NtOrigBox({ book, chapter, verses, kor }: { book: number; chapter: number; verses: number[]; kor: string[] }) {
  const [st, setSt] = useState<{ d?: Loaded; err?: string }>({});
  const [pick, setPick] = useState<{ w: GWord; v: number } | null>(null);
  const [lit, setLit] = useState<Record<string, LitVerse> | null | undefined>(undefined);   // undefined = 받는 중 · null = 못 받음
  const [hl, setHl] = useState<{ v: number; g: number[]; t: number[] } | null>(null);   // 표시: 절 · 헬라어 낱말 번호 · 직역 어절 번호
  const vkey = verses.join(',');
  useEffect(() => {
    let live = true;
    setSt({});
    Promise.all([loadLex(), loadVerses(book, chapter, verses)])
      .then(([lex, vs]) => { if (live) setSt({ d: { lex, vs } }); })
      .catch(() => { if (live) setSt({ err: '원문 자료를 읽지 못했습니다. 인터넷에 한 번 연결된 뒤 다시 열어 주세요.' }); });
    setLit(undefined);
    setHl(null);
    chapLen(book, chapter).then(n => loadLitChap(book, chapter, n)).then(c => { if (live) setLit(c ? c.v : null); }).catch(() => { if (live) setLit(null); });
    return () => { live = false; };
  }, [book, chapter, vkey]);

  if (st.err) return <div className="gnt-err">{st.err}</div>;
  if (!st.d) return <div className="gnt-wait">원문을 펴는 중…</div>;
  const { lex, vs } = st.d;
  const notes: VarNote[][] = vs.map((ws, i) => verseNotes(ws, lex, kor[i] || ''));
  const anyNote = notes.some(n => n.length > 0);
  // 이름 괄호: 카드 안에서 처음 나올 때만 (직역 → 낱말 뜻 순서로, 절 차례대로)
  const seen = new Set<string>();
  const shown = vs.map((ws, i) => {
    const names = [...new Set(ws.filter(w => isName(w.m)).map(w => wordKo(w, lex[w.li]).ko).filter(k => NAME_RE.test(k)))];
    const x = lit?.[verses[i]];
    const litT = x && x.lit ? nameOnce(x.lit, names, seen) : '';
    const kos = ws.map(w => { const k = wordKo(w, lex[w.li]); return isName(w.m) && NAME_RE.test(k.ko) ? { ...k, ko: nameOnce(k.ko, [k.ko], seen) } : k; });
    return { litT, kos };
  });
  return (
    <div className="gnt">
      {vs.map((ws, i) => (
        <div key={verses[i]} className="gnt-verse">
          {verses.length > 1 && <div className="gnt-vno">{chapter}:{verses[i]}</div>}
          {ws.length > 0 && <LitBlock x={lit === undefined ? undefined : lit?.[verses[i]] ?? null} text={shown[i].litT} on={hl && hl.v === verses[i] ? hl.t : null}
            onTok={(t, g) => setHl(hl && hl.v === verses[i] && hl.t.length === 1 && hl.t[0] === t ? null : { v: verses[i], g, t: [t] })} />}
          {ws.length === 0 ? <div className="gnt-wait">이 절은 헬라어 본문이 없습니다.</div> : (
            <div className="gnt-words">
              {ws.map((w, j) => {
                const k = shown[i].kos[j];
                const tag = morphTag(w.m);
                return (
                  <button key={j} className={'gw' + (w.f === 'x' ? ' gx' : '') + (w.f === 'k' || w.f === 'n' ? ' gv' : '') + (hl && hl.v === verses[i] && hl.g.includes(j) ? ' hl' : '')}
                    onClick={() => { setPick({ w, v: verses[i] }); setHl({ v: verses[i], g: [j], t: litToksOf(lit?.[verses[i]], j) }); }}>
                    <span className="gw-g">{w.f === 'x' && <i className="gw-dag">†</i>}{w.g}</span>
                    <span className={'gw-k' + (k.en ? ' en' : '')}>{k.ko || '\u00a0'}</span>
                    {tag && <span className="gw-t">{tag}</span>}
                  </button>
                );
              })}
            </div>
          )}
          {notes[i].length > 0 && (
            <div className="gnt-notes">
              <div className="gnt-nh">📜 사본 차이</div>
              {notes[i].map((n, j) => <p key={j} className={'gnt-n ' + n.kind}>{n.text}</p>)}
            </div>
          )}
        </div>
      ))}
      <div className="gnt-foot">
        낱말을 누르면 사전이 열립니다. 직역의 말을 누르면 그 말이 나온 헬라어 낱말이 노랗게 표시됩니다.{anyNote && <> <span className="gnt-eds">{EDS_NOTE}</span></>}
        <br />원문 직역은 원문을 이해하도록 돕는 참고 자료이며 성경 본문이 아님.
        <br />원문 자료: STEP Bible (Tyndale House, CC BY 4.0) · 헬라어 원문 · 문법 · 사전(Abbott-Smith)
      </div>
      {pick && <LexPop w={pick.w} lx={lex[pick.w.li]} lex={lex} onClose={() => setPick(null)} />}
    </div>
  );
}

/** 사람 · 땅 · 민족 이름 · 칭호 (뜻에 괄호가 붙은 것만 처리) */
const NAME_KIND = new Set(['P', 'L', 'LG', 'PG', 'G', 'OI', 'PRI', 'LI', 'T']);   // T(칭호): 크리스토스(그리스도) 같은 괄호도 같은 규칙
function isName(m: string) { const p = m.split('-'); return p[0] === 'N' && (NAME_KIND.has(p[1] || '') || NAME_KIND.has(p[2] || '')); }
const NAME_RE = /^[가-힣]+\([가-힣·]+\)$/;
/** "예수스(예수)" 가 이미 나왔으면 괄호를 뺌 · 처음이면 그대로 두고 기억 (띄어쓰기는 그대로라 직역 어절 연결이 어긋나지 않음) */
function nameOnce(text: string, names: string[], seen: Set<string>): string {
  const hits: { at: number; f: string }[] = [];
  for (const f of names) { let at = text.indexOf(f); while (at >= 0) { hits.push({ at, f }); at = text.indexOf(f, at + f.length); } }
  if (!hits.length) return text;
  hits.sort((a, z) => a.at - z.at);
  let out = '', pos = 0;
  for (const { at, f } of hits) {
    if (at < pos) continue;
    out += text.slice(pos, at);
    if (seen.has(f)) out += f.slice(0, f.indexOf('('));
    else { out += f; seen.add(f); }
    pos = at + f.length;
  }
  return out + text.slice(pos);
}

/** 헬라어 낱말 j 가 들어 있는 직역 어절 번호들 */
function litToksOf(x: LitVerse | undefined, j: number): number[] {
  if (!x || !Array.isArray(x.wm)) return [];
  return x.wm.map((g, t) => (g.includes(j) ? t : -1)).filter(t => t >= 0);
}

/** 원문 직역 한 줄 · 연결이 있으면 어절마다 누를 수 있음 (직역 자료가 없으면 블록 자체를 숨김) */
function LitBlock({ x, text, on, onTok }: { x: LitVerse | null | undefined; text: string; on: number[] | null; onTok: (t: number, g: number[]) => void }) {
  if (!x || !x.lit) return null;
  const toks = (text || x.lit).split(' ').filter(Boolean);
  const raw = x.lit.split(' ').filter(Boolean);
  const wm = Array.isArray(x.wm) && x.wm.length === raw.length && raw.length === toks.length ? x.wm : null;
  return (
    <div className="gnt-lit">
      {x.lit && (
        <p className="gnt-lit-t"><span className="gnt-lit-h">원문 직역(참고)</span>
          {wm ? toks.map((t, i) => (
            <span key={i}>{i > 0 && ' '}
              {wm[i].length
                ? <span className={'gl-tok' + (on?.includes(i) ? ' on' : '')} role="button" onClick={() => onTok(i, wm[i])}>{t}</span>
                : <span className={on?.includes(i) ? 'gl-tok on' : undefined}>{t}</span>}
            </span>
          )) : toks.join(' ')}
        </p>
      )}
    </div>
  );
}

/** 사전 창 — 원형 · 읽는 법 · 품사 · 뜻 · 이 자리의 문법 · 영어 사전 (접힘) */
function LexPop({ w, lx, lex, onClose }: { w: GWord; lx: GLex | undefined; lex: GLex[]; onClose: () => void }) {
  useBackClose(true, onClose);
  const [def, setDef] = useState<string | null>(null);
  const [ko, setKo] = useState<string | null>(null);   // null = 받는 중 · '' = 아직 번역 안 됨
  const [showEn, setShowEn] = useState(false);
  useEffect(() => { if (showEn && def === null) loadDef(w.li).then(setDef).catch(() => setDef('')); }, [showEn, def, w.li]);
  useEffect(() => { let live = true; setKo(null); if (lx) loadDefKo(lx[0]).then(t => { if (live) setKo(t); }); else setKo(''); return () => { live = false; }; }, [lx]);
  const k = wordKo(w, lx);
  const alt = w.f === 'k' && w.alt ? w.alt.split('~') : null;
  return createPortal(
    <div className="lexpop-bg" onClick={onClose}>
      <div className="lexpop" onClick={e => e.stopPropagation()} role="dialog">
        <button className="lexpop-x" onClick={onClose} aria-label="닫기">✕</button>
        <div className="lexpop-g">{w.g.replace(/[.,;·:]+$/, '')}</div>
        {lx && (
          <div className="lexpop-lem">
            원형 <b>{lx[1]}</b> <span className="lexpop-tr">{lx[2]}</span> <span className="lexpop-sn">{lx[0].replace(/^G0*/, 'G')}</span>
          </div>
        )}
        <div className="lexpop-row"><span>뜻</span><div><b>{lx?.[4] || lx?.[6] || ''}</b>{k.ko && k.ko !== lx?.[4] && <> → 이 자리: <b>{k.ko}</b></>}</div></div>
        {lx?.[5] && <div className="lexpop-row"><span>다른 뜻</span><div>{lx[5]}</div></div>}
        <div className="lexpop-row"><span>문법</span><div>{morphLong(w.m)}</div></div>
        {lx && <div className="lexpop-row"><span>신약</span><div>{lx[7].toLocaleString()}번 나옴</div></div>}
        {w.f === 'x' && <div className="lexpop-var">† 오래된 사본들에는 없고 전통 본문({w.alt.replace(/\+/g, '·')})에만 있는 말입니다.</div>}
        {alt && <div className="lexpop-var">전통 본문({alt[2].replace(/\+/g, '·')})은 이 자리에 "{alt[0]}"{alt[1] ? `(${lex[parseInt(alt[1], 36)]?.[4] || ''})` : ''}로 되어 있습니다.</div>}
        {w.f === 'n' && <div className="lexpop-var">현대 본문(NA28 등)에는 있고, 전통 본문(TR)에는 없는 말입니다.</div>}
        <div className="lexpop-ko">
          <div className="lexpop-ko-h">📖 사전 풀이</div>
          {ko === null ? <div className="lexpop-ko-t wait">…</div>
            : ko ? <div className="lexpop-ko-t">{ko.split(/\s*¶\s*/).filter(Boolean).map((t, i) => <p key={i}>{t}</p>)}</div>
            : <div className="lexpop-ko-t wait">한국어 번역은 준비 중입니다 (아래 영어 원문을 보세요)</div>}
          {ko ? <div className="lexpop-src">Abbott-Smith 사전을 AI가 한국어로 옮기고 영어 원문과 대조해 검사한 것입니다.</div> : null}
        </div>
        <button className="lexpop-en-btn" onClick={() => setShowEn(s => !s)}>영어 원문 {showEn ? '▾' : '▸'}</button>
        {showEn && (
          <div className="lexpop-en">
            <div><b>STEP:</b> {lx?.[6]}</div>
            <div className="lexpop-def">{def === null ? '…' : def || '(없음)'}</div>
            <div className="lexpop-src">Abbott-Smith 사전 바탕 · STEP Bible TBESG (CC BY 4.0)</div>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
