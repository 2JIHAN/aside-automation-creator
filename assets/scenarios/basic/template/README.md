# __AUTOMATION_NAME__

__WORKFLOW_GOAL__

## 실행

```sh
./run.sh report                             # 업무 처리, 알림, 임시 자원 정리
node --test maintenance/tests/*.test.mjs    # 가짜 CLI로 흐름만 검사 (실제 파일 처리와 전송 없음)
```

실행 대상은 인자로 넘긴 `workflow/flows/<흐름명>.json`이다. 인자가 없거나 해당 파일이 없으면 실행하지 않는다. 테스트 발송처럼 동작이 다른 실행은 흐름 파일을 따로 만들어 이름으로 고른다(예: `report-test.json` → `./run.sh report-test`).

실행 계정은 Aside 계정 번호 `__ACCOUNT_ID__`(`__ACCOUNT_EMAIL__`)로 고정돼 있으며 시간대는 `__TIMEZONE__`이다. 흐름 JSON의 `lockGroup`이 같으면 `runs/.<lockGroup>.lock`으로 겹치지 않게 막는다(기본 템플릿 `run`, 생략 시 잠금 없음).

## 지침과 기록

- **배경지식** — `workflow/context.md`
- **단계 연결** — `workflow/flows/report.json`
- **단계 지침** — `workflow/steps/work.md`, `notify.md`, `finish.md`
- **실행 결과** — `runs/<시각>-<흐름명>/` (`run.json`, `work.md`, `notification.md`, `work.md`의 임시 자원 항목, 턴별 증거)

`run.json`에는 단계별 상태, 시작·종료 시각, `durationMs`만 남기고 에이전트 응답 전문은 남기지 않는다.

## 예약

```sh
./maintenance/install.sh report 30     # 매시 30분에 report 흐름 등록 (즉시 실행하지 않음)
./maintenance/uninstall.sh report      # 등록 해제 (소스와 실행 기록은 보존)
```

흐름마다 `io.local.routines.__AUTOMATION_SLUG__-<흐름명>` Label과 `~/background/__AUTOMATION_NAME__-<흐름명>-매시<분>분` 실행기를 만든다. 예약 등록은 사용자 승인 뒤에만 한다.
