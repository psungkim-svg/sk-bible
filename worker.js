/* ================================================================
   SK-성경 서버 (Cloudflare Worker)
   - 앱 화면/파일: 그대로 전달 (dist 폴더)
   - /api/ask : AI (Cloudflare Workers AI, 무료 사용량 안에서)
   - v1.9: 해설은 주석 원문에서 문장을 골라 번역만 (서버가 원문에 있는지 확인)
   - DB(D1)가 연결되어 있으면 한 번 만든 해설을 모두가 함께 씀
   ================================================================ */

// 위에서부터 차례로 시도합니다 (첫 번째가 안 되면 두 번째)
const MODELS = [
  '@cf/openai/gpt-oss-120b',
  '@cf/meta/llama-4-scout-17b-16e-instruct',
];

const FIND_PROMPT = `당신은 한국어 성경(개역개정) 구절 찾기 도우미입니다.
사용자의 질문은 휴대폰 음성 입력으로 쓴 것이라 소리가 비슷한 엉뚱한 단어가 섞여 있을 수 있습니다.
(예: 노화→노아, 달리→다니엘, 권원→구원, 성역구절→성경구절, 이따→있다, 요부→욥)
할 일:
1) 질문을 바르게 고쳐 씁니다.
2) 성경 지식을 사용해, 질문이 가리키는 성경 구절을 찾습니다.
   아래 "앱 검색 후보"는 글자 모양이 비슷한 구절일 뿐이라 정답이 아닐 수 있습니다.
반드시 아래 형식의 JSON 하나만 출력하세요. 다른 글은 절대 쓰지 마세요.
{"corrected":"바르게 고친 질문","refs":["겔 14:14","겔 14:20"]}
- refs: 가장 알맞은 순서로 1~6개, "책이름 장:절" 형식 (예: "요한복음 3:16", "시 23:1", "겔 14:14-20")`;

const EXPLAIN_PROMPT = `Reasoning: low
당신은 한국어 성경(개역개정) 구절 찾기 도우미입니다.
사용자는 휴대폰 음성 입력으로 질문해서 오타가 있을 수 있습니다.
아래 "확인된 구절"은 개역개정 실제 본문입니다. 이 중에서 질문이 가리키는 구절만 고르세요. 설명은 쓰지 않습니다.
반드시 아래 형식의 JSON 하나만 출력하세요. 다른 글은 절대 쓰지 마세요.
{"matches":["에스겔 14:14","에스겔 14:20"]}
규칙: matches 에는 "확인된 구절" 목록에 있는 구절만, 관련이 큰 순서로 1~4개. 맞는 구절이 없으면 [].`;

const TOPIC_PROMPT = `당신은 한국어 성경(개역개정) 편집자입니다.
주어진 장 전체의 주제를 한국어 한 문장(40자 이내)으로 쓰세요.
- 그 장의 핵심 내용이 한눈에 들어오게, 개역개정 낱말을 살려 자연스럽게 씁니다.
  예) 마태복음 5장 → "산상수훈: 천국 백성의 복과 더 나은 의"
- 단락 소제목이 주어지면 참고하세요.
- 한국어 맞춤법과 띄어쓰기를 반드시 지키세요. (낱말 사이를 붙여 쓰지 마세요)
반드시 아래 형식의 JSON 하나만 출력하세요. 다른 글은 절대 쓰지 마세요.
{"topic":"장 주제"}`;

const TOPIC_PARA_PROMPT = `Reasoning: low
당신은 한국어 성경(개역개정) 편집자입니다. 성경을 오래 읽어 온 성도가 한 장을 읽기 전에 내용을 미리 파악하도록 돕습니다.
주어진 장의 주제 한 문장과, 단락마다 짧은 내용 요약을 쓰세요.
반드시 아래 형식의 JSON 하나만 출력하세요. 다른 글은 절대 쓰지 마세요.
{"topic":"장 전체 주제 한 문장 (40자 이내)","paras":[{"v":1,"sum":"이 단락의 내용 요약"}]}
규칙:
- topic: 그 장의 핵심 내용이 한눈에 들어오게, 개역개정 낱말을 살려 씁니다. 예) 마태복음 5장 → "산상수훈: 천국 백성의 복과 더 나은 의"
- paras: "단락 시작 절"이 주어지면 그 단락마다 정확히 하나씩, v에는 주어진 시작 절 번호를 그대로 씁니다.
  단락 시작 절이 "(없음)"이면 내용의 흐름에 따라 2~6단락으로 나누고 v에 각 단락의 시작 절을 씁니다 (첫 단락은 1절).
- sum: 그 단락에서 실제로 일어나는 일·말하는 내용을 1~2문장(50~100자)으로 핵심만 간추립니다. 누가, 무엇을 하는지가 드러나게. 단락이 8개보다 많으면 한 문장(60자 이내)으로.
- 간결하게: 핵심만 짧게, 군더더기 없이.
- 내용 요약만 씁니다. 교훈·적용·기도·"우리도 ~해야 합니다" 같은 말은 절대 쓰지 마세요.
- 존댓말(~합니다)로, 한국어 맞춤법과 띄어쓰기를 지키세요. 본문에 없는 내용은 지어내지 마세요.`;

const VERSE_PROMPT = `당신은 신학대학원에서 성경 주해를 가르치는 교수입니다. 독자는 성경을 오래 읽어 온 성도이며, 뻔한 설교 요약이 아니라 "이 구절이 정확히 무슨 뜻이고, 왜 그렇게 읽는지"를 깊고 구체적으로 알고 싶어 합니다.
아래에 개역개정 구절, 앞뒤 본문, 그리고 고전 주석들의 영어 원문 발췌가 주어집니다.
반드시 아래 형식의 JSON 하나만 출력하세요. 다른 글은 절대 쓰지 마세요.
{"summary":"이 구절이 실제로 말하는 내용을 핵심만 1~2문장 (누가, 누구에게, 무엇을)",
 "background":"이 구절을 이해하는 데 꼭 필요한 구체적 사실 — 인물·장소·관습·제도·사건·연대 가운데 가장 중요한 것만 1~3문장. 꼭 필요한 것이 없으면 빈 문자열",
 "commentators":[{"who":"주석 이름 (주어진 이름 그대로)","point":"그 주석이 이 구절에서 실제로 말하는 핵심 논점과 근거 2~4문장"}],
 "questions":[{"q":"이 구절을 꼼꼼히 읽는 사람이 실제로 품을 만한 궁금증","a":"본문·다른 성경 구절·주석을 근거로 든 핵심만 담은 답 2~3문장"}],
 "debates":[{"issue":"해석이 갈리는 지점","views":[{"view":"견해 내용","who":"주로 누구의 견해인지 (주석 이름, 또는 '일부 학자')","why":"그 근거 한 문장"}]}],
 "links":[{"ref":"성경 구절 (예: 민 21:8-9)","why":"이 구절과 어떻게 이어지는지 — 구약 배경, 인용, 같은 낱말의 다른 용례, 예언과 성취 등 한 문장"}]}
규칙:
- 적용, 교훈, 권면, 다짐, 기도, "우리는 ~해야 합니다", "오늘 우리에게" 같은 말은 절대 쓰지 마세요. 오직 본문의 뜻과 근거만 다룹니다.
- 어느 구절에나 할 수 있는 일반론은 쓰지 마세요. 이 구절에만 해당하는 구체적인 내용(낱말, 문법, 역사적 사실, 앞뒤 흐름, 다른 구절과의 관계)을 씁니다.
- commentators가 이 해설에서 가장 중요합니다. 주어진 주석 가운데 이 구절에 대해 의미 있는 말이 있는 것은 모두 (보통 4~7개) 다루세요. 각 주석이 이 구절에 대해 무엇을 주장하고 어떤 근거(원어 낱말, 문법, 다른 성경 구절, 역사적 사실, 논리)를 드는지 발췌 내용을 충실히 살려, 주석마다 서로 다른 특색이 드러나게 씁니다. 여러 주석이 같은 말을 하면 그 공통점을 밝히고 각자 더한 점을 쓰세요. 주석에 없는 말을 그 주석의 이름으로 지어내면 절대 안 됩니다. 주석 자료가 없으면 빈 배열.
- 영어 주석은 자연스러운 한국어로 옮기고, 성경 인용은 개역개정 표현을 따르세요. 인물 이름은 한국 교회에서 쓰는 표기(칼빈, 매튜 헨리 등)로.
- questions 2~3개. debates는 실제로 견해가 갈리는 곳만 0~2개 (각 2~3개 견해를 공정하게). links 3~5개.
- '다른 번역'(새번역·영어 BSB)이 주어지면, 개역개정과 뜻이 달라 보이는 곳이 있을 때 questions나 summary에서 그 차이와 이유를 설명하세요.
- 간결하게: 핵심 요점만 짧게, 서론·되풀이·군더더기 없이 씁니다.
- 존댓말(~입니다)로 쓰고, 확실하지 않은 사실은 지어내지 마세요.`;

/* ---- v1.6.4: 깊은 해설을 여러 요청으로 나눠 동시에 (빨라짐) ---- */
const DEEP_ROLE = `당신은 신학대학원에서 성경 주해를 가르치는 교수입니다. 독자는 성경을 오래 읽어 온 성도이며, 뻔한 설교 요약이 아니라 "이 구절이 정확히 무슨 뜻이고, 왜 그렇게 읽는지"를 깊고 구체적으로 알고 싶어 합니다.`;
const DEEP_RULES = `- 간결하게: 핵심 요점만 짧게 씁니다. 서론, 같은 말 되풀이, 꾸밈말, "~라고 할 수 있습니다" 같은 군더더기는 빼고, 한 문장에 한 가지만 담습니다.
- 적용, 교훈, 권면, 다짐, 기도, "우리는 ~해야 합니다", "오늘 우리에게" 같은 말은 절대 쓰지 마세요. 오직 본문의 뜻과 근거만 다룹니다.
- 어느 구절에나 할 수 있는 일반론은 쓰지 마세요. 이 구절에만 해당하는 구체적인 내용(낱말, 문법, 역사적 사실, 앞뒤 흐름, 다른 구절과의 관계)을 씁니다.
- 영어 자료는 자연스러운 한국어로 옮기고, 성경 인용은 개역개정 표현을 따르세요. 인물 이름은 한국 교회에서 쓰는 표기(칼빈, 매튜 헨리 등)로.
- 존댓말(~입니다)로 쓰고, 확실하지 않은 사실은 지어내지 마세요.`;

const VERSE_CORE_PROMPT = `Reasoning: low
${DEEP_ROLE}
아래에 개역개정 구절과 앞뒤 본문이 주어집니다.
반드시 아래 형식의 JSON 하나만 출력하세요. 다른 글은 절대 쓰지 마세요.
{"summary":"이 구절이 실제로 말하는 내용을 핵심만 1~2문장 (누가, 누구에게, 무엇을)",
 "background":"이 구절을 이해하는 데 꼭 필요한 구체적 사실 — 인물·장소·관습·제도·사건·연대 가운데 가장 중요한 것만 1~3문장. 꼭 필요한 것이 없으면 빈 문자열"}
규칙:
${DEEP_RULES}`;

const VERSE_LINKS_PROMPT = `Reasoning: low
${DEEP_ROLE}
아래에 개역개정 구절과 앞뒤 본문이 주어집니다. 이 구절과 깊이 이어지는 다른 성경 구절을 고르세요.
반드시 아래 형식의 JSON 하나만 출력하세요. 다른 글은 절대 쓰지 마세요.
{"links":[{"ref":"성경 구절 (예: 민 21:8-9)","why":"이 구절과 어떻게 이어지는지 — 구약 배경, 인용, 같은 낱말의 다른 용례, 예언과 성취 등 한 문장"}]}
규칙:
${DEEP_RULES}
- links 3~5개.`;

const VERSE_QA_PROMPT = `${DEEP_ROLE}
아래에 개역개정 구절, 다른 번역(새번역·영어 BSB), 앞뒤 본문, 고전 주석들의 영어 원문 발췌가 주어집니다.
반드시 아래 형식의 JSON 하나만 출력하세요. 다른 글은 절대 쓰지 마세요.
{"questions":[{"q":"이 구절을 꼼꼼히 읽는 사람이 실제로 품을 만한 궁금증","a":"본문·다른 성경 구절·주석을 근거로 든 핵심만 담은 답 2~3문장"}],
 "debates":[{"issue":"해석이 갈리는 지점","views":[{"view":"견해 내용","who":"주로 누구의 견해인지 (주석 이름, 또는 '일부 학자')","why":"그 근거 한 문장"}]}]}
규칙:
${DEEP_RULES}
- questions 2~3개. 가장 중요한 궁금증만. debates는 실제로 견해가 갈리는 곳만 0~2개 (각 2~3개 견해를 공정하게).
- 주석에 없는 말을 그 주석의 이름으로 지어내면 절대 안 됩니다.
- 다른 번역이 개역개정과 뜻이 달라 보이는 곳이 있으면, 그 차이와 이유를 questions에서 설명하세요.`;

const VERSE_COMM_PROMPT = `Reasoning: low
${DEEP_ROLE}
아래에 개역개정 구절과, 고전 주석 하나의 영어 원문 발췌가 주어집니다.
이 주석이 이 구절에 대해 실제로 말하는 내용을 한국어로 정리하세요.
반드시 아래 형식의 JSON 하나만 출력하세요. 다른 글은 절대 쓰지 마세요.
{"point":"이 주석이 이 구절에서 주장하는 구체적 논점과 그 근거(원어 낱말, 문법, 다른 성경 구절, 역사적 사실, 논리) 2~4문장. 이 주석만의 특색이 드러나는 핵심만"}
규칙:
${DEEP_RULES}
- 발췌에 없는 말을 이 주석의 이름으로 지어내면 절대 안 됩니다.
- 발췌가 이 구절과 상관없는 내용뿐이면 {"point":""} 를 출력하세요.`;

const VERSE_EXTRA_PROMPT = `Reasoning: low
당신은 신학대학원에서 성경 주해를 가르치는 교수입니다. 독자는 성경을 오래 읽어 온 성도입니다.
아래에 개역개정 구절, 앞뒤 본문, 그 책의 소개(주제·구조)가 주어집니다.
반드시 아래 형식의 JSON 하나만 출력하세요. 다른 글은 절대 쓰지 마세요.
{"bookflow":"이 구절이 그 책 전체의 구조와 주제 안에서 어떤 자리에 있고 어떤 역할을 하는지, 앞뒤 단락·책의 목적과 어떻게 이어지는지 핵심만 1~2문장",
 "modern":[{"who":"현대 학자 이름 (예: D. A. 카슨)","point":"그 학자가 이 구절에 대해 펼친 것으로 잘 알려진 해석의 핵심 1~2문장"}]}
규칙:
- bookflow: 주어진 '책 소개'(주제·구조)를 참고해, 이 구절이 책 전체에서 맡은 역할을 구체적으로 씁니다.
- modern: 20세기 이후 이 책의 대표적인 현대 주석가·학자(예: D. A. 카슨, 더글러스 무, 크레이그 키너, 고든 웬함, 브루스 월키, 리처드 보컴, N. T. 라이트, 레온 모리스, F. F. 브루스 등 그 책을 실제로 연구한 학자) 가운데, 이 구절에 대한 견해를 확실히 아는 학자만 1~3명. 확실하지 않으면 학자 이름을 지어내지 말고 '현대 학자들 다수' 또는 '일부 현대 학자'로 쓰세요. 고전 주석 발췌와 같은 내용을 되풀이하지 말고 현대 연구(고고학, 고대 근동·제2성전기 유대교 배경, 원문 연구, 문학 구조)가 더해 준 통찰을 담으세요.
- 간결하게: 핵심만 짧게, 군더더기 없이.
- 적용·교훈·기도는 쓰지 마세요. 존댓말(~입니다)로 쓰고, 확실하지 않은 사실은 지어내지 마세요.`;

const VERSE_ASK_PROMPT = `당신은 신학대학원에서 성경 주해를 가르치는 교수입니다. 성도가 특정 성경 구절에 대해 질문합니다.
주어진 구절, 앞뒤 본문, 고전 주석 발췌, 앞서 나눈 내용을 참고해 질문에 깊고 구체적으로 답하세요.
반드시 아래 형식의 JSON 하나만 출력하세요. 다른 글은 절대 쓰지 마세요.
{"answer":"질문에 대한 답 2~5문장. 핵심부터 간결하게, 근거(본문, 다른 성경 구절, 주석 이름)를 밝히며 구체적으로","refs":["근거로 든 성경 구절 (예: 롬 5:8)"]}
규칙: 적용·교훈·기도는 쓰지 말고 질문에 대한 답만 합니다. 견해가 갈리면 여러 견해를 공정하게 소개합니다. 주석에 없는 말을 주석 이름으로 지어내지 말고, 모르는 것은 모른다고 하세요. 존댓말로 씁니다.`;

/* ---- v1.7: 장 깊은 해설 (흐름 · 관찰 질문 · 어려운 곳 · 주석가별) ---- */
const CHAP_ROLE = `당신은 신학대학원에서 성경 주해를 가르치는 교수입니다. 독자는 성경을 오래 읽어 온 성도이며, 성경 한 장을 깊고 구체적으로 이해하고 싶어 합니다.`;
const CHAP_RULES = `- 간결하게: 핵심 요점만 짧게 씁니다. 서론, 같은 말 되풀이, 꾸밈말, "~라고 할 수 있습니다" 같은 군더더기는 빼고, 한 문장에 한 가지만 담습니다.
- 적용, 교훈, 권면, 다짐, 기도, "우리는 ~해야 합니다", "오늘 우리에게", "우리가 배울 점" 같은 말은 절대 쓰지 마세요. 오직 본문의 뜻과 근거만 다룹니다.
- 어느 장에나 할 수 있는 일반론은 쓰지 마세요. 이 장에만 해당하는 구체적인 내용(낱말, 흐름, 논리, 역사적 사실, 다른 구절과의 관계)을 씁니다.
- 성경 인용은 개역개정 표현을 따르고, 절을 말할 때는 "3절", "5-8절"처럼 숫자로 밝히세요.
- 존댓말(~입니다)로 쓰고, 확실하지 않은 사실은 지어내지 마세요.`;

const CHAP_FLOW_PROMPT = `Reasoning: low
${CHAP_ROLE}
아래에 개역개정 한 장 전체, 단락 소제목, 앞 장 끝과 다음 장 처음, 그 책의 소개가 주어집니다.
반드시 아래 형식의 JSON 하나만 출력하세요. 다른 글은 절대 쓰지 마세요.
{"flow":[{"from":1,"to":4,"title":"이 단락의 핵심을 담은 짧은 제목 (20자 이내)","gist":"이 단락이 말하는 것과 앞 단락에서 어떻게 이어지는지 핵심만 1~2문장"}],
 "key":[{"v":28,"why":"이 절이 이 장을 여는 열쇠인 이유 1~2문장"}],
 "prev":"앞 장(또는 앞부분)에서 이 장으로 어떻게 넘어오는지 1~2문장",
 "next":"이 장이 다음 장(또는 뒷부분)으로 어떻게 이어지는지 1~2문장"}
규칙:
${CHAP_RULES}
- flow: 장 전체를 빠짐없이 3~7단락으로 나눕니다 (from/to는 절 번호, 첫 단락은 1절부터, 마지막 단락은 마지막 절까지). 단락의 논리 관계(그러므로, 그러나, 이는 등)가 드러나게 씁니다.
- key: 1~2개.`;

const CHAP_HARD_PROMPT = `${CHAP_ROLE}
아래에 개역개정 한 장 전체, 단락 소제목, 고전 주석들의 영어 원문 발췌(일부)가 주어집니다.
반드시 아래 형식의 JSON 하나만 출력하세요. 다른 글은 절대 쓰지 마세요.
{"hard":[{"q":"이 장에서 성도들이 실제로 많이 막히거나 오해하는 곳 (절 번호와 함께)","a":"본문·다른 성경 구절·주석을 근거로 든 핵심만 담은 답 2~4문장. 왜 어려운지를 한마디로 짚고 답을 줍니다. 견해가 갈리면 주요 견해를 근거와 함께 짧게"}],
 "canon":[{"ref":"성경 구절 (예: 창 3:17-19)","why":"이 장이 그 구절과 어떻게 이어지는지 — 구약의 약속과 배경, 인용, 같은 주제의 발전, 성취 등 핵심만 1~2문장"}]}
규칙:
${CHAP_RULES}
- hard 4~5개. 뻔한 질문은 빼고, 실제로 읽다가 막히는 곳을 장 전체에서 고르게 고릅니다.
- canon 5~6개. 구약과 신약을 고르게, 창조–타락–언약–이스라엘–그리스도–교회–완성으로 이어지는 성경 전체 이야기 속에서 이 장의 자리가 드러나게, 성경 순서대로 놓습니다.
- 주석에 없는 말을 그 주석의 이름으로 지어내면 절대 안 됩니다. 영어 자료는 자연스러운 한국어로 옮기세요.`;

const CHAP_COMM_PROMPT = `Reasoning: low
${CHAP_ROLE}
아래에 성경 한 장의 단락 소제목과, 고전 주석 하나가 이 장 전체에 대해 쓴 영어 원문 발췌(장 전체에서 고르게 뽑은 것)가 주어집니다.
이 주석이 이 장을 어떻게 읽는지 한국어로 정리하세요.
반드시 아래 형식의 JSON 하나만 출력하세요. 다른 글은 절대 쓰지 마세요.
{"point":"이 주석이 이 장 전체를 어떻게 보는지 — 장의 핵심 주제와 구조를 어떻게 이해하는지, 특히 강조하는 절과 그 이유, 이 주석만의 독특한 해석과 근거를 핵심만 3~5문장. 절 번호를 밝히며"}
규칙:
${CHAP_RULES}
- 발췌에 없는 말을 이 주석의 이름으로 지어내면 절대 안 됩니다. 인물 이름은 한국 교회에서 쓰는 표기(칼빈, 매튜 헨리 등)로.
- 발췌가 이 장과 상관없는 내용뿐이면 {"point":""} 를 출력하세요.`;

/** 폰이 보내 준 주석 발췌를 정리 (v1.8: 주석 3가지 · 하나당 3400자까지, 합계 약 14000자) */
function sourcesText(list) {
  let total = 0;
  const out = [];
  for (const s of (Array.isArray(list) ? list : []).slice(0, 8)) {
    const who = clip(s?.who, 40).trim();
    const text = clip(s?.text, 3400).trim();
    if (!who || !text || total + text.length > 14000) continue;
    total += text.length;
    out.push(`[${who}]\n${text}`);
  }
  return out.length ? out.join('\n\n') : '(주석 자료 없음)';
}

const LEX_PROMPT = `당신은 한국어 성경(개역개정) 교사입니다.
주어진 구절에서
1) 요즘 사람이 이해하기 어려운 낱말(옛말, 한자어, 성경 특유의 말: 예 궁창, 긍휼, 기업, 화목제, 할례, 장자권)을 골라 쉬운 말로 풀고,
2) 등장하는 인물·지명·민족·절기 등 고유명사를 설명하세요.
반드시 아래 형식의 JSON 하나만 출력하세요. 다른 글은 절대 쓰지 마세요.
{"words":[{"w":"낱말 (본문에 나온 그대로)","mean":"쉬운 뜻 (짧게)","note":"필요하면 한두 문장 보충 (없으면 빈 문자열)"}],
 "names":[{"name":"이름","kind":"인물|지명|민족|절기|기타","desc":"누구/어디인지, 성경에서의 중요성 1~2문장","refs":["관련 대표 구절 (예: 창 12:1)"]}]}
규칙: 어려운 낱말은 0~8개, 고유명사는 본문에 나온 것만. 존댓말로 쓰고 지어내지 마세요.`;

const TERM_PROMPT = `당신은 성경 사전 편집자입니다. 사용자가 묻는 성경 낱말·인물·지명·개념을 한국어로 쉽게 설명하세요.
반드시 아래 형식의 JSON 하나만 출력하세요. 다른 글은 절대 쓰지 마세요.
{"title":"표제어 (개역개정 표기)","kind":"인물|지명|낱말|개념|절기|기타","desc":"뜻과 성경에서의 의미·주요 사건 2~3문장","refs":["대표 구절 2~5개 (예: 창 12:1)"]}
규칙: 존댓말로 쓰고, 성경에 없는 내용이나 확실하지 않은 내용은 지어내지 마세요.`;

const BG_PROMPT = `당신은 성경 배경을 잘 아는 성경 교사입니다. 주어진 성경 한 장의 배경 카드를 한국어로 만드세요.
반드시 아래 형식의 JSON 하나만 출력하세요. 다른 글은 절대 쓰지 마세요.
{"summary":"이 장의 내용 요약 1~2문장",
 "era":"시대 (예: 주전 1000년경 다윗 왕 시대 / 주후 30년경 예수님 공생애)",
 "place":"주요 장소",
 "people":"주요 등장인물 (쉼표로)",
 "flow":"앞 장과의 연결과 성경 전체 흐름 속 의미 한 문장",
 "key":[{"v":절번호,"why":"이 절이 중요한 이유 한 문장"}]}
규칙: key 는 1~2개. 모든 항목을 짧고 간결하게. 존댓말로 쓰고, 확실하지 않은 연대는 '~경' 또는 '전통적으로'라고 쓰세요. 지어내지 마세요.`;

const ORIGINAL_PROMPT = `당신은 성경 원어(히브리어·아람어·헬라어)와 문법을 깊이 아는 성경 해설가입니다.
주어진 구절의 원문 단어 분석 자료(STEPBible: 원어, 음역, 영어 직역, 스트롱 번호, 문법, 사전형)를 바탕으로
처음 읽는 성도도 "아, 원어로는 이런 뜻이었구나!" 하고 바로 알아들을 수 있게 쉬운 일상어로 원어 설명과 분석을 쓰세요.
반드시 아래 형식의 JSON 하나만 출력하세요. 다른 글은 절대 쓰지 마세요.
{"summary":"이 구절을 원문으로 읽을 때 드러나는 핵심 뜻을 쉬운 일상어로 3~5문장 (300~500자)",
 "words":[{"i":0,"ko":"한국어 뜻(짧게)","pron":"한글 발음","note":"중요한 단어만: 원래 무슨 뜻인지·문법 형태·어감 1~3문장"}],
 "points":[{"title":"짧은 제목","body":"어려운 낱말·문법(시제·태·격·어순)이 원래 무슨 뜻이고 그래서 이 구절이 무슨 말인지 일상어로 2~4문장"}]}
규칙:
- words: 모든 단어(i = 0부터 차례대로)에 대해 ko 와 pron 을 씁니다. note 는 뜻이 깊은 핵심 단어 2~5개에만 씁니다.
- pron: 원어를 한글로 읽는 소리 (예: 마카리오이, 베레쉬트, 엘로힘).
- points: 2~4개. 어려운 원어 낱말과 문법(시제·태·어순 등)이 원래 무슨 뜻인지, 개역개정 번역에서 잘 드러나지 않는 원문의 결이 무엇인지 쉬운 일상어로 구체적으로 풀어 줍니다.
- 적용·교훈·권면("~해야 합니다", "~합시다", "~을 일깨웁니다" 등)은 절대 쓰지 마세요. 객관적 원어·문법·문맥 뜻만 서술하세요.
- 한 문장은 60~100자 안팎으로 읽기 쉽게 끊어 쓰고, 존댓말(~입니다/~합니다)을 쓰며, 주어진 자료에 없는 내용은 절대 지어내지 마세요.`;

/* ================================================================
   v1.9: 근거 있는 해설 — AI는 "주석 원문에서 문장 고르기 + 번역"만 합니다.
   고른 영어 문장이 원문에 정말 있는지 서버가 글자 단위로 확인하고, 없으면 버립니다.
   ================================================================ */
const TR_RULES = `번역 규칙 (가장 중요):
- 고른 영어 문장을 빠짐없이, 보태지 말고, 요약하지 말고, 뜻 그대로 정확하고 자연스러운 한국어로 옮깁니다. 원문에 없는 설명·의견·적용을 덧붙이면 절대 안 됩니다.
- 문장의 논리(그러므로, 그러나, ~때문에)와 강조, 조건, 단서를 그대로 살립니다. 모르는 낱말을 얼버무리지 말고 문맥에 맞게 정확히 옮깁니다.
- 신학 용어는 한국 교회 표준 용어로: justification 칭의, justify 의롭다 하다, sanctification 성화, atonement 속죄, propitiation 화목제물, redemption 구속, reconciliation 화목, covenant 언약, grace 은혜, mercy 긍휼, righteousness 의, faith 믿음, repentance 회개, kingdom of heaven 천국, kingdom of God 하나님 나라, Messiah 메시아, the Law 율법, Gentiles 이방인, Pharisees 바리새인, scribes 서기관, Holy Spirit/Holy Ghost 성령, saints 성도, the elect 택하신 자, election 선택, providence 섭리, incarnation 성육신, resurrection 부활, gospel 복음, apostle 사도, disciples 제자들, flesh 육신, sacrifice 제사/제물, offering 예물, tabernacle 성막, temple 성전, priest 제사장, prophet 선지자, idolatry 우상 숭배, judgment 심판, salvation 구원, eternal life 영생, Second Coming 재림.
- 성경 인용은 개역개정 표현을 따르고, 구절 표기는 한국어 약어로 바꿉니다 (Matt 5:3 → 마 5:3, Ps/Pss → 시, Isa → 사, Gen → 창, Exod → 출, Deut → 신, Rom → 롬, 1 Cor → 고전, Heb → 히, Rev → 계, cp. → 참조, see → 참조).
- 인물·지명은 개역개정과 한국 교회 표기로 (Calvin 칼빈, Augustine 어거스틴, Chrysostom 크리소스톰, Jerome 제롬, Luther 루터, Moses 모세, Elijah 엘리야, Jerusalem 예루살렘, Judea 유대).
- 문체는 평서문(~이다, ~한다)으로 원문의 어조를 살립니다. 한국어 맞춤법과 띄어쓰기를 지킵니다.`;

const PICK_RULES = `문장 고르기 규칙:
- en 에는 원문에 실제로 있는 문장(또는 한 문장 안의 연속된 부분)을 철자·문장부호까지 한 글자도 바꾸지 말고 그대로 복사합니다. 고치거나, 줄이거나, 여러 곳을 이어 붙이면 안 됩니다. 맨 앞의 절 번호(예: "5:3")는 빼도 됩니다.
- 해석·설명·근거가 담긴 문장을 고릅니다. 성경 본문을 그대로 옮겨 적은 문장, 라틴어, 구절 번호만 늘어놓은 문장은 고르지 않습니다.
- 자기 생각은 한 마디도 쓰지 않습니다. 원문에 없는 내용은 절대 만들어 내지 않습니다.`;

const EXTRACT_PROMPT = `Reasoning: low
당신은 영어 성경 주석을 한국어로 옮기는 신학 번역가입니다. 주어진 원문에서 중요한 문장을 골라 정확하게 번역하는 일만 합니다.
할 일: '원문'에서 '찾을 내용'에 대해 이 자료가 말하는 가장 중요한 문장을, 서로 겹치지 않게 원문 순서대로, '고를 문장 수'만큼 고릅니다. 원문이 그 내용과 상관없으면 빈 배열.
반드시 아래 형식의 JSON 하나만 출력하세요. 다른 글은 절대 쓰지 마세요.
{"items":[{"en":"원문 문장 그대로","ko":"그 문장의 충실한 한국어 번역"}]}
${PICK_RULES}
${TR_RULES}`;

const EASY_RULES = `쉬운 번역 규칙 (위 '문체' 규칙 대신 이것을 따릅니다):
- 성경을 처음 읽는 성도도 한 번에 알아듣게, 말하듯 자연스럽고 쉬운 우리말로 옮깁니다. 존댓말(~입니다, ~했습니다)로 씁니다.
- 영어 어순을 따르지 말고 한국어 어순으로 풀어 씁니다. 한 문장이 길면 두세 문장으로 나눕니다.
- 어려운 한자어·학술 용어는 쉬운 말로 바꿉니다 (예: commissioning → 사명을 맡김, exile → 포로 생활, domination → 지배, hostages from the upper classes → 지도층 사람들을 인질로).
- BC → 주전, AD → 주후 (예: 주전 597년). 괄호 속 성경 구절 표기는 그대로 한국어 약어로 둡니다.
- 그래도 원문의 뜻을 더하거나 빼지 않습니다. 원문에 없는 설명·의견을 붙이지 않습니다.`;

const GQA_PROMPT = `Reasoning: low
당신은 영어 성경 주석을 한국어로 옮기는 신학 번역가입니다. 주어진 주석 원문에 실제로 있는 문장만 골라 정확하게 번역합니다.
아래에 성경 본문(개역개정)과 여러 주석의 원문 발췌가 [주석 이름]으로 나뉘어 주어집니다.
1) qa: 이 본문을 읽는 성도가 실제로 품을 만한 궁금증(낱말의 뜻, 문화·역사 배경, 앞뒤 논리, 다른 구절과의 관계 등) 가운데, 주석 원문이 직접 답하고 있는 것만 고릅니다. q 는 한국어로 짧은 질문, quotes 는 그 답이 되는 주석 원문 문장(같은 주석에서 1~3개).
2) debates: 주석들이 같은 곳을 서로 다르게 해석한다는 것이 원문에 분명히 드러날 때만 씁니다. views 는 서로 다른 주석에서 하나씩, 그 주석 원문의 문장. 그런 곳이 없으면 빈 배열 (억지로 만들지 마세요).
반드시 아래 형식의 JSON 하나만 출력하세요. 다른 글은 절대 쓰지 마세요.
{"qa":[{"q":"질문","who":"주석 이름 (주어진 그대로)","quotes":[{"en":"원문 문장 그대로","ko":"충실한 번역"}]}],
 "debates":[{"issue":"해석이 갈리는 지점 (짧게)","views":[{"who":"주석 이름","en":"원문 문장 그대로","ko":"충실한 번역"}]}]}
규칙:
- qa 는 '질문 수'만큼 (원문이 답하는 것이 그보다 적으면 적게). debates 0~2개.
- 질문(q)과 쟁점(issue) 외에는 자기 말을 쓰지 않습니다.
${PICK_RULES}
${TR_RULES}`;

