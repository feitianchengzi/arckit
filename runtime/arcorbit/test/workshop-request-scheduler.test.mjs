import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorkshopRequestScheduler } from '../src/workshop-request-scheduler.mjs';

const tick = () => new Promise(resolve => setImmediate(resolve));
function fixture() {
  let time = 0;
  const timers = [];
  const scheduler = createWorkshopRequestScheduler({ clock: () => time, setTimer(fn, ms) { timers.push({ fn, at: time + ms }); return {}; } });
  return { scheduler, now: () => time, async advance(to) {
    time = to;
    for (;;) {
      const index = timers.findIndex(t => t.at <= time);
      if (index < 0) break;
      timers.splice(index, 1)[0].fn(); await tick();
    }
    await tick();
  } };
}

test('project requests share pacing and a concurrency budget per origin', async () => {
  const f = fixture(), starts = [], releases = [];
  const pending = Array.from({ length: 4 }, (_, id) => f.scheduler.run('api', () => {
    starts.push([id, f.now()]); return new Promise(resolve => releases.push(resolve));
  }));
  await tick(); assert.deepEqual(starts, [[0, 0]]);
  await f.advance(199); assert.equal(starts.length, 1);
  await f.advance(200); assert.deepEqual(starts, [[0, 0], [1, 200]]);
  await f.advance(400); assert.equal(starts.length, 2);
  releases[0](); await tick(); assert.deepEqual(starts[2], [2, 400]);
  releases[1](); await f.advance(600); assert.deepEqual(starts[3], [3, 600]);
  releases[2](); releases[3](); await Promise.all(pending);
});

test('429 drains unsent work and recovery admits one probe even after an older request succeeds', async () => {
  const f = fixture(), releases = [];
  const operation = () => new Promise(resolve => releases.push(resolve));
  const first = f.scheduler.run('api', operation);
  const old = f.scheduler.run('api', operation);
  const queued = f.scheduler.run('api', operation);
  const rejected = assert.rejects(queued, /limited/);
  await f.advance(0); await f.advance(200);
  f.scheduler.rateLimited('api', Error('limited'));
  await rejected;
  releases[0](); releases[1](); await Promise.all([first, old]); await tick();
  const probe = f.scheduler.run('api', operation);
  const next = f.scheduler.run('api', operation);
  await f.advance(400); assert.equal(releases.length, 3);
  await f.advance(1000); assert.equal(releases.length, 3);
  releases[2](); await probe; await tick(); assert.equal(releases.length, 4);
  releases[3](); await next;
});

test('separate origins do not consume each other’s request budget', async () => {
  const f = fixture(), starts = [];
  await Promise.all(['a', 'b'].map(origin => f.scheduler.run(origin, () => starts.push(origin))));
  assert.deepEqual(starts, ['a', 'b']);
});
