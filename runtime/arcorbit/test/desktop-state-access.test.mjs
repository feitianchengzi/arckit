import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDesktopStore } from '../src/desktop/desktop-store.mjs';
import { createWorkSyncCoordinator } from '../src/work-sync-coordinator.mjs';
import { createAutomationCoordinator } from '../src/automation-coordinator.mjs';
import { createChatNative } from '../src/chat-native.mjs';
import { createPlatformCoordinator } from '../src/platform-coordinator.mjs';

async function fixture(t, io) {
  const root = await mkdtemp(join(tmpdir(), 'arcorbit-state-access-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const options = { dataDir: root, runsDir: join(root, 'runs'), storePath: join(root, 'desktop-store.json'), io };
  const store = createDesktopStore(options);
  await store.updateControlStore(draft => {
    draft.platform.worksets[0].project_ids = ['1'];
    draft.platform.task_sync.project_catalog = [{ id: '1' }, { id: '2' }];
    draft.platform.task_sync.projects = Object.fromEntries(['1', '2'].map(id => [id, {
      project: { id }, tasks: [{ id: `T-${id}`, project_id: id, content: 'body'.repeat(5000), state: 'pending' }], tags: [], trusted: true
    }]));
  });
  return { store, options };
}

test('committed views and projected copies isolate mutations and retain old revisions', async t => {
  const { store } = await fixture(t);
  const old = await store.captureStateView();
  assert.throws(() => { old.state.platform.task_sync.projects['1'].tasks[0].content = 'corrupt'; }, TypeError);
  const settings = await store.queryControlStore(state => state.settings);
  settings.codex.chat.model = 'caller-owned';
  assert.notEqual((await store.queryControlStore(state => state.settings)).codex.chat.model, 'caller-owned');
  await store.updateTaskSync(sync => { sync.projects['1'].state = 'connected'; });
  const next = await store.captureStateView();
  assert.equal(next.revision, old.revision + 1);
  assert.equal(old.state.platform.task_sync.projects['1'].state, 'idle');
  assert.equal(next.state.platform.task_sync.projects['1'].state, 'connected');
  assert.equal(next.state.platform.task_sync.projects['2'].tasks, old.state.platform.task_sync.projects['2'].tasks);
  assert.equal(next.state.sessions, old.state.sessions);
});

test('task-sync failed commit preserves published and durable state, queue recovers', async t => {
  let fail = false;
  const { store, options } = await fixture(t, { async writeJson(path, value) {
    if (fail && path.endsWith('desktop-store.json')) throw Error('injected control commit failure');
    await writeFile(path, JSON.stringify(value));
  } });
  const old = await store.captureStateView();
  const disk = await readFile(options.storePath, 'utf8');
  fail = true;
  await assert.rejects(store.updateTaskSync(sync => { sync.projects['1'].state = 'connected'; }), /injected/);
  assert.equal((await store.captureStateView()).state, old.state);
  assert.equal(await readFile(options.storePath, 'utf8'), disk);
  await assert.rejects(store.updateTaskSync(sync => { sync.projects['1'].tasks[0].content = 'invalid mutation'; }), TypeError);
  fail = false;
  await Promise.all([
    store.updateTaskSync(sync => { sync.projects['1'].state = 'connected'; }),
    store.updateControlStore(draft => { draft.settings.codex.chat.model = 'new-model'; })
  ]);
  const reopened = await createDesktopStore(options).captureStateView();
  assert.equal(reopened.state.platform.task_sync.projects['1'].state, 'connected');
  assert.equal(reopened.state.settings.codex.chat.model, 'new-model');
});

test('Work Sync uses shared revisions, keeps public snapshots mutable and commits task responses', async t => {
  const { store } = await fixture(t);
  const manager = {
    captureDesktopStateView: store.captureStateView,
    updateDesktopTaskSync: store.updateTaskSync,
    readDesktopStore() { throw Error('unexpected global copy'); },
    updateDesktopStore() { throw Error('unexpected global update'); }
  };
  const source = {
    async updateTask(id, input) { return { id, project_id: '1', ...input }; },
    async listProjectTasks() { return [{ id: 'T-1', project_id: '1', state: 'completed', content: 'updated' }]; },
    async listProjectTags() { return []; }
  };
  const sync = createWorkSyncCoordinator({ runManager: manager, taskSource: {}, platformSource: source });
  const view = await store.captureStateView();
  await sync.updateRealtimeProjectState('1', { state: 'connected' });
  const old = await sync.getSnapshot({}, view);
  assert.equal(old.project_states['1'].state, 'idle');
  old.tasks[0].content = 'caller';
  assert.notEqual((await sync.getSnapshot()).tasks[0].content, 'caller');
  const result = await sync.updateTask('T-1', { state: 'completed' });
  result.content = 'caller';
  assert.equal((await sync.getSnapshot()).tasks.find(task => task.id === 'T-1').content, 'updated');
});

test('platform snapshot captures once and projects locally from the same Automation revision', async t => {
  const { store } = await fixture(t);
  let captures = 0;
  const views = [];
  const coordinator = createPlatformCoordinator({
    runManager: { async captureDesktopStateView() { captures++; return store.captureStateView(); }, readDesktopStore() { throw Error('global copy'); } },
    automationCoordinator: { async getSnapshot(_filter, view) { views.push(view); return { projects: [], queue: [], project_bindings: {} }; } },
    workSync: { async getSnapshot() { throw Error('must not clone a full Work Sync snapshot'); } },
    platformSource: { async listOrganizations() { return []; }, async listProjects() { return []; } }
  });
  await coordinator.getSnapshot({ sections: [] });
  assert.equal(captures, 1);
  assert.equal(views.length, 1);
  assert.equal(views[0].state, (await store.captureStateView()).state);
});


test('task-sync replacements normalize inputs and detach caller-owned task bodies', async t => {
  const { store } = await fixture(t);
  const task = { id: 'T-new', content: 'new body', raw: { nested: 'original' } };
  await store.updateTaskSync(sync => {
    sync.projects['1'].tasks = [null, task];
    sync.projects['1'].tags = [null, 'invalid', { id: 'tag' }];
  });
  task.raw.nested = 'changed by caller';
  const project = await store.queryControlStore(state => state.platform.task_sync.projects['1']);
  assert.equal(project.tasks.length, 1);
  assert.equal(project.tasks[0].raw.nested, 'original');
  assert.equal(project.tags.length, 1);
});


test('Work Sync selectors detach only selected data and preserve explicit revisions', async t => {
  const { store } = await fixture(t);
  const sync = createWorkSyncCoordinator({ runManager: { captureDesktopStateView: store.captureStateView }, taskSource: {}, platformSource: {} });
  const old = await store.captureStateView();
  const select = projection => projection.tasks.find(task => task.id === 'T-1');
  const task = await sync.querySnapshot(select);
  task.content = 'caller-owned';
  assert.notEqual((await sync.querySnapshot(select)).content, task.content);
  const update = store.updateTaskSync(sync => {
    sync.projects['1'].tasks = [{ ...sync.projects['1'].tasks[0], content: 'committed' }];
  });
  const duringCommit = sync.querySnapshot(select);
  await update;
  assert.equal((await duringCommit).content, 'committed');
  assert.notEqual((await sync.querySnapshot(select, {}, old)).content, 'committed');
});

// A getter catches accidental traversal of unselected task bodies without a
// timing assertion or a machine-dependent memory threshold.
function inaccessibleBodyTask(id, projectId) {
  return Object.freeze({ id, project_id: projectId, state: 'accepted',
    get content() { throw Error(`unselected task body was traversed: ${id}`); } });
}

async function queryFixture(t) {
  const { store } = await fixture(t);
  await store.updateControlStore(draft => {
    draft.projects = [{ id: 'local', name: 'Local', path: '/tmp' }];
    draft.automation.project_bindings = { '1': 'local', '2': 'other' };
    draft.automation.enabled = false;
    draft.platform.task_sync.user = { id: 'user' };
    draft.platform.task_sync.projects['1'].tasks[0].executor_id = 'user';
    draft.platform.task_sync.projects['1'].tasks[0].state = 'accepted';
  });
  const original = await store.captureStateView();
  const state = { ...original.state, platform: { ...original.state.platform, task_sync: {
    ...original.state.platform.task_sync,
    projects: { ...original.state.platform.task_sync.projects,
      '2': { ...original.state.platform.task_sync.projects['2'], tasks: [inaccessibleBodyTask('foreign', '2')] }
    }
  } } };
  const view = { ...original, state };
  const manager = {
    captureDesktopStateView: async () => view,
    readDesktopStore() { throw Error('unexpected global copy'); },
    readDesktopChatMetadata: store.readChatMetadata,
    onEvent: () => () => {},
    listProjectsFromStateView: current => current.state.projects,
    listRunSummariesFromStateView: () => [],
    listProjects: async () => state.projects,
    listRuns: async () => []
  };
  const workSync = createWorkSyncCoordinator({ runManager: manager, taskSource: {}, platformSource: {} });
  return { store, view, manager, workSync };
}

test('Chat project catalog and authorization never copy unrelated task bodies', async t => {
  const { manager, workSync, view } = await queryFixture(t);
  // File enumeration uses an isolated empty workspace.
  const root = await mkdtemp(join(tmpdir(), 'arcorbit-chat-query-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  manager.readDesktopChatMetadata = async () => ({ projects: [{ id: 'local', path: root }], sessions: {}, chat: {}, automation: { project_bindings: { '1': 'local' } } });
  const native = createChatNative({ runManager: manager, workSync, getAccountScope: async () => 'account', resolveSceneSkills: async () => ({ skills: [] }) });
  const catalog = await native.catalog({ project_id: 'local' });
  assert.equal(catalog.error, '');
  assert.deepEqual(catalog.tasks.map(task => task.id), ['T-1']);
  const context = { store: await manager.readDesktopChatMetadata() };
  assert.equal(await native.authorizeSession({ workbench_account_scope: 'account', remote_project_id: '1', project_id: 'local' }, context), true);
  assert.equal(await native.authorizeSession({ workbench_account_scope: 'other-account', remote_project_id: '1', project_id: 'local' }, context), false);
  assert.equal(await native.authorizeSession({ workbench_account_scope: 'account', remote_project_id: '2', project_id: 'local' }, context), false);
  catalog.tasks[0].content = 'caller';
  assert.notEqual(view.state.platform.task_sync.projects['1'].tasks[0].content, 'caller');
});

test('Platform copies only its visible Work window and leaves committed state untouched', async t => {
  const { manager, workSync, view } = await queryFixture(t);
  const coordinator = createPlatformCoordinator({ runManager: manager, workSync,
    automationCoordinator: { getSnapshot: async () => ({ projects: [], queue: [] }) }, platformSource: {} });
  const page = await coordinator.queryWork({ query_key: 'accepted-page', state: 'accepted', limit: 1 });
  assert.deepEqual(page.tasks.map(task => task.id), ['T-1']);
  page.tasks[0].content = 'caller';
  page.active_workset.project_ids.push('invalid');
  assert.notEqual(view.state.platform.task_sync.projects['1'].tasks[0].content, 'caller');
  assert.deepEqual(view.state.platform.worksets[0].project_ids, ['1']);
});

test('Automation idle dispatch and selected snapshots do not clone the global task partition', async t => {
  const { manager, workSync, view } = await queryFixture(t);
  const automation = createAutomationCoordinator({ runManager: manager, workSync });
  t.after(() => automation.dispose());
  assert.equal(await automation.maybeStartNext(), null);
  const result = await automation.querySnapshot(snapshot => ({ projects: snapshot.projects, enabled: snapshot.enabled }), { include_tasks: false });
  result.projects[0].name = 'caller';
  assert.notEqual(view.state.platform.task_sync.project_catalog[0].name, 'caller');
  assert.equal(result.enabled, false);
  const snapshot = await automation.getSnapshot({ project_id: '1' });
  snapshot.tasks[0].content = 'caller';
  assert.notEqual(view.state.platform.task_sync.projects['1'].tasks[0].content, 'caller');
});

test('enabled multi-lane Automation reads frozen task state without global copies or spurious dispatch', async t => {
  const { manager, workSync, view } = await queryFixture(t);
  // Use one committed, deeply frozen source with two bound lanes and no pending
  // work. Internal lane projection must own its mutable controls.
  view.state = { ...view.state, automation: Object.freeze({ ...view.state.automation, enabled: true }) };
  const automation = createAutomationCoordinator({ runManager: manager, workSync });
  t.after(() => automation.dispose());
  assert.deepEqual(await automation.maybeStartNext(), []);
  assert.equal(Object.keys(view.state.automation.active_executions).length, 0);
  assert.equal(view.state.automation.enabled, true);
});

test('Platform narrow snapshot uses selected Automation output and keeps full task content out of status', async t => {
  const { manager, workSync, view } = await queryFixture(t);
  const automation = createAutomationCoordinator({ runManager: manager, workSync });
  t.after(() => automation.dispose());
  const platform = createPlatformCoordinator({ runManager: manager, workSync, automationCoordinator: automation,
    platformSource: { async listOrganizations() { return []; }, async listProjects() { return view.state.platform.task_sync.project_catalog; } } });
  const result = await platform.getSnapshot({ sections: ['tags'] });
  assert.equal(result.tasks.length, 0);
  assert.equal(result.automation.queue.length, 0);
  assert.equal(result.projects.length, 2);
  result.user.id = 'caller';
  assert.equal(view.state.platform.task_sync.user.id, 'user');
});
