import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createChatCoordinator } from "../src/chat-coordinator.mjs";
import { createDesktopStore } from "../src/desktop/desktop-store.mjs";
import { chatSessionListGroups } from "../desktop/renderer/chat-session-groups.mjs";
import { renderConversationSurfaceMessage } from "../desktop/renderer/conversation-surface.mjs";

test("Chat file changes preserve bounded real targets through streaming, persistence and restart", async () => {
  const fixture = await chatFixture();
  const longPath = `src/${"nested/".repeat(40)}important-file.js`;
  const examples = [
    { fields: { changes: [{ path: "src/view.js" }] }, expected: "更新 src/view.js" },
    { fields: { changes: [{ path: "src/view.js" }, { filePath: "src/style.css" }, { path: "src/view.js" }] }, expected: "更新 src/view.js、src/style.css" },
    { fields: { changes: [null, 42, {}, { path: {} }, { path: " ", filePath: "src/fallback.js" }] }, expected: "更新 src/fallback.js" },
    { fields: { changes: { path: "not-an-array.js" }, path: "top-level.js" }, expected: "更新 top-level.js" },
    { fields: { changes: [], filePath: "C:\\project\\view.js" }, expected: "更新 C:\\project\\view.js" },
    { fields: { changes: null }, expected: "更新项目文件" },
    { fields: { changes: [null, { path: 123 }, { path: "\n" }], path: {} }, expected: "更新项目文件" },
    { fields: { changes: [{ path: "src/<img src=x onerror=alert(1)>&.js" }] }, expected: "更新 src/<img src=x onerror=alert(1)>&.js" },
    { fields: { changes: [{ path: "src/多 字符😀.js" }] }, expected: "更新 src/多 字符😀.js" },
    { fields: { changes: [{ path: longPath }] }, includes: ["src/", "…", "important-file.js"] },
    { fields: { changes: Array.from({ length: 20 }, (_, index) => ({ path: `src/file-${index}.js` })) }, expected: "更新 src/file-0.js、src/file-1.js、src/file-2.js 等 20 个文件" },
    { fields: { changes: [{ path: "src/line\nbreak.js" }] }, expected: "更新 src/line break.js" },
    { fields: {}, completed: { changes: [{ path: "src/late.js" }] }, expected: "更新项目文件", finalExpected: "更新 src/late.js" },
    { fields: { changes: [{ path: "src/known.js" }] }, completed: {}, expected: "更新 src/known.js" },
    { fields: { changes: [{ path: "src/before.js" }] }, completed: { changes: [{ path: "src/after.js" }] }, expected: "更新 src/before.js", finalExpected: "更新 src/after.js" }
  ];
  let release;
  let ready;
  const gate = new Promise((resolve) => { release = resolve; });
  const projected = new Promise((resolve) => { ready = resolve; });
  let reopened;
  const coordinator = createChatCoordinator({
    ...fixture.options,
    createAdapter: () => ({
      async *runTurn({ options }) {
        await options.onThreadBound({ threadId: "THREAD-FILES", resumed: false });
        yield { type: "codex.turn.started", turn_id: "TURN-FILES" };
        for (const [index, example] of examples.entries()) {
          yield { type: "codex.item.started", params: { item: { id: `FILE-${index}`, type: "fileChange", ...example.fields, diff: "RAW_DIFF_MUST_NOT_RENDER" } } };
        }
        ready();
        await gate;
        for (const [index, example] of examples.entries()) {
          yield { type: "codex.item.completed", params: { item: { id: `FILE-${index}`, type: "fileChange", ...(example.completed ?? example.fields), diff: "RAW_DIFF_MUST_NOT_RENDER" } } };
        }
        yield { type: "codex.turn.completed", turn_id: "TURN-FILES", turn: { status: "completed" } };
      },
      async interrupt() { release(); },
      close() {}
    })
  });
  const verify = (messages, completed) => {
    const tools = messages.filter((message) => message.role === "tool");
    assert.equal(tools.length, examples.length);
    for (const [index, example] of examples.entries()) {
      const message = tools[index];
      const expected = completed ? example.finalExpected ?? example.expected : example.expected;
      if (expected) assert.equal(message.content, expected, `file example ${index}`);
      for (const part of example.includes || []) assert.ok(message.content.includes(part), part);
      assert.ok(Array.from(message.content).length <= 400);
      assert.equal(message.status, completed ? "completed" : "running");
      const html = renderConversationSurfaceMessage(message);
      assert.doesNotMatch(html, /<img|RAW_DIFF_MUST_NOT_RENDER|"changes"/);
      if (index === 7) assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;&amp;\.js/);
      if (index === 0) assert.match(html, /更新 src\/view\.js/);
    }
    return tools.map((message) => message.id);
  };
  try {
    const sent = await coordinator.send({ project_id: "PROJECT-1", client_request_id: "REQUEST-FILES", text: "Update files" });
    await projected;
    const sessionId = sent.selected_session_id;
    const liveIds = verify((await coordinator.getSnapshot({ session_id: sessionId })).messages, false);
    release();
    const completed = await waitForChatTerminal(coordinator, sessionId);
    assert.deepEqual(verify(completed.messages, true), liveIds);
    const stored = await fixture.options.runManager.readDesktopStore();
    assert.deepEqual(verify(stored.messages[sessionId], true), liveIds);
    // A historical summary contains no source path and must not acquire invented targets.
    await fixture.options.runManager.updateDesktopStore((draft) => {
      draft.messages[sessionId].push({ id: "LEGACY-FILE", role: "tool", kind: "tool", content: "更新项目文件", status: "completed" });
      return draft;
    });
    await coordinator.close();
    const freshStore = createDesktopStore({ dataDir: fixture.root, runsDir: join(fixture.root, "runs"), storePath: join(fixture.root, "desktop-store.json") });
    reopened = createChatCoordinator({ ...fixture.options, runManager: { ...fixture.options.runManager, readDesktopStore: freshStore.readStore, updateDesktopStore: freshStore.updateStore } });
    const restored = await reopened.getSnapshot({ session_id: sessionId });
    assert.deepEqual(verify(restored.messages.filter((message) => message.id !== "LEGACY-FILE"), true), liveIds);
    assert.equal(restored.messages.find((message) => message.id === "LEGACY-FILE").content, "更新项目文件");
  } finally {
    release();
    await coordinator.close();
    await reopened?.close();
    await fixture.cleanup();
  }
});

