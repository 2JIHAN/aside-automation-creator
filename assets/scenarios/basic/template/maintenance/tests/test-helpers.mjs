// 흐름 파일을 읽어 검사한다. 단계나 상태를 바꿔도 이 파일과 테스트는 고치지 않는다.
// 가짜 aside CLI와 가짜 launchctl, 임시 HOME만 쓰며 실제 브라우저나 예약은 건드리지 않는다.
// 실행기와 설치 스크립트는 PATH 맨 앞에 $HOME/.local/bin을 두므로 가짜 도구를 그곳에 둔다.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

export const root = fileURLToPath(new URL('../../', import.meta.url));
const engineRepo = process.env.ASIDE_AUTOMATION_CREATOR_REPO || path.join(os.homedir(), '.local/share/aside-automation-creator');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
export const flows = Object.fromEntries(fs.readdirSync(path.join(root, 'workflow/flows')).filter(n => n.endsWith('.json'))
  .map(n => [n.slice(0, -5), JSON.parse(read('workflow/flows/' + n))]));
// 템플릿 원본을 검사할 때만 자리표시자를 시험값으로 채운다. 실제 시나리오에는 자리표시자가 없어 그대로 쓰인다.
const sample = { TIMEZONE: 'Asia/Seoul', ACCOUNT_EMAIL: 'test@example.invalid', AUTOMATION_SLUG: 'template-test', AUTOMATION_NAME: '테스트자동화' };
export const filled = text => text.replace(/__([A-Z_]+)__/g, (m, k) => sample[k] ?? m);
export const script = file => filled(read(file));
export const email = script('run.sh').match(/email='([^']+)'/)[1];

// 각 단계가 반환할 수 있는 값을 모두 넣어 보며 끝까지 따라간 경로 목록. 규칙이 정확히 하나만 맞지 않으면 실패한다.
export function paths(flow) {
  const out = [];
  const walk = (stepId, state, values, steps) => {
    const step = flow.steps[stepId];
    for (const value of new Set(step.next.map(r => r.when[step.stateKey]).filter(Boolean))) {
      const s = { ...state, 현재턴결과: value, [step.stateKey]: value };
      const hit = step.next.filter(r => Object.entries(r.when).every(([k, v]) => s[k] === v));
      assert.equal(hit.length, 1, `${stepId}=${value}에서 맞는 규칙 ${hit.length}개: ${JSON.stringify(s)}`);
      const next = [...values, value], seen = [...steps, stepId];
      if (hit[0].finishWithStatus) out.push({ values: next, steps: seen, finish: hit[0].finishWithStatus });
      else walk(hit[0].step, s, next, seen);
    }
  };
  walk(flow.startStep, flow.initialState, [], []);
  return out;
}

function tool(file, body) { fs.writeFileSync(file, '#!' + process.execPath + '\n' + body, { mode: 0o755 }); }

// 이 시나리오의 임시 사본. answers는 단계마다 돌려줄 응답이다(문자열은 "상태: 값"으로 출력).
export function fixture(answers = [], { account = email } = {}) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aac-test-')));
  const routine = path.join(dir, 'routine'), home = path.join(dir, 'home'), bin = path.join(home, '.local/bin');
  for (const name of ['run.sh', 'workflow', 'maintenance']) fs.cpSync(path.join(root, name), path.join(routine, name), { recursive: true });
  for (const name of ['run.sh', 'maintenance/install.sh', 'maintenance/uninstall.sh']) fs.writeFileSync(path.join(routine, name), script(name));
  fs.mkdirSync(bin, { recursive: true });
  const log = path.join(dir, 'calls.jsonl');
  fs.writeFileSync(path.join(dir, 'answers.json'), JSON.stringify(answers));
  tool(path.join(bin, 'aside'), `const fs=require('fs'),a=process.argv.slice(2),log=${JSON.stringify(log)};
fs.appendFileSync(log,JSON.stringify(a)+'\\n');
if(a[0]==='account'){console.log('  u7  '+${JSON.stringify(account)}+'  signed in');process.exit(0)}
const n=fs.readFileSync(log,'utf8').trim().split('\\n').map(JSON.parse).filter(x=>x[0]==='exec'||x[1]==='resume').length-1;
if(a[0]==='exec')console.error('created new session: mock_session');
const v=JSON.parse(fs.readFileSync(${JSON.stringify(path.join(dir, 'answers.json'))}))[n];
if(v===undefined||v.exit)process.exit(v?v.exit:8);
console.log('비공개 추론 PRIVATE_THOUGHT\\n'+(typeof v==='string'?'상태: '+v:v.raw));
`);
  tool(path.join(bin, 'launchctl'), `const fs=require('fs');fs.appendFileSync(${JSON.stringify(path.join(dir, 'launchctl.log'))},process.argv.slice(2).join(' ')+'\\n');
process.exit(process.argv[2]==='print'&&!process.env.LOADED?1:0);`);
  const env = { PATH: bin + ':/usr/bin:/bin', HOME: home, TMPDIR: os.tmpdir(), ASIDE_CLI_PATH: path.join(bin, 'aside'), ASIDE_NODE_PATH: process.execPath, ASIDE_AUTOMATION_CREATOR_REPO: engineRepo };
  const sessions = () => fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').map(JSON.parse).filter(x => x[0] === 'exec' || x[1] === 'resume') : [];
  const launchctl = () => fs.existsSync(path.join(dir, 'launchctl.log')) ? fs.readFileSync(path.join(dir, 'launchctl.log'), 'utf8') : '';
  const sh = (script, args = [], extra = {}) => spawnSync('/bin/sh', [path.join(routine, script), ...args], { env: { ...env, ...extra }, encoding: 'utf8', timeout: 20000 });
  const run = (args, extra) => {
    const out = sh('run.sh', args, extra);
    const line = out.stdout.split('\n').find(s => s.startsWith('ENGINE_SUMMARY='));
    return { out, summary: line && JSON.parse(line.slice('ENGINE_SUMMARY='.length)) };
  };
  return { dir, routine, home, sessions, launchctl, sh, run, done: () => fs.rmSync(dir, { recursive: true, force: true }) };
}
