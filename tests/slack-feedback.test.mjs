import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeReceiver, findAccount, connect, disconnect, acquireLock, retry, notice, REASONS, FAIL_PREFIX, PLACEHOLDER } from '../extensions/slack-feedback/slack-feedback.mjs';

const SELF = 'U_DEOIL';
const USER = 'U_SOONG';
const CHANNEL = 'D_DM';
const ALERT = '1795061637.730209';
const OLD_ALERT = '1795000000.000001';

function setup({ answer = '변경 완료\n최연우 건을 확인 필요에서 뺐습니다.', outcome = 'completed', slow = false } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'slack-feedback-')));
  const routine = path.join(root, 'routine');
  const dataDir = path.join(root, 'data');
  fs.mkdirSync(path.join(routine, 'slack-feedback', 'links'), { recursive: true });
  fs.writeFileSync(path.join(routine, 'slack-feedback', 'links', `${CHANNEL}-${ALERT}.json`), JSON.stringify({ session: 'sess_1', channel: CHANNEL, ts: ALERT }));
  fs.mkdirSync(dataDir);
  fs.writeFileSync(path.join(dataDir, 'config.json'), JSON.stringify({ slackUserId: SELF, routines: [routine] }));
  const calls = [];
  const resumes = [];
  let nextTs = 1;
  const api = async (method, body) => {
    calls.push([method, body]);
    return method === 'chat.postMessage' ? { ok: true, ts: `9.${nextTs++}` } : { ok: true };
  };
  const resume = async (session, prompt) => {
    resumes.push({ session, prompt, lock: fs.existsSync(path.join(routine, 'runs', '.run.lock')) });
    if (slow) await new Promise(resolve => setTimeout(resolve, 15));
    return { outcome, answer };
  };
  const receiver = makeReceiver({ getConfig: () => ({ slackUserId: SELF, routines: [routine] }), dataDir, api, resume, defaultRunsDir: path.join(root, 'runs'), ...(slow ? { placeholderDelayMs: 0 } : {}) });
  return { root, routine, dataDir, calls, resumes, receiver };
}

const reply = (ts, extra = {}) => ({ type: 'message', channel: CHANNEL, user: USER, text: '최연우 해결했으니 빼줘', ts, thread_ts: ALERT, parent_user_id: SELF, ...extra });
const edit = (ts, text, before = '최연우 해결했으니 빼줘') => ({
  type: 'message', subtype: 'message_changed', channel: CHANNEL,
  message: { user: USER, text, ts, thread_ts: ALERT }, previous_message: { user: USER, text: before, ts, thread_ts: ALERT },
});
const remove = ts => ({ type: 'message', subtype: 'message_deleted', channel: CHANNEL, deleted_ts: ts, previous_message: { user: USER, ts, thread_ts: ALERT } });
const methods = calls => calls.map(([method]) => method);
const queued = (dataDir, ts) => JSON.parse(fs.readFileSync(path.join(dataDir, 'queue', `${CHANNEL}-${ts}.json`), 'utf8'));

test('알림 계정이나 봇의 이벤트와 상관없는 대화는 조용히 무시하고 기록하지 않는다', async () => {
  const { receiver, calls, dataDir } = setup();
  assert.equal(await receiver.accept(reply('1.1', { user: SELF })), 'self-or-bot');
  assert.equal(await receiver.accept(reply('1.2', { bot_id: 'B1' })), 'self-or-bot');
  assert.equal(await receiver.accept(reply('1.3', { thread_ts: undefined })), 'ignored');
  assert.equal(await receiver.accept(reply('1.4', { thread_ts: '5.0', parent_user_id: 'U_OTHER' })), 'ignored');
  assert.equal(await receiver.accept({ type: 'reaction_added' }), 'ignored');
  assert.equal(calls.length, 0);
  assert.ok(!fs.existsSync(path.join(dataDir, 'dump')));
});

test('보낸 세션을 아는 알림의 새 댓글은 저장한 뒤 👀를 달고, 다시 들어오면 한 번만 처리한다', async () => {
  const { receiver, calls, dataDir } = setup();
  for (const [ts, extra] of [['2.1', {}], ['2.2', { subtype: 'thread_broadcast' }], ['2.3', { subtype: 'file_share', files: [{ name: 'a.png', permalink: 'https://x/a' }] }]]) {
    assert.equal(await receiver.accept(reply(ts, extra)), 'queued');
    assert.ok(fs.existsSync(path.join(dataDir, 'queue', `${CHANNEL}-${ts}.json`)));
  }
  assert.deepEqual(queued(dataDir, '2.3').files, [{ name: 'a.png', url: 'https://x/a' }]);
  assert.deepEqual(calls[0], ['reactions.add', { channel: CHANNEL, timestamp: '2.1', name: 'eyes' }]);
  assert.equal(await receiver.accept(reply('2.1')), 'duplicate');
  assert.equal(calls.length, 3);
});