test("ChatCoordinator creates isolated persistent Chat sessions and resumes their thread", async () => {
  const fixture = await chatFixture();
  const calls = [];
  let adapterCount = 0;
  const coordinator = createChatCoordinator({
    ...fixture.options,
    idFactory: sequenceId(),
    createAdapter() {
      const adapterId = ++adapterCount;
      return completedAdapter(adapterId, calls);
    }
  });
  try {
    await coordinator.createDraft({ project_id: "PROJECT-1", text: "draft" });
    let snapshot = await coordinator.send({
      project_id: "PROJECT-1", client_request_id: "REQUEST-1", text: "Explain the architecture"
    });
    const sessionId = snapshot.selected_session_id;
    snapshot = await waitForChatTerminal(coordinator, sessionId);
    assert.match(sessionId, /^CHAT-/);
    assert.equal(snapshot.sessions[0].status, "completed");
    const firstTurn = snapshot.sessions[0].chat_turn;
    assert.equal(firstTurn.status, "completed");
    assert.ok(firstTurn.id && firstTurn.started_at);
    assert.deepEqual(snapshot.messages.map(({ role, content }) => [role, content]), [
      ["user", "Explain the architecture"], ["assistant", "answer-1"]
    ]);

    assert.equal(calls[0].options.model, "gpt-6-astra");
    assert.equal(calls[0].options.reasoningEffort, "high");
    fixture.options.runManager.getSettings = async () => ({ codex: {
      chat: { model: "new-chat-default", reasoning_effort: "medium" },
      automation: { model: "automation-only", reasoning_effort: "low" }
    } });
    await coordinator.createDraft({
      session_id: sessionId,
      text: "",
      model: "conversation-model",
      reasoning_effort: "ultra"
    });
    snapshot = await coordinator.send({
      session_id: sessionId, client_request_id: "REQUEST-2", text: "Continue",
      model: "conversation-model", reasoning_effort: "ultra"
    });
    snapshot = await waitForChatTerminal(coordinator, sessionId);
    assert.notEqual(snapshot.sessions[0].chat_turn.id, firstTurn.id);
    assert.equal(snapshot.sessions[0].chat_turn.first_started_at, firstTurn.first_started_at);
    assert.equal(calls.length, 2);
    assert.equal(calls[0].options.resultKind, "chat");
    assert.equal(Object.hasOwn(calls[0].options, "outputSchema"), false);
    assert.equal(calls[1].options.threadId, "THREAD-1");
    assert.equal(calls[1].options.model, "conversation-model");
    assert.equal(calls[1].options.reasoningEffort, "ultra");
    assert.equal(adapterCount, 1);
    assert.equal(snapshot.messages.filter((message) => message.role === "user").length, 2);

    await coordinator.createDraft({ project_id: "PROJECT-1", model: "new-chat-default", reasoning_effort: "medium" });
    let other = await coordinator.send({
      project_id: "PROJECT-1", client_request_id: "REQUEST-3", text: "Separate",
      model: "new-chat-default", reasoning_effort: "medium"
    });
    other = await waitForChatTerminal(coordinator, other.selected_session_id);
    assert.notEqual(other.selected_session_id, sessionId);
    assert.equal(adapterCount, 2);
    assert.equal(calls[2].options.model, "new-chat-default");
    assert.equal(calls[2].options.reasoningEffort, "medium");
  } finally {
    await coordinator.close();
    await fixture.cleanup();
  }
});

test("ChatCoordinator keeps high-frequency deltas in memory and emits a bounded stream projection", async () => {
  const fixture = await chatFixture();
  const baseUpdateDesktopStore = fixture.options.runManager.updateDesktopStore;
  let storeWrites = 0;
  let releaseTurn;
  let markDeltasProjected;
  const deltasProjected = new Promise((resolve) => { markDeltasProjected = resolve; });
  const events = [];
  const coordinator = createChatCoordinator({
    ...fixture.options,
    runManager: {
      ...fixture.options.runManager,
      async updateDesktopStore(...args) {
        storeWrites += 1;
        return baseUpdateDesktopStore(...args);
      }
    },
    streamNotifyMs: 5,
    idFactory: sequenceId(),
    createAdapter: () => ({
      async *runTurn({ options }) {
        await options.onThreadBound({ threadId: "THREAD-STREAM", resumed: false });
        yield { type: "codex.turn.started", turn_id: "TURN-STREAM" };
        for (let index = 0; index < 1_000; index += 1) {
          yield { type: "codex.agent_message.delta", item_id: "ITEM-STREAM", text: "x" };
        }
        markDeltasProjected();
        await new Promise((resolve) => { releaseTurn = resolve; });
        yield { type: "codex.turn.completed", turn_id: "TURN-STREAM", turn: { status: "completed" } };
      },
      async interrupt() { releaseTurn?.(); },
      close() {}
    })
  });
  const removeListener = coordinator.onEvent((event) => events.push(event));
  try {
    const started = await coordinator.send({ project_id: "PROJECT-1", client_request_id: "REQUEST-STREAM", text: "Stream" });
    await deltasProjected;
    const patchDeadline = Date.now() + 250;
    while (!events.some((event) => event.type === "chat.message.changed") && Date.now() < patchDeadline) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }

    const patchEvents = events.filter((event) => event.type === "chat.message.changed");
    const projected = await coordinator.getSnapshot({ session_id: started.selected_session_id });
    const persistedBeforeBoundary = await fixture.options.runManager.readDesktopStore();
    assert.equal(patchEvents.length, 1);
    assert.equal(patchEvents[0].messages[0].content.length, 1_000);
    assert.equal(projected.messages.find((message) => message.role === "assistant").content.length, 1_000);
    assert.equal((persistedBeforeBoundary.messages[started.selected_session_id] || []).some((message) => message.role === "assistant"), false);
    assert.ok(storeWrites <= 4, `expected bounded persistence before the turn boundary, received ${storeWrites} writes`);

    releaseTurn();
    const completed = await waitForChatTerminal(coordinator, started.selected_session_id);
    const assistantMessages = completed.messages.filter((message) => message.role === "assistant");
    assert.equal(assistantMessages.length, 1);
    assert.equal(assistantMessages[0].content.length, 1_000);
    assert.equal(assistantMessages[0].status, "completed");
    assert.ok(storeWrites <= 5, `expected one terminal persistence write, received ${storeWrites} total writes`);
  } finally {
    removeListener();
    releaseTurn?.();
    await coordinator.close();
    await fixture.cleanup();
  }
});

