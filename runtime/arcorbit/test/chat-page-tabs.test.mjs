import test from 'node:test';
import assert from 'node:assert/strict';
import { createChatPageTabs } from '../desktop/renderer/chat-page-tabs.mjs';

const emptyContext = () => ({capability: null, refs: []});

function fixture(scoped = false) {
  const owner = (project_id, session_id = '') => ({project_id, session_id});
  let state = {owner: owner('a', 'a1'), draft: '', native_context: emptyContext(), configuration: {}, auto_associate_task: true};
  const saved = new Map();
  const sessions = new Map([['a1', 'a'], ['a2', 'a'], ['b1', 'b']]);
  const allowedProjects = new Set(['a', 'b', 'c']);
  function flushDraft() {
    if (state.owner.session_id) saved.set(state.owner.session_id, structuredClone(state));
  }
  const coordinator = {
    getState: () => state,
    async newDraft(project, configuration, input = {}) {
      flushDraft();
      state = {
        owner: owner(project),
        draft: input.draft || '',
        native_context: structuredClone(input.native_context || emptyContext()),
        configuration,
        auto_associate_task: input.auto_associate_task !== false,
      };
      tabs.sync();
    },
    async selectSession(id) {
      flushDraft();
      state = structuredClone(saved.get(id)) || {
        owner: owner(sessions.get(id), id), draft: '', native_context: emptyContext(), configuration: {},
      };
      tabs.sync();
    },
  };
  const tabs = createChatPageTabs({
    coordinator, scoped: () => scoped,
    getTitle: () => state.owner.session_id || '新对话',
    changed() {},
    canOpen: page => allowedProjects.has(page.project) && (!page.session || sessions.has(page.session)),
  });
  tabs.sync();
  return {
    tabs, allowedProjects,
    get state() { return state; },
    send(id) {
      const previous = state.owner;
      sessions.set(id, previous.project_id);
      state.owner = owner(previous.project_id, id);
      tabs.adoptDraftSession(previous, state.owner);
      tabs.sync();
    },
  };
}

test('retained chats stay visible across projects and activating one leaves the shared preview available', async () => {
  const f = fixture(), t = f.tabs;
  const a1 = t.current();
  await t.retain(a1);
  f.state.draft = 'A reply';

  await t.newPage('b', {});
  const temporary = t.current();
  await t.newPage('c', {});
  assert.deepEqual(t.list().map(({id, project, retained}) => [id, project, retained]), [
    [a1, 'a', true], [temporary, 'c', false],
  ]);

  await t.select(a1);
  assert.equal(f.state.owner.session_id, 'a1');
  assert.equal(f.state.draft, 'A reply');
  await t.openSession('a1');
  assert.equal(t.current(), a1);
  assert.deepEqual(t.list().map(page => page.id), [a1, temporary]);
});

test('cross-project preview replacement parks input and restores it with the original settings', async () => {
  const f = fixture(), t = f.tabs;
  await t.newPage('b', {model: 'example'});
  f.state.draft = 'B input';
  f.state.native_context.refs.push({id: 'b-file'});
  f.state.auto_associate_task = false;
  const temporary = t.current();

  await t.newPage('c', {});
  assert.equal(t.current(), temporary);
  assert.equal(f.state.draft, '');
  assert.deepEqual(f.state.native_context.refs, []);
  f.state.draft = 'C input';
  await t.newPage('c', {});
  assert.equal(f.state.draft, 'C input');

  await t.newPage('b', {});
  assert.equal(t.current(), temporary);
  assert.equal(f.state.draft, 'B input');
  assert.deepEqual(f.state.native_context.refs, [{id: 'b-file'}]);
  assert.deepEqual(f.state.configuration, {model: 'example'});
  assert.equal(f.state.auto_associate_task, false);
  assert.equal(t.list().length, 1);
});

test('retained drafts and sessions have distinct identities until first send', async () => {
  const f = fixture(), t = f.tabs;
  await t.newPage('a', {});
  const draft = t.current();
  f.state.draft = 'unsent in A';
  await t.retain(draft);
  await t.openSession('a2');
  assert.equal(t.list().find(page => page.id === draft).session, '');
  await t.select(draft);
  assert.equal(f.state.draft, 'unsent in A');

  f.send('first-send');
  assert.equal(t.current(), draft);
  assert.equal(t.list().find(page => page.id === draft).session, 'first-send');

  await t.newPage('b', {});
  await t.close(t.current());
  assert.equal(t.current(), draft);
});

test('canceling retention converts the page to the sole preview and parks a displaced draft', async () => {
  const f = fixture(), t = f.tabs;
  const a1 = t.current();
  await t.retain(a1);
  await t.newPage('c', {});
  f.state.draft = 'C input';
  await t.retain(a1);
  assert.equal(t.current(), a1);
  assert.equal(f.state.owner.session_id, 'a1');
  assert.equal(t.list().filter(page => !page.retained).length, 1);
  await t.newPage('c', {});
  assert.equal(f.state.draft, 'C input');
});

test('retained pages obey product scope and renderer reset isolates accounts', async () => {
  const f = fixture(), t = f.tabs;
  const a1 = t.current();
  await t.retain(a1);
  await t.openSession('b1');
  const b1 = t.current();
  await t.retain(b1);
  assert.deepEqual(t.list().map(page => page.id), [a1, b1]);

  f.allowedProjects.delete('a');
  assert.deepEqual(t.list().map(page => page.id), [b1]);
  await t.select(a1);
  assert.equal(f.state.owner.session_id, 'b1');

  t.reset();
  assert.deepEqual(t.list(), []);
  t.sync();
  assert.equal(t.list().length, 1);
  assert.equal(t.list()[0].retained, false);
});

for (const scoped of [false,true]) test('one temporary chat until pinned, scoped=' + scoped, async () => {
  const f = fixture(scoped), tabs = f.tabs;
  const first = tabs.current();
  await tabs.openSession('a2');
  assert.equal(tabs.current(), first);
  assert.deepEqual(tabs.list().map(p=>p.session), ['a2']);
  await tabs.retain(first);
  await tabs.openSession('a1');
  await tabs.newPage('a', {});
  f.state.draft = 'unsent';
  await tabs.openSession('b1');
  assert.deepEqual(tabs.list().map(p=>p.session), ['a2','b1']);
  await tabs.newPage('a', {});
  assert.equal(f.state.draft,'unsent');
  await tabs.retain(first);
  assert.deepEqual(tabs.list().map(p=>p.session), ['a2']);
  await tabs.newPage('a', {});
  assert.equal(f.state.draft,'unsent');
});

test('closing the last scoped preview does not activate another product', async () => {
  const f = fixture(true), tabs = f.tabs;
  await tabs.retain(tabs.current());
  await tabs.openSession('b1');
  await tabs.close(tabs.current());
  tabs.sync();
  assert.equal(tabs.current(), '');
  assert.deepEqual(tabs.list().map(page=>page.project), ['a']);
});
