import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import test from "node:test";
import {
  buildWriteLedgerCommandArgs,
  createDesktopRunManager,
  projectRunSummary,
  runtimeFailureForCompletedProcess
} from "../src/desktop-run-manager.mjs";

test("Desktop ledger commands reference the userData run without copying it into the project", () => {
  const args = buildWriteLedgerCommandArgs({
    id: "RUN-20260803-072154820Z",
    project_path: "/workspace/project",
    result_file: "/desktop-user-data/runs/RUN-20260803-072154820Z/result.json"
  });
  assert.deepEqual(args, [
    "write-ledger", "--project", "/workspace/project", "--file", "/desktop-user-data/runs/RUN-20260803-072154820Z/result.json",
    "--runtime-record-ref", "arckit-runtime://runs/RUN-20260803-072154820Z", "--json"
  ]);
});

test("Desktop does not project a blocked no-progress Runtime result as completed", () => {
  assert.equal(runtimeFailureForCompletedProcess({
    validation: { valid: true },
    stop_reason: "no_progress_limit",
    runtime_result: { round_result: "blocked", summary: "The same terminal request error repeated." }
  }), "The same terminal request error repeated.");
  assert.equal(runtimeFailureForCompletedProcess({
    validation: { valid: true },
    stop_reason: "completed",
    runtime_result: { round_result: "done", summary: "Completed." }
  }), "");
  assert.equal(runtimeFailureForCompletedProcess({
    validation: { valid: true },
    stop_reason: "agent_repair_limit",
    runtime_result: { round_result: "done", summary: "Case completed successfully." },
    ledger_write_result: { rejection: { reason: "case_transition: not_relevant cannot carry evidence" } }
  }), "case_transition: not_relevant cannot carry evidence");
  assert.equal(runtimeFailureForCompletedProcess({
    validation: { valid: false, issues: [{ path: "case_transition", message: "missing invariant assessment" }] },
    stop_reason: "agent_repair_limit",
    runtime_result: { round_result: "done", summary: "Case completed successfully." }
  }), "case_transition: missing invariant assessment");
});

test("run summary projection keeps control metrics without transcript or activity payloads", () => {
  const summary = projectRunSummary({
    status: "completed",
    started_at: "2026-08-24T00:00:00Z",
    finished_at: "2026-08-24T00:01:00Z"
  }, {
    updated_at: "2026-08-24T00:01:00Z",
    messages: [{ id: "ONE", content: "large transcript content" }, { id: "TWO" }],
    token_usage: { summary: {
      logical_total_tokens: 1200,
      cached_input_tokens: 600,
      uncached_input_tokens: 400,
      output_tokens: 200
    } },
    performance: { model_time_ms: 900, command_time_ms: 300, commands: [{ output: "large output" }] }
  });

  assert.deepEqual(summary, {
    schema_version: "desktop-run-summary/v1",
    status: "completed",
    started_at: "2026-08-24T00:00:00Z",
    finished_at: "2026-08-24T00:01:00Z",
    updated_at: "2026-08-24T00:01:00Z",
    message_count: 2,
    token_usage: {
      logical_total_tokens: 1200,
      cached_input_tokens: 600,
      uncached_input_tokens: 400,
      output_tokens: 200
    },
    performance: { model_time_ms: 900, command_time_ms: 300 }
  });
  assert.equal("messages" in summary, false);
  assert.equal("activity" in summary, false);
});