test("ChatCoordinator replays an unbound first-send request without creating another session or turn", async () => {
  const fixture = await chatFixture();
  let adapterRuns = 0;
  const coordinatorOptions = {
    ...fixture.options,
    idFactory: sequenceId(),
    createAdapter: () => ({
      async *runTurn({ options }) {
        adapterRuns += 1;
        await options.onThreadBound({ threadId: "THREAD-REPLAY", resumed: false });
        yield { type: "codex.turn.started", turn_id: "TURN-REPLAY" };
        yield { type: "codex.turn.completed", turn_id: "TURN-REPLAY", turn: { status: "completed" } };
      },
      async interrupt() {},
      close() {}
    })
  };
  let coordinator = createChatCoordinator(coordinatorOptions);
  try {
    const input = { project_id: "PROJECT-1", client_request_id: "REQUEST-REPLAY", text: "one request" };
    const first = await coordinator.send(input);
    const immediateReplay = await coordinator.send(input);
    assert.equal(immediateReplay.selected_session_id, first.selected_session_id);
    await waitForChatTerminal(coordinator, first.selected_session_id);

    await coordinator.close();
    coordinator = createChatCoordinator(coordinatorOptions);
    const restartedReplay = await coordinator.send(input);
    const store = await fixture.options.runManager.readDesktopStore();
    const chatSessions = Object.values(store.sessions).flat().filter((session) => session.kind === "chat");
    const userMessages = Object.values(store.messages).flat().filter((message) => message.role === "user");

    assert.equal(restartedReplay.selected_session_id, first.selected_session_id);
    assert.equal(chatSessions.length, 1);
    assert.equal(userMessages.length, 1);
    assert.equal(userMessages[0].client_request_id, "REQUEST-REPLAY");
    assert.equal(adapterRuns, 1);
  } finally {
    await coordinator.close();
    await fixture.cleanup();
  }
});

test("ChatCoordinator persists an explicit selection across restart without mutating session state", async () => {
  const fixture = await chatFixture();
  await fixture.options.runManager.updateDesktopStore((store) => {
    store.sessions["PROJECT-1"].push(
      {
        id: "CHAT-A", project_id: "PROJECT-1", kind: "chat", title: "First", draft: "draft A",
        thread_id: "THREAD-A", turn_id: "", status: "completed",
        created_at: "2026-08-23T00:00:00Z", updated_at: "2026-08-23T00:00:01Z"
      },
      {
        id: "CHAT-B", project_id: "PROJECT-1", kind: "chat", title: "Second", draft: "draft B",
        thread_id: "THREAD-B", turn_id: "", status: "completed",
        created_at: "2026-08-23T00:00:02Z", updated_at: "2026-08-23T00:00:03Z"
      }
    );
    store.messages["CHAT-A"] = [];
    store.messages["CHAT-B"] = [];
    store.chat.selected_session_id = "CHAT-A";
    return store;
  });
  const coordinator = createChatCoordinator({ ...fixture.options, createAdapter: () => completedAdapter(1, []) });
  try {
    const before = await fixture.options.runManager.readDesktopStore();
    const selected = await coordinator.select({ session_id: "CHAT-B" });
    const after = await fixture.options.runManager.readDesktopStore();
    assert.equal(selected.selected_session_id, "CHAT-B");
    assert.deepEqual(after.sessions["PROJECT-1"], before.sessions["PROJECT-1"]);
    await assert.rejects(coordinator.select({ session_id: "MISSING" }), /Unknown Chat session/);

    await coordinator.close();
    const restarted = createChatCoordinator({ ...fixture.options, createAdapter: () => completedAdapter(2, []) });
    try {
      const restored = await restarted.getSnapshot();
      assert.equal(restored.selected_session_id, "CHAT-B");
      assert.equal(restored.draft.text, "draft B");
    } finally {
      await restarted.close();
    }
  } finally {
    await coordinator.close();
    await fixture.cleanup();
  }
});

test("ChatCoordinator restores an explicit new-chat draft across restart when sessions already exist", async () => {
  const fixture = await chatFixture();
  await fixture.options.runManager.updateDesktopStore((store) => {
    store.sessions["PROJECT-1"].push({
      id: "CHAT-A", project_id: "PROJECT-1", kind: "chat", title: "Existing", draft: "session draft",
      thread_id: "THREAD-A", turn_id: "", status: "completed",
      created_at: "2026-08-23T00:00:00Z", updated_at: "2026-08-23T00:00:01Z"
    });
    store.messages["CHAT-A"] = [];
    store.chat.selected_session_id = "CHAT-A";
    return store;
  });
  const coordinator = createChatCoordinator({ ...fixture.options, createAdapter: () => completedAdapter(1, []) });
  try {
    await coordinator.createDraft({ project_id: "PROJECT-1", text: "unsent new draft" });
    await coordinator.close();
    const restarted = createChatCoordinator({ ...fixture.options, createAdapter: () => completedAdapter(2, []) });
    try {
      const restored = await restarted.getSnapshot();
      assert.equal(restored.selected_session_id, "");
      assert.equal(restored.draft.project_id, "PROJECT-1");
      assert.equal(restored.draft.text, "unsent new draft");
      assert.equal(restored.sessions.some((session) => session.id === "CHAT-A"), true);
    } finally {
      await restarted.close();
    }
  } finally {
    await coordinator.close();
    await fixture.cleanup();
  }
});

test("ChatCoordinator holds app-server approval until a typed decision and fails closed on rejection", async () => {
  const fixture = await chatFixture();
  const decisions = [];
  const coordinator = createChatCoordinator({
    ...fixture.options,
    idFactory: sequenceId(),
    createAdapter: () => approvalAdapter(decisions)
  });
  try {
    await coordinator.createDraft({ project_id: "PROJECT-1" });
    let requested;
    const requestedEvent = new Promise((resolve) => {
      coordinator.onEvent((event) => {
        if (event.type === "chat.approval.requested") { requested = event; resolve(); }
      });
    });
    const starting = await coordinator.send({ project_id: "PROJECT-1", client_request_id: "REQUEST-1", text: "Change a file" });
    await requestedEvent;
    const waiting = await coordinator.getSnapshot({ session_id: requested.session_id });
    const approval = waiting.messages.find((message) => message.kind === "approval");
    assert.equal(waiting.sessions[0].status, "waiting_approval");
    assert.equal(approval.status, "pending");
    assert.equal(typeof approval.approval_method, "string");
    assert.equal(waiting.pending_approvals[0].approval_method, approval.approval_method);
    assert.deepEqual(waiting.pending_approvals.map((item) => ({ session_id: item.session_id, project_id: item.project_id, request_id: item.approval_request_id })), [{
      session_id: requested.session_id,
      project_id: "PROJECT-1",
      request_id: approval.approval_request_id
    }]);

    await coordinator.decideApproval({
      session_id: requested.session_id,
      request_id: approval.approval_request_id,
      decision: "decline"
    });
    const completed = await waitForChatTerminal(coordinator, starting.selected_session_id);
    assert.deepEqual(decisions, [false]);
    assert.equal(completed.messages.find((message) => message.kind === "approval").status, "failed");
    assert.deepEqual(completed.pending_approvals, []);
  } finally {
    await coordinator.close();
    await fixture.cleanup();
  }
});

