const taskKey = (project, task) => project && task ? JSON.stringify([String(project), String(task)]) : '';
const workspaceTaskKey = (workspace, project, task) => workspace && project && task
  ? JSON.stringify([String(workspace), String(project), String(task)]) : '';
const activeTurns = new Set(['starting', 'running', 'interrupting']);
const labels = {
  running: '执行中',
  approval: '待审批',
  decision: '待决策',
  recovery: '需恢复',
  external: '等待外部条件',
  failed: '失败 · 待处理',
  acceptance: '待验收',
  completed: '已完成',
  unread: '已完成 · 待查看',
  stopped: '已停止',
};
const needsAction = new Set(['approval', 'decision', 'recovery', 'failed', 'acceptance', 'external']);

function indexed(items, keyFor) {
  const index = new Map();
  for (const item of items) {
    const key = keyFor(item);
    if (!key) continue;
    if (!index.has(key)) index.set(key, []);
    index.get(key).push(item);
  }
  return index;
}

function autoStarted(item) {
  return item.started_at || item.claimed_at || item.stopped_at || item.completed_at || item.updated_at || '';
}

function compareAuto(left, right) {
  return Number(right.active) - Number(left.active)
    || autoStarted(right.item).localeCompare(autoStarted(left.item))
    || Number(right.completed) - Number(left.completed);
}

function autoState({ item, active, completed }, { attention, recovery }) {
  const phase = item.phase || item.status;
  if (active) {
    if (phase === 'waiting_external' || phase === 'external_wait' || item.intervention_kind === 'external_dependency') return 'external';
    if (phase === 'recovery' || recovery) return 'recovery';
    if (phase === 'failed') return 'failed';
    if (phase === 'awaiting_human' || attention) return 'decision';
    if (['stopped', 'cancelled', 'cli_handoff'].includes(phase)) return 'stopped';
    return 'running';
  }
  if (completed || phase === 'completed' || phase === 'resolved') {
    return item.task_state === 'completed' ? 'acceptance' : 'completed';
  }
  if (phase === 'failed' || phase === 'blocked') return 'failed';
  if (phase === 'recovery') return 'recovery';
  return 'stopped';
}

function chatState(status) {
  if (activeTurns.has(status)) return 'running';
  if (status === 'waiting_approval') return 'approval';
  if (status === 'failed') return 'failed';
  if (status === 'completed') return 'completed';
  return 'stopped';
}

function matchingIssue(items, runId) {
  return items?.some(item => !item.run_id || item.run_id === runId);
}

export function conversationExecutionRows({ sessions = [], projects = [], runtime = {}, decisions = [], preferences = {} } = {}) {
  const names = new Map(projects.map(project => [String(project.id), project.name]));
  const autos = [
    ...(runtime.active_executions || []).map(item => ({ item, active: true, completed: false })),
    ...(runtime.recent_completions || []).map(item => ({ item, active: false, completed: true })),
    ...(runtime.stopped_executions || []).map(item => ({ item, active: false, completed: false })),
    ...(runtime.execution_history || [])
      .filter(item => item.execution_kind === 'acceptance_feedback' && !item.active && item.status === 'resolved')
      .map(item => ({ item, active: false, completed: true })),
  ];
  const bySession = indexed(autos, ({ item }) => item.session_id && String(item.session_id));
  const byTask = indexed(autos, ({ item }) => !item.session_id && !item.feedback_id && item.execution_kind !== 'acceptance_feedback'
    && workspaceTaskKey(item.local_project_id, item.project_id, item.task_id));
  const taskForSession = session => !session.source_session_id && workspaceTaskKey(session.project_id, session.remote_project_id, session.task_id);
  const sessionsByTask = indexed(sessions, taskForSession);
  const issueKey = item => !item.feedback_id && taskKey(item.project_id, item.task_id);
  const attentionByTask = indexed(runtime.attention_items || [], issueKey);
  const recoveryByTask = indexed(runtime.recovery_items || [], issueKey);
  const decisionsByTask = indexed(decisions, issueKey);
  const rows = [];

  for (const session of sessions) {
    const projectId = String(session.project_id);
    if (!names.has(projectId)) continue;
    const task = taskForSession(session);
    const taskRuns = sessionsByTask.get(task)?.length === 1 ? byTask.get(task) : [];
    const autoRuns = [...(bySession.get(session.id) || []), ...(taskRuns || [])]
      .filter(({ item }) => !item.local_project_id || String(item.local_project_id) === projectId);
    const latestAuto = autoRuns.sort(compareAuto)[0];
    const turns = [];
    if (session.chat_turn) {
      const turn = session.chat_turn;
      turns.push({ source: 'chat', key: JSON.stringify(['chat', turn.id || turn.started_at]), startedAt: turn.started_at,
        firstStartedAt: turn.first_started_at || turn.started_at, state: chatState(turn.status) });
    }
    if (latestAuto) {
      const { item } = latestAuto;
      const startedAt = autoStarted(item);
      const identity = item.execution_id || item.run_id || item.history_id || startedAt;
      const itemTask = item.feedback_id ? '' : taskKey(item.project_id, item.task_id);
      const pendingDecision = decisionsByTask.has(itemTask);
      turns.push({ source: 'auto', key: JSON.stringify(['auto', identity]), startedAt,
        firstStartedAt: autoRuns.map(({ item }) => autoStarted(item)).filter(Boolean).sort()[0] || startedAt,
        pendingDecision,
        state: autoState(latestAuto, {
          attention: matchingIssue(attentionByTask.get(itemTask), item.run_id),
          recovery: matchingIssue(recoveryByTask.get(itemTask), item.run_id),
        }) });
    }
    if (!turns.length) continue;

    const rowKey = JSON.stringify([projectId, session.id]);
    const preference = preferences[rowKey] || {};
    const visibleTurns = turns.filter(turn => preference.removed?.[turn.source] !== turn.key);
    if (!visibleTurns.length) continue;
    const firstDate = turn => preference.removed ? turn.startedAt : turn.firstStartedAt;
    const enteredAt = visibleTurns.map(firstDate).filter(Boolean).sort()[0] || '';
    const statuses = new Set();
    const resultKeys = [];
    for (const turn of visibleTurns) {
      if (turn.state === 'completed' || turn.state === 'acceptance') {
        if (preference.viewed?.[turn.source] !== turn.key) {
          resultKeys.push({ source: turn.source, key: turn.key });
          statuses.add('unread');
        } else if (turn.state === 'completed') statuses.add('completed');
      }
      if (turn.state !== 'completed') statuses.add(turn.state);
      if (turn.pendingDecision) statuses.add('decision');
    }
    rows.push({
      taskKey: latestAuto?.item.feedback_id ? '' :
        taskKey(latestAuto?.item.project_id, latestAuto?.item.task_id) || taskKey(session.remote_project_id, session.task_id),
      rowKey, sessionId: session.id, title: session.title, projectId, project: names.get(projectId),
      enteredAt, turns, resultKeys,
      statuses: [...statuses].map(key => ({ key, label: labels[key] })),
      needsAction: [...statuses].some(key => needsAction.has(key)),
    });
  }
  return rows.sort((left, right) => right.enteredAt.localeCompare(left.enteredAt) || left.rowKey.localeCompare(right.rowKey));
}

