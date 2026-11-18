import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {parseHTML} from 'linkedom';
import {createChatWorkSurface} from '../desktop/renderer/chat-work-surface.mjs';
const tick=()=>new Promise(r=>setTimeout(r,0));
function fixture(){
 const {document,window}=parseHTML(readFileSync(new URL('../desktop/renderer/index.html',import.meta.url),'utf8'));
 globalThis.document=document;globalThis.window=window;
 Object.defineProperty(window.HTMLSelectElement.prototype,'value',{configurable:true,get(){return this.querySelector('option[selected]')?.value||''},set(v){for(const o of this.querySelectorAll('option'))o.toggleAttribute('selected',o.value===v)}});
 let session={id:'S',task_id:'T',status:'completed'},projects=[{id:'P',name:'Project'}],detail={task:{id:'T',state:'pending_review'},scene:{revision:3},executions:[],history:[]};
 const calls=[],selected=[];let pending;
 const coordinator={flushDraft:async()=>calls.push('flush'),selectSession:async id=>selected.push(id),refresh:async()=>{},getState:()=>({draft:'keep'})};
 const api={chatNativeCatalog:async q=>({tasks:[{id:'T',title:'Task',content:'Task goal',is_mine:true,state:'pending_review'},{id:'D',title:'Without messages',content:'direct',state:'completed'}]}),projectWorkbenchDetail:async()=>structuredClone(detail),chatNativeOpen:async()=>pending?await pending:{session_id:'S'},projectWorkbenchCommand:async(action,input)=>calls.push({action,input})};
 const surface=createChatWorkSurface({api,coordinator,getProjects:()=>projects,getSession:()=>session,onCreateTask:async(project,trigger)=>calls.push({create:project,trigger}),render(){}});
 surface.render();return {document,window,surface,calls,selected,api,setSession:s=>{session=s;surface.render()},setDetail:d=>detail=d,setPending:p=>pending=p};
}
test('list tabs and filters do not change the conversation or grant Auto',async()=>{
 const h=fixture();await tick();h.document.querySelector('[data-mode=tasks]').click();await tick();
 assert.equal(h.document.getElementById('chatSessionList').hidden,true);
 assert.equal(h.document.querySelectorAll('[data-task]').length,2);
 assert.equal(h.document.querySelector('.chat-work-filters'),null);
 assert.equal(h.document.querySelector('.chat-work-create'),null);
 assert.equal(h.selected.length,0);assert.equal(h.calls.length,0);
 h.document.querySelector('[data-mode=chat]').click();assert.equal(h.document.getElementById('chatSessionList').hidden,false);
});
test('explicit Auto start uses current task revision and one command despite double click',async()=>{
 const h=fixture();await tick();let finish;h.api.projectWorkbenchCommand=(action,input)=>{h.calls.push({action,input});return new Promise(r=>finish=r)};
 const button=h.document.querySelector('[data-auto]');assert.equal(button.textContent,'交给 Auto');button.click();button.click();await tick();
 assert.equal(h.calls.filter(c=>c.action).length,1);const command=h.calls.find(c=>c.action);assert.equal(command.action,'auto.start');assert.equal(command.input.task_id,'T');assert.equal(command.input.expected_revision,3);
 finish();await tick();
});
test('late task opening never overrides a newer conversation selection',async()=>{
 const h=fixture();let finish;h.setPending(new Promise(r=>finish=r));h.document.querySelector('[data-mode=tasks]').click();await tick();
 h.document.querySelector('[data-task]').click();await tick();h.setSession({id:'other',status:'completed'});finish({session_id:'old'});await tick();assert.equal(h.selected.length,0);
});
test('pending is not inferred to mean queued; active Auto exposes pause',async()=>{
 const h=fixture();h.setDetail({task:{state:'pending'},scene:{revision:1},executions:[],history:[],queued:false});h.surface.refresh();await tick();assert.equal(h.document.querySelector('[data-auto]').dataset.auto,'auto.start');
 h.setDetail({task:{state:'in_progress'},scene:{revision:2},executions:[{phase:'running'}],history:[]});h.surface.refresh();await tick();assert.equal(h.document.querySelector('[data-auto]').dataset.auto,'auto.pause');
});
test('completed task does not offer resume from an older failed execution',async()=>{
 const h=fixture();h.setDetail({task:{state:'completed'},scene:{revision:4},executions:[],history:[{status:'completed'},{status:'failed'}]});h.surface.refresh();await tick();assert.equal(h.document.querySelector('[data-auto]'),null);
 h.setDetail({task:{state:'pending'},scene:{revision:5},executions:[],history:[{status:'completed'},{status:'failed'}]});h.surface.refresh();await tick();assert.equal(h.document.querySelector('[data-auto]').dataset.auto,'auto.start');
});