test("ChatCoordinator reconciles an orphaned active turn as interrupted without exposing its thread", async () => {
  const fixture = await chatFixture();
  await fixture.options.runManager.updateDesktopStore((store) => {
    store.sessions["PROJECT-1"].push({
      id: "CHAT-ORPHANED", project_id: "PROJECT-1", kind: "chat", title: "Recover me",
      thread_id: "THREAD-PRIVATE", turn_id: "TURN-PRIVATE", status: "running",
      created_at: "2026-08-23T00:00:00Z", updated_at: "2026-08-23T00:00:01Z"
    });
    store.messages["CHAT-ORPHANED"] = [];
    return store;
  });
  const coordinator = createChatCoordinator({ ...fixture.options, createAdapter: () => completedAdapter(1, []) });
  try {
    const snapshot = await coordinator.getSnapshot({ session_id: "CHAT-ORPHANED" });
    assert.equal(snapshot.sessions.find((item) => item.id === "CHAT-ORPHANED").status, "interrupted");
    assert.equal(JSON.stringify(snapshot).includes("THREAD-PRIVATE"), false);
    assert.deepEqual(snapshot.projects, [{ id: "PROJECT-1", name: "Project" }]);
  } finally {
    await coordinator.close();
    await fixture.cleanup();
  }
});

test("ChatCoordinator records Setup Readiness failure and never starts Codex", async () => {
  const fixture = await chatFixture();
  let adapterRuns = 0;
  const coordinator = createChatCoordinator({
    ...fixture.options,
    setupReadinessPreflight: async () => { throw new Error("Project skills are not ready."); },
    createAdapter() {
      const adapter = completedAdapter(1, []);
      return {
        ...adapter,
        async *runTurn(input) { adapterRuns += 1; yield* adapter.runTurn(input); }
      };
    },
    idFactory: sequenceId()
  });
  try {
    const starting = await coordinator.send({ project_id: "PROJECT-1", client_request_id: "REQUEST-FAIL", text: "Hello" });
    const snapshot = await waitForChatTerminal(coordinator, starting.selected_session_id);
    assert.equal(snapshot.sessions[0].status, "failed");
    assert.deepEqual(snapshot.messages.map((message) => message.kind), ["text", "error"]);
    assert.equal(adapterRuns, 0);
  } finally {
    await coordinator.close();
    await fixture.cleanup();
  }
});

test("ChatCoordinator preserves a terminal error when turn completion follows it", async () => {
  const fixture = await chatFixture();
  const coordinator = createChatCoordinator({
    ...fixture.options,
    idFactory: sequenceId(),
    createAdapter: () => ({
      async *runTurn({ options }) {
        await options.onThreadBound({ threadId: "THREAD-TERMINAL-ERROR", resumed: false });
        yield { type: "codex.turn.started", turn_id: "TURN-TERMINAL-ERROR" };
        yield { type: "codex.agent_message.delta", item_id: "ITEM-PARTIAL", text: "partial answer" };
        yield { type: "codex.error", params: { error: { message: "terminal boom" } } };
        yield { type: "codex.turn.completed", turn_id: "TURN-TERMINAL-ERROR", turn: { status: "failed" } };
      },
      async interrupt() {},
      close() {}
    })
  });
  let stopListening = () => {};
  try {
    const completionProjected = new Promise((resolve) => {
      stopListening = coordinator.onEvent((event) => {
        if (event.type === "chat.turn.completed") resolve();
      });
    });
    const starting = await coordinator.send({
      project_id: "PROJECT-1",
      client_request_id: "REQUEST-TERMINAL-ERROR",
      text: "Trigger a terminal error"
    });
    await completionProjected;
    const snapshot = await coordinator.getSnapshot({ session_id: starting.selected_session_id });
    const session = snapshot.sessions.find((item) => item.id === starting.selected_session_id);
    const partial = snapshot.messages.find((message) => message.content === "partial answer");

    assert.equal(session.status, "failed");
    assert.equal(session.error, "terminal boom");
    assert.equal(session.retry_client_request_id, "REQUEST-TERMINAL-ERROR");
    assert.equal(partial.status, "failed");
    assert.deepEqual(
      snapshot.messages.filter((message) => message.kind === "error").map((message) => message.content),
      ["terminal boom"]
    );
  } finally {
    stopListening();
    await coordinator.close();
    await fixture.cleanup();
  }
});

test("ChatCoordinator completes a turn that recovers from a retryable app-server error", async () => {
  const fixture = await chatFixture();
  const coordinator = createChatCoordinator({
    ...fixture.options,
    idFactory: sequenceId(),
    createAdapter: () => ({
      async *runTurn({ options }) {
        await options.onThreadBound({ threadId: "THREAD-RETRYABLE-ERROR", resumed: false });
        yield { type: "codex.turn.started", turn_id: "TURN-RETRYABLE-ERROR" };
        yield { type: "codex.error", params: { willRetry: true, error: { message: "temporary outage" } } };
        yield { type: "codex.agent_message.delta", item_id: "ITEM-RECOVERED", text: "recovered answer" };
        yield { type: "codex.turn.completed", turn_id: "TURN-RETRYABLE-ERROR", turn: { status: "completed" } };
      },
      async interrupt() {},
      close() {}
    })
  });
  let stopListening = () => {};
  try {
    const completionProjected = new Promise((resolve) => {
      stopListening = coordinator.onEvent((event) => {
        if (event.type === "chat.turn.completed") resolve();
      });
    });
    const starting = await coordinator.send({
      project_id: "PROJECT-1",
      client_request_id: "REQUEST-RETRYABLE-ERROR",
      text: "Recover from a transient error"
    });
    await completionProjected;
    const snapshot = await coordinator.getSnapshot({ session_id: starting.selected_session_id });
    const session = snapshot.sessions.find((item) => item.id === starting.selected_session_id);
    const recovered = snapshot.messages.find((message) => message.content === "recovered answer");

    assert.equal(session.status, "completed");
    assert.equal(session.error, "");
    assert.equal(session.retry_client_request_id, "");
    assert.equal(recovered.status, "completed");
    assert.equal(snapshot.messages.some((message) => message.kind === "error"), false);
  } finally {
    stopListening();
    await coordinator.close();
    await fixture.cleanup();
  }
});