// Count a task once across the overview and linked conversation. Keep
// unlinked actions separate, even when different projects reuse a task id.
export function pendingActionCount(rows, runtime) {
  const tasks = new Set();
  let unlinked = 0;
  for (const item of [...(runtime.attention_items || []), ...(runtime.recovery_items || [])]) {
    const key = !item.feedback_id && taskKey(item.project_id, item.task_id);
    if (key) tasks.add(key);
    else unlinked++;
  }
  for (const row of rows) {
    if (!row.needsAction) continue;
    if (row.taskKey) tasks.add(row.taskKey);
    else unlinked++;
  }
  return tasks.size + unlinked;
}

// The product counters include executions even when the global menu row was dismissed.
export function productExecutionCounts({ sessions = [], workspaces = [], runtime = {}, decisions = [] }) {
  const local = new Map(workspaces.filter(p => p.local_project_id).map(p => [String(p.local_project_id), String(p.id)]));
  const byProduct = new Map();
  const rank = { completed: 1, running: 2, waiting: 3 };
  function record(project, key, state) {
    if (!project || !key || !state) return;
    const id = String(project);
    if (!byProduct.has(id)) byProduct.set(id, new Map());
    const rows = byProduct.get(id);
    if ((rank[rows.get(key)] || 0) < rank[state]) rows.set(key, state);
  }
  const task = id => id && 'task:' + id;
  const sessionKey = new Map();
  for (const session of sessions) {
    const project = session.remote_project_id || local.get(String(session.project_id));
    if (!project) continue;
    const key = (!session.source_session_id && task(session.task_id)) || 'session:' + session.id;
    sessionKey.set(JSON.stringify([String(project), String(session.id)]), key);
    const state = chatState(session.chat_turn?.status || session.status);
    record(project, key, state === 'approval' ? 'waiting' : rank[state] && state);
  }
  for (const [items, active] of [[runtime.recent_completions, false], [runtime.active_executions, true]]) {
    for (const item of items || []) {
      const project = item.project_id || local.get(String(item.local_project_id));
      const key = (item.session_id && sessionKey.get(JSON.stringify([String(project), String(item.session_id)])))
        || (!item.feedback_id && item.execution_kind !== 'acceptance_feedback' && task(item.task_id))
        || (item.session_id && 'session:' + item.session_id) || item.execution_id || item.run_id;
      const state = autoState({ item, active, completed: !active }, {});
      record(project, key, needsAction.has(state) ? 'waiting' : rank[state] && state);
    }
  }
  for (const item of [...decisions, ...(runtime.attention_items || []), ...(runtime.recovery_items || [])]) {
    record(item.project_id, task(item.task_id), 'waiting');
  }
  const counts = new Map();
  for (const [id, rows] of byProduct) {
    const count = { waiting: 0, running: 0, completed: 0 };
    for (const state of rows.values()) count[state]++;
    counts.set(id, count);
  }
  return counts;
}
