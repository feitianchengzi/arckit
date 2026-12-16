import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { nextCalendarOccurrence, normalizeCalendarTrigger } from '../src/scheduling/calendar.mjs';
import { createScheduledTaskService } from '../src/scheduling/service.mjs';

const scope = 'test-account';
const definition = {
  name: '反馈摘要', project_id: '107', workspace_id: 'work-107',
  trigger: { kind: 'weekly', time: '09:00', time_zone: 'Asia/Shanghai', weekdays: [1, 2, 3, 4, 5] },
  content: '汇总新增反馈', output: '反馈摘要', completion: '摘要已保存'
};
const instant = value => Date.parse(value);

async function fixture(t, time) {
  const dataDir = await mkdtemp(join(tmpdir(), 'arcorbit-schedules-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  let now = instant(time);
  return { restart: () => createScheduledTaskService({ dataDir, clock: () => now }), setTime: time => { now = instant(time); } };
}

test('calendar uses the plan time zone and handles DST gaps and repeats', () => {
  const base = { kind: 'weekly', time_zone: 'America/New_York', weekdays: [7] };
  const spring = normalizeCalendarTrigger({ ...base, time: '02:30' });
  assert.equal(nextCalendarOccurrence(spring, instant('2026-03-08T00:00:00Z')), instant('2026-03-15T06:30:00Z'));
  const fall = normalizeCalendarTrigger({ ...base, time: '01:30' });
  const first = nextCalendarOccurrence(fall, instant('2026-11-01T00:00:00Z'));
  assert.equal(first, instant('2026-11-01T05:30:00Z'));
  assert.equal(nextCalendarOccurrence(fall, first), instant('2026-11-08T06:30:00Z'));
  assert.throws(() => normalizeCalendarTrigger({ ...base, kind: 'once', date: '2026-02-31', time: '01:30' }), /日期/);
  assert.throws(() => normalizeCalendarTrigger({ ...base, time_zone: 'Invalid/Zone', time: '01:30' }), /时区/);
});

test('once persists a single stable run across concurrent ticks and restart', async t => {
  const env = await fixture(t, '2026-12-07T00:00:00Z');
  const store = env.restart();
  const input = { ...definition, trigger: { ...definition.trigger, kind: 'once', date: '2026-12-07' } };
  const plan = await store.create(scope, input, 'chat-request');
  const replay = await store.create(scope, input, 'chat-request');
  assert.equal(replay.id, plan.id);
  await assert.rejects(store.create(scope, { ...input, name: '其它' }, 'chat-request'), /已经用于/);
  env.setTime('2026-12-07T01:00:00Z');
  const concurrent = (await Promise.all([store.collectDue(scope), store.collectDue(scope)])).flat();
  assert.equal(concurrent.length, 1);
  assert.equal(concurrent[0].status, 'queued');
  const restored = env.restart();
  assert.deepEqual(await restored.collectDue(scope), []);
  assert.equal((await restored.snapshot(scope)).runs[0].id, concurrent[0].id);
  assert.deepEqual((await restored.snapshot('another-account')).plans, []);
});

test('catch-up keeps the latest valid occurrence and keeps snapshots across plan edits', async t => {
  const env = await fixture(t, '2026-12-07T00:00:00Z');
  const initial = env.restart();
  const plan = await initial.create(scope, definition, 'receipt');
  env.setTime('2026-12-10T01:00:00Z');
  const restarted = env.restart();
  const runs = await restarted.collectDue(scope);
  assert.deepEqual(runs.map(run => run.reason), ['expired', 'superseded', '']);
  const latest = runs.at(-1);
  assert.equal(latest.scheduled_at, instant('2026-12-10T01:00:00Z'));
  const edited = await restarted.edit(scope, plan.id, 1, { ...definition, content: '新版本' });
  assert.equal(edited.revision, 2);
  assert.equal((await restarted.snapshot(scope)).runs.at(-1).definition.content, definition.content);
  env.setTime('2026-12-11T01:00:00Z');
  assert.equal((await restarted.collectDue(scope))[0].reason, 'overlap');
  const paused = await restarted.setEnabled(scope, plan.id, 2, false);
  assert.equal(paused.next_at, null);
  env.setTime('2026-12-14T01:10:00Z');
  assert.deepEqual(await restarted.collectDue(scope), []);
  const resumed = await restarted.setEnabled(scope, plan.id, 3, true);
  assert.equal(resumed.next_at, instant('2026-12-15T01:00:00Z'));
  assert.deepEqual(await restarted.collectDue(scope), []);
});