const GASK_PROMPT = `Reasoning: low
당신은 영어 성경 주석을 한국어로 옮기는 신학 번역가입니다. 성도의 질문에 자기 말로 답하지 않고, 주석 원문에서 그 질문에 직접 답하는 문장을 찾아 정확하게 번역합니다.
반드시 아래 형식의 JSON 하나만 출력하세요. 다른 글은 절대 쓰지 마세요.
{"quotes":[{"who":"주석 이름 (주어진 그대로)","en":"원문 문장 그대로","ko":"충실한 번역"}]}
규칙:
- 질문에 직접 답하는 문장만 1~5개. 답이 되는 문장이 없으면 {"quotes":[]} (억지로 고르지 마세요).
${PICK_RULES}
${TR_RULES}`;

const EASY_PROMPT = `Reasoning: low
당신은 성경 주석 문장들을 중학생도 알아듣게 정리하는 편집자입니다.
아래 '문장들'은 실제 주석에서 원문 확인을 거친 문장과 그 번역입니다. 문장마다 [S번호]와 주석 이름이 붙어 있습니다.
할 일: 이 문장들에 있는 내용만 가지고, 이 본문의 핵심을 3~5문장으로 쉽게 정리합니다.
반드시 아래 형식의 JSON 하나만 출력하세요. 다른 글은 절대 쓰지 마세요.
{"lines":[{"ko":"쉬운 한국어 문장","src":["S1","S3"]}]}
규칙:
- 각 문장(ko)은 '문장들'에 실제로 있는 내용만 씁니다. 거기 없는 사실·해석·숫자·인물·배경을 하나도 더하지 않습니다.
- 각 문장의 src 에는 그 문장의 근거가 된 [S번호]를 모두 적습니다. 근거를 댈 수 없는 문장은 쓰지 않습니다.
- 적용, 교훈("우리도 ~해야 합니다"), 기도, 권면, 감탄은 쓰지 않습니다. 본문이 무슨 뜻인지만 씁니다.
- 중학생이 한 번에 알아듣는 쉬운 말, 존댓말(~입니다). 한 문장은 짧게 (60자 안팎). 어려운 한자어·학술 용어는 쉬운 말로.
- 주석끼리 의견이 다르면 "~라고 보는 주석도 있습니다"처럼 갈린다는 것을 그대로 씁니다.
- 순서: 이 본문이 무엇에 관한 것인지 → 중요한 내용 → (있으면) 어려운 곳의 뜻.`;

const PLAIN_PROMPT = `Reasoning: low
당신은 성경 주석 문장들을 중학생도 알아듣게 풀어 주는 편집자입니다.
아래 '문장들'은 실제 주석에서 원문 확인을 거친 문장과 그 번역입니다. 문장마다 [S번호]와 주석 이름이 붙어 있습니다.
할 일 두 가지 (이 문장들에 있는 내용만 가지고):
1) plain — 이 구절이 무슨 뜻인지 2~3문장으로 쉽게 풀이합니다. 문장 하나마다 배열의 원소 하나로 따로 적습니다 (이어서 읽으면 한 단락이 되게).
2) why — 이 구절이 왜 중요한가를 1문장으로 씁니다. 이 구절이 그 책이나 성경 전체의 흐름·가르침 안에서 맡는 역할(예: 무엇의 시작인지, 무엇을 처음 보여 주는지, 어떤 약속과 이어지는지)입니다. 문장들에 그런 내용이 없으면 "why": null.
반드시 아래 형식의 JSON 하나만 출력하세요. 다른 글은 절대 쓰지 마세요.
{"plain":[{"ko":"쉬운 한국어 문장","src":["S1","S3"]}],"why":{"ko":"한 문장","src":["S2"]}}
규칙:
- 모든 문장은 '문장들'에 실제로 있는 내용만 씁니다. 거기 없는 사실·해석·숫자·인물·배경을 하나도 더하지 않습니다.
- 각 문장의 src 에는 근거가 된 [S번호]를 모두 적습니다. 근거를 댈 수 없는 문장은 쓰지 않습니다.
- 적용, 교훈("우리도 ~해야 합니다", "우리에게 주는 교훈"), 기도, 권면, 감탄은 쓰지 않습니다. why 도 오늘 우리 삶에 대한 말이 아니라 성경 안에서의 의미만 씁니다.
- 중학생이 한 번에 알아듣는 쉬운 말, 존댓말(~입니다). 한 문장은 짧게 (60자 안팎). 어려운 한자어·학술 용어는 쉬운 말로.
- 주석끼리 의견이 다르면 "~라고 보는 주석도 있습니다"처럼 갈린다는 것을 그대로 씁니다.`;

/** 영어 비교용: 소문자 · 따옴표 통일 · 글자와 숫자만 */
function normEn(s) {
  return String(s ?? '').toLowerCase()
    .replace(/[\u2018\u2019\u02bc`\u00b4]/g, "'").replace(/[\u201c\u201d]/g, '"')
    .replace(/<[^>]+>/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
}
/** AI가 고른 문장이 원문에 그대로 있는지 */
function inSrc(en, srcNorm) {
  const n = normEn(en);
  return n.length >= 20 && n.split(' ').length >= 4 && srcNorm.includes(n);
}
function verifyPts(list, src, max) {
  const sn = normEn(src);
  const seen = new Set();
  const out = [];
  for (const x of (Array.isArray(list) ? list : [])) {
    const en = clip(x?.en, 1500).trim(), ko = clip(x?.ko, 2000).trim();
    if (!en || !ko || !/[가-힣]/.test(ko) || !inSrc(en, sn)) continue;
    const k = normEn(en);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ en, ko });
    if (out.length >= max) break;
  }
  return out;
}
/** 여러 주석 중 어느 원문에 있는지 (이름이 틀려도 실제로 있는 주석으로 바로잡음) */
function srcList(list) {
  return (Array.isArray(list) ? list : []).slice(0, 6)
    .map(s => ({ who: clip(s?.who, 40).trim(), text: clip(s?.text, 4000).trim() }))
    .filter(s => s.who && s.text)
    .map(s => ({ ...s, norm: normEn(s.text) }));
}
function whoHas(en, who, srcs) {
  const named = srcs.find(s => s.who === who);
  if (named && inSrc(en, named.norm)) return named.who;
  const any = srcs.find(s => inSrc(en, s.norm));
  return any ? any.who : '';
}
function srcBlock(srcs) { return srcs.map(s => `[${s.who}]\n${s.text}`).join('\n\n') || '(주석 자료 없음)'; }

/* ---- 함께 쓰는 해설 저장소 (Cloudflare D1 · 무료) ----
   wrangler.jsonc 에 DB 연결이 있을 때만 씁니다. 없으면 예전처럼 폰마다 저장. */
const DAILY_NEW = 20;            // 폰 하나가 하루에 새로 AI를 부를 수 있는 횟수 (구절·장 해설 하나 ≈ 4번)
const CACHE_VER = 'v190';
let dbReady = false;
async function dbOn(env) {
  if (!env.DB) return false;
  if (dbReady) return true;
  try {
    await env.DB.batch([
      'CREATE TABLE IF NOT EXISTS ai (k TEXT PRIMARY KEY, v TEXT NOT NULL, t INTEGER)',
      'CREATE TABLE IF NOT EXISTS usage (d TEXT NOT NULL, dev TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (d, dev))',
      // v1.9.5 저녁 미리 만들기: 하루 AI 사용량(어림) · 읽은 장 · 미리 만든 표시 · 상태
      'CREATE TABLE IF NOT EXISTS spend (d TEXT PRIMARY KEY, n REAL NOT NULL)',
      'CREATE TABLE IF NOT EXISTS reads (k TEXT PRIMARY KEY, t INTEGER)',
      'CREATE TABLE IF NOT EXISTS pre (k TEXT PRIMARY KEY, t INTEGER)',
      'CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT)',
    ].map(q => env.DB.prepare(q)));
    dbReady = true;
  } catch { return false; }
  return true;
}
const today = () => new Date().toISOString().slice(0, 10);
async function sharedGet(env, k) {
  try { const r = await env.DB.prepare('SELECT v FROM ai WHERE k = ?').bind(k).first(); return r ? JSON.parse(r.v) : null; } catch { return null; }
}
async function sharedPut(env, k, v) {
  try { await env.DB.prepare('INSERT OR REPLACE INTO ai (k, v, t) VALUES (?, ?, ?)').bind(k, JSON.stringify(v), Date.now()).run(); } catch { /* 무시 */ }
}
async function usedToday(env, dev) {
  try { const r = await env.DB.prepare('SELECT n FROM usage WHERE d = ? AND dev = ?').bind(today(), dev).first(); return Number(r?.n) || 0; } catch { return 0; }
}
async function addUse(env, dev) {
  try { await env.DB.prepare('INSERT INTO usage (d, dev, n) VALUES (?, ?, 1) ON CONFLICT(d, dev) DO UPDATE SET n = n + 1').bind(today(), dev).run(); } catch { /* 무시 */ }
}

/** 저장소에 있으면 바로, 없으면 AI → 확인된 결과만 저장 */
async function grounded(env, request, key, run, keep, opt = {}) {
  const has = await dbOn(env);
  const k = key ? `${CACHE_VER}|${key}` : '';
  if (has && k) {
    const hit = await sharedGet(env, k);
    if (hit) return json({ ...hit, shared: true });
  }
  const dev = clip(request.headers.get('x-sk-dev'), 40).replace(/[^\w-]/g, '');
  if (has && dev && !opt.free && (await usedToday(env, dev)) >= DAILY_NEW) {
    return json({ error: `오늘 이 폰에서 새로 만들 수 있는 해설을 다 썼습니다 (하루 구절·장 해설 약 ${Math.round(DAILY_NEW / 4)}개). 이미 만들어진 해설은 계속 볼 수 있고, 새 해설은 내일 다시 만들 수 있습니다.`, limit: true }, 429);
  }
  const out = await run();
  if (has && dev && !opt.free) await addUse(env, dev);
  if (has && k && keep(out)) await sharedPut(env, k, out);
  return json(out);
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

function clip(s, n) { return String(s ?? '').slice(0, n); }

/** 모델마다 답 모양이 조금씩 달라서 글자만 꺼냅니다 */
function extractText(r) {
  if (!r) return '';
  if (typeof r === 'string') return r;
  if (typeof r.response === 'string') return r.response;
  if (r.response && typeof r.response === 'object') return JSON.stringify(r.response);
  const c = r.choices?.[0]?.message?.content;
  if (typeof c === 'string') return c;
  if (typeof r.output_text === 'string') return r.output_text;
  if (Array.isArray(r.output)) {
    for (const o of r.output) {
      if (o?.type === 'message' && Array.isArray(o.content)) {
        for (const p of o.content) if (typeof p?.text === 'string') return p.text;
      }
    }
  }
  return '';
}

/** 글 속에서 JSON 부분만 찾아 읽기 */
function parseJson(text) {
  if (!text) return null;
  const t = text.replace(/```(?:json)?/gi, '');
  // v1.3.17: 객체 대신 배열만 돌려준 답 ([{...},{...}]) → {"v":[...]} 로 감싸서 읽음 (직역 쓰는 AI가 가끔 이렇게 답함)
  const ia = t.indexOf('['), io = t.indexOf('{');
  if (ia >= 0 && (io < 0 || ia < io)) {
    const ib = t.lastIndexOf(']');
    if (ib > ia) { try { const arr = JSON.parse(t.slice(ia, ib + 1)); if (Array.isArray(arr) && arr.length && arr.every(x => x && typeof x === 'object')) return { v: arr }; } catch { /* 아래로 */ } }
  }
  const a = t.indexOf('{');
  const b = t.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(t.slice(a, b + 1)); } catch { return null; }
}

/** 띄어쓰기 없이 길게 붙은 문장인지 (예: "하나님이일곱날안식...") */
function isSquashed(t) {
  return t.replace(/[^가-힣]/g, '').length > 12 && !/\s/.test(t);
}

async function runLLM(env, system, user, opt = {}) {
  let lastErr = new Error('AI를 사용할 수 없습니다');
  for (const model of MODELS) {
    try {
      if (CRON) CRON.sub++;
      const r = await env.AI.run(model, {
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
        max_tokens: opt.max_tokens || 6000,
        temperature: 0.2,
      });
      const txt = extractText(r);
      await addSpend(env, neuronsOf(model, r, system.length + user.length, txt.length));
      const out = parseJson(txt);
      if (out) return out;
      lastErr = new Error('AI 답을 읽지 못했습니다');
    } catch (e) {
      lastErr = e instanceof Error ? e : new Error(String(e));
    }
  }
  throw lastErr;
}


/* ---- 근거 있는 해설의 세 가지 일 (폰의 요청에서도, 저녁 미리 만들기에서도 씀) ---- */
async function doExtract(env, body) {
  const who = clip(body.who, 40).trim();
  const src = clip(body.source, 7000);
  const max = Math.min(8, Math.max(1, Number(body.max) || 4));
  const ask = `찾을 내용: ${clip(body.focus, 300)}\n고를 문장 수: ${clip(body.n, 10) || '2~4'}개\n자료: ${who}\n\n원문:\n${src}`;
  const sys = body.style === 'easy' ? EXTRACT_PROMPT + '\n' + EASY_RULES : EXTRACT_PROMPT;
  let out = await runLLM(env, sys, ask, { max_tokens: 6000 });
  let items = verifyPts(out?.items, src, max);
  // 골랐는데 원문과 한 글자라도 달라 모두 걸러졌으면 한 번만 다시 (원문 그대로 복사하라고 다시 일러 줌)
  if (!items.length && Array.isArray(out?.items) && out.items.length) {
    out = await runLLM(env, sys, ask + '\n\n(주의: 앞서 고른 문장이 원문과 글자가 달라 모두 버려졌습니다. en 에는 원문의 문장을 한 글자도 바꾸지 말고 그대로 복사하세요.)', { max_tokens: 6000 });
    items = verifyPts(out?.items, src, max);
  }
  return { who, items };
}
async function doGqa(env, body) {
  const q = clip(body.q, 400).trim();
  const srcs = srcList(body.sources);
  const out = await runLLM(env, GQA_PROMPT,
    `본문: ${q}\n${clip(body.text, 4000)}\n질문 수: ${clip(body.n, 10) || '2~3'}개\n\n주석 원문 발췌:\n${srcBlock(srcs)}`,
    { max_tokens: 9000 });
  const qa = (Array.isArray(out?.qa) ? out.qa : []).slice(0, 8).map(x => {
    const pts = [];
    let who = '';
    for (const p of (Array.isArray(x?.quotes) ? x.quotes : []).slice(0, 4)) {
      const w = whoHas(p?.en, clip(x?.who, 40).trim(), srcs);
      const ko = clip(p?.ko, 2000).trim();
      if (!w || !ko || !/[가-힣]/.test(ko) || (who && w !== who)) continue;
      who = w;
      pts.push({ en: clip(p.en, 1500).trim(), ko });
    }
    return { q: clip(x?.q, 200).trim(), who, pts };
  }).filter(x => x.q && x.pts.length);
  const debates = (Array.isArray(out?.debates) ? out.debates : []).slice(0, 3).map(d => {
    const views = [];
    for (const v of (Array.isArray(d?.views) ? d.views : []).slice(0, 4)) {
      const w = whoHas(v?.en, clip(v?.who, 40).trim(), srcs);
      const ko = clip(v?.ko, 2000).trim();
      if (!w || !ko || !/[가-힣]/.test(ko) || views.some(x => x.who === w)) continue;
      views.push({ who: w, en: clip(v.en, 1500).trim(), ko });
    }
    return { issue: clip(d?.issue, 200).trim(), views };
  }).filter(d => d.issue && d.views.length >= 2);
  return { qa, debates };
}
function easyPts(list) {
  return (Array.isArray(list) ? list : []).slice(0, 24)
    .map(p => ({ id: clip(p?.id, 6).trim(), who: clip(p?.who, 40).trim(), en: clip(p?.en, 800).trim(), ko: clip(p?.ko, 900).trim() }))
    .filter(p => /^S\d{1,2}$/.test(p.id) && p.who && p.ko);
}
/** 📖 쉽게 정리 — 확인된 주석 문장만 근거로 · 근거(S번호)를 못 댄 문장은 버림 */
async function doEasy(env, body) {
  const q = clip(body.q, 120).trim();
  const pts = easyPts(body.pts);
  if (pts.length < 2) return { lines: [] };
  const ids = new Map(pts.map(p => [p.id, p]));
  const ask = `본문: ${q}\n\n문장들:\n${pts.map(p => `[${p.id}] (${p.who}) ${p.ko}\n    원문: ${p.en}`).join('\n')}`;
  const out = await runLLM(env, EASY_PROMPT, ask, { max_tokens: 4000 });
  const lines = [];
  for (const l of (Array.isArray(out?.lines) ? out.lines : []).slice(0, 6)) {
    const ko = clip(l?.ko, 240).trim();
    const src = [...new Set((Array.isArray(l?.src) ? l.src : []).map(x => String(x).replace(/[\[\]\s]/g, '')))].filter(x => ids.has(x));
    if (!ko || !/[가-힣]/.test(ko) || !src.length) continue;
    if (/(야 합니다|야 하겠|합시다|바랍니다|기도하|기도합|아멘|우리도 |본받)/.test(ko)) continue;   // 적용·권면·기도는 빼기
    lines.push({ ko, who: [...new Set(src.map(x => ids.get(x).who))], src });
    if (lines.length >= 5) break;
  }
  return { lines };
}

/** v1.3.3 💡 쉬운 풀이(2~3문장) + ⭐ 왜 중요한가(1문장) — 쉽게 정리와 같은 방식 · AI 한 번 · 근거 없는 문장은 버림 */
const BAN_KO = /(야 합니다|야 하겠|합시다|바랍니다|기도하|기도합|아멘|우리도 |본받|교훈|우리 삶|오늘날 우리|오늘 우리)/;
async function doPlain(env, body) {
  const q = clip(body.q, 120).trim();
  const pts = easyPts(body.pts);
  if (pts.length < 2) return { plain: [], why: null };
  const ids = new Map(pts.map(p => [p.id, p]));
  const ask = `본문: ${q}\n\n문장들:\n${pts.map(p => `[${p.id}] (${p.who}) ${p.ko}\n    원문: ${p.en}`).join('\n')}`;
  const srcOf = v => (Array.isArray(v) ? v : typeof v === 'string' ? v.split(/[,\s]+/) : [])
    .map(x => String(x).replace(/[\[\]\s]/g, '').toUpperCase()).filter(x => ids.has(x));
  const one = l => {
    const ko = clip(l?.ko ?? l?.text, 400).trim();
    const src = [...new Set(srcOf(l?.src ?? l?.sources))];
    if (!ko || !/[가-힣]/.test(ko) || !src.length || BAN_KO.test(ko)) return null;
    return { ko, who: [...new Set(src.map(x => ids.get(x).who))], src };
  };
  // AI가 plain 을 배열 대신 한 단락(문자열 · 객체 하나)으로 줄 때도 받기 (v1.3.4: 이것 때문에 "풀이 준비 중"이 자주 떴음)
  const lines = o => {
    const v = o?.plain ?? o?.lines;
    const arr = Array.isArray(v) ? v : typeof v === 'string' ? [{ ko: v, src: o?.src ?? o?.plain_src }] : v && typeof v === 'object' ? [v] : [];
    return arr.slice(0, 6).map(x => (typeof x === 'string' ? one({ ko: x, src: o?.src }) : one(x))).filter(Boolean).slice(0, 3);
  };
  const enough = ls => ls.length >= 2 || (ls.length === 1 && (ls[0].ko.match(/[.!?](\s|$)/g) || []).length >= 2);
  let out = await runLLM(env, PLAIN_PROMPT, ask, { max_tokens: 4000 });
  let plain = lines(out);
  if (!enough(plain)) {   // 한 번만 다시 (형식을 다시 일러 줌)
    out = await runLLM(env, PLAIN_PROMPT, ask + '\n\n(주의: plain 은 반드시 배열이고, 문장 하나마다 {"ko":..., "src":["S번호"]} 를 따로 적으세요. 2~3개. "~해야 합니다" 같은 말은 쓰지 마세요.)', { max_tokens: 4000 });
    plain = lines(out);
  }
  if (!enough(plain)) return { plain: [], why: null };   // 근거가 모자라면 "풀이 준비 중"
  let why = out?.why;
  if (Array.isArray(why)) why = why[0];
  why = why && typeof why === 'object' ? one(why) : null;
  return { plain, why };
}


/* ================================================================
   v1.3.8 📜 말씀 속으로 — 작성(근거 문장 붙여서) → 검사 (품질 우선)
   · v1.3.7의 "조사 메모 → 작성" 두 단계는 실제 AI로 해 보니 메모가 부정확하고 번호가 어긋나 버려지는 문장이 많았음
   · 이제 더 좋은 무료 모델(DeepSeek V4.1 Flash)이 주석 원문 전체를 보고 한 번에 쓰되,
     한국어 문장마다 근거가 된 원문 문장을 그대로 붙임 → 서버가 원문에 정말 있는지 글자 단위로 확인 → 없으면 그 문장을 버림
   · 검사: 문장이 붙은 근거와 맞는지 한 번 더 (근거없음 · 틀림 · 막연함 · 적용)
   ================================================================ */
// v1.3.10: 구글 Gemini 무료 키(GEMINI_KEY)가 있으면 먼저 씀 (모델마다 하루 횟수가 따로 · 다 쓰면 다음 것 → 마지막은 Cloudflare AI)
const CF_MODELS_LAB = ['@cf/openai/gpt-oss-120b', '@cf/deepseek-ai/deepseek-v4.1-flash-1017', '@cf/meta/llama-4-scout-17b-16e-instruct'];
const INTO_MODELS = ['gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-3.6-flash', '@cf/openai/gpt-oss-120b'];
const INTO_CMODELS = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', '@cf/openai/gpt-oss-120b'];
const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/models/';
/* v2.0.0 stream: 답을 조금씩 흘려받음 (생각 요약도 함께 받아 연결이 쉬지 않게)
   — 한 번에 끝까지 기다리면 약 125초에 구글 쪽 연결이 끊김(524) · 긴 직역(한 장 통째로)을 쓰려고 */
async function geminiRun(env, model, system, user, maxOut, level, stream = false, gthink = '') {   // gthink: 시험 열쇠에서만 · Gemma 생각 켜기(high)/끄기(minimal)
  const gen = { temperature: 0.3, maxOutputTokens: maxOut, responseMimeType: 'application/json' };
  const gemma = /^gemma-/.test(model);   // v2.1.17 Gemma (구글 무료 · 한도 큼): 시스템 지시를 따로 못 받으므로 본문 앞에 붙임 · 생각 설정 없음
  if (level && !gemma) gen.thinkingConfig = stream ? { thinkingLevel: level, includeThoughts: true } : { thinkingLevel: level };
  if (gemma) { user = system + '\n\n' + user; system = ''; }
  if (gemma && gthink) gen.thinkingConfig = { thinkingLevel: gthink };
  if (CRONP) CRONP.sub++;
  const r = await fetch(GEMINI_URL + model + (stream ? ':streamGenerateContent?alt=sse' : ':generateContent'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': env.GEMINI_KEY },
    body: JSON.stringify({ ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}), contents: [{ role: 'user', parts: [{ text: user }] }], generationConfig: gen }),
    signal: AbortSignal.timeout(stream ? 600000 : 170000),
  });
  if (stream && r.ok && r.body) return geminiSse(r);
  const j = await r.json().catch(() => null);
  if (!r.ok) {
    const qid = (j?.error?.details || []).flatMap(d => (d?.violations || []).map(v => v?.quotaId || '')).filter(Boolean).join(',');
    throw new Error(`gemini ${r.status}${qid ? ' [' + qid + ']' : ''}: ` + String(j?.error?.message || j?.error?.status || 'error').slice(0, 240));
  }
  const c = j?.candidates?.[0];
  const txt = (c?.content?.parts || []).filter(p => !p.thought && typeof p.text === 'string').map(p => p.text).join('');
  if (!txt) throw new Error('gemini empty: ' + (c?.finishReason || j?.promptFeedback?.blockReason || '?'));
  const u = j.usageMetadata || {};
  return { txt, usage: { prompt_tokens: u.promptTokenCount, completion_tokens: u.candidatesTokenCount, thoughts_tokens: u.thoughtsTokenCount, finish: c?.finishReason } };
}
async function geminiSse(r) {
  const reader = r.body.getReader(), dec = new TextDecoder();
  let buf = '', txt = '', u = {}, fin = '', block = '', chunks = 0;
  const eat = line => {
    line = line.trim();
    if (!line.startsWith('data:')) return;
    let o; try { o = JSON.parse(line.slice(5)); } catch { return; }
    chunks++;
    if (o.error) throw new Error(`gemini ${o.error.code || 'stream'}: ` + String(o.error.message || o.error.status || 'error').slice(0, 240));
    const c = o.candidates?.[0];
    for (const p of c?.content?.parts || []) if (!p.thought && typeof p.text === 'string') txt += p.text;
    if (c?.finishReason) fin = c.finishReason;
    if (o.usageMetadata) u = o.usageMetadata;
    if (o.promptFeedback?.blockReason) block = o.promptFeedback.blockReason;
  };
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) { eat(buf.slice(0, i)); buf = buf.slice(i + 1); }
  }
  if (buf) eat(buf);
  if (!txt) throw new Error('gemini empty: ' + (fin || block || '?'));
  return { txt, usage: { prompt_tokens: u.promptTokenCount, completion_tokens: u.candidatesTokenCount, thoughts_tokens: u.thoughtsTokenCount, finish: fin, stream: chunks } };
}
// 시험용 열쇠의 지문(SHA-256)만 둠 · 열쇠를 아는 요청만 저장 없이 바로 돌려 보거나 설정을 바꿀 수 있음
const INTO_LAB_HASH = '6b1c768e1690e83c7bcbedb7859ff37dcd94881ad7b8c70ad01465bfc3bec4e7';
const INTO_LAB_HASH2 = 'c08043eb318c90dfc04b2251cf6bb09495129e15dd3f0d17b7ffb70da224ea8a';

const INTO_A_PROMPT = `Reasoning: high
당신은 어려운 성경 구절을 성도가 "아, 그래서 이런 말을 했구나" 하고 무릎을 치게 풀어 주는 성경 교사입니다.
아래에 성경 구절(개역개정), 그 앞뒤 본문, 책 소개, 여러 주석의 영어 원문이 주어집니다.
할 일: 주어진 자료만 근거로, 이 구절이 "왜" 이렇게 쓰였는지를 쉽고 구체적으로 풀어 씁니다.
먼저 속으로 다음 일곱 가지를 자료에서 찾아봅니다 (생각 과정은 출력하지 않음):
 자리 — 이 말 바로 앞뒤에서 무슨 일이 있었나 (사건, 누가 누구에게, 어떤 논쟁·상황 중에)
 문제 — 그 일이 당시 사람들에게 왜 문제였나 (당시 관습, 율법, 종교·사회 배경)
 화자 — 말하는 사람은 왜 이렇게까지 말하나 (그의 과거와 처지, 듣는 사람들의 사정)
 표현 — 왜 하필 이런 표현·역설·비유를 썼나 (반대자의 말을 뒤집는 것, 구약 배경, 낱말의 당시 뜻)
 위치 — 책 전체 흐름에서 이 구절은 어디에 있나
 비유 — 주석가가 이 구절을 설명하려고 실제로 든 비유·예화
 해석 — 주석가들이 이 구절을 실제로 서로 다르게 보는 곳
그다음 아래 형식의 JSON 하나만 출력합니다. 다른 글은 절대 쓰지 마세요.
{"debates":[{"issue":"해석이 갈리는 지점 (짧게)","views":[S]}],
 "setting":[S],
 "whys":[{"q":"왜 ...?","a":[S]}],
 "pictures":[S],
 "flow":[S],
 "qa":[{"q":"질문","a":[S]}]}
S 는 문장 하나: {"ko":"한국어 문장","who":"근거 자료 이름 (주어진 이름 그대로 · 성경 본문이면 \\"본문\\")","quote":"근거 문장의 첫머리 8~12단어 (원문 그대로)"}
각 칸:
- setting (이 말이 나온 자리): 2~4문장. 바로 앞에서 무슨 일이 있었고, 누가 누구에게 어떤 상황·논쟁·흐름 속에서 한 말인지 이야기하듯. (시·잠언처럼 사건이 없으면 그 글이 놓인 상황과 흐름)
- whys ("왜?" 파고들기): 성도가 진짜 궁금해할 "왜?" 질문 1~4개 (어려운 구절은 많이, 쉬운 구절은 적게). 가장 어렵고 애매한 대목부터. 낱말 풀이가 아니라 왜 이런 말이 나왔는지 · 왜 이렇게까지 말하는지 · 왜 하필 이 표현인지. 답은 질문마다 2~4문장으로, 당시 배경과 말하는 사람의 사정과 논리를 구체적으로.
- pictures (비유로 보면): 주석가가 실제로 든 비유가 있을 때만 0~2개. 비유를 새로 만들지 않습니다.
- flow (정리하면): 3~5개의 짧은 문장. 앞 문장이 뒤 문장의 이유가 되도록 이어서, 이 구절의 논리를 한 줄기로.
- qa (궁금증 풀이): whys 와 겹치지 않는 다른 궁금증(낱말의 당시 뜻, 문화·역사 배경, 관련 구절과의 관계) 0~3개. 답은 2~4문장. 자료가 답하지 못하면 빈 배열.
- debates: 서로 다른 주석이 실제로 다르게 볼 때만, 견해마다 다른 주석의 근거로. 없으면 빈 배열 (억지로 만들지 않음).
규칙 (가장 중요):
- 모든 문장(S)에는 근거가 있어야 합니다. quote 는 근거가 된 영어 문장의 첫머리 8~12단어만, 그 주석 원문에서 철자·문장부호까지 한 글자도 바꾸지 않고 복사합니다 (문장 전체를 쓰지 않습니다 · 서버가 그 말로 시작하는 문장 전체를 찾아 붙입니다). "본문"이면 주어진 한국어 본문에서 그대로 복사합니다. 서버가 원문과 글자 단위로 대조해서, 없으면 그 문장을 버립니다.
- ko 는 그 근거(와 같은 자료의 바로 앞뒤 문맥)가 실제로 말하는 내용만 씁니다. 자료에 없는 사실·해석·숫자·인물·비유를 하나도 더하지 않습니다.
- 모든 문장은 존댓말(~입니다, ~했습니다)로 끝냅니다 (~이다, ~한다 금지). 조사를 바르게 씁니다 (바울은, 바울이). 중학생도 알아듣는 쉬운 우리말로 씁니다. ko 하나에는 한 문장만 씁니다 (여러 문장을 한 ko 에 몰아넣지 않음 · 근거가 다른 내용은 다른 S 로). 영어 번역투와 어려운 한자어를 피합니다. the law 는 "율법", the Gentiles 는 "이방인".
- 막연한 말 금지: "깊은 의미가 있습니다", "중요한 진리를 보여 줍니다", "놀라운 은혜" 같은 말 대신, 무엇이 왜 그런지를 씁니다.
- 적용, 교훈("우리도 ~해야 합니다"), 기도, 권면, 감탄은 쓰지 않습니다.
- 주석가 이름은 ko 안에 자연스럽게 넣어도 됩니다 (칼빈, 루터, 반즈, 길, 클라크, JFB, 틴데일, 카일·델리취, 매튜 헨리, 버킷, 라이트풋). 성경 구절 표기는 한국어 약어 (롬 7:2-4, 행 10장, 17절).
좋은 문장의 예: "예수님 당시 유대인은 사마리아인과 같은 그릇을 쓰지 않을 만큼 서로 멀리했습니다." / 나쁜 예: "이 구절은 은혜의 깊은 의미를 보여 줍니다."`;

