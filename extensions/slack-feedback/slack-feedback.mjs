// AAC Slack 피드백 확장
// 자동화가 보낸 Slack 알림의 스레드 댓글을 그 알림을 보낸 Aside 세션에 전달한다.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import crypto from 'node:crypto';
import readline from 'node:readline';
import { execFile, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const EXT_DIR = path.dirname(fileURLToPath(import.meta.url));
const HOME = os.homedir();
export const DATA_DIR = path.join(HOME, 'Library/Application Support/AAC/slack-feedback');
const LOG_FILE = path.join(HOME, 'Library/Logs/AAC/slack-feedback.log');
const LABEL = 'com.aac.slack-feedback';
const PLIST = path.join(HOME, 'Library/LaunchAgents', LABEL + '.plist');
const LAUNCHER = path.join(EXT_DIR, 'bin', 'AAC Slack 피드백 수신기');
const CLI = path.join(EXT_DIR, 'bin', 'slack-feedback');
const KEYCHAIN_SERVICE = 'AAC Slack 피드백';
const REDIRECT_PORT = 53682;
const REDIRECT_URI = `http://localhost:${REDIRECT_PORT}/callback`;
const USER_SCOPES = ['im:history', 'channels:history', 'groups:history', 'mpim:history', 'reactions:write', 'chat:write'];
const LOCK_MARK = 'aac-slack-feedback';
const BLOCK_START = '<!-- aac-slack-feedback:start -->';
const BLOCK_END = '<!-- aac-slack-feedback:end -->';
export const FAIL_PREFIX = '반영하지 못했습니다';
export const PLACEHOLDER = '답변중입니다...';

export const MANIFEST = {
  display_information: {
    name: 'AAC Slack 피드백',
    description: 'AAC 자동화 알림의 스레드 댓글을 알림을 보낸 Aside 작업에 전달합니다.',
  },
  oauth_config: { redirect_urls: [REDIRECT_URI], scopes: { user: USER_SCOPES } },
  settings: {
    event_subscriptions: { user_events: ['message.im', 'message.channels', 'message.groups', 'message.mpim'] },
    socket_mode_enabled: true,
    org_deploy_enabled: false,
    token_rotation_enabled: false,
  },
};

const log = (...args) => console.log(new Date().toISOString(), ...args);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

// 수신기와 연결 명령이 같은 파일을 읽으므로 반쯤 쓴 파일이 보이지 않게 바꿔치기한다.
function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(temp, file);
}

export async function slackApi(token, method, body = {}, form = false) {
  const headers = { 'Content-Type': form ? 'application/x-www-form-urlencoded' : 'application/json; charset=utf-8' };
  if (token) headers.Authorization = 'Bearer ' + token;
  const response = await fetch('https://slack.com/api/' + method, {
    method: 'POST', headers, body: form ? new URLSearchParams(body) : JSON.stringify(body),
  });
  const data = await response.json();
  if (!data.ok) throw Object.assign(new Error(`${method}: ${data.error}`), { slackError: data.error });
  return data;
}

function keychainSet(name, value) {
  execFileSync('/usr/bin/security', ['add-generic-password', '-U', '-s', KEYCHAIN_SERVICE, '-a', name, '-w', value], { stdio: 'ignore' });
}
function keychainGet(name) {
  return execFileSync('/usr/bin/security', ['find-generic-password', '-s', KEYCHAIN_SERVICE, '-a', name, '-w'], { encoding: 'utf8' }).trim();
}
function keychainDelete(name) {
  try { execFileSync('/usr/bin/security', ['delete-generic-password', '-s', KEYCHAIN_SERVICE, '-a', name], { stdio: 'ignore' }); } catch {}
}

function asideCli() { return process.env.ASIDE_CLI_PATH || path.join(HOME, '.local/bin/aside'); }

// 계정 번호는 바뀔 수 있으므로 저장하지 않고 이메일로 매번 찾는다.
export function findAccount(listOutput, email) {
  const ids = listOutput.split('\n')
    .map(line => line.match(/^\*?\s*(u\d+)\s+(\S+)/))
    .filter(match => match && match[2].toLowerCase() === email.toLowerCase())
    .map(match => match[1]);
  if (ids.length !== 1) throw new Error(`Aside 계정을 하나로 찾지 못했습니다: ${email}`);
  return ids[0];
}

function resumeSession(account, session, prompt) {
  const args = ['session', 'resume', '--account', account, '--json', '--timeout', '30m', session, prompt];
  return new Promise(resolve => execFile(asideCli(), args, { timeout: 35 * 60_000, maxBuffer: 10_000_000 }, (error, stdout) => {
    try { resolve(JSON.parse(stdout)); } catch { resolve({ outcome: 'failed', error: error?.message || 'Aside 응답을 읽지 못했습니다.' }); }
  }));
}

