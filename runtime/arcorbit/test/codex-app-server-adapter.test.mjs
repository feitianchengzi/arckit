import assert from "node:assert/strict";
import test from "node:test";
import { createCodexAppServerAdapter, waitForActiveTurn } from "../adapters/codex-app-server-adapter.mjs";
import { digest, readSkill } from '../src/skill-files.mjs';
import { fileURLToPath } from 'node:url';
import { workbenchTools } from '../src/workbench/protocol.mjs';
import { JsonRpcStdioClient } from '../src/json-rpc-stdio-client.mjs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

for (const mode of ['start', 'missing-thread', 'real-codex']) {
 test(`mixed dynamic tool formats are normalized for ${mode}`, {
  skip: mode === 'real-codex' && process.env.ARCORBIT_CODEX_DYNAMIC_TOOLS_TEST !== '1', timeout: 30000
 }, async () => {
  const tools = [...workbenchTools, { type: 'function', name: 'arcforge_catalog', description: 'Catalog fixture', inputSchema: { type: 'object', properties: {} } }];
  const original = structuredClone(tools);
  let native, home;
  const client = new FakeClient(), request = client.request.bind(client);
  const adapter = createCodexAppServerAdapter({ clientFactory: () => client });
  try {
   if (mode === 'real-codex') {
    home = await mkdtemp(join(tmpdir(), 'arcorbit-dynamic-tools-'));
    native = new JsonRpcStdioClient({ command: 'codex', args: ['app-server'], cwd: home, env: { ...process.env, CODEX_HOME: home }, stderr: 'ignore' });
    await native.request('initialize', { clientInfo: { name: 'dynamic-tools-fixture', version: '1' }, capabilities: { experimentalApi: true } });
    await assert.rejects(native.request('thread/start', { cwd: home, ephemeral: true, dynamicTools: tools }), /dynamic tools must use either canonical or legacy format consistently/);
   }
   client.request = async (method, params) => {
    if (method === 'thread/resume' && mode === 'missing-thread') throw new Error('thread not found');
    if (method === 'thread/start') {
     assert.ok(params.dynamicTools.every(tool => tool.type === 'function'));
     assert.deepEqual(params.dynamicTools.map(tool => tool.name), tools.map(tool => tool.name));
     if (native) {
      const result = await native.request(method, { ...params, cwd: home, ephemeral: true });
      assert.ok(result.thread.id);
     }
    }
    return request(method, params);
   };
   await collect(adapter.runTurn({ projectRoot: home || '/workspace/project', prompt: 'Fixture', options: {
    resultKind: 'agent-loop-result', dynamicTools: tools,
    ...(mode === 'missing-thread' ? { threadId: 'MISSING' } : {})
   } }));
   assert.equal(client.requests.filter(item => item.method === 'thread/start').length, 1);
   assert.deepEqual(tools, original, 'shared MCP definitions must remain unchanged');
  } finally {
   adapter.close(); native?.close();
   if (home) await rm(home, { recursive: true, force: true });
  }
 });
}

test('scene roots are configured once per process and exclusions travel with thread resume', async () => {
 const client=new FakeClient(),request=client.request.bind(client);
 client.request=async(method,params)=>{
  if(method==='skills/extraRoots/set'){client.requests.push({method,params});return {};}
  if(method==='skills/list'){client.requests.push({method,params});return {data:[{cwd:'/workspace/project',skills:[{name:'using-arckit',path:'/legacy/using-arckit/SKILL.md',enabled:true}]}]};}
  return request(method,params);
 };
 const body={schema_version:'arcorbit-scene-skill-binding/v1',scene:'chat',skills:[],managedNames:['using-arckit'],disabledPaths:[]};
 const options={threadId:'THREAD-PERSISTED',threadKey:'chat:scene',resultKind:'agent-loop-result',sceneSkillBinding:{...body,fingerprint:digest(JSON.stringify(body))}};
 const adapter=createCodexAppServerAdapter({clientFactory:()=>client});
 try {
  await collect(adapter.runTurn({projectRoot:'/workspace/project',prompt:'one',options}));
  await collect(adapter.runTurn({projectRoot:'/workspace/project',prompt:'two',options}));
  assert.equal(client.requests.filter(x=>x.method==='skills/extraRoots/set').length,1);
  assert.deepEqual(client.requests.find(x=>x.method==='thread/resume').params.config['skills.config'],[{path:'/legacy/using-arckit/SKILL.md',enabled:false}]);
  assert.equal(client.requests.filter(x=>x.method==='turn/start').length,2);
 } finally {adapter.close();}
});

