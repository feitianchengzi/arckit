import {projectExecutorId} from './project-executor.mjs';
import {briefReadiness,briefSnapshot,briefChanged} from './workbench/brief-policy.mjs';
import { resolveAutoCapability } from './auto/capability.mjs';
import { taskTurnOwner } from './workbench/task-turn-lock.mjs';
import { buildExecutionHistory } from './automation/execution-history.mjs';
import { automationDeliveryPolicy } from './automation/delivery-policy.mjs';
import { selectTaskCloseoutResult } from './task-closeout-contract.mjs';
export { selectTaskCloseoutResult } from './task-closeout-contract.mjs';
import { checkpointFromRun, isExecutionCheckpoint } from './automation/execution-checkpoint.mjs';
import { executionOutcome, executionHandoff } from './automation/execution-outcome.mjs';
import { createWorkshopDraftAdapter } from './workshop-draft-adapter.mjs';
import { EventEmitter } from "node:events";
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { validateSceneSkillBinding } from "./scene-skill-manager.mjs";
import { selectEffectiveLoopHandoff } from "./kernel/effective-handoff.mjs";
import { buildCodexCliHandoffPrompt, createInteractiveCodexCliLauncher } from "./interactive-cli-launcher.mjs";
import { taskDisplayTitle } from "./task-display-title.mjs";
import { snapshotFromStore } from "./work-sync-coordinator.mjs";

const STATE_LABELS = Object.freeze({
  pending_review: "待评审",
  pending: "待处理",
  in_progress: "进行中",
  completed: "已完成",
  accepted: "已验收",
  cancelled: "已取消",
  blocked: "已阻塞"
});
const CASE_ID_PATTERN = /^CASE-\d{8}-\d{3}$/;
const AUTHORITATIVE_CASE_BINDING_SOURCE = "runtime_ledger";
const TASK_STATES = Object.freeze(["pending_review", "pending", "in_progress", "completed", "accepted", "cancelled", "blocked"]);

export function createAutomationCoordinator(options) {
  const { runManager, now = () => new Date().toISOString() } = options;
  const sharedWorkSync = options.workSync || createStoreBackedTaskStateBoundary(runManager);
  const emitter = new EventEmitter();
  const laneCoordinators = new Map();
  let overviewCoordinator = null;
  let syncPromise = null;
  let dispatchPromise = null;
  let readinessRecoveryPromise = null;
  let disposed = false;
  let managementQueue = Promise.resolve();
  let managementPending = 0;
  const unsubscribeRunManager = runManager.onEvent((event) => {
    ensureKnownLanes()
      .then(() => Promise.all([...laneCoordinators.values()].map((coordinator) => coordinator.handleRunEvent(event))))
      .catch((error) => emit("automation.error", { reason: "run-event", message: error.message }));
  });

  function emit(type, payload = {}) {
    emitter.emit("event", { type, at: now(), ...payload });
  }

  function ensureOverview() {
    if (overviewCoordinator) return overviewCoordinator;
    overviewCoordinator = createLaneAutomationCoordinator({
      ...options,
      workspaceKey: "*",
      workSync: createLaneTaskStateBoundary(sharedWorkSync, runManager, "*"),
      runManager: createLaneRunManager(runManager, "*", { subscribe: false })
    });
    return overviewCoordinator;
  }

  function ensureLane(workspaceKey) {
    const key = String(workspaceKey || "").trim();
    if (!key || key === "*") return null;
    if (laneCoordinators.has(key)) return laneCoordinators.get(key);
    const coordinator = createLaneAutomationCoordinator({
      ...options,
      workspaceKey: key,
      workSync: createLaneTaskStateBoundary(sharedWorkSync, runManager, key),
      runManager: createLaneRunManager(runManager, key, { subscribe: false })
    });
    coordinator.onEvent((event) => {
      emit(event.type, { ...event, workspace_key: key });
      if (event.type === "automation.changed") scheduleDispatch("lane-changed");
    });
    laneCoordinators.set(key, coordinator);
    return coordinator;
  }

  async function ensureKnownLanes(store = null) {
    store ||= await readAutomationStore(runManager);
    const automation = ensureExecutionCollections(store.automation || {});
    const keys = new Set([
      ...Object.keys(automation.active_executions),
      ...Object.values(automation.project_bindings || {}).map(String).filter(Boolean),
      ...(automation.acceptance_feedback_items || []).map((item) => String(item.local_project_id || "")).filter(Boolean)
    ]);
    for (const key of keys) ensureLane(key);
    return { store, automation, keys: [...keys] };
  }

  async function captureQueryContext(providedView = null) {
    const stateView = providedView || (typeof runManager.captureDesktopStateView === "function"
      ? await runManager.captureDesktopStateView()
      : {
          schema_version: "desktop-state-view/v1",
          revision: 0,
          state: await readAutomationStore(runManager)
        });
    const projectedStore = sharedWorkSync.attachLocalProjection({
      ...stateView.state,
      automation: {
        ...(stateView.state.automation || {}),
        active_executions: { ...(stateView.state.automation?.active_executions || {}) }
      }
    });
    const [localProjects, runs] = await Promise.all([
      typeof runManager.listProjectsFromStateView === "function"
        ? runManager.listProjectsFromStateView(stateView)
        : runManager.listProjects(),
      typeof runManager.listRunSummariesFromStateView === "function"
        ? runManager.listRunSummariesFromStateView(stateView, {})
        : listRunSummaries(runManager)
    ]);
    return { stateView, store: projectedStore, localProjects, runs };
  }

  async function getSnapshot(filter = {}, stateView = null) {
    return querySnapshot(value => value, filter, stateView);
  }

  async function querySnapshot(select, filter = {}, stateView = null) {
    return structuredClone(select(await buildSnapshot(filter, stateView)));
  }

  async function buildSnapshot(filter = {}, stateView = null) {
    const queryContext = await captureQueryContext(stateView);
    const { store } = await ensureKnownLanes(queryContext.store);
    const [base, laneSnapshots] = await Promise.all([
      ensureOverview().getSnapshot(filter, queryContext),
      laneCoordinators.size > 1
        ? Promise.all([...laneCoordinators.values()].map((coordinator) => coordinator.getSnapshot(filter, queryContext)))
        : Promise.resolve([])
    ]);
    const automation = ensureExecutionCollections(store.automation || {});
    const executionSnapshots = laneSnapshots.length > 0
      ? laneSnapshots
      : base.active_task ? [base] : [];
    const executions = executionSnapshots
      .filter((snapshot) => snapshot.active_task)
      .map((snapshot) => ({ ...snapshot.active_task, active_run: snapshot.active_run || null }))
      .sort((left, right) => String(left.started_at || left.claimed_at || "").localeCompare(String(right.started_at || right.claimed_at || "")));
    const selectedExecutionId = executions.some((item) => item.execution_id === automation.selected_execution_id)
      ? automation.selected_execution_id
      : executions[0]?.execution_id || "";
    const selected = executions.find((item) => item.execution_id === selectedExecutionId) || null;
    return {
      ...base,
      execution_history: buildExecutionHistory(automation),
      active_executions: executions,
      active_execution: selected,
      active_task: selected,
      active_run: selected?.active_run || null,
      selected_execution_id: selectedExecutionId,
      concurrency: {
        limit: automation.concurrency_limit || 3,
        active: executions.length,
        available: Math.max(0, (automation.concurrency_limit || 3) - executions.length)
      },
      health: deriveSupervisorHealth(base.health, automation, executions)
    };
  }

  async function sync({ dispatch = true, resumeRecoverable = false } = {}) {
    if (syncPromise) return syncPromise;
    syncPromise = (async () => {
      const reconcileOptions = { dispatch: false, reason: "automation-request" };
      if (sharedWorkSync.reconcileStatus) await sharedWorkSync.reconcileStatus(reconcileOptions);
      else await sharedWorkSync.reconcile(reconcileOptions);
      await ensureKnownLanes();
      await Promise.all([...laneCoordinators.values()].map((coordinator) => coordinator.sync({ dispatch: false, resumeRecoverable })));
      if (dispatch) await maybeStartNext();
      emit("automation.changed", { reason: "sync" });
      return getSnapshot();
    })();
    try {
      return await syncPromise;
    } finally {
      syncPromise = null;
    }
  }

  async function handleTaskProjectionChanged(input = {}) {
    await ensureKnownLanes();
    await Promise.all([...laneCoordinators.values()].map((coordinator) => coordinator.handleTaskProjectionChanged({
      ...input, dispatch: false, includeSnapshot: false
    })));
    if (input.dispatch !== false) await maybeStartNext();
    emit("automation.changed", { reason: input.reason || "local-task-state" });
    if (input.includeSnapshot !== false) return getSnapshot();
  }

  async function maybeStartNext() {
    if (managementPending) return null;
    if (dispatchPromise) return dispatchPromise;
    dispatchPromise = (async () => {
      await reconcileReadinessRecoveries();
      const { automation } = await ensureKnownLanes();
      const globalRecovery = (automation.recovery_items || []).some((item) => item.freeze_scope === "global");
      if ((!automation.enabled && !Object.keys(automation.requested_tasks || {}).length) || automation.queue_paused || globalRecovery) return null;
      const activeKeys = new Set(Object.keys(automation.active_executions));
      let available = Math.max(0, (automation.concurrency_limit || 3) - activeKeys.size);
      if (available === 0) return null;
      const candidates = [];
      for (const [key, coordinator] of laneCoordinators) {
        if (activeKeys.has(key)) continue;
        const snapshot = await coordinator.getSnapshot();
        const next = selectNextExecution(automation.enabled ? snapshot.todo_queue : snapshot.todo_queue.filter(task => automation.requested_tasks?.[task.id]), automation.enabled ? snapshot.acceptance_feedback_queue : []);
        if (next) candidates.push({ key, coordinator, next });
      }
      candidates.sort((left, right) => compareSupervisorCandidates(left.next, right.next) || left.key.localeCompare(right.key));
      const started = [];
      for (const candidate of candidates) {
        if (available <= 0) break;
        const run = await candidate.coordinator.maybeStartNext();
        if (run) {
          await updateAutomation(next => { if (run.task_id) delete next.requested_tasks?.[run.task_id]; });
          started.push(run);
          available -= 1;
        }
      }
      return started;
    })();
    try {
      return await dispatchPromise;
    } finally {
      dispatchPromise = null;
    }
  }

  function scheduleDispatch(reason) {
    if (disposed) return;
    setTimeout(() => maybeStartNext().catch((error) => emit("automation.error", { reason, message: error.message })), 0);
  }

  async function updateAutomation(mutator) {
    return runManager.updateDesktopStore((store) => {
      const automation = ensureExecutionCollections(store.automation || (store.automation = {}));
      mutator(automation, store);
      return store;
    });
  }

  async function reconcileReadinessRecoveries() {
    if (readinessRecoveryPromise) return readinessRecoveryPromise;
    readinessRecoveryPromise = (async () => {
      const store = await readAutomationStore(runManager);
      const automation = ensureExecutionCollections(store.automation || {});
      const recoveries = (automation.recovery_items || []).filter((item) => item.type === "readiness_failed");
      if (recoveries.length === 0) return false;

      const localProjects = new Map((store.projects || []).map((project) => [String(project.id), project]));
      const checks = new Map();
      for (const recovery of recoveries) {
        const workspaceKey = String(
          recovery.workspace_key
          || recovery.local_project_id
          || automation.project_bindings?.[String(recovery.project_id || "")]
          || ""
        );
        if (!workspaceKey || checks.has(workspaceKey)) continue;
        const projectPath = String(localProjects.get(workspaceKey)?.path || "");
        if (!projectPath) {
          checks.set(workspaceKey, {
            ready: false,
            error: Object.assign(new Error("The readiness recovery has no local workspace path."), {
              code: "PROJECT_PATH_MISSING",
              stage: "preflight"
            })
          });
          continue;
        }
        try {
          await (options.setupReadinessPreflight || (async () => ({ ready: true })))(projectPath);
          checks.set(workspaceKey, { ready: true, error: null });
        } catch (error) {
          checks.set(workspaceKey, { ready: false, error });
        }
      }

      let changed = false;
      await updateAutomation((next) => {
        const activeExecutions = Object.values(next.active_executions || {});
        next.recovery_items = (next.recovery_items || []).filter((recovery) => {
          if (recovery.type !== "readiness_failed") return true;
          const workspaceKey = String(
            recovery.workspace_key
            || recovery.local_project_id
            || next.project_bindings?.[String(recovery.project_id || "")]
            || ""
          );
          const check = checks.get(workspaceKey);
          if (!workspaceKey || !check) return true;

          const task = next.snapshot?.tasks?.find((item) => String(item.id) === String(recovery.task_id));
          const hasActiveExecution = activeExecutions.some((execution) => (
            String(execution.workspace_key || execution.local_project_id || "") === workspaceKey
            || String(execution.task_id || "") === String(recovery.task_id)
          ));
          if (check.ready && task?.state === "pending" && !hasActiveExecution) {
            changed = true;
            return false;
          }

          if (recovery.freeze_scope !== "lane"
            || String(recovery.workspace_key || "") !== workspaceKey
            || String(recovery.local_project_id || "") !== workspaceKey) {
            recovery.freeze_scope = "lane";
            recovery.workspace_key = workspaceKey;
            recovery.local_project_id = workspaceKey;
            changed = true;
          }
          if (!check.ready) {
            const causeCode = String(check.error?.code || "SETUP_NOT_READY");
            const causeStage = String(check.error?.stage || "preflight");
            if (recovery.cause_code !== causeCode || recovery.cause_stage !== causeStage) {
              recovery.cause_code = causeCode;
              recovery.cause_stage = causeStage;
              changed = true;
            }
          }
          return true;
        });
      });
      return changed;
    })();
    try {
      return await readinessRecoveryPromise;
    } finally {
      readinessRecoveryPromise = null;
    }
  }

  async function enqueueTask(taskId) {
    const projection = await sharedWorkSync.getSnapshot();
    const task = projection.tasks.find(item => String(item.id) === String(taskId));
    if(task?.state==='in_progress' && Object.values((await readAutomationStore(runManager)).automation.active_executions || {}).some(e=>String(e.task_id)===String(taskId)))return getSnapshot();
    if (!task || task.state !== 'pending' || String(task.executor_id) !== projectExecutorId(projection,task.project_id)) throw new Error('只有分配给自己的待处理事情可以 Auto。');
    const store = await readAutomationStore(runManager);
    if (!store.automation.project_bindings?.[task.project_id]) throw new Error('项目尚未绑定本地工作区。');
    await updateAutomation(automation => { automation.requested_tasks ||= {}; automation.requested_tasks[task.id] = String(task.project_id); });
    await sync();
    return getSnapshot();
  }

  async function dequeueTask(taskId) {
    await updateAutomation(automation => { delete automation.requested_tasks?.[taskId]; });
    return getSnapshot();
  }

  async function setEnabled(enabled) {
    await updateAutomation((automation) => {
      automation.enabled = Boolean(enabled);
      if (enabled) automation.queue_paused = false;
    });
    if (enabled) await sync();
    emit("automation.changed", { reason: enabled ? "enabled" : "disabled" });
    return getSnapshot();
  }

  async function setQueuePaused(paused) {
    await updateAutomation((automation) => { automation.queue_paused = Boolean(paused); });
    if (!paused) await maybeStartNext();
    emit("automation.changed", { reason: paused ? "queue-paused" : "queue-resumed" });
    return getSnapshot();
  }

  async function selectExecution(executionId) {
    const id = requiredId(executionId, "Execution");
    await updateAutomation((automation) => {
      if (!Object.values(automation.active_executions).some((item) => item.execution_id === id)) throw new Error(`Unknown active execution: ${id}`);
      automation.selected_execution_id = id;
    });
    emit("automation.changed", { reason: "execution-selected", executionId: id });
    return getSnapshot();
  }

  async function bindProject(remoteProjectId, localProjectId) {
    const remoteId = requiredId(remoteProjectId, "Remote project");
    const localId = String(localProjectId || "").trim();
    const localProjects = await runManager.listProjects();
    if (localId && !localProjects.some((project) => String(project.id) === localId)) throw new Error(`Unknown local project: ${localId}`);
    await updateAutomation((automation) => {
      if (localId) automation.project_bindings[remoteId] = localId;
      else delete automation.project_bindings[remoteId];
    });
    if (localId) ensureLane(localId);
    await maybeStartNext();
    emit("automation.changed", { reason: "project-binding", projectId: remoteId });
    return getSnapshot({ project_id: remoteId });
  }

  async function setProjectParticipation(remoteProjectId, participating) {
    const remoteId = requiredId(remoteProjectId, "Remote project");
    await updateAutomation((automation) => { automation.project_participation[remoteId] = Boolean(participating); });
    await maybeStartNext();
    emit("automation.changed", { reason: "project-participation", projectId: remoteId });
    return getSnapshot({ project_id: remoteId });
  }

  async function clearRemoteSession() {
    await updateAutomation((automation) => {
      automation.enabled = false;
      automation.requested_tasks = {};
      automation.queue_paused = false;
      for (const execution of Object.values(automation.active_executions)) {
        if (execution.execution_kind !== "acceptance_feedback") continue;
        const item = automation.acceptance_feedback_items.find((entry) => entry.feedback_id === execution.feedback_id);
        if (item) {
          item.status = "queued";
          item.progress = "Workshop 退出后保留，等待重新登录";
          item.ready_at ||= now();
          item.updated_at = now();
        }
      }
      automation.active_executions = {};
      automation.selected_execution_id = "";
      automation.attention_items = [];
      automation.recovery_items = [];
      if (Object.hasOwn(automation, "active_task")) automation.active_task = null;
    });
    emit("automation.changed", { reason: "remote-session-cleared" });
    return getSnapshot();
  }

  async function refreshProject(projectId, { dispatch = true } = {}) {
    const remoteId = requiredId(projectId, "Remote project");
    const options = { reason: "automation-request" };
    if (sharedWorkSync.refreshProjectState) await sharedWorkSync.refreshProjectState(remoteId, options);
    else await sharedWorkSync.refreshProject(remoteId, options);
    return handleTaskProjectionChanged({ reason: "project-refresh", projectId: remoteId, dispatch });
  }

  async function routeByExecution(method, executionId, ...args) {
    const { automation } = await ensureKnownLanes();
    const id = String(executionId || automation.selected_execution_id || "");
    const entry = Object.entries(automation.active_executions).find(([, execution]) => execution.execution_id === id);
    if (!entry) throw new Error(id ? `Unknown active execution: ${id}` : "No active Automation execution is selected.");
    const coordinator = ensureLane(entry[0]);
    return method === "stopCurrent" ? coordinator.stopCurrent(id) : coordinator[method](...args);
  }

  async function stopAll() {
    const { automation } = await ensureKnownLanes();
    const executions = Object.values(automation.active_executions);
    const outcomes = [];
    for (const execution of executions) {
      outcomes.push(await routeByExecution("stopCurrent", execution.execution_id));
    }
    return outcomes;
  }

  async function submitAcceptanceFeedback(input) {
    const store = sharedWorkSync.attachLocalProjection(await readAutomationStore(runManager));
    const sourceTaskId = String(input?.taskId || input?.task_id || input?.source_task_id || "");
    const sourceTask = store.automation.snapshot?.tasks?.find((item) => String(item.id) === sourceTaskId);
    const projectId = String(input?.source_project_id || input?.project_id || sourceTask?.project_id || "");
    const laneKey = String(store.automation.project_bindings?.[projectId] || input?.local_project_id || "");
    if (!laneKey) throw new Error("The acceptance feedback source project has no local workspace binding.");
    const result = await ensureLane(laneKey).submitAcceptanceFeedback(input);
    await maybeStartNext();
    return result;
  }

  async function manageExecution(input = {}) {
    managementPending += 1;
    const operation = managementQueue.then(async () => {
      if (dispatchPromise) await dispatchPromise;
      const { automation } = await ensureKnownLanes();
      const target = buildExecutionHistory(automation).find(item => item.history_id === input.history_id);
      if (!target) throw new Error("未找到历史执行，请刷新后重试。");
      if (input.action === "resume" && !target.active
        && Object.keys(automation.active_executions).length >= (automation.concurrency_limit || 3)) {
        throw new Error("并行执行数量已达上限，请先停止一项执行或等待完成。");
      }
      const lane = ensureLane(target.local_project_id);
      if (!lane) throw new Error("历史执行缺少本地项目绑定。");
      await lane.manageExecution(input);
      return getSnapshot();
    });
    managementQueue = operation.catch(() => {});
    try { return await operation; }
    finally { managementPending -= 1; }
  }

  async function updateTaskState(input) {
    const store = sharedWorkSync.attachLocalProjection(await readAutomationStore(runManager));
    const task = store.automation.snapshot?.tasks?.find((item) => String(item.id) === String(input?.taskId || input?.task_id));
    const laneKey = String(store.automation.project_bindings?.[String(task?.project_id || "")] || "");
    return laneKey ? ensureLane(laneKey).updateTaskState(input) : sharedWorkSync.updateTaskState(input);
  }

  async function resolveRecovery(input = {}) {
    const { automation } = await ensureKnownLanes();
    const recovery = automation.recovery_items.find((item) => item.id === input.recoveryId);
    if (!recovery) throw new Error(`Unknown recovery item: ${input.recoveryId}`);
    const laneKey = recovery.workspace_key || recovery.local_project_id || Object.entries(automation.active_executions).find(([, execution]) => String(execution.task_id) === String(recovery.task_id))?.[0];
    if (!laneKey) throw new Error("The recovery item is not bound to a workspace lane.");
    return ensureLane(laneKey).resolveRecovery(input);
  }

  // 桥3硬关联门控：仅当客户反馈命中一个活跃执行时，把追问经 steer 注入同一线程；
  // 未命中、非客户消息、项目不匹配或运行未激活时静默跳过，由人工回复兜底。
  async function handleCustomerFeedbackEvent(input = {}) {
    const payload = input && typeof input === "object" ? input : {};
    const feedbackId = String(payload.feedback_id ?? payload.feedbackId ?? "").trim();
    const projectId = String(payload.project_id ?? payload.projectId ?? "").trim();
    const senderType = String(payload.sender_type ?? payload.senderType ?? "").trim();
    const content = String(payload.content ?? "").trim();
    if (!feedbackId) return { matched: false, steered: false, reason: "missing_feedback_id" };
    if (senderType && senderType !== "customer") return { matched: false, steered: false, reason: "not_customer_message" };
    const { store } = await ensureKnownLanes();
    const automation = ensureExecutionCollections(store.automation || {});
    const execution = Object.values(automation.active_executions || {}).find((item) => (
      String(item.customer_feedback_id || "") === feedbackId
    ));
    if (!execution) return { matched: false, steered: false, reason: "no_active_case" };
    if (projectId && String(execution.project_id || "") !== projectId) {
      return { matched: false, steered: false, reason: "project_mismatch" };
    }
    const message = buildCustomerFeedbackSteerMessage({ feedbackId, content });
    if (!message) return { matched: true, steered: false, reason: "empty_content" };
    const run = await getRunDetail(runManager, [], execution.run_id, { projectId: execution.local_project_id });
    if (run?.status !== "running") return { matched: true, steered: false, reason: "run_not_running" };
    await runManager.controlRun(run.id, { type: "steer", message });
    emit("automation.changed", { reason: "customer-feedback-steered", taskId: execution.task_id, feedbackId, runId: run.id });
    return { matched: true, steered: true, runId: run.id, reason: "steered" };
  }

  return {
    onEvent(listener) { emitter.on("event", listener); return () => emitter.off("event", listener); },
    dispose() {
      disposed = true;
      unsubscribeRunManager?.();
      overviewCoordinator?.dispose();
      for (const coordinator of laneCoordinators.values()) coordinator.dispose();
    },
    getSnapshot,
    querySnapshot,
    sync,
    refreshProject,
    handleTaskProjectionChanged,
    setEnabled,
    enqueueTask,
    dequeueTask,
    setQueuePaused,
    clearRemoteSession,
    bindProject,
    setProjectParticipation,
    updateTaskState,
    submitAcceptanceFeedback,
    manageExecution,
    selectExecution,
    submitIntervention(input = {}) { return routeByExecution("submitIntervention", input.execution_id, input); },
    stopCurrent(input = "") { return routeByExecution("stopCurrent", typeof input === "object" ? input.execution_id : input); },
    stopAll,
    handoffToCodexCli(input = "") { return routeByExecution("handoffToCodexCli", typeof input === "object" ? input.execution_id : input); },
    reopenCodexCli(input = "") { return routeByExecution("reopenCodexCli", typeof input === "object" ? input.execution_id : input); },
    resumeRuntimeFromCodexCli(input = "") { return routeByExecution("resumeRuntimeFromCodexCli", typeof input === "object" ? input.execution_id : input); },
    confirmExternalDependency(input = "") { return routeByExecution("confirmExternalDependency", typeof input === "object" ? input.execution_id : input); },
    resolveRecovery,
    handleCustomerFeedbackEvent,
    maybeStartNext
  };
}