// AAC 실행기와 같은 잠금을 써서 정시 실행과 피드백 반영이 같은 기록을 동시에 고치지 않게 한다.
function lockPath(routine) { return path.join(routine, 'runs', '.run.lock'); }
function ownLockPid(lock) {
  try {
    const match = fs.readFileSync(path.join(lock, 'pid'), 'utf8').match(new RegExp(`^${LOCK_MARK} (\\d+)`));
    return match ? Number(match[1]) : null;
  } catch { return null; }
}
function isAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; }
}
export function clearStaleLock(routine) {
  const lock = lockPath(routine);
  const pid = ownLockPid(lock);
  if (pid === null || isAlive(pid)) return false;
  fs.rmSync(path.join(lock, 'pid'), { force: true });
  fs.rmdirSync(lock);
  return true;
}
export function acquireLock(routine) {
  const lock = lockPath(routine);
  fs.mkdirSync(path.dirname(lock), { recursive: true });
  try { fs.mkdirSync(lock); } catch (error) {
    if (error.code !== 'EEXIST' || !clearStaleLock(routine)) return null;
    try { fs.mkdirSync(lock); } catch { return null; }
  }
  fs.writeFileSync(path.join(lock, 'pid'), `${LOCK_MARK} ${process.pid}\n`);
  return lock;
}
function releaseLock(lock) {
  if (ownLockPid(lock) !== process.pid) return;
  fs.rmSync(path.join(lock, 'pid'), { force: true });
  fs.rmdirSync(lock);
}

export function buildPrompt(job) {
  return [
    'Slack 스레드로 받은 사용자 피드백입니다. 이 세션이 보낸 알림에 달린 댓글입니다.',
    `자동화 폴더: ${job.routine}`,
    `원본 알림: 채널 ${job.channel}, 메시지 ${job.threadTs}`,
    '',
    '피드백:',
    job.text,
    ...(job.files?.length ? ['', '첨부 파일 (내용이 필요하면 Slack에서 열어 확인하세요):', ...job.files.map(file => `- ${file.name}: ${file.url}`)] : []),
    '',
    `댓글 처리와 반환 형식: ${fileURLToPath(new URL('./slack-feedback.md', import.meta.url))}를 읽고 따르세요.`,
    ...(fs.existsSync(fileURLToPath(new URL('../../references/global-rules.md', import.meta.url))) ? [`공통 규칙: ${fileURLToPath(new URL('../../references/global-rules.md', import.meta.url))}`] : []),
  ].join('\n');
}

// 처리할 수 없는 댓글에 보내는 안내. 이유는 "~하여" 꼴로 쓴다.
export const REASONS = {
  noSession: '해당되는 기록을 찾지 못해',
  editedAfterStart: '수정 전 내용으로 이미 시작하여',
  unsupported: '지원하지 않는 메시지 형식으로',
  receiverError: '수신기 오류가 발생하여',
  sessionFailed: 'Aside 작업이 실패하여',
  noAnswer: 'Aside 작업이 결과를 남기지 않아',
};
export const notice = reason => `죄송합니다. ${reason} 처리할 수 없습니다.`;
const INTERRUPTED = '죄송합니다. 처리 중에 수신기가 멈춰 반영 여부를 확인할 수 없습니다. 자동화 기록을 직접 확인해 주세요.';

// Slack 메시지 이벤트를 분기에 필요한 값으로 정리한다. 수정과 삭제는 원래 댓글 기준으로 본다.
export function describe(event) {
  if (event?.type !== 'message') return null;
  const files = list => (list || []).map(file => ({ name: file.name || file.title || '파일', url: file.permalink }));
  if (event.subtype === 'message_changed') {
    const message = event.message || {};
    return {
      kind: 'edit', channel: event.channel, ts: message.ts, threadTs: message.thread_ts, user: message.user, botId: message.bot_id,
      text: message.text || '', files: files(message.files), textChanged: (message.text || '') !== (event.previous_message?.text || ''),
    };
  }
  if (event.subtype === 'message_deleted') {
    const before = event.previous_message || {};
    return { kind: 'delete', channel: event.channel, ts: event.deleted_ts, threadTs: before.thread_ts, user: before.user, botId: before.bot_id };
  }
  const supported = !event.subtype || ['thread_broadcast', 'file_share'].includes(event.subtype);
  return {
    kind: supported ? 'reply' : 'other', channel: event.channel, ts: event.ts, threadTs: event.thread_ts,
    parentUser: event.parent_user_id, user: event.user, botId: event.bot_id, text: event.text || '', files: files(event.files),
  };
}

