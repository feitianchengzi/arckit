import assert from 'node:assert/strict';
import test from 'node:test';
import { CHAT_SESSION_PREVIEW_LIMIT, chatSessionListGroups, chatSessionVisibility, groupChatSessions } from '../desktop/renderer/chat-session-groups.mjs';
const sessions = Array.from({ length: 12 }, (_, i) => ({ id: `S${String(i).padStart(2, '0')}`, project_id: 'A', created_at: `2026-09-${String(i + 1).padStart(2, '0')}`, updated_at: '' }));
test('Project name determines group order while activity and shuffled snapshots preserve it', () => {
  const input = [...sessions, { id:'B1', project_id:'B', created_at:'2026-09-01' }];
  const order = items => items.map(g => [g.project_id, g.sessions.map(s => s.id)]);
  const before = groupChatSessions({ sessions:input, projects:[{id:'A',name:'Z'},{id:'B',name:'A'}] });
  const after = groupChatSessions({ sessions:input.toReversed().map(s => ({...s, updated_at:'2026-10-01', status:'running'})), projects:[{id:'B',name:'A'},{id:'A',name:'Z'}] });
  assert.deepEqual(order(before), order(after));
  assert.deepEqual(before.map(group => group.project_id), ['B', 'A']);
  assert.deepEqual(before[1].sessions, sessions.toReversed());
  assert.equal(groupChatSessions({sessions:[{id:'orphan',project_id:'missing'}]})[0].available,false);
});
test('Projects show five at a time; active selection never overrides collapse or limit', () => {
  const group={sessions};
  assert.equal(CHAT_SESSION_PREVIEW_LIMIT,5);
  for (const [limit,count,hidden] of [[5,5,7],[10,10,2],[15,12,0]]) {
    const result=chatSessionVisibility(group,{limit,selectedSessionId:'S11'});
    assert.equal(result.sessions.length,count);assert.equal(result.hidden_count,hidden);
  }
  assert.deepEqual(chatSessionVisibility(group,{collapsed:true,selectedSessionId:'S01'}).sessions,[]);
  assert.equal(chatSessionVisibility(group).sessions.length,5);
});

test('New sessions lead by their own creation time, including task-linked sessions', () => {
  const items = [
    { id: 'old', project_id: 'A', created_at: '2026-09-01', updated_at: '2026-09-30', task_id: 'task-new' },
    { id: 'new', project_id: 'A', created_at: '2026-09-19', updated_at: '2026-09-19' },
    { id: 'linked', project_id: 'A', created_at: '2026-09-10', task_id: 'task-old' },
  ];
  const grouped = groupChatSessions({ sessions: items });
  assert.deepEqual(grouped[0].sessions.map(s => s.id), ['new', 'linked', 'old']);
  assert.deepEqual(groupChatSessions({ sessions: [...items, { id: 'latest', project_id: 'A', created_at: '2026-09-20' }] })[0].sessions.map(s => s.id), ['latest', 'new', 'linked', 'old']);
});

test('Empty projects remain visible without synthetic sessions', () => {
  const projects = [{ id: 'A', name: 'Empty project' }, { id: 'B', name: 'Chat project' }];
  const groups = groupChatSessions({ projects, sessions: [{ id: 'S', project_id: 'B' }] });
  assert.deepEqual(groups[1], { project_id: 'A', project_name: 'Empty project', available: true, sessions: [] });
  assert.deepEqual(chatSessionVisibility(groups[1]).sessions, []);
  assert.equal(groups[0].sessions.length, 1);
});

test('Active projection fills an expanded group while All searches project and conversation names', () => {
  const projects = [{ id:'A', name:'长沙' }, { id:'B', name:'北京' }, { id:'C', name:'北京' }];
  const list = sessions.map(session => ({ ...session, active: true, title: session.id }));
  list.push({ id:'old', project_id:'C', title:'Old discussion', active:false }, { id:'draft', project_id:'C', title:'Draft', has_messages:false });
  const getGroups = (mode, search) => chatSessionListGroups({ projects, sessions:list, mode, search });
  const firstFive = chatSessionVisibility(getGroups('active')[0]).sessions;
  firstFive[1].active = false;
  const active = getGroups('active');
  assert.deepEqual(active.map(group => group.project_id), ['A']);
  assert.deepEqual(chatSessionVisibility(active[0]).sessions.map(s => s.id), ['S11','S09','S08','S07','S06']);
  assert.deepEqual(getGroups('all').map(group => group.project_id), ['B','C','A']);
  assert.deepEqual(getGroups('all', 'OLD')[0].sessions.map(s => s.id), ['old']);
  assert.deepEqual(getGroups('all', '长沙')[0].sessions.map(s => s.id), sessions.toReversed().map(s => s.id));
  assert.deepEqual(getGroups('all', 'Draft'), []);
});
