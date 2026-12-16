import test from 'node:test';
import assert from 'node:assert/strict';
import {createChatPageTabs} from '../desktop/renderer/chat-page-tabs.mjs';
function fixture(){
 let state={owner:{project_id:'p',session_id:'a'},draft:'',native_context:{refs:[]},configuration:{}};
 const saved=new Map();let tabs;
 const coordinator={getState:()=>state,flushDraft:async()=>{saved.set(state.owner.session_id,structuredClone(state));},setDraft:v=>state.draft=v,setNativeContext:v=>state.native_context=v,
 async newDraft(project){state={...state,owner:{project_id:project,session_id:''},draft:'',native_context:{refs:[]}};tabs.sync();},
 async selectSession(id){await this.flushDraft();state=saved.get(id)||{...state,owner:{project_id:'p',session_id:id},draft:'',native_context:{refs:[]}};tabs.sync();}};
 tabs=createChatPageTabs({coordinator,getTitle:()=>state.owner.session_id||'New',changed(){}});tabs.sync();return {tabs,coordinator,get state(){return state;}};
}
test('preview replacement, retained chat and draft restoration do not create extra tabs',async()=>{
 const f=fixture(),t=f.tabs;const a=t.current();t.retain(a);f.state.draft='a draft';
 await t.newPage('p',{});const draft=t.current();f.state.draft='unsent draft';f.state.native_context.refs.push({id:'file'});t.retain(draft);
 await t.select(a);assert.equal(f.state.draft,'a draft');await t.select(draft);assert.equal(f.state.draft,'unsent draft');assert.equal(f.state.native_context.refs[0].id,'file');
 await t.newPage('p',{});const temp=t.current();await t.newPage('p',{});assert.equal(t.list().length,3);assert.ok(!t.list().some(p=>p.id===temp));
 await t.close(draft);assert.equal(t.list().length,2);assert.equal(f.state.draft,'');
});
test('sending adopts the same retained page, closing active chooses another page',async()=>{
 const f=fixture(),t=f.tabs;await t.newPage('p',{});const id=t.current();t.retain(id);f.state.owner.session_id='sent';t.sync();assert.equal(t.current(),id);assert.equal(t.list()[0].session,'sent');
 await t.newPage('p',{});const newer=t.current();await t.close(newer);assert.equal(t.current(),id);assert.equal(t.list().length,1);
});
test('returning an inactive retained chat to preview activates it and replaces the previous preview',async()=>{
 const f=fixture(),t=f.tabs,id=t.current();await t.retain(id);await t.newPage('p',{});await t.retain(id);assert.equal(t.current(),id);assert.equal(t.list().length,1);assert.equal(t.list()[0].retained,false);assert.equal(f.state.owner.session_id,'a');
});