// Internal reads own mutable Automation controls but share the committed task
// graph. Public snapshots copy only after projection. Legacy adapters retain
// their owned-read contract when no immutable state view is available.
async function readAutomationStore(runManager) {
  if (!runManager.captureDesktopStateView) return runManager.readDesktopStore();
  const { state } = await runManager.captureDesktopStateView();
  const { snapshot, realtime, ...controls } = state.automation || {};
  return {
    ...state,
    automation: {
      ...structuredClone(controls),
      ...(snapshot ? { snapshot: { ...snapshot } } : {}),
      ...(realtime ? { realtime: { ...realtime } } : {})
    }
  };
}

function createLaneRunManager(runManager, workspaceKey, { subscribe = true } = {}) {
  return new Proxy(runManager, {
    get(target, property) {
      if (property === "captureDesktopStateView" && typeof target.captureDesktopStateView === "function") {
        return async () => {
          const view = await target.captureDesktopStateView();
          return { ...view, state: projectLaneStore(view.state, workspaceKey) };
        };
      }
      if (property === "readDesktopStore") {
        return async () => projectLaneStore(await target.readDesktopStore(), workspaceKey);
      }
      if (property === "updateDesktopStore") {
        return async (updater) => target.updateDesktopStore((store) => {
          const laneStore = projectLaneStore(store, workspaceKey);
          const before = structuredClone(laneStore);
          const updated = updater(laneStore);
          if (updated && typeof updated.then === "function") {
            return updated.then((resolved) => {
              mergeLaneStore(store, before, resolved || laneStore, workspaceKey);
              return store;
            });
          }
          mergeLaneStore(store, before, updated || laneStore, workspaceKey);
          return store;
        });
      }
      if (property === "onEvent" && !subscribe) return () => () => {};
      const value = target[property];
      return typeof value === "function" ? value.bind(target) : value;
    }
  });
}

function createLaneTaskStateBoundary(sharedWorkSync, runManager, workspaceKey) {
  function attachLocalProjection(store) {
    const projected = sharedWorkSync.attachLocalProjection(store);
    filterLaneProjection(projected, workspaceKey);
    return projected;
  }
  async function localSnapshot() {
    return attachLocalProjection(projectLaneStore(await readAutomationStore(runManager), workspaceKey)).automation.snapshot;
  }
  return {
    attachLocalProjection,
    reconcile: localSnapshot,
    refreshProject: localSnapshot,
    updateTaskState(input) { return sharedWorkSync.updateTaskState(input); }
  };
}

function ensureExecutionCollections(automation) {
  automation.active_executions ||= {};
  automation.concurrency_limit = Math.min(8, Math.max(1, Number.parseInt(automation.concurrency_limit, 10) || 3));
  if (automation.active_task) {
    const key = executionWorkspaceKey(automation.active_task);
    if (key && !automation.active_executions[key]) automation.active_executions[key] = decorateExecution(automation.active_task, key);
  }
  for (const [key, execution] of Object.entries(automation.active_executions)) {
    automation.active_executions[key] = decorateExecution(execution, key);
  }
  const executions = Object.values(automation.active_executions);
  if (!executions.some((item) => item.execution_id === automation.selected_execution_id)) {
    automation.selected_execution_id = executions[0]?.execution_id || "";
  }
  return automation;
}

function decorateExecution(execution, workspaceKey) {
  const key = String(workspaceKey || executionWorkspaceKey(execution));
  return {
    ...execution,
    execution_id: String(execution?.execution_id || `EXEC-${createHash("sha256").update(JSON.stringify([key, execution.task_id, execution.feedback_id || "", execution.claimed_at || execution.run_id || ""])).digest("hex").slice(0, 24)}`),
    workspace_key: key,
    local_project_id: String(execution?.local_project_id || key)
  };
}

function executionWorkspaceKey(execution) {
  return String(execution?.workspace_key || execution?.local_project_id || execution?.local_project_path || execution?.project_id || "").trim();
}

function projectLaneStore(store, workspaceKey) {
  const sourceAutomation = store.automation || {};
  const sourceSnapshot = sourceAutomation.snapshot || null;
  const sourceRealtime = sourceAutomation.realtime || null;
  const projected = {
    ...store,
    automation: {
      ...sourceAutomation,
      active_executions: { ...(sourceAutomation.active_executions || {}) },
      project_bindings: { ...(sourceAutomation.project_bindings || {}) },
      project_participation: { ...(sourceAutomation.project_participation || {}) },
      acceptance_feedback_items: [...(sourceAutomation.acceptance_feedback_items || [])],
      attention_items: [...(sourceAutomation.attention_items || [])],
      recovery_items: [...(sourceAutomation.recovery_items || [])],
      recent_completions: [...(sourceAutomation.recent_completions || [])],
      snapshot: sourceSnapshot ? {
        ...sourceSnapshot,
        projects: [...(sourceSnapshot.projects || [])],
        tasks: [...(sourceSnapshot.tasks || [])],
        errors: [...(sourceSnapshot.errors || [])],
        project_states: { ...(sourceSnapshot.project_states || {}) }
      } : sourceSnapshot,
      realtime: sourceRealtime ? {
        ...sourceRealtime,
        projects: { ...(sourceRealtime.projects || {}) }
      } : sourceRealtime
    }
  };
  const automation = ensureExecutionCollections(projected.automation || (projected.automation = {}));
  const executions = automation.active_executions;
  const active = workspaceKey === "*"
    ? Object.values(executions).find((execution) => execution.execution_id === automation.selected_execution_id) || Object.values(executions)[0] || null
    : executions[workspaceKey] || null;
  automation.active_task = active;
  if (workspaceKey === "*") return projected;
  const remoteIds = new Set(Object.entries(automation.project_bindings || {})
    .filter(([, localId]) => String(localId) === workspaceKey)
    .map(([remoteId]) => String(remoteId)));
  automation.project_bindings = Object.fromEntries(Object.entries(automation.project_bindings || {}).filter(([remoteId]) => remoteIds.has(String(remoteId))));
  automation.project_participation = Object.fromEntries(Object.entries(automation.project_participation || {}).filter(([remoteId]) => remoteIds.has(String(remoteId))));
  automation.acceptance_feedback_items = (automation.acceptance_feedback_items || []).filter((item) => (
    String(item.local_project_id || "") === workspaceKey || remoteIds.has(String(item.source_project_id || ""))
  ));
  automation.attention_items = (automation.attention_items || []).filter((item) => item.freeze_scope === "global" || itemBelongsToLane(item, workspaceKey, active));
  automation.recovery_items = (automation.recovery_items || []).filter((item) => item.freeze_scope === "global" || itemBelongsToLane(item, workspaceKey, active));
  automation.stopped_executions = (automation.stopped_executions || []).filter((item) => String(item.local_project_id) === workspaceKey);
  automation.recent_completions = (automation.recent_completions || []).filter((item) => String(item.local_project_id || "") === workspaceKey || remoteIds.has(String(item.project_id || "")));
  filterLaneProjection(projected, workspaceKey, remoteIds);
  return projected;
}

function filterLaneProjection(store, workspaceKey, knownRemoteIds = null) {
  if (workspaceKey === "*") return store;
  const automation = store.automation || {};
  const remoteIds = knownRemoteIds || new Set(Object.entries(automation.project_bindings || {})
    .filter(([, localId]) => String(localId) === workspaceKey)
    .map(([remoteId]) => String(remoteId)));
  const snapshot = automation.snapshot;
  if (snapshot) {
    snapshot.projects = (snapshot.projects || []).filter((project) => remoteIds.has(String(project.id)));
    snapshot.tasks = (snapshot.tasks || []).filter((task) => remoteIds.has(String(task.project_id)));
    snapshot.errors = (snapshot.errors || []).filter((error) => !error.project_id || remoteIds.has(String(error.project_id)));
  }
  if (automation.realtime?.projects) {
    automation.realtime.projects = Object.fromEntries(Object.entries(automation.realtime.projects).filter(([remoteId]) => remoteIds.has(String(remoteId))));
  }
  return store;
}

function itemBelongsToLane(item, workspaceKey, active) {
  if (String(item.execution_id || "") && String(item.execution_id) === String(active?.execution_id || "")) return true;
  if (String(item.workspace_key || item.local_project_id || "") === workspaceKey) return true;
  return Boolean(active && String(item.task_id || "") === String(active.task_id || ""));
}

function mergeLaneStore(store, before, after, workspaceKey) {
  const automation = ensureExecutionCollections(store.automation || (store.automation = {}));
  const beforeAutomation = before.automation || {};
  const nextAutomation = after.automation || {};
  automation.enabled = Boolean(nextAutomation.enabled);
  automation.queue_paused = Boolean(nextAutomation.queue_paused);
  const nextActive = nextAutomation.active_task ? decorateExecution(nextAutomation.active_task, workspaceKey) : null;
  if (nextActive) {
    automation.active_executions[workspaceKey] = nextActive;
    if (!Object.values(automation.active_executions).some((item) => item.execution_id === automation.selected_execution_id)) {
      automation.selected_execution_id = nextActive.execution_id;
    }
  } else {
    delete automation.active_executions[workspaceKey];
    if (automation.selected_execution_id === beforeAutomation.active_task?.execution_id) {
      automation.selected_execution_id = Object.values(automation.active_executions)[0]?.execution_id || "";
    }
  }
  automation.acceptance_feedback_items = mergeProjectedCollection(automation.acceptance_feedback_items, beforeAutomation.acceptance_feedback_items, nextAutomation.acceptance_feedback_items, (item) => `feedback:${item.feedback_id}`);
  const laneItem = (item) => item.freeze_scope === "global" ? item : {
    ...item,
    workspace_key: String(item.workspace_key || workspaceKey),
    local_project_id: String(item.local_project_id || workspaceKey),
    execution_id: String(item.execution_id || nextActive?.execution_id || beforeAutomation.active_task?.execution_id || "")
  };
  automation.attention_items = mergeProjectedCollection(automation.attention_items, beforeAutomation.attention_items, nextAutomation.attention_items.map(laneItem), automationItemIdentity);
  automation.recovery_items = mergeProjectedCollection(automation.recovery_items, beforeAutomation.recovery_items, nextAutomation.recovery_items.map(laneItem), automationItemIdentity);
  automation.stopped_executions = mergeProjectedCollection(automation.stopped_executions, beforeAutomation.stopped_executions, nextAutomation.stopped_executions || [], (item) => item.id);
  automation.recent_completions = mergeProjectedCollection(automation.recent_completions, beforeAutomation.recent_completions, nextAutomation.recent_completions, (item) => `completion:${item.run_id || ""}:${item.task_id || ""}:${item.completed_at || ""}`);
  if (Object.hasOwn(automation, "active_task")) {
    automation.active_task = Object.values(automation.active_executions).find((item) => item.execution_id === automation.selected_execution_id) || null;
  }
}

function mergeProjectedCollection(current = [], before = [], after = [], identity) {
  const removed = new Set((before || []).map(identity));
  const additions = new Map((after || []).map((item) => [identity(item), item]));
  const preserved = (current || []).filter((item) => !removed.has(identity(item)));
  return [...preserved, ...additions.values()];
}

function automationItemIdentity(item = {}) {
  return String(item.id || `${item.type || "item"}:${item.execution_id || ""}:${item.feedback_id || ""}:${item.task_id || ""}`);
}

function deriveSupervisorHealth(baseHealth, automation, executions) {
  if ((automation.recovery_items || []).some((item) => item.freeze_scope === "global")) return { state: "recovery", label: "执行异常 · 全局恢复", tone: "danger" };
  if (executions.some((item) => item.phase === "awaiting_human")) return { state: "running_attention", label: "并行执行 · 部分需人工介入", tone: "warning" };
  if (executions.some((item) => item.phase === "recovery")) return { state: "recovery", label: "执行异常", tone: "danger" };
  if (executions.some((item) => item.phase === "waiting_external")) return { state: "waiting_external", label: "等待外部结果", tone: "warning" };
  if (executions.length > 0) return { state: "running", label: `自动执行中 ${executions.length}/${automation.concurrency_limit || 3}`, tone: "accent" };
  return baseHealth;
}

function compareSupervisorCandidates(left, right) {
  return timestamp(left?.item?.ready_at || left?.item?.created_at) - timestamp(right?.item?.ready_at || right?.item?.created_at);
}