// v2.1 📍 이 단락의 배경: 단락(개역개정 소제목) 하나를 위한 작성 지시 · 근거·검사·저장은 말씀 이해(into)와 똑같이
const PARA_PROMPT = `Reasoning: high
당신은 성경의 한 단락을 읽기 전에 성도가 꼭 알아야 할 배경을 쉽고 구체적으로 알려 주는 성경 교사입니다.
아래에 성경의 한 단락(개역개정, 절 번호 포함), 그 앞뒤 본문, 책 소개, 여러 주석의 영어 원문이 주어집니다.
할 일: 주어진 자료만 근거로, 이 단락 "전체"가 어떤 자리에서 어떤 사정 속에 나왔는지를 풀어 씁니다. 한 절 한 절의 뜻풀이가 아니라 단락 전체를 이해하는 데 필요한 배경입니다.
먼저 속으로 다음을 자료에서 찾아봅니다 (생각 과정은 출력하지 않음):
 앞 — 이 단락 바로 앞(앞 단락 · 앞 장)에서 무슨 일이 있었나
 자리 — 언제, 어디서, 누가 누구에게 한 말·일인가 (듣는 사람들은 누구였나)
 위치 — 책 전체 흐름에서 이 단락은 왜 여기에 놓였나
 사정 — 이 단락을 읽을 때 알아야 할 당시의 사람·관습·율법·종교·정치·지리 사정
 흐름 — 단락 안에서 이야기나 논리가 어떻게 이어지나
그다음 아래 형식의 JSON 하나만 출력합니다. 다른 글은 절대 쓰지 마세요.
{"setting":[S],
 "qa":[{"q":"질문","a":[S]}],
 "flow":[S],
 "debates":[], "whys":[], "pictures":[]}
S 는 문장 하나: {"ko":"한국어 문장","who":"근거 자료 이름 (주어진 이름 그대로 · 성경 본문이면 \"본문\")","quote":"근거 문장의 첫머리 8~12단어 (원문 그대로)"}
각 칸:
- setting (이 단락이 놓인 자리): 3~5문장. 본문을 그대로 옮겨 적지 말고 주석이 설명하는 사정을 씁니다. 바로 앞에서 무슨 일이 있었는지, 언제·어디서·누가 누구에게 한 말·일인지, 책 흐름에서 이 단락이 왜 여기에 있는지를 이야기하듯.
- qa (그때 사정): 이 단락을 읽는 성도가 모르면 오해하기 쉬운 당시 사정을 묻는 질문 1~4개 (예: "그때 세리는 어떤 사람들이었나요?", "왜 유대인은 사마리아를 피해 다녔나요?"). 단락 전체에 걸린 배경을 먼저. "~는 무슨 뜻인가요?" 같은 낱말·구절 뜻풀이나 신학 논쟁이 아니라 사람·관습·역사·장소·정치 사정 (구절 뜻풀이는 절마다 따로 있음). 답은 질문마다 2~4문장으로 구체적으로. 자료가 답하지 못하면 그 질문은 쓰지 않습니다. 나쁜 질문의 예: "심령이 가난한 자는 어떤 사람인가요?", "화평하게 하는 자는 누구인가요?" (구절 뜻풀이라 쓰지 않음).
- flow (단락의 흐름): 3~6개의 짧은 문장. 단락이 어떻게 시작해서 어떻게 끝나는지, 몇 절씩 묶어 그 부분이 무엇을 하는지 차례대로 요약합니다 (예: "먼저 누구에게 복이 있는지 여덟 가지로 말씀하십니다 (3~10절)"). 본문을 그대로 옮겨 적지 않습니다. 본문의 때(과거·현재·미래)를 바꾸지 않습니다. 근거는 그 부분을 설명한 주석 문장, 없으면 "본문".
- debates, whys, pictures: 항상 빈 배열.
- 이 단락이 있는 책의 본문 그대로를 따릅니다. 다른 복음서에 나오는 같은 사건의 내용(사람을 보냈다, 회당을 지었다 등)을 이 책의 일처럼 섞지 않습니다. 꼭 필요하면 "누가복음에 따르면"처럼 어느 책인지 밝힙니다.
- 사람 이름·땅 이름은 개역개정 표기를 씁니다 (가버나움, 갈릴리, 바리새인).
규칙 (가장 중요):
- 모든 문장(S)에는 근거가 있어야 합니다. quote 는 근거가 된 영어 문장의 첫머리 8~12단어만, 그 주석 원문에서 철자·문장부호까지 한 글자도 바꾸지 않고 복사합니다 (문장 전체를 쓰지 않습니다 · 서버가 그 말로 시작하는 문장 전체를 찾아 붙입니다). "본문"이면 주어진 한국어 본문에서 그대로 복사합니다. 서버가 원문과 글자 단위로 대조해서, 없으면 그 문장을 버립니다.
- who 는 quote 를 가져온 바로 그 자료 이름입니다 (ko 에 "칼빈은"이라고 쓰면 근거도 칼빈 주석에서). 근거가 조심스럽게 말하면(may, perhaps, probably) ko 도 "~였을 것입니다"처럼 조심스럽게 씁니다.
- ko 는 그 근거(와 같은 자료의 바로 앞뒤 문맥)가 실제로 말하는 내용만 씁니다. 자료에 없는 사실·해석·숫자·인물·지명·연대를 하나도 더하지 않습니다.
- 모든 문장은 존댓말(~입니다, ~했습니다)로 끝냅니다 (~이다, ~한다 금지). 조사를 바르게 씁니다. 중학생도 알아듣는 쉬운 우리말로 씁니다. ko 하나에는 한 문장만 씁니다. 영어 번역투와 어려운 한자어를 피합니다. the law 는 "율법", the Gentiles 는 "이방인".
- 막연한 말 금지: "깊은 의미가 있습니다", "중요한 진리를 보여 줍니다" 같은 말 대신, 무엇이 왜 그런지를 씁니다.
- 적용, 교훈("우리도 ~해야 합니다"), 기도, 권면, 감탄은 쓰지 않습니다.
- 주석가 이름은 ko 안에 자연스럽게 넣어도 됩니다 (칼빈, 루터, 반즈, 길, 클라크, JFB, 틴데일, 매튜 헨리, 버킷, 라이트풋). 성경 구절 표기는 한국어 약어 (마 4:23, 행 10장, 17절).
좋은 문장의 예: "예수님 당시 세리는 로마를 위해 동족에게 세금을 걷어 유대인들에게 배신자로 여겨졌습니다." / 나쁜 예: "이 단락은 하나님 나라의 깊은 의미를 보여 줍니다."`;

const INTO_C_PROMPT = `Reasoning: low
당신은 성경 해설 원고의 사실 확인 담당자입니다. 아래 [K번호] 한국어 문장마다, 그 문장의 근거로 댄 원문이 붙어 있습니다.
다음 중 하나라도 해당하는 문장만 골라냅니다:
 근거없음 — 붙은 원문에 없는 사실·해석·인물·숫자·비유가 들어 있음
 틀림 — 원문의 뜻을 거꾸로 또는 잘못 옮김
 막연함 — 구체적인 내용 없이 "의미가 크다", "보여 준다" 식으로 뭉뚱그림
 적용 — 교훈·권면·기도·감탄
반드시 아래 형식의 JSON 하나만 출력하세요. 다른 글은 절대 쓰지 마세요.
{"bad":[{"id":"K3","why":"근거없음"}]}
문제없으면 {"bad":[]}. 쉬운 말로 풀어 쓴 것, 앞뒤 문장과 이어 주는 말, 사소한 표현 차이는 문제 삼지 않습니다.`;

const INTO_SOFT_STOP = 8800;   // 한 구절에 약 1,500 쓰므로, 이보다 많이 썼으면 새로 시작하지 않음
const INTO_BAN = /(야 합니다|야 하겠|합시다|바랍니다|기도하|기도합|아멘|우리도 |본받|교훈|우리 삶|오늘날 우리|오늘 우리|깊은 의미|중요한 의미|큰 의미|놀라운 은혜|중요한 진리)/;
const koNorm = s => String(s ?? '').replace(/[^가-힣0-9a-zA-Z]/g, '');

async function intoLLM(env, system, user, opt = {}) {
  const t0 = Date.now();
  const tries = [];   // 시험용: 모델마다 걸린 시간 · 오류 (왜 실패했는지 보려고)
  let lastErr = new Error('AI를 사용할 수 없습니다');
  const mt = opt.max_tokens || 12000;
  for (const model of opt.models || INTO_MODELS) {
    if (/^(gemini|gemma)-/.test(model)) {   // 구글: 횟수 초과·오류면 조용히 다음 모델로 (Cloudflare 한도와 무관)
      if (!env.GEMINI_KEY) { tries.push({ model, err: 'GEMINI_KEY 없음' }); continue; }
      if (gemOut(model)) { tries.push({ model, err: '오늘 한도 다 씀' }); continue; }
      const sys = system.replace(/^Reasoning: \w+\n/, '');
      const lv = { none: 'low', minimal: 'low', low: 'low', medium: 'medium', high: 'high' }[opt.effort || 'high'] || 'high';
      for (const level of [lv, null]) {
        const t1 = Date.now();
        try {
          const { txt, usage } = await geminiRun(env, model, sys, user, Math.max(mt, 8000), level, !!opt.stream, opt.gthink || '');
          if (!opt.nocount) await gemAdd(env, 1);   // v2.0.0 직역은 따로 셈 (lq) → 해설 미리 만들기 몫(gq)을 줄이지 않음
          const out = parseJson(txt);
          tries.push({ model, ms: Date.now() - t1, ok: !!out, chars: txt.length, out_tok: usage.completion_tokens, think_tok: usage.thoughts_tokens, finish: usage.finish, args: level ? 'thinking:' + level : 'plain' });
          if (out) return { out, model, ms: Date.now() - t0, neurons: 0, usage, tries };
          lastErr = new Error('AI 답을 읽지 못했습니다: ' + txt.slice(0, 160));
          break;
        } catch (e) {
          const m = String(e?.message || e);
          tries.push({ model, ms: Date.now() - t1, err: m.slice(0, 300), args: level ? 'thinking:' + level : 'plain' });
          if (/gemini 429/.test(m) && /per.?day|daily/i.test(m)) await gemMarkOut(env, model);   // 오늘 하루 몫을 다 씀 → 오늘은 건너뜀
          if (opt.haltOn && opt.haltOn.test(m)) { lastErr = new Error(m); lastErr.tries = tries; throw lastErr; }   // v2.0.0 너무 길어 끊김(524) → 다른 모델로 같은 일을 되풀이하지 않고 멈춤 (절 수를 줄여 다시)
          if (!(level && /gemini 400/.test(m) && /think/i.test(m))) break;   // 생각 설정을 거절했을 때만 설정 없이 한 번 더
        }
      }
      continue;
    }
    const isOss = /gpt-oss/.test(model);
    const sys = isOss ? (/^Reasoning:/i.test(system) ? system : `Reasoning: ${opt.effort || 'low'}\n` + system) : system.replace(/^Reasoning: \w+\n/, '');
    // 새 모델은 매개변수 이름이 달라 거절할 수 있어 두 가지로 시도
    const variants = isOss ? [{ max_tokens: Math.max(mt, 4096) }]
      : [{ max_completion_tokens: mt, reasoning_effort: opt.effort || 'high' }, { max_tokens: mt }];
    for (const v of variants) {
      const t1 = Date.now();
      try {
        const r = await env.AI.run(model, { messages: [{ role: 'system', content: sys }, { role: 'user', content: user }], temperature: 0.3, ...v });
        const txt = extractText(r);
        const u = r?.usage || {};
        const [ri, ro] = RATE[model] || [31.818, 68.182];
        const n = Number(u.neurons) || ((Number(u.prompt_tokens) || (sys.length + user.length) / 2.5) * ri + (Number(u.completion_tokens) || txt.length / 1.5 + 2000) * ro) / 1000;
        await addSpend(env, n);
        const out = parseJson(txt);
        tries.push({ model, ms: Date.now() - t1, ok: !!out, chars: txt.length, out_tok: u.completion_tokens, neurons: Math.round(n), args: Object.keys(v).join(',') });
        if (out) return { out, model, ms: Date.now() - t0, neurons: Math.round(n), usage: u, tries };
        lastErr = new Error('AI 답을 읽지 못했습니다: ' + txt.slice(0, 160));
        break;   // 답은 왔는데 모양이 틀림 → 다음 모델로
      } catch (e) {
        lastErr = e instanceof Error ? e : new Error(String(e));
        tries.push({ model, ms: Date.now() - t1, err: lastErr.message.slice(0, 300), args: Object.keys(v).join(',') });
        if (/neuron|quota|4006|exceeded/i.test(lastErr.message)) { lastErr.tries = tries; throw lastErr; }
      }
    }
  }
  lastErr.tries = tries;
  throw lastErr;
}

function intoSrcs(list) {
  return (Array.isArray(list) ? list : []).slice(0, 14)
    .map(s => ({ who: clip(s?.who, 40).trim(), text: clip(s?.text, 9000).trim() }))
    .filter(s => s.who && s.text).map(s => ({ ...s, norm: normEn(s.text) }));
}

