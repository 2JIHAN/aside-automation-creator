import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fixture, records, run } from './test-helpers.mjs';

const ok = ['완료', '알림완료', '완료'];
const sessions = f => records(f.calls).filter(a => a[0] === 'exec' || a[1] === 'resume');

test('인자 없음, 없는 흐름, 폴더 밖 경로, 인자 여러 개는 거부', () => {
  for (const args of [[], ['weird'], [''], ['../outside'], ['/etc/hosts'], ['--check'], ['report', 'extra']]) {
    const f = fixture(ok);
    const { out } = run(f, args);
    assert.notEqual(out.status, 0, JSON.stringify(args)); assert.equal(records(f.calls).length, 0);
  }
});
test('실행 계정을 이메일로 찾고 대소문자 차이는 같은 계정으로 처리', () => {
  let f = fixture(ok);
  assert.equal(run(f, ['report'], { ...f.env, WRONG_ACCOUNT: '1' }).out.status, 1); assert.equal(sessions(f).length, 0);
  f = fixture(ok); const file = path.join(f.routine, 'run.sh');
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('test@example.invalid', 'TEST@EXAMPLE.INVALID'));
  const { out } = run(f); assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(sessions(f)[0].slice(0, 3), ['exec', '--account', 'u7']);
});
test('다른 실행의 잠금이 있으면 시작하지 않고 잠금을 보존', () => {
  const f = fixture(ok); const lock = path.join(f.routine, 'runs/.run.lock');
  fs.mkdirSync(lock, { recursive: true }); fs.writeFileSync(path.join(lock, 'pid'), 'other\n');
  const { out } = run(f); assert.equal(out.status, 4); assert.equal(records(f.calls).length, 0);
  assert.equal(fs.readFileSync(path.join(lock, 'pid'), 'utf8'), 'other\n');
});
test('공통 엔진이 없으면 다른 엔진으로 대체하지 않고 중단', () => {
  const f = fixture([]);
  fs.rmSync(path.join(f.env.ASIDE_AUTOMATION_CREATOR_REPO, 'engine.mjs'));
  const { out } = run(f); assert.notEqual(out.status, 0); assert.equal(sessions(f).length, 0);
  assert.equal(fs.existsSync(path.join(f.routine, 'runtime')), false);
});
test('경로 설정 없이 기본 설치 위치의 공통 엔진 사용', () => {
  const f = fixture(ok); const env = { ...f.env }; delete env.ASIDE_AUTOMATION_CREATOR_REPO;
  const { out } = run(f, ['report'], env); assert.equal(out.status, 0, out.stderr); assert.equal(sessions(f).length, 3);
});