function createLaneAutomationCoordinator({
  runManager,
  workSync,
  taskSource = null,
  workspaceKey = "*",
  now = () => new Date().toISOString(),
  cliLauncher = createInteractiveCodexCliLauncher(),
  setupReadinessPreflight = async () => ({ ready: true }),
  wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
  safeStopTimeoutMs = 8_000
}) {
  workSync ||= createStoreBackedTaskStateBoundary(runManager);
  const emitter = new EventEmitter();
  let syncPromise = null;
  let dispatchPromise = null;
  let runEventQueue = Promise.resolve();
  let completionInFlight = false;

  const unsubscribeRunManager = runManager.onEvent((event) => {
    runEventQueue = runEventQueue
      .then(() => handleRunEvent(event))
      .catch((error) => emit("automation.error", { message: error.message }));
  });

  async function getSnapshot(filter = {}, queryContext = null) {
    const [store, localProjects, runs] = queryContext
      ? [projectLaneStore(queryContext.store, workspaceKey), queryContext.localProjects, queryContext.runs]
      : await Promise.all([
          readStore(),
          runManager.listProjects(),
          listRunSummaries(runManager)
        ]);
    const automation = store.automation;
    const taskCounts = countTasks(automation.snapshot.tasks);
    const projectIndex = new Map(automation.snapshot.projects.map((project) => [String(project.id), project]));
    const localIndex = new Map(localProjects.map((project) => [String(project.id), project]));
    const globalProjectionUnavailable = taskProjectionUnavailable(automation.snapshot);
    const projects = automation.snapshot.projects.map((project) => {
      const remoteId = String(project.id);
      const localId = automation.project_bindings[remoteId] || "";
      const localProject = localIndex.get(localId) || null;
      const participating = automation.project_participation[remoteId] === true;
      const errors = automation.snapshot.errors.filter((error) => String(error.project_id || "") === remoteId);
      const blockingErrors = errors.filter((error) => error.section !== "tags");
      const hasReadinessProjection = automation.snapshot.project_states && typeof automation.snapshot.project_states === "object";
      const readiness = hasReadinessProjection ? automation.snapshot.project_states[remoteId] || null : null;
      const taskReady = !globalProjectionUnavailable && (hasReadinessProjection ? readiness?.trusted === true : blockingErrors.length === 0);
      const sourceStatus = globalProjectionUnavailable
        ? automation.snapshot.source_status
        : blockingErrors.length > 0
        ? "error"
        : taskReady
          ? "healthy"
          : automation.snapshot.source_status === "syncing" ? "syncing" : "degraded";
      return {
        ...project,
        local_project_id: localId,
        local_project_name: localProject?.name || "",
        local_project_path: localProject?.path || "",
        participating,
        source_status: sourceStatus,
        supplemental_status: errors.some((error) => error.section === "tags") ? "degraded" : "healthy",
        eligible: Boolean(localProject && participating && taskReady && blockingErrors.length === 0),
        task_counts: taskCounts.byProject[remoteId] || emptyStateCounts()
      };
    });
    const pendingCandidates = buildPendingCandidates(automation.snapshot.tasks, automation, projectIndex, localIndex);
    const queue = pendingCandidates
      .filter((task) => task.eligible)
      .sort(compareQueueTasks)
      .map((task, index) => ({ ...task, queue_position: index + 1 }));
    const blockedPendingTasks = pendingCandidates.filter((task) => !task.eligible);
    const acceptanceFeedbackQueue = buildAcceptanceFeedbackQueue(automation.acceptance_feedback_items, {
      selectedProjectId: String(filter.project_id || "all")
    });
    const activeRun = automation.active_task?.run_id
      ? await getRunDetail(runManager, runs, automation.active_task.run_id)
      : null;
    const activeTask = automation.active_task
      ? {
          ...automation.active_task,
          task_title: taskDisplayTitle(automation.active_task.task_title, automation.active_task.task_id),
          local_project_path: automation.active_task.local_project_path
            || localIndex.get(automation.active_task.local_project_id)?.path
            || ""
        }
      : null;
    const selectedProjectId = String(filter.project_id || "all");
    const selectedState = TASK_STATES.includes(filter.state) ? filter.state : "";
    const tasksByProject = new Map(automation.snapshot.tasks.map(task => [JSON.stringify([String(task.project_id), String(task.id)]), task]));
    const tasks = (filter.include_tasks === false ? [] : automation.snapshot.tasks)
      .filter((task) => selectedProjectId === "all" || String(task.project_id) === selectedProjectId)
      .filter((task) => !selectedState || task.state === selectedState)
      .map((task) => enrichTask(task, {
        automation,
        project: projectIndex.get(String(task.project_id)),
        localProject: localIndex.get(automation.project_bindings[String(task.project_id)] || ""),
        queue,
        pendingCandidates,
        acceptanceFeedbackItems: automation.acceptance_feedback_items
      }));
    return {
      generated_at: now(),
      enabled: automation.enabled,
      queue_paused: automation.queue_paused,
      source_status: automation.snapshot.source_status,
      source_errors: automation.snapshot.errors,
	  realtime: automation.realtime,
      synced_at: automation.snapshot.synced_at,
      user: automation.snapshot.user,
      local_projects: localProjects,
      projects,
      selected_project_id: selectedProjectId,
      selected_state: selectedState,
      state_counts: selectedProjectId === "all"
        ? taskCounts.all
        : taskCounts.byProject[selectedProjectId] || emptyStateCounts(),
      tasks,
      queue,
      todo_queue: queue,
      blocked_pending_tasks: blockedPendingTasks,
      acceptance_feedback_queue: acceptanceFeedbackQueue,
      acceptance_feedback_counts: countAcceptanceFeedback(automation.acceptance_feedback_items, selectedProjectId),
      active_execution: activeTask,
      active_task: activeTask,
      active_run: activeRun,
      attention_items: automation.attention_items,
      recovery_items: automation.recovery_items.map((item) => ({
        ...item,
        actions: recoveryActionsForItem(item, automation.active_task)
      })),
      execution_history: buildExecutionHistory(automation),
      stopped_executions: automation.stopped_executions || [],
      recent_completions: automation.recent_completions.map((item) => {
        const run = runs.find((candidate) => candidate.id === item.run_id) || null;
        return {
          ...item,
          title: taskDisplayTitle(item.title, item.task_id),
          local_project_id: item.local_project_id || run?.project_id || "",
          session_id: item.session_id || run?.session_id || "",
          task_state: tasksByProject.get(JSON.stringify([String(item.project_id), String(item.task_id)]))?.state || "",
          run_status: run?.status || ""
        };
      }),
      usage_baseline: buildUsageBaseline(runs, {
        projectId: activeTask?.local_project_id || "",
        excludeRunId: activeRun?.id || ""
      }),
      health: deriveHealth(automation, queue, blockedPendingTasks, acceptanceFeedbackQueue)
    };
  }

  async function sync({ dispatch = true, resumeRecoverable = false } = {}) {
    if (syncPromise) return syncPromise;
    syncPromise = (async () => {
      await workSync.reconcile({ dispatch: false, reason: "automation-request" });
      await reconcileDetachedRunCompletion({ allowRemoteCompletion: false });
      await reconcileCanonicalCaseState({ allowRemoteCompletion: false });
      return handleTaskProjectionChanged({ type: "work.changed", reason: "automation-sync", dispatch, resumeRecoverable });
    })();
    try {
      return await syncPromise;
    } finally {
      syncPromise = null;
    }
  }

	async function refreshProject(projectId, { dispatch = true } = {}) {
		const remoteId = requiredId(projectId, "Remote project");
		await workSync.refreshProject(remoteId, { reason: "automation-request" });
		return handleTaskProjectionChanged({ type: "work.changed", reason: "project-refresh", projectId: remoteId, dispatch });
	}

  async function handleTaskProjectionChanged({ reason = "local-task-state", dispatch = true, resumeRecoverable = false, includeSnapshot = true } = {}) {
    await patchAutomation((automation) => {
      for (const project of automation.snapshot.projects) {
        const id = String(project.id);
        if (!(id in automation.project_participation)) automation.project_participation[id] = false;
      }
      automation.recovery_items = automation.recovery_items.filter(item => {
        if (item.type !== "completion_writeback_failed" || automation.active_task?.task_id === item.task_id) return true;
        return !automation.recent_completions.some(completion => completion.task_id === item.task_id
          && completion.project_id === item.project_id && completion.run_id === item.run_id);
      });
      reconcileActiveTask(automation);
      reconcileUnassociatedInProgress(automation, now());
    });
    await reconcileDetachedRunCompletion({ allowRemoteCompletion: true });
    await reconcileCanonicalCaseState({ allowRemoteCompletion: true });
    await stopRuntimeForExternalChange();
    await reconcileRuntimePresence();
    if (resumeRecoverable) await resumeRecoverableTaskOnStartup();
    emit("automation.changed", { reason });
    if (dispatch) await maybeStartNext();
    if (includeSnapshot) return getSnapshot();
  }

  async function setEnabled(enabled) {
    await patchAutomation((automation) => {
      automation.enabled = Boolean(enabled);
      if (enabled) automation.queue_paused = false;
    });
    emit("automation.changed", { reason: enabled ? "enabled" : "disabled" });
    if (enabled) {
      await sync();
    }
    return getSnapshot();
  }

  async function setQueuePaused(paused) {
    await patchAutomation((automation) => {
      automation.queue_paused = Boolean(paused);
    });
    emit("automation.changed", { reason: paused ? "queue-paused" : "queue-resumed" });
    if (!paused) {
      await maybeStartNext();
    }
    return getSnapshot();
  }

  async function clearRemoteSession() {
    await patchAutomation((automation) => {
      automation.enabled = false;
      automation.requested_tasks = {};
      automation.queue_paused = false;
      if (automation.active_task?.execution_kind === "acceptance_feedback") {
        const item = automation.acceptance_feedback_items.find((entry) => entry.feedback_id === automation.active_task.feedback_id);
        if (item) {
          item.status = "queued";
          item.progress = "Workshop 退出后保留，等待重新登录";
          item.ready_at ||= now();
          item.updated_at = now();
        }
      }
      automation.active_task = null;
      automation.attention_items = [];
      automation.recovery_items = [];
    });
    emit("automation.changed", { reason: "remote-session-cleared" });
    return getSnapshot();
  }

  async function bindProject(remoteProjectId, localProjectId) {
    const remoteId = requiredId(remoteProjectId, "Remote project");
    const localId = String(localProjectId || "").trim();
    const localProjects = await runManager.listProjects();
    if (localId && !localProjects.some((project) => project.id === localId)) {
      throw new Error(`Unknown local project: ${localId}`);
    }
    await patchAutomation((automation) => {
      if (localId) automation.project_bindings[remoteId] = localId;
      else delete automation.project_bindings[remoteId];
    });
    emit("automation.changed", { reason: "project-binding", projectId: remoteId });
    await maybeStartNext();
    return getSnapshot({ project_id: remoteId });
  }

  async function setProjectParticipation(remoteProjectId, participating) {
    const remoteId = requiredId(remoteProjectId, "Remote project");
    await patchAutomation((automation) => {
      automation.project_participation[remoteId] = Boolean(participating);
    });
    emit("automation.changed", { reason: "project-participation", projectId: remoteId });
    await workSync.reconcile({ dispatch: false, reason: "automation-participation" });
    await maybeStartNext();
    return getSnapshot({ project_id: remoteId });
  }

  async function updateTaskState({ taskId, state, expectedState = "" }) {
    if (!TASK_STATES.includes(state)) {
      throw new Error(`Unsupported task state: ${state}`);
    }
    const store = await readStore();
    const task = store.automation.snapshot.tasks.find((item) => String(item.id) === String(taskId));
    if (!task) {
      throw new Error(`Unknown task: ${taskId}`);
    }
    if (expectedState && task.state !== expectedState) {
      throw new Error(`Task ${task.id} is ${task.state}, expected ${expectedState}.`);
    }
    if (state === "accepted" && store.automation.acceptance_feedback_items.some((item) => (
      String(item.source_task_id) === String(task.id)
      && !["resolved", "cancelled"].includes(item.status)
    ))) {
      throw new Error("仍有未解决的验收问题，不能标记为已验收。");
    }
    const updated = await workSync.updateTaskState({ taskId: task.id, state, expectedState: expectedState || task.state });
    emit("automation.changed", { reason: "task-state", taskId: task.id, state });
    await handleTaskProjectionChanged({ reason: "task-state", dispatch: true });
    return updated;
  }

  async function submitIntervention({ taskId, message, chatRequestId }) {
    const text = String(message || "").trim();
    if (!text) {
      throw new Error("Intervention message is required.");
    }
    const store = await readStore();
    const active = store.automation.active_task;
    if (!active || String(active.task_id) !== String(taskId)) {
      throw new Error("The selected task is not the active task.");
    }
    const run = await getRunDetail(runManager, [], active.run_id, { projectId: active.local_project_id });
    const attention = store.automation.attention_items.find((item) => String(item.task_id) === String(active.task_id));
    if (run?.status === "running") {
      await runManager.controlRun(run.id, { type: "steer", message: text, ...(chatRequestId ? {source:"task_chat",request_id:chatRequestId} : {}) });
      await patchAutomation((automation) => {
        automation.active_task.phase = "running";
        automation.active_task.intervention_kind = "";
        automation.active_task.intervention_reason = "";
        automation.active_task.intervention_resume_condition = "";
        automation.active_task.intervention_started_at = "";
        automation.attention_items = automation.attention_items.filter((item) => item.task_id !== active.task_id);
      });
    } else {
      const task = store.automation.snapshot.tasks.find((item) => String(item.id) === String(active.task_id));
      const session = await ensureTaskSession(active, task);
      const ready=briefReadiness(session,task.content);if(!ready.ready)throw Error(ready.reason);
      if(briefChanged(active,task))throw Error('待办正文已变化，请暂停讨论并明确恢复后再执行。');
      active.brief_snapshot ||= session.brief_authorized_snapshot || briefSnapshot(task.content,session,now());
      if(briefChanged(active,task))throw Error('已授权排队的正文版本已变化，请重新核对并启动 Auto。');
      await patchAutomation(a=>{if(a.active_task?.execution_id===active.execution_id)a.active_task.brief_snapshot=active.brief_snapshot;});

      await runManager.addMessage(active.local_project_id, {
        session_id: session.id,
        role: "user",
        kind: "intervention",
        content: text,
        task_id: active.task_id
      });
      const nextRun = await runManager.startRun({
        projectId: active.local_project_id,
        sessionId: session.id,
        taskId: active.task_id,
        task: buildInterventionTask(text),
        threadId: active.thread_id,
        runtimeContext: {
          ...continuationContext(active, store.automation.snapshot.tasks.find((item) => String(item.id) === String(active.task_id))),
          kind: active.execution_kind === "acceptance_feedback" ? "acceptance_feedback_intervention" : "human_intervention",
          feedback_id: active.feedback_id || "",
          source_run_id: run?.id || active.run_id || "",
          source_result_ref: run?.result_file || "",
          source_activity_ref: run?.activity_file || "",
          human_gate: {
            reason: attention?.reason || "",
            decision_needed: attention?.question || ""
          }
        },
        adapter: "codex-app-server",
        approvalPolicy: "on-request",
        continuationPolicy: "automatic",
      });
      await patchAutomation((automation) => {
        automation.active_task.phase = "running";
        automation.active_task.run_id = nextRun.id;
        automation.active_task.intervention_kind = "";
        automation.active_task.intervention_reason = "";
        automation.active_task.intervention_resume_condition = "";
        automation.active_task.intervention_started_at = "";
        automation.attention_items = automation.attention_items.filter((item) => item.task_id !== active.task_id);
        if (automation.active_task.execution_kind === "acceptance_feedback") {
          const item = automation.acceptance_feedback_items.find((entry) => entry.feedback_id === automation.active_task.feedback_id);
          if (item) {
            item.status = "running";
            item.progress = "已收到人工说明，Agent 继续处理";
            item.current_run_id = nextRun.id;
            item.updated_at = now();
          }
        }
      });
    }
    emit("automation.changed", { reason: "intervention-submitted", taskId: active.task_id });
    return getSnapshot();
  }

  async function submitAcceptanceFeedback({ taskId, message, idempotencyKey = "" }) {
    const text = String(message || "").trim();
    const key = String(idempotencyKey || "").trim();
    if (!text) throw new Error("验收问题不能为空。");
    if (!key) throw new Error("验收问题缺少幂等标识。");
    const store = await readStore();
    const existing = store.automation.acceptance_feedback_items.find((item) => item.idempotency_key === key);
    if (existing && (String(existing.source_task_id) !== String(taskId) || existing.original_feedback !== text)) {
      throw new Error("验收问题幂等标识与另一项提交冲突。");
    }
    const task = store.automation.snapshot.tasks.find((item) => String(item.id) === String(taskId));
    if (!task || task.state !== "completed") {
      throw new Error("只有已完成待办可以提出验收问题。");
    }
    const completion = [...store.automation.recent_completions]
      .find((item) => String(item.task_id) === String(task.id));
    if (!completion?.local_project_id || !completion.session_id || !completion.thread_id) {
      throw new Error("The source task has no recoverable local project, task session, or persistent Agent thread.");
    }
    let sourceCaseId = CASE_ID_PATTERN.test(String(completion.case_id || "")) ? completion.case_id : "";
    if (!sourceCaseId && completion.run_id) {
      const sourceRun = await getRunDetail(runManager, [], completion.run_id, { projectId: completion.local_project_id });
      const binding = extractAuthoritativeCaseBindingFromRun(sourceRun);
      if (binding.status === "bound") sourceCaseId = binding.case_id;
    }
    if (!sourceCaseId) {
      throw new Error("The source task completion has no authoritative Case binding.");
    }
    const timestamp = now();
    let feedbackId = existing?.feedback_id || `AF-${randomUUID()}`;
    if (!existing) {
      await patchAutomation((automation) => {
        if (automation.acceptance_feedback_items.some((item) => item.idempotency_key === key)) return;
        automation.acceptance_feedback_items.unshift({
          feedback_id: feedbackId,
          idempotency_key: key,
          message_id: "",
          original_feedback: text,
          status: "queued",
          progress: automation.active_task ? "等待执行租约" : "等待执行",
          source_project_id: String(task.project_id),
          source_task_id: String(task.id),
          source_task_title: taskDisplayTitle(task.content, task.title || task.id),
          source_task_state: task.state,
          source_completion_at: completion.completed_at || "",
          source_run_id: completion.run_id || "",
          source_case_id: sourceCaseId,
          local_project_id: completion.local_project_id,
          session_id: completion.session_id,
          thread_id: completion.thread_id,
          ready_at: timestamp,
          current_run_id: "",
          current_case_id: "",
          evidence: [],
          result: "",
          blocking_reason: "",
          created_at: timestamp,
          updated_at: timestamp,
          resolved_at: ""
        });
      });
    }
    let current = (await readStore()).automation.acceptance_feedback_items.find((item) => item.idempotency_key === key);
    if (!current || String(current.source_task_id) !== String(task.id) || current.original_feedback !== text) {
      throw new Error("验收问题幂等标识与另一项提交冲突。");
    }
    feedbackId = current.feedback_id;
    if (!current.message_id) {
      const messages = typeof runManager.listMessages === "function"
        ? await runManager.listMessages(current.local_project_id, current.session_id)
        : [];
      const entry = messages.find((message) => message.feedback_id === feedbackId) || await runManager.addMessage(current.local_project_id, {
          session_id: current.session_id,
          role: "user",
          kind: "acceptance_feedback",
          content: text,
          task_id: current.source_task_id,
          feedback_id: feedbackId
        });
      await patchAutomation((automation) => {
        const item = automation.acceptance_feedback_items.find((candidate) => candidate.feedback_id === feedbackId);
        if (!item) return;
        item.message_id = entry.id;
        item.updated_at = now();
      });
      current = { ...current, message_id: entry.id };
    }
    emit("automation.changed", { reason: "acceptance-feedback-submitted", taskId: task.id, feedbackId });
    await maybeStartNext();
    return (await getSnapshot()).acceptance_feedback_queue.find((item) => item.feedback_id === feedbackId)
      || (await readStore()).automation.acceptance_feedback_items.find((item) => item.feedback_id === feedbackId);
  }

  async function manageExecution({ history_id: historyId, action, message = "", decision_binding: decisionBinding = null }) {
    if (!["resume", "cancel", "archive", "unarchive"].includes(action)) throw new Error("未知执行操作。");
    let store = await readStore();
    const automation = store.automation;
    const history = buildExecutionHistory(automation).find(item => item.history_id === historyId);
    if (!history) throw new Error("未找到历史执行。");
    const feedback = automation.acceptance_feedback_items.find(item => item.feedback_id === history.feedback_id);
    const matches = item => Boolean(item && (history.feedback_id
      ? item.feedback_id === history.feedback_id : (item.execution_id || item.id || item.run_id) === historyId));
    const current = automation.active_task;
    const saved = (automation.stopped_executions || []).find(matches);
    const target = matches(current) ? current : saved;
    const running = matches(current) && current.run_id && runManager.isRunActive?.(current.run_id);
    if (action === "archive" || action === "unarchive") {
      if (action === "archive" && (matches(current) || !["stopped", "cancelled", "resolved"].includes(history.status))) {
        throw new Error("请先停止或取消执行，再归档。");
      }
      await patchAutomation(next => {
        const item = feedback ? next.acceptance_feedback_items.find(item => item.feedback_id === history.feedback_id)
          : (next.stopped_executions || []).find(matches);
        if (!item) throw new Error("历史执行已变化，请刷新。");
        item.archived_at = action === "archive" ? now() : "";
      });
    } else if (action === "cancel") {
      if (running) throw new Error("请先停止正在运行的执行，再取消。");
      if (history.status === "resolved") throw new Error("已解决的问题可直接归档。");
      await patchAutomation(next => {
        if (feedback) {
          const item = next.acceptance_feedback_items.find(item => item.feedback_id === history.feedback_id);
          item.status = "cancelled";
          item.progress = "已由用户取消";
          item.cancelled_at = item.updated_at = now();
        }
        if (target) next.stopped_executions = upsertById(next.stopped_executions || [], {
          ...target, id: target.execution_id || target.id || historyId, phase: "cancelled", cancelled_at: now()
        });
        if (matches(next.active_task)) next.active_task = null;
        const belongs = item => history.feedback_id ? item.feedback_id === history.feedback_id
          : !item.feedback_id && String(item.task_id) === String(history.task_id);
        next.recovery_items = next.recovery_items.filter(item => !belongs(item));
        next.attention_items = next.attention_items.filter(item => !belongs(item));
      });
    } else {
      if (running) {
        if (!String(message).trim()) return getSnapshot();
        return submitIntervention({ taskId: current.task_id, message });
      }
      if (current && !matches(current)) throw new Error("此工作区还有另一项活动执行，请先停止或取消它。");
      if (matches(current) && ["cli_handoff", "switching_to_cli"].includes(current.phase)) {
        throw new Error("请先结束 CLI 接管并交还 Automation。");
      }
      if (history.status === "resolved" && !decisionBinding) throw new Error("此问题已解决；发现新问题请使用“提出验收问题”。");
      const task = automation.snapshot.tasks.find(item => String(item.id) === String(history.task_id));
      const project = store.projects.find(item => String(item.id) === String(history.local_project_id));
      if (!project || !task) throw new Error("缺少来源待办或本地项目，请同步并修复绑定后重试。");
      const decisionResume=Boolean(decisionBinding && target && ['completed','in_progress','blocked'].includes(task.state) && target.execution_id===decisionBinding.execution_id && target.thread_id===decisionBinding.thread_id && target.auto_binding?.id===decisionBinding.capability_id && target.auto_binding?.fingerprint===decisionBinding.capability_fingerprint && target.auto_binding?.goal_version===decisionBinding.goal_version && String(task.id)===decisionBinding.task_id && String(task.project_id)===decisionBinding.project_id);
      if(decisionBinding && (!decisionResume || briefChanged(target,task)))throw Error('原决策执行或目标版本已变化，不能恢复到其他上下文。');
      if (feedback ? task.state !== "completed" : !decisionResume && !["in_progress", "blocked"].includes(task.state)) {
        throw new Error(feedback ? "来源待办须处于已完成状态。" : "来源待办须处于进行中或已阻塞状态。");
      }
      const sourceRunId = target?.run_id || feedback?.current_run_id || "";
      const sourceRun = sourceRunId ? await getRunDetail(runManager, [], sourceRunId, { projectId: project.id }) : null;
      const restored = { ...(target || feedbackActiveExecution(feedback, project)),
        execution_id: target?.execution_id || `EXEC-${randomUUID()}`, phase: "starting", archived_at: ""
      };
      restored.thread_id ||= sourceRun?.thread_id || sourceRun?.activity?.thread_id || feedback?.thread_id || "";
      restored.session_id ||= sourceRun?.session_id || feedback?.session_id || "";
      if (!restored.thread_id && typeof runManager.getTaskThreadBinding === "function") {
        const binding = await runManager.getTaskThreadBinding(project.id, history.task_id);
        restored.thread_id = binding?.threadId || "";
      }
      if (!isExecutionCheckpoint(restored.execution_checkpoint)) restored.execution_checkpoint = checkpointFromRun(sourceRun || {});
      const binding = extractAuthoritativeCaseBindingFromRun(sourceRun || {});
      if (!restored.case_id && binding.status === "bound") {
        Object.assign(restored, { case_id: binding.case_id, case_binding_source: AUTHORITATIVE_CASE_BINDING_SOURCE,
          case_binding_run_id: sourceRunId, case_status: "active" });
      }
      if (!restored.thread_id && sourceRunId) throw new Error("找不到原 Agent 对话，已保留历史记录；请先修复对话关联。");
      const session=(await runManager.listSessions(project.id)).find(s=>s.id===restored.session_id);
      const ready=briefReadiness(session,task.content);if(!ready.ready)throw Error(ready.reason);
      if(briefChanged(restored,task)){restored.execution_checkpoint=null;restored.closeout_status='pending';restored.closeout_completed_at='';restored.case_resolved_at='';restored.remote_completion_status='pending';restored.auto_resume_token=now();restored.brief_revalidation_required=true;restored.previous_auto_goal_version=restored.auto_binding?.goal_version||'';}
      if(decisionResume){restored.execution_checkpoint=null;restored.decision_feedback_resume=true;restored.decision_feedback_only=feedback ? feedback.status==='resolved' : task.state==='completed';restored.closeout_status="pending";restored.closeout_completed_at="";restored.closeout_commit_hash="";restored.closeout_outcome="";restored.auto_resume_token=now();}
      restored.brief_snapshot=briefSnapshot(task.content,session,now());
      await runManager.authorizeRunRecovery?.(sourceRunId, { projectId: project.id, taskId: history.task_id, executionId: restored.execution_id });
      if (!feedback && task.state === "blocked") {
        await workSync.updateTaskState({ taskId: task.id, state: "in_progress", expectedState: "blocked" });
      }
      if (String(message).trim()) await runManager.addMessage(project.id, {
        session_id: restored.session_id, task_id: history.task_id, feedback_id: history.feedback_id || "",
        role: "user", kind: "intervention", content: String(message).trim()
      });
      await patchAutomation(next => {
        next.active_task = restored;
        next.stopped_executions = (next.stopped_executions || []).filter(item => !matches(item));
        const belongs = item => history.feedback_id ? item.feedback_id === history.feedback_id
          : !item.feedback_id && String(item.task_id) === String(history.task_id);
        next.recovery_items = next.recovery_items.filter(item => !belongs(item));
        next.attention_items = next.attention_items.filter(item => !belongs(item));
        if (feedback) {
          const item = next.acceptance_feedback_items.find(item => item.feedback_id === history.feedback_id);
          item.status = "running"; item.archived_at = ""; item.blocking_reason = "";
          item.progress = "正在恢复原执行"; item.updated_at = now();
        }
      });
      await startRuntimeForActiveTask({ taskOverride: String(message).trim(), explicitRecovery: true });
    }
    emit("automation.changed", { reason: `execution-${action}`, historyId });
    return getSnapshot();
  }

  async function stopCurrent(expectedExecutionId) {
    const store = await readStore();
    const active = store.automation.active_task;
    if (!active) throw new Error("No active execution to stop.");
    if (expectedExecutionId && active.execution_id !== expectedExecutionId) throw new Error("Auto 执行已变化，请刷新。");
    if (!active.run_id || !runManager.isRunActive?.(active.run_id)) {
      await applyExecutionDisposition(active, active.run_id, {
        state: "stopped", responsibility: "none", reason: "用户停止了执行，未完成事项已保留。"
      }, {});
      return getSnapshot();
    }
    await runManager.controlRun(active.run_id, { type: "interrupt" });
    if (!(await readStore()).automation.active_task) return getSnapshot();
    await addRecovery({
      type: "safe_stop_requested",
      task: active,
      message: "Runtime stop was requested. The remote task remains in progress until facts are reconciled.",
      actions: ["retry_sync", "retry_start", "mark_blocked"]
    });
    return getSnapshot();
  }

  async function handoffToCodexCli() {
    const store = await readStore();
    const active = store.automation.active_task;
    if (!active) throw new Error("No active task to hand off to Codex CLI.");
    if (["closeout_running", "completing", "awaiting_human", "waiting_external", "external_wait"].includes(active.phase)) {
      throw new Error(`The active task cannot switch to Codex CLI while phase=${active.phase}.`);
    }
    if (active.phase === "cli_handoff") return reopenCodexCli();

    const sourceRun = await getRunDetail(runManager, [], active.run_id, { projectId: active.local_project_id });
    const caseBinding = await resolveTaskCaseBinding(active, sourceRun);
    if (caseBinding.status === "conflict") {
      throw new Error("Codex CLI handoff was refused because authoritative Case bindings conflict.");
    }
    if (caseBinding.status !== "bound") {
      throw new Error("Codex CLI handoff is not available until the Agent selects or creates a Case and a trusted Runtime ledger write establishes the binding.");
    }

    await patchAutomation((automation) => {
      if (automation.active_task?.task_id === active.task_id) {
        automation.active_task.phase = "switching_to_cli";
        automation.active_task.cli_handoff_source_run_id = active.run_id || "";
      }
    });
    emit("automation.changed", { reason: "cli-handoff-stopping-runtime", taskId: active.task_id });

    try {
      if (active.run_id && runManager.isRunActive?.(active.run_id)) {
        await runManager.controlRun(active.run_id, { type: "interrupt" });
        const stopped = await waitForRunStop(active.run_id);
        if (!stopped) {
          throw new Error("Runtime did not stop within the safe handoff window; Codex CLI was not launched.");
        }
      }
      return launchCodexCliForActiveTask(active);
    } catch (error) {
      await addRecovery({
        type: "cli_handoff_failed",
        task: active,
        message: error.message,
        actions: ["retry_cli_handoff", "retry_start", "mark_blocked"]
      });
      return getSnapshot();
    }
  }

  async function reopenCodexCli() {
    const store = await readStore();
    const active = store.automation.active_task;
    if (!active || active.phase !== "cli_handoff") {
      throw new Error("The active task is not currently handed off to Codex CLI.");
    }
    try {
      return await launchCodexCliForActiveTask(active);
    } catch (error) {
      await addRecovery({
        type: "cli_handoff_failed",
        task: active,
        message: error.message,
        actions: ["retry_cli_handoff", "retry_start", "mark_blocked"]
      });
      return getSnapshot();
    }
  }

  async function resumeRuntimeFromCodexCli() {
    const store = await readStore();
    const active = store.automation.active_task;
    if (!active || !["cli_handoff", "recovery"].includes(active.phase)) {
      throw new Error("No Codex CLI handoff is available to return to Runtime.");
    }
    const outcome = await reconcileCanonicalCaseState({ allowAgentResume: true, requireCase: true });
    if (outcome === "agent_resumed" || outcome === "resolved" || outcome === "human") {
      return getSnapshot();
    }
    return getSnapshot();
  }

  async function confirmExternalDependency() {
    const store = await readStore();
    const active = store.automation.active_task;
    const attention = store.automation.attention_items.find((item) => String(item.task_id) === String(active?.task_id));
    if (!active || !["awaiting_human", "waiting_external"].includes(active.phase) || (active.intervention_kind !== "external_dependency" && attention?.kind !== "external_dependency")) {
      throw new Error("The active task is not awaiting confirmation for an external dependency.");
    }
    await patchAutomation((automation) => {
      if (automation.active_task?.task_id !== active.task_id) return;
      automation.active_task.phase = "starting";
      automation.active_task.auto_resume_token = now();
      automation.active_task.intervention_kind = "";
      automation.active_task.intervention_reason = "";
      automation.active_task.intervention_resume_condition = "";
      automation.active_task.intervention_started_at = "";
      automation.attention_items = automation.attention_items.filter((item) => item.task_id !== active.task_id);
      if (automation.active_task.execution_kind === "acceptance_feedback") {
        const item = automation.acceptance_feedback_items.find((entry) => entry.feedback_id === automation.active_task.feedback_id);
        if (item) {
          item.status = "running";
          item.progress = "人工已确认处理，正在重新检查外部依赖";
          item.blocking_reason = "";
          item.intervention_kind = "";
          item.updated_at = now();
        }
      }
    });
    const run = await startRuntimeForActiveTask();
    if (!run) return getSnapshot();
    emit("automation.changed", { reason: "external-dependency-confirmed", taskId: active.task_id, runId: run.id });
    return getSnapshot();
  }

  async function launchCodexCliForActiveTask(active) {
    const store = await readStore();
    const current = store.automation.active_task;
    if (!current || current.task_id !== active.task_id) throw new Error("The active task changed during CLI handoff.");
    const task = store.automation.snapshot.tasks.find((item) => String(item.id) === String(current.task_id));
    const project = store.projects.find((item) => item.id === current.local_project_id);
    if (!task || !project?.path) throw new Error("The local project binding or remote task snapshot is missing.");

    const sourceRun = await getRunDetail(runManager, [], current.run_id, { projectId: current.local_project_id });
    const caseBinding = await resolveTaskCaseBinding(current, sourceRun);
    if (caseBinding.status === "conflict") {
      throw new Error("Codex CLI handoff was refused because authoritative Case bindings conflict.");
    }
    if (caseBinding.status !== "bound") {
      throw new Error("Codex CLI handoff requires an authoritative task-to-Case binding.");
    }
    const caseId = caseBinding.case_id;
    const bindingFile = sourceRun?.scene_skill_binding_file || sourceRun?.run?.scene_skill_binding_file;
    const sceneSkillBinding = bindingFile ? await validateSceneSkillBinding(JSON.parse(await readFile(bindingFile, 'utf8'))) : null;
    const autoBinding = sourceRun?.result?.auto_binding || sourceRun?.activity?.auto_binding || current.auto_binding;
    let auto = null;
    if (autoBinding) {
      const capability = await resolveAutoCapability({ projectRoot: project.path, id: autoBinding.id, binding: sceneSkillBinding, expectedFingerprint: autoBinding.fingerprint });
      auto = { ...autoBinding, state_script: capability.script, instructions: capability.instructions };
    }
    const prompt = buildCodexCliHandoffPrompt({
      auto, caseId,
      sceneSkillBinding,
      taskTitle: taskDisplayTitle(task.content, task.title || current.task_title || current.task_id),
      taskIntent: buildAutomationTask(task)
    });
    if (!current.thread_id) throw new Error("The active task has no persisted Codex thread to resume in CLI.");
    await cliLauncher.launch({ projectPath: project.path, threadId: current.thread_id, prompt, yoloMode: store.settings?.codex?.yolo_mode === true });
    await patchAutomation((automation) => {
      if (automation.active_task?.task_id !== current.task_id) return;
      automation.active_task.phase = "cli_handoff";
      automation.active_task.case_id = caseId || "";
      automation.active_task.cli_handoff_at ||= now();
      automation.recovery_items = automation.recovery_items.filter((item) => (
        item.task_id !== current.task_id || !["cli_handoff_failed", "safe_stop_requested", "runtime_process_missing"].includes(item.type)
      ));
    });
    emit("automation.changed", { reason: "cli-handoff-started", taskId: current.task_id, caseId: caseId || "" });
    return getSnapshot();
  }

  async function waitForRunStop(runId) {
    if (typeof runManager.isRunActive !== "function") return true;
    const deadline = Date.now() + Math.max(0, safeStopTimeoutMs);
    while (runManager.isRunActive(runId) && Date.now() < deadline) {
      await wait(Math.min(100, Math.max(1, safeStopTimeoutMs)));
    }
    return !runManager.isRunActive(runId);
  }

  async function resolveRecovery({ recoveryId, action, message = "" }) {
    const store = await readStore();
    const recovery = store.automation.recovery_items.find((item) => item.id === recoveryId);
    if (!recovery) {
      throw new Error(`Unknown recovery item: ${recoveryId}`);
    }
    const availableActions = recoveryActionsForItem(recovery, store.automation.active_task);
    if (!availableActions.includes(action)) {
      throw new Error(`Recovery action ${action} is not allowed.`);
    }
    if (action === "retry_sync") {
      await removeRecovery(recoveryId);
      return sync();
    }
    if (action === "retry_start") {
      await runManager.authorizeRunRecovery?.(recovery.run_id || store.automation.active_task?.run_id, {
        projectId: store.automation.active_task?.local_project_id, taskId: store.automation.active_task?.task_id, executionId: store.automation.active_task?.execution_id
      });
      await patchAutomation((automation) => {
        if (automation.active_task) {
          automation.active_task.phase = "starting";
          automation.active_task.closeout_status = "pending";
          if (automation.active_task.execution_kind === "acceptance_feedback") {
            const item = automation.acceptance_feedback_items.find((entry) => entry.feedback_id === automation.active_task.feedback_id);
            if (item) {
              item.status = "running";
              item.progress = "正在重试验收问题执行";
              item.blocking_reason = "";
              item.updated_at = now();
            }
          }
        }
      });
      await startRuntimeForActiveTask({ recoveryId, explicitRecovery: true });
      return getSnapshot();
    }
    if (["retry_case_reuse", "retry_as_new_case"].includes(action)) {
      const active = store.automation.active_task;
      const task = store.automation.snapshot.tasks.find((item) => String(item.id) === String(recovery.task_id));
      if (!active || String(active.task_id) !== String(recovery.task_id) || !task) {
        throw new Error("The Case binding recovery item is not bound to the active task.");
      }
      await patchAutomation((automation) => {
        if (automation.active_task?.task_id !== active.task_id) return;
        automation.active_task.phase = "starting";
        automation.active_task.closeout_status = "pending";
      });
      await startRuntimeForActiveTask({
        recoveryId,
        taskOverride: buildCaseBindingRecoveryTask(task, action === "retry_case_reuse" ? "reuse" : "new_case")
      });
      return getSnapshot();
    }
    if (action === "feedback_continue") {
      const text = String(message || "").trim();
      if (!text) throw new Error("Recovery feedback is required.");
      const active = store.automation.active_task;
      if (!active || String(active.task_id) !== String(recovery.task_id)) {
        throw new Error("The recovery item is not bound to the active task.");
      }
      if (!active.thread_id) {
        throw new Error("Recovery feedback requires the task's persisted Agent thread.");
      }
      const project = store.projects.find((item) => item.id === active.local_project_id);
      const task = store.automation.snapshot.tasks.find((item) => String(item.id) === String(active.task_id));
      if (!project || !task) throw new Error("The recovery task or its local project binding is missing.");
      const session = await ensureTaskSession(active, task);
      const ready=briefReadiness(session,task.content);if(!ready.ready)throw Error(ready.reason);
      if(briefChanged(active,task))throw Error('待办正文已变化，请暂停讨论并明确恢复后再执行。');
      active.brief_snapshot ||= session.brief_authorized_snapshot || briefSnapshot(task.content,session,now());
      if(briefChanged(active,task))throw Error('已授权排队的正文版本已变化，请重新核对并启动 Auto。');
      await patchAutomation(a=>{if(a.active_task?.execution_id===active.execution_id)a.active_task.brief_snapshot=active.brief_snapshot;});

      const sourceRun = await getRunDetail(runManager, [], recovery.run_id || active.run_id, { projectId: active.local_project_id });
      await runManager.authorizeRunRecovery?.(recovery.run_id || active.run_id);
      await patchAutomation((automation) => {
        if (automation.active_task?.task_id === active.task_id) automation.active_task.phase = "starting";
      });
      try {
        const nextRun = await runManager.startRun({
          projectId: project.id,
          sessionId: session.id,
          taskId: active.task_id,
          task: text,
          threadId: active.thread_id,
          runtimeContext: {
            ...continuationContext(active, store.automation.snapshot.tasks.find((item) => String(item.id) === String(active.task_id))),
            kind: "recovery_feedback",
            recovery_id: recovery.id,
            recovery_type: recovery.type,
            source_run_id: sourceRun?.id || recovery.run_id || active.run_id || "",
            source_result_ref: sourceRun?.result_file || "",
            source_activity_ref: sourceRun?.activity_file || ""
          },
          adapter: "codex-app-server",
          approvalPolicy: "on-request",
          continuationPolicy: "automatic",
          ...lifecycleRunInput(lifecycleContextFromActive(active))
        });
        await runManager.addMessage(project.id, {
          session_id: session.id,
          role: "user",
          ...continuationContext(active, store.automation.snapshot.tasks.find((item) => String(item.id) === String(active.task_id))),
            kind: "recovery_feedback",
          content: text,
          run_id: nextRun.id,
          task_id: active.task_id
        });
        await patchAutomation((automation) => {
          if (automation.active_task?.task_id !== active.task_id) return;
          automation.active_task.phase = "running";
          automation.active_task.run_id = nextRun.id;
          automation.active_task.thread_id = nextRun.thread_id || active.thread_id;
          automation.recovery_items = automation.recovery_items.filter((item) => item.id !== recoveryId);
        });
        emit("automation.changed", { reason: "recovery-feedback-submitted", taskId: active.task_id, runId: nextRun.id });
        return getSnapshot();
      } catch (error) {
        await patchAutomation((automation) => {
          if (automation.active_task?.task_id === active.task_id) automation.active_task.phase = "recovery";
        });
        throw error;
      }
    }
    if (action === "retry_cli_handoff") {
      await removeRecovery(recoveryId);
      return launchCodexCliForActiveTask(store.automation.active_task);
    }
    if (action === "retry_complete") {
      await completeRemoteTask();
      return getSnapshot();
    }
    if (action === "retry_closeout") {
      await runManager.authorizeRunRecovery?.(recovery.run_id || store.automation.active_task?.run_id);
      await removeRecovery(recoveryId);
      await startSameThreadCloseout({ explicitRecovery: true });
      return getSnapshot();
    }
    if (action === "accept_server_state") {
      const taskId = recovery.task_id || store.automation.active_task?.task_id;
      await patchAutomation((automation) => {
        if (automation.active_task?.task_id === taskId) automation.active_task = null;
        automation.attention_items = automation.attention_items.filter((item) => item.task_id !== taskId);
        automation.recovery_items = automation.recovery_items.filter((item) => item.task_id !== taskId);
      });
      return sync();
    }
    if (action === "mark_blocked") {
      const taskId = recovery.task_id || store.automation.active_task?.task_id;
      if (store.automation.active_task?.execution_kind === "acceptance_feedback") {
        const feedbackId = store.automation.active_task.feedback_id;
        await patchAutomation((automation) => {
          const item = automation.acceptance_feedback_items.find((entry) => entry.feedback_id === feedbackId);
          if (item) {
            item.status = "blocked";
            item.progress = recovery.message || "验收问题执行已阻塞";
            item.blocking_reason = item.progress;
            item.updated_at = now();
          }
          automation.active_task = null;
          automation.attention_items = automation.attention_items.filter((entry) => entry.feedback_id !== feedbackId);
          automation.recovery_items = automation.recovery_items.filter((entry) => entry.id !== recoveryId && entry.feedback_id !== feedbackId);
        });
        emit("automation.changed", { reason: "acceptance-feedback-blocked", feedbackId, taskId });
        await maybeStartNext();
        return getSnapshot();
      }
      await updateTaskState({ taskId, state: "blocked" });
      await patchAutomation((automation) => {
        automation.active_task = null;
        automation.attention_items = [];
        automation.recovery_items = automation.recovery_items.filter((item) => item.id !== recoveryId && item.task_id !== taskId);
      });
      return sync();
    }
    throw new Error(`Unsupported recovery action: ${action}`);
  }

  async function maybeStartNext() {
    if (dispatchPromise) {
      return dispatchPromise;
    }
    dispatchPromise = (async () => {
      const store = await readStore();
      const automation = store.automation;
      if ((!automation.enabled && !Object.keys(automation.requested_tasks || {}).length)
        || automation.queue_paused
        || automation.active_task
        || automation.attention_items.length > 0
        || automation.recovery_items.length > 0
        || !["healthy", "degraded"].includes(automation.snapshot.source_status)) {
        return null;
      }
      const localIndex = new Map(store.projects.map((project) => [String(project.id), project]));
      const projectIndex = new Map(automation.snapshot.projects.map((project) => [String(project.id), project]));
      const queue = buildQueue(automation.snapshot.tasks, automation, projectIndex, localIndex);
      const feedbackQueue = buildAcceptanceFeedbackQueue(automation.acceptance_feedback_items);
      const selection = selectNextExecution(automation.enabled ? queue : queue.filter(task => automation.requested_tasks?.[task.id]), automation.enabled ? feedbackQueue : []);
      if (!selection) {
        return null;
      }
      if (selection.kind === "acceptance_feedback") {
        return startAcceptanceFeedbackExecution(selection.item);
      }
      const candidate = selection.item;
      const lifecycleContext = await startTodoLifecycleTrace(candidate);
      const claimSpan = startTodoLifecycleSpan(lifecycleContext, {
        name: "work_sync.claim",
        category: "work_sync",
        cost_center: "external",
        attributes: { task_id: candidate.id, project_id: candidate.project_id }
      });
      try {
        const readinessSpan = startTodoLifecycleSpan(lifecycleContext, {
          name: "runtime.readiness_preflight",
          category: "desktop",
          cost_center: "orchestration",
          attributes: { task_id: candidate.id, project_id: candidate.project_id }
        });
        try {
          await setupReadinessPreflight(candidate.local_project_path);
          await runManager.preflightRun?.({
            projectId: candidate.local_project_id,
            task: buildAutomationTask(candidate),
            adapter: "codex-app-server"
          });
          endTodoLifecycleSpan(lifecycleContext, readinessSpan, { status: "ok" });
        } catch (error) {
          endTodoLifecycleSpan(lifecycleContext, readinessSpan, { status: "error", error });
          endTodoLifecycleSpan(lifecycleContext, claimSpan, { status: "error", error });
          await finishTodoLifecycleTrace(lifecycleContext, { status: "error", error });
          await addRecovery({
            type: "readiness_failed",
            task: candidate,
            message: error.message,
            actions: ["retry_sync"],
            freezeScope: "lane",
            cause: error
          });
          return null;
        }
        const updateSpan = startTodoLifecycleSpan(lifecycleContext, {
          parent_span_id: claimSpan?.span_id,
          name: "work_sync.mark_in_progress",
          category: "work_sync",
          cost_center: "external"
        });
        let claimed;
        try {
          claimed = await workSync.updateTaskState({ taskId: candidate.id, state: "in_progress", expectedState: "pending" });
          endTodoLifecycleSpan(lifecycleContext, updateSpan, { status: "ok" });
        } catch (error) {
          endTodoLifecycleSpan(lifecycleContext, updateSpan, { status: "error", error });
          throw error;
        }
        await patchAutomation((next) => {
          next.stopped_executions = (next.stopped_executions || []).filter((item) => String(item.task_id) !== String(claimed.id) || String(item.project_id) !== String(claimed.project_id));
          next.active_task = {
            task_id: claimed.id,
            project_id: claimed.project_id,
            customer_feedback_id: String(claimed.source_feedback_id ?? candidate.source_feedback_id ?? "").trim(),
            task_title: taskDisplayTitle(claimed.content, claimed.title || claimed.id),
            local_project_id: candidate.local_project_id,
            local_project_path: candidate.local_project_path,
            server_version: claimed.version,
            phase: "starting",
            intervention_kind: "",
            intervention_reason: "",
            intervention_resume_condition: "",
            intervention_started_at: "",
            case_id: "",
            case_status: "unbound",
            case_resolved_at: "",
            case_binding_source: "",
            case_binding_run_id: "",
            case_bound_at: "",
            thread_id: "",
            thread_bound_at: "",
            last_compaction_turn_id: "",
            closeout_status: "pending",
            closeout_completed_at: "",
            remote_completion_status: "pending",
            run_id: "",
            session_id: "",
            claimed_at: now(),
            started_at: "",
            lifecycle_trace_id: lifecycleContext?.trace_id || "",
            lifecycle_root_span_id: lifecycleContext?.root_span_id || "",
            lifecycle_events_file: lifecycleContext?.events_file || "",
            lifecycle_summary_file: lifecycleContext?.summary_file || ""
          };
        });
        endTodoLifecycleSpan(lifecycleContext, claimSpan, {
          status: "ok",
          attributes: { remote_state: claimed.state || "in_progress" }
        });
        emit("automation.changed", { reason: "task-claimed", taskId: claimed.id });
        return startRuntimeForActiveTask();
      } catch (error) {
        endTodoLifecycleSpan(lifecycleContext, claimSpan, { status: "error", error });
        await finishTodoLifecycleTrace(lifecycleContext, { status: "error", error });
        if (["version_conflict", "conflict", "not_found"].includes(error?.code)) {
          emit("automation.claim-conflict", { taskId: candidate.id });
          await addRecovery({
            type: "claim_failed",
            task: candidate,
            message: error.message,
            actions: ["retry_sync"],
            freezeScope: "lane",
            cause: error
          });
          return null;
        }
        await addRecovery({
          type: "claim_failed",
          task: candidate,
          message: error.message,
          actions: ["retry_sync"],
          freezeScope: "lane",
          cause: error
        });
        return null;
      }
    })();
    try {
      return await dispatchPromise;
    } finally {
      dispatchPromise = null;
    }
  }

  async function startAcceptanceFeedbackExecution(candidate) {
    const store = await readStore();
    const current = store.automation.acceptance_feedback_items.find((item) => item.feedback_id === candidate.feedback_id);
    if (!current || current.status !== "queued") return null;
    const sourceTask = store.automation.snapshot.tasks.find((task) => String(task.id) === String(current.source_task_id));
    const project = store.projects.find((item) => String(item.id) === String(current.local_project_id));
    if (!sourceTask || sourceTask.state !== "completed" || !project
      || !current.session_id || !current.thread_id || !current.message_id) {
      await patchAutomation((automation) => {
        const item = automation.acceptance_feedback_items.find((entry) => entry.feedback_id === current.feedback_id);
        if (!item) return;
        item.status = "blocked";
        item.progress = "缺少可恢复的来源待办、会话、thread 或用户消息";
        item.blocking_reason = item.progress;
        item.updated_at = now();
      });
      emit("automation.changed", { reason: "acceptance-feedback-blocked", feedbackId: current.feedback_id });
      return null;
    }
    let leaseEstablished = false;
    try {
      await setupReadinessPreflight(project.path);
      await runManager.preflightRun?.({
        projectId: current.local_project_id,
        task: current.original_feedback,
        adapter: "codex-app-server"
      });
      await patchAutomation((automation) => {
        const item = automation.acceptance_feedback_items.find((entry) => entry.feedback_id === current.feedback_id);
        if (!item || item.status !== "queued" || automation.active_task) return;
        item.status = "running";
        item.progress = "正在启动新 Run";
        item.updated_at = now();
        automation.active_task = feedbackActiveExecution(item, project);
      });
      const refreshed = await readStore();
      if (refreshed.automation.active_task?.feedback_id !== current.feedback_id) return null;
      leaseEstablished = true;
      emit("automation.changed", { reason: "acceptance-feedback-starting", feedbackId: current.feedback_id });
      return startRuntimeForActiveTask();
    } catch (error) {
      if (leaseEstablished) return null;
      await patchAutomation((automation) => {
        const item = automation.acceptance_feedback_items.find((entry) => entry.feedback_id === current.feedback_id);
        if (!item) return;
        item.status = "blocked";
        item.progress = error.message;
        item.blocking_reason = error.message;
        item.updated_at = now();
        if (!automation.active_task) {
          automation.active_task = feedbackActiveExecution(item, project, { phase: "recovery" });
        }
        automation.recovery_items = upsertById(automation.recovery_items, {
          id: `RECOVERY-feedback-start-failed-${item.feedback_id}`,
          type: "feedback_start_failed",
          task_id: item.source_task_id,
          project_id: item.source_project_id,
          run_id: item.current_run_id || "",
          feedback_id: item.feedback_id,
          message: error.message,
          freeze_scope: "global",
          responsibility: "operator",
          actions: ["retry_start", "mark_blocked"],
          created_at: now()
        });
      });
      emit("automation.changed", { reason: "acceptance-feedback-start-failed", feedbackId: current.feedback_id });
      return null;
    }
  }

  async function startRuntimeForActiveTask({ recoveryId = "", taskOverride = "", explicitRecovery = false } = {}) {
    const store = await readStore();
    const active = store.automation.active_task;
    if (!active) {
      return null;
    }
    const project = store.projects.find((item) => item.id === active.local_project_id);
    const task = store.automation.snapshot.tasks.find((item) => item.id === active.task_id);
    if (!project || !task) {
      await addRecovery({
        type: "start_failed",
        task: active,
        message: "The local project binding or remote task snapshot is missing.",
        actions: ["retry_sync", "mark_blocked"],
        replaceRecoveryIds: recoveryId ? [recoveryId] : []
      });
      return null;
    }
    const lifecycleContext = lifecycleContextFromActive(active);
    const startSpan = startTodoLifecycleSpan(lifecycleContext, {
      name: "desktop.runtime_start",
      category: "desktop",
      cost_center: "orchestration",
      attributes: { task_id: active.task_id, project_id: active.project_id }
    });
    try {
      const session = await ensureTaskSession(active, task);
      const ready=briefReadiness(session,task.content);if(!ready.ready)throw Error(ready.reason);
      if(briefChanged(active,task))throw Error('待办正文已变化，请暂停讨论并明确恢复后再执行。');
      active.brief_snapshot ||= session.brief_authorized_snapshot || briefSnapshot(task.content,session,now());
      if(briefChanged(active,task))throw Error('已授权排队的正文版本已变化，请重新核对并启动 Auto。');
      await patchAutomation(a=>{if(a.active_task?.execution_id===active.execution_id)a.active_task.brief_snapshot=active.brief_snapshot;});

      await runManager.updateDesktopStore(store=>{const s=(store.sessions?.[project.id]||[]).find(v=>v.id===session.id);if(s)delete s.brief_authorized_snapshot;return store;});
      if (!active.started_at && active.execution_kind !== "acceptance_feedback") {
        await runManager.addMessage(project.id, {
          session_id: session.id,
          role: "user",
          kind: "automation-task",
          content: task.content ?? task.title ?? "",
          task_id: active.task_id
        });
      }
      const checkpoint = isExecutionCheckpoint(active.execution_checkpoint) ? active.execution_checkpoint : null;
      const closeoutOnly = checkpoint ? checkpoint.phase === 'closeout'
        : active.phase === "closeout_starting" || active.closeout_status === "running";
      const caseBinding = persistedCaseBinding(active);
      if (closeoutOnly && caseBinding.status !== "bound") {
        throw new Error("Task closeout requires an authoritative task-to-Case binding from a trusted Runtime ledger write.");
      }
      const recoveryContext = value => explicitRecovery ? {
        ...value, auto_resume_token: now(), auto_recovery: {
          execution_id: active.execution_id,
          from_fingerprint: active.auto_binding?.fingerprint || '', requested_at: now()
        }
      } : value;
      const run = await runManager.startRun({
        projectId: project.id,
        sessionId: session.id,
        taskId: active.task_id,
        task: taskOverride || (active.execution_kind === "acceptance_feedback"
          ? buildAcceptanceFeedbackTask(store.automation.acceptance_feedback_items.find((item) => item.feedback_id === active.feedback_id))
          : buildAutomationTask(task)),
        threadId: active.thread_id || "",
        runtimeContext: recoveryContext(checkpoint ? {
          ...continuationContext(active, task), closeout_only: closeoutOnly,
          ...(active.execution_kind === 'acceptance_feedback' ? acceptanceFeedbackRuntimeContext(store.automation.acceptance_feedback_items.find((item) => item.feedback_id === active.feedback_id)) : {})
        } : closeoutOnly
          ? active.execution_kind === "acceptance_feedback"
            ? { ...continuationContext(active, task), closeout_only: true, case_id: caseBinding.case_id, kind: "acceptance_feedback", feedback_id: active.feedback_id }
            : { ...continuationContext(active, task), closeout_only: true, case_id: caseBinding.case_id }
          : active.execution_kind === "acceptance_feedback"
            ? { ...continuationContext(active, store.automation.snapshot.tasks.find((item) => String(item.id) === String(active.task_id))), ...acceptanceFeedbackRuntimeContext(store.automation.acceptance_feedback_items.find((item) => item.feedback_id === active.feedback_id)) }
            : continuationContext(active, task)),
        adapter: "codex-app-server",
        approvalPolicy: "on-request",
        continuationPolicy: "automatic",
        ...lifecycleRunInput(lifecycleContext)
      });
      await patchAutomation((automation) => {
        if (!automation.active_task || automation.active_task.task_id !== active.task_id) return;
        automation.active_task.run_id = run.id;
        automation.active_task.thread_id = run.thread_id || automation.active_task.thread_id || "";
        automation.active_task.phase = closeoutOnly ? "closeout_running" : "running";
        automation.active_task.started_at = now();
        if (recoveryId) {
          automation.recovery_items = automation.recovery_items.filter((item) => item.id !== recoveryId);
        }
        if (automation.active_task.execution_kind === "acceptance_feedback") {
          const item = automation.acceptance_feedback_items.find((entry) => entry.feedback_id === automation.active_task.feedback_id);
          if (item) {
            item.current_run_id = run.id;
            item.status = "running";
            item.progress = closeoutOnly ? "正在完成同线程 Git 收尾" : "Agent 正在处理验收问题";
            item.updated_at = now();
          }
        }
      });
      endTodoLifecycleSpan(lifecycleContext, startSpan, { status: "ok", attributes: { run_id: run.id } });
      emit("automation.changed", { reason: "runtime-started", taskId: active.task_id, runId: run.id });
      return run;
    } catch (error) {
      endTodoLifecycleSpan(lifecycleContext, startSpan, { status: "error", error });
      await addRecovery({
        type: "start_failed",
        task: active,
        message: error.message,
        actions: ["retry_start", "mark_blocked"],
        replaceRecoveryIds: recoveryId ? [recoveryId] : []
      });
      return null;
    }
  }

  async function handleRunEvent(event) {
    if (event.type !== "run.finished") {
      return;
    }
    const store = await readStore();
    const active = store.automation.active_task;
    if (!active || active.run_id !== event.runId) {
      return;
    }
    return consumeFinishedRun(active, event);
  }

  async function consumeFinishedRun(active, event, { allowRemoteCompletion = true } = {}) {
    if(await guardBriefChange())return "blocked";
    if(active.brief_revalidation_required){
      const status=event.result?.auto_status,binding=event.result?.auto_binding;
      if(status?.valid&&status.disposition==='completed'&&binding?.goal_version===status.goal_version&&status.goal_version!==active.previous_auto_goal_version){
        await patchAutomation(a=>{if(a.active_task?.run_id===event.runId)a.active_task.brief_revalidation_required=false;});
      }
    }
    const eventThreadId = String(event.result?.thread_id || "");
    if (eventThreadId && eventThreadId !== active.thread_id) {
      await patchAutomation((automation) => {
        if (automation.active_task?.run_id !== event.runId) return;
        automation.active_task.thread_id = eventThreadId;
        automation.active_task.thread_bound_at ||= now();
      });
    }
    const caseBinding = await resolveTaskCaseBinding(active, {
      id: event.runId,
      activity: event.activity,
      result: event.result
    });
    if (caseBinding.status === "conflict") return;
    if (active.execution_kind === "acceptance_feedback" && caseBinding.status === "bound") {
      await patchAutomation((automation) => {
        const item = automation.acceptance_feedback_items.find((entry) => entry.feedback_id === active.feedback_id);
        if (!item) return;
        item.current_case_id = caseBinding.case_id;
        item.current_run_id = event.runId;
        item.updated_at = now();
      });
    }
    if (active.cli_handoff_source_run_id === event.runId
      && ["switching_to_cli", "cli_handoff", "recovery"].includes(active.phase)) return;
    active = (await readStore()).automation.active_task || active;
    const handoff = executionHandoff({ result: event.result, activity: event.activity });
    const disposition = executionOutcome({ result: event.result, activity: event.activity, status: event.status });
    if (await applyExecutionDisposition(active, event.runId, disposition, handoff)) return disposition.state;
    if (disposition.state === "continue") return "continue";
    const caseComplete = disposition.state === "completed";
    if (active.decision_feedback_only && event.status === 'completed' && caseComplete) {
      // Feedback correction is separate from task delivery and remote acceptance.
      await patchAutomation(automation => {
        if (automation.active_task?.run_id !== event.runId) return;
        automation.stopped_executions = upsertById(automation.stopped_executions || [], {
          ...automation.active_task, id: active.execution_id, phase: 'completed',
          decision_feedback_completed_at: now(), stopped_at: now()
        });
        if(active.feedback_id){const item=automation.acceptance_feedback_items.find(f=>f.feedback_id===active.feedback_id);if(item){item.status='resolved';item.progress='决策反馈处理已结束';item.updated_at=now();}}
        automation.active_task = null;
      });
      return 'completed';
    }
    if (event.status === "completed" && caseComplete) {
      if (caseBinding.status !== "bound") {
        await addRecovery({
          type: "case_binding_missing",
          task: active,
          message: "Runtime reported completion without an authoritative task-to-Case binding from a trusted ledger write.",
          actions: caseBindingRecoveryActions()
        });
        return;
      }
      const closeout = selectTaskCloseoutResult(event);
      if (closeout?.status === "completed") {
        if (active.execution_kind === "acceptance_feedback") {
          await finishAcceptanceFeedback(active, event, closeout);
          return;
        }
        await markCloseoutCompleted(active, event.runId, closeout);
        const refreshed = await readStore();
        if (allowRemoteCompletion && isRemoteSourceReady(refreshed.automation.snapshot.source_status)) await completeRemoteTask({ syncAfter: false });
      } else {
        await startSameThreadCloseout();
      }
      return "completed";
    }
    const closeoutFailed = active.execution_checkpoint?.phase === 'closeout'
      || ["closeout_starting", "closeout_running"].includes(active.phase);
    const message = event.activity?.error || disposition.reason || `Runtime finished with status ${event.status}.`;
    const classifiedRecovery = classifyRuntimeRecovery({ message, closeoutFailed });
    const recoveryType = classifiedRecovery.type;
    const current = await readStore();
    if (current.automation.recovery_items.some((item) => item.task_id === active.task_id
      && item.type === recoveryType && item.message === message)) return 'failed';
    await addRecovery({
      type: recoveryType, task: active,
      message,
      responsibility: classifiedRecovery.responsibility || disposition.responsibility,
      actions: classifiedRecovery.actions
    });
    return "failed";
  }

  async function startSameThreadCloseout({ explicitRecovery = false } = {}) {
    if(await guardBriefChange())return null;
    const store = await readStore();
    const active = store.automation.active_task;
    if (!active) return null;
    if (active.closeout_status === "completed" || active.brief_revalidation_required) return null;
    const caseBinding = persistedCaseBinding(active);
    if (caseBinding.status !== "bound") {
      await addRecovery({
        type: "case_binding_missing",
        task: active,
        message: "Git closeout was refused because this task has no authoritative Case binding.",
        actions: caseBindingRecoveryActions()
      });
      return null;
    }
    if (!active.thread_id) {
      const binding = await runManager.getTaskThreadBinding?.(active.local_project_id, active.task_id);
      if (binding?.threadId) {
        active.thread_id = String(binding.threadId);
        await patchAutomation((automation) => {
          if (automation.active_task?.task_id === active.task_id) {
            automation.active_task.thread_id = active.thread_id;
            automation.active_task.thread_bound_at ||= binding.boundAt || now();
          }
        });
      }
    }
    if (!active.thread_id) {
      await addRecovery({
        type: "thread_binding_missing",
        task: active,
        message: "The resolved task has no persisted Codex thread id for same-thread Git closeout.",
        actions: ["retry_start", "mark_blocked"]
      });
      return null;
    }
    const lifecycleContext = lifecycleContextFromActive(active);
    const startSpan = startTodoLifecycleSpan(lifecycleContext, {
      name: "desktop.same_thread_closeout_start",
      category: "desktop",
      cost_center: "closeout",
      attributes: { task_id: active.task_id }
    });
    await patchAutomation((automation) => {
      if (automation.active_task?.task_id === active.task_id) {
        automation.active_task.phase = "closeout_starting";
        automation.active_task.closeout_status = "running";
      }
    });
    try {
      const run = await startRuntimeForActiveTask({ explicitRecovery });
      if (!run) throw new Error("Same-thread closeout Runtime did not start.");
      endTodoLifecycleSpan(lifecycleContext, startSpan, { status: "ok", attributes: { run_id: run.id } });
      emit("automation.changed", { reason: "same-thread-closeout-started", taskId: active.task_id, runId: run.id });
      return run;
    } catch (error) {
      endTodoLifecycleSpan(lifecycleContext, startSpan, { status: "error", error });
      await patchAutomation((automation) => {
        if (automation.active_task?.task_id === active.task_id) automation.active_task.closeout_status = "failed";
      });
      await addRecovery({
        type: "closeout_start_failed",
        task: active,
        message: error.message,
        actions: ["retry_closeout", "mark_blocked"]
      });
      return null;
    }
  }

  async function finishAcceptanceFeedback(active, event, result) {
    await patchAutomation((automation) => {
      const item = automation.acceptance_feedback_items.find((entry) => entry.feedback_id === active.feedback_id);
      if (!item) return;
      if(active.auto_binding?.decision_collaboration?.protocol==='arcorbit-decision/v1')automation.stopped_executions=upsertById(automation.stopped_executions||[],{...active,id:active.execution_id,phase:'completed',stopped_at:now()});
      item.status = "resolved";
      item.progress = "验收问题已解决";
      item.current_run_id = event.runId;
      item.current_case_id = active.case_id || item.current_case_id;
      item.result = result?.outcome || "completed";
      item.evidence = [...new Set([...item.evidence, result?.commit_hash || "", item.current_case_id || ""].filter(Boolean))];
      item.resolved_at = now();
      item.updated_at = item.resolved_at;
      automation.active_task = null;
      automation.attention_items = automation.attention_items.filter((entry) => entry.feedback_id !== active.feedback_id && entry.task_id !== active.task_id);
      automation.recovery_items = automation.recovery_items.filter((entry) => entry.feedback_id !== active.feedback_id);
    });
    emit("automation.changed", { reason: "acceptance-feedback-resolved", feedbackId: active.feedback_id, taskId: active.task_id });
    await maybeStartNext();
  }

  async function completeRemoteTask(options = {}) {
    // Projection changes can re-enter completion while the remote write is pending.
    // Do not await the owner here: it may itself be awaiting that projection event.
    if (completionInFlight) return null;
    completionInFlight = true;
    try {
      return await completeRemoteTaskOnce(options);
    } finally {
      completionInFlight = false;
    }
  }

  function sameCompletionExecution(current, expected) {
    return Boolean(current && expected && ["task_id", "project_id", "execution_id", "run_id", "case_id"]
      .every(key => String(current[key] || "") === String(expected[key] || "")));
  }

  async function completeRemoteTaskOnce({ syncAfter = true } = {}) {
    if(await guardBriefChange())return null;
    let store = await readStore();
    const active = store.automation.active_task;
    if (!active) return null;
    if(active.brief_revalidation_required)return null;
    const caseBinding = persistedCaseBinding(active);
    if (caseBinding.status !== "bound") {
      await addRecovery({
        type: "case_binding_missing",
        requireCurrentExecution: true,
        task: active,
        message: "Remote completion was refused because this task has no authoritative Case binding.",
        actions: caseBindingRecoveryActions()
      });
      return null;
    }
    let canonicalCase = null;
    try {
      if (typeof runManager.getProjectCaseState === "function") {
        canonicalCase = await runManager.getProjectCaseState(active.local_project_id, caseBinding.case_id);
      }
    } catch {
      canonicalCase = null;
    }
    if (!isCanonicalCaseResolved(canonicalCase)) {
      await addRecovery({
        type: "case_not_resolved",
        requireCurrentExecution: true,
        task: active,
        message: `Remote completion was refused because canonical Case ${caseBinding.case_id} is not resolved.`,
        actions: ["retry_sync", "retry_start", "mark_blocked"]
      });
      return null;
    }
    store = await readStore();
    if (!sameCompletionExecution(store.automation.active_task, active)
      || store.automation.active_task.brief_revalidation_required) return null;
    const awaitingConfirmation = store.automation.active_task.remote_completion_status === "awaiting_sync";
    const confirmationReady = isRemoteSourceReady(store.automation.snapshot.source_status)
      && !(store.automation.snapshot.errors || []).some(error => error.section !== "tags"
        && (!error.project_id || String(error.project_id) === String(active.project_id)));
    const observedCompletion = confirmationReady
      ? store.automation.snapshot.tasks.find(task => String(task.id) === String(active.task_id) && String(task.project_id) === String(active.project_id) && task.state === "completed")
      : null;
    if (awaitingConfirmation && !observedCompletion) return null;
    const lifecycleContext = lifecycleContextFromActive(active);
    const completionSpan = startTodoLifecycleSpan(lifecycleContext, {
      name: "work_sync.complete",
      category: "work_sync",
      cost_center: "external",
      attributes: { task_id: active.task_id, project_id: active.project_id }
    });
    let claimed = false;
    await patchAutomation((automation) => {
      if (sameCompletionExecution(automation.active_task, active) && !automation.active_task.brief_revalidation_required) {
        claimed = true;
        automation.active_task.phase = "completing";
        automation.active_task.remote_completion_status = "writing";
      }
    });
    if (!claimed) return null;
    try {
      const updateSpan = startTodoLifecycleSpan(lifecycleContext, {
        parent_span_id: completionSpan?.span_id,
        name: "work_sync.mark_completed",
        category: "work_sync",
        cost_center: "external"
      });
      let completed;
      try {
        completed = observedCompletion || await workSync.updateTaskState({ taskId: active.task_id, state: "completed", expectedState: "in_progress" });
        endTodoLifecycleSpan(lifecycleContext, updateSpan, { status: "ok" });
      } catch (error) {
        endTodoLifecycleSpan(lifecycleContext, updateSpan, { status: "error", error });
        throw error;
      }
      let finalized = false;
      await patchAutomation((automation) => {
        if (!sameCompletionExecution(automation.active_task, active)) return;
        finalized = true;
        if(active.auto_binding?.decision_collaboration?.protocol==='arcorbit-decision/v1')automation.stopped_executions=upsertById(automation.stopped_executions||[],{...active,id:active.execution_id,phase:'completed',stopped_at:now()});
        automation.recent_completions.unshift({
          task_id: completed.id,
          ...(active.brief_snapshot?.scheduled_run_id ? { scheduled_run_id: active.brief_snapshot.scheduled_run_id } : {}),
          execution_id: active.execution_id,
          started_at: active.started_at || active.claimed_at || "",
          project_id: completed.project_id,
          title: taskDisplayTitle(completed.content, completed.title || completed.id),
          run_id: active.run_id,
          case_id: active.case_id || "",
          thread_id: active.thread_id || "",
          local_project_id: active.local_project_id,
          session_id: active.session_id || "",
          completed_at: now(),
          lifecycle_trace_id: active.lifecycle_trace_id || "",
          lifecycle_events_file: active.lifecycle_events_file || "",
          lifecycle_summary_file: active.lifecycle_summary_file || ""
        });
        automation.active_task = null;
        automation.attention_items = automation.attention_items.filter((item) => item.task_id !== active.task_id);
        automation.recovery_items = automation.recovery_items.filter((item) => item.task_id !== active.task_id);
      });
      endTodoLifecycleSpan(lifecycleContext, completionSpan, { status: "ok", attributes: { remote_state: "completed" } });
      if (!finalized) return completed;
      const lifecycleSummary = await finishTodoLifecycleTrace(lifecycleContext, {
        status: "ok",
        attributes: { task_id: active.task_id, final_state: "completed" }
      });
      if (lifecycleSummary) {
        await patchAutomation((automation) => {
          const completion = automation.recent_completions.find((item) => String(item.task_id) === String(active.task_id));
          if (completion) completion.lifecycle_summary = compactLifecycleSummary(lifecycleSummary);
        });
      }
      emit("automation.changed", { reason: "task-completed", taskId: completed.id });
      if (syncAfter) {
        await sync();
      }
      return completed;
    } catch (error) {
      endTodoLifecycleSpan(lifecycleContext, completionSpan, { status: "error", error });
      await patchAutomation((automation) => {
        if (sameCompletionExecution(automation.active_task, active)) {
          automation.active_task.remote_completion_status = error?.details?.remote_committed === true ? "awaiting_sync" : "failed";
        }
      });
      await addRecovery({
        type: "completion_writeback_failed",
        requireCurrentExecution: true,
        task: active,
        message: error.message,
        actions: error?.details?.remote_committed === true ? ["retry_sync"] : ["retry_sync", "retry_complete", "mark_blocked"]
      });
      return null;
    }
  }

  async function reconcileDetachedRunCompletion({ allowRemoteCompletion = true } = {}) {
    const store = await readStore();
    const active = store.automation.active_task;
    if (["switching_to_cli", "cli_handoff"].includes(active?.phase)) return null;
    if (!active?.run_id || runManager.isRunActive?.(active.run_id)) return null;

    const latest = await getRunDetail(runManager, [], active.run_id, { projectId: active.local_project_id });
    if (!latest) return null;

    if (!["completed", "failed", "aborted"].includes(latest.status)) {
      await resolveTaskCaseBinding(active, latest);
      return null;
    }
    const result = await runManager.readRunResult?.(latest.id).catch(() => null) || latest.result;
    if (!result && !latest.activity?.ledger_stage && !selectTaskCloseoutResult(latest) && !checkpointFromRun(latest)
      && !Object.keys(executionHandoff(latest)).length) return null;
    return consumeFinishedRun(active, { runId: latest.id, status: latest.status, activity: latest.activity, result }, { allowRemoteCompletion });
  }

  async function reconcileCanonicalCaseState({ allowAgentResume = false, requireCase = false, allowRemoteCompletion = true } = {}) {
    if (typeof runManager.getProjectCaseState !== "function") return "unsupported";
    const store = await readStore();
    const active = store.automation.active_task;
    if (!active || ["closeout_running", "completing"].includes(active.phase)) return "not_applicable";
    if(active.brief_revalidation_required)return "awaiting_current_goal_handoff";
    if(active.decision_feedback_resume)return "awaiting_decision_feedback_handoff";
    if (active.phase === "switching_to_cli") return "handoff_in_progress";
    if (active.run_id && runManager.isRunActive?.(active.run_id) && active.phase !== "cli_handoff") return "runtime_active";

    const run = await getRunDetail(runManager, [], active.run_id, { projectId: active.local_project_id });
    const caseBinding = await resolveTaskCaseBinding(active, run);
    if (caseBinding.status === "conflict") return "conflict";
    if (caseBinding.status !== "bound") {
      if (requireCase || active.phase === "cli_handoff") {
        await addRecovery({
          type: "case_reconciliation_failed",
          task: active,
          message: "No authoritative Case binding exists for this active task. Runtime will not infer identity from repository contents, an old Run cache, or terminal state.",
          actions: ["retry_cli_handoff", "retry_start", "mark_blocked"]
        });
        return "missing";
      }
      return "unbound";
    }
    const autoBinding = run?.result?.auto_binding || run?.activity?.auto_binding || active.auto_binding;
    if (autoBinding && active.closeout_status !== 'completed') {
      // Case completion alone must not bypass a newer Auto wait or task-coverage handoff.
      if (!allowAgentResume) return 'active';
      await patchAutomation(automation => {
        if (automation.active_task?.task_id !== active.task_id) return;
        automation.active_task.auto_binding = autoBinding;
        automation.active_task.auto_resume_token = now();
        automation.active_task.phase = 'starting';
        automation.active_task.cli_handoff_ended_at = now();
        automation.attention_items = automation.attention_items.filter(item => item.task_id !== active.task_id);
        automation.recovery_items = automation.recovery_items.filter(item => item.task_id !== active.task_id);
      });
      await startRuntimeForActiveTask();
      return 'agent_resumed';
    }
    const checkpoint = checkpointFromRun(run) || active.execution_checkpoint;
    if (!allowAgentResume && ['needs_human', 'external_wait'].includes(checkpoint?.closeout_result?.status)) return 'human';
    if (checkpoint?.pending_continuation) {
      if (allowAgentResume) {
        await patchAutomation((automation) => {
          if (automation.active_task?.task_id !== active.task_id) return;
          automation.active_task.phase = 'starting';
          automation.active_task.closeout_status = 'pending';
          automation.attention_items = automation.attention_items.filter((item) => item.task_id !== active.task_id);
          automation.recovery_items = automation.recovery_items.filter((item) => item.task_id !== active.task_id);
        });
        await startRuntimeForActiveTask();
        return 'agent_resumed';
      }
      return 'active';
    }
    const caseId = caseBinding.case_id;
    let caseState;
    try {
      caseState = await runManager.getProjectCaseState(active.local_project_id, caseId);
    } catch (error) {
      if (!requireCase && active.phase !== "cli_handoff") return "unreadable";
      await addRecovery({
        type: "case_reconciliation_failed",
        task: { ...active, case_id: caseId },
        message: `Canonical Case ${caseId} could not be read: ${error.message}`,
        actions: ["retry_sync", "retry_start", "mark_blocked"]
      });
      return "unreadable";
    }
    if (!caseState?.record) {
      if (!requireCase && active.phase !== "cli_handoff") return "missing";
      await addRecovery({
        type: "case_reconciliation_failed",
        task: { ...active, case_id: caseId },
        message: `Canonical Case ${caseId} is neither an active Project Case nor a closed Case.`,
        actions: ["retry_sync", "retry_start", "mark_blocked"]
      });
      return "missing";
    }

    const record = caseState.record;
    const resolution = record.case_resolution || {};
    if (isCanonicalCaseResolved(caseState)) {
      const closeoutCompleted = active.closeout_status === "completed";
      await patchAutomation((automation) => {
        if (automation.active_task?.task_id !== active.task_id) return;
        automation.active_task.case_id = caseId;
        automation.active_task.case_status = "resolved";
        automation.active_task.case_resolved_at ||= record.updated_at || now();
        if (automation.active_task.remote_completion_status !== "awaiting_sync") automation.active_task.remote_completion_status = "pending";
        if (closeoutCompleted) {
          automation.active_task.phase = "remote_completion_pending";
        }
        automation.recovery_items = automation.recovery_items.filter((item) => item.task_id !== active.task_id);
      });
      if (closeoutCompleted) {
        if (active.execution_kind === "acceptance_feedback") {
          await finishAcceptanceFeedback(active, { runId: active.run_id }, { outcome: active.closeout_outcome || "completed", commit_hash: active.closeout_commit_hash || "" });
          return "resolved";
        }
        if (allowRemoteCompletion) await completeRemoteTask({ syncAfter: false });
        return allowRemoteCompletion ? "resolved" : "remote_completion_pending";
      }
      await startSameThreadCloseout();
      return "resolved";
    }

    const handoff = resolution.loop_handoff || {};
    await patchAutomation((automation) => {
      if (automation.active_task?.task_id !== active.task_id) return;
      automation.active_task.case_id = caseId;
      automation.active_task.case_status = "active";
    });
    if (handoff.next_responsibility === "human" || handoff.human_decision_required === true) {
      await setAwaitingHuman({ active: { ...active, case_id: caseId }, runId: active.run_id, handoff });
      return "human";
    }
    if (handoff.next_responsibility === "external" || handoff.status === "external_wait") {
      await setAwaitingExternalIntervention({ active: { ...active, case_id: caseId }, runId: active.run_id, handoff });
      return "human";
    }

    // A human handoff can be newer than canonical Case state because handoff-only
    // turns do not write the ledger. Only an explicit operator-owned resume path
    // may clear awaiting_human; periodic reconciliation must remain fail-closed.
    if (allowAgentResume && caseState.location === "active") {
      await patchAutomation((automation) => {
        if (automation.active_task?.task_id !== active.task_id) return;
        automation.active_task.case_id = caseId;
        automation.active_task.phase = "starting";
        automation.active_task.intervention_kind = "";
        automation.active_task.intervention_reason = "";
        automation.active_task.intervention_resume_condition = "";
        automation.active_task.intervention_started_at = "";
        automation.active_task.cli_handoff_ended_at = now();
        automation.attention_items = automation.attention_items.filter((item) => item.task_id !== active.task_id);
        automation.recovery_items = automation.recovery_items.filter((item) => item.task_id !== active.task_id);
      });
      await startRuntimeForActiveTask();
      return "agent_resumed";
    }
    return "active";
  }

  async function ensureTaskSession(active, task) {
    const sessions = await runManager.listSessions(active.local_project_id);
    if (active.session_id) {
      const existing = sessions.find((item) => item.id === active.session_id);
      if (!existing) {
        throw new Error(`The task session no longer exists: ${active.session_id}`);
      }
      if (existing.task_id && String(existing.task_id) !== String(active.task_id)) {
        throw new Error(`The task session belongs to another task: ${existing.task_id}`);
      }
      return existing;
    }
    const mainSession = sessions.find(item => item.kind === 'automation-task' && String(item.task_id) === String(active.task_id));
    if (mainSession) {
      await patchAutomation(automation => { if (automation.active_task?.task_id === active.task_id) automation.active_task.session_id = mainSession.id; });
      return mainSession;
    }
    const session = await runManager.createSession(active.local_project_id, {
      title: `待办 · ${taskDisplayTitle(task?.content, task?.title || active.task_title || active.task_id)}`,
      kind: "automation-task",
      task_id: active.task_id,
      remote_project_id: active.project_id
    });
    await patchAutomation((automation) => {
      if (automation.active_task?.task_id === active.task_id) {
        automation.active_task.session_id = session.id;
      }
    });
    return session;
  }

  async function resolveTaskCaseBinding(active, run) {
    const autoBinding = run?.result?.auto_binding || run?.activity?.auto_binding;
    if (autoBinding) await patchAutomation(a => { if (a.active_task?.task_id === active.task_id) a.active_task.auto_binding = autoBinding; });
    const binding = mergeCaseBindings(
      persistedCaseBinding(active),
      extractAuthoritativeCaseBindingFromRun(run)
    );
    if (binding.status === "conflict") {
      await addRecovery({
        type: "case_binding_conflict",
        task: active,
        message: `Conflicting authoritative Case bindings were detected (${binding.case_ids.join(", ")}); Runtime refused to choose one.`,
        actions: ["retry_start", "mark_blocked"]
      });
      return binding;
    }
    const checkpoint = checkpointFromRun(run);
    if (checkpoint && binding.status === "bound") {
      await patchAutomation((automation) => {
        if (automation.active_task?.task_id !== active.task_id) return;
        automation.active_task.execution_checkpoint = checkpoint;
        automation.active_task.case_status = checkpoint.phase === 'closeout' || checkpoint.pending_continuation ? 'resolved' : 'active';
        if (checkpoint.phase === 'loop' && !checkpoint.pending_continuation) automation.active_task.case_resolved_at = '';
        if (checkpoint.phase === 'loop') {
          automation.active_task.closeout_status = 'pending';
          if (['closeout_starting', 'closeout_running'].includes(automation.active_task.phase)) automation.active_task.phase = 'running';
        }
      });
    }
    if (binding.status === "bound" && (
      active.case_id !== binding.case_id
      || active.case_binding_source !== binding.source
      || active.case_binding_run_id !== binding.run_id
    )) {
      await patchAutomation((automation) => {
        if (automation.active_task?.task_id !== active.task_id) return;
        automation.active_task.case_id = binding.case_id;
        automation.active_task.case_binding_source = binding.source;
        automation.active_task.case_binding_run_id = binding.run_id;
        automation.active_task.case_bound_at ||= now();
      });
    }
    if (binding.status === "unbound" && active.case_id) {
      await patchAutomation((automation) => {
        if (automation.active_task?.task_id !== active.task_id) return;
        automation.active_task.case_id = "";
        automation.active_task.case_status = "unbound";
        automation.active_task.case_resolved_at = "";
        automation.active_task.case_binding_source = "";
        automation.active_task.case_binding_run_id = "";
        automation.active_task.case_bound_at = "";
      });
    }
    return binding;
  }

  async function applyExecutionDisposition(active, runId, disposition, handoff) {
    if (disposition.state === "needs_human") {
      await setAwaitingHuman({ active, runId, handoff });
      return true;
    }
    if (disposition.state === "waiting_external") {
      await setAwaitingExternalIntervention({ active, runId, handoff });
      return true;
    }
    if (disposition.state !== "stopped") return false;
    await patchAutomation((automation) => {
      if (automation.active_task?.task_id !== active.task_id || automation.active_task?.run_id !== runId) return;
      automation.stopped_executions = upsertById(automation.stopped_executions || [], {
        ...automation.active_task, id: active.execution_id || runId, run_id: runId,
        phase: "stopped", stopped_at: now(), execution_outcome: disposition
      });
      automation.attention_items = automation.attention_items.filter((item) => item.task_id !== active.task_id);
      automation.recovery_items = automation.recovery_items.filter((item) => item.task_id !== active.task_id);
      if (active.execution_kind === "acceptance_feedback") {
        const item = automation.acceptance_feedback_items.find((entry) => entry.feedback_id === active.feedback_id);
        if (item) { item.status = "stopped"; item.progress = disposition.reason; item.updated_at = now(); }
      }
      automation.active_task = null;
    });
    emit("automation.changed", { reason: "execution-stopped", taskId: active.task_id });
    return true;
  }

  async function setAwaitingHuman({ active, runId, handoff }) {
    await patchAutomation((automation) => {
      if (automation.active_task?.task_id !== active.task_id) return;
      automation.active_task.run_id = runId;
      automation.active_task.phase = "awaiting_human";
      automation.active_task.intervention_kind = "human_decision";
      automation.active_task.intervention_reason = handoff.responsibility_reason || "Runtime requires a human decision.";
      automation.active_task.intervention_resume_condition = handoff.human_gate?.decision_needed || handoff.next_prompt || "Review the Runtime request and provide direction.";
      automation.active_task.intervention_started_at ||= now();
      automation.recovery_items = automation.recovery_items.filter((item) => (
        item.task_id !== active.task_id
        || !["runtime_incomplete", "runtime_process_missing"].includes(item.type)
      ));
      automation.attention_items = upsertById(automation.attention_items, {
        id: `ATTENTION-${automation.active_task.task_id}`,
        task_id: automation.active_task.task_id,
        project_id: automation.active_task.project_id,
        run_id: runId,
        feedback_id: active.feedback_id || "",
        kind: "human_decision",
        reason: handoff.responsibility_reason || "Runtime requires a human decision.",
        question: handoff.human_gate?.decision_needed || handoff.next_prompt || "Review the Runtime request and provide direction.",
        created_at: now()
      });
      if (active.execution_kind === "acceptance_feedback") {
        const item = automation.acceptance_feedback_items.find((entry) => entry.feedback_id === active.feedback_id);
        if (item) {
          item.status = "awaiting_human";
          item.progress = handoff.responsibility_reason || "等待人工判断";
          item.current_run_id = runId;
          item.updated_at = now();
        }
      }
    });
    emit("automation.changed", { reason: "awaiting-human", taskId: active.task_id });
  }

  async function setAwaitingExternalIntervention({ active, runId, handoff }) {
    const reason = String(handoff.responsibility_reason || "存在 Automation 无法自行完成的外部依赖。");
    const resumeCondition = String(handoff.next_prompt || "请协调依赖完成后确认，Automation 将重新检查并继续。");
    await patchAutomation((automation) => {
      if (automation.active_task?.task_id !== active.task_id) return;
      automation.active_task.run_id = runId;
      automation.active_task.phase = "waiting_external";
      automation.active_task.intervention_kind = "external_dependency";
      automation.active_task.intervention_reason = reason;
      automation.active_task.intervention_resume_condition = resumeCondition;
      automation.active_task.intervention_started_at ||= now();
      automation.recovery_items = automation.recovery_items.filter((item) => item.task_id !== active.task_id);
      automation.attention_items = upsertById(automation.attention_items, {
        id: `ATTENTION-${automation.active_task.task_id}`,
        task_id: automation.active_task.task_id,
        project_id: automation.active_task.project_id,
        run_id: runId,
        feedback_id: active.feedback_id || "",
        kind: "external_dependency",
        responsibility: "external",
        reason,
        question: resumeCondition,
        created_at: now()
      });
      if (active.execution_kind === "acceptance_feedback") {
        const item = automation.acceptance_feedback_items.find((entry) => entry.feedback_id === active.feedback_id);
        if (item) {
          item.status = "external_wait";
          item.progress = reason;
          item.blocking_reason = reason;
          item.intervention_kind = "external_dependency";
          item.current_run_id = runId;
          item.updated_at = now();
        }
      }
    });
    emit("automation.changed", { reason: "waiting-external", taskId: active.task_id });
  }

  async function markCloseoutCompleted(active, runId, result) {
    await patchAutomation((automation) => {
      if (automation.active_task?.task_id !== active.task_id) return;
      automation.active_task.run_id = runId;
      automation.active_task.closeout_status = "completed";
      automation.active_task.closeout_completed_at ||= now();
      automation.active_task.closeout_outcome = result?.outcome || "";
      automation.active_task.closeout_commit_hash = result?.commit_hash || "";
      if (automation.active_task.remote_completion_status !== "awaiting_sync") automation.active_task.remote_completion_status = "pending";
      automation.active_task.phase = "remote_completion_pending";
      if (automation.active_task.execution_kind === "acceptance_feedback") {
        automation.active_task.phase = "feedback_closeout_completed";
        const item = automation.acceptance_feedback_items.find((entry) => entry.feedback_id === active.feedback_id);
        if (item) {
          item.progress = "Git 收尾已完成";
          item.updated_at = now();
        }
      }
      automation.recovery_items = automation.recovery_items.filter((item) => (
        item.task_id !== active.task_id
        || !["closeout_failed", "closeout_start_failed", "runtime_process_missing"].includes(item.type)
      ));
    });
    
    // 桥2：客户反馈来源的任务在 Git 收尾后回写进展草稿；验收反馈（AF-*）不写客户草稿。
    const draftTarget = closeoutDraftTarget(active);
    if (draftTarget) {
      try {
        const draftAdapter = createWorkshopDraftAdapter({
          taskSource: taskSource || runManager.getTaskSource?.(),
          settings: runManager.getSettings?.() || {}
        });

        const draftResult = await draftAdapter.createDraftFromCloseout({
          closeoutResult: result,
          projectId: draftTarget.projectId,
          feedbackId: draftTarget.feedbackId,
          taskId: active.task_id,
        });

        if (draftResult.success) {
          console.log(`[AutomationCoordinator] 草稿回写成功: feedback_id=${draftTarget.feedbackId}, message_id=${draftResult.messageId}`);
        } else {
          console.error(`[AutomationCoordinator] 草稿回写失败: ${draftResult.error}`);
        }
      } catch (error) {
        console.error(`[AutomationCoordinator] 草稿回写异常: ${error.message}`);
      }
    }
  }

  async function addRecovery({ type, task, message, actions, freezeScope = "lane", replaceRecoveryIds = [], responsibility = "runtime", cause = null, requireCurrentExecution = false }) {
    await patchAutomation((automation) => {
      if (requireCurrentExecution && !sameCompletionExecution(automation.active_task, task)) return;
      const taskId = task?.task_id || task?.id || "unknown";
      const active = automation.active_task;
      const availableActions = recoveryActionsForItem({ task_id: taskId, actions }, active);
      const replacedIds = new Set(replaceRecoveryIds.map(String));
      if (automation.active_task) automation.active_task.phase = "recovery";
      if (active?.execution_kind === "acceptance_feedback") {
        const feedback = automation.acceptance_feedback_items.find((entry) => entry.feedback_id === active.feedback_id);
        if (feedback) {
          feedback.status = "blocked";
          feedback.progress = message;
          feedback.blocking_reason = message;
          feedback.updated_at = now();
        }
      }
      automation.recovery_items = upsertById(automation.recovery_items.filter((item) => !replacedIds.has(String(item.id))), {
        id: `RECOVERY-${type}-${taskId}`,
        type,
        task_id: taskId,
        project_id: task?.project_id || "",
        run_id: task?.run_id || "",
        feedback_id: active?.feedback_id || "",
        message,
        cause_code: String(cause?.code || ""),
        cause_stage: String(cause?.stage || ""),
        readiness_status: String(cause?.readiness_status || ""),
        freeze_scope: freezeScope,
        responsibility,
        actions: availableActions,
        created_at: now()
      });
    });
    emit("automation.changed", { reason: "recovery", type });
  }

  async function removeRecovery(recoveryId) {
    await patchAutomation((automation) => {
      automation.recovery_items = automation.recovery_items.filter((item) => item.id !== recoveryId);
    });
  }

  async function reconcileRuntimePresence() {
    const store = await readStore();
    const active = store.automation.active_task;
    if (!active || ["starting", "continuing", "switching_to_cli", "cli_handoff", "awaiting_human", "waiting_external", "remote_completion_pending", "completing", "recovery"].includes(active.phase)) return;
    if (active.run_id && runManager.isRunActive?.(active.run_id)) return;
    if (active.phase === "closeout_running") {
      await addRecovery({
        type: "closeout_process_missing",
        task: active,
        message: "The same-thread closeout Runtime is no longer attached locally.",
        actions: ["retry_closeout", "mark_blocked"]
      });
      return;
    }
    await addRecovery({
      type: "runtime_process_missing",
      task: active,
      message: active.run_id
        ? "The active task association was restored, but its Runtime process is no longer attached."
        : "The server task is in progress, but no Runtime run is attached locally.",
      actions: ["retry_start", "mark_blocked"]
    });
  }

  async function resumeRecoverableTaskOnStartup() {
    let store = await readStore();
    let automation = store.automation;
    const active = automation.active_task;
    if (!automation.enabled || !active || automation.attention_items.length > 0) return "not_applicable";
    if (active.run_id && runManager.isRunActive?.(active.run_id)) return "runtime_active";
    const task = automation.snapshot.tasks.find((item) => String(item.id) === String(active.task_id));
    if (active.execution_kind === "acceptance_feedback") {
      const feedback = automation.acceptance_feedback_items.find((item) => item.feedback_id === active.feedback_id);
      if (!feedback || !["running", "blocked"].includes(feedback.status) || !task || task.state !== "completed") {
        return "feedback_not_recoverable";
      }
    } else if (!task || task.state !== "in_progress") return "task_not_in_progress";
    let recovery = automation.recovery_items.find((item) => (
      String(item.task_id) === String(active.task_id)
      && ["runtime_incomplete", "runtime_process_missing"].includes(item.type)
      && recoveryActionsForItem(item, active).includes("retry_start")
    ));
    if (!recovery) {
      const associatedRecoveries = automation.recovery_items.filter((item) => String(item.task_id) === String(active.task_id));
      if (associatedRecoveries.length > 0 || !startupPhaseCanReconstructRecovery(active.phase)) {
        return "recovery_not_safe";
      }
      await addRecovery({
        type: "runtime_process_missing",
        task: active,
        message: active.run_id
          ? "Startup reconstructed recovery because the persisted active task has no attached Runtime process."
          : "Startup reconstructed recovery because the server task is in progress but no Runtime run is attached locally.",
        actions: ["retry_start", "mark_blocked"]
      });
      store = await readStore();
      automation = store.automation;
      recovery = automation.recovery_items.find((item) => (
        String(item.task_id) === String(active.task_id)
        && item.type === "runtime_process_missing"
        && recoveryActionsForItem(item, automation.active_task).includes("retry_start")
      ));
      if (!recovery) return "recovery_not_safe";
    }
    await patchAutomation((next) => {
      if (next.active_task?.task_id !== active.task_id) return;
      next.active_task.phase = "starting";
      next.active_task.closeout_status = "pending";
      if (next.active_task.execution_kind === "acceptance_feedback") {
        const feedback = next.acceptance_feedback_items.find((item) => item.feedback_id === next.active_task.feedback_id);
        if (feedback) {
          feedback.status = "running";
          feedback.progress = "应用重启后正在恢复同一验收问题执行";
          feedback.blocking_reason = "";
          feedback.updated_at = now();
        }
      }
    });
    const run = await startRuntimeForActiveTask({ recoveryId: recovery.id });
    if (!run) return "start_failed";
    emit("automation.changed", {
      reason: "startup-recovery-resumed",
      taskId: active.task_id,
      sourceRunId: recovery.run_id || active.run_id || "",
      runId: run.id
    });
    return "resumed";
  }

  async function guardBriefChange(){
    const store=await readStore(),active=store.automation.active_task;
    if(!active)return false;
    const task=store.automation.snapshot.tasks.find(t=>String(t.id)===String(active.task_id));
    if(!briefChanged(active,task))return false;
    await patchAutomation(a=>reconcileActiveTask(a));
    await stopRuntimeForExternalChange();
    return true;
  }

  async function stopRuntimeForExternalChange() {
    const store = await readStore();
    const active = store.automation.active_task;
    if (!active) return;
    const recovery = store.automation.recovery_items.find((item) => (
      item.task_id === active.task_id && ["external_state_change", "task_missing", "task_content_changed"].includes(item.type)
    ));
    if (!recovery) return;
    let stopError = "";
    if (active.run_id && runManager.isRunActive?.(active.run_id)) {
      try {
        await runManager.controlRun(active.run_id, { type: "interrupt" });
      } catch (error) {
        stopError = error.message;
      }
    }
    await patchAutomation((automation) => {
      if (automation.active_task?.task_id === active.task_id) automation.active_task.phase = "recovery";
      const item = automation.recovery_items.find((candidate) => candidate.id === recovery.id);
      if (item) {
        item.message = stopError
          ? `${item.message} Runtime safe stop failed: ${stopError}. Review preserved evidence before accepting the server state.`
          : `${item.message} Runtime safe stop was requested; accept the server state after reviewing preserved evidence.`;
        item.actions = ["retry_sync", "accept_server_state"];
      }
    });
  }

  async function patchAutomation(mutator) {
    return runManager.updateDesktopStore((store) => {
      workSync.attachLocalProjection(store);
      mutator(store.automation, store);
      return store;
    });
  }

  async function readStore() {
    const store = await readAutomationStore(runManager);
    return workSync.attachLocalProjection(store);
  }

  function emit(type, payload) {
    emitter.emit("event", { type, at: now(), ...payload });
  }

  async function startTodoLifecycleTrace(task) {
    if (typeof runManager.startLifecycleTrace !== "function") return null;
    try {
      return await runManager.startLifecycleTrace({
        task_id: task.id,
        project_id: task.project_id,
        local_project_id: task.local_project_id || "",
        trigger: "automation_queue"
      });
    } catch (error) {
      emit("automation.error", { reason: "lifecycle-trace-start", message: error.message });
      return null;
    }
  }

  function startTodoLifecycleSpan(context, input) {
    if (!context || typeof runManager.startLifecycleSpan !== "function") return null;
    try {
      return runManager.startLifecycleSpan(context, input);
    } catch (error) {
      emit("automation.error", { reason: "lifecycle-span-start", message: error.message });
      return null;
    }
  }

  function endTodoLifecycleSpan(context, span, input) {
    if (!context || !span || typeof runManager.endLifecycleSpan !== "function") return null;
    try {
      return runManager.endLifecycleSpan(context, span, input);
    } catch (error) {
      emit("automation.error", { reason: "lifecycle-span-end", message: error.message });
      return null;
    }
  }

  async function finishTodoLifecycleTrace(context, input) {
    if (!context || typeof runManager.finishLifecycleTrace !== "function") return null;
    try {
      return await runManager.finishLifecycleTrace(context, input);
    } catch (error) {
      emit("automation.error", { reason: "lifecycle-trace-finish", message: error.message });
      return null;
    }
  }

  function scheduleSync(reason) {
    setTimeout(() => {
      sync().catch((error) => emit("automation.error", { reason, message: error.message }));
    }, 0);
  }

  return {
    onEvent(listener) {
      emitter.on("event", listener);
      return () => emitter.off("event", listener);
    },
    dispose() {
      unsubscribeRunManager?.();
    },
    getSnapshot,
    sync,
	refreshProject,
    handleTaskProjectionChanged,
    setEnabled,
    setQueuePaused,
    clearRemoteSession,
    bindProject,
    setProjectParticipation,
    updateTaskState,
    submitIntervention,
    submitAcceptanceFeedback,
    manageExecution,
    stopCurrent,
    handoffToCodexCli,
    reopenCodexCli,
    resumeRuntimeFromCodexCli,
    confirmExternalDependency,
    resolveRecovery,
    handleRunEvent,
    maybeStartNext
  };
}