test("legacy run summary warmup reads bounded activity only and persists the summary index", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "arckit-run-summary-warmup-"));
  await writeStore(dataDir, dataDir);
  const activityFile = join(dataDir, "legacy-activity.json");
  const messagesFile = join(dataDir, "messages-must-not-be-read");
  await writeFile(activityFile, `${JSON.stringify({
    messages: [{ id: "SUMMARY-SOURCE" }],
    token_usage: { summary: { logical_total_tokens: 900, cached_input_tokens: 400, uncached_input_tokens: 350, output_tokens: 150 } },
    performance: { model_time_ms: 700, command_time_ms: 200 }
  })}\n`, "utf8");
  await mkdir(messagesFile);
  const storeFile = join(dataDir, "desktop-store.json");
  const store = JSON.parse(await readFile(storeFile, "utf8"));
  store.runs = [{
    id: "RUN-LEGACY",
    project_id: "PROJECT-1",
    session_id: "SESSION-1",
    entry_capability: "runtime",
    status: "completed",
    started_at: "2026-08-24T00:00:00Z",
    finished_at: "2026-08-24T00:01:00Z",
    activity_file: activityFile,
    messages_file: messagesFile
  }];
  await writeFile(storeFile, `${JSON.stringify(store, null, 2)}\n`, "utf8");
  const manager = createDesktopRunManager({ runtimeRoot: dataDir, dataDir });

  try {
    const result = await manager.warmRunSummaryIndex({ limit: 1 });
    const [summary] = await manager.listRunSummaries({ projectId: "PROJECT-1" });
    assert.deepEqual(result, { backfilled: 1, scanned: 1, error: "" });
    assert.equal(summary.run_summary.token_usage.logical_total_tokens, 900);
    assert.equal(summary.run_summary.message_count, 1);
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("readiness preflight validates repository capabilities without inspecting Codex-installed skills", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "arckit-capability-preflight-"));
  await writeStore(dataDir, dataDir);
  const manager = createDesktopRunManager({
    runtimeRoot: new URL("..", import.meta.url).pathname,
    dataDir,
    ensureProject: async () => ({ initialized: false, repaired: false })
  });

  try {
    const result = await manager.preflightRun({
      projectId: "PROJECT-1",
      task: "Run without reading an installed skill tree.",
      adapter: "codex-app-server",
      codexHome: "/runtime-must-not-read-codex-home"
    });
    assert.equal(result.ready, true);
    assert.equal(result.controller_trigger, "$using-arckit");
    assert.equal("installed_skills" in result, false);
    assert.deepEqual(Object.keys(result.trusted_entrypoints).sort(), ["case_control", "loop_snapshot", "protocol_compatibility", "writeback"]);
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("desktop run manager reads canonical active and closed Case records for reconciliation", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "arckit-case-reader-"));
  const projectDir = join(dataDir, "project");
  await mkdir(join(projectDir, "arckit/project"), { recursive: true });
  await mkdir(join(projectDir, "arckit/cases/active"), { recursive: true });
  await mkdir(join(projectDir, "arckit/cases/closed"), { recursive: true });
  await writeStore(dataDir, projectDir);
  await writeFile(join(projectDir, "arckit/project/state.record.json"), `${JSON.stringify({
    schema_version: "project-state-record/v5",
    advancement: { active_case_refs: ["arckit/cases/active/CASE-20260807-001-active.md"] }
  })}\n`, "utf8");
  await writeCaseFixture(join(projectDir, "arckit/cases/active/CASE-20260807-001-active.md"), {
    schema_version: "development-case-record/v5", id: "CASE-20260807-001", status: "active", case_resolution: { status: "unresolved" }
  });
  await writeCaseFixture(join(projectDir, "arckit/cases/closed/CASE-20260806-001-closed.md"), {
    schema_version: "development-case-record/v5", id: "CASE-20260806-001", status: "closed", case_resolution: { status: "resolved" }
  });
  await writeCaseFixture(join(projectDir, "arckit/cases/closed/CASE-20260805-001-unsupported.md"), {
    schema_version: "development-case-record/unsupported", id: "CASE-20260805-001", status: "closed", case_resolution: { status: "resolved" }
  });

  try {
    const manager = createDesktopRunManager({ runtimeRoot: new URL("..", import.meta.url).pathname, dataDir });
    const cases = await manager.listProjectCaseStates("PROJECT-1");
    assert.deepEqual(cases.map((item) => [item.case_id, item.location]), [
      ["CASE-20260807-001", "active"], ["CASE-20260806-001", "closed"]
    ]);
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("a restarted run loads the persisted task thread binding before spawning Runtime", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "arckit-thread-binding-"));
  await writeStore(dataDir, dataDir);
  const bindingDir = join(dataDir, "thread-bindings", "PROJECT-1");
  await mkdir(bindingDir, { recursive: true });
  const key = createHash("sha256").update("TASK-1").digest("hex").slice(0, 24);
  await writeFile(join(bindingDir, `${key}.json`), `${JSON.stringify({
    schema_version: "arckit-codex-thread-binding/v1",
    task_id: "TASK-1",
    threadId: "THREAD-PERSISTED",
    boundAt: "2026-08-09T00:00:00Z"
  })}\n`, "utf8");
  const children = [];
  const calls = [];
  const manager = createDesktopRunManager({
    runtimeRoot: dataDir,
    dataDir,
    spawnProcess(command, args) {
      calls.push({ command, args });
      return fakeChild(children);
    },
    ensureProject: async () => ({ initialized: false, repaired: false })
  });

  try {
    const run = await manager.startRun({ projectId: "PROJECT-1", taskId: "TASK-1", task: "Resume", dryRun: true });
    assert.equal(run.thread_id, "THREAD-PERSISTED");
    const index = calls[0].args.indexOf("--thread-id");
    assert.equal(calls[0].args[index + 1], "THREAD-PERSISTED");
    assert.equal((await manager.getTaskThreadBinding("PROJECT-1", "TASK-1")).threadId, "THREAD-PERSISTED");
    await assert.rejects(manager.authorizeRunRecovery(run.id), /active execution/);
    await manager.controlRun(run.id, { type: 'interrupt' });
    assert.equal(JSON.parse(await readFile(run.result_file, 'utf8')).stop_reason, 'stopped');
    const restartedManager = createDesktopRunManager({
      runtimeRoot: dataDir, dataDir,
      spawnProcess(command, args) { calls.push({ command, args }); return fakeChild(children); },
      ensureProject: async () => ({ initialized: false, repaired: false })
    });
    await assert.rejects(restartedManager.startRun({ projectId: 'PROJECT-1', taskId: 'TASK-1', task: 'Resume', dryRun: true }), /stopped by operator/);
    assert.equal(calls.length, 1);
    await restartedManager.authorizeRunRecovery("", { projectId: "PROJECT-1", taskId: "TASK-1" });
    const resumed = await restartedManager.startRun({ projectId: 'PROJECT-1', taskId: 'TASK-1', task: 'Resume', dryRun: true });
    assert.equal(resumed.thread_id, 'THREAD-PERSISTED');
    await restartedManager.abortActiveRuns();
    const interrupted = JSON.parse(await readFile(resumed.result_file, 'utf8'));
    assert.equal(interrupted.stop_reason, 'desktop_shutdown');
    assert.equal(interrupted.execution_control.stop_requested, undefined);
    await assert.rejects(readFile(`${resumed.execution_control_file}.stop`), { code: 'ENOENT' });
    const afterShutdown = await restartedManager.startRun({ projectId: 'PROJECT-1', taskId: 'TASK-1', task: 'Resume', dryRun: true });
    assert.equal(afterShutdown.thread_id, 'THREAD-PERSISTED');
    await restartedManager.abortActiveRuns();
  } finally {
    await manager.abortActiveRuns({ graceMs: 0 });
    destroyChildren(children);
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("desktop run manager forwards the resolved Codex command and execution PATH", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "arckit-codex-command-"));
  await writeStore(dataDir, dataDir);
  const children = [];
  const calls = [];
  let skillRevision=2;
  const manager = createDesktopRunManager({
    runtimeRoot: dataDir,
    dataDir,
    resolveSceneSkills: async (scene, projectRoot) => ({ scene, projectRoot, revision: skillRevision }),
    getCodexExecutable: () => ({ command: "/fixture/nvm/bin/codex", pathEntries: ["/fixture/nvm/bin"] }),
    spawnProcess(command, args, options) {
      calls.push({ command, args, options });
      return fakeChild(children);
    },
    ensureProject: async () => ({ initialized: false, repaired: false })
  });

  try {
    const firstRun = await manager.startRun({ projectId: "PROJECT-1", taskId: "TASK-1", task: "Use Codex", adapter: "codex-app-server" });
    assert.equal(JSON.parse(await readFile(firstRun.scene_skill_binding_file,'utf8')).revision,2);
    assert.equal(calls[0].args[calls[0].args.indexOf('--scene-skill-binding-file')+1],firstRun.scene_skill_binding_file);
    skillRevision=3;
    assert.deepEqual((await manager.getSettings()).codex, {
      yolo_mode: false,
      chat: { model: "gpt-6-astra", reasoning_effort: "high" },
      automation: { model: "gpt-6-astra", reasoning_effort: "high" }
    });
    assert.equal(calls[0].args[calls[0].args.indexOf("--model") + 1], "gpt-6-astra");
    assert.equal(firstRun.yolo_mode, false);
    assert(calls[0].args.includes("--no-yolo"));
    assert.equal(calls[0].args[calls[0].args.indexOf("--reasoning-effort") + 1], "high");
    await manager.updateSettings({ codex: {
      yolo_mode: true,
      chat: { model: "chat-model", reasoning_effort: "medium" },
      automation: { model: "custom-model", reasoning_effort: "ultra" }
    } });
    await manager.updateSettings({ codex_proxy: { enabled: false } });
    assert.deepEqual((await manager.getSettings()).codex, {
      yolo_mode: true,
      chat: { model: "chat-model", reasoning_effort: "medium" },
      automation: { model: "custom-model", reasoning_effort: "ultra" }
    });
    await assert.rejects(manager.updateSettings({ codex: { automation: { model: " ", reasoning_effort: "high" } } }));
    const reloaded = createDesktopRunManager({ runtimeRoot: dataDir, dataDir });
    assert.deepEqual((await reloaded.getSettings()).codex, {
      yolo_mode: true,
      chat: { model: "chat-model", reasoning_effort: "medium" },
      automation: { model: "custom-model", reasoning_effort: "ultra" }
    });
    await manager.startRun({ projectId: "PROJECT-1", taskId: "TASK-2", task: "Next" });
    assert.equal(JSON.parse(await readFile(firstRun.scene_skill_binding_file,'utf8')).revision,2);
    assert.equal(JSON.parse(await readFile(calls[1].args[calls[1].args.indexOf('--scene-skill-binding-file')+1],'utf8')).revision,3);
    assert.equal(calls[1].args[calls[1].args.indexOf("--model") + 1], "custom-model");
    assert.equal(calls[1].args[calls[1].args.indexOf("--reasoning-effort") + 1], "ultra");
    assert.equal(calls[0].args[calls[0].args.indexOf("--model") + 1], "gpt-6-astra");
    assert.equal(firstRun.yolo_mode, false);
    assert(calls[0].args.includes("--no-yolo"));
    assert(calls[1].args.includes("--yolo"));
    await assert.rejects(manager.updateSettings({ codex: { yolo_mode: "true" } }));
    await manager.updateSettings({ codex: { yolo_mode: false } });
    await manager.startRun({ projectId: "PROJECT-1", taskId: "TASK-3", task: "Normal" });
    assert(calls[2].args.includes("--no-yolo"));
    assert(calls[1].args.includes("--yolo"));
    const codexIndex = calls[0].args.indexOf("--codex-bin");
    assert.equal(calls[0].args[codexIndex + 1], "/fixture/nvm/bin/codex");
    const pathKey = Object.keys(calls[0].options.env).find((key) => key.toUpperCase() === "PATH");
    assert.equal(calls[0].options.env[pathKey].split(process.platform === "win32" ? ";" : ":")[0], "/fixture/nvm/bin");
  } finally {
    await manager.abortActiveRuns({ graceMs: 0 });
    destroyChildren(children);
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("model catalog uses trusted executable and saved proxy without accepting Renderer execution parameters", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "arcorbit-catalog-context-"));
  await writeStore(dataDir, dataDir);
  let observed;
  let fail = false;
  const manager = createDesktopRunManager({ runtimeRoot: dataDir, dataDir,
    getCodexExecutable: () => ({ command: "/active/codex", pathEntries: ["/active"] }),
    queryModelCatalog: async (options) => {
      observed = options;
      if (fail) throw new Error("private-provider-secret");
      return { status: "available", models: [] };
    }
  });
  try {
    await manager.updateSettings({ codex_proxy: { enabled: true, url: "http://127.0.0.1:17890" } });
    assert.deepEqual(await manager.listCodexModels({ command: "/untrusted", cwd: "/untrusted", env: {} }), { status: "available", models: [] });
    assert.equal(observed.command, "/active/codex");
    assert.equal(observed.cwd, dataDir);
    assert.equal(observed.env.HTTPS_PROXY, "http://127.0.0.1:17890");
    fail = true;
    const failure = await manager.listCodexModels();
    assert.equal(failure.status, "unavailable");
    assert.equal(JSON.stringify(failure).includes("private-provider-secret"), false);
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("desktop run manager delegates packaged execution to the utility-process host", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "arckit-utility-runtime-"));
  await writeStore(dataDir, dataDir);
  const children = [];
  const calls = [];
  const projectChecks = [];
  const packagedResources = "/Applications/ArcOrbit.app/Contents/Resources";
  const packagedRuntimeRoot = join(packagedResources, "app.asar");
  const manager = createDesktopRunManager({
    runtimeRoot: packagedRuntimeRoot,
    runtimeCwd: packagedResources,
    dataDir,
    runtimeHost: {
      controlMode: "parent-port",
      spawn(modulePath, args, options) {
        calls.push({ modulePath, args, options });
        return fakeChild(children);
      },
      sendControl() {},
      terminate(child) { child.kill(); }
    },
    ensureProject: async (options) => {
      projectChecks.push(options);
      return { initialized: false, repaired: false };
    }
  });

  try {
    await manager.startRun({ projectId: "PROJECT-1", taskId: "TASK-1", task: "Use utility Runtime", adapter: "codex-app-server" });
    assert.equal(Object.hasOwn(projectChecks[0], "nodeBin"), false);
    assert.equal(Object.hasOwn(projectChecks[0], "nodeEnv"), false);
    assert.equal(calls[0].modulePath, join(packagedRuntimeRoot, "bin/arcorbit.mjs"));
    assert.equal(calls[0].args[0], "run");
    assert.equal(calls[0].args.includes("--supervise-parent-port"), true);
    assert.equal(calls[0].options.cwd, packagedResources);
    assert.equal(Object.hasOwn(calls[0].options.env, "ELECTRON_RUN_AS_NODE"), false);
  } finally {
    await manager.abortActiveRuns({ graceMs: 0 });
    destroyChildren(children);
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("desktop run manager refuses to remove a project with an active state-driven run", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "arckit-active-project-"));
  await writeStore(dataDir, dataDir);
  const children = [];
  const calls = [];
  const manager = createDesktopRunManager({
    runtimeRoot: dataDir,
    dataDir,
    spawnProcess(command, args) { calls.push({ command, args }); return fakeChild(children); },
    ensureProject: async () => ({ initialized: false, repaired: false })
  });
  try {
    await manager.startRun({
      projectId: "PROJECT-1", taskId: "TASK-1", task: "Keep running", maxNoProgressRounds: 0,
      maxAgentRepairAttempts: 0,
      runtimeContext: { closeout_only: true, case_id: "CASE-20260809-001" }, dryRun: true
    });
    const contextIndex = calls[0].args.indexOf("--runtime-context");
    assert.deepEqual(JSON.parse(calls[0].args[contextIndex + 1]), { closeout_only: true, case_id: "CASE-20260809-001" });
    assert.equal(calls[0].args.includes("--max-no-progress-rounds"), false);
    assert.equal(calls[0].args[calls[0].args.indexOf("--max-agent-repair-attempts") + 1], "0");
    await assert.rejects(manager.removeProject("PROJECT-1"), /Stop the active run/);
  } finally {
    await manager.abortActiveRuns({ graceMs: 0 });
    destroyChildren(children);
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("desktop run manager atomically deduplicates acceptance feedback messages", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "arckit-feedback-message-"));
  await writeStore(dataDir, dataDir);
  const manager = createDesktopRunManager({
    runtimeRoot: dataDir,
    dataDir,
    ensureProject: async () => ({ initialized: false, repaired: false })
  });
  try {
    const input = {
      session_id: "SESSION-1",
      role: "user",
      kind: "acceptance_feedback",
      content: "结果仍不正确",
      task_id: "TASK-1",
      feedback_id: "AF-1"
    };
    const entries = await Promise.all([manager.addMessage("PROJECT-1", input), manager.addMessage("PROJECT-1", input)]);
    assert.equal(entries[0].id, entries[1].id);
    const messages = await manager.listMessages("PROJECT-1", "SESSION-1");
    assert.equal(messages.length, 1);
    assert.equal(messages[0].feedback_id, "AF-1");
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("desktop run manager persists semantic messages without duplicating high-frequency deltas", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "arckit-message-stream-"));
  await writeStore(dataDir, dataDir);
  const children = [];
  const manager = createDesktopRunManager({
    runtimeRoot: dataDir,
    dataDir,
    spawnProcess() { return fakeChild(children); },
    ensureProject: async () => ({ initialized: false, repaired: false })
  });
  try {
    const run = await manager.startRun({ projectId: "PROJECT-1", taskId: "TASK-1", task: "Test messages", dryRun: true });
    const child = children[0];
    for (let index = 0; index < 500; index += 1) {
      child.stderr.write(`${JSON.stringify({ event: {
        type: "codex.reasoning.delta", thread_id: "THREAD-1", turn_id: "TURN-1", item_id: "REASON-1", text: "x"
      } })}\n`);
    }
    child.stderr.write(`${JSON.stringify({ event: {
      type: "codex.item.completed", thread_id: "THREAD-1", turn_id: "TURN-1",
      params: { item: { id: "REASON-1", type: "reasoning", summary: "Agent inspected the current state." } }
    } })}\n`);
    await new Promise((resolve) => setTimeout(resolve, 240));
    const records = (await readFile(run.messages_file, "utf8")).trim().split(/\r?\n/).map(JSON.parse);
    assert.equal(records.length, 2);
    assert.equal(records[1].message.content, "Agent inspected the current state.");
    assert.deepEqual((await readdir(join(dataDir, "runs", run.id))).filter((name) => name.includes("events")), []);
  } finally {
    await manager.abortActiveRuns({ graceMs: 0 });
    destroyChildren(children);
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("desktop run manager restores distinct Automation Agent items after restart", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "arckit-agent-item-stream-"));
  await writeStore(dataDir, dataDir);
  const children = [];
  const manager = createDesktopRunManager({
    runtimeRoot: dataDir,
    dataDir,
    spawnProcess() { return fakeChild(children); },
    ensureProject: async () => ({ initialized: false, repaired: false })
  });
  try {
    const run = await manager.startRun({
      projectId: "PROJECT-1",
      sessionId: "SESSION-1",
      taskId: "TASK-1",
      task: "Persist Agent commentary",
      dryRun: true
    });
    const child = children[0];
    child.stderr.write(`${JSON.stringify({ event: {
      type: "codex.turn.started", thread_id: "THREAD-1", turn_id: "TURN-1"
    } })}\n`);
    writeAgentItem(child, "COMMENTARY-1", "I am checking the persisted Automation transcript.");
    child.stderr.write(`${JSON.stringify({ event: {
      type: "codex.item.completed", thread_id: "THREAD-1", turn_id: "TURN-1",
      params: { item: { id: "CMD-1", type: "commandExecution", command: "npm test", exitCode: 0 } }
    } })}\n`);
    writeAgentItem(child, "COMMENTARY-2", "The item identities remain independent after the tool call.");
    await new Promise((resolve) => setTimeout(resolve, 240));

    const persisted = (await readFile(run.messages_file, "utf8")).trim().split(/\r?\n/).map(JSON.parse);
    assert.deepEqual(
      persisted.filter((record) => record.message.kind === "message").map((record) => record.message.item_id),
      ["COMMENTARY-1", "COMMENTARY-2"]
    );

    await manager.abortActiveRuns({ graceMs: 0 });
    const reloadedManager = createDesktopRunManager({
      runtimeRoot: dataDir,
      dataDir,
      ensureProject: async () => ({ initialized: false, repaired: false })
    });
    const [reloadedRun] = await reloadedManager.listRuns({ projectId: "PROJECT-1", sessionId: "SESSION-1" });
    const commentary = reloadedRun.activity.messages.filter((message) => message.kind === "message");
    assert.deepEqual(commentary.map((message) => message.item_id), ["COMMENTARY-1", "COMMENTARY-2"]);
    assert.equal(commentary.every((message) => message.thread_id === "THREAD-1" && message.turn_id === "TURN-1"), true);
  } finally {
    await manager.abortActiveRuns({ graceMs: 0 });
    destroyChildren(children);
    await rm(dataDir, { recursive: true, force: true });
  }
});

