import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { applyWorkSyncHealth } from '../desktop/renderer/work-sync-health.mjs';
test('health events update only source and realtime projection, preserving content', () => {
  const snapshot = { source_status: 'healthy', tasks: [{ id: '1' }], realtime: { projects: {} } };
  const tasks = snapshot.tasks;
  assert.equal(applyWorkSyncHealth(snapshot, { type: 'work.syncing' }), true);
  assert.equal(snapshot.source_status, 'syncing');
  applyWorkSyncHealth(snapshot, { type: 'work.sync', project_id: 'p', state: 'reconnecting', mode: 'resumable' });
  assert.equal(snapshot.realtime.status, 'reconnecting');
  applyWorkSyncHealth(snapshot, { type: 'work.sync', projectId: 'p', state: 'connected', cursor: 10 });
  assert.equal(snapshot.realtime.status, 'connected'); assert.equal(snapshot.realtime.projects.p.cursor, 10);
  assert.equal(snapshot.tasks, tasks);
  assert.equal(applyWorkSyncHealth(snapshot, { type: 'work.changed' }), false);
  assert.equal(applyWorkSyncHealth(snapshot, { type: 'work.error' }), false);
});

test('the production renderer rebuilds only the visible workspace', async () => {
  const source = await readFile(new URL('../desktop/renderer/renderer.js', import.meta.url), 'utf8');
  const render = source.slice(source.indexOf('function render() {'), source.indexOf('\nfunction renderWorkSurface()'));
  const shared = ['updateTaskCreationAutomation', 'dismissStaleMemberAddSheet', 'renderPageVisibility', 'renderNavigation', 'renderCommandBar', 'renderWorkset', 'renderSyncStatusText'];
  const pages = { chat: 'renderChat', organization: 'renderOrganization', work: 'renderPlatformWork', feedback: 'renderPlatformFeedback', command: 'renderCommandCenter', tasks: 'renderTaskBrowser' };
  for (const page of [...Object.keys(pages), 'today', 'project-workbench']) {
    const calls = [];
    const context = { state: { page }, ...Object.fromEntries([...shared, ...Object.values(pages)].map(name => [name, () => calls.push(name)])) };
    vm.runInNewContext(render + '\nrender();', context);
    assert.equal(calls.includes('renderSyncStatusText'), page === 'work');
    assert.deepEqual(calls.filter(name => !shared.includes(name)), pages[page] ? [pages[page]] : []);
  }
});

test('production sync subscription handles health without scheduling data reads', async () => {
  const source = await readFile(new URL('../desktop/renderer/renderer.js', import.meta.url), 'utf8');
  const subscription = source.slice(source.indexOf('  api.onWorkSyncEvent('), source.indexOf('  api.onChatEvent('));
  let listener, reads = 0, decisionReads = 0, globalDecisionReads = 0, statusPaints = 0;
  const context = { api: { onWorkSyncEvent(fn) { listener = fn; } }, state: { page: 'command', snapshot: {} }, applyWorkSyncHealth,
    automationDecisionReviews: { refresh() { decisionReads++; } },
    chatSessionDecisions: { sync() { globalDecisionReads++; } },
    updateTaskCreationAutomation() {}, renderNavigation() { statusPaints++; }, renderCommandSyncSummary() {}, renderGlobalStatus() {}, scheduleRefresh() { reads++; } };
  vm.runInNewContext(subscription, context);
  for (const type of ['work.sync', 'work.syncing']) listener({ type, projectId: 'p', state: 'connected' });
  assert.equal(reads, 0); assert.equal(decisionReads, 0); assert.equal(globalDecisionReads, 0); assert.equal(statusPaints, 2);
  listener({ type: 'decision.changed' }); assert.equal(reads, 0); assert.equal(decisionReads, 1);
  listener({ type: 'work.changed' }); listener({ type: 'work.error' }); assert.equal(reads, 2);
  assert.equal(decisionReads, 2);
  assert.equal(globalDecisionReads, 1);
});

test('project-scoped changes refresh Chat details and list decisions in their respective scopes', async () => {
  const source = await readFile(new URL('../desktop/renderer/renderer.js', import.meta.url), 'utf8');
  const subscription = source.slice(source.indexOf('  api.onWorkSyncEvent('), source.indexOf('  api.onChatEvent('));
  let notify, catalog = 0, detail = 0, decisions = 0;
  const context = { api: { onWorkSyncEvent(fn) { notify = fn; } }, state: { page: 'chat', snapshot: {} },
    applyWorkSyncHealth, selectedChatSession: () => ({ remote_project_id: '1' }), scheduleRefresh() {},
    chatAccountProjectScope: () => ({ projectIds: ['1', '2'] }), includesProject: (scope, id) => scope.projectIds.includes(id),
    automationDecisionReviews: { refresh() {} }, chatSessionDecisions: { sync() { decisions++; } },
    chatNativeSurface: { refreshAfterWorkChange() { catalog++; } }, chatWorkSurface: { refresh() { detail++; } } };
  vm.runInNewContext(subscription, context);
  notify({ type: 'work.changed', projectScoped: true, projectIds: ['3'] });
  assert.deepEqual([catalog, detail, decisions], [0, 0, 0]);
  notify({ type: 'work.changed', projectScoped: true, projectIds: ['2'] });
  assert.deepEqual([catalog, detail, decisions], [0, 0, 1]);
  notify({ type: 'work.changed', projectScoped: true, projectIds: ['1'] });
  notify({ type: 'work.changed', projectIds: ['2'] });
  assert.deepEqual([catalog, detail, decisions], [2, 2, 3]);
  notify({ type: 'decision.changed' });
  assert.deepEqual([catalog, detail, decisions], [2, 3, 4]);
});

