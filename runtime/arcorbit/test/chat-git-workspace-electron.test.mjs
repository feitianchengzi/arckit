import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import electron from 'electron';
test('production Git and file surfaces route references and execute real Git through IPC',{
 skip:process.env.ARCORBIT_ELECTRON_LAYOUT_TEST!=='1'&&'set ARCORBIT_ELECTRON_LAYOUT_TEST=1',timeout:90000
},async()=>{
 const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;
 const {stdout,stderr}=await promisify(execFile)(electron,[fileURLToPath(new URL('./fixtures/chat-git-workspace-electron.mjs',import.meta.url))],{env,timeout:85000});
 assert.ok(stdout.trim(),`Electron returned no result. stderr: ${stderr}`);
 const result=JSON.parse(stdout.trim());assert.equal(result.ok,true);assert.equal(result.checks.length,12);
});
