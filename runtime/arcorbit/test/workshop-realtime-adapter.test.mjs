import assert from "node:assert/strict";
import test from "node:test";
import { EventEmitter } from "node:events";
import { createWorkshopRealtimeAdapter } from "../src/workshop-realtime-adapter.mjs";

class FakeWebSocket extends EventEmitter {
  static instances = [];
  constructor(url, protocols, options) {
    super();
    this.url = url;
    this.protocols = protocols;
    this.options = options;
    this.closed = false;
    FakeWebSocket.instances.push(this);
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    this.emit("close");
  }
  message(payload) { this.emit("message", JSON.stringify(payload)); }
}

test("realtime adapter replays a persisted cursor before accepting buffered live events", async () => {
  FakeWebSocket.instances = [];
  const invalidations = [];
  const batches = [];
  const states = new Map([["12", { cursor: 40 }]]);
  const adapter = createWorkshopRealtimeAdapter({
    WebSocketImpl: FakeWebSocket,
    taskSource: {
      async realtimeConnection() { return { url: "wss://workshop.test/ws", protocols: ["workshop-ws"], headers: {} }; },
      async listProjectEvents(_projectId, { afterId }) {
        assert.equal(afterId, 40);
        return { events: [{ id: 41, event: "consultation.changed" }], next_after_id: 41, latest_event_id: 41, has_more: false };
      }
    },
    readProjectState: async (projectId) => states.get(String(projectId)),
    writeProjectState: async (projectId, update) => states.set(String(projectId), { ...(states.get(String(projectId)) || {}), ...update }),
    onInvalidate: async (projectId, details) => invalidations.push({ projectId: String(projectId), ...details }),
    onEvents: async (_stream, events) => batches.push(events.map(event => event.id)),
    setTimer(callback) { callback(); return 1; },
    clearTimer() {}
  });

  await adapter.updateProjects(["12"]);
  await new Promise((resolve) => setImmediate(resolve));
  const socket = FakeWebSocket.instances[0];
  socket.emit("open");
  socket.message({ schema_version: 1, event: "system.connected", project_id: 12, data: { latest_event_id: 41 } });
  socket.message({ id: 42, event: "task.created", project_id: 12, occurred_at: "2026-08-22T00:00:00.000Z" });
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));

  assert.deepEqual(invalidations.map((item) => item.reason), ["replay", "event"]);
  assert.deepEqual(invalidations.map((item) => item.event_types), [["consultation.changed"], ["task.created"]]);
  assert.deepEqual(batches, [[41], [42]]);
  assert.equal(states.get("12").cursor, 42);
  assert.equal(states.get("12").state, "connected");
  assert.equal(states.get("12").last_event_at, "2026-08-22T00:00:00.000Z");
  assert.ok(states.get("12").last_refreshed_at);
  adapter.stop();
});

test("realtime adapter converts an expired cursor into a current-state refresh", async () => {
  FakeWebSocket.instances = [];
  const invalidations = [];
  const states = new Map([["9", { cursor: 3 }]]);
  const adapter = createWorkshopRealtimeAdapter({
    WebSocketImpl: FakeWebSocket,
    taskSource: {
      async realtimeConnection() { return { url: "wss://workshop.test/ws", protocols: [], headers: {} }; },
      async listProjectEvents() { throw Object.assign(new Error("expired"), { code: "cursor_expired" }); }
    },
    readProjectState: async () => states.get("9"),
    writeProjectState: async (_projectId, update) => states.set("9", { ...states.get("9"), ...update }),
    onInvalidate: async (_projectId, details) => invalidations.push(details)
  });
  await adapter.updateProjects(["9"]);
  await new Promise((resolve) => setImmediate(resolve));
  const socket = FakeWebSocket.instances[0];
  socket.emit("open");
  socket.message({ schema_version: 1, event: "system.connected", project_id: 9, data: { latest_event_id: 88 } });
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(invalidations[0].reason, "cursor_expired");
  assert.equal(states.get("9").cursor, 88);
  adapter.stop();
});