test("one app-server client starts one persistent thread and reuses it for every turn", async () => {
  const client = new FakeClient();
  const adapter = createCodexAppServerAdapter({ clientFactory: () => client });
  const binding = [];
  const first = await collect(adapter.runTurn({
    projectRoot: "/workspace/project", prompt: "first gap",
    options: {
      model: "gpt-6-astra", reasoningEffort: "high",
      resultKind: "agent-loop-result",
      threadKey: "agent-loop:TASK-1",
      onThreadBound: async (value) => {
        assert.equal(client.requests.some(({ method }) => method === "turn/start"), false);
        binding.push(value);
      }
    }
  }));
  const second = await collect(adapter.runTurn({
    projectRoot: "/workspace/project", prompt: "next gap",
    options: { resultKind: "agent-loop-result", threadKey: "agent-loop:TASK-1", model: "custom-model", reasoningEffort: "ultra" }
  }));
  adapter.close();

  assert.equal(client.requests.filter(({ method }) => method === "initialize").length, 1);
  assert.equal(client.requests.filter(({ method }) => method === "thread/start").length, 1);
  assert.equal(client.requests.find(({ method }) => method === "thread/start").params.ephemeral, false);
  const turnStarts = client.requests.filter(({ method }) => method === "turn/start");
  assert.equal(turnStarts[0].params.threadId, "THREAD-1");
  assert.equal(turnStarts[1].params.threadId, "THREAD-1");
  assert.equal(turnStarts[0].params.model, "gpt-6-astra");
  assert.equal(turnStarts[0].params.effort, "high");
  assert.equal(turnStarts[1].params.model, "custom-model");
  assert.equal(turnStarts[1].params.effort, "ultra");
  assert.equal(first.some(({ type }) => type === "codex.thread.start.completed"), true);
  assert.equal(second.some(({ type }) => type === "codex.thread.reused"), true);
  assert.equal(binding[0].threadId, "THREAD-1");
  assert.equal(client.closeCount, 1);
});

test("a new adapter resumes the persisted thread instead of starting a replacement", async () => {
  const client = new FakeClient();
  const adapter = createCodexAppServerAdapter({ clientFactory: () => client });
  const events = await collect(adapter.runTurn({
    projectRoot: "/workspace/project", prompt: "resume",
    options: { resultKind: "agent-loop-result", threadKey: "agent-loop:TASK-1", threadId: "THREAD-PERSISTED" }
  }));
  adapter.close();
  assert.equal(client.requests.filter(({ method }) => method === "thread/start").length, 0);
  assert.equal(client.requests.filter(({ method }) => method === "thread/resume").length, 1);
  assert.equal(client.requests.find(({ method }) => method === "turn/start").params.threadId, "THREAD-PERSISTED");
  assert.equal(events.some(({ type }) => type === "codex.thread.resume.completed"), true);
});

test("matching Agent turns reuse their stable lane", async () => {
  const client = new FakeClient();
  const adapter = createCodexAppServerAdapter({ clientFactory: () => client });
  const options = {
    resultKind: "agent-loop-result",
    threadKey: "agent-loop:TASK-1"
  };

  await collect(adapter.runTurn({ projectRoot: "/workspace/project", prompt: "$using-arckit\n{}", options }));
  await collect(adapter.runTurn({ projectRoot: "/workspace/project", prompt: "$using-arckit\n{}", options }));
  adapter.close();

  const threadStarts = client.requests.filter(({ method }) => method === "thread/start");
  const turnStarts = client.requests.filter(({ method }) => method === "turn/start");
  assert.equal(threadStarts.length, 1);
  assert.equal(client.requests.filter(({ method }) => method === "thread/unsubscribe").length, 0);
  assert.equal(turnStarts[0].params.threadId, turnStarts[1].params.threadId);
  assert.deepEqual(turnStarts[0].params.input, [{ type: "text", text: "$using-arckit\n{}" }]);
});

test("context compaction runs on the same loaded thread", async () => {
  const client = new FakeClient();
  const adapter = createCodexAppServerAdapter({ clientFactory: () => client });
  await collect(adapter.runTurn({
    projectRoot: "/workspace/project", prompt: "$using-arckit\n{}",
    options: { resultKind: "agent-loop-result", threadKey: "agent-loop:TASK-1" }
  }));
  const result = await adapter.compactThread({ threadKey: "agent-loop:TASK-1" });
  adapter.close();
  assert.equal(result.thread_id, "THREAD-1");
  assert.equal(client.requests.filter(({ method }) => method === "thread/compact/start").length, 1);
  assert.equal(client.requests.find(({ method }) => method === "thread/compact/start").params.threadId, "THREAD-1");
});

test("equivalent active commands are single-flight and become a soft event", async () => {
  const client = new DuplicateCommandClient();
  const adapter = createCodexAppServerAdapter({ clientFactory: () => client });
  const events = await collect(adapter.runTurn({
    projectRoot: "/workspace/project",
    prompt: "build once",
    options: { resultKind: "agent-loop-result", threadKey: "agent-loop:TASK-1" }
  }));
  adapter.close();

  assert.equal(client.commandDecisions[0].decision, "accept");
  assert.equal(client.commandDecisions[1].decision, "decline");
  assert.equal(client.commandDecisions[2].decision, "accept");
  assert.equal(events.filter(({ type }) => type === "codex.command.duplicate.suppressed").length, 1);
});

test("permission approvals return the granted profile shape required by app-server", async () => {
  const client = new PermissionClient();
  const adapter = createCodexAppServerAdapter({ clientFactory: () => client });
  await collect(adapter.runTurn({
    projectRoot: "/workspace/project",
    prompt: "request permissions",
    options: { resultKind: "agent-loop-result", threadKey: "agent-loop:TASK-1" }
  }));
  adapter.close();

  assert.deepEqual(client.permissionDecision, {
    permissions: {
      fileSystem: { entries: [] },
      network: { enabled: true }
    },
    scope: "turn"
  });
});

