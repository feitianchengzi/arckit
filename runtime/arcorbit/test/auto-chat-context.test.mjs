import assert from 'node:assert/strict';
import test from 'node:test';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import electron from 'electron';
import {belongsToAutoChat,executionItems} from '../desktop/renderer/auto-chat-context.mjs';

test('same-todo history and feedback show recovery only for the matching execution',()=>{
  const task={task_id:'1',project_id:'2'};
  const old={...task,execution_id:'old',run_id:'old-run'};
  const current={...task,execution_id:'new',run_id:'new-run'};
  const rows=executionItems({execution_history:[old,{...current,title:'New'}],active_executions:[{...current,phase:'recovery'}]});
  assert.equal(rows.length,2);
  assert.equal(rows[1].title,'New');
  assert.equal(rows[1].phase,'recovery');
  assert.equal(belongsToAutoChat(old,current),false);
  assert.equal(belongsToAutoChat({...task,run_id:'old-run'},current),false);
  assert.equal(belongsToAutoChat({...task,feedback_id:'other'},current),false);
  assert.equal(belongsToAutoChat(current,current),true);
});

test('Auto Chat switches the conversation, recovery and message target together',{
  skip:process.env.ARCORBIT_AUTO_CHAT_FIXTURE!=='1' && 'set ARCORBIT_AUTO_CHAT_FIXTURE=1 to exercise Electron'
},async()=>{
  const env={...process.env,ELECTRON_DISABLE_SECURITY_WARNINGS:'true'};
  delete env.ELECTRON_RUN_AS_NODE;
  await promisify(execFile)(electron,[fileURLToPath(new URL('./fixtures/auto-chat-electron.mjs',import.meta.url))],{env,timeout:25000});
});
