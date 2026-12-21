# 💡 말씀 풀이 자동 생산 (GitHub Actions)

매시간 `.github/workflows/mp.yml` 이 깨어나 약 50분 동안 일하고 끝냅니다.
- 쓰기 일꾼 2 (헬륨 · GLM) → 프로그램 대조 → Groq 검사 → 구글 엄격 검사 → 둘 다 통과한 문장만 앱 서버에 올림
- 열쇠는 저장소 Secrets (LAB_KEY · GROQ_KEY · OPENROUTER_KEY) 에만 있음 — 코드에는 없음
- 작업 중간 상태는 Actions 캐시 (mp-state-*) 에 이어서 보관, 큰 자료는 Release `mp-data` 에
- 멈추려면: GitHub › Actions › "💡 말씀 풀이 자동 생산" › ⋯ › Disable workflow