export function buildQueue(tasks, automation, projectIndex, localIndex) {
  return buildPendingCandidates(tasks, automation, projectIndex, localIndex)
    .filter((task) => task.eligible && !taskTurnOwner(task.local_project_id, task.id))
    .sort(compareQueueTasks)
    .map((task, index) => ({ ...task, queue_position: index + 1, requested: Boolean(automation.requested_tasks?.[task.id]) }));
}

export function buildPendingCandidates(tasks, automation, projectIndex, localIndex) {
  return tasks
    .filter((task) => task.state === "pending")
    .map((task) => {
      const remoteId = String(task.project_id);
      const localProjectId = automation.project_bindings[remoteId] || "";
      const localProject = localIndex.get(localProjectId) || null;
      const project = projectIndex.get(remoteId) || null;
      const projectError = taskProjectionUnavailable(automation.snapshot)
        || automation.snapshot.errors.some((error) => String(error.project_id || "") === remoteId && error.section !== "tags");
      return {
        ...task,
        project_name: project?.name || remoteId,
        local_project_id: localProjectId,
        local_project_path: localProject?.path || "",
        eligible: Boolean(localProject && (automation.project_participation[remoteId] === true || automation.requested_tasks?.[task.id]) && !projectError),
        eligibility_reason: !localProject
          ? "未绑定本地工作区"
          : automation.project_participation[remoteId] !== true && !automation.requested_tasks?.[task.id]
            ? "项目未允许自动领取"
            : projectError ? "任务源异常" : "可执行",
        eligibility_code: !localProject
          ? "project_unbound"
          : automation.project_participation[remoteId] !== true && !automation.requested_tasks?.[task.id]
            ? "project_not_participating"
            : projectError ? "work_sync_error" : "eligible"
      };
    });
}