export function makeReceiver({ getConfig, dataDir, api, resume, placeholderDelayMs = 20_000, defaultRunsDir = path.join(HOME, 'aside-automations', 'runs') }) {
  const queueDir = path.join(dataDir, 'queue');
  const doneDir = path.join(dataDir, 'done');
  const dumpDir = path.join(dataDir, 'dump');
  let running = false;
  let again = false;

  function resolveRoutineForRun(runsDir, run, fallbackRoutine) {
    const parent = path.dirname(runsDir);
    if (run.flowFile && fs.existsSync(path.join(parent, run.flowFile))) return parent;
    if (run.flowFile) {
      try {
        for (const entry of fs.readdirSync(parent, { withFileTypes: true })) {
          if (!entry.isDirectory() || entry.name.startsWith('.') || entry.name === 'runs') continue;
          const candidate = path.join(parent, entry.name);
          if (fs.existsSync(path.join(candidate, run.flowFile))) return candidate;
        }
      } catch {}
    }
    return fallbackRoutine || parent;
  }

  async function findRunByTimestamp(routines, channel, threadTs) {
    const msgMs = Number(threadTs) * 1000;
    if (!Number.isFinite(msgMs) || msgMs <= 0) return null;
    const runsSources = defaultRunsDir ? [{ runsDir: defaultRunsDir, fallbackRoutine: null }] : [];
    for (const routine of routines) {
      runsSources.push({ runsDir: path.join(routine, 'runs'), fallbackRoutine: routine });
      runsSources.push({ runsDir: path.join(path.dirname(routine), 'runs'), fallbackRoutine: routine });
    }
    const seenDirs = new Set();
    const candidates = [];
    for (const { runsDir, fallbackRoutine } of runsSources) {
      if (seenDirs.has(runsDir) || !fs.existsSync(runsDir)) continue;
      seenDirs.add(runsDir);
      let entries;
      try { entries = fs.readdirSync(runsDir, { withFileTypes: true }); } catch { continue; }
      for (const entry of entries) {
        if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
        const runDir = path.join(runsDir, entry.name);
        const runFile = path.join(runDir, 'run.json');
        try {
          const st = fs.statSync(runFile);
          if (st.mtimeMs < msgMs - 3600_000) continue;
        } catch { continue; }
        const run = readJson(runFile);
        if (!run || !/^[A-Za-z0-9_-]+$/.test(run.sessionId || '')) continue;
        const startMs = Date.parse(run.startedAt);
        const endMs = Date.parse(run.finishedAt);
        if (Number.isFinite(startMs) && Number.isFinite(endMs) && startMs - 2000 <= msgMs && msgMs <= endMs + 2000) {
          candidates.push({ routine: resolveRoutineForRun(runsDir, run, fallbackRoutine), runDir, session: run.sessionId });
        }
      }
    }
    if (!candidates.length) return null;
    let chosen = candidates.length === 1 ? candidates[0] : null;
    if (!chosen && api) {
      try {
        const res = await api('conversations.history', { channel, latest: threadTs, inclusive: true, limit: 1 });
        const text = (res.messages?.[0]?.text || '').replace(/\s+/g, ' ').trim();
        const snippet = text.slice(0, 40);
        if (snippet) {
          for (const c of candidates) {
            const mdFiles = ['notification.md', 'report.md'].map(f => path.join(c.runDir, f)).filter(f => fs.existsSync(f));
            if (mdFiles.some(f => fs.readFileSync(f, 'utf8').replace(/\s+/g, ' ').includes(snippet))) {
              chosen = c;
              break;
            }
          }
        }
      } catch (error) { log('겹치는 실행 판별 실패', error.message); }
    }
    if (!chosen) return null;
    const link = { session: chosen.session, channel, ts: threadTs, routine: chosen.routine };
    try { writeJson(path.join(dataDir, 'links', `${channel}-${threadTs}.json`), link); } catch {}
    return link;
  }

  async function findLink(channel, threadTs) {
    const cached = readJson(path.join(dataDir, 'links', `${channel}-${threadTs}.json`));
    if (cached && /^[A-Za-z0-9_-]+$/.test(cached.session || '') && cached.routine) return cached;
    const routines = getConfig().routines || [];
    for (const routine of routines) {
      const link = readJson(path.join(routine, 'slack-feedback', 'links', `${channel}-${threadTs}.json`));
      if (link && /^[A-Za-z0-9_-]+$/.test(link.session || '')) return { ...link, routine };
    }
    return findRunByTimestamp(routines, channel, threadTs);
  }

  // 같은 댓글이 대기열, 처리 완료, 덤프통 중 어디에 있는지 본다.
  function stateOf(message) {
    const id = `${message.channel}-${message.ts}`;
    const queued = readJson(path.join(queueDir, id + '.json'));
    const done = fs.existsSync(path.join(doneDir, id + '.json'));
    const dumped = fs.existsSync(path.join(dumpDir, id + '.json'));
    return { id, queued, started: Boolean(queued?.startedAt) || done, known: Boolean(queued) || done || dumped };
  }

  async function react(channel, ts, name) {
    try { await api('reactions.add', { channel, timestamp: ts, name }); } catch (error) {
      if (error.slackError !== 'already_reacted') log('리액션 실패', name, error.message);
    }
  }

  async function post(channel, threadTs, user, text) {
    try { await api('chat.postMessage', { channel, thread_ts: threadTs, text: `<@${user}>\n${text}` }); } catch (error) { log('댓글 실패', error.message); }
  }

  function moveToDone(file, job) {
    writeJson(path.join(doneDir, path.basename(file)), job);
    fs.rmSync(file, { force: true });
  }

  async function reply(job, reaction, summary) {
    if (job.placeholderTs) await api('chat.delete', { channel: job.channel, ts: job.placeholderTs }).catch(error => log('답변중 댓글 삭제 실패', error.message));
    if (summary) await post(job.channel, job.threadTs, job.user, summary);
    // 진행 표시는 하나만 남도록 👀를 결과 이모지로 바꾼다.
    try { await api('reactions.remove', { channel: job.channel, timestamp: job.ts, name: 'eyes' }); } catch (error) {
      if (error.slackError !== 'no_reaction') log('리액션 삭제 실패', error.message);
    }
    if (reaction) await react(job.channel, job.ts, reaction);
  }

  // 덤프통은 보낸 세션을 아는 알림이나 더일이 글의 스레드에서 처리하지 못한 일만 담는다.
  async function dump(message, reason, noticeReason) {
    const name = ['no-session', 'unsupported'].includes(reason) ? `${message.channel}-${message.ts}` : `${message.channel}-${message.ts}.${reason}`;
    writeJson(path.join(dumpDir, name + '.json'), { id: name, reason, ...message, dumpedAt: new Date().toISOString() });
    if (noticeReason) await post(message.channel, message.threadTs, message.user, notice(noticeReason));
    log('덤프통', name, reason);
  }

  // 대기열에 저장한 뒤에만 👀를 달아, 받은 것처럼 보이고 사라지는 댓글이 없게 한다.
  async function enqueue(message, link) {
    const { id } = stateOf(message);
    writeJson(path.join(queueDir, id + '.json'), {
      id, routine: link.routine, session: link.session, channel: message.channel, threadTs: message.threadTs,
      ts: message.ts, user: message.user, text: message.text, files: message.files, receivedAt: new Date().toISOString(),
    });
    await react(message.channel, message.ts, 'eyes');
    log('피드백 접수', id);
  }

  function updateQueued(message) {
    const { id, queued } = stateOf(message);
    writeJson(path.join(queueDir, id + '.json'), { ...queued, text: message.text, files: message.files });
    log('피드백 수정 반영', id);
  }

  async function cancelQueued(message) {
    const { id } = stateOf(message);
    fs.rmSync(path.join(queueDir, id + '.json'), { force: true });
    await dump(message, 'deleted-before-start');
  }

  const isReply = message => Boolean(message.threadTs) && message.threadTs !== message.ts;

  // 위에서부터 검사해 처음 맞는 분기 하나만 처리한다. 어디에도 맞지 않으면 아무것도 하지 않는다.
  const rules = [
    { name: 'self-or-bot', match: m => m.user === getConfig().slackUserId || Boolean(m.botId) },
    { name: 'duplicate', match: m => m.kind === 'reply' && stateOf(m).known },
    { name: 'no-session', match: (m, link) => m.kind === 'reply' && isReply(m) && m.parentUser === getConfig().slackUserId && !link,
      handle: m => dump(m, 'no-session', REASONS.noSession) },
    { name: 'queued', match: (m, link) => m.kind === 'reply' && Boolean(link), handle: enqueue },
    { name: 'edited-before-start', match: m => m.kind === 'edit' && m.textChanged && Boolean(stateOf(m).queued) && !stateOf(m).started, handle: updateQueued },
    { name: 'edited-after-start', match: m => m.kind === 'edit' && m.textChanged && stateOf(m).started,
      handle: m => dump(m, 'edited-after-start', REASONS.editedAfterStart) },
    { name: 'deleted-before-start', match: m => m.kind === 'delete' && Boolean(stateOf(m).queued) && !stateOf(m).started, handle: cancelQueued },
    { name: 'deleted-after-start', match: m => m.kind === 'delete' && stateOf(m).started, handle: m => dump(m, 'deleted-after-start') },
    { name: 'unsupported', match: (m, link) => m.kind === 'other' && Boolean(link), handle: m => dump(m, 'unsupported', REASONS.unsupported) },
  ];

  async function accept(event) {
    const message = describe(event);
    if (!message) return 'ignored';
    const link = isReply(message) ? await findLink(message.channel, message.threadTs) : null;
    const rule = rules.find(item => item.match(message, link));
    if (!rule) return 'ignored';
    if (rule.handle) await rule.handle(message, link);
    return rule.name;
  }

  async function runJob(file, job) {
    const lock = acquireLock(job.routine);
    if (!lock) return;
    try {
      // 처리 시작을 먼저 기록해야 그 사이에 들어온 수정이 반영된 것처럼 보이지 않는다.
      job.startedAt = new Date().toISOString();
      writeJson(file, job);
      let placeholder;
      const timer = setTimeout(() => {
        placeholder = api('chat.postMessage', { channel: job.channel, thread_ts: job.threadTs, text: PLACEHOLDER })
          .then(({ ts }) => {
            job.placeholderTs = ts;
            writeJson(file, job);
          }).catch(error => log('답변중 댓글 실패', error.message));
      }, placeholderDelayMs);
      let result;
      try { result = await resume(job.session, buildPrompt(job)); }
      catch (error) { result = { outcome: 'failed', error: error.message }; }
      finally { clearTimeout(timer); await placeholder; }

      const answer = (result.answer || '').trim();
      const [status, ...lines] = answer.split('\n');
      const body = lines.join('\n').trim();
      let reaction = null;
      let summary = body;
      let ok = true;
      if (result.outcome !== 'completed') {
        ok = false;
        summary = notice(REASONS.sessionFailed);
      } else if (/^리액션만(?::[^\n]*)?$/.test(answer) && lines.length === 0) {
        const choice = answer.slice('리액션만'.length + 1).trim();
        reaction = ['+1', 'white_check_mark', 'raised_hands'].includes(choice) ? choice : 'white_check_mark';
      } else if (status === '변경 완료' && body) {
        reaction = 'white_check_mark';
      } else if (status === '답변 완료' && body) {
        // 질문에 답하는 데 변경 완료 표시는 필요하지 않다.
      } else if (status !== '처리 불가' && !answer.startsWith(FAIL_PREFIX) && answer) {
        // 상태 줄을 못 알아봐도 답이 있으면 버리지 않고 그대로 보낸다(오타 등). 상태 줄처럼 보이는 첫 줄만 뺀다.
        summary = /완료\s*$/.test(status.trim()) && body ? body : answer;
        log('상태 줄 인식 실패, 답 본문 전달', job.id, status);
      } else {
        ok = false;
        summary = status === '처리 불가' && body ? body
          : answer.startsWith(FAIL_PREFIX) ? answer : notice(REASONS.noAnswer);
      }
      if (result.error) log('Aside 작업 오류', job.id, result.error);
      await reply(job, ok ? reaction : 'warning', summary);
      job.result = { ok, outcome: result.outcome };
    } catch (error) {
      log('피드백 처리 실패', job.id, error.message);
      await reply(job, 'warning', notice(REASONS.receiverError));
      job.result = { ok: false, error: error.message };
    } finally { releaseLock(lock); }
    job.finishedAt = new Date().toISOString();
    moveToDone(file, job);
    log('피드백 처리 완료', job.id, job.result.ok ? '성공' : '실패');
  }

  // 자동화가 실행 중인 피드백은 대기열에 남겨 두고 다음 차례에 다시 시도한다.
  async function processQueue() {
    if (running) { again = true; return; }
    running = true;
    try {
      do {
        again = false;
        const files = fs.existsSync(queueDir) ? fs.readdirSync(queueDir).filter(name => name.endsWith('.json')).sort() : [];
        for (const name of files) {
          const file = path.join(queueDir, name);
          const job = readJson(file);
          if (job && !job.startedAt) await runJob(file, job);
        }
      } while (again);
    } finally { running = false; }
  }

  // 처리 중에 멈춘 피드백은 반영 여부를 알 수 없으므로 다시 실행하지 않고 사람에게 확인을 넘긴다.
  async function recover() {
    for (const routine of getConfig().routines || []) clearStaleLock(routine);
    const files = fs.existsSync(queueDir) ? fs.readdirSync(queueDir).filter(name => name.endsWith('.json')) : [];
    for (const name of files) {
      const file = path.join(queueDir, name);
      const job = readJson(file);
      if (!job?.startedAt) continue;
      await reply(job, 'warning', INTERRUPTED);
      job.result = { ok: false, error: 'interrupted' };
      job.finishedAt = new Date().toISOString();
      moveToDone(file, job);
    }
  }

  return { accept, processQueue, recover };
}

