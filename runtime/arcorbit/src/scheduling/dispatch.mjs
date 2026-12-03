import { scheduledRequestId } from './result.mjs';
import { scheduledTaskContent } from './service.mjs';

const MAX_ATTEMPTS = 4;
const RETRY_MS = 30_000;
const BUSY_CHAT = new Set(['starting', 'running', 'waiting_approval', 'interrupting']);

export function createScheduledTaskDispatcher({
  service, authorize, workspaceBusy, createTask, openTask, sendScheduled, readTurn, completeTask,
  startAuto, observeAuto, stopTurn, clock = Date.now
}) {
  let active;

  const destinationFor = (scope, run) => ({
    accountScope: scope, projectId: run.definition.project_id, workspaceId: run.definition.workspace_id,
    taskId: run.task_id, runId: run.id, sessionId: run.session_id, planRevision: run.plan_revision,
    allowAuto: run.definition.allow_auto, taskContent: scheduledTaskContent(run.definition)
  });

  async function dispatch(scope, initialRun) {
    let run = initialRun;
    const definition = run.definition;
    const destination = {
      accountScope: scope, projectId: definition.project_id, workspaceId: definition.workspace_id
    };
    const assertBinding = async () => {
      if (!await authorize(destination)) throw new Error('账号、项目或本机工作区绑定已失效。');
    };
    const update = async patch => { run = await service.updateDispatch(scope, run, patch); };

    try {
      await assertBinding();
      if (await workspaceBusy(destination.workspaceId, run.session_id)) return;
      const text = scheduledTaskContent(definition);
      if (!run.task_id) {
        const task = await createTask({ project_id: destination.projectId, content: text, request_id: run.id }, scope);
        if (!task?.id || String(task.project_id) !== destination.projectId) throw new Error('未收到当前项目的待办创建回执。');
        await update({ task_id: String(task.id) });
      }
      await assertBinding();
      if (!run.session_id) {
        const chat = await openTask({
          project_id: destination.workspaceId, remote_project_id: destination.projectId, task_id: run.task_id
        }, scope);
        if (!chat?.session_id) throw new Error('未收到待办 Chat 关联回执。');
        await update({ session_id: chat.session_id });
      }
      await assertBinding();
      if (await workspaceBusy(destination.workspaceId, run.session_id)) return;
      const requestId = scheduledRequestId(run.id);
      const receipt = await readTurn?.({ ...destinationFor(scope, run), requestId });
      if (receipt?.accepted) {
        await update({ status: 'dispatched', reason: '', initial_request_id: requestId, retry_at: null });
        return;
      }
      const chat = await sendScheduled({
        ...destinationFor(scope, run), text
      });
      if (chat?.selected_session_id !== run.session_id ||
          !chat.messages?.some(message => message.role === 'system' && message.client_request_id === requestId)) {
        throw new Error('尚未确认首轮消息的持久投递回执。');
      }
      const session = chat.sessions?.find(item => item.id === run.session_id);
      const status = session?.status;
      await update({
        status: status === 'failed' ? 'blocked' : status === 'interrupted' ? 'interrupted' : 'dispatched',
        reason: ['failed', 'interrupted'].includes(status) ? session.error || '定时会话尚未收束。' : '',
        initial_request_id: requestId,
        retry_at: null
      });
    } catch (error) {
      const attempts = (run.dispatch_attempts ?? 0) + 1;
      await update({
        status: attempts >= MAX_ATTEMPTS ? 'blocked' : 'queued',
        dispatch_attempts: attempts,
        retry_at: clock() + RETRY_MS * attempts,
        reason: error.message || '定时派发未确认。'
      });
    }
  }

  async function reconcileRun(scope, run) {
    const destination = destinationFor(scope, run);
    const requestId = run.turn_request_id || run.initial_request_id || scheduledRequestId(run.id);
    const update = patch => service.updateRun(scope, run, patch);
    if (!await authorize(destination)) {
      const reason = '账号、项目或本机工作区绑定已失效，等待恢复。';
      if (run.reason !== reason) await update({ reason });
      return;
    }
    if (run.status === 'auto_running') {
      const observed = await observeAuto(destination, run.auto_execution_id);
      if (observed) await update(observed);
      return;
    }
    if (run.status === 'auto_pending') {
      if (await workspaceBusy(destination.workspaceId, run.session_id)) return;
      const observed = await observeAuto(destination);
      if (observed) { await update(observed); return; }
      const turn = await readTurn({ ...destination, requestId });
      if (turn.busy) return;
      if (turn.userTookOver) { await update({ status: 'waiting', reason: '用户已接手原 Chat，等待明确继续。' }); return; }
      if (turn.status !== 'completed' || turn.result?.outcome !== 'auto' || !destination.allowAuto) {
        throw new Error('未确认本次计划和 Chat 的 Auto 交接授权。');
      }
      await startAuto(destination);
      await update({ status: 'auto_running', retry_at: null, recovery_attempts: 0, reason: '' });
      return;
    }
    const turn = await readTurn({ ...destination, requestId });
    if (turn.busy) return;
    if (run.status === 'completion_pending') {
      if (turn.status !== 'completed' || turn.result?.outcome !== 'completed' || !turn.result.evidence?.length) {
        throw new Error('原回合的完成证据未确认。');
      }
      const confirmed = await completeTask({ ...destination, readOnly: turn.userTookOver });
      const patch = confirmed === false
        ? { status: 'waiting', reason: '用户已接手原 Chat，等待明确继续。' }
        : { status: 'completed', completed_at: clock(), retry_at: null, reason: '' };
      await update(patch);
      return;
    }
    if (turn.userTookOver && run.status !== 'resume_pending') {
      await update({ status: 'waiting', reason: '用户已接手原 Chat，等待明确继续。' });
      return;
    }
    if (['followup_pending', 'resume_pending'].includes(run.status)) {
      if (!turn.accepted) {
        if (await workspaceBusy(destination.workspaceId, run.session_id)) return;
        if (run.status === 'followup_pending') {
          const previous = await readTurn({ ...destination, requestId: run.previous_request_id });
          if (previous.userTookOver) {
            await update({ status: 'waiting', reason: '用户已接手原 Chat，等待明确继续。' });
            return;
          }
        }
        await sendScheduled({
          ...destination, step: run.turn_step, text: run.turn_text,
          previousRequestId: run.status === 'followup_pending' ? run.previous_request_id : ''
        });
        return;
      }
      // Process the durable turn receipt directly, including recovery after a lost send response.
    } else if (!turn.accepted) {
      await update({ status: 'blocked', reason: '无法对账本次定时 Chat 消息。' });
      return;
    }

    if (turn.status !== 'completed') {
      await update({ status: turn.status === 'failed' ? 'blocked' : 'interrupted', reason: '本轮未成功收束，等待明确继续。' });
      return;
    }
    const result = turn.result;
    const resultPatch = result ? { result: { ...result, request_id: requestId, plan_revision: run.plan_revision } } : {};
    if (result?.outcome === 'completed' && result.evidence?.length) {
      await update({ ...resultPatch, status: 'completion_pending', recovery_attempts: 0, retry_at: null, reason: '' });
    } else if (result?.outcome === 'auto') {
      if (!destination.allowAuto) throw new Error('本次计划版本未授权 Auto。');
      await update({ ...resultPatch, status: 'auto_pending', recovery_attempts: 0, retry_at: null, reason: '' });
    } else if (['waiting', 'blocked'].includes(result?.outcome)) {
      await update({ ...resultPatch, status: result.outcome, reason: result.next_step || result.summary });
    } else if (result?.outcome === 'continue' && (run.continuations ?? 0) < 1) {
      await update({
        ...resultPatch, ...followup(run, 'continue', 1, `按原计划继续这一步：${result.next_step}`, requestId),
        continuations: 1
      });
    } else if (!result && (run.verifications ?? 0) < 1) {
      await update({
        ...followup(run, 'verify', 1, '仅核验既有产物与完成条件，提交结构化结论。先对账已有写入，避免重复执行副作用。', requestId),
        verifications: 1
      });
    } else {
      await update({ ...resultPatch, status: 'blocked', reason: result ? '已用完自动续轮次数。' : '核验后仍缺少有效结论。' });
    }
  }

  function followup(run, kind, sequence, instruction, requestId) {
    const step = `${kind}:${sequence}`;
    return {
      status: kind === 'resume' ? 'resume_pending' : 'followup_pending',
      turn_step: step, turn_request_id: scheduledRequestId(run.id, step), previous_request_id: requestId,
      turn_text: `${instruction}\n\n${scheduledTaskContent(run.definition)}`,
      reason: '', retry_at: null, recovery_attempts: 0
    };
  }

  async function reconcile(scope) {
    await service.collectDue(scope);
    const { runs } = await service.snapshot(scope);
    for (const run of runs) {
      if (run.retry_at > clock()) continue;
      if (run.status === 'queued') await dispatch(scope, run);
      else if (readTurn && ['dispatched', 'followup_pending', 'resume_pending', 'completion_pending', 'auto_pending', 'auto_running'].includes(run.status)) {
        try {
          await reconcileRun(scope, run);
        } catch (error) {
          const attempts = (run.recovery_attempts ?? 0) + 1;
          await service.updateRun(scope, run, {
            recovery_attempts: attempts,
            reason: error.message || '未确认定时运行状态。',
            retry_at: clock() + RETRY_MS * attempts,
            ...(attempts >= MAX_ATTEMPTS ? { status: 'blocked', recovery_status: run.status } : {})
          });
        }
      }
    }
  }

  function serialize(operation) {
    const pending = (active || Promise.resolve()).catch(() => {}).then(operation);
    active = pending;
    return pending.finally(() => { if (active === pending) active = null; });
  }

  return {
    reconcile: scope => serialize(() => reconcile(scope)),
    control: (scope, runId, operation) => serialize(async () => {
      const run = (await service.snapshot(scope)).runs.find(item => item.id === runId);
      if (!run || !await authorize(destinationFor(scope, run))) throw new Error('定时运行不存在或不可访问。');
      if (operation === 'stop' && ['dispatched', 'followup_pending', 'resume_pending', 'waiting'].includes(run.status)) {
        await service.updateRun(scope, run, { status: 'interrupted', reason: '已停止，等待明确继续。' });
        await stopTurn({ ...destinationFor(scope, run), requestId: run.turn_request_id || run.initial_request_id });
      } else if (operation === 'resume' && ['waiting', 'blocked', 'interrupted'].includes(run.status)) {
        if (run.recovery_status === 'completion_pending' || run.recovery_status === 'auto_pending' || run.recovery_status === 'auto_running') {
          await service.updateRun(scope, run, { status: run.recovery_status, recovery_status: null, recovery_attempts: 0, retry_at: null, reason: '' });
        } else if (!run.session_id) {
          await service.updateRun(scope, run, { status: 'queued', dispatch_attempts: 0, retry_at: null, reason: '' });
        } else {
          const sequence = (run.resumes ?? 0) + 1;
          await service.updateRun(scope, run, {
            ...followup(run, 'resume', sequence, '用户已明确继续。先核对原会话和既有回执，再补齐剩余要求。', run.turn_request_id || run.initial_request_id),
            resumes: sequence
          });
        }
      } else throw new Error('当前运行状态不支持该操作。');
      return service.snapshot(scope);
    })
  };
}

export function scheduledWorkspaceBusy(store, workspaceId, currentSessionId) {
  const active = store.automation?.active_executions?.[workspaceId];
  return Boolean(active || (store.sessions?.[workspaceId] || [])
    .some(session => session.id !== currentSessionId && BUSY_CHAT.has(session.status)));
}
