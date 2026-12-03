import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createScheduledTaskDispatcher, scheduledWorkspaceBusy } from '../src/scheduling/dispatch.mjs';
import { createScheduledTaskService } from '../src/scheduling/service.mjs';
import { scheduledRequestId } from '../src/scheduling/result.mjs';
import { createScheduledTaskManagement } from '../src/scheduling/management.mjs';

const scope = 'account:7';
const definition = {
  name: '反馈摘要', project_id: '107', workspace_id: 'local',
  trigger: { kind: 'once', date: '2026-12-07', time: '09:00', time_zone: 'Asia/Shanghai' },
  content: '汇总项目反馈', output: '反馈摘要', completion: '保存摘要'
};

async function fixture(t, overrides = {}) {
  const dataDir = await mkdtemp(join(tmpdir(), 'arcorbit-dispatch-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  let now = Date.parse('2026-12-07T00:59:59Z');
  const clock = () => now;
  const restartStore = () => createScheduledTaskService({ dataDir, clock });
  const service = restartStore();
  await service.create(scope, { ...definition, ...overrides }, 'create');
  now += 1000;
  return { service, restartStore, clock, advance: ms => { now += ms; } };
}

function snapshotFor(run, status = 'completed') {
  return {
    selected_session_id: run.sessionId,
    sessions: [{ id: run.sessionId, status }],
    messages: [{ role: 'system', client_request_id: `scheduled:${run.runId}:start` }]
  };
}

test('durable task is reused after interruption before opening Chat', async t => {
  const env = await fixture(t);
  const calls = [];
  const ports = {
    authorize: async () => true, workspaceBusy: async () => false,
    createTask: async input => { calls.push(['task', input.request_id]); return { id: 42, project_id: 107 }; },
    openTask: async input => {
      calls.push(['chat', input.task_id]);
      if (calls.length === 2) throw new Error('Chat interrupted');
      return { session_id: 'chat-42' };
    },
    sendScheduled: async run => { calls.push(['send', run.sessionId]); return snapshotFor(run); }, clock: env.clock
  };
  await createScheduledTaskDispatcher({ ...ports, service: env.service }).reconcile(scope);
  const before = (await env.service.snapshot(scope)).runs[0];
  assert.equal(before.task_id, '42');
  assert.equal(before.session_id, undefined);
  env.advance(30_000);
  const restored = env.restartStore();
  const dispatcher = createScheduledTaskDispatcher({ ...ports, service: restored });
  await Promise.all([dispatcher.reconcile(scope), dispatcher.reconcile(scope)]);
  const after = (await restored.snapshot(scope)).runs[0];
  assert.equal(after.status, 'dispatched');
  assert.equal(after.initial_request_id, `scheduled:${before.id}:start`);
  assert.deepEqual(calls, [['task', before.id], ['chat', '42'], ['chat', '42'], ['send', 'chat-42']]);
});

test('unconfirmed delivery reconciles the same Chat and never bypasses account or workspace checks', async t => {
  const env = await fixture(t);
  let authorized = false, workspaceBusy = false, actualSends = 0;
  const receipts = new Map();
  const ports = {
    authorize: async target => authorized && target.accountScope === scope && target.projectId === '107',
    workspaceBusy: async () => workspaceBusy,
    createTask: async () => ({ id: 42, project_id: 107 }),
    openTask: async () => ({ session_id: 'chat-42' }),
    sendScheduled: async run => {
      if (receipts.has(run.runId)) return receipts.get(run.runId);
      actualSends++;
      receipts.set(run.runId, snapshotFor(run, 'interrupted'));
      throw new Error('Lost response');
    },
    clock: env.clock
  };
  const dispatcher = createScheduledTaskDispatcher({ ...ports, service: env.service });
  await dispatcher.reconcile(scope);
  assert.equal(actualSends, 0);
  assert.match((await env.service.snapshot(scope)).runs[0].reason, /账号/);
  authorized = true;
  workspaceBusy = true;
  env.advance(30_000);
  await dispatcher.reconcile(scope);
  assert.equal((await env.service.snapshot(scope)).runs[0].task_id, undefined);
  workspaceBusy = false;
  await dispatcher.reconcile(scope);
  assert.equal(actualSends, 1);
  assert.equal((await env.service.snapshot(scope)).runs[0].session_id, 'chat-42');
  env.advance(60_000);
  const restored = env.restartStore();
  await createScheduledTaskDispatcher({ ...ports, service: restored }).reconcile(scope);
  assert.equal(actualSends, 1);
  assert.equal((await restored.snapshot(scope)).runs[0].status, 'interrupted');
});

test('the current session can be rechecked while ordinary Chat or Auto hold other work', () => {
  const store = { sessions: { local: [{ id: 'current', status: 'running' }] }, automation: { active_executions: {} } };
  assert.equal(scheduledWorkspaceBusy(store, 'local', 'current'), false);
  assert.equal(scheduledWorkspaceBusy(store, 'local', 'other'), true);
  store.automation.active_executions.local = { task_id: '10' };
  assert.equal(scheduledWorkspaceBusy(store, 'local', 'current'), true);
});

async function lifecycleFixture(t, { initialResult, allowAuto = false, ...overrides } = {}) {
  const env = await fixture(t, { allow_auto: allowAuto });
  const messages = new Map(), sends = [];
  const ports = {
    authorize: async () => true,
    workspaceBusy: async () => false,
    createTask: async () => ({ id: 42, project_id: 107 }),
    openTask: async () => ({ session_id: 'chat-42' }),
    readTurn: async input => messages.get(input.requestId) || { accepted: false },
    sendScheduled: async input => {
      const request = scheduledRequestId(input.runId, input.step);
      sends.push(input);
      messages.set(request, { accepted: true, status: 'completed', result: input.step ? null : initialResult });
      return snapshotFor(input);
    },
    clock: env.clock,
    ...overrides
  };
  let service = env.service, dispatcher = createScheduledTaskDispatcher({ ...ports, service });
  return {
    ...env, messages, sends,
    refresh: async () => { await dispatcher.reconcile(scope); return (await service.snapshot(scope)).runs[0]; },
    control: async (run, action) => (await dispatcher.control(scope, run.id, action)).runs[0],
    restart() { service = env.restartStore(); dispatcher = createScheduledTaskDispatcher({ ...ports, service }); }
  };
}

test('settled Chat with no result triggers one same-Chat verification and cannot complete', async t => {
  const scenario = await lifecycleFixture(t, { completeTask: async () => assert.fail('Missing evidence') });
  assert.equal((await scenario.refresh()).status, 'dispatched');
  const check = await scenario.refresh();
  assert.equal(check.status, 'followup_pending');
  scenario.restart();
  await scenario.refresh();
  assert.equal((await scenario.refresh()).status, 'blocked');
  assert.equal((await scenario.refresh()).status, 'blocked');
  assert.deepEqual(scenario.sends.map(item => [item.sessionId, item.step]), [['chat-42', undefined], ['chat-42', 'verify:1']]);
});

test('missing user input pauses automatic turns and explicit resume reuses the original Chat', async t => {
  const scenario = await lifecycleFixture(t, { initialResult: { outcome: 'waiting', summary: '缺少范围', next_step: '选择反馈来源' } });
  await scenario.refresh();
  const waiting = await scenario.refresh();
  assert.equal(waiting.status, 'waiting');
  assert.equal(waiting.reason, '选择反馈来源');
  await scenario.refresh();
  assert.equal(scenario.sends.length, 1);
  await scenario.control(waiting, 'resume');
  await scenario.refresh();
  assert.equal(scenario.sends[1].step, 'resume:1');
  assert.equal(scenario.sends[1].sessionId, waiting.session_id);
});

test('a missing completion write receipt is reconciled after restart without rerunning Chat', async t => {
  let writes = 0, reads = 0, remoteState = 'pending_review';
  const scenario = await lifecycleFixture(t, {
    initialResult: { outcome: 'completed', summary: '已保存反馈摘要', evidence: ['feedback-summary.md'] },
    completeTask: async () => {
      reads++;
      if (remoteState === 'completed') return;
      remoteState = 'completed';
      writes++;
      throw new Error('Lost response');
    }
  });
  await scenario.refresh();
  const pending = await scenario.refresh();
  assert.equal(pending.status, 'completion_pending');
  assert.equal(pending.result.plan_revision, pending.plan_revision);
  assert.equal(pending.result.request_id, pending.initial_request_id);
  assert.equal((await scenario.refresh()).reason, 'Lost response');
  scenario.restart();
  await scenario.refresh();
  assert.equal(reads, 1);
  scenario.advance(30_000);
  assert.equal((await scenario.refresh()).status, 'completed');
  assert.equal(scenario.sends.length, 1);
  assert.equal(writes, 1);
  assert.equal(reads, 2);
});

test('the plan-authorized handoff uses the existing Auto owner and only observes its completion', async t => {
  let starts = 0, autoFinished = false;
  const scenario = await lifecycleFixture(t, {
    allowAuto: true, initialResult: { outcome: 'auto', summary: '交给 Auto' },
    completeTask: async () => assert.fail('Auto owns completion'),
    startAuto: async input => { assert.equal(input.allowAuto, true); starts++; },
    observeAuto: async input => !starts ? null : {
      status: autoFinished ? 'completed' : 'auto_running', auto_execution_id: 'EXEC-42'
    }
  });
  await scenario.refresh();
  assert.equal((await scenario.refresh()).status, 'auto_pending');
  assert.equal((await scenario.refresh()).status, 'auto_running');
  scenario.restart();
  assert.equal((await scenario.refresh()).auto_execution_id, 'EXEC-42');
  autoFinished = true;
  assert.equal((await scenario.refresh()).status, 'completed');
  assert.equal(starts, 1);
  assert.equal(scenario.sends.length, 1);
});

test('an automatic continuation has its own bounded budget and separate request receipt', async t => {
  const result = { outcome: 'continue', summary: '摘要已写，尚需核对总数', next_step: '核对总数' };
  const scenario = await lifecycleFixture(t, { initialResult: result });
  await scenario.refresh();
  const next = await scenario.refresh();
  assert.equal(next.turn_step, 'continue:1');
  await scenario.refresh();
  scenario.messages.set(next.turn_request_id, { accepted: true, status: 'completed', result });
  assert.equal((await scenario.refresh()).status, 'blocked');
  assert.equal((await scenario.refresh()).status, 'blocked');
  assert.equal(scenario.sends.length, 2);
});

test('stopping a run prevents verification until an explicit same-session resume', async t => {
  const stops = [];
  const scenario = await lifecycleFixture(t, { stopTurn: async input => stops.push(input) });
  const dispatched = await scenario.refresh();
  assert.equal((await scenario.control(dispatched, 'stop')).status, 'interrupted');
  assert.equal((await scenario.refresh()).status, 'interrupted');
  assert.equal(stops[0].requestId, dispatched.initial_request_id);
  assert.equal(scenario.sends.length, 1);
  await scenario.control(dispatched, 'resume');
  await scenario.refresh();
  assert.equal(scenario.sends[1].step, 'resume:1');
});

test('plan management requires the current account and opens only the original task Chat', async t => {
  const scenario = await lifecycleFixture(t);
  const dispatched = await scenario.refresh();
  let account = scope, allowed = true, sessionId = dispatched.session_id;
  const management = createScheduledTaskManagement({
    service: scenario.service,
    getContext: async () => ({ scope: account, projects: allowed ? [{ id: '107', name: 'Project', workspace_id: 'local' }] : [] }),
    openTask: async (input, scope) => {
      assert.equal(input.existing_only, true);
      assert.equal(input.task_id, '42');
      assert.equal(scope, account);
      return { session_id: sessionId };
    }
  });
  assert.equal((await management.command('open-run', { run_id: dispatched.id })).session_id, dispatched.session_id);
  assert.equal((await management.command('source', { session_id: dispatched.session_id })).plan_id, dispatched.plan_id);
  sessionId = 'other-chat';
  await assert.rejects(management.command('open-run', { run_id: dispatched.id }), /关联已变化/);
  allowed = false;
  await assert.rejects(management.command('open-run', { run_id: dispatched.id }), /找不到/);
  assert.deepEqual((await management.command('snapshot')).plans, []);
  allowed = true;
  account = 'different-account';
  await assert.rejects(management.create(definition, { scope, requestId: 'wrong-scope' }), /账号已变化/);
  assert.deepEqual((await management.command('snapshot')).runs, []);
});
