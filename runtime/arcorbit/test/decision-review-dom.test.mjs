import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {createDecisionReview} from '../desktop/renderer/decision-review.mjs';
const record={id:'decision',revision:1,reason:'Choice',execution_status:'adopted',review_status:'pending',options:[{id:'a',label:'A',description:'First'},{id:'b',label:'B',description:'Second'}],recommended_option:'a',selected_option:'a',rationale:'Limited',authorization_basis:'Task',assumptions:[],missing_information:[],evidence:[],impact:'Local',correction:'Replace',feedback:[]};
function fixture(t,api){
 const dom=new JSDOM('<button id="open">Review</button>');const prior=globalThis.document;globalThis.document=dom.window.document;
 // jsdom supplies forms/events/focus, but does not implement native modal presentation.
 dom.window.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
 dom.window.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new dom.window.Event('close'));};
 t.after(()=>{globalThis.document=prior;dom.window.close();});
 const view=createDecisionReview({api});const trigger=document.querySelector('#open');view.open('task',[record],trigger);
 return {dom,view,trigger,dialog:document.querySelector('dialog'),form:()=>document.querySelector('[data-feedback]'),event:(type)=>new dom.window.Event(type,{bubbles:true,cancelable:true})};
}
async function settled(){await new Promise(resolve=>setImmediate(resolve));}
test('DOM submission saves chosen option, refreshes feedback and moves focus to replacement form',async t=>{
 let request;const f=fixture(t,{projectWorkbenchCommand:async(action,input)=>{request={action,input};return {...record,revision:2,review_status:'changes_requested',feedback:[{kind:'change',option_id:'b',status:'pending'}]};}});
 f.form().elements.kind.value='change';f.form().elements.option_id.value='b';f.form().dispatchEvent(f.event('submit'));await settled();
 assert.equal(request.action,'decision.feedback');assert.equal(request.input.input.expected_revision,1);assert.equal(request.input.input.input.option_id,'b');
 assert.match(f.dialog.textContent,/改选 B/);assert.match(f.dialog.textContent,/实际选择：A/);assert.equal(document.activeElement,f.form().querySelector('button'));
 f.dialog.close();assert.equal(document.activeElement,f.trigger);
});
test('DOM conflict preserves draft on close/reopen and binds resubmission to refreshed revision',async t=>{
 const calls=[];const f=fixture(t,{projectWorkbenchCommand:async(action,input)=>{calls.push(input);throw Error('revision conflict');}});
 f.form().elements.kind.value='constraint';f.form().elements.text.value='Keep this requirement';f.form().elements.text.dispatchEvent(f.event('input'));
 f.form().dispatchEvent(f.event('submit'));await settled();assert.match(f.dialog.textContent,/revision conflict/);
 f.dialog.close();f.view.open('task',[{...record,revision:3}],f.trigger);
 assert.equal(f.form().elements.kind.value,'constraint');assert.equal(f.form().elements.text.value,'Keep this requirement');
 f.form().dispatchEvent(f.event('submit'));await settled();assert.equal(calls[1].input.expected_revision,3);
 assert.notEqual(calls[0].request_id,calls[1].request_id);
 f.view.close();f.view.open('task',[record],f.trigger);assert.equal(f.form().elements.text.value,'');
});
test('DOM blocks duplicate submissions and ignores a response after task switch',async t=>{
 let resolve,calls=0;const f=fixture(t,{projectWorkbenchCommand:async()=>{calls++;return new Promise(r=>resolve=r);}});
 f.form().dispatchEvent(f.event('submit'));f.form().dispatchEvent(f.event('submit'));assert.equal(calls,1);
 f.view.close();f.view.open('other',[{...record,reason:'Other task'}],f.trigger);resolve({...record,revision:2,reason:'Old response'});await settled();
 assert.match(f.dialog.textContent,/Other task/);assert.doesNotMatch(f.dialog.textContent,/Old response/);assert.equal(f.form().querySelector('button').disabled,false);
});

test('DOM recovery action sends only the decision reference and is separate from feedback save',async t=>{
 const calls=[];const f=fixture(t,{projectWorkbenchCommand:async(...args)=>{calls.push(args);return {};}});
 f.dialog.close();f.view.open('task',[{...record,feedback_delivery:'recovery'}],f.trigger);
 f.dialog.querySelector('[data-resume-decision]').click();await settled();
 assert.equal(calls.length,1);assert.equal(calls[0][0],'decision.resume');assert.deepEqual(calls[0][1].input,{decision_id:'decision'});assert.match(f.dialog.textContent,/已请求恢复/);
});