test("ChatCoordinator retries a failed startup with the persisted request and thread without duplicating the user message", async () => {
  const fixture = await chatFixture();
  const calls = [];
  let runCount = 0;
  const coordinatorOptions = {
    ...fixture.options,
    idFactory: sequenceId(),
    createAdapter: () => ({
      async *runTurn(input) {
        calls.push(input);
        runCount += 1;
        if (runCount === 1) {
          await input.options.onThreadBound({ threadId: "THREAD-RETRY", resumed: false });
          throw new Error("turn/start transport failed");
        }
        yield { type: "codex.turn.started", turn_id: "TURN-RETRY" };
        yield { type: "codex.turn.completed", turn_id: "TURN-RETRY", turn: { status: "completed" } };
      },
      async interrupt() {},
      close() {}
    })
  };
  let coordinator = createChatCoordinator(coordinatorOptions);
  try {
    const starting = await coordinator.send({
      project_id: "PROJECT-1", client_request_id: "REQUEST-RETRY", text: "same request"
    });
    const failed = await waitForChatTerminal(coordinator, starting.selected_session_id);
    assert.equal(failed.sessions[0].status, "failed");
    assert.equal(failed.sessions[0].retry_client_request_id, "REQUEST-RETRY");

    await coordinator.close();
    coordinator = createChatCoordinator(coordinatorOptions);
    const restored = await coordinator.getSnapshot({ session_id: starting.selected_session_id });
    assert.equal(restored.sessions[0].retry_client_request_id, "REQUEST-RETRY");

    await coordinator.send({
      session_id: starting.selected_session_id,
      client_request_id: failed.sessions[0].retry_client_request_id,
      text: "edited request"
    });
    const completed = await waitForChatTerminal(coordinator, starting.selected_session_id);
    const userMessages = completed.messages.filter((message) => message.role === "user");
    assert.equal(completed.sessions[0].status, "completed");
    assert.equal(completed.sessions[0].retry_client_request_id, "");
    assert.deepEqual(userMessages.map((message) => message.content), ["edited request"]);
    assert.equal(calls.length, 2);
    assert.equal(calls[1].options.threadId, "THREAD-RETRY");
  } finally {
    await coordinator.close();
    await fixture.cleanup();
  }
});

test("ChatCoordinator interrupts an active turn before atomically deleting only that session", async () => {
  const fixture = await chatFixture();
  let release;
  let interrupted = false;
  const coordinator = createChatCoordinator({
    ...fixture.options,
    idFactory: sequenceId(),
    createAdapter: () => ({
      async *runTurn({ options }) {
        await options.onThreadBound({ threadId: "THREAD-DELETE", resumed: false });
        yield { type: "codex.turn.started", turn_id: "TURN-DELETE" };
        await new Promise((resolve) => { release = resolve; });
        yield { type: "codex.turn.completed", turn_id: "TURN-DELETE", turn: { status: "interrupted" } };
      },
      async interrupt() { interrupted = true; release?.(); },
      close() {}
    })
  });
  try {
    const started = await coordinator.send({ project_id: "PROJECT-1", client_request_id: "REQUEST-DELETE", text: "Keep this partial answer" });
    while (!release) await new Promise((resolve) => setTimeout(resolve, 5));
    const result = await coordinator.delete({ session_id: started.selected_session_id });
    assert.equal(interrupted, true);
    assert.equal(result.deleted_session_id, started.selected_session_id);
    assert.equal(result.snapshot.sessions.some((session) => session.id === started.selected_session_id), false);
  } finally {
    await coordinator.close();
    await fixture.cleanup();
  }
});

test("ChatCoordinator times out an unanswered approval as a visible fail-closed decision", async () => {
  const fixture = await chatFixture();
  const decisions = [];
  const coordinator = createChatCoordinator({
    ...fixture.options,
    approvalTimeoutMs: 10,
    idFactory: sequenceId(),
    createAdapter: () => approvalAdapter(decisions)
  });
  try {
    const starting = await coordinator.send({ project_id: "PROJECT-1", client_request_id: "REQUEST-TIMEOUT", text: "Wait for approval" });
    const completed = await waitForChatTerminal(coordinator, starting.selected_session_id);
    assert.deepEqual(decisions, [false]);
    assert.equal(completed.messages.find((message) => message.kind === "approval").status, "failed");
    assert.equal(completed.sessions[0].status, "completed");
  } finally {
    await coordinator.close();
    await fixture.cleanup();
  }
});

test("ChatCoordinator can stop during startup without launching a cancelled Codex turn", async () => {
  const fixture = await chatFixture();
  let releasePreflight;
  let preflightStarted;
  const enteredPreflight = new Promise((resolve) => { preflightStarted = resolve; });
  let adapterRuns = 0;
  const coordinator = createChatCoordinator({
    ...fixture.options,
    idFactory: sequenceId(),
    setupReadinessPreflight: async () => {
      preflightStarted();
      await new Promise((resolve) => { releasePreflight = resolve; });
    },
    createAdapter() {
      const adapter = completedAdapter(1, []);
      return { ...adapter, async *runTurn(input) { adapterRuns += 1; yield* adapter.runTurn(input); } };
    }
  });
  try {
    const started = await coordinator.send({ project_id: "PROJECT-1", client_request_id: "REQUEST-STARTING", text: "Stop before launch" });
    await enteredPreflight;
    const interruptingEvent = new Promise((resolve) => coordinator.onEvent((event) => {
      if (event.type === "chat.turn.interrupting") resolve();
    }));
    const stopping = coordinator.interrupt({ session_id: started.selected_session_id });
    await interruptingEvent;
    releasePreflight();
    const stopped = await stopping;
    assert.equal(stopped.sessions.find((session) => session.id === started.selected_session_id).status, "interrupted");
    assert.equal(adapterRuns, 0);
  } finally {
    await coordinator.close();
    await fixture.cleanup();
  }
});

test("ChatCoordinator pins the accepted turn configuration while later Composer changes apply to the next turn", async () => {
  const fixture = await chatFixture();
  const calls = [];
  let releasePreflight;
  let markPreflightStarted;
  const preflightStarted = new Promise((resolve) => { markPreflightStarted = resolve; });
  const coordinator = createChatCoordinator({
    ...fixture.options,
    setupReadinessPreflight: async () => {
      markPreflightStarted();
      await new Promise((resolve) => { releasePreflight = resolve; });
    },
    createAdapter: () => completedAdapter(1, calls)
  });
  try {
    const started = await coordinator.send({
      project_id: "PROJECT-1",
      client_request_id: "REQUEST-PINNED",
      text: "Use the accepted configuration",
      model: "accepted-model",
      reasoning_effort: "high"
    });
    await preflightStarted;
    await coordinator.createDraft({
      session_id: started.selected_session_id,
      model: "next-turn-model",
      reasoning_effort: "low"
    });
    releasePreflight();
    const completed = await waitForChatTerminal(coordinator, started.selected_session_id);
    assert.equal(calls[0].options.model, "accepted-model");
    assert.equal(calls[0].options.reasoningEffort, "high");
    assert.equal(completed.sessions[0].model, "next-turn-model");
    assert.equal(completed.sessions[0].reasoning_effort, "low");
  } finally {
    releasePreflight?.();
    await coordinator.close();
    await fixture.cleanup();
  }
});

