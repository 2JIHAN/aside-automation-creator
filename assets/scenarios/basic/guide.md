# 기본 유형

사이트에 의존하지 않는 업무를 시작할 때 쓴다. 파일 목록 보고서 예제가 들어 있다([사례](examples/file-list-report.md)). 브라우저 화면을 확인하는 업무는 `browser-monitor` 유형에서 시작한다.

## 들어 있는 구성

- **흐름** — `workflow/flows/report.json`: `work → notify → finish`. 처리하지 못해도 알림과 정리까지 진행하고 `handed_off`로 끝난다.
- **실행** — `./run.sh <흐름명>`이 `workflow/flows/<흐름명>.json`을 실행한다. `mode.json`이나 개발 모드는 없다. 테스트 발송처럼 동작이 다른 실행은 흐름 파일을 따로 둔다.
- **기록** — 단계 결과는 실행 결과 폴더의 Markdown(`work.md`, `notification.md`, `resources.md`)에 쓴다. 다음 실행으로 넘길 메모는 `state/`, 여러 단계가 같이 쓰는 판단 기준은 `workflow/references/`에 둔다.

## 구성 시 바꿀 부분

- `workflow/context.md`의 대상, 권한, 알림 채널
- `workflow/steps/work.md`의 실제 처리 순서와 결과 검증
- `workflow/steps/notify.md`의 받는 사람, 전송 방법, 템플릿
- 흐름 이름. 업무를 바로 알 수 있는 이름으로 바꾼다. 흐름 파일만 고치면 `maintenance/tests/`는 그대로 맞춰 검사한다.

처음에는 흐름마다 구체적으로 작성한다. 같은 단계가 세 번째 흐름에서도 실제로 같을 때만 공통 단계로 뽑는다.

## 검증 범위

가짜 CLI 테스트는 흐름 분기, 실행기 인자 검사, 잠금, 예약 등록만 확인한다. 실제 에이전트가 파일을 정확히 처리하거나 메시지를 보낸다는 뜻은 아니며, 승인받은 실제 실행으로 따로 확인한다.
