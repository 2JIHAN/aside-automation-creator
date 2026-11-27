# 1. 작업 배경과 목적

__WORKFLOW_GOAL__

# 2. 작업 대상과 환경

- **실행 계정** — `__ACCOUNT_ID__`(`__ACCOUNT_EMAIL__`)
- **확인 대상** — __WORKFLOW_TARGET__
- **권한** — __WORKFLOW_PERMISSIONS__ (이 밖의 설정 변경, 신청, 결제는 하지 않는다.)
- **로그인 문제** — 로그인 화면, 세션 만료, 추가 인증이 나타나면 로그인·계정 전환·인증 요청을 하지 않고 증거와 이유만 남긴다.
- **알림 채널** — __NOTIFY_TARGET__
- **시간대** — `__TIMEZONE__`

# 3. 알아야 할 개념과 관계

__WORKFLOW_CONCEPTS__

- **작업 탭** — 이번 실행에서 새로 연 일반 탭만 쓰고 `tabs.md`에 `targetId`, 상태(열림, 닫힘, 확인불가)를 적는다. 사용자 탭과 다른 실행의 탭은 같은 주소여도 건드리지 않는다.
- **확인불가** — 필요한 확인이나 조치를 끝내지 못했다는 뜻이며 대상에 문제가 있다고 단정하는 값이 아니다. 로딩 실패로 읽지 못한 것을 "없음"으로 처리하지 않는다.
- **증거** — 예상과 다른 화면은 다른 조작 전에 이번 턴 증거 폴더에 캡처한다. 개인정보는 가리고, 비밀번호와 인증코드는 남기지 않는다.


## 작업 탭 기록

탭을 열 때 아래 코드를 REPL에서 실행한다. `runDir`은 엔진이 알려 준 실행 결과 폴더, `url`은 이번에 열 주소다. 새 탭이 여러 개 생겨 ID를 확정할 수 없으면 추측해서 기록하거나 닫지 않는다.

```js
var before = new Set((await listBrowserTabs()).map(t => t.targetId));
var workPage = await openTab(url);
var added = (await listBrowserTabs()).filter(t => !before.has(t.targetId));
if (added.length !== 1) throw new Error("이번 실행의 탭 ID를 확정할 수 없습니다.");
var tab = added[0];
await fs.writeFile(path.join(runDir, "tabs.md"),
  `- targetId: ${tab.targetId} | 열림\n`, { flag: "a" });
```

마무리 단계는 기록한 `targetId`와 실제 탭 목록을 대조한다. 제목이나 주소가 같다는 이유로 다른 탭을 대신 닫지 않는다.

# 4. 관련 자료와 각 역할

- `workflow/flows/check.json` — 단계 연결과 종료 조건
- `workflow/steps/check.md` — 대상 확인과 허용된 조치
- `workflow/steps/notify.md` — 결과 알림
- `workflow/steps/finish.md` — 결과 대조와 탭 정리
- **실행 결과 폴더** — 이번 실행의 `check.md`, `notification.md`, `tabs.md` (엔진이 첫 턴에 경로를 알려 줌)