test("a Chat approval provider can fail closed instead of inheriting Runtime auto-accept", async () => {
  const client = new PermissionClient();
  const requests = [];
  const adapter = createCodexAppServerAdapter({ clientFactory: () => client });
  await collect(adapter.runTurn({
    projectRoot: "/workspace/project",
    prompt: "request permissions",
    options: {
      resultKind: "chat",
      threadKey: "chat:SESSION-1",
      approvalProvider: async (request) => { requests.push(request); return false; }
    }
  }));
  adapter.close();

  assert.equal(requests[0].method, "item/permissions/requestApproval");
  assert.deepEqual(client.permissionDecision, { permissions: {}, scope: "turn" });
});

test("direct adapter interrupt targets the active Chat turn", async () => {
  const client = new InterruptClient();
  const adapter = createCodexAppServerAdapter({ clientFactory: () => client });
  const collecting = collect(adapter.runTurn({
    projectRoot: "/workspace/project", prompt: "keep working",
    options: { resultKind: "chat", threadKey: "chat:SESSION-1" }
  }));
  await client.turnStarted;
  const interruption = await adapter.interrupt();
  await collecting;
  adapter.close();

  assert.equal(interruption.thread_id, "THREAD-1");
  assert.equal(client.requests.some(({ method }) => method === "turn/interrupt"), true);
});

test("terminal app-server errors reject an Agent turn instead of creating a retry handoff", async () => {
  const client = new TerminalErrorClient();
  const adapter = createCodexAppServerAdapter({ clientFactory: () => client });

  await assert.rejects(
    collect(adapter.runTurn({
      projectRoot: "/workspace/project",
      prompt: "invalid schema",
      options: { resultKind: "agent-loop-result", threadKey: "agent-loop:TASK-1" }
    })),
    (error) => {
      assert.equal(error.name, "CodexTurnError");
      assert.equal(error.code, "invalid_json_schema");
      assert.equal(error.retryable, false);
      assert.match(error.message, /additionalProperties/);
      return true;
    }
  );
  adapter.close();
  assert.equal(client.requests.filter(({ method }) => method === "turn/start").length, 1);
});

test("Responses oversized history errors retain repair metadata", async () => {
  const client = new OversizedHistoryErrorClient();
  const adapter = createCodexAppServerAdapter({ clientFactory: () => client });
  try {
    await assert.rejects(
      collect(adapter.runTurn({
        projectRoot: "/workspace/project",
        prompt: "resume poisoned history",
        options: { resultKind: "agent-loop-result", threadKey: "agent-loop:TASK-1" }
      })),
      (error) => {
        assert.equal(error.name, "CodexTurnError");
        assert.equal(error.code, "codex_history_item_too_large");
        assert.equal(error.history_repair_required, true);
        assert.equal(error.input_index, 147);
        assert.equal(error.content_index, 0);
        assert.equal(error.max_length, 10_485_760);
        assert.equal(error.actual_length, 12_445_612);
        return true;
      }
    );
  } finally {
    adapter.close();
  }
});

test("runaway structured output is interrupted before it reaches the Responses text limit", async () => {
  const client = new RunawayOutputClient();
  const adapter = createCodexAppServerAdapter({
    clientFactory: () => client,
    agentOutputMaxChars: 128,
    agentOutputMaxTrailingWhitespaceChars: 32
  });
  try {
    await assert.rejects(
      collect(adapter.runTurn({
        projectRoot: "/workspace/project",
        prompt: "produce structured output",
        options: { resultKind: "agent-loop-result", threadKey: "agent-loop:TASK-1" }
      })),
      (error) => {
        assert.equal(error.code, "codex_agent_output_limit_exceeded");
        assert.equal(error.reason, "trailing_whitespace_limit");
        assert.equal(error.history_repair_required, true);
        return true;
      }
    );
    assert.equal(client.requests.filter(({ method }) => method === "turn/interrupt").length, 1);
  } finally {
    adapter.close();
  }
});

test("persisted unhealthy output is reverted on the same thread before retry starts", async () => {
  const client = new UnhealthyHistoryClient();
  const adapter = createCodexAppServerAdapter({
    clientFactory: () => client,
    historyTextMaxChars: 1024,
    agentOutputMaxTrailingWhitespaceChars: 32
  });
  try {
    const events = await collect(adapter.runTurn({
      projectRoot: "/workspace/project",
      prompt: "retry after repair",
      options: {
        resultKind: "agent-loop-result",
        threadKey: "agent-loop:TASK-1",
        threadId: "THREAD-PERSISTED"
      }
    }));
    const methods = client.requests.map(({ method }) => method);
    assert.ok(methods.indexOf("thread/resume") < methods.indexOf("thread/read"));
    assert.ok(methods.indexOf("thread/revert") < methods.indexOf("turn/start"));
    assert.equal(client.requests.find(({ method }) => method === "thread/revert").params.beforeTurnId, "TURN-BAD");
    assert.equal(client.requests.find(({ method }) => method === "turn/start").params.threadId, "THREAD-PERSISTED");
    assert.equal(events.some(({ type }) => type === "codex.thread.history.repaired"), true);
    assert.deepEqual(client.turns.map(({ id }) => id), ["TURN-GOOD"]);
  } finally {
    adapter.close();
  }
});

