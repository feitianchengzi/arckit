import { realtimeProjection } from "./work-sync-health.mjs";
import { traceStallOperation } from "./desktop/stall-operations.mjs";
import { EventEmitter } from "node:events";
import { TASK_STATES, TaskSourceError, normalizeTask } from "./task-source-adapter.mjs";

const INVALIDATION_DEBOUNCE_MS = 300;
const scalarIdCollator = new Intl.Collator(undefined, { numeric: true });
const taskIndexes = new WeakMap();

export function createWorkSyncCoordinator({
  runManager,
  taskSource,
  platformSource = taskSource?.platform,
  now = () => new Date().toISOString(),
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  random = Math.random,
  wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds))
}) {
  if (!runManager || !taskSource || !platformSource) {
    throw new TypeError("Work Sync requires a run manager, Workshop authenticated service, and platform adapter.");
  }
  const emitter = new EventEmitter();
  const projectRefreshes = new Map();
  const projectLoads = new Map();
  const projectGenerations = new Map();
  const committedLoads = new Map();
  let loadSequence = 0;
  const invalidations = new Map();
  let reconcilePromise = null;
  let requestedReconcileGeneration = 0;
  let completedReconcileGeneration = 0;
  let pendingReconcileDispatch = false;
  let pendingAllProjects = false;
  const pendingProjectIds = new Set();
  const pendingReconcileReasons = new Set();
  let sessionEpoch = 0;
  let directoryCache = null;
  let recoveryTimer = null;
  let recoveryGeneration = 0;
  let stopped = false;

  function cancelRecovery() {
    recoveryGeneration++;
    if (recoveryTimer !== null) clearTimer(recoveryTimer);
    recoveryTimer = null;
  }

  function scheduleRecovery(snapshot) {
    cancelRecovery();
    const failures = (snapshot.errors || []).filter(e => e.code === "rate_limited" && Number(e.retry_at) > 0);
    if (stopped || !failures.length) return snapshot;
    const epoch = sessionEpoch;
    const generation = recoveryGeneration;
    const deadline = Math.max(...failures.map(e => Number(e.retry_at)));
    const projectIds = failures.some(e => !e.project_id) ? [] : [...new Set(failures.map(e => String(e.project_id)))];
    const delay = Math.min(2_147_483_647, Math.max(1000, deadline - Date.parse(now())) + 1000 * random());
    recoveryTimer = setTimer(() => {
      if (generation !== recoveryGeneration) return;
      recoveryTimer = null;
      if (stopped || epoch !== sessionEpoch) return;
      // Realtime recovery may already have repaired these collections.
      queryStatus().then(current => {
        if (stopped || epoch !== sessionEpoch || generation !== recoveryGeneration) return;
        const remaining = current.errors.filter(e => e.code === "rate_limited");
        if (!remaining.length) return;
        const ids = projectIds.filter(id => remaining.some(e => String(e.project_id) === id));
        if (projectIds.length && !ids.length) return;
        return reconcileStatus({ reason: "rate-limit-recovery", projectIds: ids });
      }).catch(() => {});
    }, delay);
    recoveryTimer?.unref?.();
    return snapshot;
  }

  const readState = async () => runManager.captureDesktopStateView
    ? (await runManager.captureDesktopStateView()).state : runManager.readDesktopStore();

  async function querySnapshot(select, options = {}, stateView = null) {
    // Internal selectors run synchronously against one committed revision.
    // Copy only their result; neither the selector nor its result owns the source.
    const state = stateView?.state || await traceStallOperation("work-query:read", readState);
    const selected = traceStallOperation("work-query:select", () => select(
      lazySnapshotFromStore(state, options),
      id => state?.platform?.task_sync?.projects?.[String(id)]
    ));
    return traceStallOperation("work-query:clone", () => structuredClone(selected));
  }

  async function getTaskContext(taskId, stateView = null) {
    const state = stateView?.state || await traceStallOperation("work-query:read", readState);
    return traceStallOperation("work-query:task-context", () => {
      const task = findLocalTask(state, taskId);
      if (!task) return null;
      const sync = state.platform.task_sync;
      const project = sync.project_catalog?.length
        ? sync.project_catalog.find(item => String(item.id) === String(task.project_id))
        : sync.projects[String(task.project_id)]?.project;
      if (sync.project_catalog?.length && !project) return null;
      const children = (sync.projects[String(task.project_id)]?.tasks || [])
        .filter(item => String(item.father_id) === String(taskId));
      return structuredClone({ task, children, user: sync.user || null, project_catalog: project ? [project] : [] });
    });
  }

  async function getProjectTasks(projectId, stateView = null) {
    const state = stateView?.state || await traceStallOperation("work-query:read", readState);
    return traceStallOperation("work-query:project-tasks", () => structuredClone(
      (state?.platform?.task_sync?.projects?.[String(projectId)]?.tasks || [])
        .filter(task => String(task.project_id) === String(projectId))
    ));
  }

  async function getSnapshot(options = {}, stateView = null) {
    return querySnapshot(value => value, options, stateView);
  }

  function attachLocalProjection(store) {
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

  async function reconcile(options) {
    await reconcileStatus(options);
    return getSnapshot();
  }

  async function reconcileStatus({ dispatch = true, reason = "reconcile", allProjects = false, projectIds = [] } = {}) {
    requestedReconcileGeneration += 1;
    pendingReconcileDispatch ||= dispatch;
    pendingAllProjects ||= allProjects;
    for (const id of projectIds) pendingProjectIds.add(String(id));
    pendingReconcileReasons.add(reason);
    if (!reconcilePromise) {
      reconcilePromise = (async () => {
        let status;
        while (completedReconcileGeneration < requestedReconcileGeneration) {
          const targetGeneration = requestedReconcileGeneration;
          const nextDispatch = pendingReconcileDispatch;
          const nextReason = [...pendingReconcileReasons].join(",") || "reconcile";
          const nextAllProjects = pendingAllProjects;
          const nextProjectIds = [...pendingProjectIds];
          pendingAllProjects = false;
          pendingProjectIds.clear();
          pendingReconcileDispatch = false;
          pendingReconcileReasons.clear();
          await reconcileOnce({ dispatch: nextDispatch, reason: nextReason, allProjects: nextAllProjects, additionalProjectIds: nextProjectIds });
          status = await queryStatus();
          completedReconcileGeneration = targetGeneration;
        }
        return status;
      })().then(scheduleRecovery).finally(() => {
        reconcilePromise = null;
      });
    }
    return reconcilePromise;
  }

  function queryStatus() {
    return querySnapshot(({ source_status, errors }) => ({ source_status, errors }));
  }

  async function reconcileOnce({ dispatch, reason, allProjects, additionalProjectIds }) {
      const epoch = sessionEpoch;
      await patchTaskSync((sync) => {
        sync.source_status = "syncing";
      });
      emit("work.syncing", { reason });
      try {
        const authentication = await taskSource.getAuthStatus();
        if (epoch !== sessionEpoch) return;
        if (!authentication.authenticated) {
          directoryCache = null;
          await patchTaskSync((sync) => {
            if (authentication.status === "expired") {
              sync.source_status = "unauthenticated";
              sync.errors = [errorRecord(Object.assign(new Error(authentication.error || "Workshop 登录已过期，请重新登录。"), { code: "unauthenticated" }))];
            } else {
              clearTaskSyncIdentity(sync, "logged_out");
            }
          });
          emit("work.changed", { reason: "requires-login" });
          return;
        }
        // Explicit full reconciliation refreshes permissions/catalog immediately;
        // ordinary project sync reuses the short-lived directory independently.
        const identity = await taskSource.getDirectoryCacheKey?.();
        if (epoch !== sessionEpoch) return;
        const clock = Date.parse(now());
        if (!identity || allProjects || !directoryCache || directoryCache.identity !== identity
          || directoryCache.expiresAt <= clock) {
          const [user, projects] = await Promise.all([
            taskSource.getCurrentUser(), taskSource.listProjects()
          ]);
          if (epoch !== sessionEpoch) return;
          directoryCache = { user, projects, identity, expiresAt: clock + 60_000 };
        }
        const { user, projects } = directoryCache;
        if (epoch !== sessionEpoch) return;
        const store = await readState();
        const accessibleProjectIds = new Set(projects.map((project) => String(project.id)));
        const projectIds = allProjects ? [...accessibleProjectIds]
          : [...new Set(additionalProjectIds.length ? additionalProjectIds : demandedProjectIds(store, projects))].filter((id) => accessibleProjectIds.has(id));
        const results = await mapWithConcurrency(projectIds, 4, async (projectId) => loadProject(projectId, projects));
        if (epoch !== sessionEpoch) return;
        const accessibleIds = new Set(projects.map((project) => String(project.id)));
        const identityKey = stableIdentityKey(user, authentication);
        await patchTaskSync((sync) => {
          if (sync.identity_key && sync.identity_key !== identityKey) {
            sync.projects = {};
            sync.session_epoch += 1;
          }
          sync.identity_key = identityKey;
          sync.user = user;
          sync.project_catalog = projects;
          sync.last_reconciled_at = now();
          const currentResults = results.filter(isCurrentLoad);
          const covers = (result, section) => result.sequence >= (committedLoads.get(result.projectId)?.[section] || 0);
          sync.errors = sync.errors.filter(item => {
            if (!item.project_id || !accessibleIds.has(String(item.project_id))) return false;
            const result = currentResults.find(value => value.projectId === String(item.project_id));
            return !result || !covers(result, item.section || "tasks");
          });
          for (const result of currentResults) {
            sync.errors.push(...projectResultErrors(result).filter(item => covers(result, item.section)));
          }
          sync.source_status = sync.errors.length > 0 ? "degraded" : "healthy";
          for (const projectId of Object.keys(sync.projects)) {
            if (!accessibleIds.has(projectId)) delete sync.projects[projectId];
          }
          for (const result of results) {
            if (!isCurrentLoad(result)) continue;
            recordFailedLoad(result);
            if (result.taskError) {
              if (!covers(result, "tasks")) continue;
              const previous = sync.projects[result.projectId];
              if (previous) {
                previous.state = "degraded";
                previous.error = String(result.taskError?.message || result.taskError);
                previous.updated_at = now();
              }
              continue;
            }
            commitLoadedProject(sync, result);
            if (result.tagError && covers(result, "tags")) {
              sync.projects[result.projectId].state = "degraded";
              sync.projects[result.projectId].updated_at = now();
            }
          }
          for (const error of sync.errors) {
            const project = sync.projects[String(error.project_id)];
            if (project) {
              project.state = "degraded";
              project.error = error.message;
            }
          }
          sync.rehydration_required = demandedProjectIds(store, projects).some(id => sync.projects[id]?.trusted !== true)
            || sync.errors.some(error => error.section === "tasks");
        });
        emit("work.changed", { reason, projectIds, dispatch });
      } catch (error) {
        if (epoch !== sessionEpoch) return;
        await patchTaskSync((sync) => {
          sync.source_status = error?.code === "unauthenticated" ? "unauthenticated"
            : error?.code === "unconfigured" ? "unconfigured" : "error";
          sync.errors = [errorRecord(error)];
        });
        emit("work.error", { reason, message: String(error?.message || error) });
      }
  }

  async function refreshProject(projectId, options) {
    await refreshProjectState(projectId, options);
    return getSnapshot();
  }

  async function refreshProjectState(projectId, { reason = "project-refresh", tasksOnly = false, tagsOnly = false } = {}) {
    const id = requiredId(projectId, "Project");
    if (projectRefreshes.has(id)) {
      const active = projectRefreshes.get(id);
      if ((!tasksOnly && active.tasksOnly) || (!tagsOnly && active.tagsOnly)) {
        const epoch = sessionEpoch;
        await active;
        if (epoch !== sessionEpoch) return;
        return refreshProjectState(id, { reason, tasksOnly, tagsOnly });
      }
      return active;
    }
    const promise = (async () => {
      const epoch = sessionEpoch;
      const store = await readState();
      if (epoch !== sessionEpoch) return;
      const sync = store.platform.task_sync;
      const project = sync.project_catalog.find((item) => String(item.id) === id)
        || sync.projects[id]?.project;
      if (!project) return reconcileStatus({ reason });
      let loaded;
      try {
        loaded = await loadProject(id, sync.project_catalog, tasksOnly, tagsOnly);
        if (epoch !== sessionEpoch) return;
        await patchTaskSync((next, currentStore) => {
          if (!isCurrentLoad(loaded)) return;
          if (loaded.taskError) throw loaded.taskError;
          commitLoadedProject(next, loaded);
          next.errors = next.errors.filter((item) => String(item.project_id || "") !== id
            || (tasksOnly && item.section !== "tasks") || (tagsOnly && item.section !== "tags"));
          if (loaded.tagError) {
            next.errors.push(errorRecord(loaded.tagError, id, "tags"));
            if (next.projects[id]) next.projects[id].state = "degraded";
          }
          const remainingError = next.errors.find(item => String(item.project_id || "") === id);
          if (remainingError && next.projects[id]) {
            if (next.projects[id]) next.projects[id].state = "degraded";
            next.projects[id].error = remainingError.message;
          }
          next.source_status = next.errors.length > 0 ? "degraded" : "healthy";
          next.rehydration_required = demandedProjectIds(currentStore, next.project_catalog)
            .some((projectId) => next.projects[projectId]?.trusted !== true);
        });
        emit("work.changed", { reason, projectIds: [id], projectScoped: true });
        // Realtime recovery may advance its cursor only after every requested
        // collection was refreshed. Keep committed tasks, but retry failed tags.
        if (loaded.tagError) throw loaded.tagError;
      } catch (error) {
        if (epoch !== sessionEpoch) return;
        await patchTaskSync((next) => {
          if (loaded && !isCurrentLoad(loaded)) return;
          const section = loaded?.tagError === error ? "tags"
            : loaded?.taskError === error ? "tasks" : tagsOnly ? "tags" : tasksOnly ? "tasks" : "";
          if (loaded && loaded.sequence < (committedLoads.get(id)?.[section] || 0)) return;
          if (loaded) recordFailedLoad(loaded);
          const current = next.projects[id];
          if (current) {
            current.state = "degraded";
            current.error = String(error?.message || error);
            current.updated_at = now();
          }
          next.errors = [...next.errors.filter((item) => String(item.project_id || "") !== id || item.section !== section), errorRecord(error, id, section)];
          next.source_status = "degraded";
        });
        emit("work.error", { reason, projectId: id, message: String(error?.message || error) });
        throw error;
      }
    })();
    promise.tasksOnly = tasksOnly;
    promise.tagsOnly = tagsOnly;
    projectRefreshes.set(id, promise);
    try {
      return await promise;
    } finally {
      if (projectRefreshes.get(id) === promise) projectRefreshes.delete(id);
    }
  }

  async function invalidateProject(projectId, input = {}) {
    await invalidateProjectState(projectId, input);
    return getSnapshot();
  }

  async function invalidateProjectState(projectId, input = {}) {
    const id = requiredId(projectId, "Project");
    // Feedback messages are consumed by the realtime feedback dispatcher;
    // they do not invalidate the task or tag collections.
    const eventTypes = input.event_types || [];
    if (eventTypes.length && eventTypes.every(type => type === "feedback.message.created")) {
      return;
    }
    const taskEvents = eventTypes.length > 0 && eventTypes.every(type => ["task.created", "task.updated", "task.deleted", "feedback.message.created"].includes(type));
    const tagEvents = eventTypes.length > 0 && eventTypes.every(type => ["tag.created", "tag.updated", "tag.deleted", "feedback.message.created"].includes(type));
    markProjectDirty(id, { tasks: !tagEvents, tags: !taskEvents });
    const current = invalidations.get(id) || { eventTypes: new Set(), promise: null };
    for (const eventType of input.event_types || []) current.eventTypes.add(String(eventType));
    if (!current.promise) {
      const invalidationEpoch = sessionEpoch;
      current.promise = (async () => {
        await wait(INVALIDATION_DEBOUNCE_MS);
        invalidations.delete(id);
        if (invalidationEpoch !== sessionEpoch) return;
        const types = [...current.eventTypes];
        const tasksOnly = types.length > 0 && types.every(type => ["task.created", "task.updated", "task.deleted", "feedback.message.created"].includes(type));
        const tagsOnly = types.length > 0 && types.every(type => ["tag.created", "tag.updated", "tag.deleted", "feedback.message.created"].includes(type));
        return refreshProjectState(id, { reason: input.reason || "realtime-invalidation", tasksOnly, tagsOnly });
      })();
      invalidations.set(id, current);
    }
    return current.promise;
  }

  async function updateTaskState({ taskId, state, expectedState = "" }) {
    if (!TASK_STATES.includes(state)) throw new TypeError(`Unsupported task state: ${state}`);
    return mutateTask(taskId, { state }, {
      expectedState,
      responseReason: "task-state-response",
      refreshReason: "task-state-confirmed"
    });
  }

  async function createTask(input = {}) {
    const epoch = sessionEpoch;
    const projectId = requiredId(input.project_id, "Project");
    const created = await platformSource.createTask(input);
    if (epoch !== sessionEpoch) return structuredClone(created);
    const normalized = normalizeTask(created?.task ?? created, projectId);
    try {
      if (normalized) await commitTaskResponse(normalized, { reason: "task-created-response" });
    } catch (error) {
      await recordPostWriteFailure(projectId, error, epoch);
      return structuredClone(created);
    }
    if (epoch !== sessionEpoch) return structuredClone(created);
    try {
      await refreshProjectState(projectId, { reason: "task-created", tasksOnly: true });
    } catch {
      // The remote create already succeeded. Work keeps the response projection and
      // its degraded sync state instead of inviting a duplicate create retry.
    }
    try {
      const current = await readState();
      if (epoch !== sessionEpoch) return structuredClone(created);
      return structuredClone(findLocalTask(current, created?.id ?? created?.task_id) || created);
    } catch (error) {
      await recordPostWriteFailure(projectId, error, epoch);
      return structuredClone(created);
    }
  }

  async function replaceTaskProject(input = {}) {
    const store = await readState();
    const sourceTask = findLocalTask(store, input.source_task_id);
    if (!sourceTask) throw new TaskSourceError(`Unknown local task: ${input.source_task_id}`, { code: "not_found" });
    const targetProjectId = requiredId(input.target_project_id, "Target project");
    if (String(sourceTask.project_id) === targetProjectId) {
      throw new TaskSourceError("The replacement target must be a different project.", { code: "conflict" });
    }
    const replacementId = taskReplacementId(sourceTask.project_id, sourceTask.id);
    const existing = store.platform.task_sync.task_replacements?.[replacementId];
    if (existing) return partialTaskReplacement(existing);

    const createInput = replacementCreateInput(input, sourceTask, targetProjectId);
    const targetTask = await createTask(createInput);
    const targetTaskId = String(targetTask?.id || targetTask?.task_id || "").trim();
    if (!targetTaskId) throw new TaskSourceError("Workshop created a replacement task without returning its id.", { code: "invalid_response" });
    const replacement = {
      id: replacementId,
      status: "source_delete_pending",
      source_task_id: String(sourceTask.id),
      source_project_id: String(sourceTask.project_id),
      target_task_id: targetTaskId,
      target_project_id: targetProjectId,
      error: "",
      created_at: now(),
      updated_at: now()
    };
    await patchTaskSync((sync) => { sync.task_replacements[replacementId] = replacement; });
    emit("work.changed", {
      reason: "task-replacement-target-confirmed",
      projectIds: [String(sourceTask.project_id), targetProjectId],
      sourceTaskId: String(sourceTask.id),
      targetTaskId
    });
    return deleteReplacementSource(replacementId);
  }

  async function retryTaskProjectReplacement(input = {}) {
    const replacementId = requiredId(input.replacement_id, "Task replacement");
    return deleteReplacementSource(replacementId);
  }

  async function keepTaskProjectReplacement(input = {}) {
    const replacementId = requiredId(input.replacement_id, "Task replacement");
    let replacement;
    await patchTaskSync((sync) => {
      replacement = sync.task_replacements[replacementId];
      if (!replacement) throw new TaskSourceError(`Unknown task replacement: ${replacementId}`, { code: "not_found" });
      delete sync.task_replacements[replacementId];
    });
    emit("work.changed", {
      reason: "task-replacement-kept-both",
      projectIds: [replacement.source_project_id, replacement.target_project_id],
      sourceTaskId: replacement.source_task_id,
      targetTaskId: replacement.target_task_id
    });
    return { ...replacement, status: "completed", outcome: "kept_both" };
  }

  async function deleteReplacementSource(replacementId) {
    const store = await readState();
    const replacement = store.platform.task_sync.task_replacements?.[replacementId];
    if (!replacement) throw new TaskSourceError(`Unknown task replacement: ${replacementId}`, { code: "not_found" });
    const sourceTask = findLocalTask(store, replacement.source_task_id);
    if (!sourceTask) {
      await clearTaskReplacement(replacementId, replacement, "task-replacement-source-already-absent");
      return { ...replacement, status: "completed", outcome: "source_already_absent" };
    }
    try {
      await deleteTask(sourceTask.id);
      await clearTaskReplacement(replacementId, replacement, "task-replacement-completed");
      return { ...replacement, status: "completed", outcome: "source_deleted" };
    } catch (error) {
      const message = String(error?.message || error);
      const failed = { ...replacement, status: "source_delete_failed", error: message, updated_at: now() };
      await patchTaskSync((sync) => { sync.task_replacements[replacementId] = failed; });
      emit("work.error", {
        reason: "task-replacement-source-delete",
        projectId: replacement.source_project_id,
        sourceTaskId: replacement.source_task_id,
        targetTaskId: replacement.target_task_id,
        message
      });
      return partialTaskReplacement(failed, error);
    }
  }

  async function clearTaskReplacement(replacementId, replacement, reason) {
    await patchTaskSync((sync) => { delete sync.task_replacements[replacementId]; });
    emit("work.changed", {
      reason,
      projectIds: [replacement.source_project_id, replacement.target_project_id],
      sourceTaskId: replacement.source_task_id,
      targetTaskId: replacement.target_task_id
    });
  }

  async function updateTask(taskId, input = {}, { expectedState = "", accountScope, expected } = {}) {
    if (input.state !== undefined && !TASK_STATES.includes(input.state)) {
      throw new TypeError(`Unsupported task state: ${input.state}`);
    }
    return mutateTask(taskId, input, {
      expectedState,
      accountScope,
      expected,
      responseReason: "task-updated-response",
      refreshReason: "task-updated"
    });
  }

  async function mutateTask(taskId, input, { expectedState = "", accountScope, expected, responseReason, refreshReason }) {
    const epoch = sessionEpoch;
    const store = await readState();
    if (epoch !== sessionEpoch) throw new TaskSourceError("Session changed", { code: "session_changed" });
    const stateMutation = input.state !== undefined;
    const task = findLocalTask(store, taskId, { trustedOnly: stateMutation || Boolean(expectedState) });
    if (!task) throw new TaskSourceError(`Unknown local task: ${taskId}`, { code: "not_found" });
    if (expectedState && task.state !== expectedState) {
      throw new TaskSourceError(`Task ${task.id} is ${task.state}, expected ${expectedState}.`, { code: "conflict" });
    }
    let response;
    try {
      response = accountScope || expected
        ? await platformSource.updateTask(task.id, input, { accountScope, expected })
        : await platformSource.updateTask(task.id, input);
    } catch (error) {
      if (epoch === sessionEpoch) await recordMutationFailure(task.project_id, error);
      throw error;
    }
    function unconfirmed(reason) {
      if (stateMutation) {
        throw new TaskSourceError(`远端写入已成功，但状态尚未确认：${reason}。请检查最新状态，不要重复提交。`, {
          code: "post_write_confirmation_failed",
          details: { remote_committed: true, response: structuredClone(response) }
        });
      }
      return structuredClone(response);
    }
    if (epoch !== sessionEpoch) return unconfirmed("登录会话已变化");
    const normalized = normalizeTask(response?.task ?? response, task.project_id);
    try {
      if (normalized?.id === task.id) await commitTaskResponse(normalized, { reason: responseReason });
    } catch (error) {
      await recordPostWriteFailure(task.project_id, error, epoch);
      return unconfirmed(error?.message || "本地确认失败");
    }
    if (epoch !== sessionEpoch) return unconfirmed("登录会话已变化");
    try {
      await refreshProjectState(task.project_id, { reason: refreshReason, tasksOnly: true });
    } catch (error) {
      // The remote mutation succeeded. refreshProject retains the sync error;
      // do not turn it into a mutation failure that invites another submission.
      return unconfirmed(error?.message || "刷新失败");
    }
    let current;
    try {
      current = await readState();
    } catch (error) {
      await recordPostWriteFailure(task.project_id, error, epoch);
      return unconfirmed(error?.message || "本地确认失败");
    }
    if (epoch !== sessionEpoch) return unconfirmed("登录会话已变化");
    const confirmed = findLocalTask(current, task.id, { trustedOnly: stateMutation });
    if (stateMutation && (!confirmed || confirmed.state !== input.state)) {
      const message = `远端写入已成功，但后续读取未确认任务 ${task.id} 处于 ${input.state}，请检查最新状态，不要重复提交。`;
      await recordPostWriteFailure(task.project_id, new Error(message), epoch);
      throw new TaskSourceError(message, { code: "post_write_confirmation_failed", details: { remote_committed: true, response: structuredClone(response), observed_state: confirmed?.state || "" } });
    }
    return structuredClone(confirmed || response);
  }

  async function deleteTask(taskId) {
    const epoch = sessionEpoch;
    const store = await readState();
    if (epoch !== sessionEpoch) throw new TaskSourceError("Session changed", { code: "session_changed" });
    const task = findLocalTask(store, taskId);
    if (!task) throw new TaskSourceError(`Unknown local task: ${taskId}`, { code: "not_found" });
    let response;
    try {
      response = await platformSource.deleteTask(task.id);
    } catch (error) {
      if (epoch === sessionEpoch) await recordMutationFailure(task.project_id, error);
      throw error;
    }
    if (epoch !== sessionEpoch) return response;
    markProjectDirty(task.project_id, { tasks: true, tags: false });
    try {
      await patchTaskSync((sync) => {
        const project = sync.projects[task.project_id];
        if (!project) return;
        project.tasks = project.tasks.filter(item => String(item.id) !== String(task.id));
        project.revision += 1;
        project.updated_at = now();
      });
    } catch (error) {
      await recordPostWriteFailure(task.project_id, error, epoch);
      return response;
    }
    if (epoch !== sessionEpoch) return response;
    emit("work.changed", { reason: "task-deleted-response", projectIds: [String(task.project_id)], taskId: String(task.id), projectScoped: true });
    try {
      await refreshProjectState(task.project_id, { reason: "task-deleted", tasksOnly: true });
    } catch {
      // Deletion is already acknowledged; refreshProject retains the sync error.
    }
    return response;
  }

  async function clearSession() {
    cancelRecovery();
    sessionEpoch += 1;
    directoryCache = null;
    invalidations.clear();
    projectGenerations.clear();
    committedLoads.clear();
    projectRefreshes.clear();
    await patchTaskSync((sync) => {
      sync.session_epoch += 1;
      clearTaskSyncIdentity(sync, "logged_out");
    });
    emit("work.changed", { reason: "session-cleared" });
    return getSnapshot();
  }

  async function getRealtimeProjectState(projectId) {
    const store = await readState();
    return structuredClone(store.platform.task_sync.projects[String(projectId)] || {});
  }

  function getRealtimeCursor(projectId) {
    return querySnapshot((_snapshot, readProject) => ({ cursor: readProject(projectId)?.cursor }));
  }

  async function updateRealtimeProjectState(projectId, update) {
    const id = requiredId(projectId, "Project");
    await patchTaskSync((sync) => {
      const project = sync.project_catalog.find((item) => String(item.id) === id) || { id, name: id };
      sync.projects[id] = {
        project,
        tasks: [],
        tags: [],
        trusted: false,
        revision: 0,
        synced_at: "",
        state: "idle",
        mode: "unknown",
        cursor: 0,
        last_event_at: "",
        last_refreshed_at: "",
        updated_at: "",
        error: "",
        ...(sync.projects[id] || {}),
        ...update
      };
    });
    emit("work.sync", { projectId: id, ...update });
  }

  async function realtimeProjectIds() {
    const store = await readState();
    return demandedProjectIds(store, store.platform.task_sync.project_catalog);
  }

  async function loadProject(projectId, projects, tasksOnly = false, tagsOnly = false) {
    const key = `${sessionEpoch}:${String(projectId)}`;
    if (projectLoads.has(key)) {
      const active = projectLoads.get(key);
      if ((!tasksOnly && active.tasksOnly) || (!tagsOnly && active.tagsOnly)) {
        const epoch = sessionEpoch;
        const result = await active;
        if (epoch !== sessionEpoch) return result;
        return loadProject(projectId, projects, tasksOnly, tagsOnly);
      }
      return active;
    }
    const epoch = sessionEpoch;
    const promise = (async () => {
      let result;
      do {
        const generation = { ...(projectGenerations.get(String(projectId)) || { tasks: 0, tags: 0 }) };
        const sequence = ++loadSequence;
        const loaded = await traceStallOperation("work-sync:remote-project", () => loadProjectOnce(projectId, projects, tasksOnly, tagsOnly));
        result = { ...loaded, epoch, generation, sequence, tasksOnly, tagsOnly };
        // An event or write that arrived after the request started requires a
        // subsequent read. All overlapping callers remain on this one queue.
      } while (epoch === sessionEpoch && !isCurrentLoad(result));
      return result;
    })();
    promise.tasksOnly = tasksOnly;
    promise.tagsOnly = tagsOnly;
    projectLoads.set(key, promise);
    try { return await promise; }
    finally { if (projectLoads.get(key) === promise) projectLoads.delete(key); }
  }

  function recordFailedLoad(loaded) {
    const order = committedLoads.get(loaded.projectId) || { tasks: 0, tags: 0 };
    if (loaded.taskError) order.tasks = Math.max(order.tasks, loaded.sequence);
    if (loaded.tagError) order.tags = Math.max(order.tags, loaded.sequence);
    committedLoads.set(loaded.projectId, order);
  }

  function commitLoadedProject(sync, loaded) {
    const id = loaded.projectId;
    const previous = sync.projects[id] || {};
    const order = committedLoads.get(id) || { tasks: 0, tags: 0 };
    const takeTasks = loaded.tasks !== null && !loaded.taskError && loaded.sequence >= order.tasks;
    const takeTags = loaded.tags !== null && !loaded.tagError && loaded.sequence >= order.tags;
    if (!takeTasks && !takeTags) return;
    commitProject(sync, loaded.project,
      takeTasks ? loaded.tasks : previous.tasks || [],
      takeTags ? loaded.tags : previous.tags || [],
      { trusted: takeTasks || previous.trusted === true, timestamp: now() });
    if (takeTasks) order.tasks = loaded.sequence;
    if (takeTags) order.tags = loaded.sequence;
    committedLoads.set(id, order);
  }

  function markProjectDirty(projectId, { tasks = true, tags = true } = {}) {
    const id = String(projectId);
    const previous = projectGenerations.get(id) || { tasks: 0, tags: 0 };
    projectGenerations.set(id, { tasks: previous.tasks + Number(tasks), tags: previous.tags + Number(tags) });
  }

  function isCurrentLoad(result) {
    const generation = projectGenerations.get(result.projectId) || { tasks: 0, tags: 0 };
    return result.epoch === sessionEpoch
      && (result.tagsOnly || result.generation.tasks === generation.tasks)
      && (result.tasksOnly || result.generation.tags === generation.tags);
  }

  async function loadProjectOnce(projectId, projects, tasksOnly = false, tagsOnly = false) {
    const id = String(projectId);
    const project = projects.find((item) => String(item.id) === id) || { id, name: id };
    const [tasks, tags] = await Promise.allSettled([
      tagsOnly ? Promise.resolve(null) : platformSource.listProjectTasks(id, { states: TASK_STATES, tree: false }),
      tasksOnly ? Promise.resolve(null) : platformSource.listProjectTags(id)
    ]);
    return {
      projectId: id,
      project,
      tasks: tasks.status === "fulfilled" ? tasks.value : [],
      tags: tags.status === "fulfilled" ? tags.value : null,
      taskError: tasks.status === "rejected" ? tasks.reason : null,
      tagError: tags.status === "rejected" ? tags.reason : null
    };
  }

  async function commitTaskResponse(task, { reason }) {
    const epoch = sessionEpoch;
    markProjectDirty(task.project_id, { tasks: true, tags: false });
    await patchTaskSync((sync) => {
      const project = sync.projects[String(task.project_id)];
      if (!project) return;
      const index = project.tasks.findIndex((item) => String(item.id) === String(task.id));
      project.tasks = index >= 0
        ? project.tasks.map((item, position) => position === index ? task : item)
        : [...project.tasks, task];
      project.revision += 1;
      project.synced_at = now();
      project.last_refreshed_at = project.synced_at;
      project.updated_at = project.synced_at;
    });
    if (epoch !== sessionEpoch) return;
    emit("work.changed", { reason, projectIds: [String(task.project_id)], taskId: String(task.id), projectScoped: true });
  }

  async function recordPostWriteFailure(projectId, error, epoch) {
    if (epoch !== sessionEpoch) return;
    const message = `远端写入已成功，本地同步失败，请勿重复提交：${String(error?.message || error)}`;
    const failure = new TaskSourceError(message, { code: "post_write_sync_failed" });
    try {
      await patchTaskSync((sync) => {
        sync.errors = [...sync.errors.filter(item => !(String(item.project_id) === String(projectId) && item.section === "tasks")), errorRecord(failure, projectId, "tasks")];
        sync.source_status = "degraded";
      });
    } catch {
      // Storage may still be unavailable. The event preserves the outcome for
      // the running client without turning an acknowledged write into failure.
    }
    if (epoch === sessionEpoch) emit("work.error", { reason: "post-write-sync", projectId: String(projectId), remote_committed: true, message });
  }

  async function recordMutationFailure(projectId, error) {
    await patchTaskSync((sync) => {
      sync.errors = [...sync.errors.filter((item) => String(item.project_id || "") !== String(projectId)), errorRecord(error, projectId)];
      sync.source_status = "degraded";
    });
    emit("work.error", { reason: "task-mutation", projectId: String(projectId), message: String(error?.message || error) });
  }

  async function patchTaskSync(mutator) {
    const epoch = sessionEpoch;
    const guarded = (sync, store) => {
      if (epoch === sessionEpoch) return mutator(sync, store);
    };
    if (runManager.updateDesktopTaskSync) return runManager.updateDesktopTaskSync(guarded);
    return runManager.updateDesktopStore((store) => {
      guarded(store.platform.task_sync, store);
      return store;
    });
  }

  function emit(type, payload) {
    emitter.emit("event", { type, at: now(), ...payload });
  }

  return {
    onEvent(listener) {
      emitter.on("event", listener);
      return () => emitter.off("event", listener);
    },
    getSnapshot,
    querySnapshot,
    getProjectTasks,
    getTaskContext,
    attachLocalProjection,
    reconcile,
    reconcileStatus,
    refreshProject,
    refreshProjectState,
    invalidateProject,
    invalidateProjectState,
    updateTaskState,
    createTask,
    replaceTaskProject,
    retryTaskProjectReplacement,
    keepTaskProjectReplacement,
    updateTask,
    deleteTask,
    clearSession,
    stop() { stopped = true; cancelRecovery(); },
    getRealtimeProjectState,
    getRealtimeCursor,
    updateRealtimeProjectState,
    realtimeProjectIds
  };
}

export function snapshotFromStore(store, options = {}) {
  return { ...lazySnapshotFromStore(store, options) };
}

// A query owns its memoized projection only for this synchronous selection.
// Never cache across mutable state revisions or expose source references externally.
function lazySnapshotFromStore(store, { automationOnly = false } = {}) {
  const sync = store?.platform?.task_sync || {};
  const projectRecords = memo(() => Object.values(sync.projects || {}));
  const records = memo(() => automationOnly ? projectRecords().filter((item) => item.trusted) : projectRecords());
  const catalogIndex = memo(() => new Map((sync.project_catalog || []).map((project) => [String(project.id), project])));
  const demandedIds = memo(() => new Set(demandedProjectIds(store, sync.project_catalog || [])));
  const catalogProjects = memo(() => (sync.project_catalog || []).filter((project) => demandedIds().has(String(project.id))));
  const projects = memo(() => (sync.project_catalog || []).length > 0
    ? catalogProjects()
    : records().map((item) => item.project || catalogIndex().get(String(item.project?.id || ""))).filter(Boolean));
  const tasks = memo(() => records().flatMap((item) => automationOnly
    ? item.tasks.filter((task) => isCurrentExecutorTask(task, item.project, sync.user))
    : item.tasks));
  const errors = Array.isArray(sync.errors) ? sync.errors : [];
  return {
    user: sync.user || null,
    get projects() { return projects(); },
    project_catalog: sync.project_catalog || [],
    task_replacements: Object.values(sync.task_replacements || {}),
    get tasks() { return tasks(); },
    get tags() { return records().flatMap((item) => item.tags || []); },
    get synced_at() { return String([sync.last_reconciled_at, ...records().map((item) => item.synced_at)].filter(Boolean).sort().at(-1) || ""); },
    source_status: String(sync.source_status || "logged_out"),
    errors,
    get realtime() { return realtimeProjection(sync.projects || {}); },
    get project_states() { return Object.fromEntries(projects().map((project) => {
      const id = String(project.id);
      return [id, sync.projects?.[id] || {
        project,
        tasks: [],
        tags: [],
        trusted: false,
        revision: 0,
        synced_at: "",
        state: sync.rehydration_required || sync.source_status === "syncing" ? "recovering" : "degraded",
        error: ""
      }];
    })); }
  };
}

function memo(compute) {
  let ready = false, value;
  return () => {
    if (!ready) { value = compute(); ready = true; }
    return value;
  };
}

function demandedProjectIds(store, accessibleProjects) {
  const accessible = new Set((accessibleProjects || []).map((project) => String(project.id)));
  const platform = store.platform || {};
  const activeWorkset = (platform.worksets || []).find((item) => item.id === platform.active_workset_id) || platform.worksets?.[0];
  const ids = new Set([...(activeWorkset?.project_ids || []).map(String), ...Object.values(store.automation?.requested_tasks || {}).map(String)]);
  for (const [projectId, participating] of Object.entries(store.automation?.project_participation || {})) {
    if (participating) ids.add(String(projectId));
  }
  for (const execution of Object.values(store.automation?.active_executions || {})) {
    if (execution?.project_id) ids.add(String(execution.project_id));
  }
  if (store.automation?.active_task?.project_id) ids.add(String(store.automation.active_task.project_id));
  return [...ids].filter((projectId) => accessible.has(projectId)).sort(compareScalarIds);
}

function commitProject(sync, project, tasks, tags, { trusted, timestamp }) {
  const id = String(project.id);
  const previous = sync.projects[id] || {};
  sync.projects[id] = {
    project,
    tasks,
    tags,
    trusted,
    revision: Number(previous.revision || 0) + 1,
    synced_at: timestamp,
    retry_at: previous.retry_at || "",
    connection_status: previous.connection_status || "unknown",
    state: previous.state || "idle",
    mode: previous.mode || "unknown",
    cursor: Number(previous.cursor || 0),
    last_event_at: previous.last_event_at || "",
    last_refreshed_at: timestamp,
    updated_at: timestamp,
    error: ""
  };
}

function findLocalTask(store, taskId, { trustedOnly = false } = {}) {
  const id = String(taskId);
  for (const project of Object.values(store?.platform?.task_sync?.projects || {})) {
    if (trustedOnly && !project.trusted) continue;
    const tasks = project.tasks || [];
    const task = Object.isFrozen(tasks) ? indexedTask(tasks, id) : tasks.find(item => String(item.id) === id);
    if (task) return task;
  }
  return null;
}

function indexedTask(tasks, id) {
  let index = taskIndexes.get(tasks);
  if (!index) {
    index = new Map();
    for (const task of tasks) {
      const key = String(task.id);
      if (!index.has(key)) index.set(key, task);
    }
    taskIndexes.set(tasks, index);
  }
  return index.get(id);
}

function clearTaskSyncIdentity(sync, status) {
  sync.identity_key = "";
  sync.user = null;
  sync.project_catalog = [];
  sync.projects = {};
  sync.task_replacements = {};
  sync.source_status = status;
  sync.rehydration_required = false;
  sync.last_reconciled_at = "";
  sync.errors = [];
}

function projectResultErrors(result) {
  const errors = [];
  if (result.taskError) errors.push(errorRecord(result.taskError, result.projectId, "tasks"));
  if (result.tagError) errors.push(errorRecord(result.tagError, result.projectId, "tags"));
  return errors;
}

function taskReplacementId(projectId, taskId) {
  return `${String(projectId)}:${String(taskId)}`;
}

function replacementCreateInput(input, sourceTask, targetProjectId) {
  const output = {
    project_id: targetProjectId,
    content: input.content === undefined ? sourceTask.content : input.content,
    state: input.state === undefined ? sourceTask.state : input.state
  };
  for (const key of ["priority", "executor_id", "father_id", "tags"]) {
    if (input[key] !== undefined) output[key] = input[key];
  }
  return output;
}

function partialTaskReplacement(replacement, error = null) {
  return {
    status: "partial",
    error: {
      code: String(error?.code || "source_delete_failed_after_target_creation"),
      message: String(error?.message || replacement.error || `Target task ${replacement.target_task_id} was created, but source task ${replacement.source_task_id} was not deleted.`)
    },
    partial_result: {
      status: "target_created_source_delete_pending",
      replacement_id: replacement.id,
      source_task_id: replacement.source_task_id,
      source_project_id: replacement.source_project_id,
      target_task_id: replacement.target_task_id,
      target_project_id: replacement.target_project_id
    }
  };
}

function isCurrentExecutorTask(task, project, user) {
  const executorId = String(project?.current_user_id || user?.id || "");
  return Boolean(executorId) && String(task?.executor_id || "") === executorId;
}


function stableIdentityKey(user, authentication) {
  return String(user?.id || authentication?.masked_identity || "authenticated");
}

function errorRecord(error, projectId = "", section = "") {
  return {
    code: String(error?.code || "work_sync_error"),
    status: Number(error?.status || 0),
    ...(Number(error?.retryAt || error?.details?.retry_at) > 0 ? { retry_at: Number(error?.retryAt || error?.details?.retry_at) } : {}),
    ...(Number(error?.retryAfterMs) > 0 ? { retry_after_ms: Number(error.retryAfterMs) } : {}),
    message: String(error?.message || error || "Work Sync failed"),
    project_id: String(projectId || ""),
    section: String(section || "")
  };
}

function requiredId(value, label) {
  const id = String(value || "").trim();
  if (!id) throw new TypeError(`${label} id is required.`);
  return id;
}

async function mapWithConcurrency(values, limit, mapper) {
  const result = new Array(values.length);
  let index = 0;
  async function worker() {
    while (index < values.length) {
      const current = index;
      index += 1;
      result[current] = await mapper(values[current], current);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, values.length) }, worker));
  return result;
}

function compareScalarIds(left, right) {
  return scalarIdCollator.compare(String(left), String(right));
}
