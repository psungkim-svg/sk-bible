import OTQ from './otq.json';
/* ================================================================
   말씀 공부 도구
   - 구절 AI 해설 · 낱말 풀이 · 인물/지명 · 장 배경 (AI, 인터넷 필요 · 한 번 본 것은 폰에 저장)
   - 관련 구절(관주): OpenBible.info 교차참조 (CC BY) · 처음 한 번 받으면 인터넷 없이
   ================================================================ */
import type { BibleData } from './bible';
import { BOOKS } from './books';
import { getHeads } from './headings';

/* ---------- 폰에 저장하는 AI 결과 → aicache.ts (v1.8: IndexedDB) ---------- */
import { cacheGet, cacheSet } from './aicache';
export { cacheGet, cacheSet };
// v1.9: 근거 있는 해설(주석 원문 문장 + 번역)로 바뀌어 저장 이름도 새로
export const NS = { find: 'sk-ai-find-v2', chap: 'sk-ai-chap-v3', verse: 'sk-ai-verse-v6', lex: 'sk-ai-lex-v1', bg: 'sk-ai-bg-v4', term: 'sk-ai-term-v1', who: 'sk-ai-who-v1', bi: 'sk-ai-bi-v1', easy: 'sk-ai-easy-v1', sum: 'sk-ai-sum-v2', plain: 'sk-ai-plain-v1', into: 'sk-ai-into-v4', ask: 'sk-ai-ask-v1', para: 'sk-ai-para-v1' };

/** 이 폰의 이름표 (아무 정보 없는 무작위 글자 — 하루 사용 횟수를 폰마다 세는 데만 씀) */
export function deviceId() {
  try {
    let id = localStorage.getItem('sk-dev');
    if (!id) { id = Math.random().toString(36).slice(2, 12) + Date.now().toString(36); localStorage.setItem('sk-dev', id); }
    return id;
  } catch { return ''; }
}

export async function ask<T>(body: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
  if (!navigator.onLine) throw new Error('인터넷에 연결되어 있지 않습니다');
  const res = await fetch('/api/ask', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-sk-app': '1', 'x-sk-dev': deviceId() },
    signal,
    body: JSON.stringify(body),
  });
  const j = await res.json().catch(() => null);
  if (!res.ok || !j || j.error) throw new Error(j?.error || `서버 응답 ${res.status}`);
  return j as T;
}

const short = (b: number) => BOOKS[b].name;
export function passageLabel(book: number, chapter: number, verses: number[]) {
  const v = [...verses].sort((a, b) => a - b);
  const contiguous = v.every((x, i) => i === 0 || x === v[i - 1] + 1);
  const vs = v.length === 1 ? `${v[0]}` : contiguous ? `${v[0]}-${v[v.length - 1]}` : v.join(',');
  return `${short(book)} ${chapter}:${vs}`;
}

/* ---------- ① 구절 깊은 해설 (고전 주석 근거) ----------
   주석 자료: HelloAO Free Use Bible API (bible.helloao.org)
   v1.8: 겹치지 않는 3가지 시각만 (적게, 대신 더 길게 읽음)
   - 칼빈 (개혁주의 신학 주석) — 칼빈 주석이 없는 책(사사기~욥기, 잠언·전도서·아가, 요한2·3서, 계시록)은 매튜 헨리로
   - 틴데일 스터디 노트 (현대 복음주의 학계 · 배경과 구조) — CC BY-SA 4.0
   - 원문 주해: 구약 카일·델리취 (히브리어 문법·문맥) / 신약 JFB (간결한 비평 주해)
   서버(Worker)는 CPU 시간이 짧아서, 큰 주석 파일은 폰에서 받아 필요한 부분만 잘라 보냅니다. */
export const USFM = ['GEN','EXO','LEV','NUM','DEU','JOS','JDG','RUT','1SA','2SA','1KI','2KI','1CH','2CH','EZR','NEH','EST','JOB','PSA','PRO','ECC','SNG','ISA','JER','LAM','EZK','DAN','HOS','JOL','AMO','OBA','JON','MIC','NAM','HAB','ZEP','HAG','ZEC','MAL',
  'MAT','MRK','LUK','JHN','ACT','ROM','1CO','2CO','GAL','EPH','PHP','COL','1TH','2TH','1TI','2TI','TIT','PHM','HEB','JAS','1PE','2PE','1JN','2JN','3JN','JUD','REV'];
export interface Comm { id: string; name: string; max: number; ot?: boolean; nt?: boolean; fb?: { id: string; name: string } }
export const COMMENTARIES: Comm[] = [
  { id: 'john-calvin', name: '칼빈 주석', max: 3200, fb: { id: 'matthew-henry', name: '매튜 헨리 주석' } },
  { id: 'tyndale', name: '틴데일 스터디 노트', max: 2600 },
  { id: 'keil-delitzsch', name: '카일·델리취 주석', max: 3200, ot: true },
  { id: 'jamieson-fausset-brown', name: 'JFB 주석', max: 3000, nt: true },
];
export const COMMENTARY_SHORT = '출처: 칼빈 · 매튜 헨리 · 카일·델리취 · JFB (공개 저작물) · 틴데일 스터디 노트 (CC BY-SA) · HelloAO';
export const INTO_SHORT = '출처: 칼빈 · 루터 · 반즈 · JFB · 존 길 · 클라크 · 카일·델리취 · 버킷 · 제네바 · 라이트풋 등 (공개 저작물) · 틴데일 스터디 노트 (CC BY-SA) · HelloAO';
export const COMMENTARY_CREDIT = '주석 자료: 칼빈 · 매튜 헨리(칼빈 주석이 없는 책) · 카일·델리취 · JFB (공개 저작물), 틴데일 스터디 노트 (CC BY-SA 4.0) — HelloAO Free Use Bible API 제공. AI는 원문 문장을 고르고 번역만 하며, 고른 문장이 원문에 있는지 서버가 확인합니다.';
/** 이 책에서 읽을 주석 3가지 (인터넷이 없으면 없음) */
export function commList(book: number): Comm[] {
  return navigator.onLine ? COMMENTARIES.filter(c => (!c.ot || book < 39) && (!c.nt || book >= 39)) : [];
}

export interface Source { who: string; text: string }
export interface CItem { type?: string; number?: number; content?: unknown[] }
const chapCache = new Map<string, Promise<CItem[] | null>>();

export function fetchChapter(id: string, book: number, chapter: number): Promise<CItem[] | null> {
  const k = `${id}/${USFM[book]}/${chapter}`;
  let p = chapCache.get(k);
  if (!p) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 15000);
    p = fetch(`https://bible.helloao.org/api/c/${k}.json`, { signal: ctl.signal })
      .then(r => (r.ok ? r.json() : null))
      .then(j => (Array.isArray(j?.chapter?.content) ? j.chapter.content as CItem[] : null))
      .catch(() => null)
      .finally(() => clearTimeout(t));
    p.then(v => { if (!v) chapCache.delete(k); });
    chapCache.set(k, p);
  }
  return p;
}

export function itemText(it: CItem) {
  return (it.content || []).map(x => (typeof x === 'string' ? x : (x as { text?: string })?.text || '')).join('\n');
}