async function writeStore(dataDir, projectDir) {
  await writeFile(join(dataDir, "desktop-store.json"), `${JSON.stringify({
    version: 9,
    projects: [{ id: "PROJECT-1", name: "Project", path: projectDir }],
    runs: [],
    sessions: { "PROJECT-1": [{ id: "SESSION-1", project_id: "PROJECT-1", title: "Task" }] },
    messages: { "SESSION-1": [] },
    settings: {},
    automation: {}
  }, null, 2)}\n`, "utf8");
}

async function writeCaseFixture(file, record) {
  await writeFile(file, `# ${record.id}\n\n## Structured Record\n\n\`\`\`json\n${JSON.stringify(record, null, 2)}\n\`\`\`\n`, "utf8");
}

function fakeChild(children) {
  const child = new EventEmitter();
  child.stdin = new PassThrough();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.exitCode = null;
  child.kill = () => { child.exitCode = 0; queueMicrotask(() => child.emit("close", 0)); };
  child.signalCode = null;
  children.push(child);
  return child;
}

function writeAgentItem(child, itemId, text) {
  child.stderr.write(`${JSON.stringify({ event: {
    type: "codex.agent_message.delta",
    thread_id: "THREAD-1",
    turn_id: "TURN-1",
    item_id: itemId,
    text
  } })}\n`);
  child.stderr.write(`${JSON.stringify({ event: {
    type: "codex.item.completed",
    thread_id: "THREAD-1",
    turn_id: "TURN-1",
    params: { item: { id: itemId, type: "agentMessage", text } }
  } })}\n`);
}

