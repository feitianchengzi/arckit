import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {runAutoSession} from '../src/auto/session.mjs';
import {createDecisionStore} from '../src/auto/decision-store.mjs';

test('independent provider corrects a real artifact in the original thread before completion',async t=>{
 const root=await mkdtemp(join(tmpdir(),'decision-provider-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const binding={account_scope:'u',project_id:'p',task_id:'t',execution_id:'e',thread_id:'same-thread',goal_version:'g',capability_id:'independent',capability_fingerprint:'v1'};
 const store=createDecisionStore({dataDir:join(root,'data')});
 let status={schema_version:'arcorbit-auto-status/v1',execution_id:'e',goal_version:'g',valid:true,disposition:'continue',revision:1,state_token:'s1',reason:'Implement',evidence:[],next_prompt:'Implement local choice',watch_paths:[root]};
 const capability={id:'independent',fingerprint:'v1',decision_collaboration:{protocol:'arcorbit-decision/v1'},trigger:'Independent method',instructions:'fixture instructions',prompts:{start:'Implement',continue:'Continue',recover:'Recover'},provider:{prepareAuto:async()=>({goal_version:'g',state_file:join(root,'status')}),readAuto:async()=>structuredClone(status)}};
 const transport=async({arguments:a})=>a.action==='decision.inbox'?{feedback:await store.inbox(binding)}:store.command(binding,{...a.input,action:a.action.slice(9),request_id:a.request_id},'agent');
 let record,turns=0;const artifact=join(root,'choice.txt');
 const result=await runAutoSession({projectRoot:root,resolveCapability:async()=>capability,options:{task:'Write selected choice',threadId:'same-thread',runtimeContext:{execution_id:'e'},dynamicToolProvider:transport},agentAdapter:{threadId:()=> 'same-thread',async *runTurn({options}){
  assert.equal(options.threadId,'same-thread');turns++;
  if(turns===1){
   record=await store.command(binding,{action:'create',request_id:'create',expected_revision:0,input:{reason:'Choose representation',authorization_basis:'Reversible local write',rationale:'Simple',options:[{id:'a',label:'A',description:'First'},{id:'b',label:'B',description:'Second'}],recommended_option:'a',selected_option:'a',assumptions:[],missing_information:[],evidence:[],impact:'One file',correction:'Rewrite file',execution_status:'proposed'}},'agent');
   assert.equal((await store.list('u','p','t')).length,1);await writeFile(artifact,'a');
   record=await store.command(binding,{action:'execution',request_id:'executed',decision_id:record.id,expected_revision:record.revision,input:{status:'adopted',summary:'Wrote A',evidence:['choice.txt']}},'agent');
   record=await store.command(binding,{action:'feedback',request_id:'user-change',decision_id:record.id,expected_revision:record.revision,input:{kind:'change',option_id:'b'}},'user');
   status={...status,revision:2,state_token:'s2',disposition:'completed'};
  }else{
   const [item]=await store.inbox(binding);assert.equal(await readFile(artifact,'utf8'),'a');
   await writeFile(artifact,item.feedback.option_id);assert.equal(await readFile(artifact,'utf8'),'b');
   await store.command(binding,{action:'feedback_result',request_id:'corrected',decision_id:record.id,expected_revision:item.revision,input:{feedback_id:item.feedback.id,status:'handled',selected_option:'b',summary:'Rewrote and reread artifact',evidence:['choice.txt reread = b']}},'agent');
  }
  yield {type:'agent.message',text:'Applied'};
 }}});
 assert.equal(turns,2);assert.equal(result.stop_reason,'completed');assert.equal(await readFile(artifact,'utf8'),'b');assert.equal((await store.inbox(binding)).length,0);
});

test('provider without collaboration preserves its durable wait and never invokes decision transport',async t=>{
 const root=await mkdtemp(join(tmpdir(),'legacy-provider-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const status={schema_version:'arcorbit-auto-status/v1',execution_id:'e',goal_version:'g',valid:true,disposition:'waiting_user',revision:1,state_token:'s',reason:'Needs user',evidence:[],next_prompt:'Wait',watch_paths:[root]};
 const capability={id:'legacy',fingerprint:'v1',provider:{prepareAuto:async()=>({goal_version:'g',state_file:join(root,'state')}),readAuto:async()=>status}};
 const result=await runAutoSession({projectRoot:root,resolveCapability:async()=>capability,options:{runtimeContext:{execution_id:'e'},dynamicToolProvider:async()=>{throw Error('Must not use decisions');}},agentAdapter:{async *runTurn(){throw Error('Must preserve wait');}}});
 assert.equal(result.stop_reason,'human_intervention');assert.equal(result.auto_binding.decision_collaboration,null);
});

test('feedback arriving after the final inbox snapshot survives settlement and resumes in the same thread',async t=>{
 const root=await mkdtemp(join(tmpdir(),'late-decision-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const binding={account_scope:'u',project_id:'p',task_id:'t',execution_id:'e',thread_id:'same',goal_version:'g',capability_id:'independent',capability_fingerprint:'v1'};
 const store=createDecisionStore({dataDir:join(root,'data')});
 let record=await store.command(binding,{action:'create',request_id:'c',expected_revision:0,input:{reason:'Choice',authorization_basis:'Task',rationale:'Local',options:[{id:'a',label:'A',description:'A'}],recommended_option:'a',selected_option:'a',assumptions:[],missing_information:[],evidence:[],impact:'Local',correction:'Rewrite',execution_status:'proposed'}},'agent');
 const status={schema_version:'arcorbit-auto-status/v1',execution_id:'e',goal_version:'g',valid:true,disposition:'completed',revision:1,state_token:'s',reason:'Done',evidence:[],next_prompt:'',watch_paths:[root]};
 const capability={id:'independent',fingerprint:'v1',decision_collaboration:{protocol:'arcorbit-decision/v1'},trigger:'Test',instructions:'Test',prompts:{start:'Test',continue:'Test',recover:'Test'},provider:{prepareAuto:async()=>({goal_version:'g',state_file:join(root,'state')}),readAuto:async()=>status}};
 let late=true,turns=0;
 const options={threadId:'same',runtimeContext:{execution_id:'e'},dynamicToolProvider:async()=>{const feedback=await store.inbox(binding);if(late){late=false;record=await store.command(binding,{action:'feedback',request_id:'late',decision_id:record.id,expected_revision:record.revision,input:{kind:'constraint',text:'Verify again'}},'user');}return {feedback};}};
 const adapter={threadId:()=> 'same',async *runTurn({options}){turns++;assert.equal(options.threadId,'same');const [item]=await store.inbox(binding);await writeFile(join(root,'verification'),'verified');assert.equal(await readFile(join(root,'verification'),'utf8'),'verified');await store.command(binding,{action:'feedback_result',request_id:'handled',decision_id:record.id,expected_revision:item.revision,input:{feedback_id:item.feedback.id,status:'handled',summary:'Reverified',evidence:['verification']}},'agent');yield {type:'agent.message',text:'Verified'};}};
 const first=await runAutoSession({projectRoot:root,resolveCapability:async()=>capability,options,agentAdapter:adapter});assert.equal(first.stop_reason,'completed');assert.equal(turns,0);assert.equal((await store.inbox(binding)).length,1);
 const [waiting]=await store.inbox(binding);
 await store.command(binding,{action:'feedback_result',request_id:'defer',decision_id:record.id,expected_revision:waiting.revision,input:{feedback_id:waiting.feedback.id,status:'recovery',summary:'External condition now restored',evidence:[]}},'agent');
 options.runtimeContext.decision_feedback_resume=true;
 const second=await runAutoSession({projectRoot:root,resolveCapability:async()=>capability,options,agentAdapter:adapter});assert.equal(second.stop_reason,'completed');assert.equal(turns,1);assert.equal((await store.inbox(binding)).length,0);
});