async function listenSocket(appToken, onEvent) {
  for (;;) {
    try {
      const { url } = await slackApi(appToken, 'apps.connections.open', {}, true);
      await new Promise(resolve => {
        const socket = new WebSocket(url);
        socket.onmessage = message => {
          const data = JSON.parse(message.data);
          // Slack은 3초 안에 확인 응답이 없으면 같은 이벤트를 다시 보내므로 처리 전에 먼저 응답한다.
          if (data.envelope_id) socket.send(JSON.stringify({ envelope_id: data.envelope_id }));
          if (data.type === 'hello') log('Slack 연결됨');
          if (data.type === 'disconnect') socket.close();
          if (data.type === 'events_api') onEvent(data.payload?.event).catch(error => log('이벤트 처리 실패', error.message));
        };
        socket.onerror = () => {};
        socket.onclose = () => resolve();
      });
      log('Slack 연결 끊김, 다시 연결합니다');
    } catch (error) { log('Slack 연결 실패', error.message); }
    await sleep(5000);
  }
}

function configFile(dataDir = DATA_DIR) { return path.join(dataDir, 'config.json'); }

async function run() {
  const file = configFile();
  if (!readJson(file)?.slackUserId) throw new Error('먼저 setup을 실행하세요.');
  const appToken = keychainGet('app-token');
  const userToken = keychainGet('user-token');
  const getConfig = () => readJson(file);
  const resume = (session, prompt) => {
    const account = findAccount(execFileSync(asideCli(), ['account', 'list'], { encoding: 'utf8' }), getConfig().asideEmail);
    return resumeSession(account, session, prompt);
  };
  const receiver = makeReceiver({ getConfig, dataDir: DATA_DIR, api: (method, body) => slackApi(userToken, method, body), resume });
  await receiver.recover();
  setInterval(() => receiver.processQueue().catch(error => log('대기열 처리 실패', error.message)), 30_000);
  receiver.processQueue().catch(error => log('대기열 처리 실패', error.message));
  await listenSocket(appToken, async event => {
    if (await receiver.accept(event) === 'queued') receiver.processQueue().catch(error => log('대기열 처리 실패', error.message));
  });
}