export function compareQueueTasks(left, right) {
  return Number(right.priority || 0) - Number(left.priority || 0)
    || timestamp(left.state_changed_at || left.updated_at || left.created_at) - timestamp(right.state_changed_at || right.updated_at || right.created_at)
    || String(left.project_id).localeCompare(String(right.project_id))
    || String(left.id).localeCompare(String(right.id));
}

export function buildAcceptanceFeedbackQueue(items = [], { selectedProjectId = "all" } = {}) {
  return items
    .filter((item) => ["queued", "running", "awaiting_human", "blocked"].includes(item.status))
    .filter((item) => selectedProjectId === "all" || String(item.source_project_id) === String(selectedProjectId))
    .sort(compareAcceptanceFeedback)
    .map((item, index) => ({ ...item, queue_position: index + 1 }));
}

export function compareAcceptanceFeedback(left, right) {
  return timestamp(left.ready_at || left.created_at) - timestamp(right.ready_at || right.created_at)
    || String(left.feedback_id).localeCompare(String(right.feedback_id));
}

export function selectNextExecution(todoQueue = [], feedbackQueue = []) {
  const todo = todoQueue[0] || null;
  const feedback = feedbackQueue.find((item) => item.status === "queued") || null;
  if (!todo && !feedback) return null;
  if (!todo) return { kind: "acceptance_feedback", item: feedback };
  if (!feedback) return { kind: "todo", item: todo };
  const todoReady = timestamp(todo.state_changed_at || todo.updated_at || todo.created_at);
  const feedbackReady = timestamp(feedback.ready_at || feedback.created_at);
  if (feedbackReady < todoReady) return { kind: "acceptance_feedback", item: feedback };
  if (todoReady < feedbackReady) return { kind: "todo", item: todo };
  return String(feedback.feedback_id).localeCompare(String(todo.id)) < 0
    ? { kind: "acceptance_feedback", item: feedback }
    : { kind: "todo", item: todo };
}

