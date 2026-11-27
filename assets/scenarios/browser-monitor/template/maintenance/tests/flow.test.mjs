import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { root, flows, paths } from './test-helpers.mjs';

test('흐름은 workflow/flows/<흐름명>.json으로만 고름', () => {
  assert.ok(Object.keys(flows).length > 0);
  for (const name of ['workflow/mode.json', 'workflow/flow.json', 'workflow/learnings.md', 'workflow/memory.md', 'engine.mjs', '.git']) assert.equal(fs.existsSync(path.join(root, name)), false, name);
  for (const name of Object.keys(flows)) assert.match(name, /^[a-z0-9-]+$/);
});

for (const [name, flow] of Object.entries(flows)) test(name + ': 파일 연결, 상태 선언, 모든 경로의 종료', () => {
  assert.ok(fs.existsSync(path.join(root, flow.contextFile)), flow.contextFile);
  assert.ok(flow.steps[flow.startStep]);
  for (const [id, step] of Object.entries(flow.steps)) {
    assert.equal(step.instructionFile, `workflow/steps/${id}.md`);
    assert.ok(fs.existsSync(path.join(root, step.instructionFile)), step.instructionFile);
    assert.ok(Object.hasOwn(flow.initialState, step.stateKey), id);
    for (const rule of step.next) {
      assert.notEqual(Boolean(rule.step), Boolean(rule.finishWithStatus), id);
      if (rule.step) assert.ok(flow.steps[rule.step], rule.step);
      for (const key of Object.keys(rule.when)) assert.ok(Object.hasOwn(flow.initialState, key), key);
    }
  }
  const all = paths(flow);
  assert.ok(all.some(p => p.finish === 'ok'), '정상 종료 경로가 하나는 있어야 한다');
  const reached = new Set(all.flatMap(p => p.steps));
  for (const id of Object.keys(flow.steps)) assert.ok(reached.has(id), id + ' 단계에 도달하는 경로가 없다');
});

test('배경지식은 네 항목이고 관련 자료가 실제 파일을 가리킴', () => {
  for (const file of new Set(Object.values(flows).map(f => f.contextFile))) {
    const text = fs.readFileSync(path.join(root, file), 'utf8');
    assert.deepEqual([...text.matchAll(/^# (.+)$/gm)].map(m => m[1]), ['1. 작업 배경과 목적', '2. 작업 대상과 환경', '3. 알아야 할 개념과 관계', '4. 관련 자료와 각 역할']);
    for (const [, ref] of text.matchAll(/^- `(workflow\/[^`]+)`/gm)) assert.ok(fs.existsSync(path.join(root, ref)), ref);
  }
});