export function connect(routineArg, stepArg, dataDir = DATA_DIR) {
  const routine = fs.realpathSync(routineArg);
  const step = fs.realpathSync(stepArg);
  if (!step.startsWith(routine + path.sep) || !step.endsWith('.md')) throw new Error('단계 파일은 자동화 폴더 안의 .md 파일이어야 합니다.');
  if (!fs.existsSync(path.join(routine, 'run.sh'))) throw new Error('AAC 자동화 폴더가 아닙니다. run.sh가 없습니다.');
  // setup 전에도 연결해 둘 수 있다. setup은 기존 연결 목록을 유지한다.
  const config = readJson(configFile(dataDir)) || {};
  const text = fs.readFileSync(step, 'utf8');
  if (!text.includes(BLOCK_START)) {
    const block = [
      BLOCK_START,
      '## Slack 피드백 연결',
      '',
      'Slack으로 알림을 보냈으면 보낸 메시지마다 이 자동화 폴더의 `slack-feedback/links/{채널 ID}-{메시지 ts}.json` 파일을 쓴다. 내용은 `{"session": "{현재 Aside 세션 ID}", "channel": "{채널 ID}", "ts": "{메시지 ts}"}`이다. 세션 ID는 REPL의 `aside.sessions.current().id`, 채널 ID와 ts는 전송 응답의 값을 쓴다. 이 파일이 있어야 그 메시지의 스레드 댓글이 이 세션으로 전달된다. 파일을 쓰지 못해도 알림 결과는 바꾸지 않고 실패 사실만 실행 기록에 남긴다.',
      BLOCK_END,
    ].join('\n');
    fs.writeFileSync(step, text.replace(/\s*$/, '\n\n') + block + '\n');
  }
  fs.mkdirSync(path.join(routine, 'slack-feedback', 'links'), { recursive: true });
  config.routines = [...new Set([...(config.routines || []), routine])];
  writeJson(configFile(dataDir), config);
  return { routine, step };
}

