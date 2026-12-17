/* ================================================================
   📜 원문 해석 (신약 헬라어) — v1.3.14 · 해설 개편 2단계
   자료: STEP Bible (Tyndale House) TAGNT · TBESG — CC BY 4.0
     https://STEPBible.github.io/STEPBible-Data
   - 빌드 때 gnt.json.gz 를 풀어 data/gnt/<책>.json · lex.json · def/<n>.json 으로 냄
     (v1.3.15: 처음 볼 때 받아서 폰에 저장 · 그다음부터 인터넷 없이도 나옴 · AI 없이 바로)
   - v1.3.15: 파일 이름을 gnt.ts → gntData.ts 로 바꿈 (Gnt.tsx 와 이름이 대소문자만 달라 빌드가 깨지는 것을 피함)
   - 낱말 한 개: "헬라어|낱말번호(36진수)|문법[|표시[|덧붙임]]"
     표시: x = 전통 본문(TR)에만 있는 말 (덧붙임 = 그 말이 있는 판)
           k = 전통 본문(TR)은 다른 말 (덧붙임 = 헬라어~낱말번호~판)
           n = 현대 본문에는 있고 전통 본문(TR)에는 없는 말
           b = 네슬레-알란트 본문의 겹괄호 [[ ]] 안
   - 한국어 낱말 뜻: AI가 헬라어 사전만 보고 옮기고 검사한 표 (lex.json 다섯째 칸 · 어떤 한국어 번역도 따르지 않음)
   ================================================================ */

export type GWord = { g: string; li: number; m: string; f: '' | 'x' | 'k' | 'n' | 'b'; alt: string };
/** [sStrong, 원형, 음역, 품사, 한국어 뜻, 다른 뜻, 영어 뜻, 신약 횟수] */
export type GLex = [string, string, string, string, string, string, string, number];

const NT_FIRST = 39, NT_LAST = 65;
export const hasGnt = (book: number) => book >= NT_FIRST && book <= NT_LAST;

const getJ = <T,>(u: string) => fetch(u).then(r => { if (!r.ok) throw new Error(String(r.status)); return r.json() as Promise<T>; });
function memo<T>(map: Map<string, Promise<T>>, k: string, f: () => Promise<T>) {
  let p = map.get(k);
  if (!p) { p = f(); p.catch(() => map.delete(k)); map.set(k, p); }
  return p;
}
const bookMem = new Map<string, Promise<string[][]>>();
const lexMem = new Map<string, Promise<GLex[]>>();
const defMem = new Map<string, Promise<string[]>>();
export const DEF_BUCKET = 600;

export const loadLex = () => memo(lexMem, 'lex', () => getJ<GLex[]>('/data/gnt/lex.json'));
export const loadDef = async (li: number) => {
  const k = Math.floor(li / DEF_BUCKET);
  const arr = await memo(defMem, String(k), () => getJ<string[]>(`/data/gnt/def/${k}.json`));
  return arr[li % DEF_BUCKET] || '';
};
const parseWord = (s: string): GWord => {
  const [g, li, m, f = '', alt = ''] = s.split('|');
  return { g, li: parseInt(li, 36), m, f: f as GWord['f'], alt };
};
export async function loadVerses(book: number, chapter: number, verses: number[]): Promise<GWord[][]> {
  const b = await memo(bookMem, String(book), () => getJ<string[][]>(`/data/gnt/${book}.json`));
  const ch = b[chapter - 1] || [];
  return verses.map(v => (ch[v - 1] || '').split(' ').filter(Boolean).map(parseWord));
}
/** 이 장의 절 수 */
export async function chapLen(book: number, chapter: number): Promise<number> {
  const b = await memo(bookMem, String(book), () => getJ<string[][]>(`/data/gnt/${book}.json`));
  return (b[chapter - 1] || []).length;
}

/* ---------- 문법 (Robinson 부호 → 한국어) ---------- */
const TENSE: Record<string, [string, string]> = {
  P: ['현재', '현재'], I: ['미완료', '미완료'], F: ['미래', '미래'], '2F': ['미래', '제2미래'],
  A: ['과거', '부정과거(아오리스트)'], '2A': ['과거', '제2부정과거(아오리스트)'],
  R: ['완료', '현재완료'], '2R': ['완료', '제2현재완료'], L: ['과거완료', '과거완료'], '2L': ['과거완료', '제2과거완료'],
};
const VOICE: Record<string, string> = { A: '능동태', M: '중간태', P: '수동태', E: '중간태 또는 수동태', D: '중간태 꼴 (뜻은 능동)', O: '수동태 꼴 (뜻은 능동)', N: '중간·수동태 꼴 (뜻은 능동)', Q: '능동태 (비인칭)', X: '태 없음' };
const MOOD: Record<string, [string, string]> = { I: ['', '직설법'], S: ['가정', '가정법'], O: ['희구', '희구법'], M: ['명령', '명령법'], N: ['부정사', '부정사'], P: ['분사', '분사'], R: ['명령분사', '명령의 뜻 분사'] };
const CASE: Record<string, string> = { N: '주격 (~이/가)', G: '속격 (~의)', D: '여격 (~에게·~으로)', A: '대격 (~을/를)', V: '호격 (~여)' };
const NUM: Record<string, string> = { S: '단수', P: '복수' };
const GEN: Record<string, string> = { M: '남성', F: '여성', N: '중성' };
const POS: Record<string, string> = {
  V: '동사', N: '명사', A: '형용사', T: '관사', P: '인칭대명사', R: '관계대명사', D: '지시대명사', I: '의문대명사', X: '부정대명사',
  F: '재귀대명사', S: '소유대명사', C: '상호대명사', K: '상관대명사', Q: '상관·의문대명사',
  ADV: '부사', CONJ: '접속사', COND: '조건 접속사', PREP: '전치사', PRT: '불변화사', INJ: '감탄사', HEB: '히브리어 낱말', ARAM: '아람어 낱말',
};
const NOUN_KIND: Record<string, string> = { P: '사람 이름', L: '땅 이름', LG: '지역 사람', PG: '민족 이름', T: '칭호', G: '민족 이름', OI: '고유명사', PRI: '사람 이름', LI: '땅 이름' };

