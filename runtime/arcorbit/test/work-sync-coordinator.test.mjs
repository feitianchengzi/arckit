import assert from "node:assert/strict";
import test from "node:test";
import { DESKTOP_STORE_VERSION, normalizeStore } from "../src/desktop/desktop-store.mjs";
import { createWorkSyncCoordinator } from "../src/work-sync-coordinator.mjs";

test("catalog reconciliation loads each accessible project once and retains partial failure evidence", async () => {
  const calls = [];
  const state = createState({ platform: { active_workset_id: "main", worksets: [{ id: "main", name: "Main", project_ids: ["1"] }] } });
  const projects = [{ id: "1" }, { id: "2" }, { id: "3" }];
  const platform = {
    async listProjectTasks(id) { calls.push(`tasks:${id}`); if (id === "3") throw new Error("offline"); return [{ id: `T-${id}`, project_id: id, state: "pending" }]; },
    async listProjectTags(id) { calls.push(`tags:${id}`); return []; }
  };
  const sync = createWorkSyncCoordinator({ runManager: state.runManager, taskSource: authenticatedTaskSource(projects, platform), platformSource: platform });
  const result = await sync.reconcile({ allProjects: true, projectIds: ["1", "denied"] });
  assert.deepEqual(calls.sort(), ["tags:1", "tags:2", "tags:3", "tasks:1", "tasks:2", "tasks:3"]);
  assert.equal(result.source_status, "degraded");
  assert.deepEqual(result.tasks.map(t => t.id), ["T-1", "T-2"]);
  assert.equal(result.errors[0].project_id, "3");
  calls.length = 0;
  await sync.reconcile({ projectIds: ["2", "2", "denied"] });
  assert.deepEqual(calls.sort(), ["tags:2", "tasks:2"]);
});

test("a catalog request arriving during reconciliation retains its wider scope", async () => {
  const state = createState({ platform: { active_workset_id: "main", worksets: [{ id: "main", name: "Main", project_ids: ["1"] }] } });
  let release, started;
  const entered = new Promise(resolve => { started = resolve; });
  const blocked = new Promise(resolve => { release = resolve; });
  const calls = [];
  const platform = { async listProjectTasks(id) { calls.push(id); if (calls.length === 1) { started(); await blocked; } return []; }, async listProjectTags() { return []; } };
  const sync = createWorkSyncCoordinator({ runManager: state.runManager, taskSource: authenticatedTaskSource([{ id: "1" }, { id: "2" }], platform), platformSource: platform });
  const first = sync.reconcile({ projectIds: ["1"] }); await entered;
  const second = sync.reconcile({ allProjects: true }); release();
  await Promise.all([first, second]);
  assert.deepEqual(calls, ["1", "1", "2"]);
});

test("Work Sync reconciles each visible project without changing Automation participation", async () => {
  const calls = [];
  const state = createState({
    platform: {
      active_workset_id: "WORKSET-DEFAULT",
      worksets: [{ id: "WORKSET-DEFAULT", name: "Main", project_ids: ["1"] }]
    },
    automation: {
      project_participation: { "2": true, "3": false },
      active_task: { task_id: "T-3", project_id: "3" }
    }
  });
  const projects = [
    { id: "1", name: "Work", current_user_id: "7" },
    { id: "2", name: "Automation", current_user_id: "7" },
    { id: "3", name: "Active", current_user_id: "7" },
    { id: "4", name: "Unused", current_user_id: "7" }
  ];
  const platformSource = {
    async listProjectTasks(projectId) {
      calls.push(["tasks", String(projectId)]);
      return [
        { id: `ME-${projectId}`, project_id: String(projectId), executor_id: "7", state: "pending", content: "mine" },
        { id: `OTHER-${projectId}`, project_id: String(projectId), executor_id: "8", state: "pending", content: "other" }
      ];
    },
    async listProjectTags(projectId) { calls.push(["tags", String(projectId)]); return []; },
    async updateTask() { throw new Error("unused"); }
  };
  const coordinator = createWorkSyncCoordinator({
    runManager: state.runManager,
    taskSource: authenticatedTaskSource(projects, platformSource),
    platformSource,
    now: () => "2026-08-25T00:00:00.000Z"
  });

  await coordinator.reconcile();

  assert.deepEqual(calls.map((call) => call.join(":")), ["tasks:1", "tags:1", "tasks:2", "tags:2", "tasks:3", "tags:3", "tasks:4", "tags:4"]);
  const work = await coordinator.getSnapshot();
  const automation = await coordinator.getSnapshot({ automationOnly: true });
  assert.equal(work.tasks.length, 8);
  assert.deepEqual(await coordinator.realtimeProjectIds(), ["1", "2", "3", "4"]);
  assert.deepEqual(state.store.automation.project_participation, { "2": true, "3": false });
  assert.deepEqual(automation.tasks.map((task) => task.id), ["ME-1", "ME-2", "ME-3", "ME-4"]);
  assert.equal(state.store.automation.snapshot, undefined);
  assert.equal(state.store.automation.realtime, undefined);
});

test("Automation keeps a Catalog project visible when its first task sync fails", async () => {
  const state = createState({
    platform: {
      active_workset_id: "WORKSET-DEFAULT",
      worksets: [{ id: "WORKSET-DEFAULT", name: "Main", project_ids: ["12"] }]
    }
  });
  const projects = [{ id: "12", name: "Atlas", current_user_id: "7" }];
  const platformSource = {
    async listProjectTasks() { throw Object.assign(new Error("tasks forbidden"), { code: "forbidden", status: 403 }); },
    async listProjectTags() { return []; },
    async updateTask() { throw new Error("unused"); }
  };
  const coordinator = createWorkSyncCoordinator({
    runManager: state.runManager,
    taskSource: authenticatedTaskSource(projects, platformSource),
    platformSource
  });

  await coordinator.reconcile();
  const automation = await coordinator.getSnapshot({ automationOnly: true });

  assert.deepEqual(automation.projects.map((project) => project.id), ["12"]);
  assert.deepEqual(automation.tasks, []);
  assert.equal(automation.project_states["12"].trusted, false);
  assert.deepEqual(automation.errors.map((error) => [error.project_id, error.section, error.code]), [["12", "tasks", "forbidden"]]);
  assert.equal(state.store.platform.task_sync.rehydration_required, true);
});

test("a tag failure does not invalidate confirmed project tasks", async () => {
  const state = createState({
    platform: {
      active_workset_id: "WORKSET-DEFAULT",
      worksets: [{ id: "WORKSET-DEFAULT", name: "Main", project_ids: ["12"] }]
    }
  });
  const projects = [{ id: "12", name: "Atlas", current_user_id: "7" }];
  const platformSource = {
    async listProjectTasks() { return [{ id: "T-12", project_id: "12", executor_id: "7", state: "pending", content: "ready" }]; },
    async listProjectTags() { throw Object.assign(new Error("tags forbidden"), { code: "forbidden", status: 403 }); },
    async updateTask() { throw new Error("unused"); }
  };
  const coordinator = createWorkSyncCoordinator({
    runManager: state.runManager,
    taskSource: authenticatedTaskSource(projects, platformSource),
    platformSource
  });

  await coordinator.reconcile();
  const automation = await coordinator.getSnapshot({ automationOnly: true });

  assert.deepEqual(automation.tasks.map((task) => task.id), ["T-12"]);
  assert.equal(automation.project_states["12"].trusted, true);
  assert.deepEqual(automation.errors.map((error) => [error.section, error.code]), [["tags", "forbidden"]]);
  assert.equal(state.store.platform.task_sync.rehydration_required, false);
});

