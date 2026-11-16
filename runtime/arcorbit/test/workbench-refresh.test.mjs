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
  const shared = ['updateTaskCreationAutomation', 'dismissStaleMemberAddSheet', 'renderPageVisibility', 'renderNavigation', 'renderCommandBar', 'renderWorkset'];
  const pages = { chat: 'renderChat', organization: 'renderOrganization', work: 'renderPlatformWork', feedback: 'renderPlatformFeedback', command: 'renderCommandCenter', tasks: 'renderTaskBrowser', workbench: 'renderWorkbench', recovery: 'renderRecovery' };
  for (const page of [...Object.keys(pages), 'today', 'project-workbench']) {
    const calls = [];
    const context = { state: { page }, ...Object.fromEntries([...shared, ...Object.values(pages)].map(name => [name, () => calls.push(name)])) };
    vm.runInNewContext(render + '\nrender();', context);
    assert.deepEqual(calls.filter(name => !shared.includes(name)), pages[page] ? [pages[page]] : []);
  }
});

test('production sync subscription handles health without scheduling data reads', async () => {
  const source = await readFile(new URL('../desktop/renderer/renderer.js', import.meta.url), 'utf8');
  const subscription = source.slice(source.indexOf('  api.onWorkSyncEvent('), source.indexOf('  api.onChatEvent('));
  let listener, reads = 0, statusPaints = 0;
  const context = { api: { onWorkSyncEvent(fn) { listener = fn; } }, state: { page: 'command', snapshot: {} }, applyWorkSyncHealth,
    updateTaskCreationAutomation() {}, renderNavigation() { statusPaints++; }, renderCommandSyncSummary() {}, renderGlobalStatus() {}, scheduleRefresh() { reads++; } };
  vm.runInNewContext(subscription, context);
  for (const type of ['work.sync', 'work.syncing']) listener({ type, projectId: 'p', state: 'connected' });
  assert.equal(reads, 0); assert.equal(statusPaints, 2);
  listener({ type: 'work.changed' }); listener({ type: 'work.error' }); assert.equal(reads, 2);
});