/** 주석 하나를 받아 필요한 부분만 (없으면 대신할 주석으로) */
async function fetchComm(c: Comm, book: number, chapter: number, pick: (items: CItem[]) => string, min = 40): Promise<Source | null> {
  for (const s of c.fb ? [c, c.fb] : [c]) {
    const items = await fetchChapter(s.id, book, chapter).catch(() => null);
    const text = items ? pick(items) : '';
    if (text.length > min) return { who: s.name, text };
  }
  return null;
}

/** 주석 한 장에서 고른 절에 해당하는 부분만 잘라 냄 */
export function excerpt(items: CItem[], chapter: number, verses: number[], max: number): string {
  const vs = items.filter(i => typeof i.number === 'number').sort((a, b) => a.number! - b.number!);
  if (!vs.length) return '';
  const a = verses[0], b = verses[verses.length - 1];
  // 이 절을 덮는 단락(시작 절 ≤ a 중 가장 뒤) + 범위 안에서 시작하는 단락
  let cover = -1;
  vs.forEach((it, i) => { if (it.number! <= a) cover = i; });
  const picked = vs.filter((it, i) => i === cover || (it.number! > a && it.number! <= b));
  let text = picked.map(itemText).join('\n\n')
    .replace(/\[\d+\]/g, '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  if (text.length <= max) return text;
  // 긴 단락이면 그 절을 다루는 곳을 찾아 그 주변만
  // ① "16. For God so loved…"처럼 절 번호로 시작하는 줄 — 본문 나열이 아닌 해설(다음 번호까지 가장 긴 것)
  const lines = [...text.matchAll(/(?:^|\n)\s*(\d{1,3})\.\s/g)].map(m => ({ n: +m[1], i: m.index! }));
  // (칼빈은 라틴어 본문 → 영어 본문 → 해설 순서라서, 충분히 긴 것 중 마지막을 고름)
  let best = -1, gap = 0, lastLong = -1;
  lines.forEach((l, k) => {
    if (l.n !== a) return;
    const g = (lines[k + 1]?.i ?? text.length) - l.i;
    if (g > gap) { gap = g; best = l.i; }
    if (g >= 400) lastLong = l.i;
  });
  if (lastLong >= 0) best = lastLong;
  let start = best;
  // 이 절에서 바로 시작하는 해설이면 앞부분 그대로
  if (start < 0 && cover >= 0 && vs[cover].number === a) start = 0;
  // ② "v. 16", "Joh 3:16" 같은 표시
  if (start < 0) {
    const m2 = new RegExp(`(?:\\bv\\.|\\bver\\.|\\bverse)\\s*${a}\\b|\\b${chapter}:${a}\\b`, 'i').exec(text);
    if (m2) start = Math.max(0, m2.index - 100);
  }
  // ③ 가장 가까운 앞 절 표시 (3절 이내) — 없으면 이 주석은 이 절을 다루지 않는 것으로 보고 뺌
  if (start < 0) {
    let near = -1, at = -1;
    for (const m of text.matchAll(new RegExp(`\\b${chapter}:(\\d+)\\b|\\bv(?:er)?\\.\\s*(\\d+)\\b`, 'g'))) {
      const n = +(m[1] || m[2]);
      if (n <= a && n >= near) { near = n; at = m.index!; }
    }
    if (near < 0 || a - near > 3) return '';
    start = Math.max(0, at - 100);
  }
  return (start > 0 ? '… ' : '') + text.slice(start, start + max).trim() + ' …';
}

/** 고른 절에 대한 고전 주석 발췌 (받을 수 있는 것만) */
export async function getSources(book: number, chapter: number, verses: number[]): Promise<Source[]> {
  if (!navigator.onLine) return [];
  const v = [...verses].sort((x, y) => x - y);
  const res = await Promise.all(commList(book).map(c => fetchComm(c, book, chapter, items => excerpt(items, chapter, v, c.max))));
  return res.filter((x): x is Source => !!x);
}

/* ================================================================
   v1.9 근거 있는 해설
   AI는 주석 원문에서 중요한 문장을 "그대로" 고르고 한국어로 번역만 합니다.
   고른 문장이 원문에 정말 있는지 서버가 확인하고, 없으면 버립니다 (지어낸 말이 나올 수 없게).
   화면에는 한국어 번역만 보이고, 문장마다 "원문"을 누르면 영어가 펼쳐집니다.
   ================================================================ */
export interface Pt { en: string; ko: string }
export interface CommPts { who: string; pts: Pt[] }
export interface GQa { q: string; who: string; pts: Pt[] }
export interface GView { who: string; en: string; ko: string }
export interface GDebate { issue: string; views: GView[] }
export interface GAsk { q: string; quotes: GView[] }
export interface VerseAi {
  comm: CommPts[];          // 📚 주석가들은 이렇게 봅니다
  qa: GQa[];                // ❓ 궁금증 풀이 (주석이 실제로 답하는 것만)
  debates: GDebate[];       // ⚖️ 해석이 갈리는 곳 (주석끼리 다를 때만)
  asks?: GAsk[];            // 💬 내가 물어본 것
  sourceCount?: number;
  partial?: boolean;
}
type St = 'wait' | 'done' | 'fail';
export interface DeepProgress {
  ai: VerseAi;
  collecting: boolean;
  qa: St;
  comm: { who: string; state: St | 'none' }[];
}
const AI_SLOTS = 4;
function makePool(size: number) {
  let busy = 0;
  const q: { pri: number; run: () => void }[] = [];
  const next = () => {
    while (busy < size && q.length) {
      q.sort((a, b) => a.pri - b.pri);
      const job = q.shift()!;
      busy++;
      job.run();
    }
  };
  return function add<T>(pri: number, fn: () => Promise<T>): Promise<T> {
    return new Promise<T>((res, rej) => {
      q.push({ pri, run: () => { fn().then(res, rej).finally(() => { busy--; next(); }); } });
      next();
    });
  };
}

function verseText(data: BibleData, book: number, chapter: number, verses: number[]) {
  const ch = data[book][chapter - 1];
  return verses.map(x => `${x} ${ch[x - 1]}`).join('\n');
}

/** 주석 하나에서 문장 고르기 + 번역 */
function extract(who: string, source: string, q: string, focus: string, n: string, max: number, ck: string, signal: AbortSignal) {
  return ask<{ who: string; items: Pt[] }>({ step: 'extract', q, who, source, focus, n, max, ck }, signal);
}

/** 깊은 해설을 받는 공통 순서: 주석 모으기 → 주석마다 문장 고르기(동시에) + 궁금증 풀이 */
async function runGrounded(
  kind: 'v' | 'c', book: number, chapter: number, label: string, text: string, ckBase: string,
  pick: (c: Comm) => (items: CItem[]) => string, min: number,
  focus: string, n: string, max: number, qn: string, qClip: number,
  signal: AbortSignal, onUpdate: (p: DeepProgress) => void, withQa = true,
): Promise<VerseAi> {
  const list = commList(book);
  if (!list.length) throw new Error('주석 자료는 인터넷이 있어야 받을 수 있습니다');
  const ai: VerseAi = { comm: [], qa: [], debates: [] };
  const got: (CommPts | null)[] = list.map(() => null);
  const p: DeepProgress = { ai, collecting: true, qa: 'wait', comm: list.map(c => ({ who: c.name, state: 'wait' })) };
  const emit = () => {
    if (signal.aborted) return;
    ai.comm = got.filter((x): x is CommPts => !!x && x.pts.length > 0);
    onUpdate({ ...p, ai: { ...ai }, comm: p.comm.map(c => ({ ...c })) });
  };
  const pool = makePool(AI_SLOTS);
  let lastErr = '';
  emit();
  const srcPs = list.map(async (c, i) => {
    const s = await fetchComm(c, book, chapter, pick(c), min);
    if (s) { p.comm[i].who = s.who; emit(); }
    return s;
  });
  const commP = Promise.all(list.map(async (_c, i) => {
    const src = await srcPs[i];
    if (!src) { p.comm[i].state = 'none'; emit(); return; }
    try {
      const r = await pool(1 + i, () => extract(src.who, src.text, label, focus, n, max, `${kind}|${ckBase}|${src.who}`, signal));
      got[i] = { who: src.who, pts: r.items || [] };
      p.comm[i].state = r.items?.length ? 'done' : 'none';
    } catch (e) { p.comm[i].state = 'fail'; lastErr = (e as Error).message; }
    emit();
  }));
  let count = 0;
  const qaP = Promise.all(srcPs).then(ss => {
    const sources = ss.filter((x): x is Source => !!x).map(x => ({ who: x.who, text: x.text.slice(0, qClip) }));
    count = sources.length;
    p.collecting = false; emit();
    if (!sources.length || !withQa) return { qa: [], debates: [] };
    return pool(0, () => ask<{ qa: GQa[]; debates: GDebate[] }>({ step: 'gqa', q: label, text, n: qn, sources, ck: `${kind}|${ckBase}` }, signal));
  }).then(r => { ai.qa = r.qa || []; ai.debates = r.debates || []; p.qa = 'done'; emit(); })
    .catch(e => { p.qa = 'fail'; lastErr = (e as Error).message; emit(); });

  await Promise.all([commP, qaP]);
  if (signal.aborted) throw new Error('취소됨');
  ai.comm = got.filter((x): x is CommPts => !!x && x.pts.length > 0);
  const anyFail = p.qa === 'fail' || p.comm.some(c => c.state === 'fail');
  if (!ai.comm.length && !ai.qa.length && anyFail) throw new Error(lastErr || '해설을 받지 못했습니다. 잠시 뒤 다시 시도해 주세요');
  if (!count) throw new Error('주석 자료를 받지 못했습니다. 인터넷 연결을 확인하고 다시 시도해 주세요');
  return { ...ai, sourceCount: count, partial: anyFail };
}

/** 💡 구절 깊은 해설 */
export function runDeepVerse(data: BibleData, book: number, chapter: number, verses: number[], signal: AbortSignal, onUpdate: (p: DeepProgress) => void, withQa = true): Promise<VerseAi> {
  const v = [...verses].sort((a, b) => a - b);
  const label = passageLabel(book, chapter, v);
  return runGrounded('v', book, chapter, label, verseText(data, book, chapter, v), `${book}.${chapter}.${v.join(',')}`,
    c => items => excerpt(items, chapter, v, c.max), 40,
    `${label} — 이 구절의 뜻과 그렇게 읽는 근거`, '2~4', 5, '2~3', 3000, signal, onUpdate, withQa);
}

/** 💬 이 구절에 대해 묻기 — 주석 원문에서 답이 되는 문장만 찾아 번역 */
export async function askGrounded(data: BibleData, book: number, chapter: number, verses: number[], question: string, signal?: AbortSignal) {
  const v = [...verses].sort((a, b) => a - b);
  const sources = (await getSources(book, chapter, v)).map(x => ({ who: x.who, text: x.text.slice(0, 3500) }));
  if (!sources.length) throw new Error('주석 자료를 받지 못했습니다. 인터넷 연결을 확인해 주세요');
  return ask<{ quotes: GView[] }>({ step: 'gask', q: question, ref: passageLabel(book, chapter, v), text: verseText(data, book, chapter, v), sources }, signal);
}

/* ---------- 📘 장 깊은 해설 ----------
   🧭 흐름(개역개정 소제목) · 📚 주석가별 · ❓ 어려운 곳(주석이 답하는 것) · ⚖️ 해석이 갈리는 곳 · 🌏 이어지는 구절(관주 자료) */
export type ChapAi = VerseAi;
export type ChapProgress = DeepProgress;

/** 주석 한 장 전체에서 고르게 뽑아 max 글자 안으로 (칼빈의 라틴어 본문 등은 뺌) */
const LATIN = /\b(est|et|qui|quae|quod|non|sed|enim|nos|nobis|ut|per|autem|sunt|cum|ad|Dei|Christi|in|Deus|esse|nisi|vel|atque)\b/g;
function isLatin(p: string) { const w = p.split(/\s+/).length; return w > 8 && (p.match(LATIN)?.length || 0) / w > 0.18; }
export function chapterExcerpt(items: CItem[], max: number): string {
  const its = items.filter(i => typeof i.number === 'number').sort((a, b) => a.number! - b.number!);
  const texts = its.map(it => itemText(it).replace(/\[\d+\]/g, '').replace(/[ \t]+/g, ' ')
    .split(/\n\s*\n/).map(p => p.trim())
    .filter(p => p.length > 30 && !isLatin(p) && !(/^\d+\.\s/.test(p) && p.length < 350) && !/^[A-Z][a-z]+ \d+:\d+(-\d+)?$/.test(p))
    .join('\n'));
  const all = texts.map((t, i) => ({ n: its[i].number!, t })).filter(x => x.t.length > 30);
  if (!all.length) return '';
  const total = all.reduce((n, x) => n + x.t.length, 0);
  if (total <= max) return all.map(x => `(${x.n}절~) ${x.t}`).join('\n\n');
  const k = Math.max(1, Math.min(all.length, Math.floor(max / 350)));
  const pick = Array.from({ length: k }, (_, i) => all[Math.floor(i * all.length / k)]);
  const per = Math.floor(max / k);
  return pick.map(x => {
    let t = x.t.slice(0, per);
    const cut = Math.max(t.lastIndexOf('. '), t.lastIndexOf('; '));
    if (x.t.length > per && cut > per * 0.5) t = t.slice(0, cut + 1);
    return `(${x.n}절~) ${t}${x.t.length > t.length ? ' …' : ''}`;
  }).join('\n\n');
}

export function runDeepChapter(data: BibleData, book: number, chapter: number, signal: AbortSignal, onUpdate: (p: ChapProgress) => void): Promise<ChapAi> {
  const ch = data[book][chapter - 1];
  const label = `${short(book)} ${chapter}${book === 18 ? '편' : '장'}`;
  const heads = getHeads(book, chapter).map(h => `${h.v}절 ${h.title}`).join(' / ');
  const text = `(소제목: ${heads || '없음'})\n` + ch.map((t, i) => `${i + 1} ${t.slice(0, 90)}`).join('\n').slice(0, 4000);
  return runGrounded('c', book, chapter, label, text, `${book}.${chapter}`,
    () => items => chapterExcerpt(items, 6500), 80,
    `${label} 전체 — 이 장의 핵심 주제와 구조, 특히 중요한 절과 그 해석`, '3~5', 6, '3~4', 2600, signal, onUpdate);
}

/** 이 장 전체의 관주(관련 구절)를 모아, 많이 이어지는 구절부터 (다른 책 · 다른 장만) */
export async function chapterLinks(book: number, chapter: number, count: number, max = 8): Promise<(XRef & { from: number })[]> {
  const d = await loadXref();
  const tally = new Map<string, { x: XRef; from: number; n: number }>();
  for (let v = 1; v <= count; v++) {
    const s = d[`${book}.${chapter}.${v}`];
    if (!s) continue;
    s.split(' ').forEach((r, rank) => {
      const x = parseX(r);
      if (x.book === book && x.chapter === chapter) return;
      const k = `${x.book}.${x.chapter}.${x.verse}`;
      const t = tally.get(k);
      const w = rank < 3 ? 2 : 1;
      if (t) t.n += w; else tally.set(k, { x, from: v, n: w });
    });
  }
  return [...tally.values()].sort((a, b) => b.n - a.n).slice(0, max)
    .sort((a, b) => a.x.book - b.x.book || a.x.chapter - b.x.chapter || a.x.verse - b.x.verse)
    .map(t => ({ ...t.x, from: t.from }));
}

/* ---------- ④ 낱말 풀이 + ⑤ 인물·지명 ---------- */
export interface LexAi {
  words: { w: string; mean: string; note?: string }[];
  names: { name: string; kind: string; desc: string; refs?: string[] }[];
}
export function askLex(data: BibleData, book: number, chapter: number, verses: number[], signal?: AbortSignal) {
  const ch = data[book][chapter - 1];
  const v = [...verses].sort((a, b) => a - b);
  return ask<LexAi>({ step: 'lexicon', q: passageLabel(book, chapter, v), text: v.map(x => `${x} ${ch[x - 1]}`).join('\n') }, signal);
}

export interface TermAi { title: string; kind: string; desc: string; refs?: string[] }
export function askTerm(term: string, where: string, signal?: AbortSignal) {
  return ask<TermAi>({ step: 'term', q: term, where }, signal);
}

/* ---------- ② 배경 보기: 틴데일 스터디 노트의 "책 소개"에서 고른 문장 + 번역 (책마다 한 번) ---------- */
export interface BgAi { pts: Pt[]; none?: boolean; range?: string }
const introCache = new Map<number, Promise<string>>();
function bookIntro(book: number): Promise<string> {
  let p = introCache.get(book);
  if (!p) {
    p = fetch(`https://bible.helloao.org/api/c/tyndale/${USFM[book]}/1.json`)
      .then(r => (r.ok ? r.json() : null))
      .then(j => String(j?.book?.introduction || '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim())
      .catch(() => '');
    p.then(t => { if (!t) introCache.delete(book); });
    introCache.set(book, p);
  }
  return p;
}
/** 틴데일 책 소개를 제목(Setting, Summary …)별로 나눔 */
function introSections(t: string) {
  const ps = t.split(/\n\s*\n/).map(x => x.trim()).filter(Boolean);
  const out: { h: string; ps: string[] }[] = [];
  let cur = { h: '', ps: [] as string[] };
  for (const x of ps) {
    if (x.length < 50 && !/[.:;,]$/.test(x) && !x.startsWith('•')) { out.push(cur); cur = { h: x, ps: [] }; }
    else cur.ps.push(x);
  }
  out.push(cur);
  return out;
}
/** 단락 안에서 다루는 장 범위들 (Chapters 1–3, chs 5–8, ch 6, (2:1–3:15), Exodus 1–15 …) */
function chapRanges(x: string, eng: string) {
  const r: [number, number][] = [];
  const add = (a: string, b?: string) => r.push([+a, +(b || a)]);
  for (const m of x.matchAll(/\b(?:[Cc]hapters?|chs?|[Pp]salms?)\.? (\d+)(?:\s*[–-]\s*(\d+))?/g)) add(m[1], m[2]);
  if (eng) for (const m of x.matchAll(new RegExp(`\\b${eng} (\\d+)\\s*[–-]\\s*(\\d+)\\b(?!:)`, 'g'))) add(m[1], m[2]);
  for (const m of x.matchAll(/\((\d+):\d+(?:[–-](\d+)(?::(\d+))?)?/g)) r.push([+m[1], m[3] ? +m[2] : +m[1]]);
  return r;
}
const ENG: Record<string, string> = { GEN: 'Genesis', EXO: 'Exodus', LEV: 'Leviticus', NUM: 'Numbers', DEU: 'Deuteronomy', ISA: 'Isaiah', JER: 'Jeremiah', EZK: 'Ezekiel', DAN: 'Daniel', JOB: 'Job', PRO: 'Proverbs' };
/** 이 장을 다루는 책 소개 'Summary' 단락 (가장 좁은 범위) */
function chapterPara(t: string, book: number, c: number): { text: string; range: string; key: string } | null {
  const sum = introSections(t).find(x => /^summary/i.test(x.h));
  if (!sum) return null;
  // 이 장을 가장 좁게 짚는 단락을 고르고, 표시는 그 단락이 다루는 가장 넓은 범위로 (예: 에스겔 1–3장)
  let bi = -1, span = 1e9;
  const eng = ENG[USFM[book]] || '';
  sum.ps.forEach((x, i) => {
    for (const [a, b] of chapRanges(x, eng)) if (a <= c && c <= b && b - a < span) { span = b - a; bi = i; }
  });
  if (bi >= 0) {
    let lo = c, hi = c;
    for (const [a, b] of chapRanges(sum.ps[bi], eng)) if (a <= c && c <= b && b - a >= hi - lo) { lo = a; hi = b; }
    return { text: sum.ps[bi], range: lo === hi ? `${lo}장` : `${lo}–${hi}장`, key: `q${bi}` };
  }
  // 장 표시가 없는 짧은 책(룻기 등): 요약 전체에서 이 장 이야기를 고름
  const all = sum.ps.join('\n\n');
  return all.length > 80 ? { text: all.slice(0, 4000), range: '', key: `c${c}` } : null;
}

/** 📜 책 전체의 배경 — 틴데일 책 소개의 'Setting'에서 큰 그림만 골라 쉬운 말로 번역 */
export async function askBookBg(book: number, signal?: AbortSignal, force = false): Promise<BgAi> {
  const key = `${book}`;
  const hit = !force && cacheGet<BgAi>(NS.bg, key);
  if (hit) return hit;
  if (!navigator.onLine) throw new Error('인터넷에 연결되어 있지 않습니다');
  const intro = await bookIntro(book);
  if (!intro) return { pts: [], none: true };
  const secs = introSections(intro);
  const set = secs.find(x => /^(setting|historical setting|background)/i.test(x.h));
  const src = [secs[0]?.ps[0] || '', ...(set?.ps || [])].join('\n\n') || intro;
  const r = await ask<{ items: Pt[] }>({
    step: 'extract', style: 'easy', q: `${BOOKS[book].name} 배경`, who: '틴데일 스터디 노트 (책 소개)', source: src.slice(0, 5000),
    focus: `${BOOKS[book].name}을(를) 처음 읽는 성도가 꼭 알아야 할 큰 그림 — 언제, 어디서, 누가, 누구에게, 어떤 상황에서 쓰였는가. 연도·왕·전투 이름이 줄줄이 나오는 문장보다 상황을 한눈에 알려 주는 문장`,
    n: '3~4', max: 4, ck: `b2|${book}`,
  }, signal);
  const out: BgAi = { pts: r.items || [] };
  if (out.pts.length) cacheSet(NS.bg, key, out);
  return out;
}

/** 📍 지금 읽는 장 — 책 소개 'Summary'에서 이 장을 다루는 단락만 골라 쉬운 말로 번역 */
export async function askChapBg(book: number, chapter: number, signal?: AbortSignal, force = false): Promise<BgAi> {
  const ckey = `${book}:${chapter}`;
  const hit = !force && cacheGet<BgAi>(NS.bg, ckey);
  if (hit) return hit;
  if (!navigator.onLine) throw new Error('인터넷에 연결되어 있지 않습니다');
  const intro = await bookIntro(book);
  const para = intro ? chapterPara(intro, book, chapter) : null;
  if (!para) { const none: BgAi = { pts: [], none: true }; if (intro) cacheSet(NS.bg, ckey, none); return none; }
  const pkey = `${book}|${para.key}`;
  const shared = !force && cacheGet<BgAi>(NS.bg, pkey);
  if (shared) { cacheSet(NS.bg, ckey, shared); return shared; }
  const heads = getHeads(book, chapter).map(h => h.title).join(', ');
  const r = await ask<{ items: Pt[] }>({
    step: 'extract', style: 'easy', q: `${BOOKS[book].name} ${chapter}장 위치`, who: '틴데일 스터디 노트 (책 소개)', source: para.text,
    focus: para.range
      ? `${BOOKS[book].name} ${para.range}이 무슨 내용이고 책 전체에서 어떤 부분인지 (특히 ${chapter}장${heads ? ': ' + heads : ''})`
      : `${BOOKS[book].name} ${chapter}장의 내용${heads ? ' (' + heads + ')' : ''}`,
    n: '2~3', max: 3, ck: `bc|${book}|${para.key}`,
  }, signal);
  const out: BgAi = { pts: r.items || [], range: para.range };
  if (!out.pts.length) out.none = true;
  cacheSet(NS.bg, pkey, out); cacheSet(NS.bg, ckey, out);
  return out;
}

/* ---------- v1.4 📝 읽기 전 요약 (장 맨 위, 1절 위) ----------
   틴데일 스터디 노트의 그 장 해설에서 "이 장에 무슨 일이 있고 무슨 말을 하는가"를 2~3문장 골라 쉬운 말로 번역
   (틴데일에 그 장이 없으면 JFB) · 해석·교훈·적용 문장은 고르지 않음 · 근거가 없으면 비워 둠
   ※ 서버 키 x|s2|책.장 = 저녁 미리 만들기와 같은 키 */
export interface SumAi { pts: Pt[]; who?: string; none?: boolean }
export const SUM_SRC = [{ id: 'tyndale', name: '틴데일 스터디 노트' }, { id: 'jamieson-fausset-brown', name: 'JFB 주석' }];
export const sumFocus = (name: string, chapter: number, unit: string, heads: string) =>
  `${name} ${chapter}${unit}을 읽기 전에 미리 알면 좋은 이 ${unit}의 큰 흐름 — 이 ${unit}에서 무슨 일이 일어나고 무슨 말을 하는가${heads ? ' (흐름: ' + heads + ')' : ''}. 처음부터 끝까지 고르게. 사건·내용·흐름을 말하는 문장만. 낱말 뜻 · 번역 · 원어 · 사본 · 학자들 견해 · 해석 논쟁 · 교훈 · 적용 문장은 고르지 말 것`;
export async function askChapSum(book: number, chapter: number, signal?: AbortSignal): Promise<SumAi> {
  const key = `${book}.${chapter}`;
  const hit = cacheGet<SumAi>(NS.sum, key);
  if (hit) return hit;
  if (!navigator.onLine) throw new Error('인터넷에 연결되어 있지 않습니다');
  let src: { who: string; text: string } | null = null;
  for (const c of SUM_SRC) {
    const items = await fetchChapter(c.id, book, chapter).catch(() => null);
    const text = items ? chapterExcerpt(items, 6000) : '';
    if (text.length > 200) { src = { who: c.name, text }; break; }
  }
  if (!src) { const none: SumAi = { pts: [], none: true }; cacheSet(NS.sum, key, none); return none; }
  const unit = book === 18 ? '편' : '장';
  const heads = getHeads(book, chapter).map(h => h.title).join(', ');
  const r = await ask<{ items: Pt[] }>({
    step: 'extract', style: 'easy', q: `${BOOKS[book].name} ${chapter}${unit} 읽기 전 요약`, who: src.who, source: src.text,
    focus: sumFocus(BOOKS[book].name, chapter, unit, heads), n: '2~4', max: 4, ck: `s2|${key}`,
  }, signal);
  const out: SumAi = { pts: r.items || [], who: src.who };
  if (!out.pts.length) out.none = true;
  cacheSet(NS.sum, key, out);
  return out;
}

/* ---------- v1.11 📘 책 소개 (중학생도 알 수 있게) — 틴데일 책 소개에서 골라 쉬운 말로 번역 ----------
   w = 누가·언제·어디서·누구에게 / y = 왜 썼나 / s = 줄거리
   (틴데일 소개가 없는 사사기는 JFB 주석의 책 머리말에서) */
export type BiPart = 'w' | 'y' | 's';
export const BI_PARTS: Record<BiPart, { re: RegExp; focus: (n: string) => string; n: string; max: number; size: number }> = {
  w: { re: /^(author|date|recipients?|recpients|readers|audience|place and date|occasion and place)/i, n: '2~3', max: 3, size: 5000,
    focus: n => `${n}을(를) 누가, 언제, 어디서, 누구에게 썼는가 — 처음 읽는 중학생도 알 수 있는 가장 기본적인 사실 (학자들의 논쟁 과정보다 결론)` },
  y: { re: /^(occasion|purpose|paul.s purpose|meaning and message)/i, n: '2~3', max: 3, size: 5000,
    focus: n => `${n}을(를) 왜 썼는가 — 이 책이 가장 하고 싶은 말, 큰 목적과 메시지` },
  s: { re: /summary/i, n: '3~5', max: 5, size: 6000,
    focus: n => `${n}의 줄거리 — 처음부터 끝까지 무슨 일(무슨 내용)이 차례로 나오는가. 큰 흐름만` },
};
const biSrcCache = new Map<number, Promise<{ text: string; who: string }>>();
export function bookIntroSrc(book: number): Promise<{ text: string; who: string }> {
  let p = biSrcCache.get(book);
  if (!p) {
    p = bookIntro(book).then(async t => {
      if (t) return { text: t, who: '틴데일 스터디 노트 (책 소개)' };
      const j = await fetch(`https://bible.helloao.org/api/c/jamieson-fausset-brown/${USFM[book]}/1.json`).then(r => (r.ok ? r.json() : null)).catch(() => null);
      const x = String(j?.book?.introduction || '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
      return { text: x, who: 'JFB 주석 (책 머리말)' };
    });
    p.then(r => { if (!r.text) biSrcCache.delete(book); });
    biSrcCache.set(book, p);
  }
  return p;
}
export function biSource(text: string, part: BiPart): string {
  const P = BI_PARTS[part];
  const secs = introSections(text);
  let src = secs.filter(x => P.re.test(x.h)).flatMap(x => x.ps).join('\n\n');
  if (!src && part === 's') src = secs.filter(x => /^setting/i.test(x.h)).flatMap(x => x.ps).join('\n\n');
  if (!src) src = text;
  return src.slice(0, P.size);
}
export interface BiAi { pts: Pt[]; who: string; none?: boolean }
export async function askBookIntro(book: number, part: BiPart, signal?: AbortSignal, force = false): Promise<BiAi> {
  const key = `${book}|${part}`;
  const hit = !force && cacheGet<BiAi>(NS.bi, key);
  if (hit) return hit;
  if (!navigator.onLine) throw new Error('인터넷 연결 시 보입니다');
  const { text, who } = await bookIntroSrc(book);
  if (!text) return { pts: [], who, none: true };
  const P = BI_PARTS[part];
  const r = await ask<{ items: Pt[] }>({
    step: 'extract', style: 'easy', q: `${BOOKS[book].name} 소개`, who, source: biSource(text, part),
    focus: P.focus(BOOKS[book].name), n: P.n, max: P.max, ck: `bi|${book}|${part}`,
  }, signal);
  const out: BiAi = { pts: r.items || [], who };
  if (!out.pts.length) out.none = true;
  else cacheSet(NS.bi, key, out);
  return out;
}

/* ---------- v1.12 📖 쉽게 정리 — 위에 보이는 주석 문장(원문 확인된 것)만 가지고 3~5문장 · 문장마다 출처 ---------- */
export interface EasyAi { lines: { ko: string; who: string[] }[] }
export interface EasyIn { id: string; who: string; en: string; ko: string }
export function easyInputs(ai: VerseAi): EasyIn[] {
  const out: EasyIn[] = [];
  const add = (who: string, p: { en: string; ko: string }) => { if (p.en && p.ko && out.length < 24) out.push({ id: `S${out.length + 1}`, who, en: p.en, ko: p.ko }); };
  ai.comm.forEach(c => c.pts.forEach(p => add(c.who, p)));
  ai.qa.forEach(q => q.pts.forEach(p => add(q.who, p)));
  ai.debates.forEach(d => d.views.forEach(v => add(v.who, v)));
  return out;
}
export async function askEasy(kind: 'c' | 'v', key: string, label: string, ai: VerseAi, signal?: AbortSignal, force = false): Promise<EasyAi> {
  const hit = !force && cacheGet<EasyAi>(NS.easy, key);
  if (hit) return hit;
  const pts = easyInputs(ai);
  if (pts.length < 2) return { lines: [] };
  const r = await ask<EasyAi>({ step: 'easy', q: label, pts, ck: `e|${kind}|${key}` }, signal);
  const out: EasyAi = { lines: (r.lines || []).filter(l => l.ko && l.who?.length) };
  if (out.lines.length) cacheSet(NS.easy, key, out);
  return out;
}

/* ---------- v1.3.3 💡 쉬운 풀이 + ⭐ 왜 중요한가 (구절 해설 맨 위 · 쉽게 정리 대신) ----------
   쉽게 정리와 같은 재료(원문 확인된 주석 문장)만 가지고 AI 한 번 · 문장마다 출처 · 근거가 모자라면 비움("풀이 준비 중") */
export interface PlainLine { ko: string; who: string[] }
export interface PlainAi { plain: PlainLine[]; why: PlainLine | null }
export async function askPlain(key: string, label: string, ai: VerseAi, signal?: AbortSignal, force = false): Promise<PlainAi> {
  const hit = !force && cacheGet<PlainAi>(NS.plain, key);
  if (hit) return hit;
  const pts = easyInputs(ai);
  if (pts.length < 2) return { plain: [], why: null };
  const r = await ask<PlainAi>({ step: 'plain', q: label, pts, ck: `p|v|${key}` }, signal);
  const ok = (l?: PlainLine | null) => !!(l && l.ko && l.who?.length);
  const out: PlainAi = { plain: (r.plain || []).filter(ok), why: ok(r.why) ? r.why : null };
  if (out.plain.length >= 1) cacheSet(NS.plain, key, out);
  return out;
}

/* ---------- ③ 관련 구절 (관주) ---------- */
export interface XRef { book: number; chapter: number; verse: number; endChapter: number; endVerse: number }
let xref: Record<string, string> | null = null;
let xrefLoading: Promise<Record<string, string>> | null = null;
export const XREF_MB = 0.6;

export function xrefReady() { return !!xref; }
export function loadXref(): Promise<Record<string, string>> {
  if (xref) return Promise.resolve(xref);
  if (!xrefLoading) {
    xrefLoading = fetch('/data/xref.json')
      .then(r => { if (!r.ok) throw new Error('관련 구절 자료를 받지 못했습니다'); return r.json(); })
      .then(j => (xref = j))
      .catch(e => { xrefLoading = null; throw e; });
  }
  return xrefLoading;
}
export async function getXrefs(book: number, chapter: number, verse: number): Promise<XRef[]> {
  const d = await loadXref();
  const s = d[`${book}.${chapter}.${verse}`];
  if (!s) return [];
  const all = s.split(' ').map(parseX);
  if (all.length <= 3) return all;
  const top3 = all.slice(0, 3);
  const otList = (OTQ as Record<string, number[][]>)[`${book}.${chapter}.${verse}`] || [];
  const isGospel = book >= 39 && book <= 42;
  const extra = all.slice(3).filter(x => {
    const isOt = otList.some(q => q[0] === x.book && q[1] === x.chapter && x.verse <= q[3] && x.endVerse >= q[2]);
    const isParGospel = isGospel && x.book >= 39 && x.book <= 42 && x.book !== book;
    return isOt || isParGospel;
  }).slice(0, 2);
  return [...top3, ...extra];
}
function parseX(r: string): XRef {
  const [a, z] = r.split('-');
  const [b, c, v] = a.split('.').map(Number);
  let ec = c, ev = v;
  if (z) { const p = z.split('.').map(Number); if (p.length === 2) { ec = p[0]; ev = p[1]; } else ev = p[0]; }
  return { book: b, chapter: c, verse: v, endChapter: ec, endVerse: ev };
}
export function xrefLabel(x: XRef) {
  const base = `${short(x.book)} ${x.chapter}:${x.verse}`;
  if (x.endChapter !== x.chapter) return `${base}-${x.endChapter}:${x.endVerse}`;
  return x.endVerse !== x.verse ? `${base}-${x.endVerse}` : base;
}
export function xrefText(data: BibleData, x: XRef) {
  if (x.endChapter !== x.chapter) return data[x.book][x.chapter - 1][x.verse - 1] + ' …';
  const out: string[] = [];
  for (let v = x.verse; v <= Math.min(x.endVerse, x.verse + 3); v++) out.push(data[x.book][x.chapter - 1][v - 1]);
  return out.join(' ') + (x.endVerse > x.verse + 3 ? ' …' : '');
}

/* ---------- v1.3.8 📜 말씀 속으로 ----------
   주석 10가지 안팎 + 책 소개 + 앞뒤 본문 → 서버에서 작성(깊이 생각하는 AI) → 검사 · 품질 우선
   - 문장마다 근거 원문(서버가 글자 단위로 확인) → 화면에는 출처 이름, "원문"을 누르면 근거 영어 문장
   - 한 번 만든 것은 서버(D1)에 저장되어 모든 폰이 같이 씀 */
export interface IntoLine { ko: string; who: string[]; src: string[] }
export interface IntoQa { q: string; a: IntoLine[] }
export interface IntoDebate { issue: string; views: IntoLine[] }
export interface IntoMemo { id: string; who: string; quote: string }
export interface IntoCard { debates: IntoDebate[]; setting: IntoLine[]; whys: IntoQa[]; pictures: IntoLine[]; flow: IntoLine[]; qa: IntoQa[] }
export interface IntoAi { card: IntoCard; memo: IntoMemo[] }
const INTO_COMMS: Comm[] = [
  { id: 'john-calvin', name: '칼빈 주석', max: 4500, fb: { id: 'matthew-henry', name: '매튜 헨리 주석' } },
  { id: 'luther', name: '루터 주석', max: 4500 },
  { id: 'barnes', name: '반즈 노트', max: 4500, nt: true },
  { id: 'keil-delitzsch', name: '카일·델리취 주석', max: 4500, ot: true },
  { id: 'jamieson-fausset-brown', name: 'JFB 주석', max: 4000 },
  { id: 'john-gill', name: '존 길 주석', max: 4000 },
  { id: 'adam-clarke', name: '클라크 주석', max: 3500 },
  { id: 'burkitt', name: '버킷 주석', max: 3000, nt: true },
  { id: 'pnt', name: '피플스 신약 주석', max: 2000, nt: true },
  { id: 'geneva', name: '제네바 성경 주', max: 2000 },
];
const GOSPEL_COMMS: Comm[] = [
  { id: 'lightfoot', name: '라이트풋 주석', max: 4000 },
  { id: 'catena', name: '교부들의 해설 (카테나 아우레아)', max: 3000 },
];
/** 틴데일은 그 절 앞뒤의 노트를 모두 (단락 설명 · 배경이 앞 절 노트에 있는 경우가 많음) */
function tyndaleWindow(items: CItem[], a: number, b: number): string {
  const vs = items.filter(i => typeof i.number === 'number').sort((x, y) => x.number! - y.number!);
  let cover = -1;
  vs.forEach((it, i) => { if (it.number! <= a) cover = i; });
  const pick = vs.filter((it, i) => i === cover || (it.number! >= a - 12 && it.number! <= b + 3));
  return pick.map(itemText).join('\n\n').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, 6500);
}
export async function intoSources(book: number, chapter: number, verses: number[]): Promise<Source[]> {
  if (!navigator.onLine) return [];
  const v = [...verses].sort((x, y) => x - y);
  const list = [...INTO_COMMS, ...(book >= 39 && book <= 42 ? GOSPEL_COMMS : [])].filter(c => (!c.ot || book < 39) && (!c.nt || book >= 39));
  const tyn: Promise<Source | null> = fetchChapter('tyndale', book, chapter)
    .then(items => { const t = items ? tyndaleWindow(items, v[0], v[v.length - 1]) : ''; return t.length > 40 ? { who: '틴데일 스터디 노트', text: t } : null; })
    .catch(() => null);
  // 띄엄띄엄 있는 주석(라이트풋 · 제네바 등)은 멀리 떨어진 앞 절 해설을 가져오지 않게 (8절 이내만)
  const near = (items: CItem[]) => items.some(i => typeof i.number === 'number' && i.number <= v[v.length - 1] && i.number >= v[0] - 8);
  const rest = list.map(c => fetchComm(c, book, chapter, items => (near(items) ? excerpt(items, chapter, v, c.max) : '')).catch(() => null));
  const all = await Promise.all([tyn, ...rest]);
  return all.filter((x): x is Source => !!x);
}
function intoCtx(data: BibleData, book: number, chapter: number, v: number[]): string {
  const ch = data[book][chapter - 1];
  const lo = Math.max(1, v[0] - 12), hi = Math.min(ch.length, v[v.length - 1] + 4);
  let out = '';
  if (lo === 1 && chapter > 1) {   // 장 첫머리면 앞 장 끝 몇 절도
    const prev = data[book][chapter - 2];
    for (let i = Math.max(1, prev.length - 3); i <= prev.length; i++) out += `${chapter - 1}:${i} ${prev[i - 1]}\n`;
  }
  for (let i = lo; i <= hi; i++) out += `${chapter}:${i} ${ch[i - 1]}\n`;
  if (hi === ch.length && data[book][chapter]) out += `${chapter + 1}:1 ${data[book][chapter][0]}\n`;
  return out;
}
export const intoHas = (x?: IntoAi | null) => !!x && !!x.card && (x.card.setting?.length > 0 || x.card.whys?.length > 0);
/** v1.3.11 장을 펴면: 서버가 미리 만들어 둔 이 장의 말씀 속으로를 한꺼번에 받아 폰에 저장 → 절을 누르는 즉시 (인터넷 없어도) 열림 */
const intoChapAt = new Map<string, number>();
export function prefetchIntoChap(book: number, chapter: number, n: number) {
  const ck = `${book}.${chapter}`;
  if (!navigator.onLine || !n || Date.now() - (intoChapAt.get(ck) || 0) < 10 * 60e3) return;   // 같은 장은 10분에 한 번만
  intoChapAt.set(ck, Date.now());
  const need = Array.from({ length: n }, (_, i) => i + 1).filter(v => !intoHas(cacheGet<IntoAi>(NS.into, `${book}:${chapter}:${v}`)));
  if (!need.length) return;
  ask<{ cards?: Record<string, IntoAi> }>({ step: 'into-chap', q: 'x', ck: `c|${ck}`, b: book, c: chapter, n })
    .then(r => {
      for (const v of need) { const x = r.cards?.[v]; if (x && intoHas(x)) cacheSet(NS.into, `${book}:${chapter}:${v}`, { card: x.card, memo: x.memo || [] }); }
    })
    .catch(() => intoChapAt.delete(ck));
}
export async function askInto(data: BibleData, book: number, chapter: number, verses: number[], signal: AbortSignal, phase: (p: string) => void): Promise<IntoAi> {
  const v = [...verses].sort((a, b) => a - b);
  const label = passageLabel(book, chapter, v);
  const ck = `v|${book}.${chapter}.${v.join(',')}`;
  phase('찾는 중…');
  const g = await ask<Partial<IntoAi> & { miss?: boolean }>({ step: 'into-get', q: label, ck }, signal);
  if (g.card && intoHas(g as IntoAi)) return { card: g.card, memo: g.memo || [] };
  phase('주석 자료를 모으는 중… (1/3)');
  const [sources, intro] = await Promise.all([
    intoSources(book, chapter, v),
    bookIntroSrc(book).then(x => x.text.slice(0, 5000)).catch(() => ''),
  ]);
  if (signal.aborted) throw new Error('취소됨');
  if (sources.length < 2) throw new Error('주석 자료를 받지 못했습니다. 인터넷 연결을 확인하고 다시 시도해 주세요');
  const text = verseText(data, book, chapter, v), ctx = intoCtx(data, book, chapter, v);
  phase(`주석 ${sources.length}가지를 꼼꼼히 읽고 풀어 쓰는 중… (2/3) · 아직 미리 만들어 두지 않은 구절이라 20초쯤 걸려요`);
  const w = await ask<{ card: IntoCard; memo: IntoMemo[] }>({ step: 'into-w', q: label, text, ctx, intro, sources, ck }, signal);
  if (!intoHas(w)) throw new Error('이 구절을 풀어 줄 자료가 모자랍니다');
  phase('한 문장씩 근거를 확인하는 중… (3/3)');
  const c = await ask<IntoAi>({ step: 'into-c', q: label, memo: w.memo, card: w.card, ck }, signal);
  if (!intoHas(c)) throw new Error('풀이를 만들지 못했습니다. 잠시 뒤 다시 시도해 주세요');
  return { card: c.card, memo: c.memo || [] };
}


/* ---------- v2.1 📍 이 단락의 배경 ----------
   단락 = 개역개정 소제목(kheads)이 나누는 범위 · 말씀 이해(into)와 같은 길(근거 원문 확인 → 한 문장씩 검사 → 서버에 저장해 모든 폰이 같이 씀)
   지시문만 단락용 (이 단락이 놓인 자리 · 그때 사정 · 단락의 흐름) */
export interface ParaRange { v0: number; v1: number; title: string }
export function paraRange(data: BibleData, book: number, chapter: number, verse: number): ParaRange {
  const n = data[book]?.[chapter - 1]?.length || verse;
  const hs = getHeads(book, chapter).filter(h => h.v >= 1 && h.v <= n).sort((a, b) => a.v - b.v);
  if (!hs.length) {   // 소제목이 없는 장: 장 전체 (길면 그 절 앞뒤 20절쯤)
    if (n <= 30) return { v0: 1, v1: n, title: '' };
    const v0 = Math.max(1, Math.min(verse - 10, n - 20));
    return { v0, v1: Math.min(n, v0 + 20), title: '' };
  }
  let i = -1;
  hs.forEach((h, k) => { if (h.v <= verse) i = k; });
  if (i < 0) return { v0: 1, v1: hs[0].v - 1, title: '' };   // 장 첫머리가 앞 장 단락의 끝
  return { v0: hs[i].v, v1: i + 1 < hs.length ? hs[i + 1].v - 1 : n, title: hs[i].title };
}
export async function askPara(data: BibleData, book: number, chapter: number, r: ParaRange, signal: AbortSignal, phase: (p: string) => void): Promise<IntoAi> {
  const v: number[] = [];
  for (let x = r.v0; x <= r.v1; x++) v.push(x);
  const label = passageLabel(book, chapter, v) + (r.title ? ` (${r.title})` : '');
  const ck = `p|${book}.${chapter}.${r.v0}-${r.v1}`;
  phase('찾는 중…');
  const g = await ask<Partial<IntoAi> & { miss?: boolean }>({ step: 'into-get', q: label, ck }, signal);
  if (g.card && intoHas(g as IntoAi)) return { card: g.card, memo: g.memo || [] };
  phase('주석 자료를 모으는 중… (1/3)');
  const [sources, intro] = await Promise.all([
    intoSources(book, chapter, v),
    bookIntroSrc(book).then(x => x.text.slice(0, 5000)).catch(() => ''),
  ]);
  if (signal.aborted) throw new Error('취소됨');
  if (sources.length < 2) throw new Error('주석 자료를 받지 못했습니다. 인터넷 연결을 확인하고 다시 시도해 주세요');
  const ch = data[book][chapter - 1];
  const text = v.map(x => `${x} ${ch[x - 1]}`).join('\n');
  const ctx = intoCtx(data, book, chapter, [r.v0, r.v1]);
  phase(`주석 ${sources.length}가지에서 이 단락의 배경을 찾아 풀어 쓰는 중… (2/3) · 처음 여는 단락이라 30초쯤 걸려요`);
  const w = await ask<{ card: IntoCard; memo: IntoMemo[] }>({ step: 'into-w', kind: 'para', q: label, text, ctx, intro, sources, ck }, signal);
  if (!intoHas(w)) throw new Error('이 단락의 배경을 풀어 줄 자료가 모자랍니다');
  phase('한 문장씩 근거를 확인하는 중… (3/3)');
  const c = await ask<IntoAi>({ step: 'into-c', q: label, memo: w.memo, card: w.card, ck }, signal);
  if (!intoHas(c)) throw new Error('배경을 만들지 못했습니다. 잠시 뒤 다시 시도해 주세요');
  return { card: c.card, memo: c.memo || [] };
}

/* ---------- v2.1.17 💡 말씀 풀이 (미리 만든 카드 · 장 단위로 한 번에 받음 · 인터넷 없을 때는 저장해 둔 것) ---------- */
export interface MpSrc { n: string; q: string }
export interface MpLine { t: string; s?: MpSrc[] }
export interface MpPart { lit: string; easy: string; warn?: boolean; mean?: MpLine[] }
export interface MpCard { sum?: MpLine[]; parts: MpPart[]; bg?: MpLine[]; flow?: MpLine[]; deb?: { issue: string; views: MpLine[] }[]; m?: string; d?: string; n?: number[] }
const NS_MP = 'sk-ai-mp-v1';
const mpMem = new Map<string, { at: number; p: Promise<Record<number, MpCard>> }>();
export function mpCached(book: number, chapter: number): Record<number, MpCard> | undefined {
  return cacheGet<Record<number, MpCard>>(NS_MP, `${book}.${chapter}`);
}
export function getMp(book: number, chapter: number): Promise<Record<number, MpCard>> {
  const k = `${book}.${chapter}`;
  const hit = mpMem.get(k);
  if (hit && Date.now() - hit.at < 10 * 60 * 1000) return hit.p;
  const p = ask<{ v: Record<number, MpCard> }>({ step: 'mp-get', q: 'x', b: book, c: chapter })
    .then(r => { const v = r.v || {}; cacheSet(NS_MP, k, v, 400); return v; })
    .catch(() => { mpMem.delete(k); return mpCached(book, chapter) || {}; });
  mpMem.set(k, { at: Date.now(), p });
  return p;
}
