import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createDecisionStore} from '../src/auto/decision-store.mjs';
const binding={account_scope:'a',project_id:'p',task_id:'t',execution_id:'e',thread_id:'thread',goal_version:'goal',capability_id:'non-ledger',capability_fingerprint:'fp'};
const create={action:'create',request_id:'create',expected_revision:0,input:{reason:'Choice needed',authorization_basis:'Authorized reversible implementation',rationale:'Existing pattern',options:[{id:'a',label:'A',description:'First'},{id:'b',label:'B',description:'Second'}],recommended_option:'a',selected_option:'a',assumptions:[],missing_information:[],evidence:[],impact:'Local change',correction:'Replace implementation',execution_status:'proposed'}};
async function fixture(t) {const dataDir=await mkdtemp(join(tmpdir(),'decisions-'));t.after(()=>rm(dataDir,{recursive:true,force:true}));return {dataDir,store:createDecisionStore({dataDir})};}
test('non-ledger provider records before adoption; user feedback survives restart and needs verified handling',async t=>{
 const {dataDir,store}=await fixture(t);let r=await store.command(binding,create,'agent');
 assert.equal(r.execution_status,'proposed');
 r=await store.command(binding,{action:'execution',request_id:'adopt',expected_revision:r.revision,decision_id:r.id,input:{status:'adopted',summary:'Implemented A',evidence:['change']}},'agent');
 r=await store.command(binding,{action:'feedback',request_id:'change',expected_revision:r.revision,decision_id:r.id,input:{kind:'change',option_id:'b'}},'user');
 assert.equal(r.selected_option,'a');assert.equal(r.feedback[0].status,'pending');
 const restarted=createDecisionStore({dataDir});assert.equal((await restarted.inbox(binding)).length,1);
 const result={action:'feedback_result',request_id:'handled',expected_revision:r.revision,decision_id:r.id,input:{feedback_id:r.feedback[0].id,status:'handled',summary:'Changed and verified B',selected_option:'b',evidence:['test-result']}};
 r=await restarted.command(binding,result,'agent');assert.equal(r.selected_option,'b');assert.equal((await restarted.inbox(binding)).length,0);
 assert.deepEqual(await restarted.command(binding,result,'agent'),r);
 assert.equal((await restarted.list('other','p','t')).length,0);
 assert.equal((await restarted.inbox({...binding,capability_fingerprint:'changed'})).length,0);
 assert.equal((await restarted.list('a','p','t')).length,1);
});
test('concurrent stale writes, actor forgery and changed replay are rejected',async t=>{
 const {store}=await fixture(t);const r=await store.command(binding,create,'agent');
 const command={action:'feedback',request_id:'one',expected_revision:r.revision,decision_id:r.id,input:{kind:'accept'}};
 await assert.rejects(store.command(binding,command,'agent'),/Only the user/);
 const results=await Promise.allSettled([store.command(binding,command,'user'),store.command(binding,{...command,request_id:'two'},'user')]);
 assert.equal(results.filter(x=>x.status==='fulfilled').length,1);assert.match(results.find(x=>x.status==='rejected').reason.message,/revision conflict/);
 await assert.rejects(store.command(binding,{...command,input:{kind:'constraint',text:'Different'}},'user'),/reused/);
 await assert.rejects(store.command({...binding,execution_id:'other'},{...command,request_id:'foreign'},'user'),/binding changed/);
});
test('failed persistence does not return a success or consume request',async()=>{
 let db={};let fail=true;
 const storage={read:async()=>structuredClone(db),mutate:async(scope,fn)=>{const draft=structuredClone(db);const result=fn(draft);if(fail)throw Error('disk failed');db=draft;return result;}};
 const store=createDecisionStore({storage});await assert.rejects(store.command(binding,create,'agent'),/disk failed/);assert.equal((await store.list('a','p','t')).length,0);
 fail=false;await store.command(binding,create,'agent');assert.equal((await store.list('a','p','t')).length,1);
});
test('a late result cannot overwrite a newer handled choice, even with equal timestamps',async t=>{
 const {dataDir}=await fixture(t);const store=createDecisionStore({dataDir,now:()=> '2026-11-18T00:00:00Z'});
 let r=await store.command(binding,create,'agent');
 for(const [request_id,option_id] of [['first','a'],['second','b']])r=await store.command(binding,{action:'feedback',request_id,decision_id:r.id,expected_revision:r.revision,input:{kind:'change',option_id}},'user');
 const first=r.feedback[0].id,second=r.feedback[1].id;
 r=await store.command(binding,{action:'feedback_result',request_id:'second-done',decision_id:r.id,expected_revision:r.revision,input:{feedback_id:second,status:'handled',summary:'B verified',selected_option:'b',evidence:['verification']}},'agent');
 await assert.rejects(store.command(binding,{action:'feedback_result',request_id:'first-done',decision_id:r.id,expected_revision:r.revision,input:{feedback_id:first,status:'handled',summary:'A verified',selected_option:'a',evidence:['verification']}},'agent'),/newer feedback/);
 assert.equal((await store.list('a','p','t'))[0].selected_option,'b');assert.equal((await store.inbox(binding)).length,1);
});

test('user acceptance belongs to the reviewed choice and cannot approve a different result',async t=>{
 const {store}=await fixture(t);let r=await store.command(binding,create,'agent');
 r=await store.command(binding,{action:'feedback',request_id:'accept-a',expected_revision:r.revision,decision_id:r.id,input:{kind:'accept'}},'user');
 assert.equal(r.feedback[0].option_id,'a');
 r=await store.command(binding,{action:'feedback_result',request_id:'result-b',expected_revision:r.revision,decision_id:r.id,input:{feedback_id:r.feedback[0].id,status:'handled',selected_option:'b',summary:'Actual choice changed',evidence:['verification']}},'agent');
 assert.equal(r.review_status,'pending');assert.equal(r.selected_option,'b');
 const empty=await store.command(binding,{...create,request_id:'empty',input:{...create.input,selected_option:null,execution_status:'waiting'}},'agent');
 await assert.rejects(store.command(binding,{action:'feedback',request_id:'accept-empty',expected_revision:empty.revision,decision_id:empty.id,input:{kind:'accept'}},'user'),/No selected option/);
});