function cng(s: string) {   // 격·수·성 (예: NSF)
  const out: string[] = [];
  if (CASE[s[0]]) out.push(CASE[s[0]]);
  if (NUM[s[1]]) out.push(NUM[s[1]]);
  if (GEN[s[2]]) out.push(GEN[s[2]]);
  return out;
}
/** 이 자리의 문법 (사전 창) */
export function morphLong(m: string): string {
  const p = m.split('-');
  const head = p[0];
  if (head === 'V' && p[1]) {
    const tm = /^(2?[PIFARL])([AMPEDONQX])([ISOMNPR])$/.exec(p[1]);
    if (!tm) return '동사';
    const out = ['동사', TENSE[tm[1]]?.[1] || '', VOICE[tm[2]] || '', MOOD[tm[3]]?.[1] || ''];
    const rest = p[2] || '';
    if (/^[123][SP]$/.test(rest)) out.push(`${rest[0]}인칭 ${NUM[rest[1]]}`);
    else if (rest) out.push(...cng(rest));
    return out.filter(Boolean).join(' · ');
  }
  const out = [POS[head] || head];
  if (head === 'N' || head === 'A' || head === 'T' || ['R', 'D', 'I', 'X', 'C', 'K', 'Q'].includes(head)) {
    if (p[1] && /^[NGDAV][SP][MFN]?$/.test(p[1])) out.push(...cng(p[1]));
    if (head === 'N' && p[2] && NOUN_KIND[p[2]]) out.push(NOUN_KIND[p[2]]);
    if (head === 'N' && p[1] && NOUN_KIND[p[1]]) out.push(NOUN_KIND[p[1]]);
    if (head === 'A' && p[2] === 'C') out.push('비교급');
    if (head === 'A' && p[2] === 'S') out.push('최상급');
  } else if (head === 'P' || head === 'F') {
    const x = p[1] || '';
    const pm = /^([123])?([NGDAV][SP][MFN]?)$/.exec(x);
    if (pm) { if (pm[1]) out.push(`${pm[1]}인칭`); else if (head === 'P') out.push('3인칭'); out.push(...cng(pm[2])); }
  } else if (head === 'S') {
    const x = p[1] || '';   // S-1SNSM: 1인칭 단수 소유 · 주격 단수 남성
    if (/^[12][SP]/.test(x)) { out.push(`${x[0]}인칭 ${NUM[x[1]]}의 것`); out.push(...cng(x.slice(2))); }
  } else if (p[1] === 'N') out.push('부정 (아니)');
  else if (p[1] === 'I') out.push('의문');
  return out.join(' · ');
}
/** 낱말 밑 작은 표시 (동사만) */
export function morphTag(m: string): string {
  const p = m.split('-');
  if (p[0] !== 'V' || !p[1]) return '';
  const tm = /^(2?[PIFARL])([AMPEDONQX])([ISOMNPR])$/.exec(p[1]);
  if (!tm) return '';
  const t = TENSE[tm[1]]?.[0] || '', md = MOOD[tm[3]]?.[0] || '';
  const v = tm[2] === 'P' ? '수동' : '';
  return [md, t, v].filter(Boolean).join('·');
}

/* ---------- 낱말 밑 한국어 뜻 ---------- */
const P1: Record<string, string[]> = { S: ['나는', '나의', '나에게', '나를'], P: ['우리가', '우리의', '우리에게', '우리를'] };
const P2: Record<string, string[]> = { S: ['너는', '너의', '너에게', '너를'], P: ['너희가', '너희의', '너희에게', '너희를'] };
const P3: Record<string, string[]> = { M: ['그가', '그의', '그에게', '그를'], F: ['그녀가', '그녀의', '그녀에게', '그녀를'], N: ['그것이', '그것의', '그것에', '그것을'], P: ['그들이', '그들의', '그들에게', '그들을'] };
const CI: Record<string, number> = { N: 0, G: 1, D: 2, A: 3 };
export function wordKo(w: GWord, lx: GLex | undefined): { ko: string; en: boolean } {
  const m = w.m;
  if (m.startsWith('T-')) return { ko: '', en: false };   // 관사: 비워 둠 (눌러 보면 나옴)
  let pm = /^P-([12])([NGDA])([SP])$/.exec(m);
  if (pm) return { ko: (pm[1] === '1' ? P1 : P2)[pm[3]][CI[pm[2]]], en: false };
  pm = /^P-([NGDA])([SP])([MFN])$/.exec(m);
  if (pm && lx && lx[0].startsWith('G0846')) return { ko: P3[pm[2] === 'P' ? 'P' : pm[3]][CI[pm[1]]], en: false };
  if (lx?.[4]) return { ko: lx[4], en: false };
  return { ko: lx?.[6] || '', en: true };
}