async function chatFixture() {
  const root = await mkdtemp(join(tmpdir(), "arcorbit-chat-"));
  const store = createDesktopStore({ dataDir: root, runsDir: join(root, "runs"), storePath: join(root, "desktop-store.json") });
  await store.updateStore((draft) => {
    draft.projects.push({ id: "PROJECT-1", name: "Project", path: root, added_at: "2026-08-23T00:00:00Z" });
    return draft;
  });
  const runManager = {
    readDesktopStore: store.readStore,
    updateDesktopStore: store.updateStore,
    getSettings: async () => ({ codex_proxy: { enabled: false, url: "" } })
  };
  return {
    root,
    options: {
      runManager,
      getCodexExecutable: () => ({ command: "codex", pathEntries: [] }),
      setupReadinessPreflight: async () => {}
    },
    cleanup: () => rm(root, { recursive: true, force: true })
  };
}

test('Reactivation and new sends keep historical chats in creation order in both lists', async t => {
  const fixture = await chatFixture();
  let fail = true;
  let tick = 0;
  const coordinator = createChatCoordinator({
    ...fixture.options,
    now: () => new Date(Date.UTC(2026, 1, 1, 0, 0, tick++)).toISOString(),
    getAccountScope: async () => 'account',
    setupReadinessPreflight: async () => { if (fail) throw Error('Cannot start'); },
    createAdapter: () => completedAdapter(1, [])
  });
  t.after(async () => { await coordinator.close(); await fixture.cleanup(); });
  await fixture.options.runManager.updateDesktopStore(store => {
    store.sessions['PROJECT-1'] = ['C', 'B', 'A'].map((id, index) => ({
      id, kind: 'chat', title: id, status: 'completed', chat_has_messages: true,
      created_at: `2025-01-0${index + 1}`, chat_active_accounts: id === 'B' ? [] : ['account']
    }));
    return store;
  });
  const check = async active => {
    const { sessions } = await coordinator.getSnapshot();
    const order = mode => chatSessionListGroups({ sessions, mode })[0].sessions.map(s => s.id).join('');
    assert.deepEqual([order('active'), order('all'), sessions.map(s => s.id).join('')], [active, 'ABC', 'ABC']);
  };
  const send = async (session_id, client_request_id) => {
    await coordinator.send({ session_id, client_request_id, text: 'Continue' });
    await waitForChatTerminal(coordinator, session_id);
  };
  await send('B', 'retry-b');
  fail = false;
  await send('A', 'new-a');
  await check('AC');
  for (const active of [true, false, true, false]) {
    await coordinator.setActivity({ session_id: 'B', active });
    await check(active ? 'ABC' : 'AC');
  }
  await send('B', 'retry-b');
  await check('ABC');
  await send('B', 'new-b');
  await check('ABC');
  await coordinator.setActivity({ session_id: 'B', active: false });
  await check('AC');
  await send('B', 'reactivate-b');
  await check('ABC');
});

test('Chat activity survives reopening, follows the account, and returns only on successful send', async () => {
  const fixture = await chatFixture();
  const { runManager } = fixture.options;
  let account = 'account-a';
  let failPreflight = false;
  const settings = {
    ...fixture.options,
    getAccountScope: async () => account,
    authorizeSession: async session => !session.workbench_account_scope || session.workbench_account_scope === account,
    setupReadinessPreflight: async () => { if (failPreflight) throw new Error('Cannot start'); },
    createAdapter: () => completedAdapter(1, [])
  };
  await runManager.updateDesktopStore(store => {
    store.sessions['PROJECT-1'] = [
      { id: 'legacy', kind: 'chat', title: 'Old chat', status: 'completed', chat_has_messages: true },
      { id: 'private', kind: 'chat', title: 'Private chat', status: 'completed', workbench_account_scope: 'account-c' }
    ];
    return store;
  });
  let coordinator = createChatCoordinator(settings);
  const active = async () => (await coordinator.getSnapshot()).sessions.find(session => session.id === 'legacy').active;
  try {
    await coordinator.select({ session_id: 'legacy' });
    assert.equal(await active(), false);
    await assert.rejects(coordinator.setActivity({ session_id: 'private', active: true }), /不可访问/);
    await coordinator.setActivity({ session_id: 'legacy', active: true });
    assert.equal(await active(), true);
    account = 'account-b';
    assert.equal(await active(), false);
    account = 'account-a';
    await coordinator.close();
    const reloaded = createDesktopStore({ dataDir: fixture.root, runsDir: join(fixture.root, 'runs'), storePath: join(fixture.root, 'desktop-store.json') });
    coordinator = createChatCoordinator({ ...settings, runManager: { ...runManager, readDesktopStore: reloaded.readStore, updateDesktopStore: reloaded.updateStore } });
    assert.equal(await active(), true);
    await coordinator.setActivity({ session_id: 'legacy', active: false });
    failPreflight = true;
    await coordinator.send({ session_id: 'legacy', client_request_id: 'activity-failure', text: 'Continue' });
    await waitForChatTerminal(coordinator, 'legacy');
    assert.equal(await active(), false);
    failPreflight = false;
    const send = { session_id: 'legacy', client_request_id: 'activity-resume', text: 'Continue' };
    await coordinator.send(send);
    await waitForChatTerminal(coordinator, 'legacy');
    assert.equal(await active(), true);
    await coordinator.setActivity({ session_id: 'legacy', active: false });
    await coordinator.send(send);
    assert.equal(await active(), false, 'replaying an accepted send does not undo a later removal');
  } finally {
    await coordinator.close();
    await fixture.cleanup();
  }
});

test('Chat skill changes recreate the idle process while retaining the same thread', async () => {
 const fixture=await chatFixture();let fingerprint='one',created=0,closed=0;const calls=[];
 const coordinator=createChatCoordinator({...fixture.options,getTurnContext:async()=>({options:{sceneSkillBinding:{fingerprint}}}),createAdapter:()=>({...completedAdapter(++created,calls),close(){closed++;}})});
 try {
   const first=await coordinator.send({project_id:'PROJECT-1',client_request_id:'SKILLS-1',text:'Inspect'}),id=first.selected_session_id;
   await waitForChatTerminal(coordinator,id);
   await coordinator.send({session_id:id,client_request_id:'SKILLS-2',text:'Continue'});await waitForChatTerminal(coordinator,id);assert.equal(created,1);
   fingerprint='two';await coordinator.send({session_id:id,client_request_id:'SKILLS-3',text:'Use updated skills'});await waitForChatTerminal(coordinator,id);
   assert.equal(created,2);assert.equal(closed,1);assert.equal(calls[2].options.threadId,'THREAD-1');assert.equal(calls[2].options.sceneSkillBinding.fingerprint,'two');
 } finally {await coordinator.close();await fixture.cleanup();}
});