test("the first v16 reconciliation rehydrates a v15 store without changing bindings or participation", async () => {
  const state = createState({
    version: 15,
    projects: [{ id: "LOCAL-12", name: "Atlas local", path: "/workspace/atlas" }],
    automation: {
      project_bindings: { "12": "LOCAL-12" },
      project_participation: { "12": true }
    },
    platform: {
      active_workset_id: "WORKSET-DEFAULT",
      worksets: [{ id: "WORKSET-DEFAULT", name: "Main", project_ids: ["12"] }],
      task_sync: {
        identity_key: "7",
        user: { id: "7" },
        project_catalog: [{ id: "12", name: "Old Atlas", current_user_id: "7" }],
        projects: {
          "12": {
            project: { id: "12", name: "Old Atlas", current_user_id: "7" },
            tasks: [{ id: "OLD", project_id: "12", executor_id: "7", state: "pending" }],
            tags: [],
            trusted: true
          }
        },
        source_status: "healthy"
      }
    }
  });
  const projects = [{ id: "12", name: "Atlas", current_user_id: "7" }];
  const platformSource = {
    async listProjectTasks() { return [{ id: "CURRENT", project_id: "12", executor_id: "7", state: "pending" }]; },
    async listProjectTags() { return []; },
    async updateTask() { throw new Error("unused"); }
  };
  const coordinator = createWorkSyncCoordinator({
    runManager: state.runManager,
    taskSource: authenticatedTaskSource(projects, platformSource),
    platformSource
  });

  assert.equal(state.store.platform.task_sync.projects["12"].trusted, false);
  await coordinator.reconcile({ reason: "startup-rehydration" });
  const automation = await coordinator.getSnapshot({ automationOnly: true });

  assert.equal(state.store.version, DESKTOP_STORE_VERSION);
  assert.equal(state.store.platform.worksets, undefined);
  assert.deepEqual(state.store.automation.project_bindings, { "12": "LOCAL-12" });
  assert.deepEqual(state.store.automation.project_participation, { "12": true });
  assert.equal(state.store.platform.task_sync.rehydration_required, false);
  assert.deepEqual(automation.projects.map((project) => project.name), ["Atlas"]);
  assert.deepEqual(automation.tasks.map((task) => task.id), ["CURRENT"]);
});

test("a reconcile demand added during an in-flight pass is processed by a following generation", async () => {
  const state = createState({
    platform: {
      active_workset_id: "WORKSET-DEFAULT",
      worksets: [{ id: "WORKSET-DEFAULT", name: "Main", project_ids: ["1"] }]
    }
  });
  const projects = [
    { id: "1", name: "One", current_user_id: "7" },
    { id: "2", name: "Two", current_user_id: "7" }
  ];
  let releaseFirst;
  let firstStarted;
  const started = new Promise((resolve) => { firstStarted = resolve; });
  const calls = [];
  const platformSource = {
    async listProjectTasks(projectId) {
      calls.push(String(projectId));
      if (String(projectId) === "1" && calls.length === 1) {
        firstStarted();
        await new Promise((resolve) => { releaseFirst = resolve; });
      }
      return [{ id: `T-${projectId}`, project_id: String(projectId), executor_id: "7", state: "pending" }];
    },
    async listProjectTags() { return []; },
    async updateTask() { throw new Error("unused"); }
  };
  const coordinator = createWorkSyncCoordinator({
    runManager: state.runManager,
    taskSource: authenticatedTaskSource(projects, platformSource),
    platformSource
  });

  const first = coordinator.reconcile({ reason: "startup", projectIds: ["1"] });
  await started;
  const second = coordinator.reconcile({ reason: "manual-sync", allProjects: true });
  releaseFirst();
  await Promise.all([first, second]);

  assert.equal(calls.filter((id) => id === "1").length, 2);
  assert.equal(calls.filter((id) => id === "2").length, 1);
  assert.deepEqual((await coordinator.getSnapshot({ automationOnly: true })).projects.map((project) => project.id), ["1", "2"]);
});

test("Work Sync keeps the local task state unchanged when a mutation fails", async () => {
  const state = createState(preloadedStore({ state: "pending" }));
  const platformSource = {
    async listProjectTasks() { return state.store.platform.task_sync.projects["1"].tasks; },
    async listProjectTags() { return []; },
    async updateTask() { throw Object.assign(new Error("conflict"), { code: "version_conflict", status: 409 }); }
  };
  const coordinator = createWorkSyncCoordinator({
    runManager: state.runManager,
    taskSource: authenticatedTaskSource([{ id: "1", current_user_id: "7" }], platformSource),
    platformSource
  });

  await assert.rejects(coordinator.updateTaskState({ taskId: "T-1", state: "in_progress", expectedState: "pending" }), /conflict/);

  assert.equal(state.store.platform.task_sync.projects["1"].tasks[0].state, "pending");
  assert.equal(state.store.platform.task_sync.source_status, "degraded");
  assert.equal(state.store.platform.task_sync.errors[0].code, "version_conflict");
});

test("Work Sync publishes a successful mutation only after the project projection confirms it", async () => {
  const state = createState(preloadedStore({ state: "pending" }));
  let remoteState = "pending";
  const platformSource = {
    async listProjectTasks() {
      return [{ ...state.store.platform.task_sync.projects["1"].tasks[0], state: remoteState }];
    },
    async listProjectTags() { return []; },
    async updateTask(taskId, input) {
      remoteState = input.state;
      return { id: taskId, project_id: "1", executor_id: "7", content: "todo", state: remoteState };
    }
  };
  const coordinator = createWorkSyncCoordinator({
    runManager: state.runManager,
    taskSource: authenticatedTaskSource([{ id: "1", current_user_id: "7" }], platformSource),
    platformSource
  });

  const updated = await coordinator.updateTaskState({ taskId: "T-1", state: "in_progress", expectedState: "pending" });

  assert.equal(updated.state, "in_progress");
  assert.equal(state.store.platform.task_sync.projects["1"].tasks[0].state, "in_progress");
  assert.equal(state.store.platform.task_sync.projects["1"].trusted, true);
});

test("Work Sync submits combined field and state edits once and publishes only the confirmed response", async () => {
  const state = createState(preloadedStore({ state: "pending", content: "before" }));
  const calls = [];
  let remoteTask = { ...state.store.platform.task_sync.projects["1"].tasks[0] };
  const platformSource = {
    async listProjectTasks() { return [remoteTask]; },
    async listProjectTags() { return []; },
    async updateTask(taskId, input) {
      calls.push([taskId, input]);
      remoteTask = { ...remoteTask, ...input };
      return remoteTask;
    }
  };
  const coordinator = createWorkSyncCoordinator({
    runManager: state.runManager,
    taskSource: authenticatedTaskSource([{ id: "1", current_user_id: "7" }], platformSource),
    platformSource
  });

  const updated = await coordinator.updateTask("T-1", { content: "after", state: "completed" }, { expectedState: "pending" });

  assert.deepEqual(calls, [["T-1", { content: "after", state: "completed" }]]);
  assert.equal(updated.content, "after");
  assert.equal(updated.state, "completed");
  assert.equal(state.store.platform.task_sync.projects["1"].tasks[0].state, "completed");
});

test("a successful Work refresh clears the previous project degradation", async () => {
  const input = preloadedStore({ state: "pending" });
  input.platform.task_sync.source_status = "degraded";
  input.platform.task_sync.errors = [{ code: "network_error", message: "offline", project_id: "1" }];
  const state = createState(input);
  const platformSource = {
    async listProjectTasks() { return state.store.platform.task_sync.projects["1"].tasks; },
    async listProjectTags() { return []; },
    async updateTask() { throw new Error("unused"); }
  };
  const coordinator = createWorkSyncCoordinator({
    runManager: state.runManager,
    taskSource: authenticatedTaskSource([{ id: "1", current_user_id: "7" }], platformSource),
    platformSource
  });

  await coordinator.refreshProject("1");

  assert.equal(state.store.platform.task_sync.source_status, "healthy");
  assert.deepEqual(state.store.platform.task_sync.errors, []);
});

test("a successful remote create is not reported as failed when Work reconciliation degrades", async () => {
  const state = createState(preloadedStore({ state: "pending" }));
  let createCalls = 0;
  const platformSource = {
    async listProjectTasks() { throw Object.assign(new Error("offline"), { code: "network_error" }); },
    async listProjectTags() { return []; },
    async createTask(input) {
      createCalls += 1;
      return { id: "T-2", project_id: input.project_id, executor_id: "7", content: input.content, state: "pending" };
    },
    async updateTask() { throw new Error("unused"); }
  };
  const coordinator = createWorkSyncCoordinator({
    runManager: state.runManager,
    taskSource: authenticatedTaskSource([{ id: "1", current_user_id: "7" }], platformSource),
    platformSource
  });

  const created = await coordinator.createTask({ project_id: "1", content: "new todo" });

  assert.equal(createCalls, 1);
  assert.equal(created.id, "T-2");
  assert.equal(state.store.platform.task_sync.projects["1"].tasks.some((task) => task.id === "T-2"), true);
  assert.equal(state.store.platform.task_sync.source_status, "degraded");
});

