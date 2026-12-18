import assert from 'node:assert/strict';
import test from 'node:test';
import { conversationExecutionRows, productExecutionCounts, pendingActionCount } from '../desktop/renderer/conversation-executions.mjs';

const projects = [{ id: 'p1', name: '项目一' }, { id: 'p2', name: '项目二' }];
const session = (id, project, chatTurn, extra = {}) => ({
  id, project_id: project, title: id, chat_turn: chatTurn, ...extra,
});
const turn = (id, status, startedAt, firstStartedAt = startedAt) => ({
  id, status, started_at: startedAt, first_started_at: firstStartedAt,
});
const states = row => row.statuses.map(state => state.key);

test('Chat results remain after viewing, and removal is scoped to the execution that was removed', () => {
  const first = session('first', 'p1', turn('a', 'completed', '2026-12-01T00:00:00Z'));
  const second = session('second', 'p1', turn('b', 'waiting_approval', '2026-12-01T01:00:00Z'));
  const other = session('other', 'p2', turn('c', 'failed', '2026-12-01T00:30:00Z'));
  const draft = session('draft', 'p2', null);
  const sessions = [first, second, other, draft];
  const rows = (preferences = {}) => conversationExecutionRows({ sessions, projects, preferences });
  assert.deepEqual(rows().map(row => [row.sessionId, ...states(row)]), [
    ['second', 'approval'], ['other', 'failed'], ['first', 'unread'],
  ]);
  const last = rows().at(-1);
  const completeKey = last.resultKeys[0].key;
  assert.deepEqual(states(rows({ [last.rowKey]: { viewed: { chat: completeKey } } }).at(-1)), ['completed']);
  const removed = { [last.rowKey]: { removed: { chat: completeKey } } };
  assert.equal(rows(removed).some(row => row.sessionId === 'first'), false);
  first.chat_turn = turn('d', 'running', '2026-12-01T02:00:00Z', first.chat_turn.first_started_at);
  assert.equal(rows().at(-1).sessionId, 'first', 'another turn does not reorder an existing entry');
  assert.equal(rows(removed)[0].sessionId, 'first', 'a new execution reenters at the top');
  first.chat_turn.status = 'completed';
  assert.deepEqual(states(rows(removed)[0]), ['unread']);
});

test('Auto merges into the original session and separates approval, recovery, and actual task acceptance', () => {
  const local = session('local', 'p1', turn('chat', 'waiting_approval', '2026-12-01T02:00:00Z'), { remote_project_id: '11', task_id: 'same' });
  const different = session('other', 'p2', null, { remote_project_id: '12', task_id: 'same' });
  const auto = { session_id: 'local', run_id: 'run', execution_id: 'exec', local_project_id: 'p1', project_id: '11', task_id: 'same', started_at: '2026-12-01T01:00:00Z', phase: 'running' };
  const runtime = { active_executions: [auto], recent_completions: [], recovery_items: [] };
  const decisions = [{ project_id: '11', task_id: 'same' }];
  const rows = () => conversationExecutionRows({ projects, sessions: [local, different], runtime, decisions });
  assert.deepEqual(rows().map(row => [row.sessionId, ...states(row)]), [['local', 'approval', 'running', 'decision']]);
  auto.phase = 'awaiting_human';
  runtime.recovery_items.push({ project_id: '11', task_id: 'same', run_id: 'old' });
  assert.deepEqual(states(rows()[0]), ['approval', 'decision']);
  runtime.recovery_items[0].run_id = 'run';
  assert.deepEqual(states(rows()[0]), ['approval', 'recovery', 'decision']);
  runtime.active_executions.length = 0;
  const completion = { ...auto, task_state: 'completed', completed_at: '2026-12-01T03:00:00Z' };
  runtime.recent_completions.push(completion);
  let [row] = rows();
  assert.deepEqual(states(row), ['approval', 'unread', 'acceptance', 'decision']);
  assert.equal(row.needsAction, true);
  const autoKey = row.resultKeys[0].key;
  const preferences = { [row.rowKey]: { viewed: { auto: autoKey } } };
  const viewed = () => conversationExecutionRows({ projects, sessions: [local, different], runtime, preferences })[0];
  assert.deepEqual(states(viewed()), ['approval', 'acceptance']);
  completion.task_state = 'accepted';
  local.chat_turn = null;
  row = viewed();
  assert.deepEqual(states(row), ['completed']);
  assert.equal(row.needsAction, false);
});

test('active Auto fallback requires the same project and workspace, and never borrows a feedback session', () => {
  const sessions = [
    session('correct', 'p1', null, { remote_project_id: '11', task_id: 'task' }),
    session('wrong-workspace', 'p2', null, { remote_project_id: '11', task_id: 'task' }),
    session('wrong-project', 'p1', null, { remote_project_id: '12', task_id: 'task' }),
    session('source-bound', 'p1', null, { remote_project_id: '11', task_id: 'task', source_session_id: 'source' }),
  ];
  const runtime = { active_executions: [{ execution_id: 'exec', phase: 'running', local_project_id: 'p1', project_id: '11', task_id: 'task' }] };
  const rows = () => conversationExecutionRows({ sessions, projects, runtime });
  assert.deepEqual(rows().map(row => row.sessionId), ['correct']);
  sessions.push(session('ambiguous', 'p1', null, { remote_project_id: '11', task_id: 'task' }));
  assert.deepEqual(rows(), []);
  sessions.pop();
  runtime.active_executions[0].execution_kind = 'acceptance_feedback';
  assert.deepEqual(rows(), []);
});

test('product counters merge Auto and its session, retain other projects and reset on account change', () => {
  const workspaces = [{ id: 'a', local_project_id: 'p1' }, { id: 'b', local_project_id: 'p2' }];
  const sessions = [
    session('one', 'p1', { status: 'running' }, { task_id: '7' }),
    session('two', 'p1', { status: 'completed' }),
    session('three', 'p2', { status: 'waiting_approval' }, { task_id: '7' })
  ];
  const runtime = {
    active_executions: [
      { project_id: 'a', task_id: '7', session_id: 'one', phase: 'running' },
      { project_id: 'b', task_id: '7', phase: 'running' },
      { project_id: 'b', task_id: '8', phase: 'awaiting_human' }
    ],
    recent_completions: [{ project_id: 'a', task_id: '7', task_state: 'accepted' }]
  };
  const counts = productExecutionCounts({ sessions, runtime, workspaces });
  assert.deepEqual(counts.get('a'), { waiting: 0, running: 1, completed: 1 });
  assert.deepEqual(counts.get('b'), { waiting: 2, running: 0, completed: 0 });
  const decisions = [{ project_id: 'a', task_id: '7' }];
  assert.deepEqual(productExecutionCounts({ sessions, runtime, workspaces, decisions }).get('a'),
    { waiting: 1, running: 0, completed: 1 });
  assert.equal(productExecutionCounts({ workspaces }).size, 0);
});

test('rail merges repeated task actions but retains other projects and independent approvals', () => {
  const issue = {project_id:'11', task_id:'5'};
  const runtime = {attention_items:[issue], recovery_items:[issue, {...issue, project_id:'12'}]};
  const sessions = [
    session('linked', 'p1', turn('a','waiting_approval','2026-12-01'), {remote_project_id:'11', task_id:'5'}),
    session('independent', 'p1', turn('b','failed','2026-12-02')),
    session('read-later', 'p2', turn('c','completed','2026-12-03'))
  ];
  assert.equal(pendingActionCount(conversationExecutionRows({sessions,projects,runtime}),runtime),3);
});