function completedAdapter(adapterId, calls) {
  return {
    async *runTurn({ options }) {
      calls.push({ options });
      const threadId = options.threadId || `THREAD-${adapterId}`;
      await options.onThreadBound({ threadId, resumed: Boolean(options.threadId) });
      yield { type: "codex.turn.started", turn_id: `TURN-${calls.length}` };
      yield { type: "codex.agent_message.delta", item_id: `ITEM-${calls.length}`, text: `answer-${adapterId}` };
      yield { type: "codex.turn.completed", turn_id: `TURN-${calls.length}`, turn: { status: "completed" } };
    },
    async interrupt() {},
    close() {}
  };
}

function approvalAdapter(decisions) {
  return {
    async *runTurn({ options }) {
      await options.onThreadBound({ threadId: "THREAD-APPROVAL", resumed: false });
      yield { type: "codex.turn.started", turn_id: "TURN-APPROVAL" };
      const decision = await options.approvalProvider({
        request_id: "APPROVAL-1",
        method: "item/fileChange/requestApproval",
        params: { itemId: "FILE-1" }
      });
      decisions.push(decision);
      yield { type: "codex.turn.completed", turn_id: "TURN-APPROVAL", turn: { status: "completed" } };
    },
    async interrupt() {},
    close() {}
  };
}

function sequenceId() {
  let index = 0;
  return () => `ID-${++index}`;
}

async function waitForChatTerminal(coordinator, sessionId, timeoutMs = 2_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const snapshot = await coordinator.getSnapshot({ session_id: sessionId });
    const session = snapshot.sessions.find((item) => item.id === sessionId);
    if (session && !["starting", "running", "waiting_approval", "interrupting"].includes(session.status)) return snapshot;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`Timed out waiting for ${sessionId} to finish.`);
}

test('scene environment changes restart the process but preserve the conversation and persisted thread',async()=>{
 const f=await chatFixture();let created=0,closed=0,environment={PATH:'/first/bin'};const calls=[];
 const c=createChatCoordinator({...f.options,getTurnContext:async()=>({options:{commandEnvironment:environment}}),createAdapter:()=>{const a=completedAdapter(++created,calls);return {...a,close(){closed++;}};}});
 try{
  const first=await c.send({project_id:'PROJECT-1',client_request_id:'ENV-1',text:'Inspect'});const id=first.selected_session_id;await waitForChatTerminal(c,id);
  await c.send({session_id:id,client_request_id:'ENV-2',text:'Continue'});await waitForChatTerminal(c,id);assert.equal(created,1);
  environment={PATH:'/second/bin'};await c.send({session_id:id,client_request_id:'ENV-3',text:'Recheck'});const result=await waitForChatTerminal(c,id);
  assert.equal(created,2);assert.equal(closed,1);assert.equal(calls[2].options.threadId,'THREAD-1');assert.equal(calls[2].options.env.PATH,'/second/bin');assert.equal(result.sessions.length,1);assert.equal(result.messages.filter(m=>m.role==='user').length,3);
 }finally{await c.close();await f.cleanup();}
});

for (const sessionKind of ['chat', 'automation-task']) {
 test(`${sessionKind} captures device YOLO before preflight and disables it on the next same-thread message`, async () => {
  const fixture = await chatFixture();
  let yoloMode = true, release, entered;
  const ready = new Promise(resolve => { entered = resolve; });
  const calls = [], contexts = [];
  const coordinator = createChatCoordinator({ ...fixture.options, sessionKind,
   runManager: { ...fixture.options.runManager, getSettings: async () => ({ codex: { yolo_mode: yoloMode } }) },
   setupReadinessPreflight: async () => { if (!calls.length) { entered(); await new Promise(resolve => { release = resolve; }); } },
   getTurnContext: async context => { contexts.push(context.yoloMode); return {}; },
   createAdapter: () => completedAdapter(1, calls)
  });
  try {
   const first = await coordinator.send({ project_id: 'PROJECT-1', text: 'one', client_request_id: 'yolo-one' });
   await ready;
   yoloMode = false;
   release();
   const id = first.sessions[0].id;
   await waitForChatTerminal(coordinator, id);
   assert.equal(calls[0].options.yoloMode, true);
   await coordinator.send({ session_id: id, text: 'two', client_request_id: 'yolo-two' });
   await waitForChatTerminal(coordinator, id);
   assert.equal(calls[1].options.yoloMode, false);
   assert.equal(calls[1].options.threadId, 'THREAD-1');
   assert.deepEqual(contexts, [true, false]);
  } finally { release?.(); await coordinator.close(); await fixture.cleanup(); }
 });
}

test('Chat removes unused Automation defaults but preserves conversations and runtime evidence', async () => {
  const fixture = await chatFixture();
  const manager = fixture.options.runManager;
  const make = (id, extra = {}) => ({ id: `SESSION-${id}-default`, project_id: id, title: 'Automation', kind: 'automation-task', ...extra });
  await manager.updateDesktopStore(store => {
    for (const id of ['EMPTY', 'MESSAGES', 'THREAD', 'RUN', 'TASK', 'DRAFT']) {
      store.projects.push({ id });
      store.sessions[id] = [make(id)];
    }
    store.messages['SESSION-MESSAGES-default'] = [{ id: 'M', role: 'user', content: 'Keep me' }];
    store.sessions.THREAD[0].thread_id = 'thread';
    store.sessions.TASK[0].task_id = 'task';
    store.sessions.DRAFT[0].draft = 'unsent';
    store.runs.push({ id: 'R', project_id: 'RUN', session_id: 'SESSION-RUN-default' });
    store.chat.selected_session_id = 'SESSION-EMPTY-default';
  });
  const coordinator = createChatCoordinator({ ...fixture.options, acceptedSessionKinds: ['chat', 'automation-task'] });
  try {
    const snapshot = await coordinator.getSnapshot();
    assert.equal(snapshot.sessions.some(s => s.project_id === 'EMPTY'), false);
    const store = await manager.readDesktopStore();
    assert.deepEqual(store.sessions.EMPTY, []);
    assert.equal(store.chat.selected_session_id, '');
    for (const id of ['MESSAGES', 'THREAD', 'RUN', 'TASK', 'DRAFT']) assert.equal(store.sessions[id].length, 1, id);
  } finally { await coordinator.close(); await fixture.cleanup(); }
});

