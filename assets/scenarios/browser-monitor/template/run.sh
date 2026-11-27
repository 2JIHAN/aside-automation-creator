#!/bin/sh
set -eu
DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
export PATH="$HOME/.local/bin:$HOME/.aside/runtime/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
export TZ=__TIMEZONE__
ENGINE_REPO=${ASIDE_AUTOMATION_CREATOR_REPO:-"$HOME/.local/share/aside-automation-creator"}
NODE=${ASIDE_NODE_PATH:-$(command -v node || true)}
NODE=${NODE:-"$ENGINE_REPO/runtime/node"}
export ASIDE_CLI_PATH=${ASIDE_CLI_PATH:-"$HOME/.local/bin/aside"}
cd "$DIR"
[ "$#" -eq 1 ] || { echo '사용법: ./run.sh <흐름명>' >&2; exit 2; }

# 실행할 흐름은 인자로 받은 workflow/flows/<흐름명>.json이다. 경로 문자를 막아 이 폴더 밖 파일을 실행하지 않는다.
case "$1" in
  ''|*[!a-z0-9-]*) echo "흐름 이름이 올바르지 않습니다: $1" >&2; exit 2 ;;
esac
FLOW="workflow/flows/$1.json"
[ -f "$FLOW" ] && [ ! -L "$FLOW" ] || { echo "흐름 파일이 없습니다: $FLOW" >&2; exit 2; }

[ ! -L runs ] || { echo '실행 기록 폴더의 심볼릭 링크를 따라가지 않습니다.' >&2; exit 4; }
mkdir -p runs
# 같은 폴더의 실행과 Slack 피드백 처리가 겹치지 않게 잠근다. 피드백 수신기도 이 잠금을 확인한다.
LOCK="$DIR/runs/.run.lock"
mkdir "$LOCK" 2>/dev/null || { echo "이미 실행 중이거나 잠금이 남아 있습니다: $LOCK" >&2; exit 4; }
OUT=
# 내가 만든 잠금과 임시 출력만 지우고 다른 실행이나 오래된 잠금은 보존한다.
trap 'if [ -n "$OUT" ] && [ -f "$OUT" ] && [ ! -L "$OUT" ]; then rm -f "$OUT"; fi; if [ ! -L "$LOCK" ] && [ -f "$LOCK/pid" ] && [ ! -L "$LOCK/pid" ] && [ "$(cat "$LOCK/pid")" = "$$" ]; then rm -f "$LOCK/pid"; rmdir "$LOCK"; fi' EXIT
trap 'exit 143' HUP INT TERM
echo "$$" > "$LOCK/pid"

ACCOUNTS=$("$ASIDE_CLI_PATH" account list)
ACCOUNT=$(printf '%s\n' "$ACCOUNTS" | awk -v email='__ACCOUNT_EMAIL__' '
  { for (i=1; i<NF; i++) if ($i ~ /^u[0-9]+$/ && tolower($(i+1)) == tolower(email)) { id=$i; count++ } }
  END {
    if (count != 1) { print "실행 계정을 유일하게 찾지 못했습니다." > "/dev/stderr"; exit 1 }
    print id
  }
')
# 렌더링된 CLI 응답에는 비공개 추론이 섞일 수 있어 영구 기록에는 정형 상태와 증거만 남긴다.
OUT=$(mktemp "$DIR/runs/.engine-out.XXXXXX")
set +e
"$NODE" "$ENGINE_REPO/engine.mjs" "$ACCOUNT" "$DIR" "$FLOW" > "$OUT"
CODE=$?
set -e
"$NODE" - "$OUT" <<'JS'
const fs=require('fs'),path=require('path');
const line=fs.readFileSync(process.argv[2],'utf8').split('\n').find(s=>s.startsWith('ENGINE_RESULT='));
if(!line){console.log('ENGINE_SUMMARY={"finishStatus":"unknown"}');process.exit(0)}
const r=JSON.parse(line.slice('ENGINE_RESULT='.length));
if(!path.resolve(r.runDir).startsWith(path.resolve('runs')+path.sep))throw Error('실행 기록 경로 불일치');
// 준비부터 정리까지 실제 실행 전체 시간.
r.durationMs=Date.parse(r.finishedAt)-Date.parse(r.startedAt);
for(const turn of r.turns||[])if(turn.response&&typeof turn.response.text==='string')turn.response.text='[OMITTED: rendered CLI trace; structured status and evidence retained]';
fs.writeFileSync(path.join(r.runDir,'run.json'),JSON.stringify(r,null,2)+'\n');
console.log('ENGINE_SUMMARY='+JSON.stringify({finishStatus:r.finishStatus,flowFile:r.flowFile,runDir:r.runDir,durationMs:r.durationMs,state:r.state,turns:(r.turns||[]).map(t=>({step:t.step,value:t.response&&t.response.value,next:t.nextStep})),stop:r.stop}));
JS
exit "$CODE"