function destroyChildren(children) {
  for (const child of children) {
    child.stdin.destroy();
    child.stdout.destroy();
    child.stderr.destroy();
  }
}

test('stopping one acceptance execution does not poison another execution of the same todo', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'arcorbit-stop-identity-'));
  await writeStore(dataDir, dataDir);
  const children = [];
  const manager = createDesktopRunManager({ runtimeRoot: dataDir, dataDir,
    spawnProcess() { return fakeChild(children); },
    ensureProject: async () => ({ initialized: false, repaired: false }) });
  try {
    const first = await manager.startRun({ projectId: 'PROJECT-1', taskId: 'TASK-1', task: 'First issue', dryRun: true,
      runtimeContext: { execution_id: 'EXEC-FIRST', execution_product: 'automation' } });
    await manager.controlRun(first.id, { type: 'interrupt' });
    const second = await manager.startRun({ projectId: 'PROJECT-1', taskId: 'TASK-1', task: 'Second issue', dryRun: true,
      runtimeContext: { execution_id: 'EXEC-SECOND', execution_product: 'automation' } });
    assert.notEqual(first.execution_control_file, second.execution_control_file);
    assert.ok(await readFile(`${first.execution_control_file}.stop`));
    await assert.rejects(manager.authorizeRunRecovery(first.id, {
      projectId: 'PROJECT-1', taskId: 'TASK-1', executionId: 'EXEC-FIRST'
    }), /still active/);
    await manager.abortActiveRuns();
  } finally {
    await manager.abortActiveRuns();
    destroyChildren(children);
    await rm(dataDir, { recursive: true, force: true });
  }
});

