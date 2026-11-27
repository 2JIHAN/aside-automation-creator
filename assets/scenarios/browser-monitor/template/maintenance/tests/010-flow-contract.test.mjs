import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { root, FLOW, flow } from './test-helpers.mjs';

test('mode.json 없이 run.sh 인자로 흐름 파일을 고름', () => {
  for (const name of ['workflow/mode.json', 'workflow/flow.json', 'workflow/flows/dev.json', 'workflow/flows/operational.json', 'engine.mjs', '.git']) assert.equal(fs.existsSync(path.join(root, name)), false, name);
  assert.ok(fs.existsSync(path.join(root, 'workflow/flows', FLOW + '.json')));
});

test('단계, 파일 연결, 상태 선언', () => {
  assert.deepEqual(Object.keys(flow.steps), ['check', 'notify', 'finish']);
  assert.ok(fs.existsSync(path.join(root, flow.contextFile)));
  assert.ok(Object.values(flow.initialState).every(v => v === '미실행'));
  for (const [id, step] of Object.entries(flow.steps)) {
    assert.equal(step.instructionFile, `workflow/steps/${id}.md`);
    assert.ok(fs.existsSync(path.join(root, step.instructionFile)), id);
    assert.ok(Object.hasOwn(flow.initialState, step.stateKey));
    for (const rule of step.next) {
      assert.notEqual(Boolean(rule.step), Boolean(rule.finishWithStatus));
      if (rule.step) assert.ok(flow.steps[rule.step]);
      for (const key of Object.keys(rule.when)) assert.ok(Object.hasOwn(flow.initialState, key));
    }
  }
});

// 가능한 모든 단계 결과 조합에서 종료 조건이 정확히 하나만 맞는지 확인한다.
test('종료조건 배타성', () => {
  const vals = { 확인상태: ['완료', '확인불가'], 알림상태: ['알림완료', '알림불가'], 정리상태: ['완료', '실패'] };
  const want = s => s.정리상태 === '실패' || s.알림상태 === '알림불가' ? 'incomplete' : s.확인상태 === '완료' ? 'ok' : 'handed_off';
  const keys = Object.keys(vals);
  const walk = (i, s) => {
    if (i === keys.length) {
      const m = flow.steps.finish.next.filter(r => Object.entries(r.when).every(([k, v]) => s[k] === v));
      assert.equal(m.length, 1, JSON.stringify(s)); assert.equal(m[0].finishWithStatus, want(s), JSON.stringify(s)); return;
    }
    for (const v of vals[keys[i]]) walk(i + 1, { ...s, [keys[i]]: v });
  };
  walk(0, {});
});

test('배경지식은 네 항목이고 관련 자료가 실제 파일을 가리킴', () => {
  const context = fs.readFileSync(path.join(root, flow.contextFile), 'utf8');
  assert.deepEqual([...context.matchAll(/^# (.+)$/gm)].map(m => m[1]), ['1. 작업 배경과 목적', '2. 작업 대상과 환경', '3. 알아야 할 개념과 관계', '4. 관련 자료와 각 역할']);
  for (const [, file] of context.matchAll(/^- `(workflow\/[^`]+)`/gm)) assert.ok(fs.existsSync(path.join(root, file)), file);
  for (const name of ['learnings.md', 'memory.md']) assert.equal(fs.existsSync(path.join(root, 'workflow', name)), false);
});