test("retryable app-server errors retain retry metadata and allow a Chat turn to complete", async () => {
  const client = new RetryableErrorClient();
  const adapter = createCodexAppServerAdapter({ clientFactory: () => client });
  const events = await collect(adapter.runTurn({
    projectRoot: "/workspace/project",
    prompt: "recover",
    options: { resultKind: "chat", threadKey: "chat:SESSION-1" }
  }));
  adapter.close();

  const retryableError = events.find(({ type }) => type === "codex.error");
  const completion = events.find(({ type }) => type === "codex.chat.completed");
  assert.equal(retryableError.params.willRetry, true);
  assert.equal(retryableError.params.error.message, "temporary outage");
  assert.equal(completion.text, "recovered answer");
  assert.equal(completion.error, "");
});

test("operator control waits for turn/started after turn/start returns", async () => {
  const state = {
    threadId: "THREAD-1",
    turnId: "TURN-1",
    turnStarted: false,
    completed: false
  };
  const waiting = waitForActiveTurn(state, { timeoutMs: 500, pollIntervalMs: 1 });
  setTimeout(() => {
    state.turnStarted = true;
  }, 5);
  await waiting;
});

test("operator control does not wait past a completed turn", async () => {
  await assert.rejects(
    waitForActiveTurn({ turnStarted: false, completed: true }, { timeoutMs: 10, pollIntervalMs: 1 }),
    /already completed/
  );
});

async function collect(iterable) {
  const events = [];
  for await (const event of iterable) events.push(event);
  return events;
}

class FakeClient {
  constructor() {
    this.requests = [];
    this.notificationHandlers = [];
    this.requestHandlers = [];
    this.closeHandlers = [];
    this.closeCount = 0;
    this.threadCount = 0;
    this.turnCount = 0;
  }

  onNotification(handler) { this.notificationHandlers.push(handler); }
  onRequest(handler) { this.requestHandlers.push(handler); }
  onClose(handler) { this.closeHandlers.push(handler); }
  notify() {}

  async request(method, params) {
    this.requests.push({ method, params });
    if (method === "initialize") return { server: "fake" };
    if (method === "thread/start") return { thread: { id: `THREAD-${++this.threadCount}` } };
    if (method === "thread/resume") return { thread: { id: params.threadId } };
    if (method === "thread/read") return { thread: { id: params.threadId, turns: [] } };
    if (method === "thread/compact/start") {
      const turn = { id: `COMPACT-${++this.turnCount}` };
      queueMicrotask(() => this.emit("turn/completed", { threadId: params.threadId, turn }));
      return { turn };
    }
    if (method === "turn/start") {
      const turn = { id: `TURN-${++this.turnCount}` };
      queueMicrotask(() => {
        this.emit("turn/started", { threadId: params.threadId, turn });
        this.emit("item/completed", { item: { type: "agentMessage", text: JSON.stringify({ schema_version: "arckit-agent-loop-result/v2", action: "handoff", summary: "Fixture complete", case_control: null, case_command: null, changed_files: [], artifact_impacts: [], risks: [], unknowns: [], task_progress: { advanced: false, reason: "Fixture", evidence: [], remaining: [] }, handoff: { next_responsibility: "none", reason: "Fixture complete", next_prompt: "", human_decision_required: false } }) } });
        this.emit("turn/completed", { threadId: params.threadId, turn });
      });
      return { turn };
    }
    throw new Error(`Unexpected request: ${method}`);
  }

  emit(method, params) {
    for (const handler of this.notificationHandlers) handler({ method, params });
  }

  close() {
    this.closeCount += 1;
  }
}

class DuplicateCommandClient extends FakeClient {
  constructor() {
    super();
    this.commandDecisions = [];
  }

  async request(method, params) {
    if (method !== "turn/start") return super.request(method, params);
    this.requests.push({ method, params });
    const turn = { id: `TURN-${++this.turnCount}` };
    queueMicrotask(async () => {
      this.emit("turn/started", { threadId: params.threadId, turn });
      const approve = this.requestHandlers[0];
      const base = {
        threadId: params.threadId,
        turnId: turn.id,
        command: "cmake --build build --target tests -j4",
        cwd: "/workspace/project",
        startedAtMs: 100
      };
      this.commandDecisions.push(await approve({ method: "item/commandExecution/requestApproval", params: { ...base, itemId: "CMD-1" } }));
      this.commandDecisions.push(await approve({ method: "item/commandExecution/requestApproval", params: { ...base, command: "cmake --build build --target tests -j2", itemId: "CMD-2", startedAtMs: 200 } }));
      this.emit("item/completed", { item: { id: "CMD-1", type: "commandExecution", command: base.command } });
      this.commandDecisions.push(await approve({ method: "item/commandExecution/requestApproval", params: { ...base, command: "cmake --build build --target tests -j2", itemId: "CMD-3", startedAtMs: 300 } }));
      this.emit("item/completed", { item: { id: "CMD-3", type: "commandExecution", command: base.command } });
      this.emit("item/completed", { item: { type: "agentMessage", text: JSON.stringify({ schema_version: "arckit-agent-loop-result/v2", action: "handoff", summary: "Fixture complete", case_control: null, case_command: null, changed_files: [], artifact_impacts: [], risks: [], unknowns: [], task_progress: { advanced: false, reason: "Fixture", evidence: [], remaining: [] }, handoff: { next_responsibility: "none", reason: "Fixture complete", next_prompt: "", human_decision_required: false } }) } });
      this.emit("turn/completed", { threadId: params.threadId, turn });
    });
    return { turn };
  }
}