export function disconnect(routineArg, stepArg, dataDir = DATA_DIR) {
  const routine = fs.realpathSync(routineArg);
  const step = fs.realpathSync(stepArg);
  const text = fs.readFileSync(step, 'utf8');
  const start = text.indexOf(BLOCK_START);
  const end = text.indexOf(BLOCK_END);
  if (start >= 0 && end > start) fs.writeFileSync(step, text.slice(0, start).replace(/\s*$/, '\n') + text.slice(end + BLOCK_END.length).replace(/^\s*/, ''));
  const config = readJson(configFile(dataDir));
  if (config) { config.routines = (config.routines || []).filter(item => item !== routine); writeJson(configFile(dataDir), config); }
}

function xml(value) { return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }

function installAgent() {
  fs.mkdirSync(path.dirname(PLIST), { recursive: true });
  fs.mkdirSync(path.dirname(LOG_FILE), { recursive: true });
  fs.writeFileSync(PLIST, `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key><array><string>${xml(LAUNCHER)}</string></array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>30</integer>
  <key>StandardOutPath</key><string>${xml(LOG_FILE)}</string>
  <key>StandardErrorPath</key><string>${xml(LOG_FILE)}</string>
</dict>
</plist>
`);
  const domain = `gui/${process.getuid()}`;
  try { execFileSync('/bin/launchctl', ['bootout', `${domain}/${LABEL}`], { stdio: 'ignore' }); } catch {}
  for (let attempt = 0; ; attempt++) {
    try { execFileSync('/bin/launchctl', ['bootstrap', domain, PLIST], { stdio: 'ignore' }); break; } catch (error) {
      if (attempt >= 3) throw new Error('백그라운드 실행 등록에 실패했습니다.');
      execFileSync('/bin/sleep', ['1']);
    }
  }
  const printed = execFileSync('/bin/launchctl', ['print', `${domain}/${LABEL}`], { encoding: 'utf8' });
  if (!printed.includes(LAUNCHER)) throw new Error('등록된 실행 파일 경로가 다릅니다.');
}

function waitForCode(state) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((request, response) => {
      const url = new URL(request.url, REDIRECT_URI);
      if (url.pathname !== '/callback') { response.writeHead(404).end(); return; }
      const ok = url.searchParams.get('state') === state && url.searchParams.get('code');
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      response.end(ok ? '<p>승인을 받았습니다. 터미널로 돌아가세요.</p>' : '<p>승인을 받지 못했습니다. 터미널을 확인하세요.</p>');
      clearTimeout(timer);
      server.close();
      if (ok) resolve(url.searchParams.get('code'));
      else reject(new Error('승인이 취소됐거나 요청이 맞지 않습니다: ' + (url.searchParams.get('error') || 'state 불일치')));
    });
    const timer = setTimeout(() => { server.close(); reject(new Error('10분 안에 승인하지 않았습니다.')); }, 10 * 60_000);
    server.on('error', reject);
    server.listen(REDIRECT_PORT, 'localhost');
  });
}