test("task product replacement confirms the target before deleting the source and copies only approved fields", async () => {
  const state = createState(replacementStore());
  const calls = [];
  const remote = {
    "1": [{ ...state.store.platform.task_sync.projects["1"].tasks[0] }],
    "2": []
  };
  const platformSource = {
    async listProjectTasks(projectId) { return remote[String(projectId)].map((task) => ({ ...task })); },
    async listProjectTags() { return []; },
    async createTask(input) {
      calls.push(["create", { ...input }]);
      const task = { id: "T-2", project_id: "2", content: input.content, state: input.state, priority: input.priority, executor_id: input.executor_id, father_id: input.father_id, tags: input.tags };
      remote["2"].push(task);
      return task;
    },
    async deleteTask(taskId) {
      calls.push(["delete", String(taskId)]);
      remote["1"] = remote["1"].filter((task) => String(task.id) !== String(taskId));
      return { id: String(taskId), deleted: true };
    }
  };
  const coordinator = createWorkSyncCoordinator({
    runManager: state.runManager,
    taskSource: authenticatedTaskSource(replacementProjects(), platformSource),
    platformSource,
    now: () => "2026-08-25T12:00:00.000Z"
  });

  const result = await coordinator.replaceTaskProject({
    source_task_id: "T-1",
    target_project_id: "2",
    content: "copied body",
    state: "completed",
    priority: "2",
    executor_id: "9",
    father_id: "P-2",
    tags: "TAG-2",
    attachments: ["must-not-copy"],
    thread_id: "must-not-copy"
  });

  assert.equal(result.status, "completed");
  assert.equal(result.outcome, "source_deleted");
  assert.deepEqual(calls, [
    ["create", { project_id: "2", content: "copied body", state: "completed", priority: "2", executor_id: "9", father_id: "P-2", tags: "TAG-2" }],
    ["delete", "T-1"]
  ]);
  assert.equal(state.store.platform.task_sync.projects["1"].tasks.some((task) => task.id === "T-1"), false);
  assert.equal(state.store.platform.task_sync.projects["2"].tasks.some((task) => task.id === "T-2"), true);
  assert.deepEqual(state.store.platform.task_sync.task_replacements, {});
});

test("task product replacement never deletes the source when target creation fails", async () => {
  const state = createState(replacementStore());
  let deleteCalls = 0;
  const platformSource = {
    async listProjectTasks(projectId) { return state.store.platform.task_sync.projects[String(projectId)].tasks; },
    async listProjectTags() { return []; },
    async createTask() { throw new Error("target create failed"); },
    async deleteTask() { deleteCalls += 1; }
  };
  const coordinator = createWorkSyncCoordinator({
    runManager: state.runManager,
    taskSource: authenticatedTaskSource(replacementProjects(), platformSource),
    platformSource
  });

  await assert.rejects(coordinator.replaceTaskProject({ source_task_id: "T-1", target_project_id: "2" }), /target create failed/);

  assert.equal(deleteCalls, 0);
  assert.equal(state.store.platform.task_sync.projects["1"].tasks.some((task) => task.id === "T-1"), true);
  assert.deepEqual(state.store.platform.task_sync.task_replacements, {});
});

test("task product replacement persists a delete failure and retries without creating another target", async () => {
  const state = createState(replacementStore());
  let createCalls = 0;
  let deleteCalls = 0;
  let allowDelete = false;
  const remote = {
    "1": [{ ...state.store.platform.task_sync.projects["1"].tasks[0] }],
    "2": []
  };
  const platformSource = {
    async listProjectTasks(projectId) { return remote[String(projectId)].map((task) => ({ ...task })); },
    async listProjectTags() { return []; },
    async createTask(input) {
      createCalls += 1;
      const task = { id: "T-2", project_id: "2", content: input.content, state: input.state };
      remote["2"].push(task);
      return task;
    },
    async deleteTask(taskId) {
      deleteCalls += 1;
      if (!allowDelete) throw Object.assign(new Error("source delete failed"), { code: "network_error" });
      remote["1"] = remote["1"].filter((task) => String(task.id) !== String(taskId));
      return { id: String(taskId), deleted: true };
    }
  };
  let coordinator = createWorkSyncCoordinator({
    runManager: state.runManager,
    taskSource: authenticatedTaskSource(replacementProjects(), platformSource),
    platformSource
  });

  const partial = await coordinator.replaceTaskProject({ source_task_id: "T-1", target_project_id: "2" });
  assert.equal(partial.status, "partial");
  assert.equal(partial.partial_result.target_task_id, "T-2");
  assert.equal(createCalls, 1);
  assert.equal(state.store.platform.task_sync.task_replacements["1:T-1"].status, "source_delete_failed");

  coordinator = createWorkSyncCoordinator({
    runManager: state.runManager,
    taskSource: authenticatedTaskSource(replacementProjects(), platformSource),
    platformSource
  });
  assert.equal((await coordinator.replaceTaskProject({ source_task_id: "T-1", target_project_id: "2" })).status, "partial");
  assert.equal(createCalls, 1);
  allowDelete = true;
  const recovered = await coordinator.retryTaskProjectReplacement({ replacement_id: "1:T-1" });

  assert.equal(recovered.status, "completed");
  assert.equal(createCalls, 1);
  assert.equal(deleteCalls, 2);
  assert.deepEqual(state.store.platform.task_sync.task_replacements, {});
});

test("task product replacement can explicitly keep both confirmed tasks", async () => {
  const state = createState(replacementStore());
  state.store.platform.task_sync.task_replacements["1:T-1"] = {
    id: "1:T-1", status: "source_delete_failed", source_task_id: "T-1", source_project_id: "1",
    target_task_id: "T-2", target_project_id: "2", error: "offline"
  };
  const platformSource = {
    async listProjectTasks(projectId) { return state.store.platform.task_sync.projects[String(projectId)].tasks; },
    async listProjectTags() { return []; }
  };
  const coordinator = createWorkSyncCoordinator({
    runManager: state.runManager,
    taskSource: authenticatedTaskSource(replacementProjects(), platformSource),
    platformSource
  });

  const result = await coordinator.keepTaskProjectReplacement({ replacement_id: "1:T-1" });

  assert.equal(result.outcome, "kept_both");
  assert.deepEqual(state.store.platform.task_sync.task_replacements, {});
  assert.equal(state.store.platform.task_sync.projects["1"].tasks.some((task) => task.id === "T-1"), true);
});

test("a late reconciliation result cannot restore a cleared Work identity", async () => {
  const state = createState({
    platform: { active_workset_id: "WORKSET-DEFAULT", worksets: [{ id: "WORKSET-DEFAULT", name: "Main", project_ids: ["1"] }] }
  });
  let releaseProjects;
  const projects = new Promise((resolve) => { releaseProjects = resolve; });
  const platformSource = {
    async listProjectTasks() { return [{ id: "LATE", project_id: "1", executor_id: "7", state: "pending" }]; },
    async listProjectTags() { return []; },
    async updateTask() {}
  };
  const taskSource = authenticatedTaskSource([], platformSource);
  taskSource.listProjects = async () => projects;
  const coordinator = createWorkSyncCoordinator({ runManager: state.runManager, taskSource, platformSource });

  const pending = coordinator.reconcile();
  await new Promise((resolve) => setImmediate(resolve));
  await coordinator.clearSession();
  releaseProjects([{ id: "1", current_user_id: "7" }]);
  await pending;

  assert.equal(state.store.platform.task_sync.source_status, "logged_out");
  assert.deepEqual(state.store.platform.task_sync.projects, {});
  assert.equal(state.store.platform.task_sync.user, null);
});

function preloadedStore(task) {
  return {
    platform: {
      active_workset_id: "WORKSET-DEFAULT",
      worksets: [{ id: "WORKSET-DEFAULT", name: "Main", project_ids: ["1"] }],
      task_sync: {
        identity_key: "7",
        user: { id: "7" },
        project_catalog: [{ id: "1", name: "Main", current_user_id: "7" }],
        source_status: "healthy",
        projects: {
          "1": {
            project: { id: "1", name: "Main", current_user_id: "7" },
            tasks: [{ id: "T-1", project_id: "1", executor_id: "7", content: "todo", ...task }],
            tags: [], trusted: true, revision: 1
          }
        }
      }
    }
  };
}

