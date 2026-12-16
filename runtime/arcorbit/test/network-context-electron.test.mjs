import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import electron from 'electron';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
test('Electron application and launched child use separate real proxies, then independently go direct', {
  skip: process.env.ARCORBIT_ELECTRON_LAYOUT_TEST !== '1' && 'set ARCORBIT_ELECTRON_LAYOUT_TEST=1 for real network integration'
}, async () => {
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  const root = await mkdtemp(join(tmpdir(), 'arcorbit-network-test-'));
  env.ARCORBIT_NETWORK_TEST_ROOT = root;
  try {
  const { stdout } = await promisify(execFile)(electron, [fileURLToPath(new URL('./fixtures/network-context-electron.mjs', import.meta.url))], { env, timeout: 30000 });
  const r = JSON.parse(stdout.trim());
  assert.deepEqual(r, { application_proxy: true, agent_proxy: true, independent_change: true, direct_clears_inherited: true, prototype: true, authentication_isolated: true, bypass: true });
  } finally { await rm(root, { recursive: true, force: true }); }
});
