import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import electron from 'electron';
import test from 'node:test';

test('Chat All uses session permissions and gestures update Active in place', {
  skip: process.env.ARCORBIT_ELECTRON_CHAT_ACTIVITY_TEST !== '1' && 'set ARCORBIT_ELECTRON_CHAT_ACTIVITY_TEST=1'
}, async () => {
  const env = { ...process.env, ELECTRON_DISABLE_SECURITY_WARNINGS:'true' };
  delete env.ELECTRON_RUN_AS_NODE;
  const fixture = fileURLToPath(new URL('./fixtures/chat-activity-electron.mjs', import.meta.url));
  const { stdout } = await promisify(execFile)(electron, [fixture], { env, timeout:20000 });
  assert.match(stdout, /Electron verified/);
  console.log(stdout.trim());
});
