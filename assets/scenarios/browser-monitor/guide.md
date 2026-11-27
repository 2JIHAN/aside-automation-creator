# 브라우저 상태 확인과 조치

## 이 유형을 고를 때

브라우저 화면에서 대상의 상태를 확인하고, 필요하면 허용된 조치를 한 뒤 결과를 알리는 업무에 쓴다. [예약 상품 확인 사례](examples/booking-availability.md)를 참고한다. 브라우저를 쓰지 않는 업무는 기본 유형(`basic`)에서 시작한다.

## 들어 있는 구성

- **흐름** — `workflow/flows/check.json`: `check → notify → finish`. 확인하지 못해도 알림과 정리까지 진행하고 `handed_off`로 끝난다.
- **실행** — `./run.sh <흐름명>`이 `workflow/flows/<흐름명>.json`을 실행한다. `mode.json`이나 개발 모드는 없다. 테스트 발송처럼 동작이 다른 실행은 흐름 파일을 따로 둔다.
- **기록** — 단계 결과는 실행 결과 폴더의 Markdown(`check.md`, `notification.md`, `resources.md`)에 쓴다. 다음 실행으로 넘길 메모가 필요하면 `state/`, 여러 단계가 같이 쓰는 판단 기준은 `workflow/references/`에 둔다.

## 구성 시 바꿀 부분

- `workflow/context.md`의 대상, 권한, 알림 채널
- `workflow/steps/check.md`의 실제 확인 순서와 조치. 확인, 변경, 공개 화면 확인처럼 권한과 완료 조건이 다르면 단계를 나누고 흐름 파일을 같이 고친다(예: 관리 확인 → 켜기 → 공개 확인).
- `workflow/steps/notify.md`의 받는 사람과 템플릿
- 흐름 이름. 업무를 바로 알 수 있는 이름으로 바꾼다. 흐름 파일만 고치면 `maintenance/tests/`는 그대로 맞춰 검사한다(예: `check-open`, `collect-mail`).

처음에는 흐름마다 구체적으로 작성한다. 같은 단계가 세 번째 흐름에서도 실제로 같을 때만 공통 단계로 뽑는다.

## 검증 범위

가짜 CLI 테스트는 흐름 분기, 실행기 인자 검사, 잠금, 예약 등록만 확인한다. 실제 사이트 화면과 조치 성공은 시나리오마다 승인받은 실제 실행으로 따로 확인한다.