function replacementProjects() {
  return [
    { id: "1", name: "Source", current_user_id: "7" },
    { id: "2", name: "Target", current_user_id: "7" }
  ];
}

function replacementStore() {
  return {
    platform: {
      active_workset_id: "WORKSET-DEFAULT",
      worksets: [{ id: "WORKSET-DEFAULT", name: "Main", project_ids: ["1", "2"] }],
      task_sync: {
        identity_key: "7",
        user: { id: "7" },
        project_catalog: replacementProjects(),
        source_status: "healthy",
        projects: {
          "1": { project: replacementProjects()[0], tasks: [{ id: "T-1", project_id: "1", executor_id: "7", content: "source body", state: "pending", comments: ["not copied"] }], tags: [], trusted: true, revision: 1 },
          "2": { project: replacementProjects()[1], tasks: [], tags: [], trusted: true, revision: 1 }
        }
      }
    }
  };
}

function authenticatedTaskSource(projects, platform) {
  return {
    platform,
    async getAuthStatus() { return { authenticated: true, status: "authenticated", masked_identity: "user" }; },
    async getDirectoryCacheKey() { return "test-session"; },
    async getCurrentUser() { return { id: "7", name: "tester" }; },
    async listProjects() { return projects; }
  };
}

function createState(input) {
  let store = normalizeStore({ version: DESKTOP_STORE_VERSION, ...(input || {}) });
  return {
    get store() { return store; },
    runManager: {
      async readDesktopStore() { return structuredClone(store); },
      async updateDesktopStore(updater) {
        store = normalizeStore(await updater(structuredClone(store)) || store);
        return structuredClone(store);
      }
    }
  };
}


test("global reconciliation and project refresh share an in-flight project load", async () => {
  const state = createState({ platform: { active_workset_id: "main", worksets: [{ id: "main", name: "Main", project_ids: ["1"] }] } });
  state.store.platform.task_sync.project_catalog = [{ id: "1" }];
  let release, entered, taskCalls = 0, tagCalls = 0;
  const started = new Promise(r => { entered = r; });
  const blocked = new Promise(r => { release = r; });
  const platform = { async listProjectTasks() { taskCalls++; entered(); await blocked; return []; }, async listProjectTags() { tagCalls++; return []; } };
  const sync = createWorkSyncCoordinator({ runManager: state.runManager, taskSource: authenticatedTaskSource([{ id: "1" }], platform), platformSource: platform });
  const global = sync.reconcile(); await started;
  const project = sync.refreshProject("1"); await new Promise(r => setImmediate(r));
  release(); await Promise.all([global, project]);
  assert.equal(taskCalls, 1); assert.equal(tagCalls, 1);
});

test("events during a shared read drain a subsequent generation without parallel loads", async () => {
  const state = createState({ platform: { active_workset_id: "main", worksets: [{ id: "main", name: "Main", project_ids: ["1"] }] } });
  state.store.platform.task_sync.project_catalog = [{ id: "1" }];
  let release, entered, calls = 0, active = 0, maximum = 0;
  const started = new Promise(r => { entered = r; });
  const blocked = new Promise(r => { release = r; });
  const platform = {
    async listProjectTasks() {
      const version = ++calls; active++; maximum = Math.max(maximum, active);
      if (version === 1) { entered(); await blocked; }
      active--;
      return [{ id: "T1", project_id: "1", state: "pending", content: `version-${version}` }];
    },
    async listProjectTags() { return []; }
  };
  const sync = createWorkSyncCoordinator({ runManager: state.runManager, taskSource: authenticatedTaskSource([{ id: "1" }], platform), platformSource: platform, wait: async () => {} });
  const global = sync.reconcile(); await started;
  const event = sync.invalidateProject("1", { event_types: ["task.updated"] });
  await new Promise(r => setImmediate(r));
  assert.equal(calls, 1);
  release(); await Promise.all([global, event]);
  assert.equal(calls, 2); assert.equal(maximum, 1);
  assert.equal((await sync.getSnapshot()).tasks[0].content, "version-2");
});

test("logout while a dirty read is pending prevents further reads and stale commits", async () => {
  const state = createState();
  state.store.platform.task_sync.project_catalog = [{ id: "1" }];
  let release, entered, calls = 0;
  const started = new Promise(r => { entered = r; });
  const blocked = new Promise(r => { release = r; });
  const platform = { async listProjectTasks() { calls++; entered(); await blocked; return [{ id: "old", project_id: "1" }]; }, async listProjectTags() { return []; } };
  const sync = createWorkSyncCoordinator({ runManager: state.runManager, taskSource: authenticatedTaskSource([{ id: "1" }], platform), platformSource: platform, wait: async () => {} });
  const refresh = sync.refreshProject("1"); await started;
  const event = sync.invalidateProject("1", { event_types: ["task.updated"] });
  await sync.clearSession(); release(); await Promise.all([refresh, event]);
  assert.equal(calls, 1); assert.deepEqual((await sync.getSnapshot()).tasks, []);
});

test("project sync caches directories, while expiry, full sync and logout invalidate them", async () => {
  const state = createState();
  let clock = Date.parse("2026-11-17T00:00:00Z"), users = 0, catalogs = 0;
  const platform = { async listProjectTasks() { return []; }, async listProjectTags() { return []; } };
  const source = authenticatedTaskSource([{ id: "1" }], platform);
  source.getCurrentUser = async () => { users++; return { id: "7" }; };
  source.listProjects = async () => { catalogs++; return [{ id: "1" }]; };
  const sync = createWorkSyncCoordinator({ runManager: state.runManager, taskSource: source, platformSource: platform, now: () => new Date(clock).toISOString() });
  await sync.reconcile({ projectIds: ["1"] });
  await sync.reconcile({ projectIds: ["1"] });
  assert.equal(users, 1); assert.equal(catalogs, 1);
  clock += 60_000;
  await sync.reconcile({ projectIds: ["1"] });
  assert.equal(catalogs, 2);
  await sync.reconcile({ allProjects: true });
  assert.equal(catalogs, 3);
  await sync.clearSession();
  await sync.reconcile({ projectIds: ["1"] });
  assert.equal(users, 4); assert.equal(catalogs, 4);
});

test("directory cache isolates sessions even when display identities collide", async () => {
  const state = createState();
  const platform = { async listProjectTasks() { return []; }, async listProjectTags() { return []; } };
  const source = authenticatedTaskSource([], platform);
  let session = "first", catalogs = 0;
  source.getDirectoryCacheKey = async () => session;
  source.getCurrentUser = async () => ({ id: session });
  source.listProjects = async () => { catalogs++; return [{ id: session }]; };
  const sync = createWorkSyncCoordinator({ runManager: state.runManager, taskSource: source, platformSource: platform });
  await sync.reconcile();
  session = "second";
  const result = await sync.reconcile();
  assert.equal(catalogs, 2);
  assert.equal(result.user.id, "second");
  assert.deepEqual(result.project_catalog.map(p => p.id), ["second"]);
  delete source.getDirectoryCacheKey;
  await sync.reconcile(); await sync.reconcile();
  assert.equal(catalogs, 4, "adapters without a reliable identity must not cache directories");
});

test("feedback messages avoid task/tag reads but mixed and recovery events still reconcile", async () => {
  const state = createState();
  state.store.platform.task_sync.project_catalog = [{ id: "1" }];
  const calls = [];
  const platform = {
    async listProjectTasks() { calls.push("tasks"); return []; },
    async listProjectTags() { calls.push("tags"); return []; }
  };
  const sync = createWorkSyncCoordinator({ runManager: state.runManager, taskSource: authenticatedTaskSource([{ id: "1" }], platform), platformSource: platform, wait: async () => {} });
  await sync.invalidateProject("1", { event_types: ["feedback.message.created"] });
  assert.deepEqual(calls, []);
  await sync.invalidateProject("1", { event_types: ["feedback.message.created", "task.updated"] });
  assert.deepEqual(calls, ["tasks"]);
  calls.length = 0;
  await sync.invalidateProject("1", { event_types: ["system.connected"] });
  assert.deepEqual(calls, ["tasks", "tags"]);
});

