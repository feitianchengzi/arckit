import {briefSnapshot} from '../src/workbench/brief-policy.mjs';
import { automationDeliveryPolicy } from '../src/automation/delivery-policy.mjs';
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  buildAcceptanceFeedbackQueue,
  buildAutomationTask,
  buildCaseBindingRecoveryTask,
  buildQueue,
  createAutomationCoordinator,
  continuationContext,
  extractAuthoritativeCaseBindingFromRun,
  isCanonicalCaseResolved,
  selectTaskCloseoutResult,
  selectNextExecution
} from "../src/automation-coordinator.mjs";
import { DESKTOP_STORE_VERSION, normalizeStore } from "../src/desktop/desktop-store.mjs";

const automationCoordinatorPath = new URL("../src/automation-coordinator.mjs", import.meta.url);

test("automation task preserves only the remote human-authored intent", () => {
  assert.equal(buildAutomationTask({ title: "Fix login", content: "Repair and verify login." }), "Repair and verify login.");
  assert.equal(buildAutomationTask({ title: "display title", content: "  Repair\nexactly.  " }), "  Repair\nexactly.  ");
});

test("Case binding recovery prompts preserve intent and select one explicit protocol path", () => {
  const task = { content: "finish the exact todo" };
  const reuse = buildCaseBindingRecoveryTask(task, "reuse");
  const newCase = buildCaseBindingRecoveryTask(task, "new_case");
  assert.match(reuse, /^finish the exact todo/);
  assert.match(reuse, /Submit bind_closed_case only if one exact canonical Case is closed, resolved/);
  assert.match(reuse, /SHA-256 source digest/);
  assert.match(newCase, /^finish the exact todo/);
  assert.match(newCase, /submit create_case for a new bounded Case/);
});

test("queue remains deterministic and excludes ineligible tasks", () => {
  const queue = buildQueue([
    { id: "2", project_id: "p", state: "pending", priority: 1, confirmed_at: "2026-01-02" },
    { id: "1", project_id: "p", state: "pending", priority: 2, confirmed_at: "2026-01-01" }
  ], {
    project_bindings: { p: "local" },
    project_participation: { p: true },
    snapshot: { projects: [{ id: "p" }], errors: [] }
  }, new Map([["p", { id: "p" }]]), new Map([["local", { id: "local", path: "/workspace" }]]));
  assert.deepEqual(queue.map((item) => item.id), ["1", "2"]);
});

test('explicit enqueue uses project membership with a UUID account identity', async t=>{
  const store=multiProjectStore(1);
  store.automation.queue_paused=true;
  const snapshot=store.automation.snapshot;
  snapshot.user={id:'account-uuid'};
  snapshot.projects[0].current_user_id='42';
  snapshot.tasks[0].executor_id='other';
  const coordinator=createAutomationCoordinator({runManager:fakeRunManager(store,[])});
  t.after(()=>coordinator.dispose());
  await assert.rejects(coordinator.enqueueTask('task-1'),/分配给自己/);
  snapshot.tasks[0].executor_id=42;
  await coordinator.enqueueTask('task-1');
  assert.equal(store.automation.requested_tasks['task-1'],'remote-1');
});

test("Automation projects come from the Catalog even before task readiness exists", async () => {
  const store = normalizeStore({
    version: DESKTOP_STORE_VERSION,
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
        user: { id: "7", name: "tester" },
        project_catalog: [{ id: "12", name: "Atlas", current_user_id: "7" }],
        projects: {},
        source_status: "degraded",
        errors: [{ code: "forbidden", status: 403, message: "tasks forbidden", project_id: "12", section: "tasks" }]
      }
    }
  });
  const coordinator = createAutomationCoordinator({ runManager: fakeRunManager(store, []) });

  const snapshot = await coordinator.getSnapshot();

  assert.deepEqual(snapshot.projects.map((project) => project.id), ["12"]);
  assert.equal(snapshot.projects[0].local_project_id, "LOCAL-12");
  assert.equal(snapshot.projects[0].participating, true);
  assert.equal(snapshot.projects[0].source_status, "error");
  assert.equal(snapshot.projects[0].eligible, false);
  coordinator.dispose();
});

test("top-level Automation keeps unbound Workset projects while a single lane stays isolated", async () => {
  const store = {
    projects: [{ id: "local-100", name: "悦芽音乐", path: "/workspace/yueya-melody" }],
    settings: { task_source: {} },
    platform: {
      active_workset_id: "WORKSET-DEFAULT",
      worksets: [{ id: "WORKSET-DEFAULT", name: "当前产品集", project_ids: ["97", "101", "100"] }]
    },
    automation: {
      enabled: true,
      queue_paused: false,
      project_bindings: { "100": "local-100" },
      project_participation: { "100": true },
      snapshot: {
        source_status: "healthy",
        errors: [],
        user: { id: "7", name: "tester" },
        projects: [
          { id: "97", name: "iForest客户端", current_user_role: "owner" },
          { id: "101", name: "悦芽英语", current_user_role: "owner" },
          { id: "100", name: "悦芽音乐", current_user_role: "owner" }
        ],
        tasks: [],
        synced_at: "2026-08-28T19:21:54.277Z"
      },
      active_executions: {},
      selected_execution_id: "",
      acceptance_feedback_items: [],
      attention_items: [],
      recovery_items: [],
      recent_completions: []
    }
  };
  const observedProjections = [];
  const workSync = {
    attachLocalProjection(current) {
      observedProjections.push(current);
      return current;
    },
    async reconcile() {},
    async refreshProject() {},
    async updateTaskState() { throw new Error("unused"); }
  };
  const coordinator = createAutomationCoordinator({
    runManager: fakeRunManager(store, []),
    workSync
  });

  await coordinator.maybeStartNext();
  const snapshot = await coordinator.getSnapshot();

  assert.deepEqual(snapshot.projects.map((project) => project.id), ["97", "101", "100"]);
  assert.equal(snapshot.projects.find((project) => project.id === "97").local_project_id, "");
  assert.equal(snapshot.projects.find((project) => project.id === "101").local_project_id, "");
  assert.equal(snapshot.projects.find((project) => project.id === "100").local_project_id, "local-100");
  assert.equal(observedProjections.some((current) => (
    current.automation.snapshot.projects.length === 1
      && current.automation.snapshot.projects[0].id === "100"
  )), true);
  coordinator.dispose();
});

test("automation snapshot reads bounded run summaries and only hydrates the active run", async () => {
  const store = recoveryStore({ phase: "running" });
  const calls = { summaries: 0, details: 0, hydratedLists: 0 };
  const runManager = fakeRunManager(store, [], {
    async listRunSummaries() {
      calls.summaries += 1;
      return [{
        id: "RUN-OLD",
        project_id: "local",
        status: "completed",
        run_summary: {
          token_usage: {
            logical_total_tokens: 1200,
            cached_input_tokens: 600,
            uncached_input_tokens: 400,
            output_tokens: 200
          },
          performance: { model_time_ms: 900, command_time_ms: 300 }
        }
      }, {
        id: "RUN-HISTORY",
        project_id: "local",
        status: "completed",
        run_summary: {
          token_usage: {
            logical_total_tokens: 800,
            cached_input_tokens: 300,
            uncached_input_tokens: 350,
            output_tokens: 150
          },
          performance: { model_time_ms: 700, command_time_ms: 200 }
        }
      }];
    },
    async getRun(runId) {
      calls.details += 1;
      assert.equal(runId, "RUN-OLD");
      return { id: runId, project_id: "local", status: "running", activity: { messages: [{ id: "LIVE" }] } };
    },
    async listRuns() {
      calls.hydratedLists += 1;
      throw new Error("Automation snapshot must not hydrate historical Run activity.");
    }
  });
  const coordinator = unconfiguredCoordinator(runManager);

  const snapshot = await coordinator.getSnapshot();

  assert.equal(snapshot.active_run.activity.messages[0].id, "LIVE");
  assert.equal(snapshot.usage_baseline.sample_size, 1);
  assert.equal(snapshot.usage_baseline.logical_total_tokens, 800);
  assert.deepEqual(calls, { summaries: 1, details: 1, hydratedLists: 0 });
  coordinator.dispose();
});

test("automation control and recovery code uses run-id detail instead of project history hydration", async () => {
  const source = await readFile(automationCoordinatorPath, "utf8");
  const controlCode = source.slice(0, source.indexOf("async function listRunSummaries"));
  const detailHelper = source.slice(source.indexOf("async function getRunDetail"), source.indexOf("\nfunction runUsageSummary"));

  assert.doesNotMatch(controlCode, /runManager\.listRuns/);
  assert.match(detailHelper, /runManager\.getRun\(runId\)/);
  assert.match(detailHelper, /projectId \? \{ projectId \} : \{\}/);
});

test("acceptance feedback has an independent stable queue and deterministic execution arbitration", () => {
  const feedbackQueue = buildAcceptanceFeedbackQueue([
    { feedback_id: "AF-2", source_project_id: "p", source_task_id: "t", status: "queued", ready_at: "2026-08-13T00:00:02Z" },
    { feedback_id: "AF-1", source_project_id: "p", source_task_id: "t", status: "queued", ready_at: "2026-08-13T00:00:01Z" },
    { feedback_id: "AF-DONE", source_project_id: "p", source_task_id: "t", status: "resolved", ready_at: "2026-08-13T00:00:00Z" }
  ]);
  assert.deepEqual(feedbackQueue.map((item) => item.feedback_id), ["AF-1", "AF-2"]);
  assert.equal(selectNextExecution([{ id: "TODO-1", created_at: "2026-08-13T00:00:03Z" }], feedbackQueue).kind, "acceptance_feedback");
  assert.equal(selectNextExecution([{ id: "TODO-1", created_at: "2026-08-12T00:00:00Z" }], feedbackQueue).kind, "todo");
});

test("acceptance feedback persists idempotently, keeps the source todo completed, and starts on the same thread", async () => {
  const starts = [];
  const messages = [];
  const store = recoveryStore({ execution_kind: "todo" });
  store.automation.snapshot.source_status = "healthy";
  store.automation.snapshot.tasks[0].state = "completed";
  store.automation.active_task = null;
  store.automation.acceptance_feedback_items = [];
  store.automation.recent_completions.push({
    task_id: "t", project_id: "p", title: "todo", run_id: "RUN-OLD", case_id: "CASE-20260813-001",
    thread_id: "THREAD-PERSISTED", local_project_id: "local", session_id: "SESSION-T", completed_at: "2026-08-13T00:00:00Z"
  });
  const runManager = fakeRunManager(store, starts, {
    async preflightRun() {},
    async listMessages() { return messages; },
    async addMessage(_projectId, message) {
      const entry = { id: `MSG-${messages.length + 1}`, ...message };
      messages.push(entry);
      return entry;
    },
    async startRun(input) {
      starts.push(input);
      return { id: "RUN-FEEDBACK", thread_id: input.threadId, project_id: "local", session_id: input.sessionId };
    }
  });
  const coordinator = createAutomationCoordinator({ runManager, taskSourceFactory() { throw new Error("task source must not be mutated"); } });

  await coordinator.submitAcceptanceFeedback({ taskId: "t", message: "结果仍有旧字段", idempotencyKey: "KEY-1" });
  await coordinator.submitAcceptanceFeedback({ taskId: "t", message: "结果仍有旧字段", idempotencyKey: "KEY-1" });

  assert.equal(store.automation.snapshot.tasks[0].state, "completed");
  assert.equal(store.automation.acceptance_feedback_items.length, 1);
  assert.equal(messages.length, 1);
  assert.equal(messages[0].feedback_id, store.automation.acceptance_feedback_items[0].feedback_id);
  assert.equal(starts.length, 1);
  assert.equal(starts[0].threadId, "THREAD-PERSISTED");
  assert.equal(starts[0].sessionId, "SESSION-T");
  assert.equal(starts[0].runtimeContext.kind, "acceptance_feedback");
  assert.equal(starts[0].runtimeContext.source_run_id, "RUN-OLD");
  const snapshot = await coordinator.getSnapshot({ state: "completed" });
  assert.equal(snapshot.acceptance_feedback_queue.length, 1);
  assert.equal(snapshot.tasks[0].acceptance_feedback_items.length, 1);
  coordinator.dispose();
});

test("accepted tasks cannot receive new acceptance issues", async () => {
  const store = recoveryStore();
  store.automation.snapshot.tasks[0].state = "accepted";
  store.automation.acceptance_feedback_items = [];
  const coordinator = createAutomationCoordinator({
    runManager: fakeRunManager(store, []),
    taskSourceFactory() { throw new Error("task source must not be contacted"); }
  });

  await assert.rejects(
    coordinator.submitAcceptanceFeedback({ taskId: "t", message: "不应接受", idempotencyKey: "KEY-ACCEPTED" }),
    /只有已完成待办可以提出验收问题/
  );
  assert.equal(store.automation.acceptance_feedback_items.length, 0);
  coordinator.dispose();
});

test("a completed task cannot be accepted while an acceptance issue remains open", async () => {
  const store = recoveryStore();
  store.automation.snapshot.tasks[0].state = "completed";
  store.automation.acceptance_feedback_items = [{
    feedback_id: "AF-OPEN", source_task_id: "t", source_project_id: "p", status: "queued"
  }];
  const coordinator = createAutomationCoordinator({
    runManager: fakeRunManager(store, []),
    taskSourceFactory() { throw new Error("task source must not be contacted"); }
  });

  await assert.rejects(
    coordinator.updateTaskState({ taskId: "t", state: "accepted", expectedState: "completed" }),
    /仍有未解决的验收问题/
  );
  assert.equal(store.automation.snapshot.tasks[0].state, "completed");
  coordinator.dispose();
});

test("Automation consumes a Work-confirmed external state change and safely stops the active Runtime", async () => {
  const store = recoveryStore({ phase: "running" });
  const controls = [];
  const coordinator = createAutomationCoordinator({
    runManager: fakeRunManager(store, [], {
      isRunActive(runId) { return runId === "RUN-OLD"; },
      async controlRun(runId, input) { controls.push({ runId, input }); }
    })
  });
  store.automation.snapshot.tasks[0].state = "cancelled";

  await coordinator.handleTaskProjectionChanged({ reason: "work-confirmed-user-state", dispatch: false });

  assert.deepEqual(controls, [{ runId: "RUN-OLD", input: { type: "interrupt" } }]);
  const recovery = store.automation.recovery_items.find((item) => item.type === "external_state_change");
  assert.equal(recovery.task_id, "t");
  assert.deepEqual(recovery.actions, ["retry_sync", "accept_server_state"]);
  assert.equal(store.automation.active_executions.local.phase, "recovery");
  assert.equal(store.automation.snapshot.tasks[0].state, "cancelled");
  coordinator.dispose();
});

test("Automation safely stops the source execution when Work replaces it with a new task identity", async () => {
  const store = recoveryStore({ phase: "running" });
  const controls = [];
  const coordinator = createAutomationCoordinator({
    runManager: fakeRunManager(store, [], {
      isRunActive(runId) { return runId === "RUN-OLD"; },
      async controlRun(runId, input) { controls.push({ runId, input }); }
    })
  });
  store.automation.snapshot.tasks = [{
    id: "target-task", project_id: "target-project", state: "pending", content: "replacement", executor_id: "7"
  }];

  await coordinator.handleTaskProjectionChanged({ reason: "task-replacement-completed", dispatch: false });

  assert.deepEqual(controls, [{ runId: "RUN-OLD", input: { type: "interrupt" } }]);
  const recovery = store.automation.recovery_items.find((item) => item.type === "task_missing");
  assert.equal(recovery.task_id, "t");
  assert.equal(store.automation.active_executions.local.task_id, "t");
  assert.notEqual(store.automation.active_executions.local.task_id, "target-task");
  assert.equal(store.automation.active_executions.local.phase, "recovery");
  coordinator.dispose();
});