test("realtime adapter resets a persisted cursor ahead of the server baseline", async () => {
  FakeWebSocket.instances = [];
  const invalidations = [];
  const states = new Map([["9", { cursor: 99 }]]);
  let replayCalls = 0;
  const adapter = createWorkshopRealtimeAdapter({
    WebSocketImpl: FakeWebSocket,
    taskSource: {
      async realtimeConnection() { return { url: "wss://workshop.test/ws", protocols: [], headers: {} }; },
      async listProjectEvents() { replayCalls += 1; return { events: [], next_after_id: 88, has_more: false }; }
    },
    readProjectState: async () => states.get("9"),
    writeProjectState: async (_projectId, update) => states.set("9", { ...states.get("9"), ...update }),
    onInvalidate: async (_projectId, details) => invalidations.push(details)
  });
  await adapter.updateProjects(["9"]);
  await new Promise((resolve) => setImmediate(resolve));
  const socket = FakeWebSocket.instances[0];
  socket.emit("open");
  socket.message({ schema_version: 1, event: "system.connected", project_id: 9, data: { latest_event_id: 88 } });
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(invalidations[0].reason, "cursor_ahead");
  assert.equal(states.get("9").cursor, 88);
  assert.equal(replayCalls, 0);
  adapter.stop();
});

test("realtime adapter reconnects before the websocket credential expires", async () => {
  FakeWebSocket.instances = [];
  const timers = [];
  let connectionCalls = 0;
  const adapter = createWorkshopRealtimeAdapter({
    WebSocketImpl: FakeWebSocket,
    taskSource: {
      async realtimeConnection() {
        connectionCalls += 1;
        return { url: "wss://workshop.test/ws", protocols: [], headers: {}, accessTokenExpiresAt: 120_000 };
      },
      async listProjectEvents() { return { events: [], next_after_id: 0, has_more: false }; }
    },
    nowMs: () => 0,
    readProjectState: async () => ({}),
    writeProjectState: async () => {},
    onInvalidate: async () => {},
    setTimer(callback, delay) {
      const timer = { callback, delay, cleared: false };
      timers.push(timer);
      return timer;
    },
    clearTimer(timer) { timer.cleared = true; }
  });

  await adapter.updateProjects(["12"]);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(connectionCalls, 1);
  const credentialTimer = timers.find((timer) => timer.delay === 60_000);
  assert.ok(credentialTimer);

  credentialTimer.callback();
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(connectionCalls, 2);
  assert.equal(FakeWebSocket.instances.length, 2);
  adapter.stop();
});

test("realtime adapter treats an old Workshop handshake as legacy and refreshes id-less events without touching the cursor", async () => {
  FakeWebSocket.instances = [];
  const invalidations = [];
  const writes = [];
  let cursorReads = 0;
  let replayCalls = 0;
  const adapter = createWorkshopRealtimeAdapter({
    WebSocketImpl: FakeWebSocket,
    taskSource: {
      async realtimeConnection() { return { url: "wss://old-workshop.test/ws", protocols: ["workshop-ws"], headers: {} }; },
      async listProjectEvents() { replayCalls += 1; throw new Error("legacy service has no replay route"); }
    },
    readProjectState: async () => { cursorReads += 1; return { cursor: 77 }; },
    writeProjectState: async (_projectId, update) => writes.push(update),
    onInvalidate: async (_projectId, details) => invalidations.push(details)
  });

  await adapter.updateProjects(["12"]);
  await new Promise((resolve) => setImmediate(resolve));
  const socket = FakeWebSocket.instances[0];
  socket.emit("open");
  socket.message({ event: "system.connected", project_id: 12, data: { message: "connected" } });
  await new Promise((resolve) => setImmediate(resolve));
  socket.message({ event: "task.updated", project_id: 12, occurred_at: "2026-08-22T00:00:00.000Z" });
  await new Promise((resolve) => setTimeout(resolve, 350));

  adapter.reconnectAll();
  await new Promise((resolve) => setImmediate(resolve));
  const reconnected = FakeWebSocket.instances[1];
  reconnected.emit("open");
  reconnected.message({ event: "system.connected", project_id: 12, data: { message: "connected again" } });
  await new Promise((resolve) => setImmediate(resolve));

  assert.deepEqual(invalidations.map((item) => item.reason), ["legacy_snapshot", "event", "legacy_snapshot"]);
  assert.equal(cursorReads, 0);
  assert.equal(replayCalls, 0);
  assert.equal(writes.some((update) => Object.hasOwn(update, "cursor")), false);
  assert.equal(writes.at(-1).mode, "legacy");
  assert.equal(writes.at(-1).state, "connected");
  assert.equal(adapter.isDegraded(), false);
  adapter.stop();
});

