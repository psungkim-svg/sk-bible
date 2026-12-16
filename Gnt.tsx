/* 📜 원문 해석 (신약) — 낱말마다 한국어 뜻 · 누르면 사전 창 · 사본 차이 (v1.3.14) */
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { EDS_NOTE, type GLex, type GWord, type VarNote, loadDef, loadLex, loadVerses, morphLong, morphTag, verseNotes, wordKo } from './gnt';
import { useBackClose } from './utils';

type Loaded = { lex: GLex[]; vs: GWord[][] };

export default function OrigBox({ book, chapter, verses, kor }: { book: number; chapter: number; verses: number[]; kor: string[] }) {
  const [st, setSt] = useState<{ d?: Loaded; err?: string }>({});
  const [pick, setPick] = useState<{ w: GWord; v: number } | null>(null);
  const vkey = verses.join(',');
  useEffect(() => {
    let live = true;
    setSt({});
    Promise.all([loadLex(), loadVerses(book, chapter, verses)])
      .then(([lex, vs]) => { if (live) setSt({ d: { lex, vs } }); })
      .catch(() => { if (live) setSt({ err: '원문 자료를 읽지 못했습니다. 인터넷에 한 번 연결된 뒤 다시 열어 주세요.' }); });
    return () => { live = false; };
  }, [book, chapter, vkey]);

  if (st.err) return <div className="gnt-err">{st.err}</div>;
  if (!st.d) return <div className="gnt-wait">원문을 펴는 중…</div>;
  const { lex, vs } = st.d;
  const notes: VarNote[][] = vs.map((ws, i) => verseNotes(ws, lex, kor[i] || ''));
  const anyNote = notes.some(n => n.length > 0);
  return (
    <div className="gnt">
      {vs.map((ws, i) => (
        <div key={verses[i]} className="gnt-verse">
          {verses.length > 1 && <div className="gnt-vno">{chapter}:{verses[i]}</div>}
          {ws.length === 0 ? <div className="gnt-wait">이 절은 헬라어 본문이 없습니다.</div> : (
            <div className="gnt-words">
              {ws.map((w, j) => {
                const k = wordKo(w, lex[w.li]);
                const tag = morphTag(w.m);
                return (
                  <button key={j} className={'gw' + (w.f === 'x' ? ' gx' : '') + (w.f === 'k' || w.f === 'n' ? ' gv' : '')} onClick={() => setPick({ w, v: verses[i] })}>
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
        낱말을 누르면 사전이 열립니다.{anyNote && <> <span className="gnt-eds">{EDS_NOTE}</span></>}
        <br />원문 자료: STEP Bible (Tyndale House, CC BY 4.0) · 한국어 낱말 뜻은 AI로 옮긴 뒤 검사했습니다.
      </div>
      {pick && <LexPop w={pick.w} lx={lex[pick.w.li]} lex={lex} onClose={() => setPick(null)} />}
    </div>
  );
}

/** 사전 창 — 원형 · 읽는 법 · 품사 · 뜻 · 이 자리의 문법 · 영어 사전 (접힘) */
function LexPop({ w, lx, lex, onClose }: { w: GWord; lx: GLex | undefined; lex: GLex[]; onClose: () => void }) {
  useBackClose(true, onClose);
  const [def, setDef] = useState<string | null>(null);
  const [showEn, setShowEn] = useState(false);
  useEffect(() => { if (showEn && def === null) loadDef(w.li).then(setDef).catch(() => setDef('')); }, [showEn, def, w.li]);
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
        <button className="lexpop-en-btn" onClick={() => setShowEn(s => !s)}>영어 사전 원문 {showEn ? '▾' : '▸'}</button>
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