async function setup() {
  if (process.platform !== 'darwin') throw new Error('이 확장은 macOS에서만 설치할 수 있습니다.');
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const ask = question => new Promise(resolve => rl.question(question, answer => resolve(answer.trim())));
  // 안내를 입력 줄과 같은 줄에 두면 일부 터미널에서 readline이 줄을 다시 그리며 지워버린다.
  const askSecret = async question => {
    console.log(question + ' (붙여넣고 Enter, 화면에는 보이지 않습니다)');
    rl._writeToOutput = () => {};
    try { return await ask(''); } finally { delete rl._writeToOutput; console.log('   입력했습니다.'); }
  };
  const open = url => execFileSync('/usr/bin/open', [url]);
  try {
    console.log('\nAAC Slack 피드백 설치\n');
    const asideEmail = await ask('1. 알림을 보내는 Aside 계정 이메일: ');
    const account = findAccount(execFileSync(asideCli(), ['account', 'list'], { encoding: 'utf8' }), asideEmail);
    console.log(`   Aside 계정 ${account}을 확인했습니다.\n`);

    console.log('2. 브라우저에서 Slack 앱 만들기 화면을 엽니다.');
    console.log('   워크스페이스를 고르고 요청 권한을 확인한 뒤 Create를 누르세요.');
    open('https://api.slack.com/apps?new_app=1&manifest_json=' + encodeURIComponent(JSON.stringify(MANIFEST)));
    await ask('   앱을 만들었으면 Enter: ');

    console.log('\n3. 만든 앱의 Basic Information 화면 App Credentials에서 값을 복사해 붙여넣으세요.');
    const clientId = await ask('   Client ID: ');
    const clientSecret = await askSecret('   Client Secret');

    console.log('\n4. 같은 화면 아래 App-Level Tokens에서 Generate Token and Scopes를 누르세요.');
    console.log('   이름은 자유롭게 짓고 connections:write를 추가한 뒤 Generate를 누르세요.');
    const appToken = await askSecret('   xapp-로 시작하는 토큰');
    if (!appToken.startsWith('xapp-')) throw new Error('xapp-로 시작하는 앱 토큰이 아닙니다.');
    await slackApi(appToken, 'apps.connections.open', {}, true);
    console.log('   앱 토큰을 확인했습니다.\n');

    // 승인한 계정이 곧 수신 계정이므로, 기본 브라우저가 아니라 알림 계정이 로그인된 브라우저에서 열게 한다.
    const state = crypto.randomBytes(16).toString('hex');
    const codePromise = waitForCode(state);
    const authorizeUrl = 'https://slack.com/oauth/v2/authorize?' + new URLSearchParams({ client_id: clientId, user_scope: USER_SCOPES.join(','), redirect_uri: REDIRECT_URI, state });
    try { execFileSync('/usr/bin/pbcopy', { input: authorizeUrl }); } catch {}
    console.log('5. 권한 승인 주소를 클립보드에 복사했습니다.');
    console.log('   알림을 보내는 Slack 계정으로 로그인된 브라우저의 주소창에 붙여넣고 허용을 누르세요.');
    console.log('   이 맥의 브라우저여야 승인 결과를 받을 수 있습니다. 10분 안에 승인하세요.\n');
    console.log('   ' + authorizeUrl + '\n');
    const code = await codePromise;
    const access = await slackApi(null, 'oauth.v2.access', { client_id: clientId, client_secret: clientSecret, code, redirect_uri: REDIRECT_URI }, true);
    const userToken = access.authed_user?.access_token;
    const granted = (access.authed_user?.scope || '').split(',');
    const missing = USER_SCOPES.filter(scope => !granted.includes(scope));
    if (!userToken || missing.length) throw new Error('필요한 권한을 받지 못했습니다: ' + missing.join(', '));
    const who = await slackApi(userToken, 'auth.test');
    console.log(`\n   승인한 Slack 계정: ${who.user} (${who.user_id})`);
    console.log(`   워크스페이스: ${who.team} (${who.team_id})`);
    if (!/^y(es)?$/i.test(await ask('   이 계정이 자동화 알림을 보내는 계정이 맞나요? [y/N] '))) {
      throw new Error('승인 계정이 달라 저장하지 않았습니다. 알림을 보내는 계정으로 로그인한 뒤 다시 설치하세요.');
    }

    keychainSet('app-token', appToken);
    keychainSet('user-token', userToken);
    const previous = readJson(configFile()) || {};
    writeJson(configFile(), { asideEmail, slackUserId: who.user_id, slackUserName: who.user, teamId: who.team_id, teamName: who.team, routines: previous.routines || [] });
    installAgent();
    console.log('\n설치를 마쳤습니다. 수신기가 백그라운드에서 실행 중입니다.');
    const routines = previous.routines || [];
    if (routines.length) {
      console.log('이미 연결된 자동화가 있어 바로 사용할 수 있습니다.');
      for (const routine of routines) console.log('  ' + routine);
    }
    console.log((routines.length ? '다른 자동화도 연결하려면' : 'Slack 알림을 보내는 자동화마다') + ' 다음 명령을 실행하세요.');
    console.log(`  '${CLI}' connect <자동화 폴더> <알림 단계 .md>\n`);
  } finally { rl.close(); }
}