test('unified task history keeps old run archives, input receipts and a single task session',async()=>{
 const dataDir=await mkdtemp(join(tmpdir(),'arcorbit-task-history-'));await writeStore(dataDir,dataDir);const children=[],controls=[];
 const manager=createDesktopRunManager({dataDir,runtimeRoot:dataDir,ensureProject:async()=>({}),getTaskChatAccountScope:async()=> 'fixture-account',runtimeHost:{controlMode:'parent-port',spawn:()=>fakeChild(children),sendControl:(child,packet)=>controls.push(packet),terminate:child=>child.kill()}});
 try{
  await manager.updateDesktopStore(store=>{store.automation.project_bindings.R='PROJECT-1';return store;});
  const request={task_id:'T',remote_project_id:'R',kind:'automation-task'};
  const [session,again]=await Promise.all([manager.createSession('PROJECT-1',request),manager.createSession('PROJECT-1',request)]);assert.equal(session.id,again.id);
  assert.deepEqual(await manager.taskConversationHistory(session),[]);
  const run=await manager.startRun({projectId:'PROJECT-1',taskId:'T',sessionId:session.id,task:'work'});
  const memberships=async()=>(await manager.readDesktopChatMetadata()).sessions['PROJECT-1'].find(item=>item.id===session.id)?.chat_active_accounts;
  await manager.controlRun(run.id,{type:'steer',source:'task_chat',request_id:'input-1',message:'supplement'});assert.equal(controls.length,0);
  assert.equal(await memberships(),undefined);
  children[0].stderr.write(JSON.stringify({event:{type:'codex.turn.started',turn_id:'TURN'}})+'\n');
  for(let i=0;i<100&&!controls.length;i++)await new Promise(r=>setTimeout(r,5));assert.equal(controls.length,1);
  children[0].stderr.write(JSON.stringify({event:{type:'runtime.operator.delivery',request_id:'input-1',status:'delivered'}})+'\n');
  for(let i=0;i<100;i++){if((await manager.taskConversationHistory(session)).some(m=>m.delivery_status==='delivered'))break;await new Promise(r=>setTimeout(r,5));}
  assert.ok((await manager.taskConversationHistory(session)).some(m=>m.delivery_status==='delivered'));
  for(let i=0;i<100&&!await memberships();i++)await new Promise(r=>setTimeout(r,5));
  assert.deepEqual(await memberships(),['fixture-account']);
  writeAgentItem(children[0],'output','auto answer');
  const ended=new Promise(resolve=>manager.onEvent(e=>{if(e.type==='run.finished')resolve();}));children[0].emit('close',0);await ended;
  await manager.updateDesktopStore(store=>{store.runs=[];return store;});
  const history=await manager.taskConversationHistory(session);assert.ok(history.some(m=>m.content==='auto answer'));assert.ok(history.some(m=>m.delivery_status==='delivered'));
  assert.equal((await manager.taskConversationHistory({...session,id:'other',project_id:'OTHER'})).length,0);
 }finally{children.forEach(c=>c.kill());await rm(dataDir,{recursive:true,force:true});}
});

