# 1. 작업 배경과 목적

__WORKFLOW_GOAL__

# 2. 작업 대상과 환경

- **실행 계정** — `__ACCOUNT_ID__`(`__ACCOUNT_EMAIL__`)
- **작업 대상** — __WORKFLOW_TARGET__
- **권한** — __WORKFLOW_PERMISSIONS__ (이 밖의 변경, 삭제, 외부 전송은 하지 않는다.)
- **알림 채널** — __NOTIFY_TARGET__
- **시간대** — `__TIMEZONE__`

# 3. 알아야 할 개념과 관계

__WORKFLOW_CONCEPTS__

- **확인불가** — 필요한 확인이나 처리를 끝내지 못했다는 뜻이다. 읽지 못한 것을 "없음"이나 0건으로 처리하지 않는다.
- **임시 자원** — 이번 실행이 만든 임시 파일과 도구 세션이며 `work.md`의 임시 자원 항목에 적는다. 소유가 불분명한 자원은 건드리지 않는다.

# 4. 관련 자료와 각 역할

- `workflow/flows/report.json` — 단계 연결과 종료 조건
- `workflow/steps/work.md` — 업무 처리와 결과 검증
- `workflow/steps/notify.md` — 결과 알림
- `workflow/steps/finish.md` — 결과 대조와 임시 자원 정리
- **실행 결과 폴더** — 이번 실행의 `work.md`, `notification.md`, `work.md`의 임시 자원 항목 (엔진이 첫 턴에 경로를 알려 줌)
