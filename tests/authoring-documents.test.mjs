import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const files = ['SKILL.md', 'references/file-writing-rules.md', 'assets/scenarios/index.md', ...fs.readdirSync(path.join(root, 'assets/scenarios'), {withFileTypes:true}).filter(entry => entry.isDirectory()).map(entry => 'assets/scenarios/' + entry.name + '/guide.md')];
const documents = new Map(files.map(f => [f, fs.readFileSync(path.join(root, f), 'utf8')]));

function links(file) {
  return [...documents.get(file).matchAll(/\]\(([^)]+)\)/g)]
    .map(m => m[1]).filter(link => !/^(https?:|#)/.test(link))
    .map(link => path.posix.normalize(path.posix.join(path.posix.dirname(file), link)));
}

test('제작 문서의 참고 링크가 실제 파일을 가리킴', () => {
  for (const file of files) for (const link of links(file)) assert.ok(fs.statSync(path.join(root, link)).isFile(), link);
  assert.ok(links('SKILL.md').includes('assets/scenarios/basic/guide.md'));
  assert.ok(links('SKILL.md').includes('references/file-writing-rules.md'));
});

test('제작 문서 사이에 순환 참조가 없음', () => {
  function visit(file, ancestors) {
    assert.ok(!ancestors.includes(file), [...ancestors, file].join(' -> '));
    for (const next of links(file)) if (documents.has(next)) visit(next, [...ancestors, file]);
  }
  for (const file of files) visit(file, []);
});

test('단계 나누기 질문은 제작 규약에 한 번만 둠', () => {
  const rules = documents.get('references/file-writing-rules.md');
  assert.match(rules, /## 단계 나누기[\s\S]*한 가지 목적을 수행하고/);
  assert.ok(documents.get('SKILL.md').includes('「단계 나누기」'));
});

test('basic fallback provides a usable template without browser-monitor assumptions', () => {
  const basic = path.join(root, 'assets/scenarios/basic/template');
  const flow = JSON.parse(fs.readFileSync(path.join(basic, 'workflow/flows/report.json'), 'utf8'));
  assert.ok(flow.steps[flow.startStep], 'basic flow has a valid start step');
  for (const file of [flow.contextFile, ...Object.values(flow.steps).map(step => step.instructionFile)]) {
    assert.ok(fs.statSync(path.join(basic, file)).isFile(), file);
  }
  assert.ok(fs.statSync(path.join(basic, 'workflow/context.md')).isFile());
  assert.equal(fs.existsSync(path.join(basic, 'workflow/step-boundary-checklist.md')), false);
  assert.ok(links('SKILL.md').includes('assets/scenarios/index.md'));
  assert.ok(links('assets/scenarios/index.md').includes('assets/scenarios/basic/guide.md'));
  assert.ok(links('assets/scenarios/index.md').includes('assets/scenarios/browser-monitor/guide.md'));
});

test('basic은 처리, 알림, 정리 흐름만 두고 브라우저 정리를 강제하지 않음', () => {
  const basic = path.join(root, 'assets/scenarios/basic/template');
  const flow = JSON.parse(fs.readFileSync(path.join(basic, 'workflow/flows/report.json'), 'utf8'));
  assert.deepEqual(Object.keys(flow.steps), ['work', 'notify', 'finish']);
  assert.doesNotMatch(fs.readFileSync(path.join(basic, 'workflow/steps/finish.md'), 'utf8'), /탭/);
  for (const file of ['maintenance/install.sh', 'maintenance/uninstall.sh']) assert.ok(fs.statSync(path.join(basic, file)).isFile(), file);
});

test('필수 배경지식 공통 템플릿은 합의한 네 항목을 그대로 제공함',()=>{
  const template=fs.readFileSync(path.join(root,'references/context-template.md'),'utf8');
  assert.equal(template,"# 1. 작업 배경과 목적\n이 작업이 왜 필요하고, 무엇을 이루려는지.\n\n# 2. 작업 대상과 환경\n무엇을 다루며, 어떤 시스템이나 환경에서 일하는지.\n\n# 3. 알아야 할 개념과 관계\n대상을 이해하는 데 필요한 용어, 구분과 대상 간 관계.\n\n# 4. 관련 자료와 각 역할\n어떤 자료가 있으며, 각각 무엇을 알려주는지.\n");
  assert.ok(links('SKILL.md').includes('references/context-template.md'));
});

for (const type of ['basic','browser-monitor']) test(type + ': 흐름은 이름으로 고르고 모드, 검토, 학습 단계와 학습 장부를 두지 않음', () => {
  const template = path.join(root, 'assets/scenarios', type, 'template');
  for (const name of ['workflow/mode.json','workflow/flow.json','workflow/learnings.md','workflow/memory.md','workflow/steps/learn.md','workflow/steps/review.md','workflow/steps/dev-plan.md']) assert.equal(fs.existsSync(path.join(template,name)), false, name);
  const flows = fs.readdirSync(path.join(template, 'workflow/flows'));
  assert.equal(flows.length, 1);
  const flow = JSON.parse(fs.readFileSync(path.join(template, 'workflow/flows', flows[0]), 'utf8'));
  for (const target of [flow.contextFile, ...Object.values(flow.steps).map(step => step.instructionFile)]) assert.ok(fs.statSync(path.join(template,target)).isFile(), target);
  assert.match(fs.readFileSync(path.join(template, 'run.sh'), 'utf8'), /workflow\/flows\/\$1\.json/);
});

test('제작 규약은 사람이 읽는 Markdown과 프로그램용 JSON을 구분', () => {
  const rules = documents.get('references/file-writing-rules.md');
  assert.match(rules, /업무 결과는 사람이 읽는 Markdown/);
  assert.match(rules, /프로그램이 읽는 흐름과 `run.json`만 JSON/);
  assert.match(rules, /`notification.md`에 받는 사람과 본문을 먼저 남겨/);
});

test('새 브라우저 시나리오는 targetId와 상태만 tabs.md에 기록', () => {
  const base = path.join(root, 'assets/scenarios/browser-monitor/template/workflow');
  const context = fs.readFileSync(path.join(base, 'context.md'), 'utf8');
  const finish = fs.readFileSync(path.join(base, 'steps/finish.md'), 'utf8');
  assert.ok(documents.get('SKILL.md').includes('targetId | 상태'));
  assert.ok(context.includes('listBrowserTabs()'));
  assert.ok(context.includes('${tab.targetId} | 열림'));
  assert.ok(!context.includes('${tab.url}'));
  assert.ok(!context.includes('stepId'));
  assert.ok(finish.includes('상태를 \u0060닫힘\u0060 또는 \u0060확인불가\u0060로 갱신'));
});

test('모든 단계 템플릿은 결과 기록과 정확한 반환값 표를 제공함', () => {
  for (const type of ['basic', 'browser-monitor']) {
    const template = path.join(root, 'assets/scenarios', type, 'template');
    const flowName = fs.readdirSync(path.join(template, 'workflow/flows'))[0];
    const flow = JSON.parse(fs.readFileSync(path.join(template, 'workflow/flows', flowName), 'utf8'));
    for (const step of Object.values(flow.steps)) {
      const text = fs.readFileSync(path.join(template, step.instructionFile), 'utf8');
      assert.match(text, /## 결과 기록[\s\S]*## 반환값/);
      assert.match(text, /마지막 줄에는 아래 상태 문구만 정확히 쓴다/);
      assert.doesNotMatch(text, /사유와 함께/);
      const actual = [...text.matchAll(/\| `상태: ([^`]+)` \|/g)].map(match => match[1]);
      const expected = [...new Set(step.next.map(rule => rule.when[step.stateKey]))];
      assert.deepEqual(actual.sort(), expected.sort(), type + '/' + step.instructionFile);
    }
  }
});