test("a queued acceptance feedback item keeps automation health ready when the todo queue is empty", async () => {
  const store = recoveryStore();
  store.automation.snapshot.source_status = "healthy";
  store.automation.snapshot.tasks[0].state = "completed";
  store.automation.active_task = null;
  store.automation.acceptance_feedback_items = [{
    feedback_id: "AF-READY",
    status: "queued",
    source_project_id: "p",
    source_task_id: "t",
    ready_at: "2026-08-13T00:00:00Z"
  }];
  const coordinator = createAutomationCoordinator({
    runManager: fakeRunManager(store, []),
    taskSourceFactory() { throw new Error("task source must not be contacted"); }
  });

  const snapshot = await coordinator.getSnapshot();

  assert.equal(snapshot.todo_queue.length, 0);
  assert.equal(snapshot.acceptance_feedback_queue.length, 1);
  assert.equal(snapshot.health.state, "ready");
  coordinator.dispose();
});

test("acceptance feedback stays in its own queue while another execution owns the lease", async () => {
  const starts = [];
  const messages = [];
  const store = recoveryStore({ execution_kind: "todo" });
  store.automation.snapshot.source_status = "healthy";
  store.automation.snapshot.tasks.push({
    id: "completed-task",
    project_id: "p",
    title: "completed todo",
    state: "completed"
  });
  store.automation.acceptance_feedback_items = [];
  store.automation.recent_completions.push({
    task_id: "completed-task",
    project_id: "p",
    run_id: "RUN-COMPLETED",
    case_id: "CASE-20260813-002",
    thread_id: "THREAD-COMPLETED",
    local_project_id: "local",
    session_id: "SESSION-COMPLETED",
    completed_at: "2026-08-13T00:00:00Z"
  });
  const runManager = fakeRunManager(store, starts, {
    async listMessages() { return messages; },
    async addMessage(_projectId, message) {
      const entry = { id: "MSG-FEEDBACK", ...message };
      messages.push(entry);
      return entry;
    }
  });
  const coordinator = createAutomationCoordinator({
    runManager,
    taskSourceFactory() { throw new Error("task source must not be contacted"); }
  });

  await coordinator.submitAcceptanceFeedback({
    taskId: "completed-task",
    message: "仍有验收问题",
    idempotencyKey: "KEY-LEASE"
  });

  assert.equal(starts.length, 0);
  assert.equal(store.automation.active_task.task_id, "t");
  assert.equal(store.automation.acceptance_feedback_items[0].status, "queued");
  assert.equal(store.automation.acceptance_feedback_items[0].progress, "等待执行租约");
  assert.equal(store.automation.snapshot.tasks.find((task) => task.id === "completed-task").state, "completed");
  coordinator.dispose();
});

test("concurrent conflicting feedback submissions reject the losing payload before writing its message", async () => {
  const starts = [];
  const messages = [];
  const store = recoveryStore();
  store.automation.snapshot.source_status = "healthy";
  store.automation.snapshot.tasks[0].state = "completed";
  store.automation.active_task = null;
  store.automation.acceptance_feedback_items = [];
  store.automation.recent_completions.push({
    task_id: "t",
    project_id: "p",
    run_id: "RUN-OLD",
    case_id: "CASE-20260813-001",
    thread_id: "THREAD-PERSISTED",
    local_project_id: "local",
    session_id: "SESSION-T"
  });
  let releaseReads;
  let initialReads = 0;
  const bothRead = new Promise((resolve) => { releaseReads = resolve; });
  const runManager = fakeRunManager(store, starts, {
    async readDesktopStore() {
      if (store.automation.acceptance_feedback_items.length === 0 && initialReads < 2) {
        initialReads += 1;
        if (initialReads === 2) releaseReads();
        await bothRead;
      }
      return structuredClone(store);
    },
    async listMessages() { return messages; },
    async addMessage(_projectId, message) {
      const entry = { id: `MSG-${messages.length + 1}`, ...message };
      messages.push(entry);
      return entry;
    },
    async preflightRun() {},
    async startRun(input) {
      starts.push(input);
      return { id: "RUN-FEEDBACK", thread_id: input.threadId, project_id: "local", session_id: input.sessionId };
    }
  });
  const coordinator = createAutomationCoordinator({ runManager, taskSourceFactory() { throw new Error("unused"); } });

  const results = await Promise.allSettled([
    coordinator.submitAcceptanceFeedback({ taskId: "t", message: "问题 A", idempotencyKey: "KEY-RACE" }),
    coordinator.submitAcceptanceFeedback({ taskId: "t", message: "问题 B", idempotencyKey: "KEY-RACE" })
  ]);

  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
  assert.equal(results.filter((result) => result.status === "rejected").length, 1);
  assert.match(results.find((result) => result.status === "rejected").reason.message, /冲突/);
  assert.equal(store.automation.acceptance_feedback_items.length, 1);
  assert.equal(messages.length, 1);
  assert.equal(messages[0].content, store.automation.acceptance_feedback_items[0].original_feedback);
  coordinator.dispose();
});

test("feedback readiness failure preserves an actionable recovery lease", async () => {
  const store = recoveryStore();
  store.automation.snapshot.source_status = "healthy";
  store.automation.snapshot.tasks[0].state = "completed";
  store.automation.active_task = null;
  store.automation.acceptance_feedback_items = [];
  store.automation.recent_completions.push({
    task_id: "t",
    project_id: "p",
    run_id: "RUN-OLD",
    case_id: "CASE-20260813-001",
    thread_id: "THREAD-PERSISTED",
    local_project_id: "local",
    session_id: "SESSION-T"
  });
  const messages = [];
  const coordinator = createAutomationCoordinator({
    runManager: fakeRunManager(store, [], {
      async listMessages() { return messages; },
      async addMessage(_projectId, message) {
        const entry = { id: "MSG-FEEDBACK", ...message };
        messages.push(entry);
        return entry;
      },
      async preflightRun() { throw new Error("Codex unavailable"); }
    }),
    taskSourceFactory() { throw new Error("unused"); }
  });

  await coordinator.submitAcceptanceFeedback({ taskId: "t", message: "问题", idempotencyKey: "KEY-PREFLIGHT" });

  assert.equal(store.automation.active_task.execution_kind, "acceptance_feedback");
  assert.equal(store.automation.active_task.phase, "recovery");
  assert.equal(store.automation.acceptance_feedback_items[0].status, "blocked");
  assert.deepEqual(store.automation.recovery_items[0].actions, ["retry_start", "mark_blocked"]);
  assert.equal(store.automation.recovery_items[0].feedback_id, store.automation.acceptance_feedback_items[0].feedback_id);
  coordinator.dispose();
});

test("closed Case recovery resumes the persisted thread for same-thread closeout", async () => {
  const starts = [];
  const store = {
    projects: [{ id: "local", path: "/workspace", name: "demo" }],
    settings: { task_source: {} },
    automation: {
      enabled: true,
      queue_paused: false,
      project_bindings: { p: "local" },
      project_participation: { p: true },
      snapshot: {
        source_status: "logged_out", errors: [], user: null, projects: [{ id: "p" }],
        tasks: [{ id: "t", project_id: "p", title: "todo", content: "finish", state: "in_progress" }]
      },
      active_task: {
        task_id: "t", project_id: "p", local_project_id: "local", local_project_path: "/workspace",
        task_title: "todo", phase: "recovery", case_id: "CASE-20260809-001", case_status: "resolved",
        case_binding_source: "runtime_ledger", case_binding_run_id: "RUN-OLD", case_bound_at: "2026-08-09T00:00:00Z",
        case_resolved_at: "", closeout_status: "pending", closeout_completed_at: "", remote_completion_status: "pending",
        run_id: "RUN-OLD", session_id: "SESSION-T", thread_id: "THREAD-PERSISTED", started_at: "2026-08-09T00:00:00Z"
      },
      attention_items: [], recovery_items: [], recent_completions: []
    }
  };
  const runManager = fakeRunManager(store, starts);
  const coordinator = createAutomationCoordinator({
    runManager,
    taskSourceFactory() { throw Object.assign(new Error("not logged in"), { code: "unconfigured" }); }
  });
  await coordinator.sync({ dispatch: false });
  assert.equal(starts.length, 1);
  assert.equal(starts[0].threadId, "THREAD-PERSISTED");
  assert.equal(starts[0].runtimeContext.closeout_only, true);
  assert.equal(starts[0].runtimeContext.auto_recovery, undefined);
  assert.equal(starts[0].runtimeContext.case_id, "CASE-20260809-001");
  assert.equal(starts[0].runtimeContext.case_binding.source, 'runtime_ledger');
  assert.equal(starts[0].runtimeContext.original_task, 'finish');
  assert.equal(starts[0].runtimeContext.execution_product, 'automation');
  assert.deepEqual(starts[0].runtimeContext.delivery_policy, automationDeliveryPolicy());
  coordinator.dispose();
});

test("an unbound task never adopts the sole readable closed Case", async () => {
  const starts = [];
  const store = recoveryStore();
  const runManager = fakeRunManager(store, starts, {
    async listProjectCaseStates() {
      return [{
        case_id: "CASE-20260810-003",
        location: "closed",
        record: { id: "CASE-20260810-003", status: "closed", case_resolution: { status: "resolved" } }
      }];
    },
    async getProjectCaseState() {
      throw new Error("An unrelated Case must never be looked up.");
    }
  });
  const coordinator = unconfiguredCoordinator(runManager);

  await coordinator.sync({ dispatch: false });

  assert.equal(starts.length, 0);
  assert.equal(store.automation.active_task.case_id, "");
  assert.equal(store.automation.active_task.case_status, "unbound");
  coordinator.dispose();
});

test("CLI return does not infer a Case from one concurrent repository addition", async () => {
  const starts = [];
  const store = recoveryStore({ phase: "cli_handoff" });
  const runManager = fakeRunManager(store, starts, {
    async listProjectCaseStates() {
      return [{
        case_id: "CASE-20260810-003",
        location: "closed",
        record: { id: "CASE-20260810-003", status: "closed", case_resolution: { status: "resolved" } }
      }];
    }
  });
  const coordinator = unconfiguredCoordinator(runManager);

  await coordinator.resumeRuntimeFromCodexCli();

  assert.equal(starts.length, 0);
  assert.equal(store.automation.active_task.case_id, "");
  assert.equal(store.automation.recovery_items.at(-1).type, "case_reconciliation_failed");
  coordinator.dispose();
});

test("only a trusted ledger write can establish a Case binding", () => {
  const binding = extractAuthoritativeCaseBindingFromRun({
    id: "RUN-CURRENT",
    case_id: "CASE-20260810-099",
    activity: {
      case_id: "CASE-20260810-098",
      controller_frame: { case_id: "CASE-20260810-097" },
      ledger_write_result: {
        parsed: { written: true, case_control_result: { case_id: "CASE-20260810-005" } }
      }
    },
    result: { runtime_result: { case_transition: { case_id: "CASE-20260810-096" } } }
  });

  assert.deepEqual(binding, {
    status: "bound",
    case_id: "CASE-20260810-005",
    case_ids: ["CASE-20260810-005"],
    source: "runtime_ledger",
    run_id: "RUN-CURRENT",
    observations: [{ case_id: "CASE-20260810-005", evidence: "activity.ledger_write_result" }]
  });
});

test("an earlier accepted receipt keeps Case binding after the latest ledger write fails", () => {
  const binding = extractAuthoritativeCaseBindingFromRun({
    id: "RUN-CURRENT",
    activity: {
      ledger_write_receipts: [{
        parsed: { written: true, case_control_result: { case_id: "CASE-20260810-005" } }
      }],
      ledger_write_result: {
        parsed: { written: false, rejection: { kind: "claim_invalid", reason: "later claim failed" } }
      }
    }
  });

  assert.equal(binding.status, "bound");
  assert.equal(binding.case_id, "CASE-20260810-005");
  assert.deepEqual(binding.observations, [{
    case_id: "CASE-20260810-005",
    evidence: "activity.ledger_write_receipts[0]"
  }]);
});

test("accepted receipts for different Cases produce an explicit binding conflict", () => {
  const binding = extractAuthoritativeCaseBindingFromRun({
    id: "RUN-CURRENT",
    activity: {
      ledger_write_receipts: [
        { parsed: { written: true, case_control_result: { case_id: "CASE-20260810-005" } } },
        { parsed: { written: true, command_receipt: { case_id: "CASE-20260810-006" } } }
      ]
    }
  });
  assert.equal(binding.status, "conflict");
  assert.deepEqual(binding.case_ids, ["CASE-20260810-005", "CASE-20260810-006"]);
});

test("canonical completion requires a consistently closed and resolved Case", () => {
  const resolved = {
    location: "closed",
    record: { status: "closed", case_resolution: { status: "resolved" } }
  };
  assert.equal(isCanonicalCaseResolved(resolved), true);
  assert.equal(isCanonicalCaseResolved({ ...resolved, location: "active" }), false);
  assert.equal(isCanonicalCaseResolved({ ...resolved, record: { ...resolved.record, status: "active" } }), false);
  assert.equal(isCanonicalCaseResolved({
    ...resolved,
    record: { ...resolved.record, case_resolution: { status: "unresolved" } }
  }), false);
});

test("closeout result recovery prefers the Runtime envelope and safely falls back to typed Run activity", () => {
  const envelopeResult = closeoutResult({ summary: "envelope" });
  const projectedResult = closeoutResult({ summary: "projected" });
  const messageResult = closeoutResult({ summary: "message" });

  assert.equal(selectTaskCloseoutResult({
    result: { closeout_result: envelopeResult },
    activity: {
      closeout_result: projectedResult,
      messages: [{ structured_data: { value: messageResult } }]
    }
  }), envelopeResult);
  assert.equal(selectTaskCloseoutResult({
    activity: { closeout_result: projectedResult, messages: [] }
  }), projectedResult);
  assert.equal(selectTaskCloseoutResult({
    activity: {
      messages: [
        { structured_data: { value: closeoutResult({ summary: "older" }) } },
        { structured_data: { value: messageResult } }
      ]
    }
  }), messageResult);
});

test("closeout result recovery rejects untyped or malformed structured messages", () => {
  assert.equal(selectTaskCloseoutResult({
    activity: {
      messages: [
        { structured_data: { value: { ...closeoutResult(), schema_version: "arckit-agent-loop-result/v1" } } },
        { structured_data: { value: { ...closeoutResult(), evidence: "not-an-array" } } },
        { content: JSON.stringify(closeoutResult()) }
      ]
    }
  }), null);
});