function countAcceptanceFeedback(items = [], projectId = "all") {
  const counts = Object.fromEntries(["queued", "running", "awaiting_human", "blocked", "external_wait", "stopped", "resolved", "cancelled"].map((status) => [status, 0]));
  for (const item of items) {
    if (projectId !== "all" && String(item.source_project_id) !== String(projectId)) continue;
    if (item.status in counts) counts[item.status] += 1;
  }
  counts.open = counts.queued + counts.running + counts.awaiting_human + counts.blocked + counts.external_wait + counts.stopped;
  return counts;
}

function countTasks(tasks) {
  const all = emptyStateCounts();
  const byProject = {};
  for (const task of tasks) {
    if (!TASK_STATES.includes(task.state)) continue;
    all[task.state] += 1;
    const id = String(task.project_id);
    byProject[id] ||= emptyStateCounts();
    byProject[id][task.state] += 1;
  }
  return { all, byProject };
}

function emptyStateCounts() {
  return Object.fromEntries(TASK_STATES.map((state) => [state, 0]));
}

function enrichTask(task, { automation, project, localProject, queue, pendingCandidates, acceptanceFeedbackItems = [] }) {
  const queueItem = queue.find((item) => item.id === task.id);
  const pendingCandidate = pendingCandidates.find((item) => item.id === task.id);
  return {
    ...task,
    state_label: STATE_LABELS[task.state] || task.state,
    project_name: project?.name || String(task.project_id),
    local_project_id: localProject?.id || "",
    local_project_path: localProject?.path || "",
    participating: automation.project_participation[String(task.project_id)] === true,
    eligible: Boolean(queueItem),
    eligibility_code: pendingCandidate?.eligibility_code || "not_pending",
    eligibility_reason: pendingCandidate?.eligibility_reason || "任务当前不是待处理状态",
    queue_position: queueItem?.queue_position || null,
    acceptance_feedback_items: acceptanceFeedbackItems
      .filter((item) => String(item.source_task_id) === String(task.id))
      .sort((left, right) => timestamp(right.created_at) - timestamp(left.created_at))
  };
}