test("realtime adapter dispatches customer feedback messages without disrupting invalidation", async () => {
  FakeWebSocket.instances = [];
  const invalidations = [];
  const feedbackEvents = [];
  const states = new Map([["12", { cursor: 40 }]]);
  const adapter = createWorkshopRealtimeAdapter({
    WebSocketImpl: FakeWebSocket,
    taskSource: {
      async realtimeConnection() { return { url: "wss://workshop.test/ws", protocols: [], headers: {} }; },
      async listProjectEvents(_projectId, { afterId }) {
        return { events: [
          { id: 41, event: "feedback.message.created", occurred_at: "2026-09-18T00:00:01.000Z", data: { feedback_id: 5, project_id: 12, sender_type: "customer", content: "进展如何？" } }
        ], next_after_id: 41, latest_event_id: 41, has_more: false };
      }
    },
    readProjectState: async (projectId) => states.get(String(projectId)),
    writeProjectState: async (projectId, update) => states.set(String(projectId), { ...(states.get(String(projectId)) || {}), ...update }),
    onInvalidate: async (projectId, details) => invalidations.push(details),
    onFeedbackEvent: async (projectId, event) => feedbackEvents.push({ projectId: String(projectId), event })
  });

  await adapter.updateProjects(["12"]);
  await new Promise((resolve) => setImmediate(resolve));
  const socket = FakeWebSocket.instances[0];
  socket.emit("open");
  socket.message({ schema_version: 1, event: "system.connected", project_id: 12, data: { latest_event_id: 41 } });
  socket.message({ id: 42, event: "feedback.message.created", occurred_at: "2026-09-18T00:00:02.000Z", data: { feedback_id: 5, project_id: 12, sender_type: "customer", content: "追加追问" } });
  socket.message({ id: 43, event: "task.updated", occurred_at: "2026-09-18T00:00:03.000Z" });
  await new Promise((resolve) => setTimeout(resolve, 400));

  assert.equal(feedbackEvents.length, 2);
  assert.equal(feedbackEvents[0].projectId, "12");
  assert.equal(feedbackEvents[0].event.data.feedback_id, 5);
  assert.equal(feedbackEvents[0].event.id, 41);
  assert.equal(feedbackEvents[1].event.id, 42);
  assert.equal(feedbackEvents[1].event.data.content, "追加追问");
  assert.ok(feedbackEvents.every((item) => item.event.event === "feedback.message.created"));
  assert.equal(states.get("12").cursor, 43);
  assert.equal(states.get("12").state, "connected");
  adapter.stop();
});

test("realtime adapter keeps the connection alive when feedback dispatch rejects", async () => {
  FakeWebSocket.instances = [];
  const invalidations = [];
  const states = new Map();
  const adapter = createWorkshopRealtimeAdapter({
    WebSocketImpl: FakeWebSocket,
    taskSource: {
      async realtimeConnection() { return { url: "wss://workshop.test/ws", protocols: [], headers: {} }; },
      async listProjectEvents() { return { events: [], next_after_id: 0, has_more: false }; }
    },
    readProjectState: async (projectId) => states.get(String(projectId)),
    writeProjectState: async (projectId, update) => states.set(String(projectId), { ...(states.get(String(projectId)) || {}), ...update }),
    onInvalidate: async (projectId, details) => invalidations.push(details),
    onFeedbackEvent: async () => { throw new Error("steer unavailable"); }
  });

  await adapter.updateProjects(["12"]);
  await new Promise((resolve) => setImmediate(resolve));
  const socket = FakeWebSocket.instances[0];
  socket.emit("open");
  socket.message({ schema_version: 1, event: "system.connected", project_id: 12, data: { latest_event_id: 0 } });
  await new Promise((resolve) => setImmediate(resolve));
  socket.message({ id: 7, event: "feedback.message.created", occurred_at: "2026-09-18T00:00:04.000Z", data: { feedback_id: 5, sender_type: "customer", content: "追问" } });
  await new Promise((resolve) => setTimeout(resolve, 400));

  assert.deepEqual(invalidations.map((item) => item.reason), ["initial_snapshot", "event"]);
  assert.equal(states.get("12").cursor, 7);
  assert.equal(states.get("12").state, "connected");
  assert.equal(adapter.isDegraded(), false);
  adapter.stop();
});

