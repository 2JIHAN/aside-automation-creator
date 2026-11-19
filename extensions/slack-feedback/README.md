# Slack 피드백 확장

AAC 자동화가 보낸 Slack 알림에 스레드 댓글을 달면, 그 알림을 보낸 Aside 작업이 댓글을 받아 반영하고 같은 스레드에 결과를 답합니다.

예를 들어 예약 알림의 "확인 필요" 항목을 직접 해결했다면, 알림에 "최연우 건 해결했으니 빼줘"라고 댓글을 답니다. 알림을 보낸 작업이 다음 실행 기록에서 그 항목을 빼고 결과를 알려 줍니다.

macOS에서만 동작합니다.

## 동작 순서

1. 댓글이 달리면 수신기가 받아 대기열에 저장하고 댓글에 👀를 답니다.
2. 처리를 시작하면 스레드에 `답변중입니다...`를 답니다.
3. 알림을 보낸 Aside 작업이 이어서 실행되어 피드백을 반영합니다.
4. `답변중입니다...`를 지우고, 댓글 작성자를 태그한 결과 요약을 새 댓글로 답니다.
5. 댓글의 👀를 반영했으면 ✅, 반영하지 못했으면 ⚠️로 바꿉니다.

자동화가 실행 중이면 끝날 때까지 기다렸다가 처리합니다. 피드백을 처리하는 동안에는 자동화의 실행 잠금을 잡으므로, 그 사이에 시작하려던 정시 실행은 한 번 건너뜁니다.

수신기는 Slack 연결을 유지하고 있다가 댓글이 올 때만 동작합니다. 알림이 쌓여도 지난 스레드를 다시 조회하지 않습니다.

## 설치

AAC가 설치된 맥의 터미널에서 실행합니다.

```sh
~/.local/share/aside-automation-creator/extensions/slack-feedback/bin/slack-feedback setup
```

설치 도우미가 순서대로 안내합니다.

1. 알림을 보내는 Aside 계정 이메일을 입력합니다.
2. 브라우저에 Slack 앱 만들기 화면이 열립니다. 이름, 권한과 설정이 미리 채워져 있습니다. 워크스페이스를 고르고 **Create**를 누릅니다.
3. 만든 앱의 **Basic Information**에서 Client ID와 Client Secret을 붙여넣습니다.
4. 같은 화면의 **App-Level Tokens**에서 `connections:write` 권한으로 토큰을 만들어 붙여넣습니다.
5. 권한 승인 주소가 터미널에 표시되고 클립보드에 복사됩니다. **알림을 보내는 Slack 계정으로 로그인된 브라우저의 주소창에** 붙여넣고 허용을 누릅니다. 승인 결과를 이 맥에서 받으므로 같은 맥의 브라우저를 씁니다.
6. 승인한 계정과 워크스페이스를 보여 주면 맞는지 확인합니다.

요청하는 권한은 승인한 사용자 계정 기준입니다.

| 권한 | 용도 |
|---|---|
| `im:history` | 그 계정의 DM에 달린 댓글 수신 |
| `channels:history` | 그 계정이 들어간 공개 채널의 댓글 수신 |
| `groups:history` | 그 계정이 들어간 비공개 채널의 댓글 수신 |
| `mpim:history` | 그 계정이 들어간 그룹 DM의 댓글 수신 |
| `reactions:write` | 👀 표시와 ✅, ⚠️로 교체 |
| `chat:write` | 답변중 댓글과 결과 댓글 작성 |

수신기는 그 계정이 볼 수 있는 대화의 메시지 이벤트를 받지만, 연결 파일이 있는 알림의 스레드 댓글만 처리합니다. 나머지 메시지는 저장하거나 기록하지 않고 버립니다.

Slack 앱을 만드는 계정과 권한을 승인하는 계정은 달라도 됩니다. 앱을 만든 계정은 앱 설정을 관리하고, 승인한 계정의 이름으로 댓글을 읽고 답합니다.

Slack 앱은 설치하는 사람마다 자기 워크스페이스에 따로 만듭니다. 별도 서버 없이 내 맥이 Slack에 직접 연결합니다.

## 자동화에 연결

Slack 알림을 보내는 자동화마다 한 번 연결합니다. 알림을 보내는 단계 문서를 지정합니다.

```sh
~/.local/share/aside-automation-creator/extensions/slack-feedback/bin/slack-feedback connect ~/aside-automations/does-booking-calendar ~/aside-automations/does-booking-calendar/workflow/steps/notify.md
```

단계 문서 끝에 「Slack 피드백 연결」 지침이 추가됩니다. 이후 실행부터 에이전트가 알림을 보낼 때마다 자동화 폴더의 `slack-feedback/links/`에 알림과 Aside 작업의 연결 파일을 씁니다.

```json
{"session": "t37IICMxVBlYfruU", "channel": "D0CCYLRV2MR", "ts": "1795061637.730209"}
```

연결 전에 보낸 알림에도 피드백을 받으려면 이 형식의 파일을 직접 만들면 됩니다. 파일 이름은 `{channel}-{ts}.json`입니다.

## 상태 확인

```sh
~/.local/share/aside-automation-creator/extensions/slack-feedback/bin/slack-feedback status
```

연결된 계정과 자동화, 수신기 실행 상태, 대기 중인 피드백 수를 보여 줍니다. 로그는 `~/Library/Logs/AAC/slack-feedback.log`에 남습니다. 댓글 내용은 로그에 쓰지 않습니다.

## 저장 위치

| 항목 | 위치 |
|---|---|
| 확장 코드 | `~/.local/share/aside-automation-creator/extensions/slack-feedback/` |
| 설정과 대기열 | `~/Library/Application Support/AAC/slack-feedback/` |
| Slack 토큰 | macOS 키체인의 `AAC Slack 피드백` 항목 |
| 백그라운드 등록 | `~/Library/LaunchAgents/com.aac.slack-feedback.plist` |
| 로그 | `~/Library/Logs/AAC/slack-feedback.log` |

AAC를 업데이트하면 확장 코드만 바뀌고 설정, 대기열과 토큰은 유지됩니다.

## 연결 해제와 제거

```sh
# 자동화 하나의 연결만 해제
~/.local/share/aside-automation-creator/extensions/slack-feedback/bin/slack-feedback disconnect <자동화 폴더> <단계.md>

# 수신기 제거. --purge를 붙이면 설정, 대기열과 토큰도 지웁니다.
~/.local/share/aside-automation-creator/extensions/slack-feedback/bin/slack-feedback uninstall --purge
```

Slack 앱 자체는 Slack 앱 관리 화면에서 직접 삭제합니다.

## 알아 둘 점

- 맥이 꺼져 있거나 수신기가 멈춘 동안 달린 댓글은 Slack이 몇 분간 재전송한 뒤 포기하면 처리되지 않습니다. 이 경우 👀가 달리지 않으므로 다시 댓글을 달면 됩니다.
- 처리 중에 수신기가 멈추면 반영 여부를 알 수 없어 다시 실행하지 않습니다. 👀를 ⚠️로 바꾸고 기록을 직접 확인하라고 답합니다.
- Aside 앱이 실행 중이어야 작업을 이어서 실행할 수 있습니다.
