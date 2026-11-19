import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeReceiver, findAccount, connect, disconnect, acquireLock, FAIL_PREFIX, PLACEHOLDER } from '../extensions/slack-feedback/slack-feedback.mjs';

const SELF = 'U_DEOIL';
const USER = 'U_SOONG';
const CHANNEL = 'D_DM';
const ALERT = '1795061637.730209';

function setup({ answer = '최연우 건을 확인 필요에서 뺐습니다.', outcome = 'completed' } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'slack-feedback-')));
  const routine = path.join(root, 'routine');
  const dataDir = path.join(root, 'data');
  fs.mkdirSync(path.join(routine, 'slack-feedback', 'links'), { recursive: true });
  fs.writeFileSync(path.join(routine, 'slack-feedback', 'links', `${CHANNEL}-${ALERT}.json`), JSON.stringify({ session: 'sess_1', channel: CHANNEL, ts: ALERT }));
  const calls = [];
  const resumes = [];
  let nextTs = 1;
  const api = async (method, body) => {
    calls.push([method, body]);
    return method === 'chat.postMessage' ? { ok: true, ts: `9.${nextTs++}` } : { ok: true };
  };
  const resume = async (session, prompt) => {
    resumes.push({ session, prompt, lock: fs.existsSync(path.join(routine, 'runs', '.run.lock')) });
    return { outcome, answer };
  };
  const receiver = makeReceiver({ getConfig: () => ({ slackUserId: SELF, routines: [routine] }), dataDir, api, resume });
  return { root, routine, dataDir, calls, resumes, receiver };
}

const reply = (ts, extra = {}) => ({ type: 'message', channel: CHANNEL, user: USER, text: '최연우 해결했으니 빼줘', ts, thread_ts: ALERT, ...extra });

test('연결된 알림에 사용자가 단 댓글만 대기열에 넣고 저장 뒤 👀를 단다', async () => {
  const { receiver, calls, dataDir } = setup();
  assert.equal(await receiver.accept(reply('1.1', { user: SELF })), 'ignored');
  assert.equal(await receiver.accept(reply('1.2', { thread_ts: undefined })), 'ignored');
  assert.equal(await receiver.accept(reply('1.3', { thread_ts: '1.0' })), 'ignored');
  assert.equal(await receiver.accept(reply('1.4', { subtype: 'message_changed' })), 'ignored');
  assert.equal(calls.length, 0);
  assert.equal(await receiver.accept(reply('1.5')), 'queued');
  assert.ok(fs.existsSync(path.join(dataDir, 'queue', `${CHANNEL}-1.5.json`)));
  assert.deepEqual(calls, [['reactions.add', { channel: CHANNEL, timestamp: '1.5', name: 'eyes' }]]);
  assert.equal(await receiver.accept(reply('1.5')), 'duplicate');
});

test('반영에 성공하면 답변중 댓글을 지우고 작성자를 태그한 요약과 ✅를 남긴다', async () => {
  const { receiver, calls, resumes, routine, dataDir } = setup();
  await receiver.accept(reply('2.1'));
  await receiver.processQueue();
  assert.equal(resumes.length, 1);
  assert.equal(resumes[0].session, 'sess_1');
  assert.ok(resumes[0].lock, '반영 중에는 자동화 실행 잠금을 잡는다');
  assert.match(resumes[0].prompt, /최연우 해결했으니 빼줘/);
  assert.ok(resumes[0].prompt.includes(routine));
  assert.ok(!resumes[0].prompt.includes(USER), '태그는 수신기가 붙이므로 작성자 ID는 세션에 넘기지 않는다');
  assert.deepEqual(calls.map(([method]) => method), ['reactions.add', 'chat.postMessage', 'chat.delete', 'chat.postMessage', 'reactions.remove', 'reactions.add']);
  assert.deepEqual(calls[1][1], { channel: CHANNEL, thread_ts: ALERT, text: PLACEHOLDER });
  assert.deepEqual(calls[2][1], { channel: CHANNEL, ts: '9.1' });
  assert.deepEqual(calls[3][1], { channel: CHANNEL, thread_ts: ALERT, text: `<@${USER}>\n최연우 건을 확인 필요에서 뺐습니다.` });
  assert.deepEqual(calls[4][1], { channel: CHANNEL, timestamp: '2.1', name: 'eyes' }, '👀를 지우고');
  assert.equal(calls[5][1].name, 'white_check_mark', '✅로 바꾼다');
  assert.ok(!fs.existsSync(path.join(routine, 'runs', '.run.lock')), '처리 뒤 잠금을 푼다');
  assert.ok(fs.existsSync(path.join(dataDir, 'done', `${CHANNEL}-2.1.json`)));
  assert.equal(fs.readdirSync(path.join(dataDir, 'queue')).length, 0);
});

