const id = value => String(value ?? '');
const taskKey = (project, task) => project && task ? JSON.stringify([id(project), id(task)]) : '';

const status = {
  stopped: { label: '停止', description: '停止' },
  running: { label: '执行', description: '执行中' },
  queued: { label: 'Auto 排队', description: 'Auto 在排队' },
  approval: { label: '待审批', description: '等待执行审批' },
  external: { label: '等外部', description: 'Auto 等待外部条件' },
  failed: { label: '失败', description: '执行失败' },
  recovery: { label: '需恢复', description: 'Auto 需要恢复' },
  decision: { label: '待决策', description: 'Auto 有待决策项' },
  reply: { label: '新回复', description: '有新的协作回复' },
};

export function chatSessionStatuses(sessions, { runtime, decisions = [], consultations = [] } = {}) {
  const executions = new Map();
  for (const execution of runtime?.active_executions || []) {
    const key = execution.session_id
      ? id(execution.session_id)
      : execution.execution_kind !== 'acceptance_feedback' && taskKey(execution.project_id, execution.task_id);
    if (key) executions.set(key, execution);
  }
  const queue = new Map((runtime?.queue || [])
    .filter(item => item.eligible !== false && (runtime.enabled || item.requested))
    .map(item => [taskKey(item.project_id, item.id), item]));
  const pendingDecisions = new Set(decisions.map(item => taskKey(item.project_id, item.task_id)));
  const unreadSessions = new Set();
  const unreadTasks = new Set();
  for (const request of consultations) {
    if (!request.unread) continue;
    if (request.local_session_id) unreadSessions.add(id(request.local_session_id));
    else if (request.related_task_available) unreadTasks.add(taskKey(request.project_id, request.related_task_id));
  }

  return new Map(sessions.map(session => {
    const task = session.source_session_id ? '' : taskKey(session.remote_project_id, session.task_id);
    const taskExecution = executions.get(task);
    const execution = executions.get(id(session.id)) ||
      (taskExecution && (!taskExecution.local_project_id || id(taskExecution.local_project_id) === id(session.project_id)) ? taskExecution : null);
    const queued = queue.get(task);
    const phase = execution?.phase;
    let base = 'stopped';
    if (session.status === 'waiting_approval') base = 'approval';
    else if (['starting', 'running', 'interrupting'].includes(session.status)) base = 'running';
    else if (phase === 'waiting_external' || phase === 'external_wait') base = 'external';
    else if (phase === 'recovery') base = 'recovery';
    else if (execution && !['awaiting_human', 'cli_handoff', 'stopped', 'cancelled'].includes(phase)) base = 'running';
    else if (!execution && queued && (!queued.local_project_id || id(queued.local_project_id) === id(session.project_id))) base = 'queued';
    else if (session.status === 'failed') base = 'failed';

    const states = [base];
    if (phase === 'awaiting_human' || (task && pendingDecisions.has(task))) states.push('decision');
    if (unreadSessions.has(id(session.id)) || (task && unreadTasks.has(task))) states.push('reply');
    return [id(session.id), states.map(key => ({ key, ...status[key] }))];
  }));
}

export function createChatSessionDecisionStatus({ api, getScope, onChange }) {
  let key = '';
  let generation = 0;
  let records = [];

  function sync(refresh = false) {
    const scope = getScope();
    const nextKey = scope?.key || '';
    const changed = nextKey !== key;
    if (changed) {
      key = nextKey;
      records = [];
      generation++;
    }
    if (!key || (!changed && !refresh)) return;
    const request = ++generation;
    return api.automationDecisionReviews(scope.projectIds).then(next => {
      if (request !== generation || getScope()?.key !== scope.key) return;
      records = next;
      onChange();
    }).catch(() => { /* Retain the last confirmed snapshot for this scope. */ });
  }

  return { sync, records: () => getScope()?.key === key ? records : [] };
}