test('알림 계정 글인데 보낸 세션 기록이 없으면 덤프통에 넣고 사과 안내를 단다', async () => {
  const { receiver, calls, dataDir } = setup();
  assert.equal(await receiver.accept(reply('3.1', { thread_ts: OLD_ALERT })), 'no-session');
  assert.ok(fs.existsSync(path.join(dataDir, 'dump', `${CHANNEL}-3.1.json`)));
  assert.deepEqual(calls, [['chat.postMessage', { channel: CHANNEL, thread_ts: OLD_ALERT, text: `<@${USER}>\n죄송합니다. 해당되는 기록을 찾지 못해 처리할 수 없습니다.` }]]);
  assert.equal(await receiver.accept(reply('3.1', { thread_ts: OLD_ALERT })), 'duplicate');
});

test('나중에 연결 기록을 만들면 덤프통의 댓글을 다시 대기열에 넣을 수 있다', async () => {
  const { receiver, routine, dataDir } = setup();
  await receiver.accept(reply('3.2', { thread_ts: OLD_ALERT }));
  assert.throws(() => retry(`${CHANNEL}-3.2`, dataDir), /연결 기록이 없습니다/);
  fs.writeFileSync(path.join(routine, 'slack-feedback', 'links', `${CHANNEL}-${OLD_ALERT}.json`), JSON.stringify({ session: 'sess_old' }));
  retry(`${CHANNEL}-3.2`, dataDir);
  assert.equal(queued(dataDir, '3.2').session, 'sess_old');
  assert.ok(!fs.existsSync(path.join(dataDir, 'dump', `${CHANNEL}-3.2.json`)));
});

test('처리 시작 전 수정은 대기열에 반영하고, 시작 후 수정은 덤프통과 안내로 보낸다', async () => {
  const { receiver, calls, dataDir } = setup();
  await receiver.accept(reply('4.1'));
  assert.equal(await receiver.accept(edit('4.1', '최연우 건 빼고 노윤주 건도 확인해줘')), 'edited-before-start');
  assert.equal(queued(dataDir, '4.1').text, '최연우 건 빼고 노윤주 건도 확인해줘');
  assert.equal(await receiver.accept(edit('4.1', '최연우 건 빼고 노윤주 건도 확인해줘', '최연우 건 빼고 노윤주 건도 확인해줘')), 'ignored', '내용이 같은 수정은 무시');
  const job = queued(dataDir, '4.1');
  fs.writeFileSync(path.join(dataDir, 'queue', `${CHANNEL}-4.1.json`), JSON.stringify({ ...job, startedAt: 'now' }));
  calls.length = 0;
  assert.equal(await receiver.accept(edit('4.1', '다른 내용')), 'edited-after-start');
  assert.ok(fs.existsSync(path.join(dataDir, 'dump', `${CHANNEL}-4.1.edited-after-start.json`)));
  assert.equal(calls[0][1].text, `<@${USER}>\n죄송합니다. 수정 전 내용으로 이미 시작하여 처리할 수 없습니다.`);
});

test('처리 시작 전 삭제는 대기열에서 빼고, 시작 후 삭제는 기록만 하며 안내하지 않는다', async () => {
  const { receiver, calls, dataDir } = setup();
  await receiver.accept(reply('5.1'));
  assert.equal(await receiver.accept(remove('5.1')), 'deleted-before-start');
  assert.ok(!fs.existsSync(path.join(dataDir, 'queue', `${CHANNEL}-5.1.json`)));
  await receiver.accept(reply('5.2'));
  await receiver.processQueue();
  calls.length = 0;
  assert.equal(await receiver.accept(remove('5.2')), 'deleted-after-start');
  assert.ok(fs.existsSync(path.join(dataDir, 'dump', `${CHANNEL}-5.2.deleted-after-start.json`)));
  assert.equal(calls.length, 0);
});

test('보낸 세션을 아는 알림 스레드의 지원하지 않는 메시지는 안내한다', async () => {
  const { receiver, calls } = setup();
  assert.equal(await receiver.accept(reply('6.1', { subtype: 'me_message' })), 'unsupported');
  assert.equal(calls[0][1].text, `<@${USER}>\n죄송합니다. 지원하지 않는 메시지 형식으로 처리할 수 없습니다.`);
});