test('task association during a free Chat turn waits for confirmed writer release before settling', async()=>{
 const fixture=await chatFixture();let releaseClose,closing=false,settled=false;
 const coordinator=createChatCoordinator({...fixture.options,acceptedSessionKinds:['chat','automation-task'],onTurnSettled:async()=>{settled=true;},createAdapter:()=>({
  async *runTurn({options}){
   await options.onThreadBound({threadId:'shared-thread'});
   await fixture.options.runManager.updateDesktopStore(store=>{const session=Object.values(store.sessions).flat().find(s=>s.thread_id==='shared-thread');session.task_id='T';session.kind='automation-task';return store;});
   yield {type:'codex.turn.completed',turn_id:'turn',turn:{status:'completed'}};
  },close(){closing=true;return new Promise(resolve=>{releaseClose=resolve;});}
 })});
 try{
  await coordinator.send({project_id:'PROJECT-1',client_request_id:'associate',text:'associate'});
  while(!closing)await new Promise(r=>setTimeout(r,5));assert.equal(settled,false);
  releaseClose();for(let i=0;i<100&&!settled;i++)await new Promise(r=>setTimeout(r,5));assert.equal(settled,true);
 }finally{releaseClose?.();await coordinator.close();await fixture.cleanup();}
});

test('Auto reads the same authorized task conversation without selecting Chat, unhiding it, or starting a turn', async () => {
  const fixture=await chatFixture();let allowed=true;
  const {createTaskConversation}=await import('../src/task-conversation.mjs');
  const manager=fixture.options.runManager;
  manager.readDesktopChatMetadata=manager.readDesktopStore;
  manager.taskConversationHistory=async()=>[{id:'RUN-M',role:'assistant',content:'Auto output',created_at:'2'}];
  manager.taskConversationRun=()=>null;
  const coordinator=createChatCoordinator({...fixture.options,acceptedSessionKinds:['chat','automation-task'],authorizeSession:async()=>allowed,
    conversation:createTaskConversation({runManager:manager,automation:()=>({})}),createAdapter:()=>{throw Error('Read must not start a turn');}});
  try {
    await coordinator.getSnapshot();
    await manager.updateDesktopStore(store=>{store.sessions['PROJECT-1']=[{id:'SHARED',project_id:'PROJECT-1',task_id:'T',kind:'automation-task',chat_hidden:true,status:'completed'}];store.messages.SHARED=[{id:'CHAT-M',role:'assistant',kind:'text',content:'Discussion',created_at:'1'}];store.chat.selected_session_id='';return store;});
    assert.deepEqual((await coordinator.getSnapshot()).sessions,[]);
    const messages=await coordinator.readConversation('PROJECT-1','SHARED');
    assert.deepEqual(messages.map(m=>m.content),['Discussion','Auto output']);
    const store=await manager.readDesktopStore();assert.equal(store.chat.selected_session_id,'');assert.equal(store.sessions['PROJECT-1'][0].chat_hidden,true);
    await assert.rejects(coordinator.readConversation('OTHER','SHARED'),/Unknown/);
    allowed=false;await assert.rejects(coordinator.readConversation('PROJECT-1','SHARED'),/账号/);
  }finally{await coordinator.close();await fixture.cleanup();}
});

test('Agent proxy overrides scene environments and changed settings wait for a new process', async () => {
  const fixture = await chatFixture();
  let config = { mode: 'manual', manual_url: 'http://agent:7890' }, fingerprint = 'one', created = 0;
  const calls = [];
  fixture.options.runManager.getSettings = async () => ({ network: { application: { mode: 'manual', manual_url: 'http://app:8123' }, agents: { codex: config } } });
  const coordinator = createChatCoordinator({ ...fixture.options,
    getTurnContext: async () => ({ options: { sceneSkillBinding: { fingerprint }, commandEnvironment: { PATH: '/scene/bin', HTTP_PROXY: 'http://app:8123' }, extraEnvironment: { HTTPS_PROXY: 'http://wrong:1' } } }),
    createAdapter: () => completedAdapter(++created, calls)
  });
  try {
    const first = await coordinator.send({ project_id: 'PROJECT-1', client_request_id: 'PROXY-1', text: 'start' });
    const id = first.selected_session_id; await waitForChatTerminal(coordinator, id);
    assert.equal(calls[0].options.env.HTTP_PROXY, 'http://agent:7890');
    assert.equal(calls[0].options.env.HTTPS_PROXY, 'http://agent:7890');
    assert.equal(calls[0].options.env.PATH, '/scene/bin');
    config = { mode: 'direct', manual_url: 'http://agent:7890' };
    await coordinator.send({ session_id: id, client_request_id: 'PROXY-2', text: 'continue' }); await waitForChatTerminal(coordinator, id);
    assert.equal(created, 1);
    assert.equal(calls[1].options.env.HTTP_PROXY, 'http://agent:7890');
    // A real adapter resolving a new client after an unexpected process close
    // must obtain current settings even when the logical chat owner is retained.
    assert.equal((await calls[1].options.resolveProcessEnvironment()).HTTP_PROXY, undefined);
    fingerprint = 'two';
    await coordinator.send({ session_id: id, client_request_id: 'PROXY-3', text: 'restart through changed skills' }); await waitForChatTerminal(coordinator, id);
    assert.equal(created, 2);
    assert.equal(calls[2].options.env.HTTP_PROXY, undefined);
    assert.equal(calls[2].options.env.HTTPS_PROXY, undefined);
  } finally { await coordinator.close(); await fixture.cleanup(); }
});

test("product questions preserve ordinary drafts and never steer an Auto session", async t => {
  const f = await chatFixture();
  t.after(f.cleanup);
  let running = false;
  const c = createChatCoordinator({...f.options,
    runManager:{...f.options.runManager,taskConversationRun:()=>running},
    getAccountScope:async () => 'account',
    authorizeProductQuestion:async () => {},
    conversation:{snapshot:async s=>s,send:()=>assert.fail('unexpected steer')},
    createAdapter:()=>completedAdapter(1,[])
  });
  await f.options.runManager.updateDesktopStore(store=>{
    store.chat.draft = {project_id:'PROJECT-1',text:'regular'};
    return store;
  });
  const input = {client_request_id:'inline-1',project_id:'PROJECT-1',text:'question',
    product_context:{account:'account',product_id:'11',task_id:'',stage:'work'}};
  await assert.rejects(c.send({...input,product_context:{...input.product_context,account:'other'}}),/范围/);
  const result = await c.send(input);
  const id = result.selected_session_id;
  await waitForChatTerminal(c,id);
  const store = await f.options.runManager.readDesktopStore();
  assert.equal(store.chat.draft.text,'regular');
  assert.equal(store.chat.selected_session_id,'');
  assert.equal(store.sessions['PROJECT-1'][0].auto_associate_task,false);
  assert.equal((await c.send(input)).selected_session_id,id);
  running = true;
  await assert.rejects(c.send({...input,session_id:id,client_request_id:'inline-2'}),/Auto/);
});