test('반영하지 못했다고 답하거나 작업이 실패하면 ⚠️를 단다', async () => {
  for (const options of [{ answer: `${FAIL_PREFIX}. 허용 범위 밖입니다.` }, { outcome: 'failed', answer: '' }]) {
    const { receiver, calls } = setup(options);
    await receiver.accept(reply('3.1'));
    await receiver.processQueue();
    assert.equal(calls.at(-1)[1].name, 'warning');
    assert.equal(calls.at(-2)[0], 'reactions.remove');
    assert.ok(calls.at(-3)[1].text.startsWith(`<@${USER}>\n${FAIL_PREFIX}`));
  }
});

test('자동화가 실행 중이면 기다렸다가 끝난 뒤 처리한다', async () => {
  const { receiver, resumes, routine, dataDir } = setup();
  fs.mkdirSync(path.join(routine, 'runs', '.run.lock'), { recursive: true });
  fs.writeFileSync(path.join(routine, 'runs', '.run.lock', 'pid'), '12345\n');
  await receiver.accept(reply('4.1'));
  await receiver.processQueue();
  assert.equal(resumes.length, 0);
  assert.ok(fs.existsSync(path.join(dataDir, 'queue', `${CHANNEL}-4.1.json`)));
  fs.rmSync(path.join(routine, 'runs', '.run.lock'), { recursive: true });
  await receiver.processQueue();
  assert.equal(resumes.length, 1);
});

test('처리 중 멈춘 피드백은 다시 실행하지 않고 ⚠️로 알리며 남은 수신기 잠금만 푼다', async () => {
  const { receiver, calls, resumes, routine, dataDir } = setup();
  fs.mkdirSync(path.join(dataDir, 'queue'), { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'queue', `${CHANNEL}-5.1.json`), JSON.stringify({
    id: `${CHANNEL}-5.1`, routine, session: 'sess_1', channel: CHANNEL, threadTs: ALERT, ts: '5.1', user: USER, text: 'x', startedAt: 'earlier', placeholderTs: '9.9',
  }));
  fs.mkdirSync(path.join(routine, 'runs', '.run.lock'), { recursive: true });
  fs.writeFileSync(path.join(routine, 'runs', '.run.lock', 'pid'), 'aac-slack-feedback 999999\n');
  await receiver.recover();
  assert.ok(!fs.existsSync(path.join(routine, 'runs', '.run.lock')));
  assert.equal(resumes.length, 0);
  assert.deepEqual(calls.map(([method]) => method), ['chat.delete', 'chat.postMessage', 'reactions.remove', 'reactions.add']);
  assert.equal(calls[3][1].name, 'warning');
  assert.ok(fs.existsSync(path.join(dataDir, 'done', `${CHANNEL}-5.1.json`)));
});

test('다른 실행기의 잠금은 수신기가 지우지 않는다', () => {
  const { routine } = setup();
  fs.mkdirSync(path.join(routine, 'runs', '.run.lock'), { recursive: true });
  fs.writeFileSync(path.join(routine, 'runs', '.run.lock', 'pid'), '999999\n');
  assert.equal(acquireLock(routine), null);
  assert.ok(fs.existsSync(path.join(routine, 'runs', '.run.lock', 'pid')));
});

test('계정 목록에서 이메일로 Aside 계정 번호를 찾는다', () => {
  const list = '  u0  a@example.com  signed out  profiles: Profile 0\n* u1  b@example.com  signed in\n  u3  Deoil@Example.com  signed in  profiles: Profile 1';
  assert.equal(findAccount(list, 'deoil@example.com'), 'u3');
  assert.equal(findAccount(list, 'b@example.com'), 'u1');
  assert.throws(() => findAccount(list, 'none@example.com'));
});

test('연결은 알림 단계에 지침을 한 번만 추가하고 해제하면 원래대로 돌아간다', () => {
  const { root, routine } = setup();
  const dataDir = path.join(root, 'connect-data');
  fs.mkdirSync(dataDir);
  fs.writeFileSync(path.join(dataDir, 'config.json'), JSON.stringify({ slackUserId: SELF, routines: [] }));
  fs.writeFileSync(path.join(routine, 'run.sh'), '#!/bin/sh\n');
  const step = path.join(routine, 'notify.md');
  const original = '# 결과 알림\n\n상태를 마지막 줄에 쓴다.\n';
  fs.writeFileSync(step, original);
  connect(routine, step, dataDir);
  connect(routine, step, dataDir);
  const connected = fs.readFileSync(step, 'utf8');
  assert.equal(connected.split('aac-slack-feedback:start').length, 2);
  assert.match(connected, /slack-feedback\/links\/\{채널 ID\}-\{메시지 ts\}\.json/);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dataDir, 'config.json'), 'utf8')).routines, [routine]);
  disconnect(routine, step, dataDir);
  assert.equal(fs.readFileSync(step, 'utf8'), original);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dataDir, 'config.json'), 'utf8')).routines, []);
  assert.throws(() => connect(routine, path.join(root, 'outside.md'), dataDir));
});
