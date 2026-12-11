import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { flows, paths, fixture, script, account } from './test-helpers.mjs';

const [name] = Object.keys(flows);
const ok = paths(flows[name]).find(p => p.finish === 'ok');

for (const [flowName, flow] of Object.entries(flows)) for (const p of paths(flow)) test(`${flowName}: ${p.values.join(' → ')} → ${p.finish}`, () => {
  const f = fixture(p.values);
  try {
    const { out, summary } = f.run([flowName]);
    assert.equal(summary.finishStatus, p.finish, out.stderr);
    assert.deepEqual(summary.turns.map(t => t.step), p.steps);
    assert.equal(f.sessions().length, p.steps.length);
    assert.deepEqual(f.sessions()[0].slice(0, 3), ['exec', '--account', account], '고정한 계정 번호로 실행한다');
    const saved = fs.readFileSync(path.join(summary.runDir, 'run.json'), 'utf8');
    assert.ok(!out.stdout.includes('PRIVATE_THOUGHT') && !saved.includes('PRIVATE_THOUGHT'), '응답 전문은 남기지 않는다');
    assert.ok(JSON.parse(saved).durationMs >= 0);
    if (flow.lockGroup) assert.equal(fs.existsSync(path.join(f.routine, `runs/.${flow.lockGroup}.lock`)), false);
  } finally { f.done(); }
});

test('잘못된 흐름 이름, 남은 잠금, 엔진 없음은 실행하지 않음', () => {
  for (const args of [[], ['missing'], ['../' + name], ['Bad'], [name, 'extra']]) {
    const f = fixture(ok.values); try { assert.notEqual(f.run(args).out.status, 0, JSON.stringify(args)); assert.equal(f.sessions().length, 0); } finally { f.done(); }
  }
  if (flows[name].lockGroup) {
    let f = fixture(ok.values);
    try {
      const lock = path.join(f.routine, `runs/.${flows[name].lockGroup}.lock`); fs.mkdirSync(lock, { recursive: true }); fs.writeFileSync(path.join(lock, 'pid'), 'other');
      assert.equal(f.run([name]).out.status, 4); assert.equal(f.sessions().length, 0); assert.equal(fs.readFileSync(path.join(lock, 'pid'), 'utf8'), 'other');
    } finally { f.done(); }
  }
  f = fixture(ok.values);
  try { assert.notEqual(f.run([name], { ASIDE_AUTOMATION_CREATOR_REPO: path.join(f.dir, 'none') }).out.status, 0); assert.equal(f.sessions().length, 0); } finally { f.done(); }
});

test('흐름별 예약 등록과 해제, 다른 서비스는 건드리지 않음', { skip: process.platform !== 'darwin' }, () => {
  const label = script('maintenance/install.sh').match(/LABEL=(io\.local\.routines\.[^\s$]+)-\$FLOW/)[1] + '-' + name;
  const f = fixture(ok.values);
  try {
    const plist = path.join(f.home, 'Library/LaunchAgents', label + '.plist');
    // 실제 launchd에 등록하지 않도록 설치 스크립트가 찾을 launchctl이 가짜인지 먼저 확인한다.
    const found = execFileSync('/bin/sh', ['-c', 'PATH="$HOME/.local/bin:/usr/bin:/bin"; command -v launchctl'], { env: { HOME: f.home }, encoding: 'utf8' }).trim();
    assert.equal(found, path.join(f.home, '.local/bin/launchctl'));
    for (const args of [[], ['missing'], ['../' + name]]) assert.equal(f.sh('maintenance/install.sh', args).status, 2, JSON.stringify(args));
    let out = f.sh('maintenance/install.sh', [name, '17']); assert.equal(out.status, 0, out.stderr);
    const get = key => execFileSync('/usr/bin/plutil', ['-extract', key, 'raw', '-o', '-', plist], { encoding: 'utf8' }).trim();
    assert.equal(get('Label'), label); assert.equal(get('StartCalendarInterval.Minute'), '17'); assert.equal(get('RunAtLoad'), 'false');
    const launcher = get('ProgramArguments.0');
    assert.ok(launcher.startsWith(path.join(f.home, 'background') + '/'));
    assert.match(fs.readFileSync(launcher, 'utf8'), new RegExp(`run\\.sh' ${name}\\n$`));
    assert.match(f.launchctl(), /bootstrap/); assert.doesNotMatch(f.launchctl(), /kickstart/);
    out = f.sh('maintenance/uninstall.sh', [name], { LOADED: '1' }); assert.equal(out.status, 0, out.stderr);
    assert.equal(fs.existsSync(plist), false); assert.equal(fs.existsSync(launcher), false);
    const foreign = JSON.stringify({ Label: label, WorkingDirectory: '/another-owner', ProgramArguments: ['/bin/sh'] });
    fs.writeFileSync(plist, foreign);
    for (const script of ['maintenance/install.sh', 'maintenance/uninstall.sh']) {
      assert.equal(f.sh(script, [name], { LOADED: '1' }).status, 1); assert.equal(fs.readFileSync(plist, 'utf8'), foreign);
    }
  } finally { f.done(); }
});