test("live same-thread closeout recovers a completed result from the typed activity message", async () => {
  const store = recoveryStore({
    phase: "closeout_running",
    case_id: "CASE-20260810-005",
    case_status: "resolved",
    case_binding_source: "runtime_ledger",
    case_binding_run_id: "RUN-BOUND",
    case_bound_at: "2026-08-10T00:00:00Z",
    closeout_status: "running"
  });
  const runManager = fakeRunManager(store, []);
  const coordinator = unconfiguredCoordinator(runManager);

  await runManager.emitEvent({
    type: "run.finished",
    runId: "RUN-OLD",
    status: "completed",
    result: null,
    activity: {
      messages: [{
        kind: "structured",
        structured_data: {
          schema_version: "arckit-task-closeout-result/v1",
          value: closeoutResult({ summary: "Recovered from activity" })
        }
      }]
    }
  });

  assert.equal(store.automation.active_task.closeout_status, "completed");
  assert.equal(store.automation.active_task.phase, "remote_completion_pending");
  assert.equal(store.automation.active_task.closeout_outcome, "no_changes");
  assert.equal(store.automation.recovery_items.length, 0);
  coordinator.dispose();
});

test("detached same-thread closeout recovers a completed result when result.json is missing", async () => {
  const recovered = closeoutResult({ summary: "Recovered after restart" });
  const store = recoveryStore({
    phase: "closeout_running",
    case_id: "CASE-20260810-005",
    case_status: "resolved",
    case_binding_source: "runtime_ledger",
    case_binding_run_id: "RUN-BOUND",
    case_bound_at: "2026-08-10T00:00:00Z",
    closeout_status: "running"
  });
  const runManager = fakeRunManager(store, [], {
    async listRuns() {
      return [{
        id: "RUN-OLD",
        project_id: "local",
        status: "completed",
        activity: {
          messages: [{
            kind: "structured",
            structured_data: {
              schema_version: recovered.schema_version,
              value: recovered
            }
          }]
        }
      }];
    },
    async readRunResult() { return null; }
  });
  const coordinator = unconfiguredCoordinator(runManager);

  await coordinator.sync({ dispatch: false });

  assert.equal(store.automation.active_task, null);
  assert.equal(store.automation.recent_completions[0].task_id, "t");
  assert.equal(store.automation.recovery_items.length, 0);
  coordinator.dispose();
});

test("conflicting trusted ledger Case identifiers enter recovery", async () => {
  const starts = [];
  const store = recoveryStore({
    case_id: "CASE-20260810-005",
    case_status: "active",
    case_binding_source: "runtime_ledger",
    case_binding_run_id: "RUN-BOUND",
    case_bound_at: "2026-08-10T00:00:00Z"
  });
  const runManager = fakeRunManager(store, starts, {
    async listRuns() {
      return [{
        id: "RUN-OLD", project_id: "local", status: "completed",
        activity: {
          ledger_write_result: {
            parsed: { written: true, case_transition_result: { case_id: "CASE-20260810-006" } }
          },
          loop_handoff: { status: "done", next_responsibility: "none" }
        }
      }];
    }
  });
  const coordinator = unconfiguredCoordinator(runManager);

  await coordinator.sync({ dispatch: false });

  assert.equal(starts.length, 0);
  assert.equal(store.automation.active_task.case_id, "CASE-20260810-005");
  assert.equal(store.automation.recovery_items.at(-1).type, "case_binding_conflict");
  coordinator.dispose();
});

test("a Case produced by the task run ledger still resumes resolved closeout", async () => {
  const starts = [];
  const store = recoveryStore();
  const runManager = fakeRunManager(store, starts, {
    async listRuns() {
      return [{
        id: "RUN-OLD", project_id: "local", status: "failed",
        activity: {
          ledger_write_result: {
            parsed: { written: true, case_control_result: { case_id: "CASE-20260810-005" } }
          }
        }
      }];
    },
    async getProjectCaseState(_projectId, caseId) {
      assert.equal(caseId, "CASE-20260810-005");
      return {
        location: "closed",
        record: { id: caseId, status: "closed", updated_at: "2026-08-10T00:00:00Z", case_resolution: { status: "resolved" } }
      };
    }
  });
  const coordinator = unconfiguredCoordinator(runManager);

  await coordinator.sync({ dispatch: false });

  assert.equal(store.automation.active_task.case_id, "CASE-20260810-005");
  assert.equal(store.automation.active_task.case_binding_source, "runtime_ledger");
  assert.equal(store.automation.active_task.case_binding_run_id, "RUN-OLD");
  assert.equal(starts.length, 1);
  assert.equal(starts[0].runtimeContext.closeout_only, true);
  assert.equal(starts[0].runtimeContext.case_id, "CASE-20260810-005");
  assert.equal(starts[0].runtimeContext.case_binding.source, 'runtime_ledger');
  assert.equal(starts[0].runtimeContext.original_task, 'finish');
  assert.equal(starts[0].runtimeContext.execution_product, 'automation');
  assert.deepEqual(starts[0].runtimeContext.delivery_policy, automationDeliveryPolicy());
  coordinator.dispose();
});

test("detached startup recovers an earlier accepted Case receipt after a later failed write", async () => {
  const starts = [];
  const store = recoveryStore();
  const runManager = fakeRunManager(store, starts, {
    async listRuns() {
      return [{
        id: "RUN-OLD", project_id: "local", status: "failed",
        activity: {
          ledger_write_receipts: [{
            parsed: { written: true, case_control_result: { case_id: "CASE-20260810-005" } }
          }],
          ledger_write_result: {
            parsed: { written: false, rejection: { kind: "claim_invalid", reason: "later transition rejected" } }
          }
        }
      }];
    },
    async getProjectCaseState(_projectId, caseId) {
      assert.equal(caseId, "CASE-20260810-005");
      return {
        location: "closed",
        record: { id: caseId, status: "closed", updated_at: "2026-08-10T00:00:00Z", case_resolution: { status: "resolved" } }
      };
    }
  });
  const coordinator = unconfiguredCoordinator(runManager);

  await coordinator.sync({ dispatch: false });

  assert.equal(store.automation.active_task.case_id, "CASE-20260810-005");
  assert.equal(store.automation.active_task.case_binding_source, "runtime_ledger");
  assert.equal(starts.length, 1);
  assert.equal(starts[0].runtimeContext.closeout_only, true);
  assert.equal(starts[0].runtimeContext.case_id, "CASE-20260810-005");
  assert.equal(starts[0].runtimeContext.case_binding.source, 'runtime_ledger');
  assert.equal(starts[0].runtimeContext.original_task, 'finish');
  assert.equal(starts[0].runtimeContext.execution_product, 'automation');
  assert.deepEqual(starts[0].runtimeContext.delivery_policy, automationDeliveryPolicy());
  coordinator.dispose();
});

test("periodic sync preserves a Run human gate even when canonical Case handoff is older", async () => {
  const starts = [];
  const caseId = "CASE-20260812-006";
  const store = recoveryStore({
    phase: "awaiting_human",
    case_id: caseId,
    case_status: "active",
    case_binding_source: "runtime_ledger",
    case_binding_run_id: "RUN-OLD",
    case_bound_at: "2026-08-12T00:00:00Z"
  });
  store.automation.attention_items.push({
    id: "ATTENTION-t",
    task_id: "t",
    project_id: "p",
    run_id: "RUN-OLD",
    reason: "The autonomous completion review budget is exhausted.",
    question: "Authorize more cycles or stop.",
    created_at: "2026-08-12T00:00:00Z"
  });
  const runManager = fakeRunManager(store, starts, {
    async getProjectCaseState(_projectId, requestedCaseId) {
      assert.equal(requestedCaseId, caseId);
      return {
        location: "active",
        record: {
          id: caseId,
          status: "active",
          case_resolution: {
            status: "unresolved",
            loop_handoff: {
              status: "continue",
              next_responsibility: "agent",
              human_decision_required: false,
              responsibility_reason: "Continue completion review."
            }
          }
        }
      };
    }
  });
  const coordinator = unconfiguredCoordinator(runManager);

  await coordinator.sync({ dispatch: false });

  assert.equal(starts.length, 0);
  assert.equal(store.automation.active_task.phase, "awaiting_human");
  assert.equal(store.automation.attention_items.length, 1);

  await coordinator.submitIntervention({ taskId: "t", message: "授权继续处理。" });

  assert.equal(starts.length, 1);
  assert.equal(starts[0].runtimeContext.kind, "human_intervention");
  assert.equal(store.automation.active_task.phase, "running");
  assert.equal(store.automation.attention_items.length, 0);
  coordinator.dispose();
});

test("realtime project refresh preserves an unconfirmed human gate and does not dispatch", async () => {
  const starts = [];
  const caseId = "CASE-20260812-006";
  const store = recoveryStore({
    phase: "awaiting_human",
    case_id: caseId,
    case_status: "active",
    case_binding_source: "runtime_ledger",
    case_binding_run_id: "RUN-OLD",
    case_bound_at: "2026-08-12T00:00:00Z"
  });
  store.automation.snapshot.source_status = "healthy";
  store.automation.snapshot.user = { id: "u" };
  store.automation.snapshot.projects = [{ id: "p", current_user_id: "u" }];
  store.automation.attention_items.push({
    id: "ATTENTION-t", task_id: "t", project_id: "p", run_id: "RUN-OLD",
    reason: "Human confirmation required.", question: "Continue?", created_at: "2026-08-12T00:00:00Z"
  });
  const runManager = fakeRunManager(store, starts, {
    async getProjectCaseState() {
      return {
        location: "active",
        record: {
          id: caseId,
          status: "active",
          case_resolution: {
            status: "unresolved",
            loop_handoff: { status: "continue", next_responsibility: "agent", human_decision_required: false }
          }
        }
      };
    }
  });
  const coordinator = createAutomationCoordinator({
    runManager,
    taskSourceFactory: () => ({
      async listTasks() { return structuredClone(store.automation.snapshot.tasks); }
    })
  });

  await coordinator.refreshProject("p", { dispatch: false });

  assert.equal(starts.length, 0);
  assert.equal(store.automation.active_task.phase, "awaiting_human");
  assert.equal(store.automation.attention_items.length, 1);
  coordinator.dispose();
});

