import test from 'node:test';
import assert from 'node:assert/strict';
import { productScope, scopedChatProjects, restoredSelection, syncSummary, createChatScopeController } from '../desktop/renderer/global-context.mjs';
import { createChatStateCoordinator } from '../desktop/renderer/chat-state-coordinator.mjs';

const platform={user:{id:'user'},active_workset:{id:'set',project_ids:['A','B','C']},projects:[{id:'A',local_project_id:'local-A'},{id:'B',local_project_id:'local-B'},{id:'C'}]};
test('shared cooldown collapses duplicate projections and realtime errors without hiding unrelated failures', () => {
 const errors = ['97', '108'].flatMap(project_id => ['tasks', 'tags'].map(section => ({ project_id, section, code:'rate_limited', message:'请求过于频繁，正在等待同步恢复。', retry_at:1800000000000 })));
 const snapshot = { source_errors:errors, realtime:{ projects:{97:{state:'degraded',error:errors[0].message}} } };
 const summary = syncSummary(snapshot, { errors });
 assert.equal(summary.label, '同步暂缓'); assert.equal(summary.errors.length, 1);
 assert.match(summary.errors[0], /97、108/); assert.match(summary.errors[0], /预计/);
 const denied = { project_id:'108', section:'tasks', message:'denied' };
 const mixed = syncSummary({ ...snapshot, source_errors:[...errors, denied] }, { errors:[...errors, denied] });
 assert.equal(mixed.label, '部分同步失败'); assert.equal(mixed.errors.length, 2);
 assert.match(mixed.errors[1], /产品 108.*denied/);
});
test('product scope constrains local Chat workspaces and rejects another workset',()=>{
 const locals=[{id:'local-A'},{id:'local-B'},{id:'unbound'}];
 assert.deepEqual(scopedChatProjects(locals,platform,productScope(platform,'A')).map(p=>p.id),['local-A']);
 assert.deepEqual(scopedChatProjects(locals,platform,productScope(platform,'C')),[]);
 assert.equal(productScope(platform,'removed').projectId,'all');
 assert.deepEqual(productScope({...platform,active_workset:{id:'empty',project_ids:[]}}).projectIds,[]);
 assert.equal(restoredSelection([{id:'1'},{id:'2'}],'1','2'),'1');
 assert.equal(restoredSelection([{id:'2'}],'1','2'),'2');
});
test('global sync never masks a failed source with a successful task timestamp',()=>{
 const snap={source_status:'healthy',synced_at:'2026-09-18T00:00:00Z',realtime:{projects:{A:{state:'degraded',error:'offline'}}}};
 const summary=syncSummary(snap,{errors:[{section:'feedback',message:'denied'}]});
 assert.equal(summary.label,'部分同步失败');assert.equal(summary.time,snap.synced_at);assert.equal(summary.errors.length,2);
 assert.equal(syncSummary(snap,{}, {authenticated:false}).label,'未登录');
 assert.equal(syncSummary(snap,{}, {syncing:true}).label,'正在同步…');
});

test('Chat restores per-scope sessions and unsent drafts without interrupting or reassigning sessions',async()=>{
 let selected='a1',draft={project_id:'local-A',text:''};const sessions=[{id:'a1',project_id:'local-A',draft:'',status:'running'},{id:'b1',project_id:'local-B',draft:''}];
 const projects=[{id:'local-A'},{id:'local-B'}],calls=[];
 const snapshot=()=>({projects,sessions,selected_session_id:selected,messages:selected?[{id:selected,content:selected}]:[],draft:selected?{project_id:sessions.find(s=>s.id===selected).project_id,text:sessions.find(s=>s.id===selected).draft}:draft});
 const api={async createChat(input){calls.push(['draft',input]);if(input.session_id){sessions.find(s=>s.id===input.session_id).draft=input.text;}else{selected='';draft={...input};}return snapshot();},async selectChat({session_id}){selected=session_id;return snapshot();},async chatSnapshot(){return snapshot();},async interruptChat(){throw Error('scope must not stop a turn');},async sendChatMessage(){throw Error('scope must not send');},async deleteChat(){},async renameChat(){},async decideChatApproval(){}};
 const coordinator=createChatStateCoordinator({api,createRequestId:()=> 'request',delayMs:10000});await coordinator.initialize(snapshot());
 let scope=productScope(platform,'A');const storage=new Map();const controller=createChatScopeController({coordinator,getScope:()=>scope,getProjects:()=>scopedChatProjects(projects,platform,scope),defaults:()=>({}),storage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)}});
 await controller.reconcile();coordinator.setDraft('A session draft');controller.capture();scope=productScope(platform,'B');await controller.reconcile();
 assert.equal(coordinator.getState().owner.project_id,'local-B');assert.equal(coordinator.getState().owner.session_id,'');
 coordinator.setDraft('B unsent');controller.capture();scope=productScope(platform,'A');await controller.reconcile();
 assert.equal(coordinator.getState().owner.session_id,'a1');assert.equal(coordinator.getState().draft,'A session draft');
 scope=productScope(platform,'B');await controller.reconcile();assert.equal(coordinator.getState().draft,'B unsent');
 controller.capture();scope=productScope(platform,'C');await controller.reconcile();assert.equal(coordinator.getState().owner.project_id,'');assert.equal(coordinator.getState().draft,'');
 scope=productScope(platform,'B');await controller.reconcile();assert.equal(coordinator.getState().draft,'B unsent');await coordinator.flushDraft();
 assert.equal(sessions[0].status,'running');assert.deepEqual(sessions.map(s=>s.project_id),['local-A','local-B']);

 await controller.selectDirectSession('a1',()=>true);
 assert.equal(controller.hasDirectSession('a1'),true);
 await coordinator.refresh();
 await controller.reconcile();
 assert.equal(coordinator.getState().owner.session_id,'a1');
 assert.deepEqual(JSON.parse(storage.get('arcorbit:chat-scope:'+scope.key)),{session_id:'',project_id:'local-B'});
 scope=productScope(platform,'C');await controller.reconcile();
 assert.equal(controller.hasDirectSession('a1'),false);
 scope=productScope(platform,'B');await controller.reconcile();
 assert.equal(coordinator.getState().draft,'B unsent');
});

test('global runtime navigation opens the target Chat within the existing workset and scope',async()=>{
 const {readFile}=await import('node:fs/promises'),{default:vm}=await import('node:vm');
 const source=await readFile(new URL('../desktop/renderer/renderer.js',import.meta.url),'utf8');
 const start=source.indexOf("document.getElementById('globalRuntimeObjects').addEventListener");
 const code=source.slice(start,source.indexOf("  document.getElementById('globalOpenAutomation')",start));
 let listener,request;const calls=[],menu={open:true};
 vm.runInNewContext(code,{document:{getElementById:id=>id==='globalRuntimeObjects'?{addEventListener:(_event,fn)=>listener=fn}:menu},runAction:fn=>(request=fn()),globalScope:()=>({key:'first:A'}),globalScopeEpoch:1,taskChatOpenVersion:0,changeGlobalScope:async(...args)=>calls.push(['scope',...args]),openWorkTaskChat:async (task,_draft,options)=>calls.push(['chat',task.id,task.project_id,options.direct,options.isCurrent()])});
 listener({target:{closest:()=>({dataset:{globalProject:'B',globalTask:'task-B'}})}});await request;
 assert.deepEqual(calls,[['chat','task-B','B',true,true]]);assert.equal(menu.open,false);
});