test("realtime adapter rejects an ambiguous unversioned handshake that advertises a cursor", async () => {
  FakeWebSocket.instances = [];
  const writes = [];
  let cursorReads = 0;
  const adapter = createWorkshopRealtimeAdapter({
    WebSocketImpl: FakeWebSocket,
    taskSource: {
      async realtimeConnection() { return { url: "wss://workshop.test/ws", protocols: [], headers: {} }; },
      async listProjectEvents() { throw new Error("must not replay an ambiguous handshake"); }
    },
    readProjectState: async () => { cursorReads += 1; return { cursor: 77 }; },
    writeProjectState: async (_projectId, update) => writes.push(update),
    onInvalidate: async () => {}
  });

  await adapter.updateProjects(["12"]);
  await new Promise((resolve) => setImmediate(resolve));
  const socket = FakeWebSocket.instances[0];
  socket.emit("open");
  socket.message({ event: "system.connected", project_id: 12, data: { latest_event_id: 88 } });
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(cursorReads, 0);
  assert.equal(socket.closed, true);
  assert.equal(writes.some((update) => update.state === "degraded"), true);
  adapter.stop();
});

test("snapshot 429 keeps the socket open, grows retry delay, and commits cursor only on recovery", async () => {
  FakeWebSocket.instances = [];
  const timers = [], states = [];
  let attempts = 0;
  const adapter = createWorkshopRealtimeAdapter({
    WebSocketImpl: FakeWebSocket, random: () => 0, nowMs: () => 0,
    taskSource: { async realtimeConnection() { return { url: 'wss://fixture.test', protocols: [], headers: {} }; } },
    readProjectState: async () => ({ cursor: 0 }),
    writeProjectState: async (_id, state) => states.push(state),
    onInvalidate: async () => { if (++attempts < 3) throw Object.assign(Error('limited'), { status: 429, retryAt: 1000 }); },
    setTimer: (fn, ms) => { const t = { fn, ms }; timers.push(t); return t; }, clearTimer() {}
  });
  const tick = () => new Promise(resolve => setImmediate(resolve));
  await adapter.updateProjects(['1']); await tick();
  const socket = FakeWebSocket.instances[0]; socket.emit('open');
  socket.message({ schema_version: 1, event: 'system.connected', data: { latest_event_id: 7 } });
  await tick(); assert.equal(socket.closed, false); assert.equal(states.some(s => s.cursor === 7), false);
  assert.equal(states.some(s => s.state === "degraded" && s.connection_status === "connected"), true);
  assert.equal(timers[0].ms, 1000); timers.shift().fn(); await tick();
  assert.equal(timers[0].ms, 2000); assert.equal(socket.closed, false);
  timers.shift().fn(); await tick();
  assert.equal(attempts, 3); assert.equal(states.some(s => s.cursor === 7 && s.state === 'connected' && s.retry_at === ''), true);
  assert.equal(FakeWebSocket.instances.length, 1); adapter.stop();
});

test('events arriving during cooldown remain serial and stop cancels pending retry', async () => {
  FakeWebSocket.instances = [];
  const timers = new Set(), states = [];
  let calls = 0;
  const adapter = createWorkshopRealtimeAdapter({
    WebSocketImpl: FakeWebSocket, random: () => 0, nowMs: () => 0,
    taskSource: { async realtimeConnection() { return { url: 'wss://fixture.test', protocols: [], headers: {} }; } },
    readProjectState: async () => ({ cursor: 1 }), writeProjectState: async (_id, s) => states.push(s),
    onInvalidate: async () => { calls++; throw Object.assign(Error('limited'), { status: 429, retryAt: 5000 }); },
    setTimer: (fn, ms) => { const t = { fn, ms }; timers.add(t); return t; }, clearTimer: t => timers.delete(t)
  });
  const tick = () => new Promise(r => setImmediate(r));
  await adapter.updateProjects(['1']); await tick();
  const socket = FakeWebSocket.instances[0]; socket.emit('open');
  socket.message({ schema_version: 1, event: 'system.connected', data: { latest_event_id: 1 } }); await tick();
  socket.message({ id: 2, event: 'task.updated' });
  const first = [...timers][0]; timers.delete(first); const flushing = first.fn(); await tick();
  assert.equal(calls, 1); assert.equal(socket.closed, false);
  socket.message({ id: 3, event: 'task.updated' }); await tick();
  assert.equal(timers.size, 1); assert.equal([...timers][0].ms, 5000);
  assert.equal(states.some(s => s.cursor > 1), false);
  adapter.stop(); await flushing; await tick();
  assert.equal(timers.size, 0); assert.equal(calls, 1); assert.equal(states.some(s => s.cursor > 1), false);
});