test('반영에 성공하면 답변중 댓글을 지우고 작성자를 태그한 요약과 함께 👀를 ✅로 바꾼다', async () => {
  const { receiver, calls, resumes, routine, dataDir } = setup({ slow: true });
  await receiver.accept(reply('7.1', { subtype: 'file_share', files: [{ name: 'a.png', permalink: 'https://x/a' }] }));
  calls.length = 0;
  await receiver.processQueue();
  assert.equal(resumes.length, 1);
  assert.equal(resumes[0].session, 'sess_1');
  assert.ok(resumes[0].lock, '반영 중에는 자동화 실행 잠금을 잡는다');
  assert.match(resumes[0].prompt, /최연우 해결했으니 빼줘/);
  assert.match(resumes[0].prompt, /- a\.png: https:\/\/x\/a/);
  assert.ok(resumes[0].prompt.includes(routine));
  assert.ok(!resumes[0].prompt.includes(USER), '태그는 수신기가 붙이므로 작성자 ID는 세션에 넘기지 않는다');
  assert.deepEqual(methods(calls), ['chat.postMessage', 'chat.delete', 'chat.postMessage', 'reactions.remove', 'reactions.add']);
  assert.deepEqual(calls[0][1], { channel: CHANNEL, thread_ts: ALERT, text: PLACEHOLDER });
  assert.deepEqual(calls[1][1], { channel: CHANNEL, ts: '9.1' });
  assert.equal(calls[2][1].text, `<@${USER}>\n최연우 건을 확인 필요에서 뺐습니다.`);
  assert.equal(calls[3][1].name, 'eyes');
  assert.equal(calls[4][1].name, 'white_check_mark');
  assert.ok(!fs.existsSync(path.join(routine, 'runs', '.run.lock')), '처리 뒤 잠금을 푼다');
  assert.ok(fs.existsSync(path.join(dataDir, 'done', `${CHANNEL}-7.1.json`)));
});

test('반영하지 못했다고 답하거나 작업이 실패하면 👀를 ⚠️로 바꾼다', async () => {
  for (const [options, text] of [
    [{ answer: `${FAIL_PREFIX}. 허용 범위 밖입니다.` }, `${FAIL_PREFIX}. 허용 범위 밖입니다.`],
    [{ outcome: 'failed', answer: '' }, notice(REASONS.sessionFailed)],
  ]) {
    const { receiver, calls } = setup(options);
    await receiver.accept(reply('8.1'));
    await receiver.processQueue();
    assert.equal(calls.at(-1)[1].name, 'warning');
    assert.equal(calls.at(-3)[1].text, `<@${USER}>\n${text}`);
  }
});

test('자동화가 실행 중이면 기다렸다가 끝난 뒤 처리한다', async () => {
  const { receiver, resumes, routine, dataDir } = setup();
  fs.mkdirSync(path.join(routine, 'runs', '.run.lock'), { recursive: true });
  fs.writeFileSync(path.join(routine, 'runs', '.run.lock', 'pid'), '12345\n');
  await receiver.accept(reply('9.1'));
  await receiver.processQueue();
  assert.equal(resumes.length, 0);
  assert.ok(fs.existsSync(path.join(dataDir, 'queue', `${CHANNEL}-9.1.json`)));
  fs.rmSync(path.join(routine, 'runs', '.run.lock'), { recursive: true });
  await receiver.processQueue();
  assert.equal(resumes.length, 1);
});