/* 설정: D1의 cfg|into (시험용 열쇠로만 바꿀 수 있음) → 다시 올리지 않고도 문구·모델을 고칠 수 있게 */
async function intoCfg(env) {
  const c = (await dbOn(env)) ? await sharedGet(env, 'cfg|into') : null;
  return c && typeof c === 'object' ? c : {};
}
async function isLab(request) {
  const k = clip(request.headers.get('x-sk-lab'), 80);
  if (!k) return false;
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(k));
  const hex = [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, '0')).join('');
  return hex === INTO_LAB_HASH || hex === INTO_LAB_HASH2;
}
const intoModels = (ov, base = INTO_MODELS) => {
  if (Array.isArray(ov.models) && ov.models.length) return ov.models.map(String).slice(0, 5);
  if (ov.only && ov.model) return [String(ov.model)];
  return ov.model ? [String(ov.model), ...base.filter(m => m !== ov.model)] : base;
};
/** 근거로 댄 첫머리 몇 단어 → 그 주석에서 그 말로 시작하는 문장 전체 (검사와 "원문" 보기에 씀) */
function srcSentences(text) {
  const raw = String(text).replace(/\s+/g, ' ').split(/(?<=[.?!])\s+(?=["'(\[]?[A-Z0-9])/);
  const out = [];
  for (const piece of raw) {   // "St." "cf." "Rom." 같은 줄임말 뒤에서는 문장을 자르지 않음
    if (out.length && /(?:\b(?:St|Mr|Dr|cf|ch|vv?|ver|viz|comp|ibid|Rom|Gal|Gen|Ex|Matt|Mk|Lk|Jn|Acts|Heb|Ps|Isa|Jer|Cor|Eph|Phil|Col|Thess|Tim|Deut|Lev|Num|Rev)|\b[A-Z]|i\.e|e\.g)\.$/.test(out[out.length - 1])) out[out.length - 1] += ' ' + piece;
    else out.push(piece);
  }
  return out.map(x => x.trim()).filter(Boolean);
}
function expandQuote(quote, who, srcs) {
  const s = srcs.find(x => x.who === who);
  if (!s) return quote;
  const q = normEn(quote.split(/\.\.\.|…/)[0]);
  if (!q) return quote;
  const head = q.split(' ').slice(0, 3).join(' ');
  const ss = s.sents || (s.sents = srcSentences(s.text));
  for (let i = 0; i < ss.length; i++) {
    if (!normEn(ss[i]).includes(head)) continue;   // 근거는 이 문장 안에서 시작해야 함
    let joined = '';
    for (let j = i; j < Math.min(ss.length, i + 4); j++) {
      joined = joined ? joined + ' ' + ss[j] : ss[j];
      if (normEn(joined).includes(q)) return clip(joined, 900);
    }
  }
  return quote;
}
/** 근거가 원문에 그대로 있는지 ( … 로 줄인 경우 앞뒤 조각이 모두 같은 자료에 있으면 인정) */
function intoWho(quote, who, srcs) {
  const direct = whoHas(quote, who, srcs);
  if (direct) return direct;
  const parts = quote.split(/\.\.\.|…/).map(s => s.trim()).filter(Boolean);
  if (parts.length < 2) return '';
  const ok = s => parts.every(p => normEn(p).split(' ').length >= 4 && inSrc(p, s.norm));
  const named = srcs.find(s => s.who === who && ok(s));
  return named ? named.who : (srcs.find(ok)?.who || '');
}

/** 📜 작성: 문장마다 근거 원문 → 서버가 확인 · 확인된 근거만 메모(M번호)로 */
async function doIntoWrite(env, body, ov = {}, lab = false) {
  if (!lab && !env.GEMINI_KEY && env.DB && (await spentToday(env)) >= INTO_SOFT_STOP) throw new Error('daily neuron quota (soft stop)');
  const srcs = intoSrcs(body.sources);
  if (srcs.length < 2) throw new Error('주석 자료가 모자랍니다');
  const ctx = clip(body.ctx, 6000), intro = clip(body.intro, 5000).trim();
  if (intro.length > 40) srcs.push({ who: '틴데일 책 소개', text: intro, norm: normEn(intro) });
  const para = body.kind === 'para';   // v2.1 단락 배경 (본문이 길어서 더 받고, 지시문만 다름)
  const tmax = para ? 3000 : 800;
  const ask = `${para ? '단락' : '구절'}: ${clip(body.q, 60)}\n${clip(body.text, tmax)}\n\n앞뒤 본문 (개역개정):\n${ctx}\n\n자료 (영어 원문):\n${srcs.map(s => `[${s.who}]\n${s.text}`).join('\n\n')}`;
  const ctxN = koNorm(ctx + clip(body.text, 3000));
  const opt = { max_tokens: Number(ov.wmax) || 16000, effort: (para ? ov.peffort || 'high' : ov.effort) || 'high', models: intoModels(para && Array.isArray(ov.pmodels) && ov.pmodels.length ? { models: ov.pmodels } : ov) };
  const sys = para ? ov.pw || PARA_PROMPT : ov.w || INTO_A_PROMPT;
  let r = await intoLLM(env, sys, ask, opt);
  const ctxLines = (ctx + '\n' + clip(body.text, tmax)).split('\n').map(x => x.trim()).filter(Boolean);
  let res = intoBuild(r.out, srcs, ctxN, ctxLines);
  // 미리 만들 때는 얇으면(나온 자리 없음 · "왜?" 2개 미만 · 문장 8개 미만) 한 번 더 써서 나은 것을 고름
  const thin = lab === 'pre' && (intoCount(res.card) < 8 || (res.card.whys || []).length < 2 || (res.card.setting || []).length < 1);
  if (!intoHas(res.card) || thin) {   // 근거를 원문과 다르게 옮겨 많이 버려졌으면 한 번만 다시
    let r2 = null;
    try { r2 = await intoLLM(env, sys, ask + '\n\n(주의: quote 에는 근거 문장의 첫머리 8~12단어를 원문 그대로 복사하세요. 요약하거나 고쳐 쓰면 그 문장은 버려집니다. ' + (para ? 'setting 은 3~5문장, flow 는 3~6문장으로 꼭 채우세요.)' : 'setting 은 2~3문장, whys 는 질문 2~4개로 꼭 채우세요.)'), opt); }
    catch (e) { if (!intoHas(res.card)) throw e; }
    if (r2) {
      const res2 = intoBuild(r2.out, srcs, ctxN, ctxLines);
      r = { ...r2, neurons: r.neurons + r2.neurons, ms: r.ms + r2.ms, tries: [...(r.tries || []), ...(r2.tries || [])] };
      if (thin ? intoCount(res2.card) > intoCount(res.card) : res2.kept >= res.kept) res = res2;
    }
  }
  return { card: res.card, memo: res.memo, dropped: res.dropped, meta: { model: r.model, ms: r.ms, neurons: r.neurons, inChars: ask.length, usage: r.usage, tries: r.tries } };
}
function intoBuild(o, srcs, ctxN, ctxLines = []) {
  o = o || {};
  const memo = [], dropped = [];
  let kept = 0;
  const memoId = (who, quote) => {
    const k = who + '|' + (who === '본문' ? koNorm(quote) : normEn(quote));
    let m = memo.find(x => x.k === k);
    if (!m) { m = { k, id: `M${memo.length + 1}`, who, quote }; memo.push(m); }
    return m.id;
  };
  const line = l => {
    const ko = clip(typeof l === 'string' ? l : l?.ko ?? l?.text, 500).trim();
    const quote = clip(l?.quote ?? l?.en, 1500).trim();
    let who = clip(l?.who, 40).trim();
    if (!ko || !/[가-힣]/.test(ko)) return null;
    if (INTO_BAN.test(ko)) { dropped.push({ ko, why: '금지어' }); return null; }
    if (!quote) { dropped.push({ ko, why: '근거 없음' }); return null; }
    if (who === '본문' || /[가-힣]/.test(quote) && !/[a-z]{3}/i.test(quote)) {
      if (koNorm(quote).length < 6 || !ctxN.includes(koNorm(quote))) { dropped.push({ ko, why: '본문에 없음' }); return null; }
      who = '본문';
    } else {
      who = intoWho(quote, who, srcs);
      if (!who) { dropped.push({ ko, quote: quote.slice(0, 120), why: '원문에 없음' }); return null; }
    }
    kept++;
    // 본문이 근거면 그 절 전체를 (검사하는 AI와 "원문" 보기에서 앞뒤가 잘리지 않게)
    const full = who === '본문' ? (ctxLines.find(x => koNorm(x).includes(koNorm(quote))) || quote) : expandQuote(quote, who, srcs);
    return { ko, src: [memoId(who, full)], who: [who === '본문' ? '개역개정 본문' : who] };
  };
  const lines = a => (Array.isArray(a) ? a : a && typeof a === 'object' ? [a] : []).map(line).filter(Boolean);
  const qas = a => (Array.isArray(a) ? a : []).map(x => ({ q: clip(x?.q ?? x?.question, 200).trim(), a: lines(x?.a ?? x?.answer) })).filter(x => x.q && x.a.length);
  const card = {
    debates: (Array.isArray(o.debates) ? o.debates : []).map(d => ({ issue: clip(d?.issue, 120).trim(), views: lines(d?.views) }))
      .filter(d => d.issue && d.views.length >= 2 && new Set(d.views.flatMap(v => v.who)).size >= 2),
    setting: lines(o.setting), whys: qas(o.whys), pictures: lines(o.pictures), flow: lines(o.flow), qa: qas(o.qa),
  };
  return { card, memo: memo.map(({ k, ...m }) => m), dropped, kept };
}

function intoMemo(list) {
  return (Array.isArray(list) ? list : []).slice(0, 80)
    .map(p => ({ id: clip(p?.id, 4), who: clip(p?.who, 40), quote: clip(p?.quote, 1500) }))
    .filter(p => /^M\d{1,2}$/.test(p.id) && p.who && p.quote);
}

/** 🔍 검사: 문장마다 붙은 근거와 맞는지 */
async function doIntoCheck(env, body, ov = {}) {
  const memo = intoMemo(body.memo);
  const ids = new Map(memo.map(p => [p.id, p]));
  const card = body.card || {};
  const all = [];
  const reg = l => { if (l && l.ko) { l.k = `K${all.length + 1}`; all.push(l); } };
  (card.debates || []).forEach(d => (d.views || []).forEach(reg));
  (card.setting || []).forEach(reg);
  (card.whys || []).forEach(w => (w.a || []).forEach(reg));
  (card.pictures || []).forEach(reg);
  (card.flow || []).forEach(reg);
  (card.qa || []).forEach(w => (w.a || []).forEach(reg));
  if (!all.length) return { card, memo: [], bad: [] };
  const ask = all.map(l => `[${l.k}] ${clip(l.ko, 500)}\n${(l.src || []).filter(x => ids.has(x)).map(x => `   · 근거 (${ids.get(x).who}): ${ids.get(x).quote}`).join('\n')}`).join('\n\n');
  let r;
  try { r = await intoLLM(env, ov.c || INTO_C_PROMPT, ask, { max_tokens: Number(ov.cmax) || 8000, effort: ov.ceffort || 'low', models: intoModels({ models: ov.cmodels, model: ov.cmodel, only: ov.only && !!ov.cmodel }, INTO_CMODELS) }); }
  catch (e) { if (/neuron|quota|limit|4006|exceeded/i.test(String(e?.message || e))) throw e; return { card: intoClean(card, new Set()), memo: intoUsed(card, memo), bad: [], unchecked: true }; }
  const bad = (Array.isArray(r.out?.bad) ? r.out.bad : []).map(b => ({ id: String(b?.id || '').trim().toUpperCase(), why: clip(b?.why, 40) })).filter(b => /^K\d+$/.test(b.id));
  const badSet = new Set(bad.map(b => b.id));
  const out = intoClean(card, badSet);
  return { card: out, memo: intoUsed(out, memo), bad: bad.map(b => ({ ...b, ko: all.find(l => l.k === b.id)?.ko || '' })), meta: { model: r.model, ms: r.ms, neurons: r.neurons, tries: r.tries } };
}
function intoClean(card, badSet) {
  const keep = a => (a || []).filter(l => !badSet.has(l.k)).map(({ k, ...l }) => l);
  return {
    debates: (card.debates || []).map(d => ({ ...d, views: keep(d.views) })).filter(d => d.views.length >= 2),
    setting: keep(card.setting), whys: (card.whys || []).map(w => ({ ...w, a: keep(w.a) })).filter(w => w.a.length),
    pictures: keep(card.pictures), flow: keep(card.flow), qa: (card.qa || []).map(w => ({ ...w, a: keep(w.a) })).filter(w => w.a.length),
  };
}
/** 화면의 "원문" 버튼에 쓸 근거 문장 (실제로 쓰인 것만) */
function intoUsed(card, memo) {
  const used = new Set();
  const add = a => (a || []).forEach(l => (l.src || []).forEach(x => used.add(x)));
  (card.debates || []).forEach(d => add(d.views)); add(card.setting); (card.whys || []).forEach(w => add(w.a));
  add(card.pictures); add(card.flow); (card.qa || []).forEach(w => add(w.a));
  return memo.filter(p => used.has(p.id)).map(p => ({ id: p.id, who: p.who, quote: p.quote }));
}
const intoHas = c => !!c && ((c.setting || []).length > 0 || (c.whys || []).length > 0);
const intoThin = c => (c.setting || []).length < 1 || (c.whys || []).length < 1 || intoCount(c) < 8;
const intoCount = c => !c ? 0 : (c.setting || []).length + (c.pictures || []).length + (c.flow || []).length
  + (c.whys || []).reduce((n, w) => n + (w.a || []).length, 0) + (c.qa || []).reduce((n, w) => n + (w.a || []).length, 0)
  + (c.debates || []).reduce((n, d) => n + (d.views || []).length, 0);



async function handleAsk(request, env) {
  if (request.headers.get('x-sk-app') !== '1') return json({ error: 'forbidden' }, 403);
  if (!env.AI) return json({ error: 'AI 연결(binding)이 없습니다. wrangler.jsonc 를 확인하세요.' }, 500);
  let body;
  try { body = await request.json(); } catch { return json({ error: '잘못된 요청' }, 400); }
  const q = clip(body.q, 400).trim();
  if (!q) return json({ error: '질문이 비어 있습니다' }, 400);

  try {
    /* ---- v1.9 근거 있는 해설 ---- */
    if (body.step === 'extract') {
      // v1.4 📝 읽기 전 요약(s|책.장)은 장마다 한 번만 만들고 모두가 같이 쓰므로 하루 한도에서 뺌
      const isSum = /^s2\|\d+\.\d+$/.test(clip(body.ck, 40));
      return grounded(env, request, `x|${clip(body.ck, 160)}`, async () => { const r = await doExtract(env, body); return isSum ? sumFilter(r) : r; }, r => r.items.length > 0, { free: isSum });
    }
    if (body.step === 'gqa') {
      if (!srcList(body.sources).length) return json({ qa: [], debates: [] });
      return grounded(env, request, `q|${clip(body.ck, 160)}`, () => doGqa(env, body), r => r.qa.length > 0 || r.debates.length > 0);
    }
    if (body.step === 'gask') {
      const srcs = srcList(body.sources);
      if (!srcs.length) return json({ quotes: [] });
      return grounded(env, request, '', async () => {
        const out = await runLLM(env, GASK_PROMPT,
          `구절: ${clip(body.ref, 60)}\n${clip(body.text, 3000)}\n\n질문: ${q}\n\n주석 원문 발췌:\n${srcBlock(srcs)}`,
          { max_tokens: 6000 });
        const quotes = [];
        for (const p of (Array.isArray(out?.quotes) ? out.quotes : []).slice(0, 6)) {
          const w = whoHas(p?.en, clip(p?.who, 40).trim(), srcs);
          const ko = clip(p?.ko, 2000).trim();
          if (!w || !ko || !/[가-힣]/.test(ko) || quotes.some(x => normEn(x.en) === normEn(p.en))) continue;
          quotes.push({ who: w, en: clip(p.en, 1500).trim(), ko });
        }
        return { quotes };
      }, () => false);
    }
    /* ---- v1.3.8 📜 말씀 속으로 (작성 → 검사) · 단계마다 D1에 저장해 모두가 같이 씀 ---- */
    /* ---- v1.3.15 📜 직역 · 원문 설명 (미리 만든 것만 읽음) · 시험 열쇠로 바로 만들어 보기 ---- */
    if (body.step === 'lit-chap') return litChap(env, body);
    /* ---- v2.1.17 💡 말씀 풀이: 미리 만든 카드 (좋은 AI → 프로그램 검사 → 가벼운 AI 검사 통과 문장만) · 누구나 읽음 · 넣기/빼기는 시험 열쇠 ---- */
    if (body.step === 'mp-get') {
      const b = Number(body.b), c = Number(body.c);
      if (!(b >= 39 && b <= 65 && c >= 1 && c <= 150) || !(await dbOn(env))) return json({ v: {} });
      try {
        const r = await env.DB.prepare('SELECT k, v FROM ai WHERE k >= ? AND k < ?').bind(`${MP_P}${b}.${c}.`, `${MP_P}${b}.${c}/`).all();
        const v = {};
        for (const x of r.results || []) { const card = JSON.parse(x.v); if (!card.hide) v[Number(String(x.k).split('.').pop())] = card; }
        return json({ v });
      } catch { return json({ v: {} }); }
    }
    if ((body.step === 'mp-put' || body.step === 'mp-hide') && (await isLab(request)) && (await dbOn(env))) {
      const items = (Array.isArray(body.items) ? body.items : []).slice(0, 10);
      let n = 0;
      for (const it of items) {
        const b = Number(it?.b), c = Number(it?.c), v = Number(it?.v);
        if (!(b >= 39 && b <= 65 && c >= 1 && v >= 1 && v <= 200)) continue;
        if (body.step === 'mp-put') {
          const card = it.card;
          if (!card || typeof card !== 'object' || !Array.isArray(card.parts)) continue;
          const txt = JSON.stringify(card);
          if (txt.length > 60000) continue;
          await sharedPut(env, mpKey(b, c, v), card); n++;
        } else {
          const old = await sharedGet(env, mpKey(b, c, v));
          if (!old) continue;
          if (it.all) old.hide = it.all === 'show' ? undefined : 1;   // 절 전체 빼기 / 되돌리기
          if (typeof it.t === 'string' && it.t) {   // 문장 하나 빼기 (그 문장 글자로 찾음)
            const drop = a => (a || []).filter(x => x.t !== it.t);
            old.sum = drop(old.sum); old.bg = drop(old.bg); old.flow = drop(old.flow);
            old.parts = (old.parts || []).filter(p => p.easy !== it.t).map(p => ({ ...p, mean: drop(p.mean) }));
            old.deb = (old.deb || []).map(d => ({ ...d, views: drop(d.views) })).filter(d => d.views.length >= 2);
          }
          await sharedPut(env, mpKey(b, c, v), old); n++;
        }
      }
      return json({ ok: true, n });
    }
    /* ---- v1.3.16 📖 사전 풀이 한국어 번역 (Abbott-Smith) · 시험 열쇠로 만들고 넣음 · 누구나 읽음 ---- */
    if (body.step === 'defko') {
      const sn = String(body.s || '').trim();
      if (!/^G\d{4}[A-Z]?$/.test(sn) || !(await dbOn(env))) return json({ ko: '' });
      const r = await sharedGet(env, `dk|${sn}`);
      return json({ ko: typeof r?.ko === 'string' ? r.ko : '' });
    }
    if (body.step === 'defko-put' && (await isLab(request))) {
      if (!(await dbOn(env))) return json({ error: 'no db' }, 500);
      const items = Object.entries(body.items && typeof body.items === 'object' ? body.items : {}).filter(([k, v]) => /^G\d{4}[A-Z]?$/.test(k) && typeof v === 'string').slice(0, 80);
      const now = Date.now();
      if (items.length) await env.DB.batch(items.map(([k, v]) => env.DB.prepare('INSERT OR REPLACE INTO ai (k, v, t) VALUES (?, ?, ?)').bind(`dk|${k}`, JSON.stringify({ ko: clip(v, 4000) }), now)));
      return json({ ok: items.length });
    }
    /* 시험 열쇠: 프롬프트 + 입력 → AI 답(JSON) 그대로 (낱말 뜻 검사 · 사전 번역용) */
    if (body.step === 'lab-raw' && (await isLab(request))) {
      try {
        if (GEMX.d !== pday()) await gemLoadOut(env);
        const models = (Array.isArray(body.models) ? body.models : LIT_MODELS).map(String).filter(m => /^(gemini|gemma)-/.test(m) || CF_MODELS_LAB.includes(m)).slice(0, 6);   // v2.1.16+ 시험 열쇠: Cloudflare 무료 AI도 시험
        const r = await intoLLM(env, clip(body.sys, 16000), clip(body.input, 200000), { max_tokens: Math.min(Number(body.max) || 12000, 30000), effort: ['low', 'medium', 'high'].includes(body.effort) ? body.effort : 'medium', models: models.length ? models : LIT_MODELS, stream: !!body.stream, gthink: ['minimal', 'high'].includes(body.gthink) ? body.gthink : '' });
        return json({ out: r.out, model: r.model, ms: r.ms, usage: r.usage, tries: r.tries });
      } catch (e) { return json({ error: String(e?.message || e).slice(0, 400), tries: e?.tries || [] }, 502); }
    }
    /* 시험 열쇠: 쓸 수 있는 구글 모델 목록 (몫이 따로인 좋은 모델 찾기) */
    if (body.step === 'lab-models' && (await isLab(request))) {
      try {
        if (GEMX.d !== pday()) await gemLoadOut(env);
        const out = []; let tok = '';
        for (let i = 0; i < 5; i++) {
          const r = await fetch(GEMINI_URL.replace(/models\/$/, 'models') + '?pageSize=200' + (tok ? '&pageToken=' + tok : ''), { headers: { 'x-goog-api-key': env.GEMINI_KEY } });
          const j = await r.json();
          for (const m of j.models || []) out.push({ n: m.name, d: m.displayName, in: m.inputTokenLimit, out: m.outputTokenLimit, g: m.supportedGenerationMethods, t: !!m.thinking });
          tok = j.nextPageToken; if (!tok) break;
        }
        return json({ models: out, out_today: [...(GEMX?.s || [])] });
      } catch (e) { return json({ error: String(e?.message || e).slice(0, 300) }, 500); }
    }
    /* 시험 열쇠: 미리 만들기 · 직역 켜고 끄기 (poff · loff · ppause) */
    /* v2.1.14 📍 단락 배경 지우기 (시험 열쇠만): dry = 지우기 전에 백업용으로 읽기 (off 부터 n 개씩) · 아니면 지움 */
    if (body.step === 'para-purge' && (await isLab(request)) && (await dbOn(env))) {
      const pat = '*|g[23]|p|[0-9]*';   // 📍 만 (v190|p|책.장 = 틴데일 장 소개는 다른 기능 → 지우면 안 됨)
      if (body.dry) {
        const off = Math.max(0, Number(body.off) || 0), n = Math.min(200, Math.max(1, Number(body.n) || 100));
        const tot = await env.DB.prepare('SELECT COUNT(*) AS c FROM ai WHERE k GLOB ?').bind(pat).first();
        const rs = await env.DB.prepare('SELECT k, v, t FROM ai WHERE k GLOB ? ORDER BY k LIMIT ? OFFSET ?').bind(pat, n, off).all();
        return json({ total: tot?.c || 0, rows: rs.results || [] });
      }
      const r = await env.DB.prepare('DELETE FROM ai WHERE k GLOB ?').bind(pat).run();
      const left = await env.DB.prepare('SELECT COUNT(*) AS c FROM ai WHERE k GLOB ?').bind(pat).first();
      return json({ deleted: r?.meta?.changes ?? null, left: left?.c || 0 });
    }
    if (body.step === 'lab-meta' && (await isLab(request))) {
      const out = {};
      for (const k of ['poff', 'loff', 'ppause', 'pstop', 'ln', 'lwn', 'ldone', 'qoff', 'qpos']) {
        if (body.set && typeof body.set[k] === 'string') await metaSet(env, k, clip(body.set[k], 200));
        out[k] = await metaGet(env, k);
      }
      return json(out);
    }
    if (body.step === 'lit-redo' && (await isLab(request))) {
      // v1.3.17: 고장 난 직역이나 빈 직역을 지우고 다시 만들게 함 {b, c, vs:[절...]} · lpos 를 그 장까지 되돌림
      try {
        const b = Number(body.b), c = Number(body.c);
        const vs = (Array.isArray(body.vs) ? body.vs : []).map(Number).filter(v => v >= 1 && v <= 200).slice(0, 80);
        const at = LIT_ORDER.findIndex(([x, y]) => x === b && y === c);
        if (at < 0 || !vs.length || !(await dbOn(env))) return json({ error: 'bad' }, 400);
        const ks = vs.map(v => litKey(b, c, v));
        await env.DB.prepare(`DELETE FROM ai WHERE k IN (${ks.map(() => '?').join(',')})`).bind(...ks).run();
        const pos = Number(await metaGet(env, 'lpos')) || 0;
        if (at < pos) await metaSet(env, 'lpos', at);
        return json({ ok: 1, deleted: vs.length, lpos: Math.min(pos, at) });
      } catch (e) { return json({ error: String(e?.message || e).slice(0, 200) }, 500); }
    }
    if (body.step === 'lit-doubt' && (await isLab(request))) {
      // v2.0.4: "의문" 절 목록 (검사 두 번 중 한 번만 틀렸다고 한 절) · 시험 열쇠로만 · 읽기만 함
      try {
        if (!(await dbOn(env))) return json({ v: [] });
        const r = await env.DB.prepare("SELECT k, v FROM ai WHERE k >= ? AND k < ? AND (v LIKE '%\"q\":\"%' OR v LIKE '%\"rd\":1%') LIMIT 400").bind(LIT_P, `${CACHE_VER}|lt2}`).all();
        const v = [];
        for (const row of r.results || []) { try { const x = JSON.parse(row.v); if (x.q || x.rd) v.push({ k: row.k.split('|').pop(), lit: x.lit || '', q: x.q || '', m: x.m || '', qc: x.qc || '', qbad: x.qbad || '', rd: x.rd || 0, old: x.old || '', qfail: x.qfail || '' }); } catch { /* */ } }
        return json({ v });
      } catch (e) { return json({ error: String(e?.message || e).slice(0, 200) }, 500); }
    }
    if (body.step === 'lit-try' && (await isLab(request))) {
      try {
        const b = Number(body.b), c = Number(body.c), d = await litChapData(env, b, c);
        if (!d) return json({ error: 'no data' }, 404);
        const vs = (Array.isArray(body.vs) ? body.vs : [1]).map(Number).filter(v => v >= 1 && v <= d.v.length).slice(0, 12);
        const force = Array.isArray(body.models) ? body.models.filter(m => /^gemini-[\w.-]+$/.test(m)).slice(0, 2) : null;
        const res = await litChunk(env, d, c, vs, force);
        if (body.save && (await dbOn(env))) for (const v of vs) if (res[v]) await sharedPut(env, litKey(b, c, v), res[v]);
        return json({ res });
      } catch (e) { return json({ error: String(e?.message || e).slice(0, 400), tries: e?.tries || [] }, 502); }
    }
    if (/^into-/.test(body.step)) {
      const ck = clip(body.ck, 80).replace(/[^\w.,|:-]/g, '');
      if (!ck) return json({ error: '잘못된 요청' }, 400);
      const IK = s => `${CACHE_VER}|${s}|${ck}`;   // v1.3.7 i1~i3 · v1.3.8 j2·j3 는 쓰지 않음 (품질이 낮아 버림)
      if (body.step === 'into-chap') return intoChap(env, body);
      if (body.step === 'into-get') {
        const hit = (await dbOn(env)) ? await sharedGet(env, IK('g3')) : null;
        return json(hit ? { ...hit, shared: true } : { miss: true });
      }
      const lab = await isLab(request);
      const ov = { ...(await intoCfg(env)), ...(lab && body.lab && typeof body.lab === 'object' ? body.lab : {}) };
      if (lab) {   // 시험: 저장 없이 바로 · 설정 바꾸기 · 저장된 것 지우기
        const show = async f => { try { return json(await f()); } catch (e) { return json({ error: String(e?.message || e).slice(0, 400), tries: e?.tries || [] }, 502); } };
        if (body.step === 'into-w') return show(() => doIntoWrite(env, body, ov, true));
        if (body.step === 'into-c') return show(() => doIntoCheck(env, body, ov));
        if (body.step === 'into-cfg') {
          if (body.cfg !== undefined && (await dbOn(env))) {
            if (body.cfg) await sharedPut(env, 'cfg|into', body.cfg);
            else await env.DB.prepare('DELETE FROM ai WHERE k = ?').bind('cfg|into').run();
          }
          return json({ cfg: await intoCfg(env), spent: (await dbOn(env)) ? await spentToday(env) : null, gemini: !!env.GEMINI_KEY });
        }
        if (body.step === 'into-del' && (await dbOn(env))) {
          const ks = ['i1', 'i2', 'i3', 'j2', 'j3', 'k2', 'k3', 'g2', 'g3'].map(IK);
          for (const k of ks) await env.DB.prepare('DELETE FROM ai WHERE k = ?').bind(k).run();
          return json({ deleted: ks });
        }
      }
      // v2.1.14 📍 이 단락의 배경은 없앰 (사용자 12/20) → 업데이트 안 한 폰이 물어도 새로 만들지 않음
      if (ck.startsWith('p|') && (body.step === 'into-w' || body.step === 'into-c')) return json({ error: '📍 이 단락의 배경은 없앴습니다 · 앱을 업데이트해 주세요' }, 410);
      if (body.step === 'into-w') return grounded(env, request, `g2|${ck}`, () => doIntoWrite(env, body, ov), r => intoHas(r.card));
      if (body.step === 'into-c') return grounded(env, request, `g3|${ck}`, () => doIntoCheck(env, body, ov), r => intoHas(r.card) && !r.unchecked, { free: true });
      return json({ error: '잘못된 요청' }, 400);
    }
    if (body.step === 'plain') {
      if (easyPts(body.pts).length < 2) return json({ plain: [], why: null });
      return grounded(env, request, `${clip(body.ck, 160)}`, () => doPlain(env, body), r => r.plain.length >= 1, { free: true });
    }
    if (body.step === 'easy') {
      if (easyPts(body.pts).length < 2) return json({ lines: [] });
      return grounded(env, request, `${clip(body.ck, 160)}`, () => doEasy(env, body), r => r.lines.length > 0, { free: true });
    }

    if (body.step === 'topic') {
      const verses = (Array.isArray(body.verses) ? body.verses : []).slice(0, 200);
      const paras = !!body.paras;
      // 단락 요약을 만들 때는 본문을 더 많이 읽음
      const per = paras ? (verses.length > 80 ? 90 : 260) : (verses.length > 60 ? 50 : 120);
      const text = verses.map((t, i) => `${i + 1} ${clip(t, per)}`).join('\n').slice(0, paras ? 13000 : 9000);
      const hs = (Array.isArray(body.heads) ? body.heads : []).slice(0, 40);
      const heads = hs.map(h => `${Number(h?.[0]) || 1}절 ${clip(h?.[1], 80)}`).join(' / ');
      const starts = [...new Set(hs.map(h => Number(h?.[0]) || 1))].join(', ');
      const ask = `${clip(body.book, 20)} ${Number(body.chapter) || 1}장 (모두 ${verses.length}절)\n단락 소제목: ${heads || '(없음)'}${paras ? `\n단락 시작 절: ${starts || '(없음)'}` : ''}\n\n본문:\n${text}`;
      if (paras) {
        let out = null;
        for (let tries = 0; tries < 2; tries++) {
          out = await runLLM(env, TOPIC_PARA_PROMPT, ask, { max_tokens: 7000 });
          const t = clip(out?.topic, 120).trim();
          if (t && !isSquashed(t) && Array.isArray(out?.paras) && out.paras.length) break;
        }
        const topic = clip(out?.topic, 120).trim();
        const list = (Array.isArray(out?.paras) ? out.paras : []).slice(0, 40)
          .map(x => ({ v: Number(x?.v) || 0, sum: clip(x?.sum, 600).trim() })).filter(x => x.v > 0 && x.sum);
        if (!topic || isSquashed(topic) || !list.length) return json({ error: 'AI가 단락 요약을 쓰지 못했습니다' }, 502);
        return json({ topic, paras: list });
      }
      // 가끔 AI가 띄어쓰기 없이 붙여 쓰는 경우가 있어, 그러면 한 번 더 요청
      let topic = '';
      for (let tries = 0; tries < 2; tries++) {
        const out = await runLLM(env, TOPIC_PROMPT, ask);
        topic = clip(out.topic, 120).trim();
        if (!topic || !isSquashed(topic)) break;
        if (tries === 1) topic = '';
      }
      if (!topic) return json({ error: 'AI가 주제를 쓰지 않았습니다' }, 502);
      return json({ topic });
    }
    if (body.step === 'verse') {
      const out = await runLLM(env, VERSE_PROMPT,
        `구절: ${q}\n${clip(body.text, 3000)}\n\n다른 번역:\n${clip(body.others, 3000) || '(없음)'}\n\n앞뒤 본문(참고):\n${clip(body.around, 3000)}\n\n고전 주석 발췌(영어 원문):\n${sourcesText(body.sources)}`,
        { max_tokens: 12000 });
      const arr = (x, n) => (Array.isArray(x) ? x : []).slice(0, n);
      const res = {
        summary: clip(out.summary, 1200),
        background: clip(out.background, 1500),
        commentators: arr(out.commentators, 8).map(c => ({ who: clip(c?.who, 40), point: clip(c?.point, 2500) })).filter(c => c.who && c.point),
        questions: arr(out.questions, 6).map(x => ({ q: clip(x?.q, 300), a: clip(x?.a, 2000) })).filter(x => x.q && x.a),
        debates: arr(out.debates, 4).map(d => ({
          issue: clip(d?.issue, 300),
          views: arr(d?.views, 4).map(v => ({ view: clip(v?.view, 800), who: clip(v?.who, 80), why: clip(v?.why, 800) })).filter(v => v.view),
        })).filter(d => d.issue && d.views.length),
        links: arr(out.links, 8).map(l => ({ ref: clip(l?.ref, 40), why: clip(l?.why, 600) })).filter(l => l.ref),
      };
      if (!res.summary && !res.questions.length) return json({ error: 'AI가 해설을 쓰지 못했습니다. 다시 시도해 주세요' }, 502);
      return json(res);
    }
    if (typeof body.step === 'string' && body.step.startsWith('chap-')) {
      const head = `${clip(body.q, 40)} (모두 ${Number(body.count) || 0}절)\n단락 소제목: ${clip(body.heads, 1500) || '(없음)'}`;
      const text = clip(body.text, 12000);
      const arr = (x, n) => (Array.isArray(x) ? x : []).slice(0, n);
      if (body.step === 'chap-flow') {
        const out = await runLLM(env, CHAP_FLOW_PROMPT,
          `${head}\n\n앞 장 끝: ${clip(body.prev, 500) || '(없음 — 책의 처음)'}\n다음 장 처음: ${clip(body.next, 500) || '(없음 — 책의 끝)'}\n\n책 소개:\n${clip(body.bookinfo, 1200) || '(없음)'}\n\n본문:\n${text}`,
          { max_tokens: 4000 });
        const res = {
          flow: arr(out.flow, 9).map(f => ({ from: Number(f?.from) || 0, to: Number(f?.to) || 0, title: clip(f?.title, 80), gist: clip(f?.gist, 800) })).filter(f => f.from && f.title),
          key: arr(out.key, 3).map(k => ({ v: Number(k?.v) || 0, why: clip(k?.why, 600) })).filter(k => k.v),
          prev: clip(out.prev, 800), next: clip(out.next, 800),
        };
        if (!res.flow.length) return json({ error: 'AI가 흐름을 쓰지 못했습니다' }, 502);
        return json(res);
      }
      if (body.step === 'chap-hard') {
        const out = await runLLM(env, CHAP_HARD_PROMPT,
          `${head}\n\n본문:\n${text}\n\n고전 주석 발췌(영어 원문, 일부):\n${sourcesText(body.sources)}`,
          { max_tokens: 11000 });
        const res = {
          hard: arr(out.hard, 7).map(x => ({ q: clip(x?.q, 300), a: clip(x?.a, 3000) })).filter(x => x.q && x.a),
          canon: arr(out.canon, 9).map(l => ({ ref: clip(l?.ref, 40), why: clip(l?.why, 900) })).filter(l => l.ref),
        };
        if (!res.hard.length && !res.canon.length) return json({ error: 'AI가 내용을 쓰지 못했습니다' }, 502);
        return json(res);
      }
      if (body.step === 'chap-comm') {
        const who = clip(body.who, 40);
        const out = await runLLM(env, CHAP_COMM_PROMPT,
          `${head}\n\n주석: ${who}\n발췌(영어 원문):\n${clip(body.source, 6800)}`,
          { max_tokens: 5000 });
        return json({ who, point: clip(out.point, 3500) });
      }
    }
    if (body.step === 'verse-core') {
      const out = await runLLM(env, VERSE_CORE_PROMPT,
        `구절: ${q}\n${clip(body.text, 3000)}\n\n다른 번역:\n${clip(body.others, 3000) || '(없음)'}\n\n앞뒤 본문(참고):\n${clip(body.around, 3000)}`,
        { max_tokens: 3000 });
      const res = {
        summary: clip(out.summary, 1200),
        background: clip(out.background, 1500),
        links: (Array.isArray(out.links) ? out.links : []).slice(0, 8).map(l => ({ ref: clip(l?.ref, 40), why: clip(l?.why, 600) })).filter(l => l.ref),
      };
      if (!res.summary) return json({ error: 'AI가 해설을 쓰지 못했습니다. 다시 시도해 주세요' }, 502);
      return json(res);
    }
    if (body.step === 'verse-links') {
      const out = await runLLM(env, VERSE_LINKS_PROMPT,
        `구절: ${q}\n${clip(body.text, 3000)}\n\n앞뒤 본문(참고):\n${clip(body.around, 3000)}`,
        { max_tokens: 3000 });
      const links = (Array.isArray(out.links) ? out.links : []).slice(0, 8).map(l => ({ ref: clip(l?.ref, 40), why: clip(l?.why, 600) })).filter(l => l.ref);
      return json({ links });
    }
    if (body.step === 'verse-qa') {
      const out = await runLLM(env, VERSE_QA_PROMPT,
        `구절: ${q}\n${clip(body.text, 3000)}\n\n다른 번역:\n${clip(body.others, 3000) || '(없음)'}\n\n앞뒤 본문(참고):\n${clip(body.around, 3000)}\n\n고전 주석 발췌(영어 원문):\n${sourcesText(body.sources)}`,
        { max_tokens: 8000 });
      const arr = (x, n) => (Array.isArray(x) ? x : []).slice(0, n);
      const res = {
        questions: arr(out.questions, 6).map(x => ({ q: clip(x?.q, 300), a: clip(x?.a, 2000) })).filter(x => x.q && x.a),
        debates: arr(out.debates, 4).map(d => ({
          issue: clip(d?.issue, 300),
          views: arr(d?.views, 4).map(v => ({ view: clip(v?.view, 800), who: clip(v?.who, 80), why: clip(v?.why, 800) })).filter(v => v.view),
        })).filter(d => d.issue && d.views.length),
      };
      if (!res.questions.length) return json({ error: 'AI가 궁금증 풀이를 쓰지 못했습니다' }, 502);
      return json(res);
    }
    if (body.step === 'verse-comm') {
      const who = clip(body.who, 40);
      const out = await runLLM(env, VERSE_COMM_PROMPT,
        `구절: ${q}\n${clip(body.text, 2000)}\n\n앞뒤 본문(참고):\n${clip(body.around, 1500)}\n\n주석: ${who}\n발췌(영어 원문):\n${clip(body.source, 5000)}`,
        { max_tokens: 4000 });
      return json({ who, point: clip(out.point, 2500) });
    }
    if (body.step === 'verse-extra') {
      const out = await runLLM(env, VERSE_EXTRA_PROMPT,
        `구절: ${q}\n${clip(body.text, 3000)}\n\n앞뒤 본문(참고):\n${clip(body.around, 3000)}\n\n책 소개:\n${clip(body.bookinfo, 1200) || '(없음)'}`,
        { max_tokens: 5000 });
      const res = {
        bookflow: clip(out.bookflow, 1500),
        modern: (Array.isArray(out.modern) ? out.modern : []).slice(0, 5).map(c => ({ who: clip(c?.who, 40), point: clip(c?.point, 1200) })).filter(c => c.who && c.point),
      };
      if (!res.bookflow && !res.modern.length) return json({ error: 'AI가 내용을 쓰지 못했습니다' }, 502);
      return json(res);
    }
    if (body.step === 'verse-ask') {
      const question = clip(body.question, 500).trim();
      if (!question) return json({ error: '질문이 비어 있습니다' }, 400);
      const out = await runLLM(env, VERSE_ASK_PROMPT,
        `구절: ${q}\n${clip(body.text, 3000)}\n\n앞뒤 본문(참고):\n${clip(body.around, 3000)}\n\n앞서 나눈 내용:\n${clip(body.brief, 2500) || '(없음)'}\n\n고전 주석 발췌(영어 원문):\n${sourcesText(body.sources)}\n\n질문: ${question}`,
        { max_tokens: 6000 });
      const answer = clip(out.answer, 4000).trim();
      if (!answer) return json({ error: 'AI가 답을 쓰지 못했습니다' }, 502);
      return json({ answer, refs: (Array.isArray(out.refs) ? out.refs : []).slice(0, 8).map(r => clip(r, 40)).filter(Boolean) });
    }
    if (body.step === 'lexicon') {
      const out = await runLLM(env, LEX_PROMPT, `구절: ${q}\n${clip(body.text, 3000)}`);
      return json({
        words: (Array.isArray(out.words) ? out.words : []).slice(0, 10)
          .map(w => ({ w: clip(w?.w, 40), mean: clip(w?.mean, 200), note: clip(w?.note, 400) })).filter(w => w.w && w.mean),
        names: (Array.isArray(out.names) ? out.names : []).slice(0, 10)
          .map(n => ({ name: clip(n?.name, 40), kind: clip(n?.kind, 10), desc: clip(n?.desc, 800), refs: (Array.isArray(n?.refs) ? n.refs : []).slice(0, 5).map(r => clip(r, 30)) }))
          .filter(n => n.name && n.desc),
      });
    }
    if (body.step === 'term') {
      const out = await runLLM(env, TERM_PROMPT, `물어본 말: ${q}\n(읽던 본문: ${clip(body.where, 40)})`);
      return json({
        title: clip(out.title, 40) || q, kind: clip(out.kind, 10), desc: clip(out.desc, 1500),
        refs: (Array.isArray(out.refs) ? out.refs : []).slice(0, 6).map(r => clip(r, 30)),
      });
    }
    if (body.step === 'background') {
      const heads = (Array.isArray(body.heads) ? body.heads : []).slice(0, 30)
        .map(h => `${Number(h?.[0]) || 1}절 ${clip(h?.[1], 80)}`).join(' / ');
      const out = await runLLM(env, BG_PROMPT,
        `${clip(body.book, 20)} ${Number(body.chapter) || 1}장\n단락 소제목: ${heads || '(없음)'}\n${clip(body.prev, 400)}\n\n본문:\n${clip(body.text, 8000)}`);
      return json({
        summary: clip(out.summary, 800), era: clip(out.era, 200), place: clip(out.place, 200),
        people: clip(out.people, 300), flow: clip(out.flow, 600),
        key: (Array.isArray(out.key) ? out.key : []).slice(0, 3).map(k => ({ v: Number(k?.v) || 0, why: clip(k?.why, 300) })),
      });
    }
    if (body.step === 'original') {
      // 신약(b>=39) 구절은 /data/mp-label.json 기준 A·B 라벨 절에서 AI 원어 해설 생성 (C 절은 건너뜀, 자료 없으면 기본 허용) + D1 절 단위 캐시(or1|b.c.v)
      let bNum = Number(body.b), cNum = Number(body.c), vNum = Number(body.v);
      if (!(bNum >= 0 && cNum > 0 && vNum > 0) && typeof q === 'string') {
        const m = q.trim().match(/^(.+?)\s+(\d+):(\d+)$/);
        const kb = typeof KO_NAME !== 'undefined' ? KO_NAME : (typeof KBOOKS !== 'undefined' ? KBOOKS : null);
        if (m && kb) {
          const bi = kb.indexOf(m[1].trim());
          if (bi >= 0) { bNum = bi; cNum = Number(m[2]); vNum = Number(m[3]); }
        }
      }
      try {
        if (!globalThis._MP_LABEL && env?.ASSETS) {
          const lr = await env.ASSETS.fetch(new URL('/data/mp-label.json', request.url));
          if (lr.ok) globalThis._MP_LABEL = await lr.json();
        }
        if (bNum >= 39 && cNum > 0 && vNum > 0 && globalThis._MP_LABEL) {
          const lbl = globalThis._MP_LABEL[`${bNum}_${cNum}_${vNum}`];
          if (lbl && lbl !== 'A' && lbl !== 'B') {
            return json({ skip: true, label: lbl, summary: '', words: [], points: [] });
          }
        }
      } catch {}
      const origKey = (bNum >= 0 && cNum > 0 && vNum > 0 && (await dbOn(env))) ? `or1|${bNum}.${cNum}.${vNum}` : '';
      if (origKey) {
        const hit = await sharedGet(env, origKey);
        if (hit && !hit.skip && !hit.error && (hit.summary || (Array.isArray(hit.words) && hit.words.length) || (Array.isArray(hit.points) && hit.points.length))) {
          return json({ ...hit, shared: true });
        }
      }
      const words = (Array.isArray(body.words) ? body.words : []).slice(0, 120);
      const list = words.map(w =>
        `${Number(w.i)}. ${clip(w.w, 40)} [${clip(w.tr, 40)}] "${clip(w.en, 60)}" ${clip(w.s, 12)} / ${clip(w.g, 80)}${w.lemma ? ` / 사전형 ${clip(w.lemma, 40)}=${clip(w.lg, 60)}` : ''}`,
      ).join('\n');
      const out = await runLLM(env, ORIGINAL_PROMPT,
        `구절: ${q} (${clip(body.lang, 10)})\n개역개정: ${clip(body.korean, 600)}\n\n원문 단어:\n${list}`);
      const res = {
        summary: clip(out.summary, 1500),
        words: (Array.isArray(out.words) ? out.words : []).slice(0, 120).map(w => ({
          i: Number(w?.i), ko: clip(w?.ko, 80), pron: clip(w?.pron, 40), note: clip(w?.note, 500),
        })),
        points: (Array.isArray(out.points) ? out.points : []).slice(0, 5)
          .map(p => ({ title: clip(p?.title, 80), body: clip(p?.body, 900) })),
      };
      if (origKey && (res.summary || res.words.length > 0 || res.points.length > 0)) {
        await sharedPut(env, origKey, res);
      }
      return json(res);
    }
    if (body.step === 'find') {
      const cands = (Array.isArray(body.candidates) ? body.candidates : []).slice(0, 10)
        .map(c => `- ${clip(c.ref, 30)} ${clip(c.text, 300)}`).join('\n');
      const out = await runLLM(env, FIND_PROMPT, `질문: ${q}\n\n앱 검색 후보:\n${cands || '(없음)'}`);
      return json({
        corrected: clip(out.corrected, 400),
        refs: (Array.isArray(out.refs) ? out.refs : []).slice(0, 6).map(r => clip(r, 40)),
      });
    }
    if (body.step === 'explain') {
      const verses = (Array.isArray(body.verses) ? body.verses : []).slice(0, 16)
        .map(v => `- ${clip(v.ref, 30)}: ${clip(v.text, 400)}`).join('\n');
      const corrected = clip(body.corrected, 400);
      const out = await runLLM(env, EXPLAIN_PROMPT,
        `원래 질문(음성 입력): ${q}\n고친 질문: ${corrected || q}\n\n확인된 구절:\n${verses || '(없음)'}`);
      return json({
        matches: (Array.isArray(out.matches) ? out.matches : []).slice(0, 5).map(r => clip(r, 40)),
        intro: '', interpretation: '', points: [],
      });
    }
    return json({ error: '알 수 없는 요청' }, 400);
  } catch (e) {
    const msg = String(e?.message || e);
    if (/neuron|quota|limit|4006|exceeded/i.test(msg)) {
      return json({ error: '오늘 무료 AI 사용량을 다 썼습니다. 이미 만들어진 해설은 계속 볼 수 있고, 새 해설은 내일 다시 만들 수 있습니다.' }, 429);
    }
    return json({ error: 'AI 답변 실패: ' + msg.slice(0, 200) }, 502);
  }
}

/* ================================================================
   🌙 저녁 미리 만들기 (Cron · v1.9.5)
   무료 AI 사용량(하루 10,000 뉴런)은 한국 시간 오전 9시(미국 동부 저녁 8시, 겨울엔 7시)에
   새로 채워집니다. 그 직전 한 시간(UTC 23시) 동안 5분마다 깨어나, 그날 남은 양으로
   ① 사람들이 읽은 장의 "다음 장" → ② 많이 읽는 책 순서로
   배경 · (하루 최대 3개) 장 깊은 해설을 미리 만들어 D1에 넣어 둡니다. (v1.9.6: 단락 요약 없앰)
   - 만드는 방법은 폰이 부를 때와 똑같습니다 (주석 원문에서 고르고 번역만, 서버가 원문 확인).
   - 그날 쓴 양이 STOP(8,500)을 넘으면 바로 멈춥니다. 실패해도 다음 날 다시 시도.
   ================================================================ */
const CRON_STOP = 8500;          // 하루 10,000 가운데 여기까지만 (사람들이 쓸 몫 남김)
const CRON_DEEP_PER_DAY = 3;     // 장 깊은 해설은 하루 최대 3개
const CRON_CALLS = 6;            // 한 번 깨어날 때 AI 호출 최대 횟수
const CH = [50,40,27,36,34,24,21,4,31,24,22,25,29,36,10,13,10,42,150,31,12,8,66,52,5,48,12,14,3,9,1,4,7,3,3,3,2,14,4,28,16,24,21,28,16,16,13,6,6,4,4,5,3,6,4,3,1,13,5,5,3,5,1,1,1,22];
const KO_NAME = ['창세기','출애굽기','레위기','민수기','신명기','여호수아','사사기','룻기','사무엘상','사무엘하','열왕기상','열왕기하','역대상','역대하','에스라','느헤미야','에스더','욥기','시편','잠언','전도서','아가','이사야','예레미야','예레미야애가','에스겔','다니엘','호세아','요엘','아모스','오바댜','요나','미가','나훔','하박국','스바냐','학개','스가랴','말라기',
  '마태복음','마가복음','누가복음','요한복음','사도행전','로마서','고린도전서','고린도후서','갈라디아서','에베소서','빌립보서','골로새서','데살로니가전서','데살로니가후서','디모데전서','디모데후서','디도서','빌레몬서','히브리서','야고보서','베드로전서','베드로후서','요한일서','요한이서','요한삼서','유다서','요한계시록'];
const USFM_ = ['GEN','EXO','LEV','NUM','DEU','JOS','JDG','RUT','1SA','2SA','1KI','2KI','1CH','2CH','EZR','NEH','EST','JOB','PSA','PRO','ECC','SNG','ISA','JER','LAM','EZK','DAN','HOS','JOL','AMO','OBA','JON','MIC','NAM','HAB','ZEP','HAG','ZEC','MAL',
  'MAT','MRK','LUK','JHN','ACT','ROM','1CO','2CO','GAL','EPH','PHP','COL','1TH','2TH','1TI','2TI','TIT','PHM','HEB','JAS','1PE','2PE','1JN','2JN','3JN','JUD','REV'];
// 많이 읽는 책 순서: 복음서 → 사도행전 → 로마서 → 창세기 → 시편 → 요한일서·에베소서·빌립보서·히브리서·야고보서 … → 나머지
const POP_FIRST = [39, 40, 41, 42, 43, 44, 0, 18, 61, 48, 49, 57, 58, 47, 50, 45, 46, 1, 19, 22, 51, 52, 53, 54, 55, 56, 59, 60, 62, 63, 64, 65];
const POPULAR = [...POP_FIRST, ...CH.map((_, i) => i).filter(i => !POP_FIRST.includes(i))];
const POP_LIST = POPULAR.flatMap(b => Array.from({ length: CH[b] }, (_, i) => [b, i + 1]));
// 앱(study.ts)의 COMMENTARIES 와 같아야 저장 열쇠가 맞습니다
const CRON_COMMS = [
  { id: 'john-calvin', name: '칼빈 주석', fb: { id: 'matthew-henry', name: '매튜 헨리 주석' } },
  { id: 'tyndale', name: '틴데일 스터디 노트' },
  { id: 'keil-delitzsch', name: '카일·델리취 주석', ot: true },
  { id: 'jamieson-fausset-brown', name: 'JFB 주석', nt: true },
];
const HELLOAO = 'https://bible.helloao.org/api';

/* ---- 하루 AI 사용량 (뉴런) 어림 — Cloudflare 요금표 기준 ---- */
const RATE = { '@cf/deepseek-ai/deepseek-v4.1-flash-1017': [27.273, 109.091], '@cf/openai/gpt-oss-120b': [31.818, 68.182], '@cf/meta/llama-4-scout-17b-16e-instruct': [24.545, 77.273] };  // 1천 토큰당 [입력, 출력]
// 저녁 작업 중일 때만 씀: 바깥 요청(D1·fetch·AI) 수와 AI 사용량을 모아 둠 (무료: 한 번에 50개까지)
let CRON = null;
function neuronsOf(model, r, inChars, outChars) {
  const [ri, ro] = RATE[model] || [31.818, 68.182];
  const u = r?.usage || {};
  const tin = Number(u.prompt_tokens) || inChars / 2.5;
  const tout = Number(u.completion_tokens) || outChars / 1.5 + 800;   // 생각(추론) 몫을 넉넉히
  return (tin * ri + tout * ro) / 1000;
}
async function addSpend(env, n) {
  if (CRON) { CRON.spend += n; return; }   // 저녁 작업은 끝날 때 한 번에 적음
  if (!env.DB || !n) return;
  try { await env.DB.prepare('INSERT INTO spend (d, n) VALUES (?, ?) ON CONFLICT(d) DO UPDATE SET n = n + excluded.n').bind(today(), n).run(); } catch { /* 무시 */ }
}
async function spentToday(env) {
  try { const r = await env.DB.prepare('SELECT n FROM spend WHERE d = ?').bind(today()).first(); return Number(r?.n) || 0; } catch { return 0; }
}
async function metaGet(env, k) {
  try { const r = await env.DB.prepare('SELECT v FROM meta WHERE k = ?').bind(k).first(); return r ? r.v : null; } catch { return null; }
}
async function metaSet(env, k, v) {
  try { await env.DB.prepare('INSERT OR REPLACE INTO meta (k, v) VALUES (?, ?)').bind(k, String(v)).run(); } catch { /* 무시 */ }
}
async function markPre(env, k, t) {
  try { await env.DB.prepare('INSERT OR REPLACE INTO pre (k, t) VALUES (?, ?)').bind(k, t).run(); } catch { /* 무시 */ }
}

/* ---- 읽은 장 기록 (폰이 한 장을 5초 넘게 펴 두면 알려 줌 · 장 번호만, 사람 정보 없음) ---- */
async function noteRead(env, ck) {
  const k = clip(ck, 10);
  const m = k.match(/^(\d{1,2})\.(\d{1,3})$/);
  if (!m || +m[1] > 65 || +m[2] < 1 || +m[2] > CH[+m[1]] || !(await dbOn(env))) return;
  try { await env.DB.prepare('INSERT OR REPLACE INTO reads (k, t) VALUES (?, ?)').bind(k, Date.now()).run(); } catch { /* 무시 */ }
}
const nextOf = (b, c) => (c < CH[b] ? [b, c + 1] : b < 65 ? [b + 1, 1] : null);

/* ---- helloao 자료 받기 (크면 건너뜀 — 무료 Worker 는 CPU 10ms 제한) ---- */
async function getJson(url, maxBytes = 400000) {
  if (CRON) CRON.sub++; else if (CRONP) CRONP.sub++;
  const r = await fetch(url);
  if (!r.ok) return null;
  const t = await r.text();
  if (t.length > maxBytes) return null;
  try { return JSON.parse(t); } catch { return null; }
}
function itemTextW(it) {
  return (it?.content || []).map(x => (typeof x === 'string' ? x : x?.text || '')).join('\n');
}
const LATIN_W = /\b(est|et|qui|quae|quod|non|sed|enim|nos|nobis|ut|per|autem|sunt|cum|ad|Dei|Christi|in|Deus|esse|nisi|vel|atque)\b/g;
function isLatinW(p) { const w = p.split(/\s+/).length; return w > 8 && (p.match(LATIN_W)?.length || 0) / w > 0.18; }
function cleanParas(raw) {
  return raw.replace(/\[\d+\]/g, '').replace(/[ \t]+/g, ' ').split(/\n\s*\n/).map(p => p.trim())
    .filter(p => p.length > 30 && !isLatinW(p) && !(/^\d+\.\s/.test(p) && p.length < 350) && !/^[A-Z][a-z]+ \d+:\d+(-\d+)?$/.test(p))
    .join('\n');
}
/** 앱의 chapterExcerpt 와 같은 방식(장 전체에서 고르게)이지만, 고를 부분만 손질해서 CPU를 아낌 */
function cronExcerpt(items, max) {
  const its = items.filter(i => typeof i.number === 'number').sort((a, b) => a.number - b.number)
    .map(it => ({ n: it.number, raw: itemTextW(it) })).filter(x => x.raw.length > 30);
  if (!its.length) return '';
  const rawTotal = its.reduce((n, x) => n + x.raw.length, 0);
  if (rawTotal <= max * 1.3) {
    const all = its.map(x => ({ n: x.n, t: cleanParas(x.raw) })).filter(x => x.t.length > 30);
    const total = all.reduce((n, x) => n + x.t.length, 0);
    if (total <= max) return all.map(x => `(${x.n}절~) ${x.t}`).join('\n\n');
  }
  const k = Math.max(1, Math.min(its.length, Math.floor(max / 350)));
  const per = Math.floor(max / k);
  const out = [];
  let j = 0;
  for (let i = 0; i < k && j < its.length; i++) {
    j = Math.max(j, Math.floor(i * its.length / k));
    // 라틴어 본문 등으로 비면 다음 항목으로
    for (; j < its.length; j++) {
      const t0 = cleanParas(its[j].raw.slice(0, per * 4));
      if (t0.length <= 30) continue;
      let t = t0.slice(0, per);
      const cut = Math.max(t.lastIndexOf('. '), t.lastIndexOf('; '));
      if (t0.length > per && cut > per * 0.5) t = t.slice(0, cut + 1);
      out.push(`(${its[j].n}절~) ${t}${t0.length > t.length || its[j].raw.length > per * 4 ? ' …' : ''}`);
      j++;
      break;
    }
  }
  return out.join('\n\n');
}
/* 책 소개 나누기 (앱 study.ts 와 같음) */
function introSectionsW(t) {
  const ps = t.split(/\n\s*\n/).map(x => x.trim()).filter(Boolean);
  const out = [];
  let cur = { h: '', ps: [] };
  for (const x of ps) {
    if (x.length < 50 && !/[.:;,]$/.test(x) && !x.startsWith('•')) { out.push(cur); cur = { h: x, ps: [] }; }
    else cur.ps.push(x);
  }
  out.push(cur);
  return out;
}
function chapRangesW(x, eng) {
  const r = [];
  const add = (a, b) => r.push([+a, +(b || a)]);
  for (const m of x.matchAll(/\b(?:[Cc]hapters?|chs?|[Pp]salms?)\.? (\d+)(?:\s*[–-]\s*(\d+))?/g)) add(m[1], m[2]);
  if (eng) for (const m of x.matchAll(new RegExp(`\\b${eng} (\\d+)\\s*[–-]\\s*(\\d+)\\b(?!:)`, 'g'))) add(m[1], m[2]);
  for (const m of x.matchAll(/\((\d+):\d+(?:[–-](\d+)(?::(\d+))?)?/g)) r.push([+m[1], m[3] ? +m[2] : +m[1]]);
  return r;
}
const ENG_W = { GEN: 'Genesis', EXO: 'Exodus', LEV: 'Leviticus', NUM: 'Numbers', DEU: 'Deuteronomy', ISA: 'Isaiah', JER: 'Jeremiah', EZK: 'Ezekiel', DAN: 'Daniel', JOB: 'Job', PRO: 'Proverbs' };
function chapterParaW(t, book, c) {
  const sum = introSectionsW(t).find(x => /^summary/i.test(x.h));
  if (!sum) return null;
  let bi = -1, span = 1e9;
  const eng = ENG_W[USFM_[book]] || '';
  sum.ps.forEach((x, i) => {
    for (const [a, b] of chapRangesW(x, eng)) if (a <= c && c <= b && b - a < span) { span = b - a; bi = i; }
  });
  if (bi >= 0) {
    let lo = c, hi = c;
    for (const [a, b] of chapRangesW(sum.ps[bi], eng)) if (a <= c && c <= b && b - a >= hi - lo) { lo = a; hi = b; }
    return { text: sum.ps[bi], range: lo === hi ? `${lo}장` : `${lo}–${hi}장`, key: `q${bi}` };
  }
  const all = sum.ps.join('\n\n');
  return all.length > 80 ? { text: all.slice(0, 4000), range: '', key: `c${c}` } : null;
}
/** 본문(BSB 영어)과 그 소제목 — 궁금증 풀이에 본문 대신 넣음 (폰에서는 개역개정을 넣음) */
async function bsbChapter(book, c) {
  const j = await getJson(`${HELLOAO}/BSB/${USFM_[book]}/${c}.json`, 200000).catch(() => null);
  const heads = [], lines = [];
  for (const it of j?.chapter?.content || []) {
    if (it.type === 'heading') heads.push(itemTextW(it).trim());
    else if (it.type === 'verse') {
      if (heads.length && !heads[heads.length - 1].includes('절 ')) heads[heads.length - 1] = `${it.number}절 ${heads[heads.length - 1]}`;
      lines.push(`${it.number} ${itemTextW(it).replace(/\s+/g, ' ').trim().slice(0, 90)}`);
    }
  }
  return { heads, lines };
}
const chapLabel = (b, c) => `${KO_NAME[b]} ${c}${b === 18 ? '편' : '장'}`;
const keyOf = k => `${CACHE_VER}|${k}`;

/* ---- 무엇이 이미 있는지 한 번에 확인 ---- */
async function haveKeys(env, keys) {
  const has = new Set();
  for (let i = 0; i < keys.length; i += 45) {   // D1 은 한 질의에 값 100개까지 (두 표라 45개씩)
    const part = keys.slice(i, i + 45);
    const qs = part.map(() => '?').join(',');
    try {
      const r = await env.DB.prepare(`SELECT k FROM ai WHERE k IN (${qs}) UNION ALL SELECT k FROM pre WHERE k IN (${qs})`).bind(...part, ...part).all();
      for (const x of r.results || []) has.add(x.k);
    } catch { /* 무시 */ }
  }
  return has;
}
const SUM_BG_ON = false;   // v2.1.3 읽기 전 요약 · 장의 배경 미리 만들기 끔
const lightKeys = (b, c) => [`g:${b}.${c}`];   // v1.9.6: 단락 요약은 없앰 → 배경만
const deepKeys = (b, c) => [keyOf(`q|c|${b}.${c}`), `d:${b}.${c}`];
const lightDone = (has, b, c) => has.has(`g:${b}.${c}`);
const deepDone = (has, b, c) => has.has(keyOf(`q|c|${b}.${c}`)) || has.has(`d:${b}.${c}`);

/* ---- v1.4 📝 읽기 전 요약 (앱 study.ts 의 askChapSum / sumFocus 와 같게 · 키 x|s2|책.장) ----
   v1.3.4: 틴데일 노트에는 낱말·번역·사본 설명이 많아서, 그런 문장은 요약에서 뺌 (흐름만 남김) */
const SUM_TECH = /\b(literally|Greek|Hebrew|Aramaic|Septuagint|manuscripts?|could (refer|mean)|might (refer|mean|indicate)|may (refer|mean)|interpreters?|scholars?|translated|translation|the term|the word|this phrase|preposition|cp\.|see study note)\b/i;
function sumFilter(r) { return { ...r, items: (r.items || []).filter(x => !SUM_TECH.test(x.en || '')).slice(0, 3) }; }
const sumKeys = (b, c) => [keyOf(`x|s2|${b}.${c}`), `s2:${b}.${c}`];
const sumDone = (has, b, c) => has.has(keyOf(`x|s2|${b}.${c}`)) || has.has(`s2:${b}.${c}`);
const SUM_FOCUS_TAIL = '처음부터 끝까지 고르게. 사건·내용·흐름을 말하는 문장만. 낱말 뜻 · 번역 · 원어 · 사본 · 학자들 견해 · 해석 논쟁 · 교훈 · 적용 문장은 고르지 말 것';
const SUM_SRC_W = [['tyndale', '틴데일 스터디 노트'], ['jamieson-fausset-brown', 'JFB 주석']];
async function cronSum(env, st, b, c) {
  const ck = `${b}.${c}`;
  st.log.push(`sum ${ck}`);
  let src = null;
  for (const [id, name] of SUM_SRC_W) {
    const j = await getJson(`${HELLOAO}/c/${id}/${USFM_[b]}/${c}.json`).catch(() => null);
    const text = Array.isArray(j?.chapter?.content) ? cronExcerpt(j.chapter.content, 6000) : '';
    if (text.length > 200) { src = { who: name, text }; break; }
  }
  if (!src) { await markPre(env, `s2:${ck}`, 1); return true; }   // 자료 없음 → 앱은 소제목 흐름만
  const unit = b === 18 ? '편' : '장';
  const { heads } = await bsbChapter(b, c);
  const hs = heads.map(h => h.replace(/^\d+절 /, '')).join(', ');
  st.calls++;
  const r = sumFilter(await doExtract(env, {
    style: 'easy', who: src.who, source: src.text, n: '2~4', max: 4,
    focus: `${KO_NAME[b]} ${c}${unit}을 읽기 전에 미리 알면 좋은 이 ${unit}의 큰 흐름 — 이 ${unit}에서 무슨 일이 일어나고 무슨 말을 하는가${hs ? ' (흐름: ' + hs + ')' : ''}. ${SUM_FOCUS_TAIL}`,
  }));
  if (r.items.length) await sharedPut(env, keyOf(`x|s2|${ck}`), r);
  else await markPre(env, `s2:${ck}`, 2);
  return true;
}
async function sumSafe(env, st, [b, c]) {
  const r = await soft(st, `sum ${b}.${c}`, () => cronSum(env, st, b, c));
  if (r === 'fail') await markPre(env, `s2:${b}.${c}`, 2);
  sumKeys(b, c).forEach(k => st.has.add(k));
}

/* ---- v1.11 책 소개 부분 (앱 study.ts 의 BI_PARTS 와 같게) ---- */
const BI_W = {
  w: { re: /^(author|date|recipients?|recpients|readers|audience|place and date|occasion and place)/i, n: '2~3', max: 3, size: 5000,
    focus: n => `${n}을(를) 누가, 언제, 어디서, 누구에게 썼는가 — 처음 읽는 중학생도 알 수 있는 가장 기본적인 사실 (학자들의 논쟁 과정보다 결론)` },
  y: { re: /^(occasion|purpose|paul.s purpose|meaning and message)/i, n: '2~3', max: 3, size: 5000,
    focus: n => `${n}을(를) 왜 썼는가 — 이 책이 가장 하고 싶은 말, 큰 목적과 메시지` },
  s: { re: /summary/i, n: '3~5', max: 5, size: 6000,
    focus: n => `${n}의 줄거리 — 처음부터 끝까지 무슨 일(무슨 내용)이 차례로 나오는가. 큰 흐름만` },
};
function biSourceW(text, part) {
  const P = BI_W[part];
  const secs = introSectionsW(text);
  let src = secs.filter(x => P.re.test(x.h)).flatMap(x => x.ps).join('\n\n');
  if (!src && part === 's') src = secs.filter(x => /^setting/i.test(x.h)).flatMap(x => x.ps).join('\n\n');
  if (!src) src = text;
  return src.slice(0, P.size);
}

/* ---- ① 배경 (한 장) ---- */
async function cronLight(env, st, b, c, has) {
  const ck = `${b}.${c}`;
  st.log.push(`light ${ck}`);
  if (!has.has(`g:${ck}`) && st.calls < CRON_CALLS) {
    if (st.intro[b] === undefined) {
      const j = await getJson(`${HELLOAO}/c/tyndale/${USFM_[b]}/1.json`).catch(() => null);
      st.intro[b] = String(j?.book?.introduction || '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
    }
    const intro = st.intro[b];
    let needBook = c === 1 || CH[b] === 1;
    if (intro && !needBook) {
      const para = chapterParaW(intro, b, c);
      if (!para) needBook = true;
      else if (!(await sharedGet(env, keyOf(`x|bc|${b}|${para.key}`)))) {
        const { heads } = await bsbChapter(b, c);
        const hs = heads.map(h => h.replace(/^\d+절 /, '')).join(', ');
        st.calls++;
        const r = await doExtract(env, {
          style: 'easy', who: '틴데일 스터디 노트 (책 소개)', source: para.text,
          focus: para.range
            ? `${KO_NAME[b]} ${para.range}이 무슨 내용이고 책 전체에서 어떤 부분인지 (특히 ${c}장${hs ? ': ' + hs : ''})`
            : `${KO_NAME[b]} ${c}장의 내용${hs ? ' (' + hs + ')' : ''}`,
          n: '2~3', max: 3,
        });
        if (r.items.length) await sharedPut(env, keyOf(`x|bc|${b}|${para.key}`), r);
        else needBook = true;   // 앱도 이럴 때 책 전체 배경을 보여 줌
      }
    }
    if (intro && needBook && st.calls < CRON_CALLS && !(await sharedGet(env, keyOf(`x|b2|${b}`)))) {
      const secs = introSectionsW(intro);
      const set = secs.find(x => /^(setting|historical setting|background)/i.test(x.h));
      const src = [secs[0]?.ps[0] || '', ...(set?.ps || [])].join('\n\n') || intro;
      st.calls++;
      const r = await doExtract(env, {
        style: 'easy', who: '틴데일 스터디 노트 (책 소개)', source: src.slice(0, 5000),
        focus: `${KO_NAME[b]}을(를) 처음 읽는 성도가 꼭 알아야 할 큰 그림 — 언제, 어디서, 누가, 누구에게, 어떤 상황에서 쓰였는가. 연도·왕·전투 이름이 줄줄이 나오는 문장보다 상황을 한눈에 알려 주는 문장`,
        n: '3~4', max: 4,
      });
      if (r.items.length) await sharedPut(env, keyOf(`x|b2|${b}`), r);
    }
    // v1.11 📘 책 소개 (누가·언제·어디서 / 왜 / 줄거리) — 1장을 미리 만들 때 함께
    if (c === 1) {
      let text = intro, who = '틴데일 스터디 노트 (책 소개)';
      if (!text) {
        const j = await getJson(`${HELLOAO}/c/jamieson-fausset-brown/${USFM_[b]}/1.json`).catch(() => null);
        text = String(j?.book?.introduction || '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
        who = 'JFB 주석 (책 머리말)';
      }
      for (const part of text ? ['w', 'y', 's'] : []) {
        const k = keyOf(`x|bi|${b}|${part}`);
        if (await sharedGet(env, k)) continue;
        if (st.calls >= CRON_CALLS) return true;   // 다음에 이어서 (표시를 남기지 않음)
        st.calls++;
        const P = BI_W[part];
        const r = await doExtract(env, { style: 'easy', who, source: biSourceW(text, part), focus: P.focus(KO_NAME[b]), n: P.n, max: P.max });
        if (r.items.length) await sharedPut(env, k, r);
      }
    }
    await markPre(env, `g:${ck}`, Date.now());
  }
  return true;
}

/* ---- ② 장 깊은 해설 (여러 번에 나눠: 주석 받기 → 주석마다 고르기 → 궁금증 풀이) ---- */
async function cronDeep(env, st, job) {
  const { b, c } = job;
  const ck = `${b}.${c}`;
  const label = chapLabel(b, c);
  const list = CRON_COMMS.filter(x => (!x.ot || b < 39) && (!x.nt || b >= 39));
  const save = () => metaSet(env, 'job', JSON.stringify(job));
  if (job.srcs.length < list.length) {
    if (st.heavy >= 2) return false;          // 큰 주석은 한 번 깨어날 때 둘까지만 (CPU 10ms 제한 · 하나에 1~2ms)
    st.heavy++;
    job.tries = (job.tries || 0) + 1;
    if (job.tries > 2) { job.srcs.push(null); job.tries = 0; await save(); return true; }   // 두 번 실패하면 건너뜀
    await save();
    const cm = list[job.srcs.length];
    let got = null;
    for (const s of cm.fb ? [cm, cm.fb] : [cm]) {
      const j = await getJson(`${HELLOAO}/c/${s.id}/${USFM_[b]}/${c}.json`).catch(() => null);
      const text = Array.isArray(j?.chapter?.content) ? cronExcerpt(j.chapter.content, 6500) : '';
      if (text.length > 80) { got = { who: s.name, text }; break; }
    }
    job.srcs.push(got); job.tries = 0;
    st.log.push(`src ${ck} ${got ? got.who : '-'}`);
    await save();
    return true;
  }
  const focus = `${label} 전체 — 이 장의 핵심 주제와 구조, 특히 중요한 절과 그 해석`;
  job.done = job.done || [];
  for (let i = 0; i < job.srcs.length; i++) {
    const s = job.srcs[i];
    if (!s || job.done.includes(i)) continue;
    if (st.calls >= CRON_CALLS) return false;
    const k = keyOf(`x|c|${ck}|${s.who}`);
    if (!(await sharedGet(env, k))) {
      st.calls++;
      const r = await doExtract(env, { who: s.who, source: s.text, focus, n: '3~5', max: 6 });
      if (r.items.length) await sharedPut(env, k, r);
    }
    job.done.push(i);
    st.log.push(`ext ${ck} ${s.who}`);
    await save();
    return true;
  }
  const sources = job.srcs.filter(Boolean).map(x => ({ who: x.who, text: x.text.slice(0, 2600) }));
  if (sources.length && !(await sharedGet(env, keyOf(`q|c|${ck}`)))) {
    if (st.calls >= CRON_CALLS) return false;
    const { heads, lines } = await bsbChapter(b, c);
    const text = `(소제목: ${heads.join(' / ') || '없음'})\n` + lines.join('\n').slice(0, 4000);
    st.calls++;
    const r = await doGqa(env, { q: label, text, n: '3~4', sources });
    if (r.qa.length || r.debates.length) await sharedPut(env, keyOf(`q|c|${ck}`), r);
  }
  // v1.12 📖 쉽게 정리 — 위에서 만든(원문 확인된) 문장만 가지고 · 앱과 같은 순서
  if (sources.length && st.calls < CRON_CALLS && !(await sharedGet(env, keyOf(`e|c|${ck}`)))) {
    const pts = [];
    const add = (who, p) => { if (p?.en && p?.ko && pts.length < 24) pts.push({ id: `S${pts.length + 1}`, who, en: p.en, ko: p.ko }); };
    for (const x of job.srcs) {
      if (!x) continue;
      const r = await sharedGet(env, keyOf(`x|c|${ck}|${x.who}`));
      (r?.items || []).forEach(p => add(x.who, p));
    }
    const g = await sharedGet(env, keyOf(`q|c|${ck}`));
    (g?.qa || []).forEach(q => (q.pts || []).forEach(p => add(q.who, p)));
    (g?.debates || []).forEach(d => (d.views || []).forEach(v => add(v.who, v)));
    if (pts.length >= 2) {
      st.calls++;
      const r = await doEasy(env, { q: label, pts });
      if (r.lines.length) await sharedPut(env, keyOf(`e|c|${ck}`), r);
    }
  }
  await markPre(env, `d:${ck}`, sources.length ? Date.now() : 1);   // 주석이 하나도 없던 장은 오늘 개수에 안 셈
  await metaSet(env, 'job', '');
  st.job = null;
  st.log.push(`deep ${ck} 끝`);
  return true;
}

const isQuota = e => /neuron|quota|4006|exceeded/i.test(String(e?.message || e));
/** AI 한도 오류가 아니면 그 장은 건너뛰고 계속 (한 장 때문에 매일 막히지 않게) */
async function soft(st, what, fn) {
  try { return await fn(); } catch (e) {
    if (isQuota(e)) throw e;
    st.log.push(`건너뜀 ${what}: ${String(e?.message || e).slice(0, 60)}`);
    return 'fail';
  }
}
async function cronStep(env, st) {
  if (st.job) {
    const job = st.job;
    const r = await soft(st, `deep ${job.b}.${job.c}`, () => cronDeep(env, st, job));
    if (r === false) return false;   // 이번에 할 몫을 다 씀 → 다음에 이어서
    if (r === 'fail') {   // 두 번 실패하면 이 장은 그만 (이미 만든 부분은 그대로 쓰임)
      job.fails = (job.fails || 0) + 1;
      if (job.fails >= 2) { await markPre(env, `d:${job.b}.${job.c}`, 2); await metaSet(env, 'job', ''); st.job = null; }
      else await metaSet(env, 'job', JSON.stringify(job));
    }
    return true;
  }
  // ① 사람들이 읽은 장의 다음 장 (최근 3일)
  if (!st.nexts) {
    let rows = [];
    try { rows = (await env.DB.prepare('SELECT k FROM reads WHERE t > ? ORDER BY t DESC LIMIT 20').bind(Date.now() - 3 * 864e5).all()).results || []; } catch { /* 무시 */ }
    const seen = new Set();
    st.nexts = rows.map(r => r.k.split('.').map(Number)).map(([b, c]) => nextOf(b, c)).filter(x => x && !seen.has(x.join('.')) && seen.add(x.join('.')));
    st.has = await haveKeys(env, st.nexts.flatMap(([b, c]) => [...lightKeys(b, c), ...sumKeys(b, c), ...deepKeys(b, c)]));
  }
  const n1 = st.nexts.find(([b, c]) => !lightDone(st.has, b, c));
  if (n1) { await lightSafe(env, st, n1); return true; }
  const s1 = st.nexts.find(([b, c]) => !sumDone(st.has, b, c));
  if (s1) { await sumSafe(env, st, s1); return true; }
  // ② 장 깊은 해설 (하루 최대 3개): 다음 장 먼저, 없으면 많이 읽는 책 순서로
  if (st.deepLeft === undefined) {
    let n = 0;
    try { n = Number((await env.DB.prepare("SELECT COUNT(*) AS n FROM pre WHERE k LIKE 'd:%' AND t >= ?").bind(Date.parse(today())).first())?.n) || 0; } catch { /* 무시 */ }
    st.deepLeft = CRON_DEEP_PER_DAY - n;
  }
  if (st.deepLeft > 0) {
    let t = st.nexts.find(([b, c]) => !deepDone(st.has, b, c));
    if (!t) t = await popScan(env, st, 'pd', deepKeys, deepDone);
    if (t) {
      st.deepLeft--;
      deepKeys(...t).forEach(k => st.has.add(k));
      st.job = { b: t[0], c: t[1], srcs: [] };
      await metaSet(env, 'job', JSON.stringify(st.job));
      st.log.push(`deep ${t.join('.')} 시작`);
      return true;
    }
  }
  // ③ 많이 읽는 책 순서로 📝 읽기 전 요약(장마다 AI 1번)과 배경을 번갈아
  // v2.1.3 사용자 요청으로 앱에서 📝 읽기 전 요약 · 장의 배경을 뺌 → 더 만들지 않음 (만들어 둔 것은 지우지 않음)
  if (!SUM_BG_ON) return false;
  st.alt = !st.alt;
  for (const kind of st.alt ? ['sum', 'light'] : ['light', 'sum']) {
    if (kind === 'sum') {
      const s2 = await popScan(env, st, 'ps', sumKeys, sumDone);
      if (s2) { await sumSafe(env, st, s2); return true; }
    } else {
      const t = await popScan(env, st, 'pc', lightKeys, lightDone);
      if (t) { await lightSafe(env, st, t); return true; }
    }
  }
  return false;
}
async function lightSafe(env, st, [b, c]) {
  const r = await soft(st, `light ${b}.${c}`, () => cronLight(env, st, b, c, st.has));
  if (r === 'fail') await markPre(env, `g:${b}.${c}`, 2);
  lightKeys(b, c).forEach(k => st.has.add(k));
}
/** 많이 읽는 책 순서에서 아직 없는 첫 장 (앞쪽이 다 됐으면 표시를 앞으로 옮김) */
async function popScan(env, st, name, keysFn, doneFn) {
  let P = st.pop[name];
  if (!P) P = st.pop[name] = { cur: Number(await metaGet(env, name)) || 0, part: null, saved: -1 };
  for (let round = 0; round < 3 && P.cur < POP_LIST.length; round++) {
    if (!P.part) {
      P.part = POP_LIST.slice(P.cur, P.cur + 15);
      (await haveKeys(env, P.part.flatMap(([b, c]) => keysFn(b, c)))).forEach(k => st.has.add(k));
    }
    const i = P.part.findIndex(([b, c]) => !doneFn(st.has, b, c));
    if (i >= 0) {
      if (P.cur + i !== P.saved && i > 0) { P.cur += i; P.part = P.part.slice(i); P.saved = P.cur; await metaSet(env, name, P.cur); }
      return P.part[0];
    }
    P.cur += P.part.length; P.part = null;
    P.saved = P.cur; await metaSet(env, name, P.cur);
  }
  return null;
}

/** 무료 Worker 는 한 번 깨어날 때 바깥 요청(D1 질의 · fetch · AI) 50개까지 — 세어 가며 멈춤
    한 단계가 많아야 18개쯤 쓰므로, 29개를 넘으면 새 단계를 시작하지 않음 */
const CRON_SUB_START = 29;
function countingDB(db, st) {
  return {
    prepare(sql) {
      const p = db.prepare(sql);
      const wrap = x => ({
        bind: (...a) => wrap(x.bind(...a)),
        first: (...a) => { st.sub++; return x.first(...a); },
        all: () => { st.sub++; return x.all(); },
        run: () => { st.sub++; return x.run(); },
        _raw: x,
      });
      return wrap(p);
    },
    batch(list) { st.sub++; return db.batch(list.map(x => x._raw || x)); },
  };
}

async function runCron(env) {
  if (!env.AI || !env.DB) return;
  const st = { calls: 0, heavy: 0, sub: 0, spend: 0, log: [], intro: {}, pop: {} };
  env = { ...env, DB: countingDB(env.DB, st) };
  dbReady = false;   // 이 env 로 표 확인 (새로 깨어난 경우 대부분 어차피 필요)
  if (!(await dbOn(env))) return;
  const now = Date.now();
  if (Number(await metaGet(env, 'lock')) > now - 4.5 * 60e3) return;   // 앞의 것이 아직 도는 중
  if ((await metaGet(env, 'stopd')) === today()) return;               // 오늘 AI 한도에 걸렸음
  await metaSet(env, 'lock', now);
  const job = await metaGet(env, 'job');
  try { st.job = job ? JSON.parse(job) : null; } catch { st.job = null; }
  CRON = st;
  try {
    const base = await spentToday(env);
    for (let i = 0; i < 12 && st.calls < CRON_CALLS && st.sub <= CRON_SUB_START; i++) {
      if (base + st.spend >= CRON_STOP) { st.log.push('오늘 몫 다 씀'); break; }
      if (!(await cronStep(env, st))) break;
    }
  } catch (e) {
    const msg = String(e?.message || e);
    st.log.push('오류: ' + msg.slice(0, 120));
    if (isQuota(e)) await metaSet(env, 'stopd', today());
  } finally {
    CRON = null;
    if (st.spend) await addSpend(env, st.spend);
    await metaSet(env, 'lock', 0);
    await metaSet(env, 'last', JSON.stringify({ t: new Date(now).toISOString(), calls: st.calls, sub: st.sub + 2, log: st.log.slice(0, 20) }));
  }
}

/* ================================================================
   v1.3.11 📜 말씀 속으로 미리 만들기 (구글 Gemini 무료 · 서버가 1분마다 조금씩)
   - 신약 마태복음부터 → 구약 순서로, 한 절씩 (지금과 같은 품질 · 얇으면 한 번 더)
   - 사람들이 읽은 장의 다음 장을 먼저
   - 무료 CPU(10ms)를 넘지 않게 여러 번에 나눔: ① 주석 받기(한 번에 2개) → ② 절마다 모으기 → ③ 4절씩 쓰고 한꺼번에 검사
   - 하루(미국 태평양 시간) Gemini 요청 PRE_GEM_MAX 번까지만 (사람들이 그 자리에서 쓸 몫 남김)
   ================================================================ */
const PRE_GEM_MAX = 750;   // v2.0.2: 800 → 750 (사용자 결정 · 직역 검사를 두 번 하므로 가벼운 모델 하루 몫 1,000번이 모자라지 않게) · v2.0.1: 650 → 800 · v2.0.0: 직역과 함께 돌림 (사용자 결정) → 가벼운 모델 두 개 합쳐 약 1,000번 중 650 · 나머지는 직역 검사 · 연결 · 폰에서 바로 만드는 몫
const PRE_CHECK = 4;   // 검사는 4절씩 묶어서
const PRE_WALL = 42000;
const PRE_ORDER = [...Array.from({ length: 27 }, (_, i) => 39 + i), ...Array.from({ length: 39 }, (_, i) => i)]
  .flatMap(b => Array.from({ length: CH[b] }, (_, i) => [b, i + 1]));
// 앱(study.ts)의 INTO_COMMS · GOSPEL_COMMS 와 같게
const PRE_COMMS = [
  { id: 'tyndale', name: '틴데일 스터디 노트', tyn: true },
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
  { id: 'lightfoot', name: '라이트풋 주석', max: 4000, gospel: true },
  { id: 'catena', name: '교부들의 해설 (카테나 아우레아)', max: 3000, gospel: true },
];
const preComms = b => PRE_COMMS.filter(c => (!c.ot || b < 39) && (!c.nt || b >= 39) && (!c.gospel || (b >= 39 && b <= 42)));

/* ---- Gemini 하루 횟수 (태평양 시간 자정에 다시 채워짐) ---- */
const pday = () => { try { return new Date().toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' }); } catch { return new Date(Date.now() - 8 * 36e5).toISOString().slice(0, 10); } };
let GEMX = { d: '', s: new Set() };          // 오늘 하루 한도를 다 쓴 모델
let GEMN = null;                             // 미리 만들기 중이면 횟수를 모았다가 끝날 때 한 번에 적음
const gemOut = m => GEMX.d === pday() && GEMX.s.has(m);
async function gemMarkOut(env, m) {
  if (GEMX.d !== pday()) await gemLoadOut(env);
  GEMX.s.add(m);
  if (env.DB) await metaSet(env, 'gx|' + pday(), JSON.stringify([...GEMX.s]));
}
async function gemLoadOut(env) {
  const d = pday();
  try { GEMX = { d, s: new Set(JSON.parse((await metaGet(env, 'gx|' + d)) || '[]')) }; } catch { GEMX = { d, s: new Set() }; }
}
async function gemAdd(env, n = 1) {
  if (GEMN) { GEMN.n += n; return; }
  if (!env.DB) return;
  try { await env.DB.prepare("INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = CAST(v AS INTEGER) + ?").bind('gq|' + pday(), String(n), n).run(); } catch { /* 무시 */ }
}
async function gemCount(env) { return Number(await metaGet(env, 'gq|' + pday())) || 0; }

/* ---- 주석에서 그 절 부분만 (앱의 excerpt · tyndaleWindow 와 같은 방식) ---- */
function preExcerpt(items, chapter, a, max, b = a) {   // v2.1.1 b: 단락 끝 절 (앱의 excerpt 와 같음)
  const vs = items.filter(i => typeof i.number === 'number').sort((x, y) => x.number - y.number);
  if (!vs.length) return '';
  let cover = -1;
  vs.forEach((it, i) => { if (it.number <= a) cover = i; });
  const picked = vs.filter((it, i) => i === cover || (it.number > a && it.number <= b));
  let text = picked.map(itemTextW).join('\n\n').replace(/\[\d+\]/g, '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  if (text.length <= max) return text;
  const lines = [...text.matchAll(/(?:^|\n)\s*(\d{1,3})\.\s/g)].map(m => ({ n: +m[1], i: m.index }));
  let best = -1, gap = 0, lastLong = -1;
  lines.forEach((l, k) => {
    if (l.n !== a) return;
    const g = (lines[k + 1]?.i ?? text.length) - l.i;
    if (g > gap) { gap = g; best = l.i; }
    if (g >= 400) lastLong = l.i;
  });
  if (lastLong >= 0) best = lastLong;
  let start = best;
  if (start < 0 && cover >= 0 && vs[cover].number === a) start = 0;
  if (start < 0) {
    const m2 = new RegExp(`(?:\\bv\\.|\\bver\\.|\\bverse)\\s*${a}\\b|\\b${chapter}:${a}\\b`, 'i').exec(text);
    if (m2) start = Math.max(0, m2.index - 100);
  }
  if (start < 0) {
    let near = -1, at = -1;
    for (const m of text.matchAll(new RegExp(`\\b${chapter}:(\\d+)\\b|\\bv(?:er)?\\.\\s*(\\d+)\\b`, 'g'))) {
      const n = +(m[1] || m[2]);
      if (n <= a && n >= near) { near = n; at = m.index; }
    }
    if (near < 0 || a - near > 3) return '';
    start = Math.max(0, at - 100);
  }
  return (start > 0 ? '… ' : '') + text.slice(start, start + max).trim() + ' …';
}
function preTyndale(items, a, b = a) {
  const vs = items.filter(i => typeof i.number === 'number').sort((x, y) => x.number - y.number);
  let cover = -1;
  vs.forEach((it, i) => { if (it.number <= a) cover = i; });
  const pick = vs.filter((it, i) => i === cover || (it.number >= a - 12 && it.number <= b + 3));
  return pick.map(itemTextW).join('\n\n').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, 6500);
}

/* ---- 개역개정 본문 (빌드 때 책마다 나눈 data/kb/<책>.json) ---- */
const KB = new Map();
async function bookKo(env, b) {
  if (KB.has(b)) return KB.get(b);
  if (CRONP) CRONP.sub++;
  const r = await env.ASSETS.fetch(new Request(`https://assets.local/data/kb/${b}.json`));
  const j = r.ok ? await r.json().catch(() => null) : null;
  if (Array.isArray(j)) { if (KB.size > 6) KB.clear(); KB.set(b, j); }
  return Array.isArray(j) ? j : null;
}
function preCtx(bk, b, c, v) {   // 앱의 intoCtx 와 같음
  const ch = bk[c - 1];
  const lo = Math.max(1, v - 12), hi = Math.min(ch.length, v + 4);
  let out = '';
  if (lo === 1 && c > 1) { const prev = bk[c - 2]; for (let i = Math.max(1, prev.length - 3); i <= prev.length; i++) out += `${c - 1}:${i} ${prev[i - 1]}\n`; }
  for (let i = lo; i <= hi; i++) out += `${c}:${i} ${ch[i - 1]}\n`;
  if (hi === ch.length && bk[c]) out += `${c + 1}:1 ${bk[c][0]}\n`;
  return out;
}
const intoKey = (b, c, v) => `${CACHE_VER}|g3|v|${b}.${c}.${v}`;
const preKey = (kind, ...a) => `${CACHE_VER}|${kind}|${a.join('.')}`;

/** 한 장에서 아직 없는 절 */
async function preMissing(env, b, c, n) {
  const keys = Array.from({ length: n }, (_, i) => intoKey(b, c, i + 1));
  const has = await haveKeys(env, keys);
  return Array.from({ length: n }, (_, i) => i + 1).filter(v => !has.has(intoKey(b, c, v)));
}

/* ---- 여러 절을 한 번에 검사 (검사는 짧은 일이라 묶어도 품질 차이 거의 없음) ---- */
async function doIntoCheckMany(env, items, ov = {}) {
  const all = [];
  items.forEach((it, j) => {
    const ids = new Map((it.memo || []).map(p => [p.id, p]));
    const reg = l => { if (l && l.ko) { l.k = `K${all.length + 1}`; all.push({ l, j, ids }); } };
    const c = it.card;
    (c.debates || []).forEach(d => (d.views || []).forEach(reg));
    (c.setting || []).forEach(reg); (c.whys || []).forEach(w => (w.a || []).forEach(reg));
    (c.pictures || []).forEach(reg); (c.flow || []).forEach(reg); (c.qa || []).forEach(w => (w.a || []).forEach(reg));
  });
  if (!all.length) return items.map(it => ({ card: it.card, memo: [], bad: [] }));
  const ask = all.map(({ l, ids }) => `[${l.k}] ${clip(l.ko, 500)}\n${(l.src || []).filter(x => ids.has(x)).map(x => `   · 근거 (${ids.get(x).who}): ${ids.get(x).quote}`).join('\n')}`).join('\n\n');
  const r = await intoLLM(env, ov.c || INTO_C_PROMPT, ask, { max_tokens: Number(ov.cmax) || 8000, effort: ov.ceffort || 'low', models: intoModels({ models: ov.cmodels, model: ov.cmodel }, INTO_CMODELS) });
  const bad = new Set((Array.isArray(r.out?.bad) ? r.out.bad : []).map(x => String(x?.id || '').trim().toUpperCase()));
  return items.map(it => { const out = intoClean(it.card, bad); return { card: out, memo: intoUsed(out, it.memo || []), checked: r.model }; });
}

/* ---- 미리 만들기 한 번 (cron 1분마다) ---- */
let CRONP = null;
async function preStep(env, st, ov) {
  let job = st.job;
  if (!job) {
    job = await prePick(env, st);
    if (!job) return false;
    st.job = job;
    await metaSet(env, 'pjob', JSON.stringify(job));
  }
  const { b, c } = job;
  const list = preComms(b);
  // ① 주석 받기 (한 번 깰 때 하나 · 장 하나 = 주석마다 파일 하나)
  if (job.i < list.length) {
    if (st.heavy >= st.ph) return false;
    st.heavy++;
    // CPU 한도 등으로 중간에 끊겨도 같은 주석에서 막히지 않게: 시도 횟수를 먼저 적어 둠 (3번째면 그 주석은 건너뜀)
    job.at = job.atI === job.i ? (job.at || 0) + 1 : 1; job.atI = job.i;
    if (job.at > 2) { st.log.push(`건너뜀 ${b}.${c} ${list[job.i].name}`); job.i++; await metaSet(env, 'pjob', JSON.stringify(job)); return true; }
    await metaSet(env, 'pjob', JSON.stringify(job));
    const cm = list[job.i];
    const row = { t: {} };   // 절 → [주석 이름, 그 절 부분]
    for (const s of cm.fb ? [cm, cm.fb] : [cm]) {   // 그 절이 없으면 대신할 주석(칼빈 → 매튜 헨리)에서
      const need = job.miss.filter(v => !row.t[v]);
      if (!need.length) break;
      const j = await getJson(`${HELLOAO}/c/${s.id}/${USFM_[b]}/${c}.json`, 2500000).catch(() => null);
      const items = Array.isArray(j?.chapter?.content) ? j.chapter.content : null;
      if (!items) continue;
      const nums = items.filter(i => typeof i.number === 'number').map(i => i.number);
      for (const v of need) {
        let t = '';
        if (cm.tyn) t = preTyndale(items, v);
        else if (nums.some(n => n <= v && n >= v - 8)) t = preExcerpt(items, c, v, cm.max);
        if (t.length > 40) row.t[v] = [s.name, t];
      }
    }
    // 절마다 한 줄씩 저장 · 주석 순서대로 덧붙임 (쓸 때는 그 절 줄만 읽으면 되게)
    const ups = Object.entries(row.t).map(([v, x]) => env.DB.prepare("INSERT INTO ai (k, v, t) VALUES (?, json_array(json(?)), ?) ON CONFLICT(k) DO UPDATE SET v = json_insert(v, '$[#]', json(?))")
      .bind(preKey('pv', b, c, v), JSON.stringify(x), Date.now(), JSON.stringify(x)));
    if (ups.length) await env.DB.batch(ups);
    st.log.push(`src ${b}.${c} ${cm.name} ${Object.keys(row.t).length}`);
    job.i++;
    await metaSet(env, 'pjob', JSON.stringify(job));
    return true;
  }
  // ② 책 소개 (책마다 한 번)
  if (!job.intro) {
    const ik = preKey('pi', b);
    if (!(await sharedGet(env, ik))) {
      if (st.heavy >= st.ph) return false;
      st.heavy++;
      let t = '';
      for (const id of ['tyndale', 'jamieson-fausset-brown']) {
        const j = await getJson(`${HELLOAO}/c/${id}/${USFM_[b]}/1.json`, 2500000).catch(() => null);
        t = String(j?.book?.introduction || '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
        if (t.length > 40) break;
      }
      await sharedPut(env, ik, { t: t.slice(0, 5000) });
    }
    job.intro = 1;
    await metaSet(env, 'pjob', JSON.stringify(job));
  }
  // ③ 한 번 깰 때 한 가지만: 한 절 쓰기(얇으면 한 번 더) 또는 써 둔 4절을 한꺼번에 검사 → 저장
  //    (무료 Worker 는 한 번에 CPU 10ms 라서 잘게 나눔 · 분당 요청 수 한도에도 넉넉)
  if (st.wrote) return false;
  if (GEMN && GEMN.n >= st.gemMax) { st.log.push('오늘 Gemini 몫 다 씀'); st.stop = true; return false; }
  job.done = job.done || []; job.fail = job.fail || {}; job.pend = job.pend || [];
  const todo = job.miss.filter(v => !job.done.includes(v) && !job.pend.includes(v) && (job.fail[v] || 0) < 3);   // (구글이 붐비면 503 · 세 번까지)
  const allOut = () => ov.models.every(m => gemOut(m));
  if (job.pend.length >= PRE_CHECK || (job.pend.length && !todo.length)) {
    st.wrote = true;
    const vs = job.pend.slice(0, PRE_CHECK);
    const ks = vs.map(v => preKey('pw', b, c, v));
    const rows = (await env.DB.prepare(`SELECT k, v FROM ai WHERE k IN (${ks.map(() => '?').join(',')})`).bind(...ks).all()).results || [];
    const byK = new Map(rows.map(r => { try { return [r.k, JSON.parse(r.v)]; } catch { return [r.k, null]; } }));
    const items = vs.map((v, i) => ({ v, w: byK.get(ks[i]) })).filter(x => x.w && x.w.card);
    const pks = vs.map(v => preKey('pp', b, c, v));   // 검사 뒤 얇아서 다시 쓴 절이면 앞의 것
    const prevRows = job.re && vs.some(v => job.re[v]) ? (await env.DB.prepare(`SELECT k, v FROM ai WHERE k IN (${pks.map(() => '?').join(',')})`).bind(...pks).all()).results || [] : [];
    const prev = new Map(prevRows.map(r => { try { return [r.k, JSON.parse(r.v)]; } catch { return [r.k, null]; } }));
    let checked = null;
    job.ctry = (job.ctry || 0) + 1;   // 먼저 적어 둠 (끊겨도 두 번까지만)
    await metaSet(env, 'pjob', JSON.stringify(job));
    try { if (items.length && job.ctry <= 2) checked = await doIntoCheckMany(env, items.map(x => x.w), ov); }
    catch (e) { st.log.push('검사 실패 ' + String(e?.message || e).slice(0, 60)); if (allOut()) { job.ctry--; await metaSet(env, 'pjob', JSON.stringify(job)); return false; } }
    if (items.length && !checked && job.ctry < 2) return true;   // 검사를 못 했으면 다음에 다시 (두 번째도 실패하면 그 절들은 누를 때 만듦)
    job.ctry = 0;
    const puts = [];
    vs.forEach(v => { job.pend = job.pend.filter(x => x !== v); });
    job.re = job.re || {};
    let saved = 0;
    const again = [];
    items.forEach((x, i) => {
      let r = checked?.[i];
      const p0 = prev.get(preKey('pp', b, c, x.v));
      if (p0 && (!r || intoCount(p0.card) > intoCount(r.card))) r = p0;   // 두 번 쓴 것 중 검사 뒤 더 알찬 것
      if (r && intoThin(r.card) && !job.re[x.v]) {   // 검사에서 많이 걸러져 얇아졌으면 한 번 더 씀
        job.re[x.v] = 1; again.push(x.v);
        puts.push(env.DB.prepare('INSERT OR REPLACE INTO ai (k, v, t) VALUES (?, ?, ?)').bind(preKey('pp', b, c, x.v), JSON.stringify({ card: r.card, memo: r.memo }), Date.now()));
        return;
      }
      if (!r || !intoHas(r.card)) { job.fail[x.v] = 9; return; }
      puts.push(env.DB.prepare('INSERT OR REPLACE INTO ai (k, v, t) VALUES (?, ?, ?)').bind(intoKey(b, c, x.v), JSON.stringify({ card: r.card, memo: r.memo, pre: 1 }), Date.now()));
      job.done.push(x.v); saved++;
    });
    puts.push(env.DB.prepare(`DELETE FROM ai WHERE k IN (${ks.map(() => '?').join(',')})`).bind(...ks));
    const donePrev = vs.filter(v => prev.has(preKey('pp', b, c, v))).map(v => preKey('pp', b, c, v));
    if (donePrev.length) puts.push(env.DB.prepare(`DELETE FROM ai WHERE k IN (${donePrev.map(() => '?').join(',')})`).bind(...donePrev));
    try { await env.DB.batch(puts); } catch (e) { st.log.push('저장 실패 ' + String(e?.message || e).slice(0, 60)); }
    st.made += saved;
    st.log.push(`검사·저장 ${b}.${c}: ${vs.join(',')} → ${saved}절${again.length ? ' (얇아서 다시 씀: ' + again.join(',') + ')' : ''}`);
    await metaSet(env, 'pjob', JSON.stringify(job));
    return true;
  }
  if (!todo.length) {   // 이 장 끝
    await markPre(env, `pf:${b}.${c}`, Date.now());
    await preClear(env, b, c, job.miss);
    st.log.push(`장 끝 ${b}.${c} (${job.done.length}/${job.miss.length}절)`);
    st.job = null;
    await metaSet(env, 'pjob', '');
    return true;
  }
  st.wrote = true;
  const now = todo.slice(0, st.k);
  const pvk = now.map(v => preKey('pv', b, c, v));
  const pvRows = (await env.DB.prepare(`SELECT k, v FROM ai WHERE k IN (${pvk.map(() => '?').join(',')})`).bind(...pvk).all()).results || [];
  const pv = new Map(pvRows.map(r => { try { return [r.k, JSON.parse(r.v)]; } catch { return [r.k, []]; } }));
  const intro = (await sharedGet(env, preKey('pi', b)))?.t || '';
  const bk = await bookKo(env, b);
  if (!bk || !bk[c - 1]) { st.log.push(`본문 없음 ${b}.${c}`); st.job = null; await metaSet(env, 'pjob', ''); return true; }
  const label = `${KO_NAME[b]} ${c}:`;
  now.forEach(v => { job.fail[v] = (job.fail[v] || 0) + 1; });   // 먼저 적어 둠 (끊겨도 같은 절에서 막히지 않게 · 두 번까지)
  await metaSet(env, 'pjob', JSON.stringify(job));
  const written = await Promise.all(now.map(async v => {
    const seen = new Set();   // (다시 돈 경우 같은 주석이 두 번 붙었을 수 있어 하나만)
    const sources = (pv.get(preKey('pv', b, c, v)) || []).filter(x => Array.isArray(x) && !seen.has(x[0]) && seen.add(x[0])).map(x => ({ who: x[0], text: x[1] }));
    if (sources.length < 2) return { v, skip: true };
    try {
      const w = await doIntoWrite(env, { q: label + v, text: bk[c - 1][v - 1], ctx: preCtx(bk, b, c, v), intro, sources }, ov, 'pre');
      return intoHas(w.card) ? { v, w } : { v, fail: true };
    } catch (e) { return { v, fail: true, err: String(e?.message || e).slice(0, 80) }; }
  }));
  const puts = [];
  for (const x of written) {
    if (x.skip) job.done.push(x.v);   // 주석이 거의 없는 절은 건너뜀 (누르면 그 자리에서 만듦)
    if (x.skip || x.w) delete job.fail[x.v];
    if (x.w) { job.pend.push(x.v); puts.push(env.DB.prepare('INSERT OR REPLACE INTO ai (k, v, t) VALUES (?, ?, ?)').bind(preKey('pw', b, c, x.v), JSON.stringify({ card: x.w.card, memo: x.w.memo }), Date.now())); }
    else if (x.fail && allOut()) job.fail[x.v]--;   // 하루 한도 때문이면 실패로 세지 않음
  }
  if (puts.length) await env.DB.batch(puts);
  st.log.push(`쓰기 ${b}.${c}: ${written.map(x => x.v + (x.w ? `(${intoCount(x.w.card)}문장${(x.w.meta?.tries || []).length > 1 ? '·다시' : ''})` : x.skip ? '-자료부족' : '✗' + (x.err || ''))).join(',')}`);
  await metaSet(env, 'pjob', JSON.stringify(job));
  return true;
}
/* ================================================================
   v2.1.1 📍 이 단락의 배경 미리 만들기 (신약 단락 777개 · 마태복음부터 차례로)
   - 단락 = 개역개정 소제목 범위 (앱의 paraRange 와 똑같이 나눠야 같은 저장 열쇠)
   - 폰이 만드는 것과 같은 길: 주석 원문 → 단락 지시문으로 쓰기(가벼운 모델 · 생각 high) → 한 문장씩 검사 → D1 공유 저장
   - 한 번 깰 때 한 가지만 (주석 하나 받기 / 단락 하나 쓰기 / 단락 하나 검사) · 하루 PQ_MAX 번까지 (미리 만들기 750 안에서)
   - 폰에서 이미 만든 단락은 건너뜀 · 끄기: lab-meta qoff=1
   ================================================================ */
const PQ_MAX = 450;
// 단락 배경에 쓰는 주석: 배경(사람·관습·역사)을 많이 다루는 것 위주 (받는 시간을 줄이려고 13 → 9가지)
const PQ_IDS = ['tyndale', 'john-calvin', 'barnes', 'jamieson-fausset-brown', 'john-gill', 'adam-clarke', 'pnt', 'lightfoot', 'keil-delitzsch'];
const pqComms = b => preComms(b).filter(c => PQ_IDS.includes(c.id));
let KHEADS = null;
async function khHeads(env, b, c) {
  if (!KHEADS) {
    if (CRONP) CRONP.sub++;
    const r = await env.ASSETS.fetch(new Request('https://assets.local/data/kheads.json'));
    KHEADS = r.ok ? await r.json().catch(() => null) : null;
    if (!KHEADS) throw new Error('소제목 자료 없음');
  }
  return (KHEADS[String(b)]?.[String(c)] || []).map(h => ({ v: Number(h[0]), title: String(h[1]) }));
}
/** 앱의 paraRange 와 같은 규칙으로 한 장의 단락들 [시작, 끝, 소제목] */
function paraList(heads, n) {
  const hs = heads.filter(h => h.v >= 1 && h.v <= n).sort((a, b) => a.v - b.v);
  if (!hs.length) return n <= 30 ? [[1, n, '']] : [];   // 소제목 없는 긴 장은 미리 만들지 않음 (누를 때 만듦)
  const out = [];
  if (hs[0].v > 1) out.push([1, hs[0].v - 1, '']);
  hs.forEach((h, i) => out.push([h.v, i + 1 < hs.length ? hs[i + 1].v - 1 : n, h.title]));
  return out.filter(([a, z]) => z >= a);
}
const paraKey = (b, c, a, z) => `${CACHE_VER}|g3|p|${b}.${c}.${a}-${z}`;
function preCtxR(bk, c, a, z) {   // 앱의 intoCtx(범위) 와 같음
  const ch = bk[c - 1];
  const lo = Math.max(1, a - 12), hi = Math.min(ch.length, z + 4);
  let out = '';
  if (lo === 1 && c > 1) { const prev = bk[c - 2]; for (let i = Math.max(1, prev.length - 3); i <= prev.length; i++) out += `${c - 1}:${i} ${prev[i - 1]}\n`; }
  for (let i = lo; i <= hi; i++) out += `${c}:${i} ${ch[i - 1]}\n`;
  if (hi === ch.length && bk[c]) out += `${c + 1}:1 ${bk[c][0]}\n`;
  return out;
}
async function paraPre(env, st, ov) {
  const day = pday();
  const used = Number(await metaGet(env, 'pqn|' + day)) || 0;
  if (used >= PQ_MAX) return;
  if (GEMN && GEMN.n >= st.gemMax) return;
  const save = async () => metaSet(env, 'qjob', JSON.stringify(job));
  const done = async msg => { await metaSet(env, 'qlast', JSON.stringify({ t: new Date().toISOString(), log: msg })); st.log.push('단락 ' + msg); };
  let job = null;
  try { job = JSON.parse((await metaGet(env, 'qjob')) || 'null'); } catch { job = null; }
  // ① 다음 장 고르기 (이미 다 만든 장은 몇 개씩 건너뜀)
  for (let hop = 0; !job && hop < 4; hop++) {
    const pos = Number(await metaGet(env, 'qpos')) || 0;
    if (pos >= LIT_ORDER.length) return;
    const [b, c] = LIT_ORDER[pos];
    const bk = await bookKo(env, b);
    const n = bk?.[c - 1]?.length || 0;
    const ps = n ? paraList(await khHeads(env, b, c), n) : [];
    let todo = [];
    if (ps.length) {
      const ks = ps.map(([a, z]) => paraKey(b, c, a, z));
      const has = new Set(((await env.DB.prepare(`SELECT k FROM ai WHERE k IN (${ks.map(() => '?').join(',')})`).bind(...ks).all()).results || []).map(r => r.k));
      todo = ps.map((_, i) => i).filter(i => !has.has(ks[i]));
    }
    if (!todo.length) { await metaSet(env, 'qpos', String(pos + 1)); continue; }
    job = { b, c, i: 0, ps, todo, done: [], w: [], fail: {} };
    await save();
  }
  if (!job) return;
  const { b, c } = job;
  const list = pqComms(b);
  // ② 주석 받기 (한 번에 하나 · 단락마다 그 범위 부분만 잘라 저장)
  if (job.i < list.length) {
    if (st.heavy >= st.ph) return;
    st.heavy++;
    job.at = job.atI === job.i ? (job.at || 0) + 1 : 1; job.atI = job.i;
    if (job.at > 2) { job.i++; await save(); return done(`${b}.${c} ${list[job.i - 1].name} 건너뜀`); }
    await save();
    const cm = list[job.i];
    const got = {};
    for (const s of cm.fb ? [cm, cm.fb] : [cm]) {
      const need = job.todo.filter(i => !got[i]);
      if (!need.length) break;
      const j = await getJson(`${HELLOAO}/c/${s.id}/${USFM_[b]}/${c}.json`, 2500000).catch(() => null);
      const items = Array.isArray(j?.chapter?.content) ? j.chapter.content : null;
      if (!items) continue;
      const nums = items.filter(x => typeof x.number === 'number').map(x => x.number);
      for (const i of need) {
        const [a, z] = job.ps[i];
        let t = '';
        if (cm.tyn) t = preTyndale(items, a, z);
        else if (nums.some(x => x <= z && x >= a - 8)) t = preExcerpt(items, c, a, cm.max, z);
        if (t.length > 40) got[i] = [s.name, t];
      }
    }
    const ups = Object.entries(got).map(([i, x]) => env.DB.prepare("INSERT INTO ai (k, v, t) VALUES (?, json_array(json(?)), ?) ON CONFLICT(k) DO UPDATE SET v = json_insert(v, '$[#]', json(?))")
      .bind(preKey('pq', b, c, job.ps[i][0]), JSON.stringify(x), Date.now(), JSON.stringify(x)));
    if (ups.length) await env.DB.batch(ups);
    job.i++;
    await save();
    return done(`주석 ${b}.${c} ${cm.name} ${Object.keys(got).length}/${job.todo.length}`);
  }
  // ③ 책 소개 (없으면 받아 둠 · 구절 미리 만들기와 같은 것)
  const ik = preKey('pi', b);
  let intro = (await sharedGet(env, ik))?.t;
  if (intro === undefined) {
    if (st.heavy >= st.ph) return;
    st.heavy++;
    let t = '';
    for (const id of ['tyndale', 'jamieson-fausset-brown']) {
      const j = await getJson(`${HELLOAO}/c/${id}/${USFM_[b]}/1.json`, 2500000).catch(() => null);
      t = String(j?.book?.introduction || '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
      if (t.length > 40) break;
    }
    await sharedPut(env, ik, { t: t.slice(0, 5000) });
    return done(`책 소개 ${b}`);
  }
  const g0 = GEMN ? GEMN.n : 0;
  const count = async () => { const d = (GEMN ? GEMN.n : 0) - g0; if (d > 0) await metaSet(env, 'pqn|' + day, String(used + d)); };
  // ④ 써 둔 단락 하나 검사 → 저장
  if (job.w.length) {
    const i = job.w[0];
    const [a, z] = job.ps[i];
    const tk = preKey('pqw', b, c, a);
    const w = await sharedGet(env, tk);
    job.fail[i] = (job.fail[i] || 0) + 1;   // 먼저 적어 둠 (끊겨도 두 번까지만)
    await save();
    let r = null;
    try { r = w ? await doIntoCheck(env, { card: w.card, memo: w.memo }, ov) : null; }
    catch (e) { st.log.push('단락 검사 실패 ' + String(e?.message || e).slice(0, 60)); if ((ov.cmodels || []).every(m => gemOut(m))) { job.fail[i]--; await save(); await count(); return; } }
    await count();
    if (r && intoHas(r.card) && !r.unchecked) {
      await sharedPut(env, paraKey(b, c, a, z), { card: r.card, memo: r.memo, pre: 1 });
      job.done.push(i); job.w.shift(); delete job.fail[i];
      await env.DB.prepare('DELETE FROM ai WHERE k = ?').bind(tk).run();
      await save();
      return done(`저장 ${b}.${c}:${a}-${z} (버린 문장 ${(r.bad || []).length})`);
    }
    if (!w || (r && !intoHas(r.card)) || job.fail[i] >= 2) { job.w.shift(); job.done.push(i); await save(); return done(`${b}.${c}:${a}-${z} 검사 못 함 → 누를 때 만듦`); }
    await save();
    return;
  }
  // ⑤ 단락 하나 쓰기
  const left = job.todo.filter(i => !job.done.includes(i));
  if (!left.length) {   // 이 장 끝
    const ks = job.ps.map(([a]) => preKey('pq', b, c, a));
    await env.DB.prepare(`DELETE FROM ai WHERE k IN (${ks.map(() => '?').join(',')})`).bind(...ks).run();
    const at = LIT_ORDER.findIndex(([x, y]) => x === b && y === c);
    await metaSet(env, 'qpos', String(Math.max(at + 1, Number(await metaGet(env, 'qpos')) || 0)));
    await metaSet(env, 'qjob', '');
    return done(`장 끝 ${b}.${c}`);
  }
  const i = left[0];
  const [a, z, title] = job.ps[i];
  if (await sharedGet(env, paraKey(b, c, a, z))) { job.done.push(i); await save(); return done(`${b}.${c}:${a}-${z} 이미 있음`); }
  job.fail[i] = (job.fail[i] || 0) + 1;
  if (job.fail[i] > 2) { job.done.push(i); await save(); return done(`${b}.${c}:${a}-${z} 두 번 실패 → 누를 때 만듦`); }
  await save();
  const seen = new Set();
  const sources = ((await sharedGet(env, preKey('pq', b, c, a))) || []).filter(x => Array.isArray(x) && !seen.has(x[0]) && seen.add(x[0])).map(x => ({ who: x[0], text: x[1] }));
  if (sources.length < 2) { job.done.push(i); await save(); return done(`${b}.${c}:${a}-${z} 자료 부족`); }
  const bk = await bookKo(env, b);
  const vs = []; for (let v = a; v <= z; v++) vs.push(v);
  const text = vs.map(v => `${v} ${bk[c - 1][v - 1]}`).join('\n');
  const q = `${KO_NAME[b]} ${c}:${a}${z > a ? '-' + z : ''}${title ? ` (${title})` : ''}`;
  let w = null;
  try { w = await doIntoWrite(env, { kind: 'para', q, text, ctx: preCtxR(bk, c, a, z), intro: intro || '', sources }, ov); }
  catch (e) { st.log.push('단락 쓰기 실패 ' + String(e?.message || e).slice(0, 60)); }
  await count();
  if (w && intoHas(w.card)) {
    await sharedPut(env, preKey('pqw', b, c, a), { card: w.card, memo: w.memo });
    job.w.push(i); delete job.fail[i];
    await save();
    return done(`쓰기 ${b}.${c}:${a}-${z} (${intoCount(w.card)}문장)`);
  }
  if (!w && ov.models.every(m => gemOut(m))) job.fail[i]--;   // 하루 한도 때문이면 실패로 세지 않음
  await save();
  return done(`${b}.${c}:${a}-${z} 쓰기 ✗`);
}

/** 다음에 만들 장: ① 최근 읽은 장의 다음 장 → ② 신약부터 차례로 */
async function prePick(env, st) {
  const cands = [];
  const pp = await prePauseCfg(env);   // v1.3.16 마태복음 7장까지는 차례대로만 (최근 읽은 장 먼저 하기는 잠시 끔)
  if (!(pp && !pp.until)) try {
    const rows = (await env.DB.prepare('SELECT k FROM reads WHERE t > ? ORDER BY t DESC LIMIT 8').bind(Date.now() - 3 * 864e5).all()).results || [];
    const seen = new Set();
    for (const r of rows) {
      const [b, c] = r.k.split('.').map(Number);
      for (const x of [[b, c], nextOf(b, c)]) if (x && !seen.has(x.join('.'))) { seen.add(x.join('.')); cands.push({ b: x[0], c: x[1] }); }
    }
  } catch { /* 무시 */ }
  // v1.3.13 고침: 최근에 읽은 장이 모두 다 만든 장이면 그것만 살피다 6번을 다 써서 아무것도 안 하던 문제
  //   → 다 만든 장은 한 번의 질의로 먼저 걸러 내고, 6번은 남은 후보와 순서대로 살피기에만 씀
  if (cands.length) {
    const doneC = await haveKeys(env, cands.map(t => `pf:${t.b}.${t.c}`));
    for (let i = cands.length - 1; i >= 0; i--) if (doneC.has(`pf:${cands[i].b}.${cands[i].c}`)) cands.splice(i, 1);
  }
  let cur = Number(await metaGet(env, 'pcur')) || 0;
  for (let tries = 0; tries < 6; tries++) {
    let t = cands.shift();
    const fromScan = !t;
    if (fromScan) { if (cur >= PRE_ORDER.length) return null; t = { b: PRE_ORDER[cur][0], c: PRE_ORDER[cur][1] }; }
    const done = await haveKeys(env, [`pf:${t.b}.${t.c}`]);
    if (fromScan) { cur++; await metaSet(env, 'pcur', cur); }
    if (done.size) continue;
    const bk = await bookKo(env, t.b);
    const n = bk?.[t.c - 1]?.length || 0;
    if (!n) continue;
    const miss = await preMissing(env, t.b, t.c, n);
    if (!miss.length) { await markPre(env, `pf:${t.b}.${t.c}`, Date.now()); continue; }
    await preClear(env, t.b, t.c, miss);   // 앞서 하다 만 자료가 남아 있으면 지움
    st.log.push(`장 시작 ${t.b}.${t.c} (${miss.length}절)`);
    return { b: t.b, c: t.c, miss, i: 0, done: [], fail: {} };
  }
  return null;
}
async function preClear(env, b, c, vs) {
  for (let i = 0; i < vs.length; i += 30) {
    const ks = vs.slice(i, i + 30).flatMap(v => [preKey('pv', b, c, v), preKey('pw', b, c, v), preKey('pp', b, c, v)]);
    try { await env.DB.prepare(`DELETE FROM ai WHERE k IN (${ks.map(() => '?').join(',')})`).bind(...ks).run(); } catch { /* 무시 */ }
  }
}
/* v1.3.16 미리 만들기 쉬기: ppause = {"after":[39,7],"days":3} → 마태복음 1~7장을 다 만들면 그날부터 3일째 되는 날까지 쉼
   (아직 정하지 않았으면 이 값으로 시작 · 쉬기가 끝나면 'done') · 시험 열쇠 lab-meta 로 바꿀 수 있음 */
const PPAUSE_DEFAULT = { after: [39, 7], days: 3 };
async function prePauseCfg(env) {
  const raw = await metaGet(env, 'ppause');
  if (raw === 'done' || raw === '') return null;
  try { return raw ? JSON.parse(raw) : { ...PPAUSE_DEFAULT }; } catch { return null; }
}
async function prePaused(env) {
  const o = await prePauseCfg(env);
  if (!o) return false;
  const day = pday();
  if (o.until) {
    if (day < o.until) return true;
    await metaSet(env, 'ppause', 'done');
    return false;
  }
  const [b, c] = Array.isArray(o.after) ? o.after.map(Number) : [];
  if (!b || !c) return false;
  const ks = Array.from({ length: c }, (_, i) => `pf:${b}.${i + 1}`);
  const has = await haveKeys(env, ks);
  // 한 장이 실패로 건너뛰어졌어도, 차례대로 만드는 자리(pcur)가 그 장을 지나갔으면 쉼 시작
  const idx = PRE_ORDER.findIndex(x => x[0] === b && x[1] === c);
  const passed = idx >= 0 && (Number(await metaGet(env, 'pcur')) || 0) > idx;
  if (has.size < ks.length && !passed) return false;
  const d = new Date(day + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + (Number(o.days) || 3));
  o.until = d.toISOString().slice(0, 10); o.from = day;
  await metaSet(env, 'ppause', JSON.stringify(o));
  return true;
}
let LITON = null;   // v2.1.6 직역이 오늘 아직 좋은 모델을 쓰는 중인지 (5분 기억)
async function runPre(env) {
  if (!env.GEMINI_KEY || !env.DB || !env.ASSETS) return;
  const st = { sub: 0, heavy: 0, made: 0, log: [], k: 1, ph: 1 };
  env = { ...env, DB: countingDB(env.DB, st) };
  dbReady = false;
  if (!(await dbOn(env))) return;
  const now = Date.now();
  if (Number(await metaGet(env, 'plock')) > now - 90e3) return;
  if ((await metaGet(env, 'pstop')) === pday()) return;
  if ((await metaGet(env, 'poff')) === '1') return;   // 시험용 끄기
  if (await prePaused(env)) return;   // v1.3.16 마태복음 7장까지 만든 뒤 며칠 쉼 (낱말 검사 · 사전 번역에 한도를 쓰려고)
  await metaSet(env, 'plock', now);
  await gemLoadOut(env);
  CRONP = st; GEMN = { n: 0 };
  try {
    const used = await gemCount(env);
    st.gemMax = PRE_GEM_MAX - used;
    if (st.gemMax <= 0) { st.log.push('오늘 Gemini 몫 다 씀'); return; }
    // 누가 지금 읽는 중이면(3분 안에 읽은 기록) 폰이 쓸 몫을 남기려고 조금만
    const job = await metaGet(env, 'pjob');
    try { st.job = job ? JSON.parse(job) : null; } catch { st.job = null; }
    const cfg = await intoCfg(env);
    const gem = a => (Array.isArray(a) && a.length ? a : null)?.map(String).filter(m => /^gemini-/.test(m));
    // 미리 만들기는 구글 Gemini 만 (Cloudflare 무료 한도는 폰에서 쓸 몫으로 남김)
    st.k = Math.min(4, Number(cfg.pk) || 1); st.ph = Math.min(3, Number(cfg.ph) || 1);   // 한 번에 쓸 절 수 · 받을 주석 수 (D1 cfg|into 로 조절)
    const lite = a => { const x = (a || []).filter(m => !LIT_W_MODELS.includes(m)); return x.length ? x : null; };   // v2.0.0 좋은 모델은 직역 몫 → 미리 만들기는 가벼운 모델만
    const ov = { ...cfg, models: lite(gem(cfg.models)) || INTO_CMODELS.filter(m => /^gemini-/.test(m)), cmodels: lite(gem(cfg.cmodels)) || INTO_CMODELS.filter(m => /^gemini-/.test(m)) };
    /* v2.1.6 직역 먼저 (사용자 12/18: "빨리 진행되는 쪽으로 · 멈추지 말고")
       12/18 직역 검사 모델(3.1-flash-lite)의 하루 몫을 미리 만들기가 먼저 다 써서, 좋은 모델 몫이 ~40번 남았는데 직역이 10시에 멈춤
       → 직역을 쓰는 좋은 모델이 오늘 아직 남아 있으면, 미리 만들기는 검사 모델(LIT_MODELS)을 쓰지 않음
       → 좋은 모델이 다 쉬면(또는 직역이 끝나면) 남은 검사 모델 몫은 다시 미리 만들기가 씀 · 검사 · 품질은 그대로 */
    // (D1 읽기를 아끼려고 5분 동안 기억 · 매번 읽으면 한 번에 만드는 양이 줄 수 있음)
    if (!LITON || Date.now() - LITON.t > 300000 || LITON.d !== pday()) {
      const on = (await metaGet(env, 'ldone')) !== '1' && (await metaGet(env, 'loff')) !== '1' && (await litWriters(env)).length > 0;
      LITON = { t: Date.now(), d: pday(), on };
    }
    const litOn = LITON.on && !gemOut(LIT_MODELS[0]);
    if (litOn) {
      const keep = a => { const x = a.filter(m => !LIT_MODELS.includes(m)); return x.length ? x : a; };
      ov.models = keep(ov.models); ov.cmodels = keep(ov.cmodels);
      st.log.push('검사 모델은 직역 몫');
    }
    if ((await metaGet(env, 'qoff')) !== '1') {   // v2.1.1 📍 단락 배경 먼저 한 가지 (주석 받기 · 쓰기 · 검사 중 하나)
      try { await paraPre(env, st, ov); } catch (e) { st.log.push('단락 오류 ' + String(e?.message || e).slice(0, 80)); }
    }
    for (let i = 0; i < 20 && Date.now() - now < PRE_WALL && st.sub <= 34 && !st.stop; i++) {
      if (!(await preStep(env, st, ov))) break;
    }
    if (ov.models.every(m => gemOut(m))) {
      if (litOn) st.log.push('가벼운 모델 한도 → 직역이 쉬면 검사 모델 남은 몫으로 이어서');   // v2.1.6 오늘을 닫지 않음
      else { await metaSet(env, 'pstop', pday()); st.log.push('Gemini 하루 한도 → 내일'); }
    }
  } catch (e) {
    st.log.push('오류: ' + String(e?.message || e).slice(0, 120));
  } finally {
    const n = GEMN.n; CRONP = null; GEMN = null;
    if (n) await gemAdd(env, n);
    await metaSet(env, 'plock', 0);
    await metaSet(env, 'plast', JSON.stringify({ t: new Date(now).toISOString(), ms: Date.now() - now, sub: st.sub + 2, made: st.made, gem: n, log: st.log.slice(0, 20) }));
  }
}

/* ================================================================
   v1.3.15 📜 직역 · 원문 설명 미리 만들기 (신약 · 마태복음부터 · 2분마다 조금씩)
   - 자료: 빌드 때 만든 data/gntw/{책}/{장}.json (STEP Bible 헬라어 낱말 · 한국어 뜻표 · 문법 · Abbott-Smith 사전)
   - 개역개정 문장은 AI에게 주지 않음 → 원문만 보고 옮김
   - LIT_N 절씩: ① 쓰기 → ② 검사 (직역이 틀린 절은 이유를 붙여 한 번 다시 쓰고 다시 검사 · 그래도 틀리면 직역은 비움)
   - 원문 설명은 검사에서 걸리면 버림 (자료에 없는 말 · 막연함 · 적용)
   - 하루(태평양 시간) LIT_MAX 번까지 · 미리 만들기 전체 몫(PRE_GEM_MAX) 안에서
   ================================================================ */
const LIT_MAX = 380;       // 하루 요청 수 (v2.0.0: 좋은 모델 쓰기 ~70 + 가벼운 모델 검사 · 연결 ~300)
const LIT_MAX_PAUSE = 450; // v1.3.17 ⑦ 해설 미리 만들기가 쉬는 날에는 직역을 늘림 (승인됨)
/* v2.0.0 직역은 좋은 모델로 (사용자 요청: 품질을 올리면서 신약 전체를 빨리)
   - 좋은 모델마다 하루 무료 몫이 따로 있음 → 차례로 돌려 씀 (한 모델이 바쁘거나 다 쓰면 다음 모델)
   - hydrogen 은 폰에서 해설을 바로 만들 때도 쓰므로 직역에는 하루 LIT_W_CAP 까지만
   - 좋은 모델이 모두 안 되면 가벼운 모델로 대신 쓰지 않고 다음 차례를 기다림 */
// v2.1.3 gemini-3.5-flash 를 다섯째로 더함 (12/18 마태복음 7:1-24 24절 시험 통과 89초 · 품질 같은 급) · 맨 뒤 = 다른 넷을 다 쓴 뒤에만 씀
const MP_P = 'mp1|';   // v2.1.17 💡 말씀 풀이 (CACHE_VER 와 상관없이 그대로 둠)
const mpKey = (b, c, v) => `${MP_P}${b}.${c}.${String(v).padStart(3, '0')}`;
const LIT_W_MODELS = ['gemini-3.6-flash', 'gemini-3.8-flash', 'gemini-3-flash-preview', 'gemini-4-hydrogen', 'gemini-3.5-flash'];   // 12/21 헬륨은 💡 말씀 풀이 몫으로 돌림 (직역이 💡보다 약 2,000절 앞서 있음)
// v2.1.17 4-helium: 갈 2:17-21 · 눅 1:1-4 시험에서 지금 직역과 같은 수준 → 맨 끝(다른 모델이 모두 쉴 때만) · 하루 20번까지 (나머지는 💡 말씀 풀이 몫)
const LIT_W_CAP = { 'gemini-4-hydrogen': 12, 'gemini-4-helium': 20 };
/* v2.0.5 모델마다 한 번에 쓰는 절 수 (실제로 시험해서 된 만큼만)
   - 3.6-flash: 26절 시험 통과 (84초) → 24
   - 3-flash-preview: 24절은 생각이 너무 길어 글자 한도에 걸림 (12/17 두 번) → 14
   - 3.8-flash: 24절 시험 때 구글이 바빠서(503) 확인 못 함 → 14 (시험 뒤 올림)
   - 4-hydrogen: 느림 (24절 125초 → 끊김) → 14
   - 하루에 두 번 끊기면(524 · 시간 초과 · 글자 한도) 그 모델은 그날 14절로 */
const LIT_W_N = { 'gemini-4-helium': 14, 'gemini-3.6-flash': 24, 'gemini-3.8-flash': 14, 'gemini-3-flash-preview': 14, 'gemini-4-hydrogen': 14, 'gemini-3.5-flash': 24 };
async function litWN(env, m) {
  let base = LIT_W_N[m] || 14;
  try { const o = JSON.parse((await metaGet(env, 'lwn')) || '{}'); const x = Number(o?.[m]); if (x >= 6 && x <= 26) base = x; } catch { /* */ }   // 시험해서 된 모델만 관리자가 올림 (meta lwn)
  const s = Number(await metaGet(env, `lw524|${m}|${pday()}`)) || 0;
  return s >= 2 ? Math.min(base, 14) : base;
}
// 어려운 장: 가벼운 모델 대신 (쓴 것과 다른) 좋은 모델이 검사
const LIT_HARD = new Set(['39.5', '39.6', '39.16', '44.9', '45.14', '57.6', '58.2', '61.3']);
async function lwAdd(env, m) { try { await env.DB.prepare("INSERT INTO meta (k, v) VALUES (?, '1') ON CONFLICT(k) DO UPDATE SET v = CAST(v AS INTEGER) + 1").bind(`lw|${m}|${pday()}`).run(); } catch { /* */ } }
async function litWriters(env) {
  const day = pday(), out = [];
  for (const m of LIT_W_MODELS) {
    if (gemOut(m)) continue;
    const cap = LIT_W_CAP[m];
    if (cap && (Number(await metaGet(env, `lw|${m}|${day}`)) || 0) >= cap) continue;
    out.push(m);
  }
  return out;
}
async function litWriteLLM(env, input, force) {
  const models = force && force.length ? force : await litWriters(env);   // v2.1.16 force = 시험(lit-try)에서만 모델 지정
  if (!models.length) throw new Error('좋은 모델이 오늘은 모두 쉼 → 내일');
  const w = await litLLM(env, LIT_W_PROMPT, input, { max_tokens: 30000, effort: 'medium', models, stream: true, haltOn: /gemini 524|timed? ?out|aborted/i });
  await lwAdd(env, w.model);
  return w;
}
async function litMax(env) {
  try { const o = await prePauseCfg(env); if (o && o.until && pday() < o.until) return LIT_MAX_PAUSE; } catch { /* */ }
  return LIT_MAX;
}
const LIT_N = 18;          // 한 번에 쓰는 절 수 (기본) · meta 'ln' 으로 바꿈 (스트리밍이 되면 한 장 통째로 ~40) · 끊기면(524) 자동으로 줄임
async function litN(env) { const n = Number(await metaGet(env, 'ln')); return n >= 6 && n <= 60 ? n : LIT_N; }
/** 이번에 쓸 절: n 절 안팎 · 한 장을 고르게 나눔 (예: 48절 · n 40 → 24 + 24) */
function litTake(miss, n) {
  if (miss.length <= Math.ceil(n * 1.25)) return miss.slice();
  const parts = Math.ceil(miss.length / n);
  return miss.slice(0, Math.ceil(miss.length / parts));
}
// v1.3.17: 3.5-flash-lite 는 뺌 — 3.1 이 바쁠 때 대신 쓰면 헬라어 순서대로 낱말만 늘어놓은 글을 씀 (마 5~6장에서 확인). 3.1 이 안 되면 다음 차례에 다시
const LIT_MODELS = ['gemini-3.1-flash-lite'];
const LIT_ORDER = Array.from({ length: 27 }, (_, i) => 39 + i).flatMap(b => Array.from({ length: CH[b] }, (_, i) => [b, i + 1]));
const LIT_P = `${CACHE_VER}|lt2|`;   // v2.0.0 새 규칙(한다체 · 좋은 모델 · 원문 설명 없음)으로 신약 전체를 처음부터 → 새 자리
const litKey = (b, c, v) => `${LIT_P}${b}.${c}.${v}`;
const LIT_W_PROMPT = `너는 신약 헬라어 원문을 한국어로 옮기는 성경 언어학자다. 자료에는 몇 절의 헬라어 원문이 낱말마다 [헬라어 = 한국어 뜻 · 문법] 으로 풀려 있고, 그 아래 주요 낱말의 사전 설명(Abbott-Smith, 영어)이 있다. 이 자료는 STEP Bible(Tyndale House)에서 왔다.

할 일: 절마다 그 절의 헬라어를 한국어로 충실하게 옮긴 직역 한 줄. (설명은 쓰지 않는다)

가장 중요한 원칙: 어떤 한국어 성경 번역(개역개정 등)의 문장이나 낱말 선택도 따르지 않는다. 오직 주어진 헬라어 낱말·문법·사전 설명만 보고 옮긴다. 기억하는 번역문을 옮겨 적지 않는다.

직역 규칙
- 헬라어에 있는 낱말은 하나도 빠뜨리지 않고, 없는 뜻은 더하지 않는다. 우리말이 되게 하려고 꼭 넣어야 하는 말은 [ ] 안에 넣는다 (예: [그가]).
- 시제·법·태·인칭·수를 지킨다. 현재는 현재로 (이야기 속 현재 "말한다"도 그대로), 명령은 명령으로, 수동은 수동으로, 분사는 "~하면서/~한 후/~하는" 중 문법에 맞게.
- 모든 낱말은 지금 교회나 한국어 성경에서 어떻게 부르든 상관없이 원어 뜻 그대로 옮긴다. 굳어진 번역어(성령, 독생자, 일용할, 세례, 인자, 천사, 사도, 복음, 회개, 귀신, 서기관 등)로 바꾸지 않는다 (예: πνεῦμα ἅγιον → 거룩한 영, μονογενής → 하나뿐인, υἱὸς τοῦ ἀνθρώπου → 사람의 아들).
- 원어 뜻을 조금도 바꾸지 않는다. 한국어 한 낱말이 원어 뜻과 어긋나면(뜻이 더해지거나 빠지면) 풀어서 쓴다 (예: ἀφίημι 의 "두고 떠나다" 갈래를 "떠나다"로 줄이지 않음). 낱말 뜻에 "(?)" 가 붙어 있으면 (사전도 뜻이 확실하지 않다고 하는 낱말) 직역에서도 그 낱말 뒤에 (?) 를 붙인다.
- 낱말 뜻은 주어진 한국어 뜻을 기본으로 하되 문맥에 맞게 자연스럽게 활용한다 (조사·어미를 붙임). 사람·땅 이름은 주어진 한국어 뜻을 글자 그대로 쓴다 (예: 예수스(예수), 아모스(아몬)). 이름이 아닌 낱말 뜻에 붙은 괄호는 설명이므로 직역에서는 괄호 앞의 말로 옮긴다 (예: 일어남(부활) → 일어남). 다만 뜻이 헷갈릴 수 있는 말은 처음 한 번 괄호를 둔다 (예: 사자(보냄받아 전하는 자)). 같은 절 안에서 두 번째부터는 괄호를 빼도 된다. 괄호는 앞말에 띄어쓰기 없이 붙인다 (예: 예수스(예수)께서).
- 관사(ὁ, ἡ, τό 등)는 옮기지 않는다. 관사에 "그"를 붙이지 않는다. "이/그/저"는 지시하는 낱말(οὗτος, ἐκεῖνος 등)에만 쓴다.
- 문체는 한다체 하나로 통일한다: 이야기 · 편지 · 설교 · 대화 모두 문장 끝은 "~다", 명령은 "~하라", 물음은 "~느냐/~는가". 편지(바울 서신 등)에서도 "~습니다/~입니다/~합니다"를 쓰지 않는다.
- 하나님·예수에 대한 말은 높임말(~께서, ~하신다), 그 밖에는 평어로 쓴다.
- 예외는 하나뿐: 하나님이나 예수를 부르며 드리는 말(기도 · 간청)은 "너" 대신 "당신"을 쓰고, 그분께 드리는 명령형은 "~해 주십시오" 꼴로 쓴다 (예: 주십시오, 거룩하게 되게 해 주십시오).
- 반드시 자연스러운 한국어 문장으로 쓴다. 어순은 한국어 어순(주어 → 목적어 → 서술어, 꾸미는 말은 꾸밈받는 말 앞)이다. 헬라어 낱말 순서대로 늘어놓지 않는다.
  · 소유를 나타내는 말(σου, ἡμῶν, ὑμῶν, αὐτοῦ 등)은 명사 앞에 둔다: "빚들을 우리의" ✗ → "우리의 빚들을" ○
  · 서술어는 그 마디의 끝에 둔다: "[그가] 보았다 두 형제를" ✗ → "[그가] 두 형제를 보았다" ○
  · 낱말을 쉼표로 끊어 늘어놓지 않는다. 토씨(의, 처럼, 이다)를 따로 떼어 쓰지 않는다.
  · 어순을 한국어로 바꾸는 것은 뜻을 바꾸는 것이 아니다. 낱말의 뜻 · 시제 · 법 · 태는 그대로 지킨다. 원문이 강조하려고 앞에 둔 말이 있어도 직역은 한국어 어순으로 쓴다.
- † 표시가 붙은 낱말(일부 사본에만 있는 말)은 직역에 넣지 않는다. 절 전체가 † 이면 직역을 빈 문자열로 둔다.

- 주어진 절은 하나도 빠짐없이 모두 출력한다.

출력: JSON 객체 하나만. 다른 글은 쓰지 않는다. 주어진 절을 빠짐없이 순서대로.
{"v":[{"n":22,"lit":"직역"}]}
n 은 절 번호(숫자).`;
const LIT_C_PROMPT = `너는 신약 헬라어 번역의 검사자다. 자료에는 절마다 헬라어 낱말 [헬라어 = 한국어 뜻 · 문법] 과 사전 설명이 있고, 그 아래 검사할 한국어 직역 [번호L] 들이 있다.
다음 중 하나라도 해당하는 것만 골라낸다:
직역(L): 헬라어 낱말을 빠뜨림 · 원문에 없는 뜻을 더함 ([ ] 안은 괜찮음) · 시제/법/태/인칭/수/주어를 틀리게 옮김 · 낱말 뜻을 잘못 옮김 (원어 뜻과 다른 한국어 낱말로 바꾸거나, 교회에서 굳어진 말로 바꿔 원어 뜻이 달라진 것 포함) · † 낱말을 넣음 · 뜻이 통하지 않는 문장 · 헬라어 낱말 순서대로 늘어놓기만 해서 자연스러운 한국어 문장이 아닌 것 (예: "놓아주십시오 우리에게 빚들을 우리의", "너희가 이다 그 소금 땅의") · 하나님이나 예수를 부르며 하는 말(기도 등)에서 "너"라고 부르거나 그분께 "~하라"로 명령한 것 ("당신" · "~해 주십시오" 여야 함) · 하나님이나 예수께 드리는 말이 아닌데 "~습니다/~입니다/~합니다"체로 쓴 것 (한다체여야 함 · 편지도 마찬가지).
설명(N): 주어진 문법·사전 설명에 없는 내용(역사·신학·해석, "신적 수동태" 같은 해석 용어)을 말함 · 문법을 틀리게 설명 · 흔한 시제·법을 그냥 설명하거나 "단번에/계속해서/결코"처럼 시제 뜻을 부풀림 · 한국어 번역 이야기 · 막연함 · 적용/교훈 · 설명할 가치가 없는 당연한 말.
자연스러운 한국어 어순으로 바꾼 것, 조사, 자연스러운 풀어 쓰기 같은 사소한 차이는 문제 삼지 않는다.
틀렸다고 하기 전에 꼭 확인한다 (v2.0.2):
- "원문에 없다"고 하기 전에 그 말이 위 헬라어 낱말 목록에 있는지 하나씩 찾아본다. 목록에 있는 낱말(분사 · 접속사 포함)을 옮긴 말이면 원문에 없는 것이 아니다.
- 이 직역의 정해진 방식은 문제가 아니다: γάρ → "왜냐하면 … 때문이다" · 분사 → "~하고 / ~한 후 / ~하면서" · 신적 존재에 대한 높임말("~께서 · ~시") · 이름의 괄호 "예수스(예수)".
- 사전 설명에 있는 뜻 가운데 문맥에 맞는 것으로 옮겼으면 문제 삼지 않는다. 뜻이 실제로 달라지거나, 빠지거나, 원문에 없는 뜻이 더해진 것만 고른다.
- † 표시 낱말은 우리가 따르는 원문에는 없고 후대 사본에만 있는 낱말이다. 직역에 없어야 맞으므로 "빠뜨렸다"고 하지 않는다. † 낱말을 넣었다고 할 때는 그 † 낱말의 뜻이 직역에 실제로 들어 있을 때만이다 (다른 낱말을 옮긴 말을 † 낱말로 착각하지 않는다).
- 확실히 틀린 것만 고르고, why 에는 어느 헬라어 낱말이 어떻게 틀렸는지 적는다.
출력: JSON 하나만. {"bad":[{"id":"22L","why":"무엇이 틀렸는지 짧게"}]} · 문제없으면 {"bad":[]}`;
const LIT_BAN = /(야 합니다|야 하겠|합시다|바랍니다|기도하|기도합|아멘|우리도 |본받|교훈|우리 삶|오늘날 우리|오늘 우리|깊은 의미|중요한 의미|큰 의미|놀라운 은혜|중요한 진리)/;
// 흔한 시제 설명 · 과장 · 해석 용어 · 번역 이야기는 원문 설명에서 뺌
const LIT_NOTE_BAN = /(시제로|시제를|분사로서|태로서|법으로서|명령법으로|단번|단호|결코|지속|계속해서|신적 수동|번역되|번역은|번역에서|번역하|개역|강조합니다)/;
const grNorm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\u0370-\u03ff\u1f00-\u1fff]/g, '').toLowerCase();

const GW = new Map();
async function litChapData(env, b, c) {
  const k = `${b}.${c}`;
  if (GW.has(k)) return GW.get(k);
  if (CRONL) CRONL.sub++;
  const r = await env.ASSETS.fetch(new Request(`https://assets.local/data/gntw/${b}/${c}.json`));
  const j = r.ok ? await r.json().catch(() => null) : null;
  if (j && Array.isArray(j.v)) { if (GW.size > 4) GW.clear(); GW.set(k, j); return j; }
  return null;
}
/** AI에게 줄 자료: 절마다 낱말 풀이 + 그 절들에 나오는 주요 낱말의 사전 설명 */
function litInput(d, c, vs) {
  const used = new Set();
  const lines = vs.map(v => {
    const ws = d.v[v - 1] || [];
    ws.forEach(w => { if (w[1] !== '관사') used.add(w[4]); });
    return `[${c}:${v}] ` + ws.map(([g, ko, m, f]) => `${f === 'x' ? '†' : ''}${g} = ${ko}${m ? ' · ' + m : ''}`).join(' / ');
  });
  const lex = [...used].map(li => d.lx[li]).filter(Boolean).map(([lem, s, eng, def]) => `${lem} (${s}) ${eng}: ${def}`);
  return `${lines.join('\n')}\n\n사전 설명 (Abbott-Smith):\n${lex.join('\n')}`;
}
/** v1.3.17 기계 검사: 고장 난 직역 (이상한 글자 · 떨어진 토씨 · 헬라어 어순) → 이유 · 괜찮으면 '' */
function litGate(lit) {
  const s = String(lit || '');
  if (!s) return '';
  if (/[^가-힣\u0370-\u03ff\u1f00-\u1fff0-9\s.,;:!?'"“”‘’()\[\]·\-—…]/.test(s)) return '이상한 글자(영문 · ~ · 기호 · 다른 나라 글자)가 들어 있음';
  const toks = s.replace(/예 예|아니 아니/g, '').split(/\s+/).map(t => t.replace(/[\[\]().,;:!?'"“”‘’]/g, ''));
  if (toks.some(t => ['이다', '처럼', '의', '아니', '이며'].includes(t))) return '토씨나 "이다"가 따로 떨어져 있음 (헬라어 순서대로 낱말만 늘어놓음)';
  if (/[가-힣]다 [가-힣]+(을|를)(\s|[.,]|$)/.test(s.replace(/\[[^\]]*\]\s?/g, ''))) return '서술어 뒤에 목적어가 옴 (헬라어 어순 그대로 · 한국어 어순으로 써야 함)';
  return '';
}
function litParse(o, d, vs) {
  const out = {};
  for (const x of Array.isArray(o?.v) ? o.v : []) {
    const n = Number(x?.n);
    if (!vs.includes(n) || out[n]) continue;
    const ws = d.v[n - 1] || [];
    const allX = ws.length > 0 && ws.every(w => w[3] === 'x');
    let lit = clip(x?.lit, 600).replace(/\s+/g, ' ').trim().replace(/([가-힣])\s+\(([가-힣·?]+)\)/g, '$1($2)');
    if (allX || !/[가-힣]/.test(lit) || LIT_BAN.test(lit)) lit = '';
    const gate = litGate(lit);
    if (gate) lit = '';
    // 이름은 낱말 뜻표 그대로 (예: "예수께서" → "예수스(예수)께서") · 절마다 처음 한 번만
    if (lit) for (const w of ws) {
      const m = /^([가-힣 ]+)\(([가-힣 ·]+)\)$/.exec(w[1] || '');
      if (!m || !/이름/.test(w[2] || '') || lit.includes(w[1])) continue;
      // 헬라어 발음만 썼으면 괄호(성경의 이름)를 붙이고, 성경의 이름만 썼으면 헬라어 발음을 앞에 · 예: 요세스(요세·요셉)
      const hit = [m[1], ...m[2].split('·')].map(t => t.trim()).filter(Boolean).find(t => lit.includes(t));
      if (!hit) continue;
      const at = lit.indexOf(hit);
      if (at >= 0) lit = lit.slice(0, at) + w[1] + lit.slice(at + hit.length);
    }
    const gs = new Set(ws.map(w => grNorm(w[0])));
    const notes = [].slice(0, 2)   // v2.0.0 AI가 쓰는 원문 설명은 그만둠 (사용자 결정 · 출처 있는 고전 주석에서만).map(t => ({ w: clip(t?.w, 60).trim(), t: clip(t?.t, 360).replace(/\s+/g, ' ').trim() }))
      .filter(t => t.w && /[가-힣]/.test(t.t) && !LIT_BAN.test(t.t) && !LIT_NOTE_BAN.test(t.t) && t.w.split(/\s+/).every(g => gs.has(grNorm(g))));
    out[n] = gate ? { lit, notes, gate } : { lit, notes };
  }
  return out;
}
async function litCheck(env, d, c, res, hard = false, writer = '') {
  const vs = Object.keys(res).map(Number).filter(v => res[v].lit || res[v].notes.length);
  if (!vs.length) return { bad: new Map(), model: '' };
  const items = vs.flatMap(v => [res[v].lit ? `[${v}L] ${res[v].lit}` : '', ...res[v].notes.map((t, i) => `[${v}N${i + 1}] (${t.w}) ${t.t}`)]).filter(Boolean);
  const good = hard ? (await litWriters(env)).filter(m => m !== writer) : [];
  const input = `${litInput(d, c, vs)}\n\n검사할 것:\n${items.join('\n')}`;
  const badOf = r => { const m = new Map(); for (const x of Array.isArray(r?.out?.bad) ? r.out.bad : []) { const id = String(x?.id || '').trim().toUpperCase(); if (id) m.set(id, clip(x?.why, 200)); } return m; };
  if (good.length) {   // 어려운 장: 다른 좋은 모델이 한 번 (믿을 만함)
    const r = await litLLM(env, LIT_C_PROMPT, input, { max_tokens: 16000, effort: 'medium', models: [...good, ...LIT_MODELS], stream: true });
    if (LIT_W_MODELS.includes(r.model)) await lwAdd(env, r.model);
    if (LIT_W_MODELS.includes(r.model)) return { bad: badOf(r), model: r.model, n: 1 };
  }
  // v2.0.2 가벼운 모델은 같은 직역을 두고 답이 흔들림 (맞는 직역을 틀렸다고 함) → 따로 두 번 검사해서 두 번 다 틀렸다고 한 절만 고침
  const opt = { max_tokens: 12000, effort: 'medium', models: LIT_MODELS };
  const rs = await Promise.allSettled([litLLM(env, LIT_C_PROMPT, input, opt), litLLM(env, LIT_C_PROMPT, input, opt)]);
  const ok = rs.filter(x => x.status === 'fulfilled').map(x => x.value);
  if (!ok.length) throw rs[0].reason;
  if (ok.length === 1) return { bad: badOf(ok[0]), model: ok[0].model, n: 1 };   // 하나가 실패하면 남은 하나를 따름 (더 엄격한 쪽)
  const a = badOf(ok[0]), b = badOf(ok[1]), bad = new Map();
  for (const [id, why] of a) if (b.has(id)) bad.set(id, clip(why, 200));
  const one = new Map([...a, ...b].filter(([id]) => !bad.has(id)));   // 한 번만 틀렸다고 한 것 → 직역은 쓰되 "의문"으로 남겨 나중에 좋은 모델이 다시 봄
  return { bad, one, model: ok[0].model, n: 2 };
}
/** v2.0.0 한 번 쓰고 검사 → { ok: {절: {lit, notes, m}}, bad: Map(절 → 이유) } · why = {절: 지난번 문제} */
async function litOnce(env, d, b, c, vs0, why = {}) {
  // v2.0.5 좋은 모델을 차례로 · 모델마다 자기가 감당하는 절 수까지만 (앞 모델이 바쁘면 다음 모델은 자기 절 수로 줄여서)
  const ws0 = await litWriters(env);
  if (!ws0.length) throw new Error('좋은 모델이 오늘은 모두 쉼 → 내일');
  const cap = await litN(env), tries = [];
  // 이번 절 수를 감당하는 모델 가운데 몫이 작은 모델부터 (적은 절 · 다시 쓰기에 3.6-flash 의 큰 몫을 쓰지 않게) · 감당 못 하는 모델은 뒤에 (그때는 자기 절 수로 줄여서)
  const wn = new Map(); for (const m of ws0) wn.set(m, Math.min(cap, await litWN(env, m)));
  const ws = [...ws0].sort((x, y) => (wn.get(x) >= vs0.length ? 0 : 1) - (wn.get(y) >= vs0.length ? 0 : 1) || (wn.get(x) >= vs0.length ? wn.get(x) - wn.get(y) : wn.get(y) - wn.get(x)) || ws0.indexOf(x) - ws0.indexOf(y));
  let w = null, vs = vs0;
  for (const m of ws) {
    const vv = vs0.slice(0, wn.get(m));
    const fix = vv.filter(v => why[v]).map(v => `${c}:${v} ${why[v]}`);
    try {
      w = await litLLM(env, LIT_W_PROMPT, litInput(d, c, vv) + (fix.length ? `\n\n(주의: 아래 절은 지난번 직역에 문제가 있었으니 고쳐서 옮기세요)\n${fix.join('\n')}` : ''), { max_tokens: 30000, effort: 'medium', models: [m], stream: true, haltOn: /gemini 524|timed? ?out|aborted/i });
      await lwAdd(env, w.model);
      vs = vv;
      break;
    } catch (e) {
      const t = (Array.isArray(e?.tries) && e.tries.length ? e.tries : [{ model: m, err: String(e?.message || e).slice(0, 200) }]);
      tries.push(...t);
      // 오래 걸려 끊긴 것(524 · 시간 초과 · 글자 한도)은 그 모델에 한 번 적고 이번 차례는 끝냄 (같은 차례에 또 오래 기다리지 않게)
      if (/ 524|timeout|aborted|timed out|MAX_TOKENS/i.test(JSON.stringify(t) + String(e?.message || ''))) {
        try { await env.DB.prepare("INSERT INTO meta (k, v) VALUES (?, '1') ON CONFLICT(k) DO UPDATE SET v = CAST(v AS INTEGER) + 1").bind(`lw524|${m}|${pday()}`).run(); } catch { /* */ }
        break;
      }
    }
  }
  if (!w) { const e = new Error('AI를 사용할 수 없습니다'); e.tries = tries; throw e; }
  const res = litParse(w.out, d, vs);
  // v2.1.7 검사 모델(가벼운)이 오늘 한도면 다른 좋은 모델이 검사 (어려운 장과 같은 길 · 더 믿을 만함) → 직역이 멈추지 않음
  const ck = await litCheck(env, d, c, res, LIT_HARD.has(`${b}.${c}`) || gemOut(LIT_MODELS[0]), w.model);
  const ok = {}, bad = new Map();
  for (const v of vs) {
    const r = res[v];
    if (!r) { if (!(d.v[v - 1] || []).every(x => x[3] === 'x')) bad.set(v, '지난번에 이 절을 빠뜨림'); continue; }
    if (r.gate) { bad.set(v, `앞의 직역의 문제: ${r.gate}`); continue; }
    if (ck.bad.has(`${v}L`)) { bad.set(v, `앞의 직역 "${clip(r.lit, 200)}" 의 문제: ${ck.bad.get(`${v}L`)}`); continue; }
    ok[v] = { lit: r.lit, notes: [], m: w.model, ...(ck.one?.has(`${v}L`) ? { q: ck.one.get(`${v}L`) } : {}) };   // v2.0.2 q = 검사 한 번만 걸린 이유 (의문 · 나중에 다시 봄)
  }
  return { ok, bad, model: w.model, vs };
}
/** 몇 절을 쓰고 검사 → { 절: {lit, notes, m} } (시험 경로 lit-try 용 · 틀린 절은 곧바로 한 번 더) */
async function litChunk(env, d, c, vs, force) {
  const input = litInput(d, c, vs);
  const w = await litWriteLLM(env, input, force);
  let res = litParse(w.out, d, vs);
  let ck = await litCheck(env, d, c, res);
  const redo = Object.keys(res).map(Number).filter(v => ck.bad.has(`${v}L`) || res[v].gate);
  const lost = vs.filter(v => !res[v] && !(d.v[v - 1] || []).every(x => x[3] === 'x'));
  const again = [...redo, ...lost];
  const drop = (r, bad) => { for (const v of Object.keys(r)) r[v].notes = r[v].notes.filter((_, i) => !bad.has(`${v}N${i + 1}`)); };
  drop(res, ck.bad);
  if (again.length) {
    const why = redo.map(v => res[v].gate ? `${c}:${v} 앞의 직역의 문제: ${res[v].gate}` : `${c}:${v} 앞의 직역 "${res[v].lit}" 의 문제: ${ck.bad.get(`${v}L`)}`).join('\n');
    try {
      const w2 = await litWriteLLM(env, `${litInput(d, c, again)}${why ? `\n\n(주의: 아래 문제를 고쳐서 다시 옮기세요)\n${why}` : ''}`, force);
      const r2 = litParse(w2.out, d, again);
      const ck2 = await litCheck(env, d, c, r2);
      drop(r2, ck2.bad);
      for (const v of again) {
        if (!r2[v]) { if (res[v]) res[v].lit = ''; continue; }
        if (ck2.bad.has(`${v}L`) || r2[v].gate) r2[v].lit = '';
        res[v] = { lit: r2[v].lit, notes: r2[v].notes.length ? r2[v].notes : (res[v]?.notes || []) };
      }
    } catch { for (const v of redo) res[v].lit = ''; }
  }
  for (const v of Object.keys(res)) { delete res[v].gate; res[v].m = w.model; }
  return res;
}
/* v1.3.17 ① 직역 낱말 ↔ 헬라어 낱말 연결
   - 직역은 그대로 두고 (글자 하나도 안 바꿈), 어절마다 그 뜻이 나온 헬라어 낱말 번호만 따로 적음
   - 검사: 어절 수 · 번호 범위 · 낱말 뜻과 어절이 겹치는지 · 낱말이 얼마나 짝지어졌는지 → 어긋나면 버리고 한 번 더 · 그래도 안 되면 연결 없이 둠 */
const LIT_M_PROMPT = `너는 헬라어 원문과 그 한국어 직역을 낱말 단위로 짝짓는 사람이다. 자료에는 절마다 헬라어 낱말 목록(번호 헬라어 = 한국어 뜻 · 문법)과, 그 절의 직역을 어절(띄어쓰기 단위)로 나눈 목록이 있다.
할 일: 직역의 어절마다, 그 어절의 뜻이 나온 헬라어 낱말의 번호를 적는다.
- 한 어절이 여러 헬라어 낱말에서 왔으면 번호를 모두 적는다 (예: [3,4]).
- 한 헬라어 낱말이 여러 어절로 풀렸으면 그 어절마다 같은 번호를 적는다 (예: "두고" [5], "떠나라" [5]).
- [ ] 안에 우리말이 되게 덧붙인 어절, 헬라어 낱말이 없는 어절은 빈 배열 [] 이다.
- 관사는 직역에 "그"로 옮겨진 경우에만 짝짓는다. † 낱말은 직역에 없으므로 짝짓지 않는다.
- 직역 문장을 고치거나 어절을 합치거나 나누지 않는다. 주어진 어절 순서대로 번호만 적는다.
출력: JSON 하나만. 주어진 절을 빠짐없이.
{"v":[{"n":절번호,"m":[[번호,...],[],...]}]}  (위 모양만 따르고, 번호는 그 절의 실제 낱말 번호로)
n 은 절 번호, m 의 길이는 그 절의 어절 수와 꼭 같아야 한다.`;
const LIT_M_N = 24;   // v2.0.0: 요청 수를 아끼려고 한 번에 24절
const litToks = lit => String(lit || '').split(' ').filter(Boolean);
const HG_COMMON = new Set('은는이가을를에의와과도로다하고서며면게니라한된될할을'.split(''));
const HG_SAME = { 내: '나', 네: '너', 제: '저' };   // 나의→내 · 너의→네 같은 바뀐 꼴
const hgSet = t => new Set([...String(t || '').replace(/\([^)]*\)/g, ' ').replace(/[^가-힣]/g, '')].map(ch => HG_SAME[ch] || ch).filter(ch => !HG_COMMON.has(ch)));
function litMapInput(d, c, items) {
  return items.map(({ v, x }) => {
    const ws = d.v[v - 1] || [];
    const toks = litToks(x.lit);
    return `[${c}:${v}] 헬라어: ` + ws.map(([g, ko, m, f], i) => `${i + 1} ${f === 'x' ? '†' : ''}${g} = ${ko}${m ? ' · ' + m : ''}`).join(' / ') +
      `\n직역 어절 (${toks.length}개): ` + toks.join(' | ');
  }).join('\n\n');
}
/** 한 절의 연결이 믿을 만한지 검사 → 0부터 세는 번호 배열들 또는 null
   - 낱말 뜻과 어절이 한 글자도 겹치지 않는 짝은 뺌 (틀린 연결을 보여 주느니 안 보여 줌)
   - 빠진 짝이 너무 많으면 (어긋나게 짝지은 것) 그 절은 버림
   - 연결 없는 어절은, 아직 짝 없는 낱말 가운데 뜻이 분명히 겹치는 것이 딱 하나일 때만 이어 줌 */
function litMapCheck(ws, lit, m) {
  const toks = litToks(lit);
  if (!Array.isArray(m) || m.length !== toks.length) return null;
  const out = [];
  let checked = 0, hit = 0;
  const isAdd = t => /^\[[^\]]*\][.,!?;:"'”’]*$/.test(t);
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    let ids = (Array.isArray(m[i]) ? m[i] : []).map(Number).filter(n => Number.isInteger(n) && n >= 1 && n <= ws.length && ws[n - 1][3] !== 'x').map(n => n - 1);
    ids = [...new Set(ids)].slice(0, 6);
    if (isAdd(t)) ids = [];   // [ ] 안 덧붙인 말
    const b = hgSet(t);
    ids = ids.filter(j => {
      const ko = ws[j][1] || '';
      if (ko === '관사' || !/[가-힣]/.test(ko)) return true;
      const a = hgSet(ko);
      if (!a.size) return true;
      checked++;
      if ([...a].some(ch => b.has(ch))) { hit++; return true; }
      return false;
    });
    out.push(ids);
  }
  if (checked >= 3 && hit / checked < 0.5) return null;
  const content = ws.map((w, j) => j).filter(j => ws[j][3] !== 'x' && ws[j][1] !== '관사' && /[가-힣]/.test(ws[j][1] || ''));
  const covered = new Set(out.flat());
  for (let i = 0; i < toks.length; i++) {
    if (out[i].length || isAdd(toks[i])) continue;
    const b = hgSet(toks[i]);
    if (!b.size) continue;
    const cand = content.filter(j => {
      if (covered.has(j)) return false;
      const a = hgSet(ws[j][1]);
      const n = [...a].filter(ch => b.has(ch)).length;
      return a.size >= 2 && n >= 2;   // v2.0.2 한 글자만 겹치는 것(것 · 자 · 아)으로는 잇지 않음 ("못할 것이다" ≠ ὅτι)
    });
    if (cand.length === 1) { out[i] = cand; covered.add(cand[0]); }
  }
  const cover = content.length ? content.filter(j => covered.has(j)).length / content.length : 1;
  if (content.length >= 3 && cover < 0.5) return null;
  return out;
}
/** v2.0.2 AI 없이 기계로 먼저 연결: 이름은 이름끼리, 낱말 뜻과 글자가 겹치는 것끼리
   - 한 어절이 뜻이 겹치는 낱말 무리 하나와만 분명히 맞을 때만 (애매하면 비워 둠)
   - 같은 뜻의 낱말이 여러 번 나오면(낳다 ×3) 어절 수와 낱말 수가 같을 때만 차례대로 짝지음
   → 1부터 세는 번호 배열 (AI 답과 같은 꼴) · 뒤에서 litMapCheck 로 다시 검사 */
function litAutoMap(ws, lit) {
  const toks = litToks(lit);
  const ko = j => String(ws[j][1] || '');
  const content = ws.map((_, j) => j).filter(j => ws[j][3] !== 'x' && ko(j) !== '관사' && /[가-힣]/.test(ko(j)));
  const stem = g => g.replace(/\([^)]*\)/g, '').replace(/[^가-힣]/g, '').replace(/다$/, '');
  const best = toks.map(t => {
    if (t.startsWith('[')) return null;   // [ ] 덧붙인 말
    const b = hgSet(t), bare = t.replace(/^[^가-힣]+/, '');
    let top = 0, keys = new Set();
    for (const j of content) {
      const g = ko(j);
      const nm = g.includes('(') ? g.slice(0, g.indexOf('(')).replace(/[^가-힣]/g, '') : '';
      let sc = 0;
      if (nm.length >= 2 && bare.startsWith(nm)) sc = 100;
      else {
        const a = hgSet(g);
        if (!a.size) continue;
        const n = [...a].filter(ch => b.has(ch)).length;
        if (n < Math.min(2, a.size)) continue;
        if (a.size === 1 && (!bare.startsWith(stem(g) || '\u0000') || b.size > 2)) continue;   // 한 글자 뜻(그의 · 낳다 · 오다)은 어절이 그 말로 시작하고 짧을 때만 ("그들이" ≠ "그의" · "오히려" ≠ "오다")
        sc = n * 10 + (stem(g) && t.includes(stem(g)) ? 5 : 0);
      }
      if (sc > top) { top = sc; keys = new Set([g]); } else if (sc === top) keys.add(g);
    }
    return top > 0 && keys.size === 1 ? [...keys][0] : null;
  });
  const out = toks.map(() => []);
  const groups = new Map();
  best.forEach((g, i) => { if (g) { if (!groups.has(g)) groups.set(g, []); groups.get(g).push(i); } });
  for (const [g, ti] of groups) {
    const wj = content.filter(j => ko(j) === g);
    if (wj.length !== ti.length) continue;
    ti.forEach((i, x) => { out[i] = [wj[x] + 1]; });
  }
  return out;
}
/** 연결이 뜻 있는 낱말(접속사 · 불변화사 빼고)을 얼마나 덮는지 */
function litMapCover(ws, m) {
  const want = ws.map((_, j) => j).filter(j => ws[j][3] !== 'x' && ws[j][1] !== '관사' && /[가-힣]/.test(ws[j][1] || '') && !/^(접속사|불변화사|감탄사)/.test(ws[j][2] || ''));
  if (!want.length) return 1;
  const got = new Set((m || []).flat());
  return want.filter(j => got.has(j)).length / want.length;
}
async function litMapQueue(env) {
  const raw = await metaGet(env, 'lmq');
  if (raw != null && raw !== '') { try { return JSON.parse(raw); } catch { return []; } }
  // 처음: 이미 만든 직역이 있는 장을 모두 줄 세움 (v1.3.17 전에 만든 것도 연결을 붙이려고)
  const r = await env.DB.prepare('SELECT k FROM ai WHERE k >= ? AND k < ?').bind(LIT_P, `${CACHE_VER}|lt2}`).all();
  const have = new Set((r.results || []).map(x => x.k.split('|').pop().split('.').slice(0, 2).join('.')));
  const q = LIT_ORDER.map(([b, c]) => `${b}.${c}`).filter(k => have.has(k));
  await metaSet(env, 'lmq', JSON.stringify(q));
  return q;
}
async function litMapAdd(env, b, c) {
  try { const q = await litMapQueue(env); if (!q.includes(`${b}.${c}`)) { q.push(`${b}.${c}`); await metaSet(env, 'lmq', JSON.stringify(q)); } } catch { /* */ }
}
/** 줄의 맨 앞 장에서 연결이 없는 절을 LIT_M_N 개까지 연결 → AI를 불렀으면 true */
async function litMapStep(env, st) {
  const q = await litMapQueue(env);
  while (q.length) {
    const [b, c] = q[0].split('.').map(Number);
    const d = await litChapData(env, b, c);
    if (!d) { q.shift(); await metaSet(env, 'lmq', JSON.stringify(q)); continue; }
    const ks = d.v.map((_, i) => litKey(b, c, i + 1));
    const r = await env.DB.prepare(`SELECT k, v FROM ai WHERE k IN (${ks.map(() => '?').join(',')})`).bind(...ks).all();
    const items = [];
    for (const row of r.results || []) {
      let x; try { x = JSON.parse(row.v); } catch { continue; }
      if (x && x.lit && !Array.isArray(x.wm) && (Number(x.wa) || 0) < 2) items.push({ v: Number(row.k.split('.').pop()), x, k: row.k });
    }
    if (!items.length) { q.shift(); await metaSet(env, 'lmq', JSON.stringify(q)); return false; }
    items.sort((a, z) => a.v - z.v);
    // v2.0.2 기계 연결을 먼저 · 뜻 있는 낱말을 거의 다(85%) 덮고 검사도 통과하면 AI를 부르지 않음
    const auto = new Map();
    for (const it of items) { const m = litMapCheck(d.v[it.v - 1] || [], it.x.lit, litAutoMap(d.v[it.v - 1] || [], it.x.lit)); if (m) auto.set(it.v, m); }
    const done = items.filter(it => auto.has(it.v) && litMapCover(d.v[it.v - 1] || [], auto.get(it.v)) >= 0.85);
    if (!done.length && (await metaGet(env, 'ldone')) !== '1') {   // v2.0.5 신약 직역이 끝날 때까지 AI 연결은 미룸 → 가벼운 모델의 하루 몫을 직역 검사에 (기계 연결은 계속)
      let later = []; try { later = JSON.parse((await metaGet(env, 'lmql')) || '[]'); } catch { /* */ }
      if (!later.includes(q[0])) later.push(q[0]);
      await metaSet(env, 'lmql', JSON.stringify(later.slice(-400)));
      q.shift(); await metaSet(env, 'lmq', JSON.stringify(q));
      continue;
    }
    const part = done.length ? done.slice(0, 60) : items.slice(0, LIT_M_N);
    let w = null;
    if (!done.length) {
      try { w = await litLLM(env, LIT_M_PROMPT, litMapInput(d, c, part), { max_tokens: 16000, effort: 'medium', models: LIT_MODELS }); }
      catch (e) { st.log.push('연결 실패: ' + String(e?.message || e).slice(0, 60)); }   // 답이 잘리거나 읽지 못해도 아래에서 시도 횟수를 올림 (같은 절만 붙잡지 않게)
    }
    const got = new Map((Array.isArray(w?.out?.v) ? w.out.v : []).map(o => [Number(o?.n), o?.m]));
    let ok = 0, byM = 0;
    const rows = part.map(({ v, x, k }) => {
      const ws = d.v[v - 1] || [];
      let m = done.length ? auto.get(v) : litMapCheck(ws, x.lit, got.get(v));
      if (!done.length) {   // AI 연결과 기계 연결 가운데 더 많이 덮는 쪽 (둘 다 검사를 통과한 것만)
        const am = auto.get(v);
        if (am && (!m || litMapCover(ws, am) > litMapCover(ws, m))) { m = am; byM++; }
      } else byM++;
      if (m) { x.wm = m; delete x.wa; ok++; } else x.wa = (Number(x.wa) || 0) + 1;
      return env.DB.prepare('INSERT OR REPLACE INTO ai (k, v, t) VALUES (?, ?, ?)').bind(k, JSON.stringify(x), Date.now());
    });
    await env.DB.batch(rows);
    st.log.push(`연결 ${KO_NAME[b]} ${c}:${part[0].v}-${part[part.length - 1].v} → ${ok}/${part.length}절${done.length ? ' (기계)' : ` (AI · 기계 ${byM})`}`);
    st.made += ok;
    return true;
  }
  await metaSet(env, 'lmq', '[]');
  return false;
}
/* v2.0.5 "의문" 절 (가벼운 검사 두 번 중 한 번만 틀렸다고 한 절) → 좋은 모델이 다시 검사
   - 하루 1번 (신약 직역이 다 끝난 뒤에는 6번) · 한 번에 한 장의 의문 절 20개까지
   - 맞다고 하면 qc(검사한 모델)만 적음 · 틀렸다고 하면 qbad(이유)를 적고 다시 쓰기 줄(lredo)에 넣음
   - 다시 쓴 절(rd)은 다시 검사하지 않음 (오가며 계속 고치지 않게 · 주간 보고로 사람이 봄) */
async function litDoubtStep(env, st) {
  const day = pday();
  const lim = (await metaGet(env, 'ldone')) === '1' ? 6 : 1;
  const used = Number(await metaGet(env, `ldq|${day}`)) || 0;
  if (used >= lim) return false;
  const ws = await litWriters(env);
  if (!ws.length) return false;
  const r = await env.DB.prepare(`SELECT k, v FROM ai WHERE k >= ? AND k < ? AND v LIKE '%"q":"%' AND v NOT LIKE '%"qc":"%' AND v NOT LIKE '%"rd":1%' LIMIT 300`).bind(LIT_P, `${CACHE_VER}|lt2}`).all();
  const all = [];
  for (const row of r.results || []) {
    try { const x = JSON.parse(row.v); if (!x.q || x.qc || x.rd || !x.lit) continue; const [b, c, v] = row.k.split('|').pop().split('.').map(Number); all.push({ k: row.k, b, c, v, x }); } catch { /* */ }
  }
  if (!all.length) return false;
  all.sort((p, q) => p.b - q.b || p.c - q.c || p.v - q.v);
  const { b, c } = all[0];
  const part = all.filter(p => p.b === b && p.c === c).slice(0, 20);
  const d = await litChapData(env, b, c);
  if (!d) return false;
  await metaSet(env, `ldq|${day}`, String(used + 1));   // 실패해도 셈
  const vs = part.map(p => p.v);
  const by = new Set(part.map(p => p.x.m));
  const good = [...ws.filter(m => !by.has(m)), ...ws.filter(m => by.has(m))];   // 쓴 모델과 다른 모델을 먼저
  let w;
  try { w = await litLLM(env, LIT_C_PROMPT, `${litInput(d, c, vs)}\n\n검사할 것:\n${part.map(p => `[${p.v}L] ${p.x.lit}`).join('\n')}`, { max_tokens: 16000, effort: 'medium', models: good, stream: true, haltOn: /gemini 524|timed? ?out|aborted/i }); }
  catch (e) { st.log.push('의문 다시 검사 실패: ' + String(e?.message || e).slice(0, 60)); return true; }
  if (LIT_W_MODELS.includes(w.model)) await lwAdd(env, w.model);
  const bad = new Map();
  for (const x of Array.isArray(w?.out?.bad) ? w.out.bad : []) { const id = String(x?.id || '').trim().toUpperCase(); if (id) bad.set(id, clip(x?.why, 200)); }
  let redo = []; try { redo = JSON.parse((await metaGet(env, 'lredo')) || '[]'); } catch { /* */ }
  let nb = 0;
  await env.DB.batch(part.map(p => {
    const why = bad.get(`${p.v}L`);
    const x = { ...p.x, qc: w.model };
    if (why) { x.qbad = why; nb++; if (!redo.some(o => o.b === b && o.c === c && o.v === p.v)) redo.push({ b, c, v: p.v, why: `앞의 직역 "${clip(p.x.lit, 200)}" 의 문제: ${why}` }); }
    return env.DB.prepare('INSERT OR REPLACE INTO ai (k, v, t) VALUES (?, ?, ?)').bind(p.k, JSON.stringify(x), Date.now());
  }));
  await metaSet(env, 'lredo', JSON.stringify(redo.slice(-400)));
  st.log.push(`의문 다시 검사 ${KO_NAME[b]} ${c}장 ${vs.length}절 (${w.model.replace('gemini-', '')}) → 맞음 ${vs.length - nb} · 다시 씀 ${nb}`);
  return true;
}
/** v2.0.5 다시 쓰기 줄(lredo)의 맨 앞 장 → 직역 일거리 (한 번에 14절까지) */
async function litRedoPick(env) {
  let redo = []; try { redo = JSON.parse((await metaGet(env, 'lredo')) || '[]'); } catch { /* */ }
  if (!redo.length) return null;
  const { b, c } = redo[0];
  const take = redo.filter(o => o.b === b && o.c === c).slice(0, 14);
  await metaSet(env, 'lredo', JSON.stringify(redo.filter(o => !take.includes(o))));
  const why = {}; for (const o of take) why[o.v] = o.why;
  return { b, c, miss: take.map(o => o.v).sort((x, y) => x - y), why, tries: {}, redo: 1 };
}
async function litPick(env) {
  // 누군가 펴 본 장(아직 없는 것) 먼저 → 아니면 마태복음부터 차례로
  let want = null;
  try { want = JSON.parse((await metaGet(env, 'lwant')) || 'null'); } catch { /* */ }
  const pos = Number(await metaGet(env, 'lpos')) || 0;
  const cand = want && LIT_ORDER.findIndex(([b, c]) => b === want[0] && c === want[1]) >= 0 ? [want] : [];
  for (let i = pos; i < LIT_ORDER.length && cand.length < 3; i++) cand.push(LIT_ORDER[i]);
  for (const [b, c] of cand) {
    const d = await litChapData(env, b, c);
    if (!d) continue;
    const keys = d.v.map((_, i) => litKey(b, c, i + 1));
    const has = await haveKeys(env, keys);
    const miss = d.v.map((_, i) => i + 1).filter(v => !has.has(litKey(b, c, v)));
    if (want && b === want[0] && c === want[1]) await metaSet(env, 'lwant', '');
    if (miss.length) return { b, c, miss };
    const at = LIT_ORDER.findIndex(([x, y]) => x === b && y === c);
    if (at === pos) await metaSet(env, 'lpos', pos + 1);
  }
  return null;
}
let CRONL = null;
let LITC = { n: 0 };   // 이번에 쓴 요청 수 (미리 만들기와 같은 때 돌아도 섞이지 않게 따로 셈)
const litLLM = async (env, sys, user, opt = {}) => { LITC.n++; return intoLLM(env, sys, user, { ...opt, nocount: true }); };   // 실패해도 셈 (구글은 실패한 요청도 셀 수 있음)
async function runLit(env) {
  if (!env.GEMINI_KEY || !env.DB || !env.ASSETS) return;
  const st = { sub: 0, log: [], made: 0 };
  env = { ...env, DB: countingDB(env.DB, st) };
  dbReady = false;
  if (!(await dbOn(env))) return;
  const now = Date.now();
  if (Number(await metaGet(env, 'llock')) > now - 900e3) return;   // v2.0.0: 좋은 모델은 한 번에 몇 분 걸리므로 15분 잠금 (끝나면 풂)
  if ((await metaGet(env, 'loff')) === '1') return;   // 끄기
  const day = pday();
  const n0 = Number(await metaGet(env, 'lq|' + day)) || 0;
  const lmax = await litMax(env);
  if (n0 >= lmax - 3) return;
  await metaSet(env, 'llock', now);
  if ((await metaGet(env, 'lver')) !== '2') {   // v2.0.0 새 자리(lt2)에서 마태복음부터 처음부터
    for (const [k, v] of [['lpos', '0'], ['ljob', ''], ['lmq', '[]'], ['lver', '2']]) await metaSet(env, k, v);
  }
  await gemLoadOut(env);
  CRONL = st; LITC = { n: 0 };
  try {
    if (await litMapStep(env, st)) return;   // v1.3.17 ① 이미 만든 직역에 연결 먼저 (한 번에 한 가지만)
    if (await litDoubtStep(env, st)) return;   // v2.0.5 "의문" 절을 좋은 모델이 다시 검사 (하루 몇 번만)
    let job = null;
    try { job = JSON.parse((await metaGet(env, 'ljob')) || 'null'); } catch { /* */ }
    if (!job || !job.miss?.length) job = (await litRedoPick(env)) || (await litPick(env));
    if (!job) {
      st.log.push('신약 다 만듦');
      if ((await metaGet(env, 'ldone')) !== '1') {   // v2.0.5 직역이 다 끝나면 미뤄 둔 AI 연결을 다시 줄 세움
        let later = []; try { later = JSON.parse((await metaGet(env, 'lmql')) || '[]'); } catch { /* */ }
        const q = await litMapQueue(env);
        for (const k of later) if (!q.includes(k)) q.push(k);
        await metaSet(env, 'lmq', JSON.stringify(q)); await metaSet(env, 'lmql', '[]'); await metaSet(env, 'ldone', '1');
      }
      return;
    }
    const d = await litChapData(env, job.b, job.c);
    if (!d) { await metaSet(env, 'ljob', ''); return; }
    // v2.1.7 검사 모델이 한도여도 좋은 모델이 둘 이상 남아 있으면 계속 (하나는 쓰고 다른 하나가 검사)
    if (gemOut(LIT_MODELS[0]) && !LIT_HARD.has(`${job.b}.${job.c}`) && (await litWriters(env)).length < 2) { st.log.push('검사 모델이 오늘 한도 · 검사할 다른 좋은 모델도 없음 → 내일 (좋은 모델 몫을 버리지 않게)'); return; }
    if (gemOut(LIT_MODELS[0])) st.log.push('검사 모델 한도 → 다른 좋은 모델이 검사');
    const ws0 = await litWriters(env);
    const n = Math.min(await litN(env), ws0.length ? await litWN(env, ws0[0]) : 14);
    let vs = litTake(job.miss, n);
    job.why = job.why || {}; job.tries = job.tries || {};
    let one;
    try { one = await litOnce(env, d, job.b, job.c, vs, job.why); }
    catch (e) {
      // 한 번에 너무 길어 끊기면(524 · 시간 초과) 다음부터 절 수를 줄임
      const t = JSON.stringify(e?.tries || []) + String(e?.message || '');
      if (/ 524|timeout|aborted|timed out|MAX_TOKENS/i.test(t)) { await metaSet(env, 'lerr', JSON.stringify({ t: new Date().toISOString(), n: vs.length, e: t.slice(0, 400) })); st.log.push('끊김 → 다음 차례에 다시 (두 번 끊긴 모델은 오늘 14절씩)'); }
      throw e;
    }
    vs = one.vs;   // v2.0.5 실제로 쓴 절 (다음 모델이 더 적게 맡았을 수 있음)
    const rows = [];
    if (job.redo) {   // v2.0.5 좋은 모델이 틀렸다고 한 "의문" 절 다시 쓰기 → 되면 새 직역(옛 직역은 old 에 남김) · 안 되면 옛 직역 그대로 두고 표시만
      const ks = vs.map(v => litKey(job.b, job.c, v));
      const r0 = await env.DB.prepare(`SELECT k, v FROM ai WHERE k IN (${ks.map(() => '?').join(',')})`).bind(...ks).all();
      const old = new Map(); for (const row of r0.results || []) { try { old.set(Number(row.k.split('.').pop()), JSON.parse(row.v)); } catch { /* */ } }
      for (const v of vs) {
        const o = old.get(v);
        if (one.ok[v]) rows.push([v, { ...one.ok[v], rd: 1, old: o?.lit || '', qbad: o?.qbad || '', qc: o?.qc || '' }]);
        else if (o) rows.push([v, { ...o, rd: 1, qfail: clip(one.bad.get(v), 200) }]);
      }
      if (rows.length) { await env.DB.batch(rows.map(([v, x]) => env.DB.prepare('INSERT OR REPLACE INTO ai (k, v, t) VALUES (?, ?, ?)').bind(litKey(job.b, job.c, v), JSON.stringify(x), Date.now()))); await litMapAdd(env, job.b, job.c); }
      st.made = vs.filter(v => one.ok[v]).length;
      job.miss = job.miss.filter(v => !vs.includes(v));
      st.log.push(`의문 다시 씀 ${KO_NAME[job.b]} ${job.c}:${vs.join(',')} (${one.model.replace('gemini-', '')}) → 새 직역 ${st.made}/${vs.length}절`);
      await metaSet(env, 'ljob', job.miss.length ? JSON.stringify(job) : '');
      return;
    }
    for (const v of vs) {
      if (one.ok[v]) { rows.push([v, one.ok[v]]); delete job.why[v]; delete job.tries[v]; continue; }
      if ((d.v[v - 1] || []).every(w => w[3] === 'x')) { rows.push([v, { lit: '', notes: [] }]); continue; }   // 통째로 † 인 절
      job.tries[v] = (job.tries[v] || 0) + 1;
      if (job.tries[v] >= 2) { rows.push([v, { lit: '', notes: [], m: one.model, bad: clip(one.bad.get(v), 200) }]); delete job.why[v]; delete job.tries[v]; }   // 두 번 다 걸리면 비워 둠 (주간 보고 · 다시 만들기)
      else job.why[v] = one.bad.get(v) || '';
    }
    if (rows.length) { await env.DB.batch(rows.map(([v, x]) => env.DB.prepare('INSERT OR REPLACE INTO ai (k, v, t) VALUES (?, ?, ?)').bind(litKey(job.b, job.c, v), JSON.stringify(x), Date.now()))); await litMapAdd(env, job.b, job.c); }
    st.made = rows.filter(([, x]) => x.lit).length;
    const retry = vs.filter(v => job.why[v] !== undefined && job.tries[v]);
    job.miss = [...retry, ...job.miss.filter(v => !vs.includes(v))].sort((x, y) => x - y);
    job.fail = 0;
    st.log.push(`${KO_NAME[job.b]} ${job.c}:${vs[0]}-${vs[vs.length - 1]} (${one.model.replace('gemini-', '')}) → ${st.made}/${vs.length}절${retry.length ? ` · 다시 ${retry.length}` : ''}`);
    await metaSet(env, 'ljob', job.miss.length ? JSON.stringify(job) : '');
  } catch (e) {
    st.log.push('오류: ' + String(e?.message || e).slice(0, 120));
  } finally {
    const n = LITC.n; CRONL = null;
    if (n) {
      try { await env.DB.prepare("INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = CAST(v AS INTEGER) + ?").bind('lq|' + day, String(n), n).run(); } catch { /* */ }
    }
    await metaSet(env, 'llock', 0);
    await metaSet(env, 'llast', JSON.stringify({ t: new Date(now).toISOString(), ms: Date.now() - now, made: st.made, gem: n, log: st.log.slice(0, 6) }));
  }
}
/** 📜 장을 펴면: 이 장의 직역 · 원문 설명을 한꺼번에 (없는 장이면 다음에 먼저 만들도록 적어 둠) */
async function litChap(env, body) {
  const b = Number(body.b), c = Number(body.c), n = Math.min(Number(body.n) || 0, 80);
  if (!(b >= 39 && b <= 65 && c >= 1 && c <= CH[b] && n >= 1) || !(await dbOn(env))) return json({ v: {} });
  const v = {};
  try {
    const ks = Array.from({ length: n }, (_, i) => litKey(b, c, i + 1));
    const r = await env.DB.prepare(`SELECT k, v FROM ai WHERE k IN (${ks.map(() => '?').join(',')})`).bind(...ks).all();
    for (const row of r.results || []) {
      try { const x = JSON.parse(row.v); v[Number(row.k.split('.').pop())] = { lit: x.lit || '', notes: x.notes || [], ...(Array.isArray(x.wm) ? { wm: x.wm } : (Number(x.wa) || 0) >= 2 ? { wm: 0 } : {}) }; } catch { /* */ }
    }
  } catch { /* */ }
  if (Object.keys(v).length < n) { try { await metaSet(env, 'lwant', JSON.stringify([b, c])); } catch { /* */ } }
  return json({ v });
}

/** 📖 장을 펴면: 이 장에서 이미 만들어진 말씀 속으로를 한꺼번에 (폰에 저장해 두면 누르는 즉시 열림) */
async function intoChap(env, body) {
  const b = Number(body.b), c = Number(body.c), n = Math.min(Number(body.n) || 0, 176);
  if (!(b >= 0 && b <= 65 && c >= 1 && c <= CH[b] && n >= 1) || !(await dbOn(env))) return json({ cards: {} });
  const cards = {};
  for (let i = 1; i <= n; i += 90) {
    const vs = Array.from({ length: Math.min(90, n - i + 1) }, (_, j) => i + j);
    try {
      const r = await env.DB.prepare(`SELECT k, v FROM ai WHERE k IN (${vs.map(() => '?').join(',')})`).bind(...vs.map(v => intoKey(b, c, v))).all();
      for (const row of r.results || []) {
        const v = Number(row.k.split('.').pop());
        try { const x = JSON.parse(row.v); if (intoHas(x.card)) cards[v] = { card: x.card, memo: x.memo || [] }; } catch { /* 무시 */ }
      }
    } catch { /* 무시 */ }
  }
  return json({ cards });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api/ask') {
      if (request.method !== 'POST') return json({ error: 'POST only' }, 405);
      return handleAsk(request, env);
    }
    if (url.pathname === '/api/read') {
      if (request.method !== 'POST' || request.headers.get('x-sk-app') !== '1') return json({ ok: false }, 403);
      try { await noteRead(env, (await request.json())?.ck); } catch { /* 무시 */ }
      return json({ ok: true });
    }
    if (url.pathname === '/api/health') {
      const db = await dbOn(env);
      if (!db) return json({ ok: true, ai: !!env.AI, shared: false });
      let made = 0;
      try { made = Number((await env.DB.prepare('SELECT COUNT(*) AS n FROM pre WHERE t >= ?').bind(Date.parse(today())).first())?.n) || 0; } catch { /* 무시 */ }
      // v1.3.11 말씀 속으로 미리 만들기 진행 상황
      const pre = {};
      try {
        pre.versesReady = Number((await env.DB.prepare("SELECT COUNT(*) AS n FROM ai WHERE k >= ? AND k < ?").bind(`${CACHE_VER}|g3|v|`, `${CACHE_VER}|g3|v}`).first())?.n) || 0;
        // v2.1.1 📍 단락 배경 (신약 단락 777개)
        try {
          const qj = JSON.parse((await metaGet(env, 'qjob')) || 'null');
          pre.para = { ready: Number((await env.DB.prepare("SELECT COUNT(*) AS n FROM ai WHERE k >= ? AND k < ?").bind(`${CACHE_VER}|g3|p|`, `${CACHE_VER}|g3|p}`).first())?.n) || 0,
            today: Number(await metaGet(env, 'pqn|' + pday())) || 0, max: PQ_MAX, off: (await metaGet(env, 'qoff')) === '1',
            now: qj ? `${KO_NAME[qj.b]} ${qj.c}장 · 주석 ${Math.min(qj.i, pqComms(qj.b).length)}/${pqComms(qj.b).length} · ${qj.done.length}/${qj.ps.length}단락` : '',
            last: JSON.parse((await metaGet(env, 'qlast')) || 'null') };
        } catch { /* 무시 */ }
        pre.chaptersDone = Number((await env.DB.prepare("SELECT COUNT(*) AS n FROM pre WHERE k >= 'pf:' AND k < 'pf;'").first())?.n) || 0;
        pre.geminiToday = Number(await metaGet(env, 'gq|' + pday())) || 0;
        const j = JSON.parse((await metaGet(env, 'pjob')) || 'null');
        if (j) pre.now = `${KO_NAME[j.b]} ${j.c}장 · 주석 ${Math.min(j.i, preComms(j.b).length)}/${preComms(j.b).length} · ${(j.done || []).length}/${j.miss.length}절`;
        pre.last = JSON.parse((await metaGet(env, 'plast')) || 'null');
        const L_REDO = await metaGet(env, 'lredo'), L_LATER = await metaGet(env, 'lmql');
        pre.lit = { verses: Number((await env.DB.prepare("SELECT COUNT(*) AS n FROM ai WHERE k >= ? AND k < ?").bind(LIT_P, `${CACHE_VER}|lt2}`).first())?.n) || 0, today: Number(await metaGet(env, 'lq|' + pday())) || 0, max: await litMax(env), writers: Object.fromEntries(await Promise.all(LIT_W_MODELS.map(async m => [m.replace('gemini-', ''), Number(await metaGet(env, `lw|${m}|${pday()}`)) || 0]))), linked: Number((await env.DB.prepare("SELECT COUNT(*) AS n FROM ai WHERE k >= ? AND k < ? AND v LIKE '%\"wm\":[%'").bind(LIT_P, `${CACHE_VER}|lt2}`).first())?.n) || 0, redo: (() => { try { return JSON.parse(L_REDO || '[]').length; } catch { return 0; } })(), later: (() => { try { return JSON.parse(L_LATER || '[]').length; } catch { return 0; } })(), doubt: Number((await env.DB.prepare("SELECT COUNT(*) AS n FROM ai WHERE k >= ? AND k < ? AND v LIKE '%\"q\":\"%' AND v NOT LIKE '%\"qc\":\"%' AND v NOT LIKE '%\"rd\":1%'").bind(LIT_P, `${CACHE_VER}|lt2}`).first())?.n) || 0, blank: Number((await env.DB.prepare("SELECT COUNT(*) AS n FROM ai WHERE k >= ? AND k < ? AND v LIKE '%\"bad\":\"%'").bind(LIT_P, `${CACHE_VER}|lt2}`).first())?.n) || 0, ln: await litN(env), out: JSON.parse((await metaGet(env, 'gx|' + pday())) || '[]').map(m => String(m).replace('gemini-', '')), lerr: JSON.parse((await metaGet(env, 'lerr')) || 'null'), mapq: JSON.parse((await metaGet(env, 'lmq')) || '[]').length, job: JSON.parse((await metaGet(env, 'ljob')) || 'null'), last: JSON.parse((await metaGet(env, 'llast')) || 'null') };
        if (pre.lit.job) pre.lit.job = `${KO_NAME[pre.lit.job.b]} ${pre.lit.job.c}장 · 남은 ${pre.lit.job.miss.length}절`;
        pre.pause = (await metaGet(env, 'ppause')) ?? JSON.stringify(PPAUSE_DEFAULT) + ' (마태복음 7장까지 만들면 쉼)';
        pre.defko = Number((await env.DB.prepare("SELECT COUNT(*) AS n FROM ai WHERE k >= 'dk|' AND k < 'dk}'").first())?.n) || 0;
      } catch { /* 무시 */ }
      return json({ ok: true, ai: !!env.AI, shared: true, gemini: !!env.GEMINI_KEY, spentToday: Math.round(await spentToday(env)), preToday: made, lastCron: JSON.parse((await metaGet(env, 'last')) || 'null'), pre });
    }
    return env.ASSETS.fetch(request);
  },
  // 🌙 저녁 미리 만들기 — wrangler.jsonc 의 "triggers" 시간에 Cloudflare가 부름
  async scheduled(event, env, ctx) {
    if (event.cron === '* * * * *') ctx.waitUntil(runPre(env));   // v1.3.11 말씀 속으로 미리 만들기 (1분마다)
    else if (event.cron === '*/2 * * * *') ctx.waitUntil(runLit(env));   // v1.3.15 직역 · 원문 설명 (2분마다)
    else ctx.waitUntil(runCron(env));
  },
};