class PermissionClient extends FakeClient {
  permissionDecision = null;

  async request(method, params) {
    if (method !== "turn/start") return super.request(method, params);
    this.requests.push({ method, params });
    const turn = { id: `TURN-${++this.turnCount}` };
    queueMicrotask(async () => {
      this.emit("turn/started", { threadId: params.threadId, turn });
      this.permissionDecision = await this.requestHandlers[0]({
        method: "item/permissions/requestApproval",
        params: {
          threadId: params.threadId,
          turnId: turn.id,
          itemId: "PERMISSION-1",
          cwd: "/workspace/project",
          startedAtMs: 100,
          permissions: {
            fileSystem: { entries: [] },
            network: { enabled: true }
          }
        }
      });
      this.emit("item/completed", { item: { type: "agentMessage", text: JSON.stringify({ schema_version: "arckit-agent-loop-result/v2", action: "handoff", summary: "Fixture complete", case_control: null, case_command: null, changed_files: [], artifact_impacts: [], risks: [], unknowns: [], task_progress: { advanced: false, reason: "Fixture", evidence: [], remaining: [] }, handoff: { next_responsibility: "none", reason: "Fixture complete", next_prompt: "", human_decision_required: false } }) } });
      this.emit("turn/completed", { threadId: params.threadId, turn });
    });
    return { turn };
  }
}

class InterruptClient extends FakeClient {
  constructor() {
    super();
    this.turnStarted = new Promise((resolve) => { this.resolveTurnStarted = resolve; });
  }

  async request(method, params) {
    if (method === "turn/interrupt") {
      this.requests.push({ method, params });
      queueMicrotask(() => this.emit("turn/completed", {
        threadId: params.threadId,
        turn: { id: params.turnId, status: "interrupted" }
      }));
      return {};
    }
    if (method !== "turn/start") return super.request(method, params);
    this.requests.push({ method, params });
    const turn = { id: `TURN-${++this.turnCount}` };
    queueMicrotask(() => {
      this.emit("turn/started", { threadId: params.threadId, turn });
      this.resolveTurnStarted();
    });
    return { turn };
  }
}

class TerminalErrorClient extends FakeClient {
  async request(method, params) {
    if (method !== "turn/start") return super.request(method, params);
    this.requests.push({ method, params });
    const turn = { id: `TURN-${++this.turnCount}` };
    queueMicrotask(() => {
      this.emit("turn/started", { threadId: params.threadId, turn });
      this.emit("error", {
        willRetry: false,
        error: {
          message: JSON.stringify({
            error: {
              code: "invalid_json_schema",
              message: "Invalid schema: additionalProperties must be false."
            }
          })
        }
      });
      this.emit("turn/completed", { threadId: params.threadId, turn });
    });
    return { turn };
  }
}

class RetryableErrorClient extends FakeClient {
  async request(method, params) {
    if (method !== "turn/start") return super.request(method, params);
    this.requests.push({ method, params });
    const turn = { id: `TURN-${++this.turnCount}` };
    queueMicrotask(() => {
      this.emit("turn/started", { threadId: params.threadId, turn });
      this.emit("error", { willRetry: true, error: { message: "temporary outage" } });
      this.emit("item/agentMessage/delta", { itemId: "ITEM-RECOVERED", delta: "recovered answer" });
      this.emit("item/completed", { item: { id: "ITEM-RECOVERED", type: "agentMessage", text: "recovered answer" } });
      this.emit("turn/completed", { threadId: params.threadId, turn: { ...turn, status: "completed" } });
    });
    return { turn };
  }
}

class OversizedHistoryErrorClient extends FakeClient {
  async request(method, params) {
    if (method !== "turn/start") return super.request(method, params);
    this.requests.push({ method, params });
    const turn = { id: `TURN-${++this.turnCount}` };
    queueMicrotask(() => {
      this.emit("turn/started", { threadId: params.threadId, turn });
      this.emit("error", {
        willRetry: false,
        error: {
          message: "Invalid response.create payload: Invalid 'input[147].content[0].text': string too long. Expected a string with maximum length 10485760, but got a string with length 12445612 instead."
        }
      });
      this.emit("turn/completed", { threadId: params.threadId, turn });
    });
    return { turn };
  }
}

class RunawayOutputClient extends FakeClient {
  async request(method, params) {
    if (method === "turn/interrupt") {
      this.requests.push({ method, params });
      queueMicrotask(() => this.emit("turn/completed", {
        threadId: params.threadId,
        turn: { id: params.turnId, status: "interrupted" }
      }));
      return {};
    }
    if (method !== "turn/start") return super.request(method, params);
    this.requests.push({ method, params });
    const turn = { id: `TURN-${++this.turnCount}` };
    queueMicrotask(() => {
      this.emit("turn/started", { threadId: params.threadId, turn });
      this.emit("item/agentMessage/delta", { itemId: "RUNAWAY", delta: '{"schema_version":"arckit-agent-loop-result/v2"' });
      this.emit("item/agentMessage/delta", { itemId: "RUNAWAY", delta: " ".repeat(33) });
    });
    return { turn };
  }
}