test('network settings save independently and secret addresses stay internal', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'arcorbit-network-settings-'));
  const manager = createDesktopRunManager({ runtimeRoot: dataDir, dataDir });
  try {
    await manager.updateSettings({ network: { agents: { codex: { mode: 'manual', manual_url: 'http://user:secret@localhost:7890' } } } });
    await manager.updateSettings({ network: { application: { mode: 'direct' } } });
    const visible = await manager.getSettings();
    assert.equal(visible.network.agents.codex.manual_url_configured, true);
    assert.equal(JSON.stringify(visible).includes('secret'), false);
    assert.equal((await manager.getInternalSettings()).network.agents.codex.manual_url, 'http://user:secret@localhost:7890');
    await assert.rejects(manager.updateSettings({ network: { agents: { codex: { mode: 'manual', manual_url: 'bad address' } } } }));
    assert.equal((await manager.getInternalSettings()).network.agents.codex.manual_url, 'http://user:secret@localhost:7890');
    const reopened = createDesktopRunManager({ runtimeRoot: dataDir, dataDir });
    assert.equal((await reopened.getSettings()).network.application.mode, 'direct');
  } finally { await rm(dataDir, { recursive: true, force: true }); }
});

test('early plain stderr failure is retained in the run error and log, including final unterminated line',async()=>{
 const dataDir=await mkdtemp(join(tmpdir(),'arcorbit-start-error-'));await writeStore(dataDir,dataDir);const children=[];
 const manager=createDesktopRunManager({runtimeRoot:dataDir,dataDir,spawnProcess(){return fakeChild(children)},ensureProject:async()=>({})});
 try{const run=await manager.startRun({projectId:'PROJECT-1',task:'test',dryRun:true});children[0].stderr.write('Error: Auto capability changed\n  startup stack');children[0].emit('close',1);
 let saved;for(let i=0;i<100;i++){saved=await manager.getRun(run.id);if(saved.status==='failed')break;await new Promise(r=>setTimeout(r,10));}
 assert.equal(saved.status,'failed');assert.match(saved.activity.error,/Auto capability changed/);assert.match(await readFile(run.error_file,'utf8'),/startup stack/);
 }finally{await manager.abortActiveRuns();destroyChildren(children);await rm(dataDir,{recursive:true,force:true});}
});