function deriveHealth(automation, queue, blockedPendingTasks = [], acceptanceFeedbackQueue = []) {
  if (automation.recovery_items.length > 0) return { state: "recovery", label: "执行异常", tone: "danger" };
  if (automation.attention_items.some((item) => item.kind !== "external_dependency")) return { state: "attention", label: "需要人工介入", tone: "warning" };
  if (automation.attention_items.length > 0) return { state: "waiting_external", label: "等待外部结果", tone: "warning" };
  if (automation.snapshot.source_status === "logged_out") return { state: "logged_out", label: "Workshop 未登录", tone: "neutral" };
  if (automation.snapshot.source_status === "unauthenticated") return { state: "unauthenticated", label: "认证已失效", tone: "danger" };
  if (automation.snapshot.source_status !== "healthy") return { state: automation.snapshot.source_status, label: "任务源异常", tone: "warning" };
  if (!automation.enabled) return { state: "disabled", label: "自动领取已关闭", tone: "neutral" };
  if (automation.queue_paused) return { state: "paused", label: "领取已暂停", tone: "neutral" };
  if (automation.active_task) return { state: "running", label: "自动执行中", tone: "accent" };
  if (blockedPendingTasks.length > 0) return { state: "configuration_required", label: "需要人工介入", tone: "warning" };
  if (queue.length === 0 && acceptanceFeedbackQueue.length === 0) return { state: "idle", label: "队列已清空", tone: "success" };
  return { state: "ready", label: "准备领取", tone: "success" };
}