test('scheduled snapshot refreshes keep a single trailing read during an event burst', async () => {
  const source = await readFile(new URL('../desktop/renderer/renderer.js', import.meta.url), 'utf8');
  const schedule = source.slice(source.indexOf('function scheduleRefresh('), source.indexOf('function scheduleAutomationRefresh('));
  const timers = [];
  let finishRead, reads = 0;
  const context = { window: { setTimeout(callback) { timers.push(callback); } }, state: { page: 'chat' },
    refreshQueued: false, refreshRunning: false, refreshPending: false,
    refreshSnapshot() { reads++; return new Promise(resolve => { finishRead = resolve; }); } };
  vm.runInNewContext(schedule, context);
  context.scheduleRefresh();
  context.scheduleRefresh();
  assert.equal(timers.length, 1);
  const first = timers.shift()();
  for (let index = 0; index < 20; index++) context.scheduleRefresh();
  assert.equal(timers.length, 0);
  finishRead();
  await first;
  assert.equal(timers.length, 1);
  const trailing = timers.shift()();
  finishRead();
  await trailing;
  assert.equal(reads, 2);
  assert.equal(timers.length, 0);
});

test('a delayed work query cannot replace health received while awaiting its response', async () => {
  const source = await readFile(new URL('../desktop/renderer/renderer.js', import.meta.url), 'utf8');
  const query = source.slice(source.indexOf('async function refreshWorkQuery('), source.indexOf('\nfunction mergeWorkPlatformSnapshot('));
  for (const eventArrives of [false, true]) {
    let resolve;
    const pending = new Promise(r => { resolve = r; });
    const state = { page: 'work', snapshot: { realtime: { status: 'idle' } } };
    const context = { state, currentWorkQueryInput: () => ({}), emptyWorkQueryProjection: () => ({}), renderWorkSurface() {},
      api: { platformWorkQuery: () => pending },
      workQueryState: { begin: () => ({ key: 'q', query: {} }), accept: () => ({ accepted: true, current: true }), isCurrent: () => true } };
    vm.runInNewContext(query, context);
    const result = context.refreshWorkQuery();
    if (eventArrives) {
      applyWorkSyncHealth(state.snapshot, { type: 'work.sync', projectId: '1', state: 'connected' });
      state.workSyncHealthVersion = 1;
    }
    resolve({ realtime: { status: 'degraded' }, synced_at: 'old', errors: [{ code: 'rate_limited' }] });
    await result;
    assert.equal(state.snapshot.realtime.status, eventArrives ? 'connected' : 'degraded');
    assert.equal(state.workQuery.loading, false);
  }
});

test('production sync subscription displays acknowledged-write warnings without resubmitting', async () => {
  const source = await readFile(new URL('../desktop/renderer/renderer.js', import.meta.url), 'utf8');
  const subscription = source.slice(source.indexOf('  api.onWorkSyncEvent('), source.indexOf('  api.onChatEvent('));
  let listener, reads = 0;
  const messages = [];
  const context = { api: { onWorkSyncEvent(fn) { listener = fn; } }, state: { page: 'work', snapshot: {} }, applyWorkSyncHealth,
    showToast(message) { messages.push(message); }, scheduleRefresh() { reads++; } };
  vm.runInNewContext(subscription, context);
  listener({ type: 'work.error', reason: 'post-write-sync', remote_committed: true, message: '远端写入已成功，本地同步失败，请勿重复提交：disk unavailable' });
  assert.equal(messages.length, 1);
  assert.match(messages[0], /远端写入已成功/);
  assert.equal(reads, 1);
  listener({ type: 'work.error', reason: 'task-mutation' });
  assert.equal(messages.length, 1);
});

test('cooldown expiry repaints global status locally once without fetching', async () => {
  const source = await readFile(new URL('../desktop/renderer/renderer.js', import.meta.url), 'utf8');
  const timer = source.match(/window\.setInterval\(\(\) => \{\n    if \(state\.setup[\s\S]*?\}, 1_000\);/)[0];
  let tick, label = 'cooling', paints = 0;
  const state = { snapshot: {}, lastRenderedCooldownLabel: label };
  vm.runInNewContext(timer, { state, window: { setInterval(fn) { tick = fn; } }, renderSyncStatusText() {},
    syncCooldownLabel() { return label; }, renderGlobalStatus() { paints++; state.lastRenderedCooldownLabel = label; } });
  tick(); assert.equal(paints, 0);
  label = 'expired'; tick(); tick(); assert.equal(paints, 1);
  label = 'recovered'; tick(); assert.equal(paints, 2);
});
