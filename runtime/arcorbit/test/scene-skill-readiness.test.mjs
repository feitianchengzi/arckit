import test from 'node:test';
import assert from 'node:assert/strict';
import { createSceneSkillProvisioningManager } from '../src/scene-skill-provisioning.mjs';

function fixture() {
  const roots = [];
  let failure = null;
  let ready = true;
  const manager = createSceneSkillProvisioningManager({
    codexProbe: async () => ({ available: true }),
    catalog: {
      async prepare() {
        if (failure) throw new Error(failure);
        return { root: '/catalog', version: 'v1', count: 1,
          installation: { ready, needsApply: !ready, blocking: [], items: [], assets: [], planDigest: 'install' } };
      },
      async planMigration(projectRoots) {
        roots.push([...projectRoots]);
        return { removed: [{ path: '/new/.codex/skills/legacy' }], preserved: [], errors: [], planDigest: 'cleanup' };
      },
      async install() { assert.fail('preflight must not install'); },
      async migrateProjects() { assert.fail('preflight must not delete'); }
    }
  });
  return { manager, roots, fail: message => { failure = message; }, needsInstall: () => { ready = false; } };
}

test('new Idea workspace is checked on first Chat turn and existing roots remain ready', async () => {
  const { manager, roots } = fixture();
  await manager.check({ projectRoot: ['/existing'] });
  // Idea previously rechecked without supplying its newly bound directory.
  await manager.check({ quiet: true });
  const result = await manager.assertReady('/new');
  assert.equal(result.status, 'ready');
  assert.deepEqual(roots.at(-1), ['/existing', '/new']);
  assert.equal(result.migration.pending.length, 1);
  assert.equal(result.can_apply, true);
  const count = roots.length;
  await manager.assertReady('/existing');
  await manager.assertReady('/new');
  assert.equal(roots.length, count);
});

test('concurrent new workspaces retain both checks', async () => {
  const { manager, roots } = fixture();
  await manager.check({ projectRoot: [] });
  await Promise.all([manager.assertReady('/one'), manager.assertReady('/two')]);
  assert.deepEqual(roots.at(-1), ['/one', '/two']);
});

test('failed new workspace check blocks Chat and reports the cause; explicit retry recovers', async () => {
  const f = fixture();
  await f.manager.check({ projectRoot: ['/existing'] });
  f.fail('catalog verification failed');
  await assert.rejects(f.manager.assertReady('/new'), error => {
    assert.equal(error.code, 'SETUP_NOT_READY');
    assert.equal(error.readiness_error.code, 'SKILL_CATALOG_FAILED');
    assert.match(error.message, /catalog verification failed/);
    return true;
  });
  await assert.rejects(f.manager.assertReady('/existing'));
  f.fail(null);
  await f.manager.check();
  assert.equal((await f.manager.assertReady('/new')).status, 'ready');
});

test('new workspace cannot bypass pending installation or missing project directory', async () => {
  const f = fixture();
  await f.manager.check({ projectRoot: ['/existing'] });
  f.needsInstall();
  await assert.rejects(f.manager.assertReady('/new'), /待确认的安装或更新/);
  await assert.rejects(f.manager.assertReady(''), /缺少项目目录/);
});