test("a persistent write queued before logout cannot recreate the old project", async () => {
  const state = createState();
  const queued = [];
  state.runManager.updateDesktopTaskSync = async mutator => {
    await new Promise(resolve => queued.push(() => { mutator(state.store.platform.task_sync, state.store); resolve(); }));
  };
  const platform = { async listProjectTasks() { return []; }, async listProjectTags() { return []; } };
  const sync = createWorkSyncCoordinator({ runManager: state.runManager, taskSource: authenticatedTaskSource([], platform), platformSource: platform });
  const old = sync.updateRealtimeProjectState("1", { cursor: 42 });
  const logout = sync.clearSession();
  assert.equal(queued.length, 2);
  queued.shift()(); await old;
  assert.equal(state.store.platform.task_sync.projects["1"], undefined);
  queued.shift()(); await logout;
  assert.equal((await sync.getSnapshot()).source_status, "logged_out");
});

test("realtime invalidation rejects a tag failure while retaining successful task data", async () => {
  const state = createState();
  state.store.platform.task_sync.project_catalog = [{ id: "1" }];
  let failed = true;
  const limited = Object.assign(new Error("tag cooldown"), { code: "rate_limited", status: 429, retryAt: Date.now() + 1000 });
  const platform = {
    async listProjectTasks() { return [{ id: "T1", project_id: "1", state: "pending" }]; },
    async listProjectTags() { if (failed) throw limited; return [{ id: "tag1" }]; }
  };
  const sync = createWorkSyncCoordinator({ runManager: state.runManager, taskSource: authenticatedTaskSource([{ id: "1" }], platform), platformSource: platform, wait: async () => {} });
  await assert.rejects(sync.invalidateProject("1", { event_types: ["system.connected"] }), error => error === limited);
  assert.equal((await sync.getSnapshot()).tasks[0].id, "T1");
  failed = false;
  await sync.invalidateProject("1", { event_types: ["system.connected"] });
  assert.equal((await sync.getSnapshot()).tags[0].id, "tag1");
});

test("full refresh overlapping a task-only read retains its tag demand", async () => {
  const state = createState();
  state.store.platform.task_sync.project_catalog = [{ id: "1" }];
  let entered, release, count = 0, tags = 0;
  const started = new Promise(r => { entered = r; });
  const blocked = new Promise(r => { release = r; });
  const platform = { async listProjectTasks() { if (++count === 1) { entered(); await blocked; } return []; }, async listProjectTags() { tags++; return []; } };
  const sync = createWorkSyncCoordinator({ runManager: state.runManager, taskSource: authenticatedTaskSource([{ id: "1" }], platform), platformSource: platform, wait: async () => {} });
  const task = sync.invalidateProject("1", { event_types: ["task.updated"] });
  await started;
  const full = sync.refreshProject("1");
  assert.equal(tags, 0);
  release(); await Promise.all([task, full]);
  assert.equal(tags, 1);
});

test("full refresh waiting for task-only work does not restart after logout", async () => {
  const state = createState();
  state.store.platform.task_sync.project_catalog = [{ id: "1" }];
  let entered, release, calls = 0;
  const started = new Promise(r => { entered = r; });
  const blocked = new Promise(r => { release = r; });
  const platform = { async listProjectTasks() { calls++; entered(); await blocked; return []; }, async listProjectTags() { calls++; return []; } };
  const sync = createWorkSyncCoordinator({ runManager: state.runManager, taskSource: authenticatedTaskSource([{ id: "1" }], platform), platformSource: platform, wait: async () => {} });
  const task = sync.invalidateProject("1", { event_types: ["task.updated"] });
  await started;
  const full = sync.refreshProject("1");
  await sync.clearSession(); release();
  await Promise.all([task, full]);
  assert.equal(calls, 1);
  assert.equal((await sync.getSnapshot()).source_status, "logged_out");
});

test("unknown task events conservatively refresh both collections", async () => {
  const state = createState();
  state.store.platform.task_sync.project_catalog = [{ id: "1" }];
  let tags = 0;
  const platform = { async listProjectTasks() { return []; }, async listProjectTags() { tags++; return []; } };
  const sync = createWorkSyncCoordinator({ runManager: state.runManager, taskSource: authenticatedTaskSource([{ id: "1" }], platform), platformSource: platform, wait: async () => {} });
  await sync.invalidateProject("1", { event_types: ["task.future_schema"] });
  assert.equal(tags, 1);
});

test("tag events read only tags without establishing task trust", async () => {
  const state = createState();
  state.store.platform.task_sync.project_catalog = [{ id: "1" }];
  let tasks = 0, tags = 0;
  const platform = { async listProjectTasks() { tasks++; return []; }, async listProjectTags() { tags++; return [{ id: "tag1" }]; } };
  const sync = createWorkSyncCoordinator({ runManager: state.runManager, taskSource: authenticatedTaskSource([{ id: "1" }], platform), platformSource: platform, wait: async () => {} });
  await sync.invalidateProject("1", { event_types: ["tag.updated"] });
  assert.equal(tasks, 0); assert.equal(tags, 1);
  assert.equal((await sync.getRealtimeProjectState("1")).trusted, false);
  await sync.invalidateProject("1", { event_types: ["tag.deleted", "task.updated"] });
  assert.equal(tasks, 1); assert.equal(tags, 2);
});

test("late global results cannot overwrite newer project resources", async () => {
  const state = createState();
  const projects = [{ id: "1" }, { id: "2" }];
  state.store.platform.task_sync.project_catalog = projects;
  let release, entered, version = 0;
  const started = new Promise(r => { entered = r; });
  const blocked = new Promise(r => { release = r; });
  const platform = {
    async listProjectTasks(id) {
      if (id === "2") { entered(); await blocked; return []; }
      return [{ id: "T1", project_id: "1", state: "pending", content: `v${++version}` }];
    },
    async listProjectTags() { return []; }
  };
  const sync = createWorkSyncCoordinator({ runManager: state.runManager, taskSource: authenticatedTaskSource(projects, platform), platformSource: platform });
  const global = sync.reconcile({ allProjects: true });
  await started; await new Promise(r => setImmediate(r));
  await sync.refreshProject("1");
  assert.equal((await sync.getSnapshot()).tasks[0].content, "v2");
  release(); await global;
  assert.equal((await sync.getSnapshot()).tasks[0].content, "v2");
});

test("task events during a tag read retain both resources without rereading unrelated tags", async () => {
  const state = createState();
  state.store.platform.task_sync.project_catalog = [{ id: "1" }];
  let entered, release, tasks = 0, tags = 0;
  const started = new Promise(r => { entered = r; });
  const blocked = new Promise(r => { release = r; });
  const platform = {
    async listProjectTasks() { tasks++; return [{ id: "T1", project_id: "1", state: "pending" }]; },
    async listProjectTags() { tags++; entered(); await blocked; return [{ id: "tag1" }]; }
  };
  const sync = createWorkSyncCoordinator({ runManager: state.runManager, taskSource: authenticatedTaskSource([{ id: "1" }], platform), platformSource: platform, wait: async () => {} });
  const tag = sync.invalidateProject("1", { event_types: ["tag.updated"] });
  await started;
  const task = sync.invalidateProject("1", { event_types: ["task.updated"] });
  await new Promise(r => setImmediate(r));
  assert.equal(tasks, 0);
  release(); await Promise.all([tag, task]);
  assert.equal(tags, 1); assert.equal(tasks, 1);
  const snapshot = await sync.getSnapshot();
  assert.equal(snapshot.tasks[0].id, "T1"); assert.equal(snapshot.tags[0].id, "tag1");
});

test("successful task-only refresh preserves an unresolved tag error", async () => {
  const state = createState();
  state.store.platform.task_sync.project_catalog = [{ id: "1" }];
  let tagFailed = true;
  const platform = { async listProjectTasks() { return []; }, async listProjectTags() { if (tagFailed) throw new Error("tags unavailable"); return []; } };
  const sync = createWorkSyncCoordinator({ runManager: state.runManager, taskSource: authenticatedTaskSource([{ id: "1" }], platform), platformSource: platform, wait: async () => {} });
  await assert.rejects(sync.invalidateProject("1", { event_types: ["tag.updated"] }));
  await sync.invalidateProject("1", { event_types: ["task.updated"] });
  let snapshot = await sync.getSnapshot();
  assert.equal(snapshot.source_status, "degraded");
  assert.equal(snapshot.errors[0].section, "tags");
  tagFailed = false;
  await sync.invalidateProject("1", { event_types: ["tag.updated"] });
  snapshot = await sync.getSnapshot();
  assert.equal(snapshot.source_status, "healthy");
  assert.deepEqual(snapshot.errors, []);
});

