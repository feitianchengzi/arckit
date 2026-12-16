import assert from 'node:assert/strict';
import test from 'node:test';
import { chatSessionStatuses, createChatSessionDecisionStatus } from '../desktop/renderer/chat-session-status.mjs';

test('Chat rows retain decision and reply signals alongside queue or execution', () => {
  const sessions = [
    { id: 'current', project_id: 'local-1', remote_project_id: '1', task_id: 't1', status: 'running' },
    { id: 'background', project_id: 'local-1', remote_project_id: '1', task_id: 't2', status: 'completed' },
    { id: 'other-project', project_id: 'local-2', remote_project_id: '2', task_id: 't2', status: 'completed' },
    { id: 'feedback', project_id: 'local-1', remote_project_id: '1', task_id: 't2', source_session_id: 'background' },
    { id: 'legacy', project_id: 'local-1', status: 'waiting_approval' },
  ];
  const runtime = {
    enabled: false,
    queue: [{ id: 't2', project_id: '1', requested: true }, { id: 't2', project_id: '2' }],
    active_executions: [],
  };
  const decisions = [{ project_id: '1', task_id: 't2' }];
  const consultations = [{
    unread: true, local_session_id: 'background', project_id: '1', related_task_available: true, related_task_id: 't1',
  }];
  const keys = sessionId => chatSessionStatuses(sessions, { runtime, decisions, consultations })
    .get(sessionId).map(item => item.key);
  assert.deepEqual(keys('current'), ['running']);
  assert.deepEqual(keys('background'), ['queued', 'decision', 'reply']);
  assert.deepEqual(keys('other-project'), ['stopped']);
  assert.deepEqual(keys('feedback'), ['stopped']);
  assert.deepEqual(keys('legacy'), ['approval']);

  const [request] = consultations;
  const execution = { project_id: '1', task_id: 't2', session_id: 'background', phase: 'running' };
  runtime.active_executions.push(execution);
  assert.deepEqual(keys('background'), ['running', 'decision', 'reply']);
  request.unread = false;
  decisions.length = 0;
  assert.deepEqual(keys('background'), ['running']);

  execution.phase = 'awaiting_human';
  assert.deepEqual(keys('background'), ['stopped', 'decision']);
  execution.phase = 'waiting_external';
  assert.deepEqual(keys('background'), ['external']);
  runtime.active_executions.length = runtime.queue.length = 0;
  Object.assign(request, { unread: true, local_session_id: '', related_task_id: 't2' });
  assert.deepEqual(keys('background'), ['stopped', 'reply']);
  assert.deepEqual(keys('other-project'), ['stopped']);
});

test('decision refresh ignores obsolete responses from a previous scope or revision', async () => {
  let scope = { key: 'first', projectIds: ['1'] };
  const requests = [];
  const published = [];
  const source = createChatSessionDecisionStatus({
    api: { automationDecisionReviews: ids => new Promise(resolve => requests.push({ ids, resolve })) },
    getScope: () => scope,
    onChange: () => published.push(source.records()),
  });
  const first = source.sync();
  scope = { key: 'second', projectIds: ['2'] };
  const second = source.sync();
  const latest = source.sync(true);
  assert.deepEqual(requests.map(request => request.ids), [['1'], ['2'], ['2']]);
  assert.deepEqual(source.records(), []);
  requests[2].resolve([{ task_id: 'latest' }]);
  await latest;
  requests[1].resolve([{ task_id: 'stale' }]);
  requests[0].resolve([{ task_id: 'other-account' }]);
  await Promise.all([first, second]);
  assert.deepEqual(published, [[{ task_id: 'latest' }]]);
  scope = null;
  assert.deepEqual(source.records(), []);
});