test('처리 중 멈춘 피드백은 다시 실행하지 않고 ⚠️로 알리며 남은 수신기 잠금만 푼다', async () => {
  const { receiver, calls, resumes, routine, dataDir } = setup();
  fs.mkdirSync(path.join(dataDir, 'queue'), { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'queue', `${CHANNEL}-10.1.json`), JSON.stringify({
    id: `${CHANNEL}-10.1`, routine, session: 'sess_1', channel: CHANNEL, threadTs: ALERT, ts: '10.1', user: USER, text: 'x', startedAt: 'earlier', placeholderTs: '9.9',
  }));
  fs.mkdirSync(path.join(routine, 'runs', '.run.lock'), { recursive: true });
  fs.writeFileSync(path.join(routine, 'runs', '.run.lock', 'pid'), 'aac-slack-feedback 999999\n');
  await receiver.recover();
  assert.ok(!fs.existsSync(path.join(routine, 'runs', '.run.lock')));
  assert.equal(resumes.length, 0);
  assert.deepEqual(methods(calls), ['chat.delete', 'chat.postMessage', 'reactions.remove', 'reactions.add']);
  assert.equal(calls[3][1].name, 'warning');
  assert.ok(fs.existsSync(path.join(dataDir, 'done', `${CHANNEL}-10.1.json`)));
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

for (const [answer, expected, reaction] of [
  ['리액션만', null, 'white_check_mark'],
  ['리액션만: +1', null, '+1'],
  ['리액션만: raised_hands', null, 'raised_hands'],
  ['리액션만: custom', null, 'white_check_mark'],
  ['답변 완료\n예약 날짜가 달라 별도 집계입니다.', '예약 날짜가 달라 별도 집계입니다.', null],
  ['처리 불가\n캘린더 변경 권한이 없습니다.', '캘린더 변경 권한이 없습니다.', 'warning'],
]) {
  test(`댓글 결과를 분리한다: ${answer.split('\n')[0]}`, async () => {
    const { receiver, calls, resumes } = setup({ answer });
    await receiver.accept(reply('12.1', { text: '테스트 댓글' }));
    calls.length = 0;
    await receiver.processQueue();
    assert.match(resumes[0].prompt, /slack-feedback\.md/);
    const posts = calls.filter(([m]) => m === 'chat.postMessage').map(([, body]) => body.text);
    assert.deepEqual(posts, expected ? [`<@${USER}>\n${expected}`] : []);
    assert.deepEqual(calls.filter(([m]) => m === 'reactions.add').map(([, body]) => body.name), reaction ? [reaction] : []);
    assert.ok(calls.some(([m, body]) => m === 'reactions.remove' && body.name === 'eyes'));
  });
}

test('links 파일이 없어도 공용 runs의 실행 시각으로 세션을 자동 매칭해 캐시한다', async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'slack-feedback-auto-')));
  const scenario = path.join(root, 'does-mail');
  const sharedRuns = path.join(root, 'runs');
  const runDir = path.join(sharedRuns, '20261212100000-collect-mail');
  const dataDir = path.join(root, 'data');
  fs.mkdirSync(path.join(scenario, 'workflow', 'flows'), { recursive: true });
  fs.writeFileSync(path.join(scenario, 'workflow', 'flows', 'collect-mail.json'), '{}');
  fs.mkdirSync(runDir, { recursive: true });
  fs.mkdirSync(dataDir, { recursive: true });
  const startedAt = '2026-12-12T01:00:00.000Z';
  const finishedAt = '2026-12-12T01:00:10.000Z';
  fs.writeFileSync(path.join(runDir, 'run.json'), JSON.stringify({
    sessionId: 'sess_auto_1',
    flowFile: 'workflow/flows/collect-mail.json',
    startedAt,
    finishedAt,
  }));
  const msgTs = String((Date.parse(startedAt) + 5000) / 1000);
  const receiver = makeReceiver({
    getConfig: () => ({ slackUserId: SELF, routines: [] }),
    dataDir,
    defaultRunsDir: sharedRuns,
    api: async () => ({ ok: true }),
    resume: async () => ({ outcome: 'completed', answer: '완료' }),
  });
  assert.equal(await receiver.accept(reply('99.1', { thread_ts: msgTs })), 'queued');
  const q = JSON.parse(fs.readFileSync(path.join(dataDir, 'queue', `${CHANNEL}-99.1.json`), 'utf8'));
  assert.equal(q.session, 'sess_auto_1');
  assert.equal(q.routine, scenario);
  assert.ok(fs.existsSync(path.join(dataDir, 'links', `${CHANNEL}-${msgTs}.json`)));
});

test('links 파일이 없어도 공용 runs의 실행 시각으로 세션을 자동 매칭해 캐시한다', async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'slack-feedback-auto-')));
  const scenario = path.join(root, 'does-mail');
  const sharedRuns = path.join(root, 'runs');
  const runDir = path.join(sharedRuns, '20261212100000-collect-mail');
  const dataDir = path.join(root, 'data');
  fs.mkdirSync(path.join(scenario, 'workflow', 'flows'), { recursive: true });
  fs.writeFileSync(path.join(scenario, 'workflow', 'flows', 'collect-mail.json'), '{}');
  fs.mkdirSync(runDir, { recursive: true });
  fs.mkdirSync(dataDir, { recursive: true });
  const startedAt = '2026-12-12T01:00:00.000Z';
  const finishedAt = '2026-12-12T01:00:10.000Z';
  fs.writeFileSync(path.join(runDir, 'run.json'), JSON.stringify({
    sessionId: 'sess_auto_1',
    flowFile: 'workflow/flows/collect-mail.json',
    startedAt,
    finishedAt,
  }));
  const msgTs = String((Date.parse(startedAt) + 5000) / 1000);
  const receiver = makeReceiver({
    getConfig: () => ({ slackUserId: SELF, routines: [] }),
    dataDir,
    defaultRunsDir: sharedRuns,
    api: async () => ({ ok: true }),
    resume: async () => ({ outcome: 'completed', answer: '완료' }),
  });
  assert.equal(await receiver.accept(reply('99.1', { thread_ts: msgTs })), 'queued');
  const q = JSON.parse(fs.readFileSync(path.join(dataDir, 'queue', `${CHANNEL}-99.1.json`), 'utf8'));
  assert.equal(q.session, 'sess_auto_1');
  assert.equal(q.routine, scenario);
  assert.ok(fs.existsSync(path.join(dataDir, 'links', `${CHANNEL}-${msgTs}.json`)));
});