class UnhealthyHistoryClient extends FakeClient {
  constructor() {
    super();
    this.turns = [
      { id: "TURN-GOOD", status: "completed", items: [{ type: "agentMessage", text: "healthy" }] },
      { id: "TURN-BAD", status: "failed", items: [{ type: "agentMessage", text: `{"partial":true}${" ".repeat(33)}` }] },
      { id: "TURN-RETRY", status: "failed", items: [] }
    ];
  }

  async request(method, params) {
    if (method === "thread/read") {
      this.requests.push({ method, params });
      return { thread: { id: params.threadId, turns: structuredClone(this.turns) } };
    }
    if (method === "thread/revert") {
      this.requests.push({ method, params });
      const index = this.turns.findIndex(({ id }) => id === params.beforeTurnId);
      this.turns = index < 0 ? this.turns : this.turns.slice(0, index);
      return { thread: { id: params.threadId, turns: structuredClone(this.turns) } };
    }
    return super.request(method, params);
  }
}

test('scene dynamic tools use app-server request responses and reject foreign thread calls', async () => {
  class ToolClient extends FakeClient {
    results=[];
    async request(method,params) {
      if(method!=='turn/start')return super.request(method,params);
      this.requests.push({method,params});const turn={id:'TURN-DYNAMIC'};
      queueMicrotask(async()=>{
        this.emit('turn/started',{threadId:params.threadId,turn});
        for(const threadId of ['OTHER-THREAD',params.threadId]) {
          this.results.push(await this.requestHandlers[0]({id:'CALL-'+threadId,method:'item/tool/call',params:{threadId,turnId:turn.id,callId:'CALL',tool:'product_context',arguments:{}}}));
        }
        this.emit('turn/completed',{threadId:params.threadId,turn});
      });return {turn};
    }
  }
  const client=new ToolClient();let calls=0;
  const adapter=createCodexAppServerAdapter({clientFactory:()=>client});
  const tools=[{type:'function',name:'product_context',description:'Current record',inputSchema:{type:'object',properties:{},additionalProperties:false}}];
  const skills=[{type:'skill',name:'arckit-product-assets',path:'/trusted/SKILL.md'}];
  await collect(adapter.runTurn({projectRoot:'/workspace/idea',prompt:'read current idea',options:{resultKind:'chat',dynamicTools:tools,skillInputs:skills,dynamicToolProvider:async()=>{calls++;return {revision:3};}}}));adapter.close();
  assert.deepEqual(client.requests.find(r=>r.method==='thread/start').params.dynamicTools,tools);
  assert.deepEqual(client.requests.find(r=>r.method==='turn/start').params.input[1],skills[0]);
  assert.equal(calls,1);assert.equal(client.results[0].success,false);assert.deepEqual(client.results[1],{success:true,contentItems:[{type:'inputText',text:'{"revision":3}'}]});
});

test('scene image material is returned as native image content rather than JSON text',async()=>{
 class ImageClient extends FakeClient {
  result;
  async request(method,params){
   if(method!=='turn/start')return super.request(method,params);
   const turn={id:'IMAGE-TURN'};queueMicrotask(async()=>{this.emit('turn/started',{threadId:params.threadId,turn});this.result=await this.requestHandlers[0]({id:'IMAGE-CALL',method:'item/tool/call',params:{threadId:params.threadId,turnId:turn.id,callId:'IMAGE-CALL',tool:'product_materials',arguments:{path:'screen.png'}}});this.emit('turn/completed',{threadId:params.threadId,turn});});return {turn};
  }
 }
 const client=new ImageClient(),adapter=createCodexAppServerAdapter({clientFactory:()=>client});
 const contentItems=[{type:'inputText',text:'screen.png'},{type:'inputImage',imageUrl:'data:image/png;base64,aGVsbG8='}];
 await collect(adapter.runTurn({projectRoot:'/idea',prompt:'read image',options:{resultKind:'chat',dynamicTools:[{type:'function',name:'product_materials',description:'Read material',inputSchema:{type:'object'}}],dynamicToolProvider:async()=>({contentItems})}}));adapter.close();assert.deepEqual(client.result,{success:true,contentItems});
});

test('scene read-only sandbox is applied on every native turn including resumed threads; ordinary conversations retain their default',async()=>{
 const client=new FakeClient(),adapter=createCodexAppServerAdapter({clientFactory:()=>client});
 const policy={type:'readOnly',networkAccess:false};
 await collect(adapter.runTurn({projectRoot:'/workspace/idea',prompt:'Investigate tools',options:{threadId:'EXISTING-IDEA',resultKind:'chat',sandboxPolicy:policy}}));
 await collect(adapter.runTurn({projectRoot:'/workspace/idea',prompt:'Continue investigation',options:{threadId:'EXISTING-IDEA',resultKind:'chat',sandboxPolicy:policy}}));
 adapter.close();assert.equal(client.requests.filter(r=>r.method==='thread/start').length,0);
 assert.ok(client.requests.filter(r=>r.method==='turn/start').every(r=>r.params.threadId==='EXISTING-IDEA'&&r.params.sandboxPolicy.type==='readOnly'&&!r.params.sandboxPolicy.networkAccess));
 const ordinary=new FakeClient(),other=createCodexAppServerAdapter({clientFactory:()=>ordinary});await collect(other.runTurn({projectRoot:'/workspace/chat',prompt:'Hello',options:{resultKind:'chat'}}));other.close();assert.equal(ordinary.requests.find(r=>r.method==='turn/start').params.sandboxPolicy,undefined);
});