test("late global failure does not replace a newer successful project refresh", async () => {
  const state = createState();
  const projects = [{ id: "1" }, { id: "2" }];
  state.store.platform.task_sync.project_catalog = projects;
  let entered, release, attempts = 0;
  const started = new Promise(r => { entered = r; });
  const blocked = new Promise(r => { release = r; });
  const platform = {
    async listProjectTasks(id) {
      if (id === "2") { entered(); await blocked; return []; }
      if (++attempts === 1) throw new Error("old failure");
      return [{ id: "T1", project_id: "1", state: "pending" }];
    }, async listProjectTags() { return []; }
  };
  const sync = createWorkSyncCoordinator({ runManager: state.runManager, taskSource: authenticatedTaskSource(projects, platform), platformSource: platform });
  const global = sync.reconcile({ allProjects: true });
  await started; await new Promise(r => setImmediate(r));
  await sync.refreshProject("1");
  release(); await global;
  const snapshot = await sync.getSnapshot();
  assert.deepEqual(snapshot.errors, []);
  assert.equal(snapshot.source_status, "healthy");
  assert.equal(snapshot.tasks[0].id, "T1");
});

test("late global success cannot clear a newer task failure", async () => {
  const state = createState();
  const projects = [{ id: "1" }, { id: "2" }];
  state.store.platform.task_sync.project_catalog = projects;
  let entered, release, attempts = 0;
  const started = new Promise(r => { entered = r; });
  const blocked = new Promise(r => { release = r; });
  const platform = {
    async listProjectTasks(id) {
      if (id === "2") { entered(); await blocked; return []; }
      if (++attempts > 1) throw new Error("new failure");
      return [];
    }, async listProjectTags() { return []; }
  };
  const sync = createWorkSyncCoordinator({ runManager: state.runManager, taskSource: authenticatedTaskSource(projects, platform), platformSource: platform });
  const global = sync.reconcile({ allProjects: true });
  await started; await new Promise(r => setImmediate(r));
  await assert.rejects(sync.refreshProject("1"), /new failure/);
  release(); await global;
  const snapshot = await sync.getSnapshot();
  assert.equal(snapshot.source_status, "degraded");
  assert.equal(snapshot.errors[0].message, "new failure");
  assert.equal((await sync.getRealtimeProjectState("1")).error, "new failure");
  assert.equal((await sync.getRealtimeProjectState("1")).state, "degraded");
  assert.equal(state.store.platform.task_sync.rehydration_required, true);
});

test("create update and delete confirmations read only the target project tasks", async () => {
  const state = createState();
  state.store.platform.task_sync.project_catalog = [{ id: "1" }, { id: "2" }];
  let remote = [], taskReads = [], tagReads = 0;
  const platform = {
    async listProjectTasks(id) { taskReads.push(id); return structuredClone(remote); },
    async listProjectTags() { tagReads++; return []; },
    async createTask() { const task = { id: "T1", project_id: "1", state: "pending", content: "created" }; remote = [task]; return task; },
    async updateTask(id, input) { remote = [{ ...remote[0], ...input }]; return remote[0]; },
    async deleteTask() { remote = []; return { deleted: true }; }
  };
  const sync = createWorkSyncCoordinator({ runManager: state.runManager, taskSource: authenticatedTaskSource([{ id: "1" }], platform), platformSource: platform });
  await sync.createTask({ project_id: "1", content: "created" });
  await sync.updateTask("T1", { content: "updated" });
  await sync.deleteTask("T1");
  assert.deepEqual(taskReads, ["1", "1", "1"]);
  assert.equal(tagReads, 0);
  assert.deepEqual((await sync.getSnapshot()).tasks, []);
});

test("successful update retains its response when confirmation is rate limited", async () => {
  const state = createState();
  state.store.platform.task_sync.project_catalog = [{ id: "1" }];
  let failed = false, writes = 0;
  const task = { id: "T1", project_id: "1", state: "pending", content: "before" };
  const platform = {
    async listProjectTasks() { if (failed) throw Object.assign(new Error("cooling down"), { status: 429, code: "rate_limited" }); return [task]; },
    async listProjectTags() { return []; },
    async updateTask(id, input) { writes++; failed = true; return { ...task, ...input }; }
  };
  const sync = createWorkSyncCoordinator({ runManager: state.runManager, taskSource: authenticatedTaskSource([{ id: "1" }], platform), platformSource: platform });
  await sync.refreshProject("1");
  const events = []; sync.onEvent(event => events.push(event));
  await assert.rejects(sync.updateTask("T1", { state: "completed", content: "saved" }), error => {
    assert.equal(error.code, "post_write_confirmation_failed");
    assert.equal(error.details.remote_committed, true);
    assert.equal(error.details.response.content, "saved");
    return true;
  });
  assert.equal(writes, 1);
  const snapshot = await sync.getSnapshot();
  assert.equal(snapshot.tasks[0].content, "saved");
  assert.equal(snapshot.errors[0].code, "rate_limited");
  assert.equal(snapshot.source_status, "degraded");
  assert.equal(events.some(event => event.reason === "task-mutation"), false);
});

test("successful deletion remains removed when confirmation fails", async () => {
  const state = createState();
  state.store.platform.task_sync.project_catalog = [{ id: "1" }];
  let deleted = false;
  const platform = {
    async listProjectTasks() { if (deleted) throw Object.assign(new Error("cooldown"), { code: "rate_limited", status: 429 }); return [{ id: "T1", project_id: "1", state: "pending" }]; },
    async listProjectTags() { return []; },
    async deleteTask() { deleted = true; return { deleted: true }; }
  };
  const sync = createWorkSyncCoordinator({ runManager: state.runManager, taskSource: authenticatedTaskSource([{ id: "1" }], platform), platformSource: platform });
  await sync.refreshProject("1");
  const events = []; sync.onEvent(event => events.push(event));
  assert.deepEqual(await sync.deleteTask("T1"), { deleted: true });
  const snapshot = await sync.getSnapshot();
  assert.deepEqual(snapshot.tasks, []);
  assert.equal(snapshot.errors[0].code, "rate_limited");
  assert.equal(events.some(e => e.reason === "task-mutation"), false);
});

test("first tag-only rate limit preserves the original error without a cached project", async () => {
  const state = createState();
  state.store.platform.task_sync.project_catalog = [{ id: "1" }];
  const failure = Object.assign(new Error("cooldown"), { code: "rate_limited", status: 429 });
  const platform = { async listProjectTags() { throw failure; } };
  const sync = createWorkSyncCoordinator({ runManager: state.runManager, taskSource: authenticatedTaskSource([{ id: "1" }], platform), platformSource: platform });
  await assert.rejects(sync.refreshProject("1", { tagsOnly: true }), error => error === failure);
  assert.equal((await sync.getSnapshot()).errors[0].code, "rate_limited");
});

 test("sync errors retain the shared cooldown deadline", async () => {
  const state = createState();
  state.store.platform.task_sync.project_catalog = [{ id: "1" }];
  const failure = Object.assign(new Error("cooldown"), { code: "rate_limited", status: 429, retryAt: 1800000000000, retryAfterMs: 30000 });
  const platform = { async listProjectTasks() { throw failure; }, async listProjectTags() { return []; } };
  const sync = createWorkSyncCoordinator({ runManager: state.runManager, taskSource: authenticatedTaskSource([{ id: "1" }], platform), platformSource: platform });
  await assert.rejects(sync.refreshProject("1"));
  const error = (await sync.getSnapshot()).errors[0];
  assert.equal(error.retry_at, failure.retryAt);
  assert.equal(error.retry_after_ms, 30000);
});

test("project refresh exposes newer data time than the prior global reconciliation", async () => {
  const state = createState();
  state.store.platform.task_sync.project_catalog = [{ id: "1" }];
  state.store.platform.task_sync.last_reconciled_at = "2026-01-01T00:00:00.000Z";
  const platform = { async listProjectTasks() { return []; }, async listProjectTags() { return []; } };
  const sync = createWorkSyncCoordinator({ runManager: state.runManager, taskSource: authenticatedTaskSource([{ id: "1" }], platform), platformSource: platform, now: () => "2026-02-01T00:00:00.000Z" });
  await sync.refreshProject("1");
  assert.equal((await sync.getSnapshot()).synced_at, "2026-02-01T00:00:00.000Z");
});