function status() {
  const config = readJson(configFile());
  if (!config?.slackUserId) { console.log('Slack 연결 전입니다. setup을 실행하세요.'); if (config?.routines?.length) console.log('연결된 자동화: ' + config.routines.join(', ')); return; }
  console.log(`Aside 계정: ${config.asideEmail}`);
  console.log(`Slack 계정: ${config.slackUserName} (${config.slackUserId}), 워크스페이스 ${config.teamName}`);
  console.log('연결된 자동화:' + ((config.routines || []).length ? '' : ' 없음'));
  for (const routine of config.routines || []) console.log('  ' + routine);
  let state = '등록 안 됨';
  try {
    const printed = execFileSync('/bin/launchctl', ['print', `gui/${process.getuid()}/${LABEL}`], { encoding: 'utf8' });
    state = printed.match(/^\s*state = (.+)$/m)?.[1] || '알 수 없음';
  } catch {}
  console.log(`수신기 상태: ${state}`);
  const count = dir => fs.existsSync(dir) ? fs.readdirSync(dir).filter(name => name.endsWith('.json')).length : 0;
  console.log(`대기 중 ${count(path.join(DATA_DIR, 'queue'))}건, 처리 완료 ${count(path.join(DATA_DIR, 'done'))}건, 덤프통 ${count(path.join(DATA_DIR, 'dump'))}건`);
  console.log(`로그: ${LOG_FILE}`);
}

const DUMP_LABELS = {
  'no-session': '보낸 세션 기록 없음',
  'edited-after-start': '처리 시작 후 수정',
  'deleted-before-start': '처리 시작 전 삭제',
  'deleted-after-start': '처리 시작 후 삭제',
  unsupported: '지원하지 않는 형식',
};

function showDump() {
  const dir = path.join(DATA_DIR, 'dump');
  const items = fs.existsSync(dir) ? fs.readdirSync(dir).filter(name => name.endsWith('.json')).map(name => readJson(path.join(dir, name))) : [];
  if (!items.length) { console.log('덤프통이 비어 있습니다.'); return; }
  for (const item of items.sort((a, b) => a.dumpedAt.localeCompare(b.dumpedAt))) {
    console.log(`${item.dumpedAt}  ${DUMP_LABELS[item.reason] || item.reason}  ${item.id}`);
    if (item.text) console.log('  ' + item.text.replace(/\s+/g, ' ').slice(0, 80));
  }
}

// 나중에 연결 기록을 만든 댓글을 다시 대기열에 넣는다. 수신기가 30초 안에 처리한다.
export function retry(id, dataDir = DATA_DIR) {
  const file = path.join(dataDir, 'dump', path.basename(id) + '.json');
  const item = readJson(file);
  if (item?.reason !== 'no-session') throw new Error('보낸 세션 기록이 없어 덤프통에 간 댓글만 다시 처리할 수 있습니다.');
  const config = readJson(configFile(dataDir)) || {};
  const routine = (config.routines || []).find(item2 => fs.existsSync(path.join(item2, 'slack-feedback', 'links', `${item.channel}-${item.threadTs}.json`)));
  if (!routine) throw new Error('아직 이 알림의 연결 기록이 없습니다.');
  const link = readJson(path.join(routine, 'slack-feedback', 'links', `${item.channel}-${item.threadTs}.json`));
  writeJson(path.join(dataDir, 'queue', item.id + '.json'), {
    id: item.id, routine, session: link.session, channel: item.channel, threadTs: item.threadTs,
    ts: item.ts, user: item.user, text: item.text, files: item.files, receivedAt: new Date().toISOString(),
  });
  fs.rmSync(file);
}

function uninstall(purge) {
  try { execFileSync('/bin/launchctl', ['bootout', `gui/${process.getuid()}/${LABEL}`], { stdio: 'ignore' }); } catch {}
  fs.rmSync(PLIST, { force: true });
  console.log('수신기를 멈추고 백그라운드 등록을 지웠습니다.');
  if (purge) {
    keychainDelete('app-token');
    keychainDelete('user-token');
    fs.rmSync(DATA_DIR, { recursive: true, force: true });
    console.log('설정, 대기열과 키체인 토큰도 지웠습니다. Slack 앱은 Slack 앱 관리 화면에서 직접 삭제하세요.');
  }
}

const USAGE = `사용법:
  slack-feedback setup                         Slack 앱 연결과 수신기 설치
  slack-feedback connect <자동화 폴더> <단계.md>   자동화의 알림 단계에 피드백 연결
  slack-feedback disconnect <자동화 폴더> <단계.md> 연결 해제
  slack-feedback status                        설치 상태 확인
  slack-feedback dump                          처리하지 못한 댓글 보기
  slack-feedback retry <ID>                    연결 기록을 만든 뒤 덤프통의 댓글 다시 처리
  slack-feedback uninstall [--purge]           수신기 제거, --purge는 설정과 토큰까지 삭제
  slack-feedback run                           수신기 실행 (백그라운드 등록이 사용)`;

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, ...args] = process.argv.slice(2);
  const commands = {
    setup, run, status, dump: showDump,
    retry: () => { retry(args[0]); console.log('다시 대기열에 넣었습니다. 수신기가 30초 안에 처리합니다.'); },
    connect: () => { const result = connect(args[0], args[1]); console.log(`연결했습니다: ${result.step}`); },
    disconnect: () => { disconnect(args[0], args[1]); console.log('연결을 해제했습니다.'); },
    uninstall: () => uninstall(args.includes('--purge')),
  };
  if (!commands[command] || (['connect', 'disconnect'].includes(command) && args.length !== 2) || (command === 'retry' && args.length !== 1)) { console.log(USAGE); process.exit(2); }
  Promise.resolve(commands[command]()).catch(error => { console.error('오류: ' + error.message); process.exit(1); });
}