test('task projects use five-row preview and shared creation without executing',async()=>{
 const h=fixture();h.api.chatNativeCatalog=async()=>({tasks:Array.from({length:12},(_,i)=>({id:String(i),title:'Task '+i,content:'goal',state:'pending_review'}))});
 h.document.querySelector('[data-mode=tasks]').click();await tick();
 assert.equal(h.document.querySelectorAll('[data-task]').length,5);
 assert.equal(h.document.querySelector('[data-task] small'),null);
 h.document.querySelector('[data-task-history]').click();assert.equal(h.document.querySelectorAll('[data-task]').length,10);
 h.document.querySelector('[data-task-project-toggle]').click();assert.equal(h.document.querySelectorAll('[data-task]').length,0);
 h.document.querySelector('[data-task-project-toggle]').click();assert.equal(h.document.querySelectorAll('[data-task]').length,10);
 h.document.querySelector('[data-create]').click();await tick();assert.equal(h.calls.find(c=>c.create)?.create,'P');assert.equal(h.selected.length,0);assert.equal(h.calls.filter(c=>c.action).length,0);
});
test('unreviewed discussion blocks Auto and offers an ordinary Chat reconciliation',async()=>{
 const h=fixture();h.setDetail({task:{state:'pending_review'},scene:{revision:2},executions:[],history:[],brief:{ready:false,reason:'最新讨论未核对'}});
 h.surface.refresh();await tick();assert.equal(h.document.querySelector('[data-auto]').disabled,true);assert.ok(h.document.querySelector('[data-brief-review]'));
});


test('event bursts keep at most one detail request active and replay one refresh',async()=>{
 const h=fixture();await tick();let calls=0,active=0,max=0;const pending=[];
 h.api.projectWorkbenchDetail=()=>{calls++;active++;max=Math.max(max,active);return new Promise(resolve=>pending.push(()=>{active--;resolve({scene:{revision:1},executions:[],history:[]});}));};
 for(let i=0;i<100;i++)h.surface.refresh();
 await tick();
 assert.equal(calls,1);pending.shift()();await tick();assert.equal(calls,2);assert.equal(max,1);
 pending.shift()();await tick();assert.equal(calls,2);
});

test('detail coalescing discards the old session and recovers after a failed read',async()=>{
 const h=fixture();await tick();const pending=[],requested=[];
 h.api.projectWorkbenchDetail=taskId=>{requested.push(taskId);return new Promise((resolve,reject)=>pending.push({resolve,reject}));};
 h.surface.refresh();h.setSession({id:'new',task_id:'new-task',status:'completed'});
 pending.shift().resolve({scene:{revision:1},executions:[{phase:'running'}]});await tick();
 assert.deepEqual(requested,['T','new-task']);assert.equal(h.document.querySelector('[data-auto]'),null);
 pending.shift().reject(new Error('offline'));await tick();assert.match(h.document.getElementById('chatAutoControls').textContent,/offline/);
 h.surface.refresh();pending.shift().resolve({task:{state:'pending_review'},scene:{revision:2},executions:[],history:[]});await tick();
 assert.equal(h.document.querySelector('[data-auto]').dataset.auto,'auto.start');
});

test('stopped in-progress task displays separate business and runtime states with resume',async()=>{
 const h=fixture();h.setDetail({task:{state:'in_progress'},scene:{revision:2},executions:[],history:[{status:'cancelled',history_id:'E'}]});h.surface.refresh();await tick();
 assert.match(h.document.getElementById('chatAutoControls').textContent,/任务进行中.*Auto 已停止/);
 assert.equal(h.document.querySelector('[data-auto]').dataset.auto,'auto.resume');assert.equal(h.document.querySelector('[data-auto]').disabled,false);
});
test('backend control and reason are authoritative; deferred request remains cancellable during discussion',async()=>{
 const h=fixture();h.setSession({id:'S',task_id:'T',status:'running'});
 h.setDetail({task:{state:'pending_review'},scene:{revision:2},auto_control:{label:'Auto 等待本轮结束',action:'auto.cancel_request',action_label:'取消启动',enabled:true}});h.surface.refresh();await tick();
 assert.equal(h.document.querySelector('[data-auto]').disabled,false);assert.equal(h.document.querySelector('[data-auto]').dataset.auto,'auto.cancel_request');
 h.setDetail({task:{state:'in_progress'},scene:{revision:3},auto_control:{label:'Auto 未运行',action:'auto.resume',action_label:'继续 Auto',enabled:false,reason:'只有分配给自己的事情可以在此设备 Auto。'}});h.surface.refresh();await tick();
 assert.equal(h.document.querySelector('[data-auto]').disabled,true);assert.match(h.document.getElementById('chatAutoControls').textContent,/分配给自己/);
});

test('recovery renders its startup error alongside an enabled retry button', async () => {
  const h = fixture();
  h.setDetail({ task: { state: 'in_progress' }, scene: { revision: 2 }, auto_control: {
    status: 'recovery', label: 'Auto 等待恢复', action: 'auto.resume', action_label: '重试 Auto',
    enabled: true, notice: 'Auto capability changed; explicit recovery is required.'
  } });
  h.surface.refresh(); await tick();
  assert.match(h.document.getElementById('chatAutoControls').textContent, /Auto 等待恢复.*重试 Auto.*Auto capability changed/);
  assert.equal(h.document.querySelector('[data-auto]').disabled, false);
});
