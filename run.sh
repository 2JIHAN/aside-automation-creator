#!/bin/sh
set -eu
SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
export PATH="$HOME/.local/bin:$HOME/.aside/runtime/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
export TZ=Asia/Seoul
ENGINE_REPO=${ASIDE_AUTOMATION_CREATOR_REPO:-"$SCRIPT_DIR"}
NODE=${ASIDE_NODE_PATH:-$(command -v node || true)}
NODE=${NODE:-"$ENGINE_REPO/runtime/node"}
export ASIDE_CLI_PATH=${ASIDE_CLI_PATH:-"$HOME/.local/bin/aside"}

if [ "$#" -eq 2 ]; then
  DIR=$(CDPATH= cd -- "$1" && pwd -P)
  FLOW_NAME=$2
elif [ "$#" -eq 1 ]; then
  DIR=$(pwd -P)
  FLOW_NAME=$1
else
  echo '사용법: run.sh <시나리오 폴더> <흐름 이름>' >&2
  exit 2
fi

cd "$DIR"
case "$FLOW_NAME" in
  ''|*[!a-z0-9-]*) echo "흐름 이름이 올바르지 않습니다: $FLOW_NAME" >&2; exit 2 ;;
esac
FLOW="workflow/flows/$FLOW_NAME.json"
[ -f "$FLOW" ] && [ ! -L "$FLOW" ] || { echo "흐름 파일이 없습니다: $FLOW" >&2; exit 2; }

RUNS_DIR=${ASIDE_RUNS_DIR:-"$(dirname -- "$DIR")/runs"}
export ASIDE_RUNS_DIR="$RUNS_DIR"
mkdir -p "$RUNS_DIR"
[ ! -L "$RUNS_DIR" ] || { echo '실행 기록 폴더의 심볼릭 링크를 따라가지 않습니다.' >&2; exit 4; }

OUT=
LOCK=
trap 'if [ -n "$OUT" ] && [ -f "$OUT" ] && [ ! -L "$OUT" ]; then rm -f "$OUT"; fi; if [ -n "$LOCK" ] && [ ! -L "$LOCK" ] && [ "$(cat "$LOCK/pid" 2>/dev/null)" = "$$" ]; then rm -f "$LOCK/pid"; rmdir "$LOCK"; fi' EXIT
trap 'exit 143' HUP INT TERM

META=$("$NODE" -e 'const f=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); if(f.lockGroup!==undefined&&(typeof f.lockGroup!=="string"||!/^[a-z0-9-]+$/.test(f.lockGroup)))process.exit(2); const acc=f.account||"u3"; if(typeof acc!=="string"||!/^u[0-9]+$/.test(acc))process.exit(3); console.log((f.lockGroup||"")+"|"+acc);' "$FLOW") || { echo "흐름 설정이 올바르지 않습니다: $FLOW" >&2; exit 2; }
LOCK_GROUP=${META%%|*}
ACCOUNT=${META#*|*}

if [ -n "$LOCK_GROUP" ]; then
  LOCK="$RUNS_DIR/.$LOCK_GROUP.lock"
  WAITED=0
  until mkdir "$LOCK" 2>/dev/null; do
    HOLDER=$(cat "$LOCK/pid" 2>/dev/null || true)
    if [ -n "$HOLDER" ] && ! kill -0 "$HOLDER" 2>/dev/null; then rm -f "$LOCK/pid"; rmdir "$LOCK" 2>/dev/null || true; continue; fi
    [ "$WAITED" -lt 5400 ] || { LOCK=; echo '앞 실행이 90분 넘게 끝나지 않아 이번 실행을 중단합니다.' >&2; exit 4; }
    sleep 15
    WAITED=$((WAITED + 15))
  done
  echo "$$" > "$LOCK/pid"
fi

OUT=$(mktemp "$RUNS_DIR/.engine-out.XXXXXX")
set +e
"$NODE" "$ENGINE_REPO/engine.mjs" "$ACCOUNT" "$DIR" "$FLOW" > "$OUT"
CODE=$?
set -e
"$NODE" - "$OUT" "$RUNS_DIR" "$ENGINE_REPO" <<'JS'
const fs=require('fs'),path=require('path');
const [outFile, runsDir, engineRepo]=process.argv.slice(2);
const l=fs.readFileSync(outFile,'utf8').split('\n').find(s=>s.startsWith('ENGINE_RESULT='));
if(!l){console.log('ENGINE_SUMMARY={"finishStatus":"unknown"}');process.exit(0)}
const r=JSON.parse(l.slice(14));
r.durationMs = Date.parse(r.finishedAt) - Date.parse(r.startedAt);
const runFile=path.join(r.runDir,'run.json');
if(!path.resolve(r.runDir).startsWith(path.resolve(runsDir)+path.sep))throw Error('실행 기록 경로 불일치');
for(const turn of r.turns||[])if(turn.response&&typeof turn.response.text==='string')turn.response.text='[OMITTED: rendered CLI trace; structured status and evidence retained]';
fs.writeFileSync(runFile,JSON.stringify(r,null,2)+'\n');
console.log('ENGINE_SUMMARY='+JSON.stringify({finishStatus:r.finishStatus,flowFile:r.flowFile,runDir:r.runDir,durationMs:r.durationMs,state:r.state,turns:(r.turns||[]).map(t=>({step:t.step,value:t.response&&t.response.value,next:t.nextStep})),stop:r.stop}));
JS
rm -f "$OUT"
exit "$CODE"