test('Automation keeps entry skills discoverable without invoking them during same-thread Git delivery', async () => {
  const skills = await Promise.all(['using-arckit', 'arckit-development-ledger'].map(async name => ({
    ...await readSkill(fileURLToPath(new URL(`../../../entry/skills/${name}`, import.meta.url))),
    id: `builtin:${name}`, source: 'builtin'
  })));
  const body = { schema_version: 'arcorbit-scene-skill-binding/v1', scene: 'automation', skills,
    managedNames: skills.map(skill => skill.name), disabledPaths: [] };
  const client = new FakeClient(), request = client.request.bind(client);
  client.request = async (method, params) => {
    if (method === 'skills/extraRoots/set' || method === 'skills/list') {
      client.requests.push({ method, params });
      return method === 'skills/list' ? { data: [{ cwd: '/workspace/project', skills: skills.map(skill => ({
        name: skill.name, path: skill.skillPath, enabled: true
      })) }] } : {};
    }
    return request(method, params);
  };
  const adapter = createCodexAppServerAdapter({ clientFactory: () => client });
  const options = { threadKey: 'agent-loop:TASK-1', sceneSkillBinding: { ...body, fingerprint: digest(JSON.stringify(body)) } };
  try {
    await collect(adapter.runTurn({ projectRoot: '/workspace/project', prompt: '$using-arckit\n{}',
      options: { ...options, resultKind: 'agent-loop-result' } }));
    await collect(adapter.runTurn({ projectRoot: '/workspace/project', prompt: 'Commit the accepted task work.',
      options: { ...options, resultKind: 'task-closeout-result' } }));
    const turns = client.requests.filter(item => item.method === 'turn/start');
    assert.equal(turns.length, 2);
    assert.equal(turns[0].params.threadId, turns[1].params.threadId);
    assert.deepEqual(turns[0].params.input, [{ type: 'text', text: '$using-arckit\n{}' }]);
    assert.deepEqual(turns[1].params.input, [{ type: 'text', text: 'Commit the accepted task work.' }]);
    assert.deepEqual(client.requests.find(item => item.method === 'skills/extraRoots/set').params.extraRoots, skills.map(skill => skill.path));
    assert.ok(client.requests.find(item => item.method === 'thread/start').params.config['skills.config'].every(skill => skill.enabled));
  } finally { adapter.close(); }
});


test('interrupted Automation output is terminal, never a fabricated retry', async () => {
  const client = new InterruptClient();
  const adapter = createCodexAppServerAdapter({ clientFactory: () => client });
  const run = collect(adapter.runTurn({ projectRoot: '/workspace/project', prompt: 'work', options: { resultKind: 'agent-loop-result' } }));
  const rejected = assert.rejects(run, error => error.code === 'ARCORBIT_EXECUTION_STOPPED');
  await client.turnStarted;
  await adapter.interrupt();
  await rejected;
  adapter.close();
});

test('malformed Automation output reports a transport error without Agent continuation', async () => {
  const client = new FakeClient();
  const emit = client.emit.bind(client);
  client.emit = (method, params) => emit(method, params.item?.type === 'agentMessage' ? { ...params, item: { ...params.item, text: 'not JSON' } } : params);
  const adapter = createCodexAppServerAdapter({ clientFactory: () => client });
  try {
    await assert.rejects(collect(adapter.runTurn({ projectRoot: '/workspace/project', prompt: 'work', options: { resultKind: 'agent-loop-result' } })), error => error.code === 'INVALID_AGENT_RESULT');
  } finally { adapter.close(); }
});

for (const threadId of ['', 'THREAD-PERSISTED']) {
 test(`explicit YOLO applies to ${threadId ? 'resume' : 'start'} and disabling restores the same thread`, async () => {
  const client = new FakeClient();
  const adapter = createCodexAppServerAdapter({ clientFactory: () => client });
  const options = { threadKey: 'yolo', threadId, resultKind: 'agent-loop-result' };
  try {
   await collect(adapter.runTurn({ projectRoot: '/workspace/project', prompt: 'enabled', options: { ...options, yoloMode: true, approvalPolicy: 'on-request', sandboxPolicy: { type: 'readOnly', networkAccess: false } } }));
   const thread = client.requests.find(x => x.method === (threadId ? 'thread/resume' : 'thread/start'));
   assert.equal(thread.params.approvalPolicy, 'never');
   assert.equal(thread.params.sandbox, 'danger-full-access');
   await collect(adapter.runTurn({ projectRoot: '/workspace/project', prompt: 'disabled', options: { ...options, yoloMode: false } }));
   await collect(adapter.runTurn({ projectRoot: '/workspace/project', prompt: 'read only', options: { ...options, yoloMode: false, sandboxPolicy: { type: 'readOnly', networkAccess: false } } }));
   const turns = client.requests.filter(x => x.method === 'turn/start').map(x => x.params);
   assert.deepEqual(turns[0].sandboxPolicy, { type: 'dangerFullAccess' });
   assert.equal(turns[1].approvalPolicy, 'on-request');
   assert.equal(turns[1].sandboxPolicy.type, 'workspaceWrite');
   assert.equal(turns[1].sandboxPolicy.networkAccess, false);
   assert.deepEqual(turns[1].sandboxPolicy.writableRoots, ['/workspace/project']);
   assert.deepEqual(turns[2].sandboxPolicy, { type: 'readOnly', networkAccess: false });
   assert.equal(new Set(turns.map(x => x.threadId)).size, 1);
  } finally { adapter.close(); }
 });
}