function reconcileActiveTask(automation) {
  const active = automation.active_task;
  if (!active) return;
  const task = automation.snapshot.tasks.find((item) => item.id === active.task_id);
  if (!task) {
    automation.recovery_items = upsertById(automation.recovery_items, {
      id: `RECOVERY-task-missing-${active.task_id}`,
      type: "task_missing",
      task_id: active.task_id,
      project_id: active.project_id,
      run_id: active.run_id,
      message: "The active task is missing from the latest server snapshot.",
      freeze_scope: "global",
      responsibility: "operator",
      actions: ["retry_sync"],
      created_at: new Date().toISOString()
    });
    return;
  }
  if(briefChanged(active,task)){
    automation.recovery_items=upsertById(automation.recovery_items,{
      id:`RECOVERY-content-change-${active.task_id}`,type:'task_content_changed',task_id:active.task_id,project_id:active.project_id,run_id:active.run_id,
      message:'待办正文版本已变化。原执行结果不能直接用于新目标；请暂停并讨论后明确恢复。',freeze_scope:'global',responsibility:'operator',actions:['retry_sync','accept_server_state'],created_at:new Date().toISOString()
    });
    return;
  }
  if (active.execution_kind === "acceptance_feedback") {
    if (task.state !== "completed") {
      automation.recovery_items = upsertById(automation.recovery_items, {
        id: `RECOVERY-feedback-source-change-${active.feedback_id}`,
        type: "external_state_change",
        task_id: active.task_id,
        project_id: active.project_id,
        run_id: active.run_id,
        feedback_id: active.feedback_id,
        message: `验收问题的来源待办已变为 ${task.state}。`,
        freeze_scope: "global",
        responsibility: "operator",
        actions: ["retry_sync", "accept_server_state"],
        created_at: new Date().toISOString()
      });
    }
    return;
  }
  if (task.state !== "in_progress") {
    automation.recovery_items = upsertById(automation.recovery_items, {
      id: `RECOVERY-external-change-${active.task_id}`,
      type: "external_state_change",
      task_id: active.task_id,
      project_id: active.project_id,
      run_id: active.run_id,
      message: `The active task changed to ${task.state} on the server.`,
      freeze_scope: "global",
      responsibility: "operator",
      actions: ["retry_sync", "accept_server_state"],
      created_at: new Date().toISOString()
    });
  }
}

function reconcileUnassociatedInProgress(automation, occurredAt) {
  if (automation.active_task) return;
  automation.recovery_items = automation.recovery_items.filter((item) => ![
    "multiple_active_tasks",
    "discovered_in_progress"
  ].includes(item.type));
  const projectErrors = new Set(automation.snapshot.errors
    .filter((error) => error.section !== "tags")
    .map((error) => String(error.project_id || ""))
    .filter(Boolean));
  const candidates = automation.snapshot.tasks.filter((task) => {
    const projectId = String(task.project_id);
    return task.state === "in_progress"
      && !(automation.stopped_executions || []).some((item) => String(item.task_id) === String(task.id) && String(item.project_id) === String(task.project_id))
      && Boolean(automation.project_bindings[projectId])
      && automation.project_participation[projectId] === true
      && !taskProjectionUnavailable(automation.snapshot)
      && !projectErrors.has(projectId);
  });
  if (candidates.length === 0) return;
  if (candidates.length > 1) {
    automation.recovery_items = upsertById(automation.recovery_items, {
      id: "RECOVERY-multiple-active-tasks",
      type: "multiple_active_tasks",
      task_id: "multiple",
      project_id: "",
      run_id: "",
      message: `Multiple server tasks are in progress (${candidates.map((task) => task.id).join(", ")}). Mark non-target tasks blocked in Task Browser, then retry sync.`,
      freeze_scope: "global",
      responsibility: "operator",
      actions: ["retry_sync"],
      created_at: occurredAt
    });
    return;
  }
  const task = candidates[0];
  const projectId = String(task.project_id);
  automation.active_task = {
    task_id: task.id,
    project_id: projectId,
    task_title: taskDisplayTitle(task.content, task.title || task.id),
    local_project_id: automation.project_bindings[projectId],
    local_project_path: "",
    server_version: task.version,
    phase: "recovery",
    run_id: "",
    session_id: "",
    claimed_at: "",
    started_at: ""
  };
  automation.recovery_items = upsertById(automation.recovery_items, {
    id: `RECOVERY-discovered-in-progress-${task.id}`,
    type: "discovered_in_progress",
    task_id: task.id,
    project_id: projectId,
    run_id: "",
    message: "A unique in-progress server task was restored. Confirm resuming the same task or mark it blocked.",
    freeze_scope: "global",
    responsibility: "operator",
    actions: ["retry_start", "mark_blocked"],
    created_at: occurredAt
  });
}

function taskProjectionUnavailable(snapshot = {}) {
  return ["logged_out", "unauthenticated", "unconfigured", "error"].includes(String(snapshot.source_status || ""));
}

function upsertById(items, item) {
  const filtered = items.filter((candidate) => candidate.id !== item.id);
  return [item, ...filtered].slice(0, 50);
}

function recoveryActionsForItem(item, active) {
  // Normalize persisted recovery items from runtimes that predate the typed
  // Case-binding recovery choices. This makes an already-blocked task
  // recoverable immediately after upgrade instead of retaining retry_start.
  const actions = item?.type === "case_binding_missing"
    ? caseBindingRecoveryActions()
    : [...(item?.actions || [])];
  const canRestart = ["retry_start", "retry_case_reuse", "retry_as_new_case"].some((action) => actions.includes(action));
  if (!active
    || String(active.task_id) !== String(item?.task_id)
    || !active.thread_id
    || !canRestart
    || actions.includes("feedback_continue")) {
    return actions;
  }
  actions.splice(Math.max(0, actions.indexOf("mark_blocked")), 0, "feedback_continue");
  return actions;
}

function classifyRuntimeRecovery({ message, closeoutFailed }) {
  if (closeoutFailed) return { type: "closeout_failed", actions: ["retry_closeout", "mark_blocked"], responsibility: "" };
  const text = String(message || "");
  if (/Unable to (?:inspect|repair) persisted Codex thread/i.test(text)) {
    return {
      type: "thread_history_repair_failed",
      actions: ["mark_blocked"],
      responsibility: "operator"
    };
  }
  if (/Codex Agent output was interrupted by ArcOrbit|Invalid 'input\[\d+\]\.content\[\d+\]\.text': string too long/i.test(text)) {
    return {
      type: "thread_history_repair_required",
      actions: ["retry_start", "mark_blocked"],
      responsibility: "runtime"
    };
  }
  return { type: "runtime_incomplete", actions: ["retry_start", "mark_blocked"], responsibility: "" };
}

function caseBindingRecoveryActions() {
  return ["retry_case_reuse", "retry_as_new_case", "mark_blocked"];
}

function startupPhaseCanReconstructRecovery(phase) {
  return ["starting", "running", "continuing", "recovery"].includes(String(phase || ""));
}

function requiredId(value, label) {
  const id = String(value || "").trim();
  if (!id) throw new Error(`${label} id is required.`);
  return id;
}

function createStoreBackedTaskStateBoundary(runManager) {
  function attachLocalProjection(store) {
    if (store.automation?.snapshot) return store;
    const projection = snapshotFromStore(store, { automationOnly: true });
    store.automation.snapshot = {
      user: projection.user,
      projects: projection.projects,
      project_states: projection.project_states,
      tasks: projection.tasks,
      synced_at: projection.synced_at,
      source_status: projection.source_status,
      errors: projection.errors
    };
    store.automation.realtime = projection.realtime;
    return store;
  }
  return {
    attachLocalProjection,
    async getSnapshot() { return attachLocalProjection(await runManager.readDesktopStore()).automation.snapshot; },
    async reconcile() { return attachLocalProjection(await runManager.readDesktopStore()).automation.snapshot; },
    async refreshProject() { return attachLocalProjection(await runManager.readDesktopStore()).automation.snapshot; },
    async updateTaskState({ taskId, state, expectedState = "" }) {
      let updated = null;
      await runManager.updateDesktopStore((store) => {
        attachLocalProjection(store);
        const task = store.automation.snapshot.tasks.find((item) => String(item.id) === String(taskId));
        if (!task) throw Object.assign(new Error(`Unknown local task: ${taskId}`), { code: "not_found" });
        if (expectedState && task.state !== expectedState) {
          throw Object.assign(new Error(`Task ${task.id} is ${task.state}, expected ${expectedState}.`), { code: "conflict" });
        }
        task.state = state;
        updated = structuredClone(task);
        return store;
      });
      return updated;
    }
  };
}

function scalarId(value) {
  return ["string", "number"].includes(typeof value) && String(value).trim()
    ? String(value).trim()
    : "";
}

function isRemoteSourceReady(sourceStatus) {
  return sourceStatus === "healthy" || sourceStatus === "degraded";
}

function lifecycleContextFromActive(active = {}) {
  const traceId = String(active.lifecycle_trace_id || "").trim();
  if (!traceId) return null;
  return {
    trace_id: traceId,
    root_span_id: String(active.lifecycle_root_span_id || "").trim(),
    events_file: String(active.lifecycle_events_file || "").trim(),
    summary_file: String(active.lifecycle_summary_file || "").trim()
  };
}

function lifecycleRunInput(context, parentSpanId = "") {
  if (!context?.trace_id) return {};
  return {
    lifecycleTraceId: context.trace_id,
    lifecycleRootSpanId: context.root_span_id || "",
    lifecycleParentSpanId: parentSpanId || context.root_span_id || "",
    lifecycleEventsFile: context.events_file || "",
    lifecycleSummaryFile: context.summary_file || ""
  };
}

function compactLifecycleSummary(summary = {}) {
  return {
    schema_version: summary.schema_version || "arckit-lifecycle-summary/v1",
    trace_id: summary.trace_id || "",
    status: summary.status || "",
    total_ms: Number(summary.total_ms || 0),
    span_count: Number(summary.span_count || 0),
    open_span_count: Number(summary.open_span_count || 0),
    error_span_count: Number(summary.error_span_count || 0),
    cost_centers: Array.isArray(summary.cost_centers) ? summary.cost_centers.slice(0, 8) : [],
    phase_hotspots: Array.isArray(summary.phase_hotspots) ? summary.phase_hotspots.slice(0, 10) : [],
    diagnosis: summary.diagnosis || null
  };
}

function timestamp(value) {
  const result = Date.parse(value || "");
  return Number.isFinite(result) ? result : Number.MAX_SAFE_INTEGER;
}

export function buildAutomationTask(task) {
  return String(task?.content ?? task?.title ?? "");
}

export function buildCaseBindingRecoveryTask(task, mode) {
  const original = buildAutomationTask(task);
  if (mode === "reuse") {
    return `${original}\n\nRecovery instruction: The previous Run reached a terminal result without an authoritative task-to-Case binding. Re-read fresh canonical state. Submit bind_closed_case only if one exact canonical Case is closed, resolved, and fully covers this todo; include its current updated_at, SHA-256 source digest, semantic coverage reason, and evidence refs. Otherwise return a human handoff. Do not create a duplicate Case or report completion from prose.`;
  }
  return `${original}\n\nRecovery instruction: Treat this todo as distinct work. Re-read fresh canonical state and submit create_case for a new bounded Case. Do not reuse an already closed Case or report completion before a trusted binding receipt exists.`;
}

export function buildInterventionTask(message) {
  return String(message || "").trim();
}

export function buildAcceptanceFeedbackTask(item = {}) {
  return String(item.original_feedback || "").trim();
}

function acceptanceFeedbackRuntimeContext(item = {}) {
  return {
    kind: "acceptance_feedback",
    feedback_id: item.feedback_id || "",
    source_task_id: item.source_task_id || "",
    source_run_id: item.source_run_id || "",
    source_case_id: item.source_case_id || "",
    source_completion_at: item.source_completion_at || ""
  };
}

function feedbackActiveExecution(item, project, { phase = "starting" } = {}) {
  return {
    execution_kind: "acceptance_feedback",
    feedback_id: item.feedback_id,
    task_id: item.source_task_id,
    project_id: item.source_project_id,
    task_title: taskDisplayTitle(item.source_task_title, item.source_task_id),
    local_project_id: item.local_project_id,
    local_project_path: project?.path || "",
    phase,
    intervention_kind: "",
    intervention_reason: "",
    intervention_resume_condition: "",
    intervention_started_at: "",
    case_id: "",
    case_status: "unbound",
    case_resolved_at: "",
    case_binding_source: "",
    case_binding_run_id: "",
    case_bound_at: "",
    thread_id: item.thread_id,
    thread_bound_at: item.created_at,
    closeout_status: "pending",
    closeout_completed_at: "",
    remote_completion_status: "pending",
    run_id: "",
    session_id: item.session_id,
    claimed_at: item.created_at,
    started_at: ""
  };
}

export function extractCaseIdFromRun(run) {
  const binding = extractAuthoritativeCaseBindingFromRun(run);
  return binding.status === "bound" ? binding.case_id : "";
}

export function extractAuthoritativeCaseBindingFromRun(run) {
  const ledgers = [
    ...((run?.activity?.ledger_write_receipts || []).map((receipt, index) => ({
      value: receipt?.parsed,
      source: `activity.ledger_write_receipts[${index}]`
    }))),
    { value: run?.activity?.ledger_write_result?.parsed, source: "activity.ledger_write_result" },
    { value: run?.result?.ledger_write_result, source: "result.ledger_write_result" }
  ].filter(({ value }) => value?.written === true);
  const observations = [];
  for (const ledger of ledgers) {
    for (const value of [
      ledger.value.case_control_result?.case_id,
      ledger.value.case_transition_result?.case_id,
      ledger.value.command_receipt?.case_id
    ]) {
      const caseId = String(value || "").trim();
      if (CASE_ID_PATTERN.test(caseId)
        && !observations.some((item) => item.case_id === caseId && item.evidence === ledger.source)) {
        observations.push({ case_id: caseId, evidence: ledger.source });
      }
    }
  }
  const caseIds = [...new Set(observations.map((item) => item.case_id))];
  const checkpoint = checkpointFromRun(run);
  if (checkpoint?.case_id) {
    const chainIds = checkpoint.case_chain.map((link) => link.case_id);
    if (chainIds.every((id) => CASE_ID_PATTERN.test(id)) && caseIds.every((id) => chainIds.includes(id))) {
      return { status: 'bound', case_id: checkpoint.case_id, case_ids: chainIds,
        case_chain: checkpoint.case_chain, source: AUTHORITATIVE_CASE_BINDING_SOURCE,
        run_id: String(run?.id || ''), observations };
    }
    return { status: 'conflict', case_ids: [...new Set([...caseIds, ...chainIds])], observations };
  }
  if (caseIds.length > 1) return { status: "conflict", case_ids: caseIds, observations };
  if (caseIds.length === 0) return { status: "unbound", case_ids: [], observations: [] };
  return {
    status: "bound",
    case_id: caseIds[0],
    case_ids: caseIds,
    source: AUTHORITATIVE_CASE_BINDING_SOURCE,
    run_id: String(run?.id || ""),
    observations
  };
}

export function persistedCaseBinding(active) {
  const caseId = String(active?.case_id || "").trim();
  const source = String(active?.case_binding_source || "");
  const runId = String(active?.case_binding_run_id || "");
  if (!CASE_ID_PATTERN.test(caseId) || source !== AUTHORITATIVE_CASE_BINDING_SOURCE || !runId) {
    return { status: "unbound", case_ids: [], observations: [] };
  }
  const checkpoint = isExecutionCheckpoint(active.execution_checkpoint) && active.execution_checkpoint.case_id === caseId ? active.execution_checkpoint : null;
  return { status: "bound", case_id: caseId, case_ids: [caseId], source, run_id: runId, observations: [],
    ...(checkpoint ? { case_chain: checkpoint.case_chain } : {}) };
}

export function mergeCaseBindings(left, right) {
  if (left?.status === "conflict") return left;
  if (right?.status === "conflict") return right;
  if (left?.status !== "bound") return right?.status === "bound" ? right : { status: "unbound", case_ids: [], observations: [] };
  if (right?.status !== "bound") return left;
  if (left.case_id === right.case_id) return right;
  const index = right.case_chain?.findIndex((link) => link.case_id === left.case_id) ?? -1;
  if (index >= 0 && index < right.case_chain.length - 1
    && (!left.case_chain || left.case_chain.every((link, position) => right.case_chain[position]?.case_id === link.case_id))) return right;
  return {
    status: "conflict",
    case_ids: [...new Set([left.case_id, right.case_id])],
    observations: [...(left.observations || []), ...(right.observations || [])]
  };
}

export function isCanonicalCaseResolved(caseState) {
  return caseState?.location === "closed"
    && caseState?.record?.status === "closed"
    && caseState?.record?.case_resolution?.status === "resolved";
}

export function buildUsageBaseline(runs, { projectId = "", excludeRunId = "" } = {}) {
  const samples = (runs || []).filter((run) => (
    run.id !== excludeRunId
    && (!projectId || run.project_id === projectId)
    && (run.entry_capability || "runtime") === "runtime"
    && run.status === "completed"
    && Number(runUsageSummary(run).logical_total_tokens || 0) > 0
  )).slice(0, 20);
  return {
    schema_version: "runtime-usage-baseline/v1",
    kind: "runtime_history_median",
    sample_size: samples.length,
    logical_total_tokens: median(samples.map((run) => runUsageSummary(run).logical_total_tokens)),
    cached_input_tokens: median(samples.map((run) => runUsageSummary(run).cached_input_tokens)),
    uncached_input_tokens: median(samples.map((run) => runUsageSummary(run).uncached_input_tokens)),
    output_tokens: median(samples.map((run) => runUsageSummary(run).output_tokens)),
    model_time_ms: median(samples.map((run) => runPerformanceSummary(run).model_time_ms || 0)),
    command_time_ms: median(samples.map((run) => runPerformanceSummary(run).command_time_ms || 0))
  };
}

async function listRunSummaries(runManager) {
  if (typeof runManager.listRunSummaries === "function") {
    return runManager.listRunSummaries({});
  }
  return runManager.listRuns({});
}

async function getRunDetail(runManager, summaries, runId, { projectId = "" } = {}) {
  if (!runId) return null;
  if (typeof runManager.getRun === "function") {
    return runManager.getRun(runId);
  }
  const projected = summaries.find((run) => run.id === runId) || null;
  if (projected?.activity || typeof runManager.listRuns !== "function") return projected;
  const runs = await runManager.listRuns(projectId ? { projectId } : {});
  return runs.find((run) => run.id === runId) || projected;
}

function runUsageSummary(run) {
  return run?.run_summary?.token_usage || run?.activity?.token_usage?.summary || {};
}

function runPerformanceSummary(run) {
  return run?.run_summary?.performance || run?.activity?.performance || {};
}

function median(values) {
  const sorted = values.map(Number).filter(Number.isFinite).sort((left, right) => left - right);
  if (sorted.length === 0) return 0;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle];
}

export function continuationContext(active, task = null) {
  const binding = persistedCaseBinding(active);
  const customerFeedbackRef = active?.customer_feedback_id ? `customer-feedback:${active.customer_feedback_id}` : "";
  return {
    execution_product: "automation", delivery_policy: automationDeliveryPolicy(),
    ...(active?.decision_feedback_resume ? { decision_feedback_resume: true, decision_feedback_only: active.decision_feedback_only === true } : {}),
    ...(active?.auto_resume_token ? { auto_resume_token: active.auto_resume_token } : {}),
    ...(active?.auto_binding ? { auto_binding: active.auto_binding } : {}),
    task_id: String(active?.task_id || ''), brief_snapshot:active?.brief_snapshot||null, original_task: active?.brief_snapshot?.content ?? task?.content ?? task?.title ?? active?.task_title ?? '',
    // 桥1受控来源：Agent 在 ledger 中记录 Gap.derived_from 时引用，不得当作推理依据。
    ...(customerFeedbackRef ? { customer_feedback_ref: customerFeedbackRef } : {}),
    case_id: binding.status === 'bound' ? binding.case_id : '',
    case_binding: binding,
    execution_id: active?.execution_id || '',
    ...(isExecutionCheckpoint(active?.execution_checkpoint) ? { execution_checkpoint: active.execution_checkpoint } : {})
  };
}

// 桥2门控：只有客户反馈来源的执行才回写客户可见草稿；验收反馈（AF-*）与本地任务不回写。
export function closeoutDraftTarget(active) {
  if (!active || active.execution_kind === "acceptance_feedback") return null;
  const feedbackId = String(active.customer_feedback_id || "").trim();
  const projectId = String(active.local_project_id || "").trim();
  if (!feedbackId || !projectId) return null;
  return { feedbackId, projectId };
}

// 桥3载荷：把客户追问转成注入同一线程的 steer 消息，带受控前缀供 Agent 识别来源。
export function buildCustomerFeedbackSteerMessage({ feedbackId, content } = {}) {
  const id = String(feedbackId || "").trim();
  const text = String(content || "").trim();
  if (!id || !text) return "";
  return `[customer-follow-up feedback:${id}] ${text}`;
}