test('events accumulated during 429 are drained in order after recovery', async () => {
  FakeWebSocket.instances = []; const timers = new Set(), states = []; let calls = 0;
  const adapter = createWorkshopRealtimeAdapter({ WebSocketImpl: FakeWebSocket, random: () => 0, nowMs: () => 0,
    taskSource: { async realtimeConnection() { return { url: 'wss://fixture.test', protocols: [], headers: {} }; } },
    readProjectState: async () => ({ cursor: 1 }), writeProjectState: async (_id, s) => states.push(s),
    onInvalidate: async () => { if (++calls === 1) throw Object.assign(Error('limited'), { status: 429, retryAt: 5000 }); },
    setTimer: (fn, ms) => { const t = { fn, ms }; timers.add(t); return t; }, clearTimer: t => timers.delete(t) });
  const tick = () => new Promise(r => setImmediate(r));
  const fire = () => { const t = [...timers][0]; timers.delete(t); return t.fn(); };
  await adapter.updateProjects(['1']); await tick(); const socket = FakeWebSocket.instances[0]; socket.emit('open');
  socket.message({ schema_version: 1, event: 'system.connected', data: { latest_event_id: 1 } }); await tick();
  socket.message({ id: 2, event: 'task.updated' }); const flush = fire(); await tick();
  socket.message({ id: 3, event: 'task.updated' }); assert.equal(timers.size, 1);
  fire(); await flush; await tick(); assert.equal(states.filter(s => s.cursor).at(-1).cursor, 2);
  await fire(); await tick(); assert.equal(states.filter(s => s.cursor).at(-1).cursor, 3);
  assert.equal(calls, 3); assert.equal(socket.closed, false); adapter.stop();
});

test('stop publishes disconnected idle and ignores a previous generation write failure', async () => {
  FakeWebSocket.instances = [];
  let rejectWrite;
  const blocked = new Promise((_resolve, reject) => { rejectWrite = reject; });
  const events = [], states = [];
  let writes = 0;
  const adapter = createWorkshopRealtimeAdapter({
    WebSocketImpl: FakeWebSocket,
    taskSource: { async realtimeConnection() { return { url: 'wss://fixture.test', protocols: [], headers: {} }; } },
    readProjectState: async () => ({}),
    writeProjectState: async (_id, state) => { if (++writes === 1) await blocked; states.push(state); },
    onInvalidate: async () => {}
  });
  adapter.onEvent(event => events.push(event));
  const tick = () => new Promise(resolve => setImmediate(resolve));
  await adapter.updateProjects(['1']); await tick();
  const socket = FakeWebSocket.instances[0]; socket.emit('open');
  assert.equal(events.at(-1).connection_status, 'connected');
  adapter.stop();
  assert.equal(socket.closed, true);
  assert.equal(events.at(-1).state, 'idle');
  assert.equal(events.at(-1).connection_status, 'disconnected');
  rejectWrite(new Error('old write failed'));
  await tick(); await tick();
  assert.equal(events.some(event => event.error === 'old write failed'), false);
  assert.equal(states.at(-1).state, 'idle');
  assert.equal(states.at(-1).connection_status, 'disconnected');
  assert.equal(states.at(-1).retry_at, '');
});

test('event refresh failure persists disconnected error without advancing the cursor', async () => {
  FakeWebSocket.instances = []; const timers = new Set(), states = [];
  const adapter = createWorkshopRealtimeAdapter({ WebSocketImpl: FakeWebSocket, random: () => 0,
    taskSource: { async realtimeConnection() { return { url: 'wss://fixture.test', protocols: [], headers: {} }; } },
    readProjectState: async () => ({ cursor: 1 }), writeProjectState: async (_id, state) => states.push(state),
    onInvalidate: async () => { throw new Error('refresh offline'); },
    setTimer: (fn, ms) => { const timer = { fn, ms }; timers.add(timer); return timer; }, clearTimer: timer => timers.delete(timer) });
  const tick = () => new Promise(resolve => setImmediate(resolve));
  await adapter.updateProjects(['1']); await tick();
  const socket = FakeWebSocket.instances[0]; socket.emit('open');
  socket.message({ schema_version: 1, event: 'system.connected', data: { latest_event_id: 1 } }); await tick();
  socket.message({ id: 2, event: 'task.updated' });
  const timer = [...timers][0]; timers.delete(timer); await timer.fn(); await tick();
  assert.equal(socket.closed, true);
  assert.equal(states.some(state => state.state === 'degraded' && state.connection_status === 'disconnected' && state.error === 'refresh offline'), true);
  assert.equal(states.some(state => state.cursor === 2), false);
  assert.equal(timers.size, 1);
  adapter.stop();
});
