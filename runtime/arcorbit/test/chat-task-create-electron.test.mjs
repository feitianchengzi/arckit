import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import electron from 'electron';
test('Chat project plus reuses the task form and overrides saved defaults without starting Auto',{
 skip:process.env.ARCORBIT_ELECTRON_CHAT_TASK_CREATE_TEST!=='1',timeout:45000
},async()=>{
 const env={...process.env,ARCORBIT_CREATE_SETTINGS_PHASE:'chat',ELECTRON_DISABLE_SECURITY_WARNINGS:'true'};delete env.ELECTRON_RUN_AS_NODE;
 const {stdout}=await promisify(execFile)(electron,[fileURLToPath(new URL('./fixtures/task-creation-settings-electron.mjs',import.meta.url))],{env,timeout:40000});
 assert.equal(JSON.parse(stdout.trim()).status,'passed');
});