test('Auto restoring a hidden chat preserves its last submission or legacy creation time', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'arcorbit-chat-order-'));
  await writeStore(dataDir, dataDir);
  const children = [];
  const manager = createDesktopRunManager({
    dataDir, runtimeRoot: dataDir, ensureProject: async () => ({}),
    getTaskChatAccountScope: async () => 'fixture-account',
    runtimeHost: { controlMode: 'parent-port', spawn: () => fakeChild(children),
      sendControl: () => {}, terminate: child => child.kill() }
  });
  t.after(async () => {
    await manager.abortActiveRuns();
    destroyChildren(children);
    await rm(dataDir, { recursive: true, force: true });
  });
  for (const taskId of ['history', 'legacy']) {
    const { id } = await manager.createSession('PROJECT-1', {
      task_id: taskId, remote_project_id: 'R', kind: 'automation-task'
    });
    await manager.updateDesktopStore(store => {
      store.automation.project_bindings.R = 'PROJECT-1';
      const chat = store.sessions['PROJECT-1'].find(s => s.id === id);
      chat.chat_hidden = true;
      chat.chat_has_messages = true;
      chat.created_at = '2025-01-01';
      if (taskId === 'history') chat.last_message_at = '2025-02-01';
      return store;
    });
    await manager.startRun({ projectId: 'PROJECT-1', taskId, sessionId: id, task: 'resume' });
    const chat = (await manager.readDesktopChatMetadata()).sessions['PROJECT-1'].find(s => s.id === id);
    assert.equal(chat.chat_hidden, false);
    assert.equal(chat.last_message_at || chat.created_at, taskId === 'history' ? '2025-02-01' : '2025-01-01');
    await manager.abortActiveRuns();
  }
});