test("realtime cooldown survives data refresh and snapshot projection", async () => {
  const state = createState();
  state.store.platform.task_sync.project_catalog = [{ id: "1" }];
  const platform = { async listProjectTasks() { return []; }, async listProjectTags() { return []; } };
  const sync = createWorkSyncCoordinator({ runManager: state.runManager, taskSource: authenticatedTaskSource([{ id: "1" }], platform), platformSource: platform });
  const retry_at = "2027-01-01T00:00:00.000Z";
  await sync.updateRealtimeProjectState("1", { state: "degraded", retry_at });
  await sync.refreshProject("1");
  assert.equal((await sync.getSnapshot()).realtime.projects["1"].retry_at, retry_at);
});

test("logout during remote update preserves success without restoring old session data", async () => {
  const state = createState();
  state.store.platform.task_sync.project_catalog = [{ id: "1" }];
  let release, entered, reads = 0;
  const started = new Promise(resolve => { entered = resolve; });
  const pending = new Promise(resolve => { release = resolve; });
  const task = { id: "T1", project_id: "1", state: "pending", content: "old" };
  const platform = {
    async listProjectTasks() { reads++; return [task]; }, async listProjectTags() { return []; },
    async updateTask() { entered(); return pending; }
  };
  const sync = createWorkSyncCoordinator({ runManager: state.runManager, taskSource: authenticatedTaskSource([{ id: "1" }], platform), platformSource: platform });
  await sync.refreshProject("1");
  const update = sync.updateTask("T1", { content: "saved" });
  await started; await sync.clearSession();
  release({ ...task, content: "saved" });
  assert.equal((await update).content, "saved");
  assert.equal(reads, 1);
  assert.deepEqual((await sync.getSnapshot()).tasks, []);
});

for (const operation of ["create", "delete"]) {
  test(`logout during remote ${operation} retains success without old-session refresh`, async () => {
    const state = createState();
    state.store.platform.task_sync.project_catalog = [{ id: "1" }];
    let release, entered, reads = 0;
    const started = new Promise(resolve => { entered = resolve; });
    const pending = new Promise(resolve => { release = resolve; });
    const task = { id: "T1", project_id: "1", state: "pending", content: "saved" };
    const platform = {
      async listProjectTasks() { reads++; return [task]; }, async listProjectTags() { return []; },
      async createTask() { entered(); return pending; },
      async deleteTask() { entered(); return pending; }
    };
    const sync = createWorkSyncCoordinator({ runManager: state.runManager, taskSource: authenticatedTaskSource([{ id: "1" }], platform), platformSource: platform });
    await sync.refreshProject("1");
    const writing = operation === "create" ? sync.createTask(task) : sync.deleteTask("T1");
    await started;
    await sync.clearSession();
    const response = operation === "create" ? task : { deleted: true };
    release(response);
    assert.deepEqual(await writing, response);
    assert.equal(reads, 1);
    assert.deepEqual((await sync.getSnapshot()).tasks, []);
  });
}

for (const operation of ["create", "update", "delete"]) {
  for (const persistent of [false, true]) {
    test(`${operation} preserves remote success when local storage fails (${persistent ? "persistent" : "once"})`, async () => {
      const state = createState();
      state.store.platform.task_sync.project_catalog = [{ id: "1" }];
      const task = { id: "T1", project_id: "1", state: "pending", content: "saved" };
      let writes = 0;
      const response = operation === "delete" ? { deleted: true } : task;
      const platform = {
        async listProjectTasks() { return [task]; }, async listProjectTags() { return []; },
        async createTask() { writes++; return response; },
        async updateTask() { writes++; return response; },
        async deleteTask() { writes++; return response; }
      };
      const sync = createWorkSyncCoordinator({ runManager: state.runManager, taskSource: authenticatedTaskSource([{ id: "1" }], platform), platformSource: platform });
      await sync.refreshProject("1");
      const original = state.runManager.updateDesktopStore;
      let failures = 0;
      state.runManager.updateDesktopStore = async updater => {
        if (persistent || failures++ === 0) throw new Error("disk unavailable");
        return original(updater);
      };
      const events = []; sync.onEvent(event => events.push(event));
      const result = operation === "create" ? await sync.createTask(task) : operation === "update" ? await sync.updateTask("T1", { content: "saved" }) : await sync.deleteTask("T1");
      assert.deepEqual(result, response);
      assert.equal(writes, 1);
      assert.equal(events.some(event => event.reason === "task-mutation"), false);
      const notification = events.find(event => event.reason === "post-write-sync");
      assert.equal(notification.remote_committed, true);
      assert.match(notification.message, /远端写入已成功/);
      if (!persistent) assert.equal((await sync.getSnapshot()).errors[0].code, "post_write_sync_failed");
    });
  }
}

test('successful state write followed by a different observed state reports sync uncertainty, not write failure', async () => {
  const state = createState();
  state.store.platform.task_sync.project_catalog = [{ id: "1" }];
  const task = { id: "T1", project_id: "1", state: "pending", content: "task" };
  const saved = { ...task, state: "in_progress" };
  let writes = 0;
  const platform = {
    async listProjectTasks() { return [task]; }, async listProjectTags() { return []; },
    async updateTask() { writes++; return saved; }
  };
  const sync = createWorkSyncCoordinator({ runManager: state.runManager, taskSource: authenticatedTaskSource([{ id: "1" }], platform), platformSource: platform });
  await sync.refreshProject("1");
  const events = []; sync.onEvent(event => events.push(event));
  await assert.rejects(sync.updateTaskState({ taskId: "T1", state: "in_progress", expectedState: "pending" }), error => {
    assert.equal(error.code, "post_write_confirmation_failed");
    assert.equal(error.details.remote_committed, true);
    assert.deepEqual(error.details.response, saved);
    assert.equal(error.details.observed_state, "pending");
    return true;
  });
  assert.equal(writes, 1);
  const snapshot = await sync.getSnapshot();
  assert.equal(snapshot.tasks[0].state, "pending");
  assert.equal(snapshot.errors[0].code, "post_write_sync_failed");
  assert.equal(events.some(event => event.remote_committed && /后续读取未确认/.test(event.message)), true);
  assert.equal(events.some(event => event.reason === "task-mutation"), false);
});

for (const operation of ['create', 'update']) {
  test(`${operation} retains acknowledged response when final local confirmation read fails`, async () => {
    const state = createState();
    state.store.platform.task_sync.project_catalog = [{ id: '1' }];
    const task = { id: 'T1', project_id: '1', state: 'pending', content: 'saved' };
    const platform = { async listProjectTasks() { return [task]; }, async listProjectTags() { return []; }, async createTask() { return task; }, async updateTask() { return task; } };
    const sync = createWorkSyncCoordinator({ runManager: state.runManager, taskSource: authenticatedTaskSource([{ id: '1' }], platform), platformSource: platform });
    await sync.refreshProject('1');
    const read = state.runManager.readDesktopStore;
    let armed = false;
    state.runManager.readDesktopStore = async () => {
      if (armed) {
        armed = false;
        throw new Error('final read unavailable');
      }
      return read();
    };
    const events = [];
    sync.onEvent(event => {
      events.push(event);
      if (event.type === 'work.changed' && event.reason === (operation === 'create' ? 'task-created' : 'task-updated')) armed = true;
    });
    const response = operation === 'create' ? await sync.createTask(task) : await sync.updateTask('T1', { content: 'saved' });
    assert.deepEqual(response, task);
    assert.equal(events.some(event => event.remote_committed && /final read unavailable/.test(event.message)), true);
    assert.equal((await sync.getSnapshot()).errors[0].code, 'post_write_sync_failed');
  });
}