/* ---------- 사본 차이 설명 (자료에서 바로 · AI 없음) ---------- */
export const EDS_NOTE = 'NA28 = 네슬레-알란트 28판 (대부분의 현대 번역이 바탕으로 삼는 본문) · TR = 공인 본문 (킹제임스 성경의 바탕) · Byz = 비잔틴 다수 본문 · 그 밖에 SBL · WH(웨스트코트-호트) · Treg(트레겔레스) · Tyn(틴데일 하우스)';
const eds = (s: string) => s.split('+').map(x => x.replace(/[»«]\d+/, '')).filter(Boolean).join('·');
export type VarNote = { kind: 'x' | 'k' | 'n' | 'b'; text: string };
export function verseNotes(ws: GWord[], lex: GLex[], kor: string): VarNote[] {
  const out: VarNote[] = [];
  const ko = (w: GWord) => (w.m.startsWith('T-') ? '' : wordKo(w, lex[w.li]).ko || w.g);   // 관사는 빼고
  const groups = (f: GWord['f']) => {
    const gs: GWord[][] = [];
    ws.forEach((w, i) => { if (w.f !== f) return; if (i > 0 && ws[i - 1].f === f && gs.length) gs[gs.length - 1].push(w); else gs.push([w]); });
    return gs;
  };
  const xs = groups('x');
  const allX = ws.length > 0 && ws.every(w => w.f === 'x');
  if (allX) {
    out.push({ kind: 'x', text: `이 절 전체가 오래된 사본들에는 없고, 전통 본문(${eds(ws[0].alt)})에만 있습니다.${/^\(없음\)$/.test(kor.trim()) ? ' 개역개정도 이 절을 "(없음)"으로 비워 둡니다.' : ''}` });
  } else {
    for (const g of xs) {
      const words = g.length <= 3 ? g.map(ko).filter(Boolean).join(' ')
        : `${g[0].g.replace(/[.,;·:]+$/, '')} … ${g[g.length - 1].g.replace(/[.,;·:]+$/, '')} · ${g.length}낱말`;
      // 개역개정이 이 부분을 어떻게 다루는지 (절 끝 괄호 · "없음" 표시만 — 절 전체 괄호나 중간 괄호는 다른 뜻이라 말하지 않음)
      const k = kor.trim(), atEnd = g[g.length - 1] === ws[ws.length - 1];
      const paren = !atEnd || g.length < 4 ? ''
        : /\([^)]*없음\)$/.test(k) ? ' 개역개정은 이 부분을 "없음"으로 비워 둡니다.'
        : /\S\s*\([^()]{4,}\)$/.test(k) && !k.startsWith('(') ? ' 개역개정은 이 부분을 괄호 ( ) 안에 넣었습니다.' : '';
      out.push({ kind: 'x', text: `† ${g.length <= 3 ? `"${words}"` : `표시한 부분(${words})`} — 오래된 사본들에는 없고, 전통 본문(${eds(g[0].alt)})에만 있는 말입니다.${paren}` });
    }
  }
  for (const w of ws) {
    if (w.f !== 'k' || !w.alt) continue;
    const [ag, ali, aeds] = w.alt.split('~');
    const ak = ali ? (lex[parseInt(ali, 36)]?.[4] || lex[parseInt(ali, 36)]?.[6] || '') : '';
    out.push({ kind: 'k', text: `"${w.g.replace(/[.,;·:]+$/, '')}"(${ko(w)}) 자리에 전통 본문(${eds(aeds)})은 "${ag.replace(/[.,;·:]+$/, '')}"${ak ? `(${ak})` : ''}로 되어 있습니다.` });
  }
  for (const g of groups('n')) {
    out.push({ kind: 'n', text: `"${g.map(ko).filter(Boolean).join(' ')}" — 현대 본문(NA28 등)에는 있고, 전통 본문(TR)에는 없는 말입니다.` });
  }
  if (ws.some(w => w.f === 'b')) {
    out.push({ kind: 'b', text: '이 부분은 네슬레-알란트(NA28) 본문에서 겹괄호 [[ ]] 안에 있습니다. 원래 본문에 나중에 더해진 것으로 보지만, 오래되고 중요한 본문이어서 남겨 둔다는 표시입니다. 전통 본문(TR)에는 있습니다.' });
  }
  return out;
}