test("Automation source has no Workshop transport or remote task-read dependency", async () => {
  const source = await readFile(automationCoordinatorPath, "utf8");
  assert.doesNotMatch(source, /createWorkshopTaskSource|workshop-realtime-adapter|\.getTask\(|\.listTasks\(|\.updateTask\(/);
  assert.match(source, /workSync\.updateTaskState/);
});

test("retry_start clears stale closeout state and starts a normal Runtime", async () => {
  const starts = [];
  const store = recoveryStore({
    phase: "recovery",
    execution_id: "EXEC-RETRY-UPGRADE",
    auto_binding: { id: "arckit", fingerprint: "previous-install" },
    case_id: "CASE-20260810-003",
    case_status: "resolved",
    closeout_status: "running"
  });
  store.automation.recovery_items.push({
    id: "RECOVERY-closeout-process-missing-t",
    type: "closeout_process_missing",
    task_id: "t",
    project_id: "p",
    run_id: "RUN-OLD",
    actions: ["retry_start", "mark_blocked"]
  });
  const runManager = fakeRunManager(store, starts);
  const coordinator = unconfiguredCoordinator(runManager);

  await coordinator.resolveRecovery({
    recoveryId: "RECOVERY-closeout-process-missing-t",
    action: "retry_start"
  });

  assert.equal(starts.length, 1);
  assert.equal(starts[0].runtimeContext.task_id, "t");
  assert.equal(starts[0].runtimeContext.case_binding.status, "unbound");
  assert.equal(starts[0].runtimeContext.auto_recovery.execution_id, "EXEC-RETRY-UPGRADE");
  assert.equal(starts[0].runtimeContext.auto_recovery.from_fingerprint, "previous-install");
  assert.equal(store.automation.active_task.phase, "running");
  assert.equal(store.automation.active_task.closeout_status, "pending");
  coordinator.dispose();
});

for (const scenario of [
  { action: "retry_case_reuse", expected: /Submit bind_closed_case only if one exact canonical Case/ },
  { action: "retry_as_new_case", expected: /submit create_case for a new bounded Case/ }
]) {
  test(`${scenario.action} resumes the persisted thread with a targeted Case binding instruction`, async () => {
    const starts = [];
    const store = recoveryStore({ phase: "recovery" });
    store.automation.recovery_items.push({
      id: "RECOVERY-case-binding-t",
      type: "case_binding_missing",
      task_id: "t",
      project_id: "p",
      run_id: "RUN-OLD",
      // Simulate a recovery item persisted by the pre-migration runtime.
      actions: ["retry_start", "mark_blocked"]
    });
    const coordinator = unconfiguredCoordinator(fakeRunManager(store, starts));

    const before = (await coordinator.getSnapshot()).recovery_items.find((item) => item.id === "RECOVERY-case-binding-t");
    assert.deepEqual(before.actions, ["retry_case_reuse", "retry_as_new_case", "feedback_continue", "mark_blocked"]);

    await coordinator.resolveRecovery({ recoveryId: "RECOVERY-case-binding-t", action: scenario.action });

    assert.equal(starts.length, 1);
    assert.equal(starts[0].threadId, "THREAD-PERSISTED");
    assert.match(starts[0].task, scenario.expected);
    assert.equal(store.automation.active_task.closeout_status, "pending");
    assert.equal(store.automation.recovery_items.length, 0);
    coordinator.dispose();
  });
}

test("recovery feedback continues the same Agent thread and persists the user message", async () => {
  const starts = [];
  const messages = [];
  const store = recoveryStore({ phase: "recovery" });
  store.automation.recovery_items.push({
    id: "RECOVERY-runtime-incomplete-t",
    type: "runtime_incomplete",
    task_id: "t",
    project_id: "p",
    run_id: "RUN-OLD",
    actions: ["retry_start", "mark_blocked"]
  });
  const runManager = fakeRunManager(store, starts, {
    async addMessage(_projectId, message) { messages.push(message); },
    async listRuns() {
      return [{ id: "RUN-OLD", project_id: "local", status: "failed", result_file: "/runs/old/result.json", activity_file: "/runs/old/activity.json", activity: {} }];
    }
  });
  const coordinator = unconfiguredCoordinator(runManager);

  const snapshot = await coordinator.getSnapshot();
  assert.deepEqual(snapshot.recovery_items[0].actions, ["retry_start", "feedback_continue", "mark_blocked"]);

  await coordinator.resolveRecovery({
    recoveryId: "RECOVERY-runtime-incomplete-t",
    action: "feedback_continue",
    message: "说明文字可以改写，请从 fresh state 继续。"
  });

  assert.equal(starts.length, 1);
  assert.equal(starts[0].threadId, "THREAD-PERSISTED");
  assert.equal(starts[0].sessionId, "SESSION-T");
  assert.equal(starts[0].task, "说明文字可以改写，请从 fresh state 继续。");
  assert.deepEqual(starts[0].runtimeContext, {
    execution_product: 'automation', delivery_policy: automationDeliveryPolicy(),
    task_id: "t", original_task: "finish", case_id: "", brief_snapshot:starts[0].runtimeContext.brief_snapshot,
    case_binding: { status: "unbound", case_ids: [], observations: [] },
    execution_id: starts[0].runtimeContext.execution_id,
    kind: "recovery_feedback",
    recovery_id: "RECOVERY-runtime-incomplete-t",
    recovery_type: "runtime_incomplete",
    source_run_id: "RUN-OLD",
    source_result_ref: "/runs/old/result.json",
    source_activity_ref: "/runs/old/activity.json"
  });
  assert.equal(messages.length, 1);
  assert.equal(messages[0].role, "user");
  assert.equal(messages[0].kind, "recovery_feedback");
  assert.equal(messages[0].content, "说明文字可以改写，请从 fresh state 继续。");
  assert.equal(store.automation.active_task.phase, "running");
  assert.equal(store.automation.recovery_items.length, 0);
  coordinator.dispose();
});

test("output guard failures become a controlled same-thread repair retry", async () => {
  const starts = [];
  const store = recoveryStore({ phase: "running" });
  const runManager = fakeRunManager(store, starts);
  const coordinator = unconfiguredCoordinator(runManager);

  await runManager.emitEvent({
    type: "run.finished",
    runId: "RUN-OLD",
    status: "failed",
    activity: {
      error: "Codex Agent output was interrupted by ArcOrbit (trailing_whitespace_limit: 65537 > 65536)."
    },
    result: {}
  });

  const recovery = store.automation.recovery_items.at(-1);
  assert.equal(recovery.type, "thread_history_repair_required");
  assert.deepEqual(recovery.actions, ["retry_start", "feedback_continue", "mark_blocked"]);
  assert.equal(recovery.responsibility, "runtime");
  coordinator.dispose();
});

test("failed thread history repair does not offer another blind retry", async () => {
  const starts = [];
  const store = recoveryStore({ phase: "running" });
  const runManager = fakeRunManager(store, starts);
  const coordinator = unconfiguredCoordinator(runManager);

  await runManager.emitEvent({
    type: "run.finished",
    runId: "RUN-OLD",
    status: "failed",
    activity: {
      error: "Unable to repair persisted Codex thread THREAD-1 before turn TURN-BAD: storage unavailable"
    },
    result: {}
  });

  const recovery = store.automation.recovery_items.at(-1);
  assert.equal(recovery.type, "thread_history_repair_failed");
  assert.deepEqual(recovery.actions, ["mark_blocked"]);
  assert.equal(recovery.responsibility, "operator");
  coordinator.dispose();
});

test("initial Desktop sync resumes one recoverable in-progress task on its persisted thread", async () => {
  const starts = [];
  const store = recoveryStore({ phase: "recovery" });
  store.automation.recovery_items.push({
    id: "RECOVERY-runtime-incomplete-t",
    type: "runtime_incomplete",
    task_id: "t",
    project_id: "p",
    run_id: "RUN-OLD",
    actions: ["retry_start", "mark_blocked"]
  });
  const runManager = fakeRunManager(store, starts, {
    async listRuns() {
      return [{ id: "RUN-OLD", project_id: "local", status: "failed", activity: {} }];
    },
    async getProjectCaseState() { return null; }
  });
  const coordinator = createAutomationCoordinator({
    runManager,
    taskSourceFactory: healthyTaskSourceFactory(store)
  });

  await coordinator.sync({ dispatch: false, resumeRecoverable: true });

  assert.equal(starts.length, 1);
  assert.equal(starts[0].threadId, "THREAD-PERSISTED");
  assert.equal(starts[0].sessionId, "SESSION-T");
  assert.equal(starts[0].task, "finish");
  assert.equal(starts[0].runtimeContext.task_id, "t");
  assert.equal(starts[0].runtimeContext.case_binding.status, "unbound");
  assert.equal(store.automation.active_task.phase, "running");
  assert.equal(store.automation.recovery_items.length, 0);
  coordinator.dispose();
});

test("startup recovery keeps its durable marker until the replacement Run is bound", async () => {
  const starts = [];
  const store = recoveryStore({ phase: "recovery" });
  store.automation.recovery_items.push({
    id: "RECOVERY-runtime-incomplete-t",
    type: "runtime_incomplete",
    task_id: "t",
    project_id: "p",
    run_id: "RUN-OLD",
    actions: ["retry_start", "mark_blocked"]
  });
  let markerPresentAtStart = false;
  const runManager = fakeRunManager(store, starts, {
    async listRuns() {
      return [{ id: "RUN-OLD", project_id: "local", status: "aborted", activity: {} }];
    },
    async getProjectCaseState() { return null; },
    async startRun(input) {
      markerPresentAtStart = store.automation.recovery_items.some((item) => item.id === "RECOVERY-runtime-incomplete-t");
      starts.push(input);
      return { id: "RUN-RECOVERED", thread_id: input.threadId, project_id: "local", session_id: input.sessionId };
    }
  });
  const coordinator = createAutomationCoordinator({
    runManager,
    taskSourceFactory: healthyTaskSourceFactory(store)
  });

  await coordinator.sync({ dispatch: false, resumeRecoverable: true });

  assert.equal(markerPresentAtStart, true);
  assert.equal(store.automation.active_task.run_id, "RUN-RECOVERED");
  assert.equal(store.automation.active_task.phase, "running");
  assert.equal(store.automation.recovery_items.length, 0);
  coordinator.dispose();
});

test("initial Desktop sync reconstructs recovery after power loss leaves an orphaned recovery phase", async () => {
  const starts = [];
  const store = recoveryStore({ phase: "recovery" });
  const runManager = fakeRunManager(store, starts, {
    async listRuns() {
      return [{ id: "RUN-OLD", project_id: "local", status: "aborted", activity: {} }];
    },
    async getProjectCaseState() { return null; }
  });
  const coordinator = createAutomationCoordinator({
    runManager,
    taskSourceFactory: healthyTaskSourceFactory(store)
  });

  await coordinator.sync({ dispatch: false, resumeRecoverable: true });

  assert.equal(starts.length, 1);
  assert.equal(starts[0].threadId, "THREAD-PERSISTED");
  assert.equal(store.automation.active_task.phase, "running");
  assert.equal(store.automation.recovery_items.length, 0);
  coordinator.dispose();
});

test("startup recovery never creates a duplicate Run while the persisted Run is still attached", async () => {
  const starts = [];
  const store = recoveryStore({ phase: "recovery" });
  const runManager = fakeRunManager(store, starts, {
    isRunActive(runId) { return runId === "RUN-OLD"; },
    async getProjectCaseState() { return null; }
  });
  const coordinator = createAutomationCoordinator({
    runManager,
    taskSourceFactory: healthyTaskSourceFactory(store)
  });

  await coordinator.sync({ dispatch: false, resumeRecoverable: true });

  assert.equal(starts.length, 0);
  assert.equal(store.automation.recovery_items.length, 0);
  coordinator.dispose();
});

test("startup recovery does not bypass a persisted operator recovery decision", async () => {
  const starts = [];
  const store = recoveryStore({ phase: "recovery" });
  store.automation.recovery_items.push({
    id: "RECOVERY-case-binding-conflict-t",
    type: "case_binding_conflict",
    task_id: "t",
    project_id: "p",
    run_id: "RUN-OLD",
    actions: ["retry_start", "mark_blocked"]
  });
  const runManager = fakeRunManager(store, starts, {
    async listRuns() {
      return [{ id: "RUN-OLD", project_id: "local", status: "aborted", activity: {} }];
    },
    async getProjectCaseState() { return null; }
  });
  const coordinator = createAutomationCoordinator({
    runManager,
    taskSourceFactory: healthyTaskSourceFactory(store)
  });

  await coordinator.sync({ dispatch: false, resumeRecoverable: true });

  assert.equal(starts.length, 0);
  assert.equal(store.automation.recovery_items.length, 1);
  assert.equal(store.automation.recovery_items[0].type, "case_binding_conflict");
  coordinator.dispose();
});

test("failed reconstructed startup leaves one actionable recovery item", async () => {
  const starts = [];
  const store = recoveryStore({ phase: "recovery" });
  const runManager = fakeRunManager(store, starts, {
    async listRuns() {
      return [{ id: "RUN-OLD", project_id: "local", status: "aborted", activity: {} }];
    },
    async getProjectCaseState() { return null; },
    async startRun(input) {
      starts.push(input);
      throw new Error("Codex app-server is temporarily unavailable.");
    }
  });
  const coordinator = createAutomationCoordinator({
    runManager,
    taskSourceFactory: healthyTaskSourceFactory(store)
  });

  await coordinator.sync({ dispatch: false, resumeRecoverable: true });

  assert.equal(starts.length, 1);
  assert.equal(store.automation.active_task.phase, "recovery");
  assert.equal(store.automation.recovery_items.length, 1);
  assert.equal(store.automation.recovery_items[0].type, "start_failed");
  assert.match(store.automation.recovery_items[0].message, /temporarily unavailable/);
  assert.deepEqual(store.automation.recovery_items[0].actions, ["retry_start", "feedback_continue", "mark_blocked"]);
  coordinator.dispose();
});

test("initial Desktop sync restores a persisted Agent human handoff instead of retrying it", async () => {
  const starts = [];
  const store = recoveryStore({ phase: "recovery" });
  store.automation.recovery_items.push({
    id: "RECOVERY-runtime-incomplete-t",
    type: "runtime_incomplete",
    task_id: "t",
    project_id: "p",
    run_id: "RUN-OLD",
    actions: ["retry_start", "mark_blocked"]
  });
  const agentResult = {
    schema_version: "arckit-agent-loop-result/v1",
    action: "handoff",
    summary: "等待跨工作区授权。",
    handoff: {
      next_responsibility: "human",
      reason: "修改相邻 Provider 仓库需要明确授权。",
      next_prompt: "请确认是否授权修改 Provider 仓库。",
      human_decision_required: true
    }
  };
  const runManager = fakeRunManager(store, starts, {
    async listRuns() {
      return [{
        id: "RUN-OLD",
        project_id: "local",
        status: "completed",
        activity: {
          messages: [{
            kind: "structured",
            structured_data: { schema_version: agentResult.schema_version, value: agentResult }
          }]
        }
      }];
    },
    async getProjectCaseState() { return null; }
  });
  const coordinator = createAutomationCoordinator({
    runManager,
    taskSourceFactory: healthyTaskSourceFactory(store)
  });

  await coordinator.sync({ dispatch: false, resumeRecoverable: true });

  assert.equal(starts.length, 0);
  assert.equal(store.automation.active_task.phase, "awaiting_human");
  assert.equal(store.automation.recovery_items.length, 0);
  assert.equal(store.automation.attention_items.length, 1);
  assert.equal(store.automation.attention_items[0].reason, "修改相邻 Provider 仓库需要明确授权。");
  assert.equal(store.automation.attention_items[0].question, "请确认是否授权修改 Provider 仓库。");
  coordinator.dispose();
});

test("periodic sync preserves operator recovery instead of repeatedly restarting it", async () => {
  const starts = [];
  const store = recoveryStore({ phase: "recovery" });
  store.automation.recovery_items.push({
    id: "RECOVERY-runtime-incomplete-t",
    type: "runtime_incomplete",
    task_id: "t",
    project_id: "p",
    run_id: "RUN-OLD",
    actions: ["retry_start", "mark_blocked"]
  });
  const runManager = fakeRunManager(store, starts, {
    async listRuns() {
      return [{ id: "RUN-OLD", project_id: "local", status: "failed", activity: {} }];
    },
    async getProjectCaseState() { return null; }
  });
  const coordinator = createAutomationCoordinator({
    runManager,
    taskSourceFactory: healthyTaskSourceFactory(store)
  });

  await coordinator.sync({ dispatch: false });

  assert.equal(starts.length, 0);
  assert.equal(store.automation.active_task.phase, "recovery");
  assert.equal(store.automation.recovery_items.length, 1);
  coordinator.dispose();
});

test("detached rejected ledger write surfaces the gate reason instead of a success handoff", async () => {
  const starts = [];
  const store = recoveryStore({ phase: "running" });
  const runManager = fakeRunManager(store, starts, {
    async listRuns() {
      return [{
        id: "RUN-OLD",
        project_id: "local",
        status: "completed",
        activity: {
          ledger_stage: { writeback_required: true },
          ledger_write_result: {
            parsed: {
              written: false,
              rejection: {
                kind: "ledger_gate_rejected",
                recoverable: true,
                reason: "case_transition: invariant judgment is invalid"
              }
            }
          },
          loop_handoff: {
            status: "done",
            next_responsibility: "none",
            responsibility_reason: "Case completed successfully."
          }
        }
      }];
    }
  });
  const coordinator = unconfiguredCoordinator(runManager);

  await coordinator.sync({ dispatch: false });

  assert.equal(starts.length, 0);
  assert.equal(store.automation.active_task.phase, "recovery");
  assert.equal(store.automation.recovery_items.at(-1).type, "runtime_incomplete");
  assert.equal(store.automation.recovery_items.at(-1).message, "case_transition: invariant judgment is invalid");
  const createdAt = store.automation.recovery_items.at(-1).created_at;

  await coordinator.sync({ dispatch: false });

  assert.equal(store.automation.recovery_items.length, 1);
  assert.equal(store.automation.recovery_items[0].created_at, createdAt);
  coordinator.dispose();
});

test("live rejected ledger write takes precedence over an unaccepted human handoff", async () => {
  const starts = [];
  const store = recoveryStore({ phase: "running" });
  const runManager = fakeRunManager(store, starts);
  const coordinator = unconfiguredCoordinator(runManager);

  await runManager.emitEvent({
    type: "run.finished",
    runId: "RUN-OLD",
    status: "completed",
    activity: {
      ledger_write_result: {
        parsed: {
          written: false,
          rejection: {
            kind: "ledger_gate_rejected",
            recoverable: true,
            reason: "case_transition: invariant judgment is invalid"
          }
        }
      },
      loop_handoff: {
        status: "awaiting_human",
        next_responsibility: "human",
        human_decision_required: true,
        responsibility_reason: "Case needs a human decision."
      }
    },
    result: {
      runtime_result: {
        ledger_stage: { writeback_required: true },
        loop_handoff: {
          status: "awaiting_human",
          next_responsibility: "human",
          human_decision_required: true,
          responsibility_reason: "Case needs a human decision."
        }
      }
    }
  });

  assert.equal(store.automation.active_task.phase, "recovery");
  assert.equal(store.automation.recovery_items.at(-1).type, "runtime_incomplete");
  assert.equal(store.automation.recovery_items.at(-1).message, "case_transition: invariant judgment is invalid");
  coordinator.dispose();
});

test("live accepted ledger handoff overrides a stale pre-commit Runtime handoff", async () => {
  const starts = [];
  const store = recoveryStore({ phase: "running" });
  const runManager = fakeRunManager(store, starts);
  const coordinator = unconfiguredCoordinator(runManager);

  await runManager.emitEvent({
    type: "run.finished",
    runId: "RUN-OLD",
    status: "completed",
    activity: {
      ledger_write_result: {
        parsed: {
          written: true,
          case_transition_result: {
            case_id: "CASE-20260823-001",
            case_resolution: {
              loop_handoff: {
                version: "loop-handoff/v2",
                status: "needs_human",
                next_responsibility: "human",
                agent_continuation_available: false,
                human_decision_required: true,
                trigger_mode: "user_decision",
                responsibility_reason: "The review budget is exhausted.",
                next_prompt: "",
                human_gate: {
                  required: true,
                  reason: "The review budget is exhausted.",
                  decision_needed: "Choose how to continue review."
                }
              }
            }
          }
        }
      },
      loop_handoff: {
        status: "continue",
        next_responsibility: "agent",
        human_decision_required: false,
        responsibility_reason: "Wait for Runtime to commit this transition."
      }
    },
    result: {
      runtime_result: {
        ledger_stage: { writeback_required: true },
        loop_handoff: {
          status: "continue",
          next_responsibility: "agent",
          human_decision_required: false,
          responsibility_reason: "Wait for Runtime to commit this transition."
        }
      }
    }
  });

  assert.equal(store.automation.active_task.phase, "awaiting_human");
  assert.equal(store.automation.recovery_items.length, 0);
  assert.equal(store.automation.attention_items.length, 1);
  assert.equal(store.automation.attention_items[0].reason, "The review budget is exhausted.");
  assert.equal(store.automation.attention_items[0].question, "Choose how to continue review.");
  coordinator.dispose();
});

test("live external handoff preserves external responsibility and resumes the same thread after confirmation", async () => {
  const starts = [];
  const store = recoveryStore({ phase: "running" });
  const runManager = fakeRunManager(store, starts);
  const coordinator = unconfiguredCoordinator(runManager);
  const externalHandoff = {
    version: "loop-handoff/v2",
    status: "external_wait",
    next_responsibility: "external",
    agent_continuation_available: false,
    human_decision_required: false,
    trigger_mode: "external_wait",
    responsibility_reason: "Provider restore route is not available yet.",
    next_prompt: "Resume after the provider restore contract is deployed."
  };

  await runManager.emitEvent({
    type: "run.finished",
    runId: "RUN-OLD",
    status: "completed",
    activity: {
      ledger_write_result: {
        parsed: {
          written: true,
          case_transition_result: {
            case_id: "CASE-20260827-001",
            case_resolution: { loop_handoff: externalHandoff }
          }
        }
      }
    },
    result: {
      runtime_result: {
        ledger_stage: { writeback_required: true },
        loop_handoff: externalHandoff
      }
    }
  });

  assert.equal(store.automation.active_task.phase, "waiting_external");
  assert.equal(store.automation.active_task.intervention_kind, "external_dependency");
  assert.equal(store.automation.active_task.intervention_reason, "Provider restore route is not available yet.");
  assert.equal(store.automation.active_task.intervention_resume_condition, "Resume after the provider restore contract is deployed.");
  assert.equal(store.automation.recovery_items.length, 0);
  assert.equal(store.automation.attention_items.length, 1);
  assert.equal(store.automation.attention_items[0].kind, "external_dependency");
  assert.match((await coordinator.getSnapshot()).health.label, /等待外部结果/);

  await coordinator.confirmExternalDependency();

  assert.equal(starts.length, 1);
  assert.equal(starts[0].threadId, "THREAD-PERSISTED");
  assert.equal(store.automation.active_task.phase, "running");
  assert.equal(store.automation.active_task.intervention_kind, "");
  assert.equal(store.automation.attention_items.length, 0);
  coordinator.dispose();
});

test("startup reconciliation projects detached external wait as external waiting without retrying Runtime", async () => {
  const starts = [];
  const externalHandoff = {
    version: "loop-handoff/v2",
    status: "external_wait",
    next_responsibility: "external",
    agent_continuation_available: false,
    human_decision_required: false,
    trigger_mode: "external_wait",
    responsibility_reason: "Wait for provider deployment.",
    next_prompt: "Resume after deployment evidence is available."
  };
  const store = recoveryStore({ phase: "running" });
  const runManager = fakeRunManager(store, starts, {
    async listRuns() {
      return [{
        id: "RUN-OLD",
        project_id: "local",
        status: "completed",
        activity: {
          ledger_write_result: {
            parsed: {
              written: true,
              case_transition_result: {
                case_id: "CASE-20260827-001",
                case_resolution: { loop_handoff: externalHandoff }
              }
            }
          }
        }
      }];
    },
    async getProjectCaseState() {
      return {
        location: "active",
        record: {
          id: "CASE-20260827-001",
          status: "active",
          case_resolution: { status: "unresolved", loop_handoff: externalHandoff }
        }
      };
    }
  });
  const coordinator = unconfiguredCoordinator(runManager);

  await coordinator.sync({ dispatch: false, resumeRecoverable: true });

  assert.equal(starts.length, 0);
  assert.equal(store.automation.active_task.phase, "waiting_external");
  assert.equal(store.automation.active_task.intervention_kind, "external_dependency");
  assert.equal(store.automation.recovery_items.length, 0);
  assert.equal(store.automation.attention_items.length, 1);
  assert.equal(store.automation.attention_items[0].kind, "external_dependency");
  coordinator.dispose();
});

test("exhausted live Agent repair surfaces the validator reason instead of a generic failed status", async () => {
  const starts = [];
  const store = recoveryStore({ phase: "running" });
  const runManager = fakeRunManager(store, starts);
  const coordinator = unconfiguredCoordinator(runManager);

  await runManager.emitEvent({
    type: "run.finished",
    runId: "RUN-OLD",
    status: "failed",
    activity: {
      error: "case_transition.invariant_assessment.judgments[2]: not_relevant cannot carry evidence or gaps"
    },
    result: {
      stop_reason: "agent_repair_limit",
      next_action: "State-driven Runtime stopped: agent_repair_limit.",
      runtime_result: {
        ledger_stage: { writeback_required: true },
        loop_handoff: { status: "continue", next_responsibility: "agent" }
      }
    }
  });

  assert.equal(store.automation.active_task.phase, "recovery");
  assert.equal(store.automation.recovery_items.at(-1).message, "case_transition.invariant_assessment.judgments[2]: not_relevant cannot carry evidence or gaps");
  coordinator.dispose();
});

test("CLI handoff does not interrupt Runtime before the Agent establishes a trusted Case binding", async () => {
  const starts = [];
  const controls = [];
  let launches = 0;
  const store = recoveryStore({ phase: "running" });
  const runManager = fakeRunManager(store, starts, {
    isRunActive() { return true; },
    async controlRun(runId, control) { controls.push({ runId, control }); }
  });
  const coordinator = createAutomationCoordinator({
    runManager,
    taskSourceFactory() { throw Object.assign(new Error("not logged in"), { code: "unconfigured" }); },
    cliLauncher: { async launch() { launches += 1; } }
  });

  await assert.rejects(
    coordinator.handoffToCodexCli(),
    /until the Agent selects or creates a Case/
  );

  assert.deepEqual(controls, []);
  assert.equal(launches, 0);
  assert.equal(store.automation.active_task.phase, "running");
  coordinator.dispose();
});

test("CLI handoff interrupts and resumes the same thread after trusted Case binding", async () => {
  const starts = [];
  const controls = [];
  const launches = [];
  let running = true;
  const store = recoveryStore({
    phase: "running",
    case_id: "CASE-20260810-005",
    case_status: "active",
    case_binding_source: "runtime_ledger",
    case_binding_run_id: "RUN-OLD",
    case_bound_at: "2026-08-10T00:00:00Z"
  });
  store.settings = { ...store.settings, codex: { yolo_mode: true } };
  const runManager = fakeRunManager(store, starts, {
    isRunActive() { return running; },
    async controlRun(runId, control) {
      controls.push({ runId, control });
      running = false;
    }
  });
  const coordinator = createAutomationCoordinator({
    runManager,
    taskSourceFactory() { throw Object.assign(new Error("not logged in"), { code: "unconfigured" }); },
    cliLauncher: { async launch(input) { launches.push(input); } }
  });

  await coordinator.handoffToCodexCli();

  assert.deepEqual(controls, [{ runId: "RUN-OLD", control: { type: "interrupt" } }]);
  assert.equal(launches.length, 1);
  assert.equal(launches[0].yoloMode, true);
  assert.equal(launches[0].threadId, "THREAD-PERSISTED");
  assert.match(launches[0].prompt, /CASE-20260810-005/);
  assert.equal(store.automation.active_task.phase, "cli_handoff");
  coordinator.dispose();
});

test("remote completion refuses an unbound task before contacting the task source", async () => {
  const starts = [];
  const store = recoveryStore({ phase: "recovery", closeout_status: "completed" });
  store.automation.recovery_items.push({
    id: "RECOVERY-completion-writeback-failed-t",
    type: "completion_writeback_failed",
    task_id: "t",
    project_id: "p",
    run_id: "RUN-OLD",
    actions: ["retry_complete", "mark_blocked"]
  });
  const runManager = fakeRunManager(store, starts);
  const coordinator = createAutomationCoordinator({
    runManager,
    taskSourceFactory() { throw new Error("Task source must not be contacted."); }
  });

  await coordinator.resolveRecovery({
    recoveryId: "RECOVERY-completion-writeback-failed-t",
    action: "retry_complete"
  });

  const recovery = (await coordinator.getSnapshot()).recovery_items.find((item) => item.type === "case_binding_missing");
  assert.deepEqual(recovery.actions, ["retry_case_reuse", "retry_as_new_case", "feedback_continue", "mark_blocked"]);
  assert.notEqual(store.automation.active_task.phase, "completing");
  coordinator.dispose();
});

test("remote completion refuses a bound but unresolved canonical Case", async () => {
  const starts = [];
  const store = recoveryStore({
    phase: "recovery",
    case_id: "CASE-20260810-005",
    case_status: "active",
    case_binding_source: "runtime_ledger",
    case_binding_run_id: "RUN-OLD",
    case_bound_at: "2026-08-10T00:00:00Z",
    closeout_status: "completed"
  });
  store.automation.recovery_items.push({
    id: "RECOVERY-completion-writeback-failed-t",
    type: "completion_writeback_failed",
    task_id: "t",
    project_id: "p",
    run_id: "RUN-OLD",
    actions: ["retry_complete", "mark_blocked"]
  });
  const runManager = fakeRunManager(store, starts, {
    async getProjectCaseState() {
      return {
        location: "active",
        record: { id: "CASE-20260810-005", status: "active", case_resolution: { status: "unresolved" } }
      };
    }
  });
  const coordinator = createAutomationCoordinator({
    runManager,
    taskSourceFactory() { throw new Error("Task source must not be contacted."); }
  });

  await coordinator.resolveRecovery({
    recoveryId: "RECOVERY-completion-writeback-failed-t",
    action: "retry_complete"
  });

  assert.equal(store.automation.recovery_items.some((item) => item.type === "case_not_resolved"), true);
  assert.notEqual(store.automation.active_task.phase, "completing");
  coordinator.dispose();
});

test("acknowledged remote completion waits for synchronization without offering another write", async () => {
  const starts = [];
  let writes = 0;
  const store = recoveryStore({
    phase: "recovery",
    case_id: "CASE-20260810-005",
    case_status: "active",
    case_binding_source: "runtime_ledger",
    case_binding_run_id: "RUN-OLD",
    case_bound_at: "2026-08-10T00:00:00Z",
    closeout_status: "completed"
  });
  store.automation.recovery_items.push({
    id: "RECOVERY-completion-writeback-failed-t",
    type: "completion_writeback_failed",
    task_id: "t",
    project_id: "p",
    run_id: "RUN-OLD",
    actions: ["retry_complete", "mark_blocked"]
  });
  const runManager = fakeRunManager(store, starts, {
    async getProjectCaseState() {
      return {
        location: "closed",
        record: { id: "CASE-20260810-005", status: "closed", case_resolution: { status: "resolved" } }
      };
    }
  });
  const coordinator = createAutomationCoordinator({
    runManager,
    workSync: { attachLocalProjection(value) { return value; }, async reconcile() {}, async updateTaskState() { writes++; throw Object.assign(new Error("remote committed; confirmation unavailable"), { code: "post_write_confirmation_failed", details: { remote_committed: true } }); } }
  });

  await coordinator.resolveRecovery({
    recoveryId: "RECOVERY-completion-writeback-failed-t",
    action: "retry_complete"
  });

  assert.equal(writes, 1);
  assert.equal(store.automation.active_task.remote_completion_status, "awaiting_sync");
  const recovery = store.automation.recovery_items.find(item => item.type === "completion_writeback_failed");
  assert.deepEqual(recovery.actions, ["retry_sync"]);
  await coordinator.sync({ dispatch: false });
  assert.equal(writes, 1, "periodic synchronization must not repeat acknowledged completion");
  assert.equal(store.automation.active_task.remote_completion_status, "awaiting_sync");
  store.automation.snapshot.source_status = "degraded";
  store.automation.snapshot.tasks[0].state = "completed";
  store.automation.snapshot.errors = [{ section: "tasks", project_id: "p", message: "refresh failed" }];
  await coordinator.sync({ dispatch: false });
  assert.equal(writes, 1);
  assert.equal(store.automation.active_task.remote_completion_status, "awaiting_sync", "failed task refresh cannot confirm cached completion");
  store.automation.snapshot.source_status = "healthy";
  store.automation.snapshot.errors = [];
  await coordinator.sync({ dispatch: false });
  assert.equal(writes, 1, "confirmed completion only closes local execution");
  assert.equal(store.automation.active_task, null);
  assert.equal(store.automation.recent_completions[0].task_id, "t");
  assert.equal(store.automation.recovery_items.length, 0);
  coordinator.dispose();
});

test("a local pending candidate reaches readiness and submits one state action to Work", async () => {
  const store = recoveryStore();
  store.automation.active_task = null;
  store.automation.snapshot.source_status = "healthy";
  store.automation.snapshot.tasks[0] = {
    ...store.automation.snapshot.tasks[0],
    state: "pending",
    version: "v1"
  };
  let readinessChecks = 0;
  const coordinator = createAutomationCoordinator({
    runManager: fakeRunManager(store, []),
    setupReadinessPreflight: async () => { readinessChecks += 1; }
  });

  await coordinator.sync();
  await new Promise((resolve) => setTimeout(resolve, 20));

  assert.equal(readinessChecks, 1);
  assert.equal(store.automation.snapshot.tasks[0].state, "in_progress");
  coordinator.dispose();
});

test("multi-project automation starts distinct workspace lanes concurrently up to the global cap", async () => {
  const store = multiProjectStore(4);
  const starts = [];
  const runManager = fakeRunManager(store, starts, {
    async listSessions() { return []; },
    async createSession(projectId, input) { return { id: `SESSION-${projectId}-${input.task_id}` }; },
    async startRun(input) {
      starts.push(input);
      return { id: `RUN-${input.projectId}`, thread_id: `THREAD-${input.projectId}`, project_id: input.projectId, session_id: input.sessionId };
    }
  });
  const coordinator = createAutomationCoordinator({
    runManager,
    setupReadinessPreflight: async () => {}
  });

  const started = await coordinator.maybeStartNext();
  const snapshot = await coordinator.getSnapshot();

  assert.equal(started.length, 3);
  assert.deepEqual(starts.map((item) => item.projectId).sort(), ["local-1", "local-2", "local-3"]);
  assert.equal(Object.keys(store.automation.active_executions).length, 3);
  assert.equal(snapshot.active_executions.length, 3);
  assert.deepEqual(snapshot.concurrency, { limit: 3, active: 3, available: 0 });
  assert.equal(store.automation.snapshot.tasks.find((item) => item.id === "task-4").state, "pending");
  coordinator.dispose();
});

test("a readiness failure freezes only its workspace lane and preserves typed cause evidence", async () => {
  const store = multiProjectStore(2);
  const starts = [];
  const coordinator = createAutomationCoordinator({
    runManager: fakeRunManager(store, starts),
    setupReadinessPreflight: async (projectRoot) => {
      if (projectRoot === "/workspace/1") {
        throw Object.assign(new Error("skills are not ready"), {
          code: "SETUP_NOT_READY",
          stage: "preflight",
          readiness_status: "checking"
        });
      }
    }
  });

  await coordinator.maybeStartNext();

  assert.equal(store.automation.snapshot.tasks.find((item) => item.id === "task-1").state, "pending");
  assert.equal(store.automation.snapshot.tasks.find((item) => item.id === "task-2").state, "in_progress");
  assert.deepEqual(starts.map((item) => item.projectId), ["local-2"]);
  assert.equal(store.automation.recovery_items.length, 1);
  assert.equal(store.automation.recovery_items[0].type, "readiness_failed");
  assert.equal(store.automation.recovery_items[0].task_id, "task-1");
  assert.equal(store.automation.recovery_items[0].freeze_scope, "lane");
  assert.equal(store.automation.recovery_items[0].workspace_key, "local-1");
  assert.equal(store.automation.recovery_items[0].cause_code, "SETUP_NOT_READY");
  assert.equal(store.automation.recovery_items[0].cause_stage, "preflight");
  assert.equal(store.automation.recovery_items[0].readiness_status, "checking");
  coordinator.dispose();
});

test("startup reconciliation clears a legacy readiness recovery only after fresh readiness and claims once", async () => {
  const store = multiProjectStore(2);
  store.automation.concurrency_limit = 1;
  store.automation.recovery_items = [{
    id: "RECOVERY-readiness_failed-task-1",
    type: "readiness_failed",
    task_id: "task-1",
    project_id: "remote-1",
    message: "技能环境尚未就绪，请重新检查本地环境。",
    freeze_scope: "global",
    actions: ["retry_sync"]
  }];
  const starts = [];
  const readinessRoots = [];
  const coordinator = createAutomationCoordinator({
    runManager: fakeRunManager(store, starts),
    setupReadinessPreflight: async (projectRoot) => { readinessRoots.push(projectRoot); }
  });

  await Promise.all([coordinator.maybeStartNext(), coordinator.maybeStartNext()]);
  await coordinator.maybeStartNext();

  assert.equal(store.automation.recovery_items.length, 0);
  assert.equal(store.automation.snapshot.tasks.find((item) => item.id === "task-1").state, "in_progress");
  assert.equal(starts.length, 1);
  assert.equal(starts[0].taskId, "task-1");
  assert.deepEqual(readinessRoots, ["/workspace/1", "/workspace/1"]);
  coordinator.dispose();
});

test("multi-lane Automation snapshot captures one state view and one shared Run index", async () => {
  const store = multiProjectStore(3);
  store.automation.snapshot.tasks.forEach((task) => { task.state = "in_progress"; });
  store.automation.active_executions = Object.fromEntries([1, 2, 3].map((index) => [
    `local-${index}`,
    activeLaneExecution(index)
  ]));
  store.automation.selected_execution_id = "EXEC-1";
  const calls = { captures: 0, compatibleReads: 0, projectIndexes: 0, runIndexes: 0 };
  const runManager = fakeRunManager(store, [], {
    async captureDesktopStateView() {
      calls.captures += 1;
      return { schema_version: "desktop-state-view/v1", revision: 7, state: store };
    },
    async readDesktopStore() {
      calls.compatibleReads += 1;
      return structuredClone(store);
    },
    listProjectsFromStateView(stateView) {
      calls.projectIndexes += 1;
      assert.equal(stateView.revision, 7);
      return stateView.state.projects;
    },
    listRunSummariesFromStateView(stateView) {
      calls.runIndexes += 1;
      assert.equal(stateView.revision, 7);
      return [1, 2, 3].map((index) => ({
        id: `RUN-${index}`,
        project_id: `local-${index}`,
        status: "running",
        run_summary: { token_usage: {}, performance: {} }
      }));
    },
    async getRun(runId) {
      return { id: runId, project_id: runId.replace("RUN", "local"), status: "running", activity: {} };
    }
  });
  const coordinator = createAutomationCoordinator({ runManager });

  const snapshot = await coordinator.getSnapshot();

  assert.equal(snapshot.active_executions.length, 3);
  assert.deepEqual(calls, { captures: 1, compatibleReads: 0, projectIndexes: 1, runIndexes: 1 });
  coordinator.dispose();
});

test("remote projects bound to one local workspace remain serial within that workspace lane", async () => {
  const store = multiProjectStore(2);
  store.projects = [{ id: "shared", path: "/workspace/shared", name: "shared" }];
  store.automation.project_bindings = { "remote-1": "shared", "remote-2": "shared" };
  const starts = [];
  const runManager = fakeRunManager(store, starts, {
    async listSessions() { return []; },
    async createSession(_projectId, input) { return { id: `SESSION-${input.task_id}` }; },
    async startRun(input) {
      starts.push(input);
      return { id: `RUN-${input.taskId}`, thread_id: `THREAD-${input.taskId}`, project_id: input.projectId, session_id: input.sessionId };
    }
  });
  const coordinator = createAutomationCoordinator({
    runManager,
    setupReadinessPreflight: async () => {}
  });

  await coordinator.maybeStartNext();
  const snapshot = await coordinator.getSnapshot();

  assert.equal(starts.length, 1);
  assert.equal(starts[0].taskId, "task-1");
  assert.equal(snapshot.active_executions.length, 1);
  assert.equal(snapshot.active_executions[0].workspace_key, "shared");
  assert.equal(store.automation.snapshot.tasks.find((item) => item.id === "task-2").state, "pending");
  coordinator.dispose();
});

test("execution-targeted controls and recovery remain isolated to the selected workspace lane", async () => {
  const store = multiProjectStore(2);
  store.automation.snapshot.tasks.forEach((task) => { task.state = "in_progress"; });
  store.automation.active_executions = {
    "local-1": activeLaneExecution(1),
    "local-2": activeLaneExecution(2)
  };
  store.automation.selected_execution_id = "EXEC-1";
  const controls = [];
  const coordinator = createAutomationCoordinator({
    runManager: fakeRunManager(store, [], {
      isRunActive() { return true; },
      async controlRun(runId, input) { controls.push({ runId, input }); }
    })
  });

  await coordinator.stopCurrent({ execution_id: "EXEC-2" });

  assert.deepEqual(controls, [{ runId: "RUN-2", input: { type: "interrupt" } }]);
  assert.equal(store.automation.active_executions["local-1"].phase, "running");
  assert.equal(store.automation.active_executions["local-2"].phase, "recovery");
  assert.equal(store.automation.recovery_items.length, 1);
  assert.equal(store.automation.recovery_items[0].workspace_key, "local-2");
  assert.equal(store.automation.recovery_items[0].execution_id, "EXEC-2");
  coordinator.dispose();
});

test("startup recovery resumes every persisted workspace lane without creating cross-lane runs", async () => {
  const store = multiProjectStore(2);
  store.automation.snapshot.tasks.forEach((task) => { task.state = "in_progress"; });
  store.automation.active_executions = {
    "local-1": activeLaneExecution(1),
    "local-2": activeLaneExecution(2)
  };
  store.automation.selected_execution_id = "EXEC-1";
  const starts = [];
  const coordinator = createAutomationCoordinator({
    runManager: fakeRunManager(store, starts, {
      async listSessions(projectId) {
        const index = String(projectId).split("-").at(-1);
        return [{ id: `SESSION-${index}`, task_id: `task-${index}` }];
      },
      async startRun(input) {
        starts.push(input);
        return { id: `RUN-RECOVERED-${input.taskId}`, thread_id: input.threadId, project_id: input.projectId, session_id: input.sessionId };
      }
    }),
    setupReadinessPreflight: async () => {}
  });

  await coordinator.sync({ dispatch: false, resumeRecoverable: true });

  assert.deepEqual(starts.map((item) => [item.projectId, item.taskId]).sort(), [
    ["local-1", "task-1"],
    ["local-2", "task-2"]
  ]);
  assert.equal(store.automation.active_executions["local-1"].run_id, "RUN-RECOVERED-task-1");
  assert.equal(store.automation.active_executions["local-2"].run_id, "RUN-RECOVERED-task-2");
  assert.equal(store.automation.recovery_items.length, 0);
  coordinator.dispose();
});

test("a persistent claim version conflict becomes one lane recovery instead of repeating skills readiness", async () => {
  const store = recoveryStore();
  store.automation.active_task = null;
  store.automation.snapshot.source_status = "healthy";
  store.automation.snapshot.tasks[0] = {
    ...store.automation.snapshot.tasks[0],
    state: "pending",
    version: "v1"
  };
  let readinessChecks = 0;
  const readinessRoots = [];
  const coordinator = createAutomationCoordinator({
    runManager: fakeRunManager(store, []),
    setupReadinessPreflight: async (projectRoot) => { readinessChecks += 1; readinessRoots.push(projectRoot); },
    workSync: {
      attachLocalProjection(current) { return current; },
      async reconcile() {},
      async updateTaskState() {
        throw Object.assign(new Error("Task version changed while claiming it."), { code: "version_conflict" });
      }
    }
  });

  await coordinator.sync();
  await coordinator.sync();

  assert.equal(readinessChecks, 1);
  assert.deepEqual(readinessRoots, ["/workspace"]);
  assert.equal(store.automation.recovery_items.length, 1);
  assert.equal(store.automation.recovery_items[0].type, "claim_failed");
  assert.equal(store.automation.recovery_items[0].freeze_scope, "lane");
  assert.deepEqual(store.automation.recovery_items[0].actions, ["retry_sync"]);
  coordinator.dispose();
});

test("an acknowledged but unconfirmed claim freezes the lane without repeating remote writes", async () => {
  const store = recoveryStore();
  store.automation.active_task = null;
  store.automation.snapshot.source_status = "healthy";
  store.automation.snapshot.tasks[0] = {
    ...store.automation.snapshot.tasks[0],
    state: "pending",
    version: "v1"
  };
  let writes = 0;
  let readinessChecks = 0;
  const readinessRoots = [];
  const coordinator = createAutomationCoordinator({
    runManager: fakeRunManager(store, []),
    setupReadinessPreflight: async (projectRoot) => { readinessChecks += 1; readinessRoots.push(projectRoot); },
    workSync: {
      attachLocalProjection(current) { return current; },
      async reconcile() {},
      async updateTaskState() {
        writes++;
        throw Object.assign(new Error("远端写入已成功，状态未确认"), { code: "post_write_confirmation_failed", details: { remote_committed: true } });
      }
    }
  });

  await coordinator.sync();
  await coordinator.sync();

  assert.equal(writes, 1);
  assert.equal(readinessChecks, 1);
  assert.deepEqual(readinessRoots, ["/workspace"]);
  assert.equal(store.automation.recovery_items.length, 1);
  assert.equal(store.automation.recovery_items[0].type, "claim_failed");
  assert.equal(store.automation.recovery_items[0].freeze_scope, "lane");
  assert.deepEqual(store.automation.recovery_items[0].actions, ["retry_sync"]);
  coordinator.dispose();
});

function recoveryStore(overrides = {}) {
  return {
    projects: [{ id: "local", path: "/workspace", name: "demo" }],
    settings: { task_source: {} },
    automation: {
      enabled: true,
      queue_paused: false,
      project_bindings: { p: "local" },
      project_participation: { p: true },
      snapshot: {
        source_status: "logged_out", errors: [], user: null, projects: [{ id: "p" }],
        tasks: [{ id: "t", project_id: "p", title: "todo", content: "finish", state: "in_progress" }]
      },
      active_task: {
        task_id: "t", project_id: "p", local_project_id: "local", local_project_path: "/workspace",
        task_title: "todo", phase: "recovery", case_id: "", case_status: "unbound", case_resolved_at: "",
        case_binding_source: "", case_binding_run_id: "", case_bound_at: "",
        closeout_status: "pending", closeout_completed_at: "", remote_completion_status: "pending",
        run_id: "RUN-OLD", session_id: "SESSION-T", thread_id: "THREAD-PERSISTED",
        started_at: "2026-08-10T00:00:00Z", ...overrides
      },
      attention_items: [], recovery_items: [], recent_completions: []
    }
  };
}

function multiProjectStore(count) {
  const indexes = Array.from({ length: count }, (_, index) => index + 1);
  return {
    projects: indexes.map((index) => ({ id: `local-${index}`, path: `/workspace/${index}`, name: `local-${index}` })),
    settings: { task_source: {} },
    automation: {
      enabled: true,
      queue_paused: false,
      concurrency_limit: 3,
      project_bindings: Object.fromEntries(indexes.map((index) => [`remote-${index}`, `local-${index}`])),
      project_participation: Object.fromEntries(indexes.map((index) => [`remote-${index}`, true])),
      snapshot: {
        source_status: "healthy",
        errors: [],
        user: null,
        projects: indexes.map((index) => ({ id: `remote-${index}` })),
        tasks: indexes.map((index) => ({
          id: `task-${index}`,
          project_id: `remote-${index}`,
          title: `todo-${index}`,
          content: `finish-${index}`,
          state: "pending",
          priority: count - index,
          version: `v${index}`,
          confirmed_at: `2026-08-25T00:00:0${index}Z`
        }))
      },
      active_executions: {},
      selected_execution_id: "",
      acceptance_feedback_items: [],
      attention_items: [],
      recovery_items: [],
      recent_completions: []
    }
  };
}

function activeLaneExecution(index) {
  return {
    execution_id: `EXEC-${index}`,
    workspace_key: `local-${index}`,
    execution_kind: "todo",
    task_id: `task-${index}`,
    project_id: `remote-${index}`,
    task_title: `todo-${index}`,
    local_project_id: `local-${index}`,
    local_project_path: `/workspace/${index}`,
    phase: "running",
    case_id: "",
    case_status: "unbound",
    closeout_status: "pending",
    remote_completion_status: "pending",
    run_id: `RUN-${index}`,
    session_id: `SESSION-${index}`,
    thread_id: `THREAD-${index}`,
    claimed_at: `2026-08-25T00:00:0${index}Z`,
    started_at: `2026-08-25T00:00:0${index}Z`
  };
}

function closeoutResult(overrides = {}) {
  return {
    schema_version: "arckit-task-closeout-result/v1",
    status: "completed",
    outcome: "no_changes",
    summary: "Closeout completed.",
    evidence: [],
    commit_hash: "",
    error: "",
    ...overrides
  };
}

function unconfiguredCoordinator(runManager) {
  return createAutomationCoordinator({
    runManager,
    taskSourceFactory() { throw Object.assign(new Error("not logged in"), { code: "unconfigured" }); }
  });
}

function healthyTaskSourceFactory(store) {
  return () => ({
    async getAuthStatus() { return { authenticated: true, status: "authenticated" }; },
    async getCurrentUser() { return { id: "u", name: "tester" }; },
    async listProjects() { return [{ id: "p", current_user_id: "u" }]; },
    async listTasks() { return structuredClone(store.automation.snapshot.tasks); }
  });
}

function fakeRunManager(store, starts, overrides = {}) {
  let listener = () => {};
  return {
    onEvent(next) { listener = next; return () => { listener = () => {}; }; },
    async emitEvent(event) {
      listener(event);
      await new Promise((resolve) => setImmediate(resolve));
    },
    async readDesktopStore() { return structuredClone(store); },
    async updateDesktopStore(updater) { updater(store); return structuredClone(store); },
    async listProjects() { return store.projects; },
    async listRuns() { return [{ id: "RUN-OLD", project_id: "local", status: "completed", activity: {} }]; },
    isRunActive() { return false; },
    async getProjectCaseState() {
      return { location: "closed", record: { id: "CASE-20260809-001", status: "closed", updated_at: "2026-08-09T00:00:00Z", case_resolution: { status: "resolved" } } };
    },
    async listProjectCaseStates() { return []; },
    async listSessions() { return [{ id: "SESSION-T", task_id: "t" }]; },
    async createSession() { return { id: "SESSION-T" }; },
    async addMessage() {},
    async startRun(input) {
      starts.push(input);
      return { id: "RUN-CLOSEOUT", thread_id: input.threadId, project_id: "local", session_id: input.sessionId };
    },
    ...overrides
  };
}

test('Agent stop releases the lane and survives restart without completing or reclaiming the task', async () => {
  const starts = [];
  const store = recoveryStore({ phase: 'running' });
  const result = { stop_reason: 'stopped', validation: { valid: true }, agent_loop_result: { action: 'handoff' }, runtime_result: {
    round_result: 'blocked', summary: 'Stopped with unresolved obligations.', ledger_stage: { writeback_required: false },
    loop_handoff: { next_responsibility: 'none', human_decision_required: false }
  } };
  const manager = fakeRunManager(store, starts, { async getProjectCaseState() { return null; }, async readRunResult() { return result; } });
  let coordinator = unconfiguredCoordinator(manager);
  await manager.emitEvent({ type: 'run.finished', runId: 'RUN-OLD', status: 'completed', result });
  assert.equal(store.automation.active_task, null);
  assert.equal(store.automation.recovery_items.length, 0);
  assert.equal(store.automation.attention_items.length, 0);
  assert.equal(store.automation.stopped_executions.length, 1);
  assert.equal(store.automation.snapshot.tasks[0].state, 'in_progress');
  coordinator.dispose();
  coordinator = createAutomationCoordinator({ runManager: manager, taskSourceFactory: healthyTaskSourceFactory(store) });
  await coordinator.sync({ dispatch: false, resumeRecoverable: true });
  assert.equal(store.automation.active_task, null);
  assert.equal(starts.length, 0);
  assert.equal(store.automation.stopped_executions.length, 1);
  coordinator.dispose();
});

test('live completion consumes the result receipt when the activity tail is missing', async () => {
  const starts = [];
  const store = recoveryStore({ phase: 'running' });
  const manager = fakeRunManager(store, starts);
  const coordinator = unconfiguredCoordinator(manager);
  await manager.emitEvent({ type: 'run.finished', runId: 'RUN-OLD', status: 'completed', activity: {}, result: {
    validation: { valid: true }, stop_reason: 'completed', closeout_result: closeoutResult(),
    ledger_write_result: { written: true, case_transition_result: { case_id: 'CASE-20260809-001', case_resolution: { status: 'resolved', loop_handoff: { next_responsibility: 'none' } } } },
    runtime_result: { ledger_stage: { writeback_required: true }, loop_handoff: { next_responsibility: 'none' } }
  } });
  assert.equal(store.automation.recovery_items.length, 0);
  assert.equal(store.automation.active_task.closeout_status, 'completed');
  assert.equal(store.automation.active_task.case_id, 'CASE-20260809-001');
  coordinator.dispose();
});

function stoppedFeedbackStore() {
  const store = recoveryStore();
  const old = { ...store.automation.active_task, execution_id: 'EXEC-ORIGINAL', id: 'EXEC-ORIGINAL',
    execution_kind: 'acceptance_feedback', feedback_id: 'AF-ORIGINAL', phase: 'stopped',
    execution_checkpoint: { schema_version: 'arcorbit-execution-checkpoint/v1', phase: 'loop',
      case_id: '', case_chain: [], pending_continuation: null, trusted_ledger_changed_files: [], closeout_result: null } };
  store.automation.active_task = null;
  store.automation.stopped_executions = [old];
  store.automation.snapshot.tasks[0].state = 'completed';
  store.automation.acceptance_feedback_items = [{ feedback_id: 'AF-ORIGINAL', source_task_id: 't',
    source_project_id: 'p', local_project_id: 'local', session_id: 'SESSION-T', thread_id: 'THREAD-PERSISTED',
    original_feedback: 'Improve the original visual issue', status: 'stopped', current_run_id: 'RUN-OLD' }];
  return store;
}

test('historical feedback resumes its original execution and checkpoint without creating feedback', async () => {
  const store = stoppedFeedbackStore();
  const checkpoint = structuredClone(store.automation.stopped_executions[0].execution_checkpoint);
  const starts = [], authorizations = [], messages = [];
  const manager = fakeRunManager(store, starts, {
    async authorizeRunRecovery(...args) { authorizations.push(args); },
    async addMessage(_project, message) { messages.push(message); }
  });
  const coordinator = unconfiguredCoordinator(manager);
  try {
    assert.equal((await coordinator.getSnapshot()).execution_history[0].status, 'stopped');
    await coordinator.manageExecution({ history_id: 'AF-ORIGINAL', action: 'resume', message: '继续执行' });
    assert.equal(starts.length, 1);
    assert.equal(starts[0].threadId, 'THREAD-PERSISTED');
    assert.equal(starts[0].runtimeContext.execution_id, 'EXEC-ORIGINAL');
    assert.deepEqual(starts[0].runtimeContext.execution_checkpoint, checkpoint);
    assert.equal(starts[0].task, '继续执行');
    assert.equal(store.automation.acceptance_feedback_items.length, 1);
    assert.equal(store.automation.snapshot.tasks[0].state, 'completed');
    assert.equal(store.automation.stopped_executions.length, 0);
    assert.deepEqual(authorizations, [['RUN-OLD', { projectId: 'local', taskId: 't', executionId: 'EXEC-ORIGINAL' }]]);
    assert.equal(messages[0].feedback_id, 'AF-ORIGINAL');
  } finally { coordinator.dispose(); }
});

test('cancel mistaken feedback with no Run, then restore the original; archive survives normalization', async () => {
  const store = stoppedFeedbackStore();
  const original = store.automation.acceptance_feedback_items[0];
  store.automation.acceptance_feedback_items.push({ ...original, feedback_id: 'AF-MISTAKE', status: 'blocked',
    original_feedback: '继续', current_run_id: '' });
  store.automation.active_task = { ...store.automation.stopped_executions[0], execution_id: 'EXEC-MISTAKE',
    feedback_id: 'AF-MISTAKE', phase: 'recovery', run_id: '' };
  store.automation.recovery_items = [{ id: 'REC-MISTAKE', task_id: 't', project_id: 'p',
    feedback_id: 'AF-MISTAKE', actions: ['retry_start'], freeze_scope: 'lane' }];
  const starts = [];
  const coordinator = unconfiguredCoordinator(fakeRunManager(store, starts));
  try {
    await assert.rejects(coordinator.manageExecution({ history_id: 'AF-ORIGINAL', action: 'resume' }), /另一项活动执行/);
    await coordinator.manageExecution({ history_id: 'AF-MISTAKE', action: 'cancel' });
    assert.equal(store.automation.active_task, null);
    assert.equal(store.automation.recovery_items.length, 0);
    assert.equal(original.status, 'stopped');
    await coordinator.manageExecution({ history_id: 'AF-MISTAKE', action: 'archive' });
    const normalized = normalizeStore(store);
    assert.ok(normalized.automation.acceptance_feedback_items.find(item => item.feedback_id === 'AF-MISTAKE').archived_at);
    await coordinator.manageExecution({ history_id: 'AF-ORIGINAL', action: 'resume' });
    assert.equal(starts.length, 1);
    assert.equal(starts[0].task, original.original_feedback);
  } finally { coordinator.dispose(); }
});

test('failed start without Run ID authorizes recovery by persistent task identity', async () => {
  const store = recoveryStore({ run_id: '' });
  const calls = [], starts = [];
  const coordinator = unconfiguredCoordinator(fakeRunManager(store, starts, {
    async authorizeRunRecovery(...args) { calls.push(args); }
  }));
  try {
    const history = (await coordinator.getSnapshot()).execution_history[0];
    await coordinator.manageExecution({ history_id: history.history_id, action: 'resume' });
    assert.deepEqual(calls, [['', { projectId: 'local', taskId: 't', executionId: history.execution_id }]]);
    assert.equal(starts.length, 1);
  } finally { coordinator.dispose(); }
});

test('running execution cannot be cancelled or archived and receives continuation as steering', async () => {
  const store = recoveryStore({ phase: 'running' });
  const starts = [], controls = [];
  const coordinator = unconfiguredCoordinator(fakeRunManager(store, starts, {
    isRunActive() { return true; },
    async listRuns() { return [{ id: 'RUN-OLD', status: 'running' }]; },
    async controlRun(...args) { controls.push(args); }
  }));
  try {
    const target = (await coordinator.getSnapshot()).execution_history[0];
    await assert.rejects(coordinator.manageExecution({ history_id: target.history_id, action: 'cancel' }), /先停止/);
    await assert.rejects(coordinator.manageExecution({ history_id: target.history_id, action: 'archive' }), /先停止/);
    await coordinator.manageExecution({ history_id: target.history_id, action: 'resume', message: '继续' });
    assert.deepEqual(controls, [['RUN-OLD', { type: 'steer', message: '继续' }]]);
    assert.equal(starts.length, 0);
  } finally { coordinator.dispose(); }
});

test('application shutdown keeps recoverable association instead of hiding feedback as stopped', async () => {
  const store = stoppedFeedbackStore();
  store.automation.active_task = { ...store.automation.stopped_executions[0], phase: 'running' };
  store.automation.stopped_executions = [];
  store.automation.acceptance_feedback_items[0].status = 'running';
  const starts = [];
  const manager = fakeRunManager(store, starts, { async getProjectCaseState() { return null; } });
  const coordinator = unconfiguredCoordinator(manager);
  try {
    await manager.emitEvent({ type: 'run.finished', runId: 'RUN-OLD', status: 'aborted',
      result: { execution_control: { interrupted: true }, stop_reason: 'desktop_shutdown' } });
    assert.equal(store.automation.stopped_executions.length, 0);
    assert.equal(store.automation.acceptance_feedback_items[0].status, 'blocked');
    assert.ok((await coordinator.getSnapshot()).execution_history.find(item => item.feedback_id === 'AF-ORIGINAL'));
    await coordinator.manageExecution({ history_id: 'AF-ORIGINAL', action: 'resume' });
    assert.equal(starts[0].threadId, 'THREAD-PERSISTED');
  } finally { coordinator.dispose(); }
});

test('explicit work-item Auto starts only the requested task without enabling global collection', async () => {
  const store=multiProjectStore(3);store.automation.enabled=false;store.automation.project_participation={};store.automation.requested_tasks={'task-2':'remote-2'};
  const starts=[];
  const manager=fakeRunManager(store,starts,{async listSessions(){return [];},async createSession(project,input){return {id:`session-${input.task_id}`};},async startRun(input){starts.push(input);return {id:'run-explicit',task_id:input.taskId,project_id:input.projectId,session_id:input.sessionId,thread_id:'thread-explicit'};}});
  const coordinator=createAutomationCoordinator({runManager:manager,setupReadinessPreflight:async()=>{}});
  try {await coordinator.maybeStartNext();assert.deepEqual(starts.map(s=>s.taskId),['task-2']);assert.equal(store.automation.enabled,false);assert.deepEqual(store.automation.project_participation,{});assert.equal(store.automation.snapshot.tasks.find(t=>t.id==='task-1').state,'pending');assert.equal(store.automation.requested_tasks['task-2'],undefined);}finally{coordinator.dispose();}
});


test('logout clears explicit work-item Auto requests before another account can dispatch', async () => {
  const store=multiProjectStore(3);store.automation.enabled=false;store.automation.queue_paused=true;store.automation.requested_tasks={'task-2':'remote-2'};
  const starts=[];const coordinator=createAutomationCoordinator({runManager:fakeRunManager(store,starts),setupReadinessPreflight:async()=>{}});
  try {await coordinator.clearRemoteSession();assert.deepEqual(store.automation.requested_tasks,{});assert.equal(store.automation.enabled,false);await coordinator.maybeStartNext();assert.equal(starts.length,0);}finally{coordinator.dispose();}
});

test('external body changes interrupt the original execution and preserve its frozen brief',async()=>{
 const store=recoveryStore({phase:'running',brief_snapshot:briefSnapshot('finish',null)});
 const controls=[],starts=[];
 const coordinator=createAutomationCoordinator({runManager:fakeRunManager(store,starts,{isRunActive:()=>true,async controlRun(runId,input){controls.push({runId,input})}})});
 store.automation.snapshot.tasks[0].content='Different goal';
 await coordinator.handleTaskProjectionChanged({dispatch:false});
 assert.ok(controls.some(c=>c.input.type==='interrupt'));
 assert.equal(store.automation.active_executions.local.brief_snapshot.content,'finish');
 assert.ok(store.automation.recovery_items.some(r=>r.type==='task_content_changed'));
 assert.equal(starts.length,0);
 assert.equal(store.automation.snapshot.tasks[0].state,'in_progress');
 coordinator.dispose();
});
test('explicit resume binds the new brief in the same thread and drops old closeout acceptance',async()=>{
 const store=recoveryStore({execution_id:'EXEC-BRIEF',phase:'recovery',brief_snapshot:briefSnapshot('finish',null),closeout_status:'completed',closeout_completed_at:'old'});
 store.automation.snapshot.tasks[0].content='New confirmed goal';
 const starts=[],coordinator=unconfiguredCoordinator(fakeRunManager(store,starts));
 try{
  const snapshot=await coordinator.getSnapshot();
  const history=snapshot.execution_history.find(h=>h.task_id==='t');
  await coordinator.manageExecution({history_id:history.history_id,action:'resume'});
  assert.equal(starts.length,1);
  assert.equal(starts[0].threadId,'THREAD-PERSISTED');
  assert.equal(starts[0].runtimeContext.brief_snapshot.content,'New confirmed goal');
  assert.notEqual(starts[0].runtimeContext.closeout_only,true);
  assert.equal(store.automation.active_executions.local.closeout_status,'pending');
  assert.equal(store.automation.active_executions.local.brief_revalidation_required,true);
 }finally{coordinator.dispose();}
});

test('cancelled ordinary execution explicitly resumes the persisted thread without creating another task',async()=>{
 const store=recoveryStore({phase:'cancelled',execution_id:'EXEC-CANCELLED'}),starts=[];
 store.automation.stopped_executions=[store.automation.active_task];store.automation.active_task=null;
 const coordinator=unconfiguredCoordinator(fakeRunManager(store,starts));
 try {
  const before=await coordinator.getSnapshot();assert.equal(before.active_executions.length,0);
  assert.equal(before.execution_history.find(h=>h.history_id==='EXEC-CANCELLED').status,'cancelled');
  await coordinator.manageExecution({history_id:'EXEC-CANCELLED',action:'resume'});
  assert.equal(starts.length,1);assert.equal(starts[0].threadId,'THREAD-PERSISTED');assert.equal(store.automation.snapshot.tasks.length,1);
 }finally{coordinator.dispose();}
});

test('explicit recovery from a persisted failed run supplies scoped capability rebind without replacing thread',async()=>{
 const store=recoveryStore({phase:'recovery',execution_id:'upgrade-execution',auto_binding:{id:'arckit',fingerprint:'old-install'}}),starts=[];
 const coordinator=unconfiguredCoordinator(fakeRunManager(store,starts));
 try{const history=(await coordinator.getSnapshot()).execution_history[0];await coordinator.manageExecution({history_id:history.history_id,action:'resume'});
 assert.equal(starts[0].threadId,'THREAD-PERSISTED');assert.deepEqual(starts[0].runtimeContext.auto_recovery,{execution_id:'upgrade-execution',from_fingerprint:'old-install',requested_at:starts[0].runtimeContext.auto_recovery.requested_at});assert.ok(starts[0].runtimeContext.auto_resume_token);
 assert.equal(continuationContext(store.automation.active_task).auto_recovery,undefined);
 }finally{coordinator.dispose();}
});

function completionRecoveryFixture(updateTaskState) {
  const store = recoveryStore({
    case_id: "CASE-20260810-005", case_status: "resolved",
    case_binding_source: "runtime_ledger", case_binding_run_id: "RUN-OLD",
    case_bound_at: "2026-08-10T00:00:00Z", closeout_status: "completed"
  });
  store.automation.snapshot.source_status = "healthy";
  store.automation.recovery_items.push({
    id: "completion-retry", type: "completion_writeback_failed", task_id: "t",
    project_id: "p", run_id: "RUN-OLD", actions: ["retry_complete"]
  });
  const coordinator = createAutomationCoordinator({
    runManager: fakeRunManager(store, []),
    workSync: { attachLocalProjection(value) { return value; }, async reconcile() {}, updateTaskState }
  });
  return { store, coordinator, retry: () => coordinator.resolveRecovery({ recoveryId: "completion-retry", action: "retry_complete" }) };
}

test("completion write tolerates reentrant projection reconciliation without a second write or deadlock", async () => {
  let writes = 0;
  const fixture = completionRecoveryFixture(async () => {
    writes++;
    fixture.store.automation.snapshot.tasks[0].state = "completed";
    await fixture.coordinator.handleTaskProjectionChanged({ dispatch: false });
    return fixture.store.automation.snapshot.tasks[0];
  });
  try {
    await fixture.retry();
    assert.equal(writes, 1);
    assert.equal(fixture.store.automation.recent_completions.length, 1);
    assert.equal(fixture.store.automation.recovery_items.length, 0);
    assert.equal((await fixture.coordinator.getSnapshot()).active_task, null);
  } finally { fixture.coordinator.dispose(); }
});

test("already completed trusted task closes local execution without repeating the remote write", async () => {
  const fixture = completionRecoveryFixture(async () => { assert.fail("must not write completed task again"); });
  fixture.store.automation.snapshot.tasks[0].state = "completed";
  try {
    await fixture.retry();
    assert.equal(fixture.store.automation.recent_completions.length, 1);
    assert.equal(fixture.store.automation.recovery_items.length, 0);
  } finally { fixture.coordinator.dispose(); }
});

test("late completion failure cannot attach recovery to a replacement execution", async () => {
  const fixture = completionRecoveryFixture(async () => {
    for (const active of Object.values(fixture.store.automation.active_executions)) {
      active.task_id = "replacement";
      active.run_id = "RUN-NEW";
      active.phase = "running";
    }
    fixture.store.automation.active_task = null;
    fixture.store.automation.recovery_items = [];
    throw new Error("late write failure");
  });
  try {
    await fixture.retry();
    assert.equal(fixture.store.automation.recovery_items.length, 0);
    const active = Object.values(fixture.store.automation.active_executions)[0];
    assert.equal(active.task_id, "replacement");
    assert.equal(active.phase, "running");
  } finally { fixture.coordinator.dispose(); }
});

test("sync removes only orphaned completion failures matching the successful run", async () => {
  const fixture = completionRecoveryFixture(async () => { assert.fail("must not write"); });
  fixture.store.automation.active_task = null;
  fixture.store.automation.snapshot.tasks[0].state = "completed";
  fixture.store.automation.recovery_items[0].workspace_key = "local";
  fixture.store.automation.recent_completions.push({ task_id: "t", project_id: "p", run_id: "RUN-OLD", local_project_id: "local" });
  fixture.store.automation.recovery_items.push({ id: "other-run", workspace_key: "local", type: "completion_writeback_failed", task_id: "t", project_id: "p", run_id: "RUN-OTHER", actions: [] });
  try {
    await fixture.coordinator.sync({ dispatch: false });
    assert.deepEqual(fixture.store.automation.recovery_items.map(item => item.id), ["other-run"]);
  } finally { fixture.coordinator.dispose(); }
});

test("late completion success cannot clear a replacement execution", async () => {
  const fixture = completionRecoveryFixture(async () => {
    for (const active of Object.values(fixture.store.automation.active_executions)) {
      active.task_id = "replacement";
      active.run_id = "RUN-NEW";
      active.phase = "running";
    }
    fixture.store.automation.active_task = null;
    fixture.store.automation.recovery_items = [];
    return { id: "t", project_id: "p", state: "completed" };
  });
  try {
    await fixture.retry();
    const active = Object.values(fixture.store.automation.active_executions)[0];
    assert.equal(active.task_id, "replacement");
    assert.equal(active.phase, "running");
    assert.equal(fixture.store.automation.recent_completions.length, 0);
    assert.equal(fixture.store.automation.recovery_items.length, 0);
  } finally { fixture.coordinator.dispose(); }
});


test('explicit closeout retry authorizes capability recovery on the existing execution and thread', async () => {
  const starts = [];
  const store = recoveryStore({
    execution_id: 'EXEC-CLOSEOUT-UPGRADE', auto_binding: { id: 'arckit', fingerprint: 'old-install' },
    case_id: 'CASE-20260809-001', case_status: 'resolved', case_binding_source: 'runtime_ledger',
    case_binding_run_id: 'RUN-OLD', case_bound_at: '2026-08-09T00:00:00Z', closeout_status: 'failed'
  });
  store.automation.recovery_items.push({ id: 'closeout-upgrade', type: 'closeout_failed', task_id: 't',
    project_id: 'p', run_id: 'RUN-OLD', actions: ['retry_closeout'] });
  const authorized = [];
  const coordinator = unconfiguredCoordinator(fakeRunManager(store, starts, {
    async authorizeRunRecovery(id) { authorized.push(id); }
  }));
  try {
    await coordinator.resolveRecovery({ recoveryId: 'closeout-upgrade', action: 'retry_closeout' });
    assert.deepEqual(authorized, ['RUN-OLD']);
    assert.equal(starts.length, 1);
    assert.equal(starts[0].threadId, 'THREAD-PERSISTED');
    assert.equal(starts[0].runtimeContext.closeout_only, true);
    assert.equal(starts[0].runtimeContext.auto_recovery.execution_id, 'EXEC-CLOSEOUT-UPGRADE');
    assert.equal(starts[0].runtimeContext.auto_recovery.from_fingerprint, 'old-install');
    assert.ok(starts[0].runtimeContext.auto_recovery.requested_at);
    assert.equal(continuationContext(store.automation.active_task).auto_recovery, undefined);
  } finally { coordinator.dispose(); }
});

test('completed decision execution resumes only matching original identity and keeps completed task state',async()=>{
 const auto_binding={id:'independent',fingerprint:'v1',goal_version:'goal',execution_id:'EXEC-DECISION',decision_collaboration:{protocol:'arcorbit-decision/v1'}};
 const store=recoveryStore({phase:'completed',execution_id:'EXEC-DECISION',auto_binding,brief_snapshot:briefSnapshot('finish',null),closeout_status:'completed'}),starts=[];
 store.automation.snapshot.tasks[0].state='completed';store.automation.stopped_executions=[store.automation.active_task];store.automation.active_task=null;
 const manager=fakeRunManager(store,starts);const coordinator=unconfiguredCoordinator(manager);
 const binding={task_id:'t',project_id:'p',execution_id:'EXEC-DECISION',thread_id:'THREAD-PERSISTED',capability_id:'independent',capability_fingerprint:'v1',goal_version:'goal'};
 try{
  await assert.rejects(coordinator.manageExecution({history_id:'EXEC-DECISION',action:'resume'}),/进行中或已阻塞/);
  await assert.rejects(coordinator.manageExecution({history_id:'EXEC-DECISION',action:'resume',decision_binding:{...binding,thread_id:'other'}}),/原决策执行/);
  await coordinator.manageExecution({history_id:'EXEC-DECISION',action:'resume',decision_binding:binding});
  assert.equal(starts.length,1);assert.equal(starts[0].threadId,'THREAD-PERSISTED');assert.equal(starts[0].runtimeContext.execution_id,'EXEC-DECISION');assert.notEqual(starts[0].runtimeContext.closeout_only,true);assert.equal(store.automation.snapshot.tasks[0].state,'completed');
  assert.equal(starts[0].runtimeContext.decision_feedback_resume,true);assert.equal(starts[0].runtimeContext.decision_feedback_only,true);assert.equal(store.automation.active_task.closeout_status,'pending');
  await manager.emitEvent({type:'run.finished',runId:'RUN-CLOSEOUT',status:'completed',result:{stop_reason:'completed',validation:{valid:true},auto_status:{valid:true,disposition:'completed'},auto_binding,thread_id:'THREAD-PERSISTED'}});
  assert.equal(starts.length,1);assert.equal(store.automation.active_task,null);assert.equal(store.automation.stopped_executions[0].phase,'completed');assert.equal(store.automation.stopped_executions[0].closeout_commit_hash,'');assert.equal(store.automation.snapshot.tasks[0].state,'completed');
 }finally{coordinator.dispose();}
});

test('successful collaboration completion retains the original recoverable execution',async()=>{
 const f=completionRecoveryFixture(async()=>{f.store.automation.snapshot.tasks[0].state='completed';return f.store.automation.snapshot.tasks[0];});
 f.store.automation.active_task.execution_id='EXEC-SAVED';f.store.automation.active_task.auto_binding={id:'independent',fingerprint:'v1',goal_version:'g',decision_collaboration:{protocol:'arcorbit-decision/v1'}};
 try{await f.retry();const history=(await f.coordinator.getSnapshot()).execution_history.find(h=>h.history_id==='EXEC-SAVED');assert.ok(history);assert.equal(history.status,'completed');assert.equal(history.thread_id,'THREAD-PERSISTED');assert.equal(history.auto_binding.fingerprint,'v1');assert.equal(history.active,false);}finally{f.coordinator.dispose();}
});

 test('unfinished decision resume retains ordinary task completion instead of archiving correction only',async()=>{
 const auto_binding={id:'independent',fingerprint:'v1',goal_version:'goal',execution_id:'EXEC-UNFINISHED',decision_collaboration:{protocol:'arcorbit-decision/v1'}};
 const store=recoveryStore({phase:'waiting_user',execution_id:'EXEC-UNFINISHED',auto_binding,brief_snapshot:briefSnapshot('finish',null)}),starts=[];
 store.automation.stopped_executions=[store.automation.active_task];store.automation.active_task=null;
 const manager=fakeRunManager(store,starts),coordinator=unconfiguredCoordinator(manager);
 const binding={task_id:'t',project_id:'p',execution_id:'EXEC-UNFINISHED',thread_id:'THREAD-PERSISTED',capability_id:'independent',capability_fingerprint:'v1',goal_version:'goal'};
 try{
 await coordinator.manageExecution({history_id:'EXEC-UNFINISHED',action:'resume',decision_binding:binding});
 assert.equal(starts[0].runtimeContext.decision_feedback_resume,true);assert.equal(starts[0].runtimeContext.decision_feedback_only,false);
 await manager.emitEvent({type:'run.finished',runId:'RUN-CLOSEOUT',status:'completed',result:{stop_reason:'completed',validation:{valid:true},auto_status:{valid:true,disposition:'completed'},auto_binding,thread_id:'THREAD-PERSISTED',closeout_result:closeoutResult(),ledger_write_result:{written:true,case_transition_result:{case_id:'CASE-20260809-001',case_resolution:{status:'resolved'}}}}});
 assert.ok(store.automation.active_task);assert.equal(store.automation.active_task.closeout_status,'completed');assert.equal(store.automation.stopped_executions.length,0);
 }finally{coordinator.dispose();}
 });

 test('resolved acceptance feedback decisions recover only their original identity',async()=>{
 const store=stoppedFeedbackStore(),starts=[],target=store.automation.stopped_executions[0];
 target.auto_binding={id:'independent',fingerprint:'v1',goal_version:'goal',execution_id:target.execution_id,decision_collaboration:{protocol:'arcorbit-decision/v1'}};target.brief_snapshot=briefSnapshot('finish',null);
 store.automation.acceptance_feedback_items[0].status='resolved';
 const manager=fakeRunManager(store,starts),coordinator=unconfiguredCoordinator(manager);
 const binding={task_id:'t',project_id:'p',execution_id:target.execution_id,thread_id:'THREAD-PERSISTED',capability_id:'independent',capability_fingerprint:'v1',goal_version:'goal'};
 try{
 await assert.rejects(coordinator.manageExecution({history_id:'AF-ORIGINAL',action:'resume'}),/已解决/);
 await coordinator.manageExecution({history_id:'AF-ORIGINAL',action:'resume',decision_binding:binding});
 assert.equal(starts[0].runtimeContext.decision_feedback_only,true);assert.equal(starts[0].threadId,'THREAD-PERSISTED');
 await manager.emitEvent({type:'run.finished',runId:'RUN-CLOSEOUT',status:'completed',result:{stop_reason:'completed',validation:{valid:true},auto_status:{valid:true,disposition:'completed'},auto_binding:target.auto_binding,thread_id:'THREAD-PERSISTED'}});
 assert.equal(store.automation.active_task,null);assert.equal(store.automation.acceptance_feedback_items[0].status,'resolved');assert.equal(store.automation.stopped_executions[0].execution_id,target.execution_id);
 }finally{coordinator.dispose();}
 });
test('successful acceptance feedback retains decision execution identity',async()=>{
 const store=stoppedFeedbackStore(),target=store.automation.stopped_executions[0],starts=[];
 target.phase='running';target.auto_binding={id:'independent',fingerprint:'v1',goal_version:'goal',execution_id:target.execution_id,decision_collaboration:{protocol:'arcorbit-decision/v1'}};
 store.automation.active_task=target;store.automation.stopped_executions=[];store.automation.acceptance_feedback_items[0].status='running';store.automation.acceptance_feedback_items[0].evidence=[];
 const manager=fakeRunManager(store,starts),coordinator=unconfiguredCoordinator(manager);
 try{await manager.emitEvent({type:'run.finished',runId:'RUN-OLD',status:'completed',result:{stop_reason:'completed',validation:{valid:true},auto_status:{valid:true,disposition:'completed'},auto_binding:target.auto_binding,closeout_result:closeoutResult(),ledger_write_result:{written:true,case_transition_result:{case_id:'CASE-20260809-001',case_resolution:{status:'resolved'}}}}});assert.equal(store.automation.active_task,null);assert.equal(store.automation.stopped_executions[0].execution_id,'EXEC-ORIGINAL');assert.equal(store.automation.acceptance_feedback_items[0].status,'resolved');}finally{coordinator.dispose();}
});