for (const failure of ['storage', 'refresh', 'logout']) {
  test(`state write acknowledgment cannot confirm Automation state after ${failure}`, async () => {
    const state = createState(); state.store.platform.task_sync.project_catalog = [{ id: '1' }];
    const task = { id: 'T1', project_id: '1', state: 'pending' }, saved = { ...task, state: 'in_progress' };
    let written = false, sync;
    const platform = {
      async listProjectTasks() { if (written && failure === 'refresh') throw new Error('offline'); return [task]; },
      async listProjectTags() { return []; },
      async updateTask() {
        written = true;
        if (failure === 'storage') state.runManager.updateDesktopStore = async () => { throw new Error('disk'); };
        if (failure === 'logout') await sync.clearSession();
        return saved;
      }
    };
    sync = createWorkSyncCoordinator({ runManager: state.runManager, taskSource: authenticatedTaskSource([{ id: '1' }], platform), platformSource: platform });
    await sync.refreshProject('1');
    await assert.rejects(sync.updateTaskState({ taskId: 'T1', state: 'in_progress' }), error => {
      assert.equal(error.code, 'post_write_confirmation_failed');
      assert.equal(error.details.remote_committed, true);
      assert.deepEqual(error.details.response, saved);
      return true;
    });
  });
}

test('full catalog refresh removes errors belonging to revoked projects', async () => {
  const state = createState({ platform: { active_workset_id: 'main', worksets: [{ id: 'main', project_ids: ['1'] }] } });
  let projects = [{ id: '1' }];
  const platform = { async listProjectTasks() { throw new Error('old project offline'); }, async listProjectTags() { return []; } };
  const source = authenticatedTaskSource(projects, platform);
  source.listProjects = async () => projects;
  const sync = createWorkSyncCoordinator({ runManager: state.runManager, taskSource: source, platformSource: platform });
  assert.equal((await sync.reconcile({ allProjects: true })).errors.length, 1);
  projects = [];
  const result = await sync.reconcile({ allProjects: true });
  assert.deepEqual(result.errors, []);
  assert.equal(result.source_status, 'healthy');
});

test('catalog permission cleanup preserves errors for remaining accessible projects', async () => {
  const state = createState({ platform: { active_workset_id: 'main', worksets: [{ id: 'main', project_ids: ['1','2'] }] } });
  let projects = [{ id: '1' }, { id: '2' }];
  const platform = { async listProjectTasks(id) { throw new Error(`offline ${id}`); }, async listProjectTags() { return []; } };
  const source = authenticatedTaskSource(projects, platform);
  source.listProjects = async () => projects;
  const sync = createWorkSyncCoordinator({ runManager: state.runManager, taskSource: source, platformSource: platform });
  assert.equal((await sync.reconcile({ allProjects: true })).errors.length, 2);
  projects = [{ id: '2' }];
  const result = await sync.reconcile({ allProjects: true });
  assert.deepEqual(result.errors.map(error => error.project_id), ['2']);
  assert.equal(result.source_status, 'degraded');
});

test('catalog 429 schedules one automatic recovery without realtime subscriptions and clears it on logout', async () => {
  const state = createState({ platform: { active_workset_id: 'main', worksets: [{ id: 'main', name: 'Main', project_ids: ['1'] }] } });
  const timers = new Set(); let limited = true, time = 1000, reads = 0;
  const platform = { async listProjectTasks() { reads++; return []; }, async listProjectTags() { return []; } };
  const source = authenticatedTaskSource([{ id: '1' }], platform);
  const originalList = source.listProjects;
  source.listProjects = async () => {
    if (limited) throw Object.assign(Error('limited'), { code: 'rate_limited', status: 429, retryAt: 31000 });
    return originalList();
  };
  const sync = createWorkSyncCoordinator({ runManager: state.runManager, taskSource: source, platformSource: platform,
    now: () => new Date(time).toISOString(), random: () => 0,
    setTimer(fn, ms) { const t = { fn, ms }; timers.add(t); return t; }, clearTimer(t) { timers.delete(t); } });
  await sync.reconcile(); assert.equal(reads, 0); assert.equal(timers.size, 1);
  const timer = [...timers][0]; assert.equal(timer.ms, 30000);
  limited = false; time = 31000; timers.delete(timer); timer.fn();
  for (let i = 0; i < 10; i++) await new Promise(resolve => setImmediate(resolve));
  assert.equal(reads, 1); assert.equal((await sync.getSnapshot()).source_status, 'healthy'); assert.equal(timers.size, 0);
  limited = true; await sync.reconcile({ allProjects: true }); assert.equal(timers.size, 1);
  const cancelled = [...timers][0];
  await sync.clearSession(); assert.equal(timers.size, 0);
  cancelled.fn(); await new Promise(resolve => setImmediate(resolve)); assert.equal(timers.size, 0);
  await sync.reconcile(); assert.equal(timers.size, 1);
  sync.stop();
  assert.equal(timers.size, 0);
});

test("metadata selectors do not traverse task collections and results remain isolated", async () => {
  const store = { platform: { task_sync: { user: { id: 'u' }, project_catalog: [{ id: '1' }] } } };
  Object.defineProperty(store.platform.task_sync, 'projects', { get() { throw new Error('unexpected full projection'); } });
  const coordinator = createWorkSyncCoordinator({ runManager: { captureDesktopStateView: async () => ({ state: store }) }, taskSource: {}, platformSource: {} });
  const result = await coordinator.querySnapshot(s => ({ user: s.user, catalog: s.project_catalog }));
  result.user.id = 'changed';
  result.catalog[0].id = 'changed';
  assert.equal(store.platform.task_sync.user.id, 'u');
  assert.equal(store.platform.task_sync.project_catalog[0].id, '1');
});

test("project queries avoid unrelated records, isolate results and observe subsequent state", async () => {
  const projects = { '1': { tasks: [{ id: 't', project_id: '1', content: 'before' }] } };
  Object.defineProperty(projects, '2', { enumerable: true, get() { throw new Error('unrelated project traversed'); } });
  const store = { platform: { task_sync: { projects } } };
  const coordinator = createWorkSyncCoordinator({ runManager: { captureDesktopStateView: async () => ({ state: store }) }, taskSource: {}, platformSource: {} });
  const first = await coordinator.getProjectTasks('1');
  first[0].content = 'caller mutation';
  assert.equal(projects['1'].tasks[0].content, 'before');
  projects['1'].tasks[0].content = 'after';
  assert.equal((await coordinator.getProjectTasks('1'))[0].content, 'after');
  assert.deepEqual(await coordinator.getProjectTasks('missing'), []);
  store.platform.task_sync = {};
  assert.deepEqual(await coordinator.getProjectTasks('1'), []);
});

test("scoped Workbench and Chat reads avoid copying unrelated tasks and honor the captured catalog", async () => {
  const otherTask = { id: "other", project_id: "2", get content() { throw new Error("unrelated task copied"); } };
  const syncState = {
    user: { id: "user" },
    project_catalog: [{ id: "1", current_user_id: "17" }, { id: "2" }],
    projects: {
      "1": { tasks: Object.freeze([
        Object.freeze({ id: "target", project_id: "1", content: "example" }),
        Object.freeze({ id: "child", project_id: "1", father_id: "target" })
      ]) },
      "2": { tasks: [otherTask], cursor: 41 }
    }
  };
  let view = { state: { platform: { task_sync: syncState } } };
  const coordinator = createWorkSyncCoordinator({
    runManager: { captureDesktopStateView: async () => view },
    taskSource: {},
    platformSource: {}
  });
  assert.deepEqual(await coordinator.getRealtimeCursor("2"), { cursor: 41 });
  assert.deepEqual(await coordinator.querySnapshot((_snapshot, readProject) => readProject("1").tasks.map(task => task.id)),
    ["target", "child"]);
  const context = await coordinator.getTaskContext("target");
  assert.equal(context.project_catalog[0].current_user_id, "17");
  assert.equal(context.children[0].id, "child");
  context.task.content = "caller mutation";
  assert.equal((await coordinator.getTaskContext("target")).task.content, "example");
  view = { state: { platform: { task_sync: { ...syncState, project_catalog: [{ id: "2" }] } } } };
  assert.equal(await coordinator.getTaskContext("target"), null);
});

test("feedback-only invalidation with a commit-only caller leaves the task view unread", async () => {
  const coordinator = createWorkSyncCoordinator({
    runManager: { captureDesktopStateView() { throw new Error("task view read"); } },
    taskSource: {},
    platformSource: {}
  });
  await coordinator.invalidateProjectState("1", { event_types: ["feedback.message.created"] });
});
