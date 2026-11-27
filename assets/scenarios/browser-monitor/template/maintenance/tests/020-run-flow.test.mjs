import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fixture, records, run } from './test-helpers.mjs';

const S = ['check', 'notify', 'finish'];
// [이름, 단계 응답, 기대 종료상태]
const cases = [
  ['정상 확인, 알림, 정리', ['완료', '알림완료', '완료'], 'ok'],
  ['확인불가도 알리고 정리한 뒤 인계', ['확인불가', '알림완료', '완료'], 'handed_off'],
  ['알림 실패', ['완료', '알림불가', '완료'], 'incomplete'],
  ['정리 실패', ['완료', '알림완료', '실패'], 'incomplete'],
];
for (const [name, values, want] of cases) test(name, () => {
  const f = fixture(values.map(v => ({ raw: '비공개 추론 PRIVATE_THOUGHT\n상태: ' + v })));
  const { out, summary } = run(f);
  assert.equal(out.status, 0, out.stderr);
  assert.equal(summary.finishStatus, want);
  assert.deepEqual(summary.turns.map(t => t.step), S);
  assert.equal(summary.flowFile, 'workflow/flows/check.json');
  const calls = records(f.calls).filter(a => a[0] === 'exec' || a[1] === 'resume');
  assert.equal(calls.length, S.length);
  assert.ok(!out.stdout.includes('PRIVATE_THOUGHT'), '응답 전문은 로그에 남기지 않는다');
  const saved = fs.readFileSync(path.join(summary.runDir, 'run.json'), 'utf8');
  assert.ok(!saved.includes('PRIVATE_THOUGHT'), '영구 실행 기록에도 응답 전문을 남기지 않는다');
  const history = JSON.parse(saved);
  assert.equal(history.durationMs, Date.parse(history.finishedAt) - Date.parse(history.startedAt));
  assert.equal(fs.existsSync(path.join(f.routine, 'runs/.run.lock')), false);
});

test('상태 줄이 없거나 모르는 값이면 중단하고 다음 단계로 가지 않음', () => {
  for (const bad of [{ exit: 9 }, { raw: '설명만' }, { raw: '상태: 없는값' }]) {
    const f = fixture([bad]);
    const { out, summary } = run(f);
    assert.notEqual(out.status, 0); assert.equal(summary.finishStatus, 'stopped');
    assert.equal(summary.stop.step, 'check');
    assert.equal(records(f.calls).filter(a => a[0] === 'exec' || a[1] === 'resume').length, 1);
  }
});