test('resuming a previously privileged thread with YOLO off sets a bounded sandbox before the turn', async () => {
 const client = new FakeClient();
 const adapter = createCodexAppServerAdapter({ clientFactory: () => client });
 try {
  await collect(adapter.runTurn({ projectRoot: '/workspace/project', prompt: 'ordinary', options: { threadId: 'THREAD-PERSISTED', yoloMode: false, resultKind: 'agent-loop-result' } }));
  const params = client.requests.find(x => x.method === 'thread/resume').params;
  assert.equal(params.approvalPolicy, 'on-request');
  assert.equal(params.sandbox, 'workspace-write');
 } finally { adapter.close(); }
});

test('restored work-item thread receives MCP configuration without replacing its identity',async()=>{
 const client=new FakeClient(),adapter=createCodexAppServerAdapter({clientFactory:()=>client});
 const config={'mcp_servers.arcorbit_workbench':{url:'http://127.0.0.1:4567/mcp',bearer_token_env_var:'ARCORBIT_WORKBENCH_TOKEN'}};
 try {await collect(adapter.runTurn({projectRoot:'/workspace/project',prompt:'continue',options:{resultKind:'chat',threadId:'EXISTING',threadConfig:config}}));
 assert.deepEqual(client.requests.find(x=>x.method==='thread/resume').params.config,config);assert.equal(client.requests.filter(x=>x.method==='thread/start').length,0);assert.equal(client.requests.find(x=>x.method==='turn/start').params.threadId,'EXISTING');}finally{adapter.close();}
});

test('parent-port supplements return durable-routing receipts and reject an obsolete turn', async () => {
  const { EventEmitter } = await import('node:events');
  const previousPort=process.parentPort, previousError=console.error, port=new EventEmitter(), receipts=[];
  process.parentPort=port;
  console.error=(line,...rest)=>{try{const event=JSON.parse(line).event;if(event?.type==='runtime.operator.delivery'){receipts.push(event);return;}}catch{}previousError(line,...rest);};
  const client=new FakeClient(), request=client.request.bind(client), adapter=createCodexAppServerAdapter({clientFactory:()=>client});
  client.request=async(method,params)=>{
    if(method==='turn/start'){client.requests.push({method,params});return {turn:{id:'ACTIVE'}};}
    if(method==='turn/steer'){client.requests.push({method,params});return {};}
    return request(method,params);
  };
  let running;
  try {
    running=collect(adapter.runTurn({projectRoot:'/workspace/project',prompt:'run',options:{resultKind:'chat',superviseParentPort:true}}));
    for(let i=0;i<100&&!client.requests.some(r=>r.method==='turn/start');i++)await new Promise(r=>setTimeout(r,5));
    await new Promise(r=>setTimeout(r,5));
    client.emit('turn/started',{threadId:'THREAD-1',turn:{id:'ACTIVE'}});
    const send=(id,turn)=>port.emit('message',{data:{schema_version:'arcorbit-runtime-control/v1',type:'steer',request_id:id,expected_turn_id:turn,message:'supplement'}});
    send('old','PREVIOUS');send('current','ACTIVE');
    for(let i=0;i<100&&receipts.length<2;i++)await new Promise(r=>setTimeout(r,5));
    assert.deepEqual(receipts.map(r=>[r.request_id,r.status]),[['old','queued'],['current','delivered']]);
    const sent=client.requests.filter(r=>r.method==='turn/steer');assert.equal(sent.length,1);assert.equal(sent[0].params.expectedTurnId,'ACTIVE');
    client.emit('turn/completed',{threadId:'THREAD-1',turn:{id:'ACTIVE',status:'completed'}});await running;
    send('between','ACTIVE');assert.equal(receipts.at(-1).status,'queued');
  } finally {await adapter.close();if(running)await running.catch(()=>{});process.parentPort=previousPort;console.error=previousError;}
});

test('process environment is resolved at client creation, not on every turn', async () => {
  let calls = 0, observed;
  const client = new FakeClient();
  const adapter = createCodexAppServerAdapter({ clientFactory: ({ options }) => { observed = options.env; return client; } });
  const options = { resultKind: 'agent-loop-result', resolveProcessEnvironment: async () => { calls++; return { HTTPS_PROXY: 'http://agent:7890' }; } };
  try {
    await collect(adapter.runTurn({ projectRoot: '/workspace/project', prompt: 'one', options }));
    await collect(adapter.runTurn({ projectRoot: '/workspace/project', prompt: 'two', options }));
    assert.equal(calls, 1);
    assert.equal(observed.HTTPS_PROXY, 'http://agent:7890');
  } finally { adapter.close(); }
});
