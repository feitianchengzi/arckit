import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createDesktopStore} from '../src/desktop/desktop-store.mjs';
import {createChatCoordinator} from '../src/chat-coordinator.mjs';
import {createChatNative} from '../src/chat-native.mjs';
import {createChatConsultations} from '../src/chat-consultations.mjs';
import {createProjectWorkbench} from '../src/workbench/coordinator.mjs';
import {acquireTaskTurn} from '../src/workbench/task-turn-lock.mjs';
import {createReleaseCoordinator} from '../src/release/release-coordinator.mjs';
import {listWorkspaceFiles} from '../src/release/workspace-files.mjs';
import {createScheduledTaskService} from '../src/scheduling/service.mjs';
import {createScheduledTaskManagement} from '../src/scheduling/management.mjs';
async function fixture(t,{productPlatform,autoAssociate=false,accountId=7,consultationPlatform,withRelease=false,releaseAdapter,releaseSkills,confirm=async()=>true,scheduling=false}={}){
 const root=await mkdtemp(join(tmpdir(),'chat-native-'));await writeFile(join(root,'README.md'),'file context');
 const db=createDesktopStore({dataDir:root,runsDir:join(root,'runs'),storePath:join(root,'store.json')});
 await db.updateStore(s=>{s.projects.push({id:'local',name:'Project',path:root});s.automation.project_bindings={p:'local'};return s});
 const bindings=new Map(),calls=[];let account='account:'+accountId,counter=0,operation=async()=>{},result,turnError,latestOptions;
 const work={projects:[{id:'p',name:'Project',current_user_id:'7'}],project_catalog:[{id:'p',name:'Project',current_user_id:'7'}],tasks:[{id:'1',project_id:'p',content:'existing',state:'pending_review',priority:0,executor_id:'7'},{id:'foreign',project_id:'other',content:'secret',state:'pending'}],errors:[]};
 const runtime={active_executions:[],queue:[],execution_history:[]};
 const runManager={readDesktopStore:db.readStore,updateDesktopStore:db.updateStore,getSettings:async()=>({codex:{chat:{model:'test',reasoning_effort:'high'}}}),listSessions:async id=>(await db.readStore()).sessions[id]||[],listProjects:async()=>(await db.readStore()).projects,listRuns:async()=>[],getTaskThreadBinding:async(p,id)=>bindings.get(String(id)),bindTaskThread:async(p,id,b)=>{if(bindings.has(String(id)))assert.equal(bindings.get(String(id)).threadId,b.threadId);bindings.set(String(id),b)},createSession:async(p,input)=>{const s={...input,id:'TASK-'+(++counter),project_id:p,status:'completed',created_at:new Date().toISOString()};await db.updateStore(d=>{(d.sessions[p] ||= []).push(s);d.messages[s.id]=[];return d});return s}};
 const workSync={getSnapshot:async()=>structuredClone(work),reconcile:async()=>structuredClone(work),
  updateTask:async(id,changes,options)=>{
   calls.push({action:'task.write',changes,options});
   const task=work.tasks.find(item=>item.id===id);
   if(options.expected)assert.deepEqual(options.expected,{project_id:task.project_id,state:task.state,content:task.content});
   return Object.assign(task,changes);
  }};
 const platform={executeAction:async(action,input)=>{calls.push({action,input});if(action==='task.attachments.list')return [];if(action==='task.create'){const task={...input,id:String(2+work.tasks.length)};work.tasks.push(task);return task}if(action==='task.update'){const task=work.tasks.find(t=>t.id===input.task_id);if(input.expected)assert.equal(input.expected.content,task.content);Object.assign(task,input);return task}}};
 const automation={getSnapshot:async()=>runtime,maybeStartNext:async()=>{}};
 const scene=async()=>({skills:[],fingerprint:'same'});let native,workbench;
 const chat=createChatCoordinator({runManager,getCodexExecutable:()=>({command:'test',pathEntries:[]}),acceptedSessionKinds:['chat','automation-task'],authorizeSession:s=>native.authorizeSession(s),getTurnContext:i=>native.turnContext(i),onTurnSettled:async({sessionId,requestId,cancelled})=>{await native.settled(sessionId);await workbench.settleChat({sessionId,requestId,cancelled})},createAdapter:()=>({async *runTurn({options,prompt}){latestOptions=options;latestOptions.testPrompt=prompt;await options.onThreadBound({threadId:options.threadId||'THREAD-'+(++counter)});yield {type:'codex.turn.started',turn_id:'TURN-'+counter};try{result=await operation(options)}catch(e){turnError=e;throw e}yield {type:'codex.turn.completed'}},async close(){},async interrupt(){}})});
 workbench=createProjectWorkbench({dataDir:join(root,'scenes'),runManager,workSync,platform,automation,getAccountScope:async()=>account,chatCoordinator:chat,getCodexExecutable:()=>({command:'test'}),resolveSceneSkills:scene});
 let consultations=null;
 if(consultationPlatform){
  runManager.readDesktopChatMetadata=db.readChatMetadata;
  runManager.updateDesktopChatMetadata=db.updateChatMetadata;
  consultations=createChatConsultations({platform:consultationPlatform,runManager,getAccountScope:async()=>account,confirm});
 }
 const release=withRelease ? createReleaseCoordinator({dataDir:join(root,'release-state'),
  getPlatform:async()=>({projects:[{id:'p',name:'Project',local_project_path:root}]}),
  getAccountScope:async()=>account,getSettings:runManager.getSettings,getCodexExecutable:()=>'codex',createAdapter:releaseAdapter,resolveSceneSkills:releaseSkills,confirm}) : null;
 const scheduledService=scheduling ? createScheduledTaskService({dataDir:join(root,'schedules'),clock:()=>Date.parse('2026-12-07T00:00:00Z')}) : null;
 const scheduledPlans=scheduling ? createScheduledTaskManagement({service:scheduledService,getContext:async()=>({scope:account,
  projects:[{id:'p',name:'Project',workspace_id:'local'}]})}) : null;
 native=createChatNative({productPlatform,release:release?.projectTool,autoAssociate,consultations,runManager,workSync,workbench,automation,chat,getAccountScope:async()=>account,resolveSceneSkills:scene,scheduledPlans});
 t.after(async()=>{await chat.close();await native.close();await workbench.close();await release?.close();await rm(root,{recursive:true,force:true})});
 async function send(session_id,fn,extra={},approvalDecision){
  operation=fn;
  result=turnError=undefined;
  const started=await chat.send({session_id,project_id:'local',text:'request',client_request_id:'request-'+(++counter),...extra});
  const id=started.selected_session_id;
  for(let i=0;i<100;i++){
   await new Promise(resolve=>setTimeout(resolve,10));
   const snapshot=await chat.getSnapshot({session_id:id});
   const status=snapshot.sessions.find(session=>session.id===id)?.status;
   const approval=snapshot.pending_approvals.find(message=>message.session_id===id && (message.approval_method==='publication.maintenance'||message.approval_method.startsWith('feedback.')));
   if(approvalDecision && approval){
    await chat.decideApproval({session_id:id,request_id:approval.approval_request_id,decision:approvalDecision});
   }else if(!['starting','running'].includes(status)){
    return {id,result,error:turnError,snapshot};
   }
  }
  throw Error('turn timeout');
 }
 const call=(options,args)=>options.dynamicToolProvider({tool:'arcorbit_todo',arguments:args});
 return {chat,native,workbench,consultations,release,runManager,db,work,runtime,automation,bindings,calls,send,call,scheduledPlans,scheduledService,setAccount:v=>account=v,getOptions:()=>latestOptions,setOperation:fn=>operation=fn};
}
test('Chat presents consultation instructions as conditional guidance for the current task', async t => {
 const f = await fixture(t, {consultationPlatform:{}});
 const text = '整理本地发布方式。历史案例提到协同请求 #123，请根据现有材料总结。';
 const result = await f.send('', async () => {}, {text});
 assert.ifError(result.error);
 const prompt = f.getOptions().testPrompt;
 assert.ok(prompt.startsWith(text));
 assert.match(prompt, /以下仅为同事协同的操作约束/);
 assert.match(prompt, /仅当用户明确要求开展或查看同事协同、当前任务确实需要使用某个具体协同请求，或上下文确认当前任务正续接同一已启动的协同事项时，才调用 arcorbit_consultation/);
 assert.match(prompt, /工具名称、通用规则、当前任务无需使用的请求引用和历史案例均属于背景信息/);
 assert.match(prompt, /处理已有请求时，先读取相关请求。发起新协同可直接进入创建流程/);
 assert.match(prompt, /仅在用户要求查看列表，或确实需要通过列表定位当前任务相关的请求时，才调用 list/);
 assert.match(prompt, /仅在用户本轮明确要求请同事、发送回复或结束协同时，才引用本轮授权原文请求对应的共享写入，由桌面预览并请用户确认/);
 assert.match(prompt, /讨论、草拟和收到回复可在本地处理/);
});

test('ordinary Chat provides context guidance without automatically loading or changing the active brief', async t => {
 const f = await fixture(t);
 const free = await f.send('', async () => {}, {text:'继续讨论项目里的长期约定'});
 assert.ifError(free.error);
 assert.match(f.getOptions().testPrompt, /判断后续谁需要恢复它、在什么范围内有效/);
 assert.match(f.getOptions().testPrompt, /尚无主待办/);
 assert.doesNotMatch(f.getOptions().testPrompt, /读取最新待办/);

 const brief = '保留筛选。';
 f.work.tasks[0].content = brief;
 const {session_id} = await f.native.openTask({project_id:'local',task_id:'1'});
 const linked = await f.send(session_id, async () => {}, {text:'也支持按时间排序。'});
 assert.ifError(linked.error);
 const {testPrompt} = f.getOptions();
 assert.match(testPrompt, /同一对话已有充分上下文时，沿用仍适用的要求和决定/);
 assert.match(testPrompt, /准备更新正文、正式交接时，读取最新待办/);
 assert.match(testPrompt, /保留仍有效的旧要求和必要引用/);
 assert.match(testPrompt, /替换关系不明确时，保留原要求并标明待确认的问题/);
 assert.ok(!testPrompt.includes(brief), 'ordinary turns do not inject the todo body');
 assert.equal(f.work.tasks[0].content, brief);
 assert.equal(f.calls.length, 0, 'ordinary guidance does not create, update or review a todo');
});

test('real bridge creates related todo without rebinding, associates whole thread and restores hidden identity',async t=>{
 const f=await fixture(t);
 let a=await f.send('',o=>f.call(o,{action:'create',content:'another',request_id:'other'}));assert.equal(a.error,undefined);const id=a.id,other=a.result.task.id;
 assert.equal(a.snapshot.sessions.find(s=>s.id===id).task_id,'');assert.equal((await f.native.catalog({project_id:'local',session_id:id})).tasks.find(t=>t.id===other).session_id,'');const originalTitle=a.snapshot.sessions.find(s=>s.id===id).title;assert.equal((await f.native.catalog({project_id:'local',session_id:id})).tasks.find(t=>t.id===other).source_session_id,id);
 await f.chat.createDraft({session_id:id,text:'unsent',native_context:{capability:{id:'create',kind:'native',label:'创建待办'},refs:[]}});
 a=await f.send(id,o=>f.call(o,{action:'create',content:'main',request_id:'main',associate:true}),{preserve_draft:true});assert.equal(a.error,undefined);const main=a.result.task.id,thread=f.bindings.get(main).threadId;
 assert.equal(a.snapshot.draft.text,'unsent');assert.equal(a.snapshot.sessions.find(s=>s.id===id).task_id,main);assert.equal(a.snapshot.sessions.find(s=>s.id===id).title,originalTitle);assert.equal((await f.native.catalog({project_id:'local',session_id:id})).tasks.find(t=>t.id===main).title,'main');
 a=await f.send(id,o=>f.call(o,{action:'create',content:'main',request_id:'main',associate:true}));assert.equal(a.result.already_associated,true);assert.equal(f.calls.filter(x=>x.action==='task.create').length,2);
 assert.equal((await f.native.openTask({project_id:'local',task_id:main})).session_id,id);await f.chat.delete({session_id:id});assert.ok(!(await f.chat.getSnapshot()).sessions.some(s=>s.id===id));
 assert.equal((await f.native.openTask({project_id:'local',task_id:main})).session_id,id);assert.equal(f.bindings.get(main).threadId,thread);
 const otherSession=await f.native.openTask({project_id:'local',task_id:other});assert.notEqual(otherSession.session_id,id);assert.equal((await f.chat.getSnapshot({session_id:otherSession.session_id})).sessions.find(s=>s.id===otherSession.session_id).source_session_id,id);
 await assert.rejects(f.getOptions().dynamicToolProvider({tool:'arcorbit_todo',arguments:{action:'list'}}),/expired|失效|过期/);
});
test('same task discussion identity is shared with Thing; read/write enforce project/version/owner/account boundaries',async t=>{
 const f=await fixture(t);const opened=await f.native.openTask({project_id:'local',task_id:'1'});
 let a=await f.send(opened.session_id,o=>f.call(o,{action:'read',task_id:'1'}));assert.equal(a.error,undefined);const v=a.result.task.version;
 a=await f.send(opened.session_id,o=>f.call(o,{action:'update',task_id:'1',version:v,content:'new goal'}));assert.equal(a.error,undefined);assert.equal(f.work.tasks[0].content,'new goal');
 a=await f.send(opened.session_id,o=>f.call(o,{action:'update',task_id:'1',version:v,content:'stale'}));assert.match(a.error.message,/版本/);assert.equal(f.work.tasks[0].content,'new goal');
 a=await f.send(opened.session_id,o=>f.call(o,{action:'read',task_id:'foreign'}));assert.match(a.error.message,/项目/);
 a=await f.send(opened.session_id,o=>o.dynamicToolProvider({tool:'arcorbit_call',arguments:{action:'task.update',input:{content:'bypass'}}}));assert.match(a.error.message,/读取版本/);assert.equal(f.work.tasks[0].content,'new goal');
 const detail=await f.workbench.detail('1');assert.equal(detail.session.id,opened.session_id);
 const release=acquireTaskTurn('local','1','other');t.after(release);a=await f.send(opened.session_id,()=>assert.fail('must not start'));assert.match(a.snapshot.sessions.find(s=>s.id===opened.session_id).error,/已有 Agent/);release();
 f.setAccount('account:8');await assert.rejects(f.chat.send({session_id:opened.session_id,text:'secret',client_request_id:'cross'}),/账号/);assert.ok(!(await f.chat.getSnapshot()).sessions.some(s=>s.id===opened.session_id));
});
test('first-turn context is snapshotted and references cannot escape project; catalogue reflects real files',async t=>{
 const f=await fixture(t);const cat=await f.native.catalog({project_id:'local'});assert.ok(cat.files.some(f=>f.path==='README.md'));assert.ok(!cat.tasks.some(t=>t.id==='foreign'));
 const native_context={capability:{kind:'native',id:'create',label:'创建待办'},refs:[{kind:'file',id:'README.md',path:'README.md',project_id:'local',label:'README'}]};
 let a=await f.send('',async o=>{assert.ok(o.dynamicTools.some(t=>t.name==='arcorbit_todo'));return 'ok'},{text:'',native_context});assert.equal(a.error,undefined);assert.equal(a.snapshot.messages[0].native_context.capability.id,'create');
 a=await f.send(a.id,()=>assert.fail('bad reference must not run'),{native_context:{refs:[{kind:'file',path:'../outside',project_id:'local'}]}});assert.match(a.snapshot.sessions.find(s=>s.id===a.id).error,/ENOENT|工作区/);
});

test('composer catalog loads root files only and never follows a directory request',async t=>{
 const f=await fixture(t),root=(await f.db.readStore()).projects.find(p=>p.id==='local').path;
 await mkdir(join(root,'src'));
 await writeFile(join(root,'src','nested.mjs'),'nested context');
 await writeFile(join(root,'.env'),'not a candidate');
 for(const path of ['', 'src', 'missing-directory']){
  const cat=await f.native.catalog({project_id:'local',path});
  assert.ok(cat.files.some(file=>file.path==='README.md'));
  assert.ok(cat.files.every(file=>!file.directory&&!file.path.includes('/')));
  assert.ok(!cat.files.some(file=>['src','.env','nested.mjs'].includes(file.path)));
  assert.ok(cat.tasks.some(task=>task.id==='1'));
  assert.ok(cat.capabilities.some(capability=>capability.id==='create'));
 }
 assert.ok((await listWorkspaceFiles(root)).some(file=>file.path==='src'&&file.directory),'shared browser still returns directories');
 assert.ok((await listWorkspaceFiles(root,'src')).some(file=>file.path==='src/nested.mjs'),'shared browser still navigates directories');
});

test('snapshot lists sessions by their own creation time despite todo creation and later activity', async t => {
 const f=await fixture(t);
 const first=await f.send('',o=>f.call(o,{action:'create',content:'unrelated todo',request_id:'sorting-other'}));
 const second=await f.send('',async()=>{});
 await f.db.updateStore(store=>{
  for(const session of store.sessions.local){
   if(session.id==='SESSION-local-default'){session.chat_hidden=true;continue}
   session.created_at=session.id===first.id?'2026-09-01T00:00:00Z':'2026-09-19T00:00:00Z';
   session.updated_at=session.id===first.id?'2026-09-30T00:00:00Z':'2026-09-19T00:00:00Z';
  }
  return store;
 });
 const snapshot=await f.chat.getSnapshot();
 assert.deepEqual(snapshot.sessions.map(s=>s.id),[second.id,first.id]);
 assert.equal(snapshot.sessions.length,2);
 assert.ok(f.work.tasks.length>2);
});

test('Chat task filters use Work semantics while references and session identities remain independent', async t=>{
 const f=await fixture(t);
 const created=await f.send('',async()=>{});
 f.work.tags=[{id:'ui',project_id:'p',name:'界面'},{id:'secret',project_id:'other',name:'不可见'}];
 const base={project_id:'p',state:'pending',creator_id:'7',executor_id:'8',priority:1,tags:[{id:'ui'}],created_at:'2026-09-19T23:59:59.999Z'};
 f.work.tasks.push({...base,id:'match',content:'独立待办标题\n搜索正文'}, {...base,id:'no-match',state:'blocked',content:'另一条'}, {...base,id:'outside',project_id:'other',content:'搜索正文'});
 const filters={states:['pending'],search_key:'搜索正文',creator_ids:['7'],executor_ids:['8'],tag_ids:['ui'],priorities:['1'],start_time:'2026-09-19',end_time:'2026-09-19'};
 const query=async task_filters=>f.native.catalog({project_id:'local',session_id:created.id,include_task_filters:true,task_filters});
 let result=await query(filters);assert.deepEqual(result.task_list.map(t=>t.id),['match']);assert.ok(result.tasks.some(t=>t.id==='no-match'));assert.equal(result.task_list[0].session_id,'');assert.deepEqual(result.filter_tags.map(t=>t.id),['ui']);
 for(const [key,value]of Object.entries({states:['completed'],creator_ids:['9'],executor_ids:['9'],tag_ids:['unknown'],priorities:['0'],search_key:'does not exist',start_time:'2026-09-20',end_time:'2026-09-18'}))assert.deepEqual((await query({...filters,[key]:value})).task_list,[],key);
 assert.equal((await query({...filters,priorities:['0','1']})).task_list.length,1);
 assert.equal((await f.chat.getSnapshot()).sessions.filter(s=>s.id===created.id).length,1);
});

test('Work opening is idempotent and preserves the task thread for versioned Agent edits', async t => {
 const f=await fixture(t);
 f.bindings.set('1',{threadId:'WORK-THREAD'});
 const opened=await Promise.all(Array.from({length:4},()=>f.native.openTask({project_id:'local',task_id:'1'})));
 assert.equal(new Set(opened.map(x=>x.session_id)).size,1);
 const id=opened[0].session_id;
 assert.equal((await f.db.readStore()).sessions.local.filter(s=>s.task_id==='1').length,1);
 assert.equal((await f.db.readStore()).sessions.local.find(s=>s.id===id).thread_id,'WORK-THREAD');
 assert.equal(f.calls.length,0,'opening does not mutate or execute the todo');
 const turn=await f.send(id,async options=>{
  assert.equal(options.threadId,'WORK-THREAD');
  const {task}=await f.call(options,{action:'read'});
  return f.call(options,{action:'update',version:task.version,content:'Updated from Work-bound Chat',request_id:'work-chat-update'});
 });
 assert.equal(turn.error,undefined);assert.equal(turn.result.task.content,undefined);
 assert.equal(f.work.tasks[0].content,'Updated from Work-bound Chat');
 assert.equal((await f.native.openTask({project_id:'local',task_id:'1'})).session_id,id);
 await assert.rejects(f.native.openTask({project_id:'local',task_id:'foreign'}),/项目/);
});

test('Automation can reveal the existing task Chat without creating another conversation', async t => {
 const f = await fixture(t);
 const request = {project_id:'local',remote_project_id:'p',task_id:'1',existing_only:true};
 await assert.rejects(f.native.openTask(request), /找不到.*Chat/);
 f.bindings.set('1', {threadId:'ORIGINAL-AUTO'});
 const {session_id} = await f.native.openTask({project_id:'local',task_id:'1'});
 await f.chat.delete({session_id});
 const {session_id:opened} = await f.native.openTask(request);
 assert.equal(opened, session_id);
 assert.equal((await f.db.readStore()).sessions.local.find(session=>session.id===session_id).thread_id, 'ORIGINAL-AUTO');
 assert.ok((await f.chat.getSnapshot()).sessions.some(session=>session.id===session_id));
 await assert.rejects(f.native.openTask({...request,remote_project_id:'other'}), /可访问项目/);
 f.setAccount('account:8');
 await assert.rejects(f.native.openTask(request), /其他账号/);
});

test('opening a task writes only Chat metadata when the store supports it', async t => {
 const f = await fixture(t);
 f.runManager.updateDesktopStoreWithMessages = async () => { throw new Error('unexpected transcript write'); };
 f.runManager.updateDesktopChatMetadata = f.db.updateChatMetadata;
 const first = await f.native.openTask({ project_id: 'local', task_id: '1' });
 const second = await f.native.openTask({ project_id: 'local', task_id: '1' });
 assert.equal(first.session_id, second.session_id);
 const session = (await f.runManager.listSessions('local')).find(item => item.id === first.session_id);
 assert.equal(session.workbench_account_scope, 'account:7');
 assert.equal(session.chat_hidden, false);
});

test('first Chat turn creates exactly one main todo, preserves its thread, and never grants Auto',async t=>{
 const f=await fixture(t,{autoAssociate:true});
 const first=await f.send('',async()=>{});
 assert.equal(first.error,undefined);const session=first.snapshot.sessions.find(s=>s.id===first.id);
 assert.ok(session.task_id);assert.equal(session.has_messages,true);
 const task=f.work.tasks.find(t=>String(t.id)===session.task_id);
 assert.equal(task.state,'pending_review');const thread=f.bindings.get(session.task_id).threadId;
 await f.send(first.id,async()=>{});
 assert.equal(f.calls.filter(c=>c.action==='task.create').length,1);
 assert.equal(f.bindings.get(session.task_id).threadId,thread);
 assert.equal((await f.native.openTask({project_id:'local',task_id:session.task_id})).session_id,first.id);
 const other=await f.send(first.id,o=>f.call(o,{action:'create',content:'independent',request_id:'independent',associate:false}));
 assert.notEqual(other.result.task.id,session.task_id);
 assert.equal(other.snapshot.sessions.find(s=>s.id===first.id).task_id,session.task_id);
 assert.equal(f.runtime.active_executions.length,0);
});
test('direct todo creation is idempotent and has no conversation until opened',async t=>{
 const f=await fixture(t,{autoAssociate:true});
 const input={project_id:'local',content:'direct goal',request_id:'direct-1'};
 const a=await f.native.createTask(input),b=await f.native.createTask(input);
 assert.equal(a.task.id,b.task.id);assert.equal(a.task.session_id,'');
 assert.equal(f.calls.filter(c=>c.action==='task.create').length,1);
 const opened=await f.native.openTask({project_id:'local',task_id:a.task.id});
 const s=(await f.chat.getSnapshot({session_id:opened.session_id})).sessions.find(s=>s.id===opened.session_id);
 assert.equal(s.has_messages,false);assert.equal(f.bindings.size,0);
});
test('failed first-turn binding preserves input and does not start a model or create a foreign todo',async t=>{
 const f=await fixture(t,{autoAssociate:true});
 await f.db.updateStore(s=>{s.automation.project_bindings={};return s});
 const r=await f.send('',()=>assert.fail('must not reach model'),{text:'retain first goal'});
 const session=r.snapshot.sessions.find(s=>s.id===r.id);
 assert.equal(session.status,'failed');assert.equal(r.snapshot.draft.text,'retain first goal');
 assert.equal(f.calls.filter(c=>c.action==='task.create').length,0);
});
test('Chat brief review tracks the current message and content without rewriting unchanged goals',async t=>{
 const f=await fixture(t,{autoAssociate:true});
 const first=await f.send('',async o=>{
  const read=await f.call(o,{action:'read'});
  return f.call(o,{action:'review',version:read.task.version});
 });
 assert.equal(first.error,undefined);
 let session=(await f.db.readStore()).sessions.local.find(s=>s.id===first.id);
 assert.equal(session.brief_review.message_id,session.brief_pending_message);
 assert.equal((await f.workbench.detail(session.task_id)).brief.ready,true);
 await f.send(first.id,async o=>f.call(o,{action:'read'}));
 assert.equal((await f.workbench.detail(session.task_id)).brief.ready,true);
 const revised=await f.send(first.id,async o=>{
  const read=await f.call(o,{action:'read'});
  const updated=await f.call(o,{action:'update',version:read.task.version,content:'Confirmed goal and acceptance',reason:'User clarified the goal',request_id:'brief-update'});
  await assert.rejects(f.call(o,{action:'review',version:read.task.version}),/版本/);
  return f.call(o,{action:'review',version:updated.task.version});
 });
 assert.equal(revised.error,undefined);
 const detail=await f.workbench.detail(session.task_id);
 assert.equal(detail.brief.ready,true);assert.equal(detail.scene.content_history.at(-1).reason,'User clarified the goal');
 f.work.tasks.find(t=>t.id===session.task_id).content='External edit';
 assert.equal((await f.workbench.detail(session.task_id)).brief.ready,false);
});

test('native Chat forwards a product decision to the waiting execution after updating the brief',async t=>{
 const f=await fixture(t);
 const {session_id}=await f.native.openTask({project_id:'local',task_id:'1'});
 f.work.tasks[0].state='in_progress';
 f.runtime.active_executions=[{phase:'awaiting_human',execution_id:'original',task_id:'1',local_project_id:'local',session_id,intervention_resume_condition:'是否修改后端？'}];
 let resumed;
 f.automation.manageExecution=async input=>{resumed=input;};
 const turn=await f.send(session_id,async options=>{
  assert.match(options.testPrompt,/是否修改后端/);
  const {task}=await f.call(options,{action:'read'});
  await f.call(options,{action:'update',version:task.version,content:'允许修改后端',reason:'用户决定'});
  const invoke=options.dynamicToolProvider;
  const scene=await invoke({tool:'arcorbit_scene_read'});
  assert.equal(scene.auto_control.action,'auto.resume');
  return invoke({tool:'arcorbit_call',arguments:{action:'auto.request',request_id:'decision',expected_revision:scene.revision,input:{operation:'resume',content_version:scene.content_version,authorization_quote:'按产品策略修改'}}});
 },{text:'按产品策略修改'});
 assert.equal(turn.error,undefined);
 // Resume is dispatched before settleChat persists the final scene receipt.
 let detail;
 for(let n=0;n<100;n++){
  detail=await f.workbench.detail('1');
  if(detail.scene.auto_request?.status==='dispatched')break;
  await new Promise(r=>setTimeout(r,10));
 }
 assert.equal(detail.scene.auto_request?.status,'dispatched');
 assert.equal(resumed.history_id,'original');
 assert.match(resumed.message,/允许修改后端/);
});
test('native Chat bridge exposes explicit deferred Auto, preserves source authorization and releases native lease first',async t=>{
 const f=await fixture(t),opened=await f.native.openTask({project_id:'local',task_id:'1'});
 const {taskTurnOwner}=await import('../src/workbench/task-turn-lock.mjs');
 f.automation.updateTaskState=async({taskId,state,expectedState})=>{const task=f.work.tasks.find(t=>t.id===taskId);assert.equal(task.state,expectedState);task.state=state;};
 f.automation.enqueueTask=async id=>{assert.equal(taskTurnOwner('local',id),'');f.calls.push({action:'enqueue',id});};
 const result=await f.send(opened.session_id,async options=>{
  const invoke=options.dynamicToolProvider;
  const caps=await invoke({tool:'arcorbit_capabilities'});assert(caps.capabilities.some(c=>c.name==='auto.request'));
  const read=await f.call(options,{action:'read'});await f.call(options,{action:'review',task_id:'1',version:read.task.version});
  const scene=await invoke({tool:'arcorbit_scene_read'});
  const request=await invoke({tool:'arcorbit_call',arguments:{action:'auto.request',request_id:'native-auto',expected_revision:scene.revision,input:{operation:'start',content_version:scene.content_version,authorization_quote:'请把这个待办交给 Auto'}}});
  assert.equal(request.result.status,'waiting_turn');assert.equal(f.calls.filter(c=>c.action==='enqueue').length,0);return request;
 },{text:'请把这个待办交给 Auto'});
 assert.equal(result.error,undefined);
 let detail;for(let i=0;i<100;i++){detail=await f.workbench.detail('1');if(detail.scene.auto_request?.status==='dispatched')break;await new Promise(r=>setTimeout(r,10));}
 assert.equal(detail.scene.auto_request.status,'dispatched');assert.equal(detail.scene.auto_request.authorization_quote,'请把这个待办交给 Auto');assert.equal(f.calls.filter(c=>c.action==='enqueue').length,1);assert.equal(f.bindings.size,1);
});

test('composer opt-out survives consecutive turns and saved draft; fresh opt-in still associates',async t=>{
 const f=await fixture(t,{autoAssociate:true});
 await f.chat.createDraft({project_id:'local',text:'temporary',auto_associate_task:false});
 let executions=0;
 let a=await f.send('',async()=>{executions++});
 assert.equal(a.error,undefined);assert.equal(executions,1);
 assert.equal(a.snapshot.sessions.find(s=>s.id===a.id).auto_associate_task,false);
 assert.equal(a.snapshot.sessions.find(s=>s.id===a.id).task_id||'','');
 a=await f.send(a.id,async()=>{executions++});
 assert.equal(a.error,undefined);assert.equal(executions,2);
 assert.equal(f.calls.filter(x=>x.action==='task.create').length,0);
 const saved=await f.chat.createDraft({session_id:a.id,text:'next task',auto_associate_task:true});
 assert.equal(saved.draft.auto_associate_task,true);
 const b=await f.send(a.id,async()=>{executions++});
 assert.equal(b.error,undefined);assert.equal(executions,3);
 assert.equal(b.id,a.id);
 assert.ok(b.snapshot.sessions.find(s=>s.id===b.id).task_id);
 assert.equal(f.calls.filter(x=>x.action==='task.create').length,1);
});

test('new Chat Auto creates a curated todo only after Agent judgment and hands off once',async t=>{
 const {AUTO_START_AUTHORIZATION}=await import('../src/chat-auto-mode.mjs');
 const f=await fixture(t,{autoAssociate:true});
 f.automation.updateTaskState=async({taskId,state})=>{f.work.tasks.find(t=>t.id===taskId).state=state};
 f.automation.enqueueTask=async id=>f.calls.push({action:'enqueue',id});
 const draft=await f.chat.createDraft({project_id:'local',text:'Implement feature',auto_associate_task:false});
 assert.equal(draft.draft.auto_associate_task,false);
 const result=await f.send('',async options=>{
  assert.match(options.testPrompt,/不得新建或修改待办、提交 Auto 请求/);
  assert.match(options.testPrompt,/Implement feature/);
  assert.doesNotMatch(options.testPrompt,/判断后续谁需要恢复它/);
  assert.equal(f.calls.filter(c=>c.action==='task.create').length,0);
  const created=await f.call(options,{action:'create',associate:true,request_id:'aligned',content:'Aligned implementation'});
  assert.equal(created.task.content,'Aligned implementation');assert.equal(created.task.brief_origin,'curated');
  const scene=await options.dynamicToolProvider({tool:'arcorbit_scene_read'});
  return options.dynamicToolProvider({tool:'arcorbit_call',arguments:{action:'auto.request',request_id:'composer-auto',expected_revision:scene.revision,input:{operation:'start',content_version:scene.content_version,authorization_quote:AUTO_START_AUTHORIZATION}}});
 },{text:'Implement feature',start_auto:true,auto_associate_task:false,client_request_id:'composer-send'});
 assert.equal(result.error,undefined);assert.equal(result.result.result.status,'waiting_turn');
 const session=result.snapshot.sessions.find(s=>s.id===result.id);
 let detail;for(let i=0;i<100;i++){detail=await f.workbench.detail(session.task_id);if(detail.scene.auto_request?.status==='dispatched')break;await new Promise(r=>setTimeout(r,10))}
 assert.equal(detail.scene.auto_request.status,'dispatched');
 const message=result.snapshot.messages.find(m=>m.role==='user');assert.equal(message.task_text,'Implement feature');assert.ok(message.content.includes(AUTO_START_AUTHORIZATION));
 await f.chat.send({project_id:'local',text:'Implement feature',start_auto:true,client_request_id:'composer-send'});
 assert.equal(f.calls.filter(c=>c.action==='enqueue').length,1);assert.equal(f.calls.filter(c=>c.action==='task.create').length,1);
 assert.equal((await f.chat.getSnapshot({session_id:result.id})).draft.auto_associate_task,false);
 await f.send(result.id,async options=>assert.ok(!options.testPrompt.includes(AUTO_START_AUTHORIZATION)), {text:'ordinary follow-up'});
 assert.equal(f.calls.filter(c=>c.action==='enqueue').length,1);
});

test('Auto startup failure retries the original authorization without duplicating todo or text',async t=>{
 const {AUTO_START_AUTHORIZATION}=await import('../src/chat-auto-mode.mjs');
 const f=await fixture(t);let first=true;
 const result=await f.send('',async()=>{if(first){first=false;throw Error('startup failed')}},{text:'retry goal',start_auto:true,client_request_id:'auto-retry'});
 assert.match(result.error.message,/startup failed/);
 const retry=await f.send(result.id,async options=>{assert.ok(options.testPrompt.includes(AUTO_START_AUTHORIZATION));return f.call(options,{action:'create',associate:true,request_id:'retry-aligned',content:'retry goal'})},{text:'retry goal',start_auto:true,client_request_id:'auto-retry'});
 assert.equal(retry.error,undefined);assert.equal(retry.result.task.content,'retry goal');
 assert.equal(retry.snapshot.messages.filter(m=>m.role==='user').length,1);
 assert.equal(retry.snapshot.messages.find(m=>m.role==='user').content.split(AUTO_START_AUTHORIZATION).length,2);
 assert.equal(f.calls.filter(c=>c.action==='task.create').length,1);
});

test('empty Auto handoff reuses an existing free thread and allows clarification without task writes',async t=>{
 const f=await fixture(t,{autoAssociate:true});
 const free=await f.send('',async()=>{}, {text:'Maybe update the dashboard',auto_associate_task:false});
 const threadId=(await f.db.readStore()).sessions.local.find(s=>s.id===free.id).thread_id;
 const clarified=await f.send(free.id,async options=>{
  assert.equal(options.threadId,threadId);
  assert.match(options.testPrompt,/输入为空时仍可复用历史和待办/);
  assert.match(options.testPrompt,/显式能力与引用/);
  return 'Which dashboard?';
 },{text:'',start_auto:true,native_context:{refs:[{kind:'file',id:'README.md',path:'README.md',project_id:'local',label:'README'}]}});
 assert.equal(clarified.error,undefined);
 assert.equal(clarified.result,'Which dashboard?');
 assert.equal(clarified.snapshot.messages.filter(m=>m.role==='user').at(-1).task_text,'');
 assert.equal(clarified.snapshot.sessions.find(s=>s.id===free.id).task_id,'');
 assert.equal(f.calls.filter(c=>['task.create','task.update','enqueue'].includes(c.action)).length,0);
});

test('empty Auto handoff in a waiting task resumes the original execution after the Chat turn',async t=>{
 const {AUTO_START_AUTHORIZATION}=await import('../src/chat-auto-mode.mjs');
 const f=await fixture(t);
 f.work.tasks[0].state='in_progress';
 f.runtime.active_executions=[{task_id:'1',execution_id:'waiting',phase:'awaiting_human'}];
 f.automation.manageExecution=async input=>f.calls.push({action:'resume',input});
 const {session_id}=await f.native.openTask({project_id:'local',task_id:'1'});
 const result=await f.send(session_id,async options=>{
  const scene=await options.dynamicToolProvider({tool:'arcorbit_scene_read'});
  const request=await options.dynamicToolProvider({tool:'arcorbit_call',arguments:{action:'auto.request',request_id:'composer-resume',expected_revision:scene.revision,input:{operation:'resume',content_version:scene.content_version,authorization_quote:AUTO_START_AUTHORIZATION}}});
  assert.equal(request.result.status,'waiting_turn');
  assert.equal(f.calls.some(c=>c.action==='resume'),false);
 },{text:'',start_auto:true});
 assert.equal(result.error,undefined);
 let detail;
 for(let i=0;i<100;i++){detail=await f.workbench.detail('1');if(detail.scene.auto_request?.status==='dispatched')break;await new Promise(r=>setTimeout(r,10))}
 assert.equal(detail.scene.auto_request.status,'dispatched');
 assert.equal(f.calls.find(c=>c.action==='resume').input.history_id,'waiting');
 assert.equal(f.calls.some(c=>c.action==='task.create'),false);
});

test('ordinary discussion needs no receipt; seed evolves into conclusions without granting Auto', async t=>{
 const f=await fixture(t,{autoAssociate:true});
 const first=await f.send('',async()=> 'Analysis delivered',{text:'分析用户流失的原因'});
 assert.equal(first.error,undefined);
 let session=(await f.db.readStore()).sessions.local.find(s=>s.id===first.id);
 assert.equal(session.status,'completed');assert.equal(session.brief_review,undefined);
 const revised=await f.send(first.id,async o=>{
  const read=await f.call(o,{action:'read'});
  assert.equal(read.task.brief_origin,'seed');
  const updated=await f.call(o,{action:'update',version:read.task.version,content:'当前关注：理解流失原因；实施目标尚未确定。\n已知：注册失败集中于旧账号（日志证据）。\n待讨论：是否优先调整注册流程。',reason:'保留分析事实与未决方向',request_id:'conclusions'});
  assert.equal(updated.task.brief_origin,'curated');assert.equal(updated.task.content,undefined);
  const again=await f.call(o,{action:'read'});
  assert.match(again.task.content,/实施目标尚未确定/);
  return 'Continue analysis after saving';
 });
 assert.equal(revised.error,undefined);assert.equal(revised.result,'Continue analysis after saving');
 session=(await f.db.readStore()).sessions.local.find(s=>s.id===first.id);
 assert.equal(session.brief_review,undefined);
 assert.equal((await f.workbench.detail(session.task_id)).brief.ready,false,'Auto still requires explicit handoff reconciliation');
 f.work.tasks.find(t=>t.id===session.task_id).content='Externally changed scope';
 await f.send(first.id,async o=>assert.equal((await f.call(o,{action:'read'})).task.brief_origin,'unknown'));
 assert.equal(f.calls.some(c=>c.action==='enqueue'),false);
});


test('bind adopts an existing empty todo in the same Agent thread and is idempotent',async t=>{
 const f=await fixture(t);
 const a=await f.send('',o=>f.call(o,{action:'bind',task_id:'1',expected_task_id:'',request_id:'bind-1'}));
 assert.equal(a.error,undefined);assert.equal(a.result.task.id,'1');
 assert.equal(f.calls.filter(c=>c.action==='task.create').length,0);
 const session=(await f.db.readStore()).sessions.local.find(s=>s.id===a.id);
 assert.equal(session.task_id,'1');assert.equal(f.bindings.get('1').threadId,session.thread_id);
 assert.equal(session.pending_task_binding,undefined);
 const again=await f.send(a.id,o=>f.call(o,{action:'bind',task_id:'1',expected_task_id:'',request_id:'bind-1'}));
 assert.equal(again.result.already_associated,true);
});
test('Desktop rebinds only before threads and execution, keeping old todo and messages',async t=>{
 const f=await fixture(t),opened=await f.native.openTask({project_id:'local',task_id:'1'});
 f.work.tasks.push({id:'2',project_id:'p',content:'target',state:'pending_review'});
 await f.db.updateStore(s=>{const session=s.sessions.local[0];session.brief_review={old:true};s.messages[session.id]=[{id:'M',role:'user',content:'context'}];return s});
 const result=await f.native.bindTask({project_id:'local',session_id:opened.session_id,task_id:'2',expected_task_id:'1',request_id:'rebind'});
 assert.equal(result.associated,true);assert.equal(f.work.tasks[0].content,'existing');
 const store=await f.db.readStore();assert.equal(store.sessions.local[0].task_id,'2');assert.equal(store.sessions.local[0].brief_review,undefined);assert.equal(store.messages[opened.session_id][0].content,'context');assert.equal(f.bindings.size,0);
});
test('binding conflicts leave association and target thread unchanged',async t=>{
 for(const kind of ['session','thread','history','queue','lease','foreign','stale','source-thread','source-history','active'])await t.test(kind,async t=>{
  const f=await fixture(t),opened=await f.native.openTask({project_id:'local',task_id:'1'});
  f.work.tasks.push({id:'2',project_id:'p',content:'target',state:'pending_review'});
  if(kind==='session')await f.native.openTask({project_id:'local',task_id:'2'});
  if(kind==='thread')f.bindings.set('2',{threadId:'OTHER'});
  if(kind==='source-thread')f.bindings.set('1',{threadId:'SOURCE'});
  if(kind==='history')f.runtime.execution_history.push({task_id:'2'});
  if(kind==='source-history')f.runtime.execution_history.push({task_id:'1'});
  if(kind==='queue')f.runtime.queue.push({task_id:'2'});
  if(kind==='lease')t.after(acquireTaskTurn('local','2','other'));
  if(kind==='active')await f.db.updateStore(s=>{s.sessions.local[0].status='running';return s});
  await assert.rejects(f.native.bindTask({project_id:'local',session_id:opened.session_id,task_id:kind==='foreign'?'foreign':'2',expected_task_id:kind==='stale'?'wrong':'1',request_id:'bind'}));
  const session=(await f.db.readStore()).sessions.local.find(s=>s.id===opened.session_id);assert.equal(session.task_id,'1');assert.equal(session.pending_task_binding,undefined);assert.equal(f.bindings.get('2')?.threadId,kind==='thread'?'OTHER':undefined);
 });
});
test('two sessions racing for one empty todo cannot both bind',async t=>{
 const f=await fixture(t);const a=await f.send('',()=>{}),b=await f.send('',()=>{});
 const results=await Promise.allSettled([a,b].map(x=>f.native.bindTask({project_id:'local',session_id:x.id,task_id:'1',expected_task_id:'',request_id:x.id})));
 assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
 assert.equal((await f.db.readStore()).sessions.local.filter(s=>s.task_id==='1').length,1);
});
test('interrupted thread persistence is recovered by the same request without creating a todo',async t=>{
 const f=await fixture(t),a=await f.send('',()=>{}),original=f.runManager.bindTaskThread;
 f.runManager.bindTaskThread=async()=>{throw Error('disk unavailable')};
 const input={project_id:'local',session_id:a.id,task_id:'1',expected_task_id:'',request_id:'recover'};
 await assert.rejects(f.native.bindTask(input),/disk/);
 assert.equal((await f.db.readStore()).sessions.local.find(s=>s.id===a.id).task_id||'','');
 await assert.rejects(f.native.openTask({project_id:'local',task_id:'1'}),/未完成/);
 f.runManager.bindTaskThread=original;
 assert.equal((await f.native.bindTask(input)).associated,true);
 assert.equal(f.calls.filter(c=>c.action==='task.create').length,0);
});

test('next turn finishes a binding interrupted after thread write and rejects account changes',async t=>{
 const f=await fixture(t),a=await f.send('',()=>{}),original=f.runManager.updateDesktopStore;let writes=0;
 f.runManager.updateDesktopStore=async fn=>{if(++writes===2)throw Error('final store unavailable');return original(fn)};
 await assert.rejects(f.native.bindTask({project_id:'local',session_id:a.id,task_id:'1',expected_task_id:'',request_id:'recover-final'}),/final store/);
 assert.ok(f.bindings.get('1'));f.runManager.updateDesktopStore=original;
 f.setAccount('account:8');await assert.rejects(f.native.bindTask({project_id:'local',session_id:a.id,task_id:'1',expected_task_id:'',request_id:'recover-final'}),/账号/);f.setAccount('account:7');
 const continued=await f.send(a.id,o=>f.call(o,{action:'read'}));assert.equal(continued.error,undefined);assert.equal(continued.result.task.id,'1');assert.equal(f.calls.filter(c=>c.action==='task.create').length,0);
});

test('two local Chat Agents share only approved consultation messages and recover their own sessions', async t => {
 const ids = { 'account:7': 7, 'account:8': 8, 'account:9': 9 };
 const members = [{user_id:7,username:'Alice'},{user_id:8,username:'Bob'}];
 const messages = [];
 const receipts = [];
 let shared = null;
 const readBy = { 7: 1, 8: 0 };
 function view(scope) {
  const viewer = ids[scope];
  if (!shared || ![shared.requester_id, shared.expert_id].includes(viewer)) return null;
  const row = { ...shared, viewer_id: viewer, read_sequence: readBy[viewer],
   unread: messages.some(message => message.author_id !== viewer && message.sequence > readBy[viewer]) };
  if (viewer !== shared.requester_id) delete row.origin_request_id;
  return row;
 }
 const platform = {
  listProjectMembers: async () => members,
  listConsultations: async (input, scope) => view(scope) && (!input.project_id || input.project_id === 'p') ? [view(scope)] : [],
  async readConsultation(id, scope) {
   const row = view(scope);
   if (!row || String(row.id) !== String(id)) throw new Error('forbidden');
   return { consultation: row, messages: structuredClone(messages) };
  },
  async createConsultation(body, scope) {
   assert.equal(ids[scope], 7);
   assert.ok(!('session_id' in body) && !('thread_id' in body));
   assert.equal(body.related_task_id, '');
   if (shared) return shared;
   shared = {id:1,project_id:body.project_id,requester_id:7,expert_id:8,requester_name:'Alice',expert_name:'Bob',
    waiting_for_id:8,message_sequence:1,revision:1,subject:body.subject,origin_request_id:body.request_id};
   messages.push({sequence:1,author_id:7,author_name:'Alice',content:body.content});
   return shared;
  },
  async replyConsultation(id, body, scope) {
   const row = view(scope);
   assert.equal(id, row.id);
   assert.equal(body.expected_revision, row.revision);
   const actor = ids[scope];
   messages.push({sequence:++shared.message_sequence,author_id:actor,author_name:members.find(member=>member.user_id===actor).username,content:body.content});
   shared.waiting_for_id = actor === 7 ? 8 : 7;
   shared.revision++;
   return shared;
  },
  async markConsultationRead(id, sequence, scope) {
   assert.equal(id, view(scope).id);
   const viewer = ids[scope];
   readBy[viewer] = Math.max(readBy[viewer], sequence);
   return {read_sequence:readBy[viewer]};
  },
  async closeConsultation(id, body, scope) {
   const row = view(scope);
   assert.equal(id, row.id);
   assert.equal(body.expected_revision, row.revision);
   assert.equal(ids[scope], 7);
   Object.assign(shared,{closed_at:'2026-12-03T00:00:00Z',waiting_for_id:null,revision:shared.revision+1});
   return shared;
  },
 };
 const alice = await fixture(t,{accountId:7,consultationPlatform:platform,confirm:async sent=>{receipts.push(sent);return true}});
 const bob = await fixture(t,{accountId:8,autoAssociate:true,consultationPlatform:platform,confirm:async sent=>{receipts.push(sent);return true}});
 const charlie = await fixture(t,{accountId:9,consultationPlatform:platform});
 const call = (options,args) => options.dynamicToolProvider({tool:'arcorbit_consultation',arguments:args});
 const create = {action:'create',expert:'Bob',subject:'Compatibility',content:'Can older clients accept null?',related_task_id:'',authorization_quote:'Ask Bob'};
 let result = await alice.send('',options=>{
  assert.ok(options.dynamicTools.some(tool=>tool.name==='arcorbit_consultation'));
  return call(options,create);
 },{text:'Ask Bob to review'});
 assert.equal(result.error,undefined);
 const aliceId = result.id;
 assert.equal(result.snapshot.sessions.find(s=>s.id===aliceId).task_id,'');
 const aliceThread = result.snapshot.sessions.find(s=>s.id===aliceId).thread_id;
 const inbox = await bob.consultations.list();
 assert.equal(inbox[0].unread,true);
 assert.deepEqual(await charlie.consultations.list(),[]);
 await assert.rejects(charlie.consultations.detail(1),/forbidden/);
 const opens = await Promise.all(Array.from({length:3},()=>bob.consultations.open(1)));
 assert.equal(new Set(opens.map(item=>item.session_id)).size,1);
 const bobId = opens[0].session_id;
 assert.notEqual(aliceId,bobId);
 assert.equal((await bob.chat.getSnapshot()).messages.length,0,'opening does not start Agent');
 const detail = await bob.consultations.detail(1,{markRead:true});
 assert.equal(detail.consultation.unread,false);
 assert.equal(detail.consultation.waiting_for_id,8);
 result = await bob.send(bobId,options=>call(options,{action:'read'}),{text:'Read and discuss privately here'});
 assert.equal(result.error,undefined);
 assert.equal(result.result.messages[0].content,create.content);
 assert.equal(result.snapshot.sessions.find(s=>s.id===bobId).task_id,'');
 const bobThread = result.snapshot.sessions.find(s=>s.id===bobId).thread_id;
 assert.equal(messages.length,1);
 result = await bob.send(bobId, options=>call(options,{action:'reply',expected_revision:1,content:'Should stay private',authorization_quote:'This phrase was not said'}),{text:'Draft only'});
 assert.match(result.error?.message || '',/本轮用户/);
 assert.equal(receipts.length,1);
 result = await bob.send(bobId,options=>call(options,{action:'reply',expected_revision:1,content:'Versions before 2.4 reject null.',authorization_quote:'Send the answer'}),{text:'Send the answer'});
 assert.equal(result.error,undefined);
 assert.equal(result.snapshot.sessions.find(s=>s.id===bobId).thread_id,bobThread);
 assert.equal((await alice.consultations.list())[0].unread,true);
 assert.equal((await alice.consultations.open(1)).session_id,aliceId);
 result = await alice.send(aliceId,options=>call(options,{action:'read'}),{text:'Read Bob’s answer'});
 assert.equal(result.error,undefined);
 assert.equal(result.result.messages[1].author_name,'Bob');
 assert.equal(result.snapshot.sessions.find(s=>s.id===aliceId).thread_id,aliceThread);
 assert.equal(messages.length,2);
 result = await alice.send(aliceId,options=>call(options,{action:'reply',expected_revision:2,content:'Does 2.4 accept null?',authorization_quote:'Send my follow-up'}),{text:'Send my follow-up'});
 assert.equal(result.error,undefined);
 assert.equal((await bob.consultations.list())[0].waiting_for_id,8);
 result = await alice.send(aliceId, options=>call(options,{action:'close',expected_revision:3,authorization_quote:'Close this request'}),{text:'Close this request'});
 assert.equal(result.error,undefined);
 assert.ok((await bob.consultations.list())[0].closed_at);
 assert.equal(messages.length,3);
 assert.equal(receipts.length,4);
});

test('ordinary Chat saves and runs arbitrary project methods using the same Release history',async t=>{
 const {send,release}=await fixture(t,{withRelease:true});
 const tool = (options,args)=>options.dynamicToolProvider({tool:'arcorbit_release',arguments:args});
 const method={version:1,id:'customer-review',name:'客户验收',purpose:'生成验收产物',inputs:[{key:'VALUE',required:true}],
  executor:{kind:'command',command:'echo "$ARCORBIT_RELEASE_INPUT_VALUE"'},completion:{kind:'execution'}};
 const result=await send('',async options=>{
  assert(options.dynamicTools.some(candidate=>candidate.name==='arcorbit_release'));
  const saved=await tool(options,{action:'save',definition:method,revision:null});
  await tool(options,{action:'save',definition:{...method,id:'preview-team',name:'团队预览'},revision:null});
  return tool(options,{action:'start',id:method.id,revision:saved.revision,inputs:{VALUE:'review value'}});
 },{},'accept');
 assert.equal(result.error,undefined);
 assert.equal(result.snapshot.messages.filter(message=>message.approval_method==='publication.maintenance').length,2);
 const receipt=result.snapshot.messages.find(message=>message.native_result?.action==='publication.start');
 assert.deepEqual(receipt?.native_result,{action:'publication.start',run_id:result.result.id,project_id:'p',name:'客户验收'});
 const command = (action,input)=>release.command(action,{...input,project_id:'p'});
 assert.equal((await release.detail('p')).definitions.length,2);
 const second=(await command('publication.list')).find(item=>item.definition.id==='preview-team');
 const ui=await command('publication.start',{id:second.definition.id,revision:second.revision,inputs:{VALUE:'team value'}});
 let runs;
 for(let n=0;n<100;n++){
  runs=await command('publication.history');
  if(runs.length===2 && runs.every(run=>run.status==='completed'))break;
  await new Promise(resolve=>setTimeout(resolve,30));
 }
 assert.deepEqual(runs.map(run=>[run.id,run.status,run.origin]),[[ui.id,'completed','release'],[result.result.id,'completed','chat']]);
 assert.match((await command('publication.read',{id:result.result.id})).log,/review value/);
});

test('release maintenance approval stays in the requesting Chat and expires at the end of its turn', async t => {
 const nativeDialogs = [];
 const {send,release,chat} = await fixture(t,{withRelease:true,
  confirm:async request => { nativeDialogs.push(request.title); return false; }});
 const tool = (options,args) => options.dynamicToolProvider({tool:'arcorbit_release',arguments:args});
 const command = (action,input) => release.command(action,{...input,project_id:'p'});
 const definition = {version:1,id:'local-package',name:'本机安装包',purpose:'验收安装包',
  executor:{kind:'command',command:'true'},completion:{kind:'execution'}};
 const other = await send('',async () => {},{text:'另一个对话'});
 const waitForTurn = async (id,status) => {
  for (let i=0;i<100;i++) {
   const snapshot=await chat.getSnapshot({session_id:id});
   if(snapshot.sessions.find(session=>session.id===id)?.status===status)return snapshot;
   await new Promise(resolve=>setTimeout(resolve,10));
  }
  assert.fail(`Chat did not become ${status}`);
 };
 let archived;
 const first = await send('',async options => {
  const saved = await tool(options,{action:'save',definition,revision:null});
  const changed = await tool(options,{action:'save',definition:{...definition,name:'更新后'},revision:saved.revision});
  assert.equal(changed.project_id,'p');
  assert.equal(changed.operation,'更新');
  assert.deepEqual(await tool(options,{action:'start',id:definition.id,revision:changed.revision}),{cancelled:true});
  await assert.rejects(tool(options,{action:'archive',id:definition.id,revision:saved.revision}),/其他操作/);
  archived = await tool(options,{action:'archive',id:definition.id,revision:changed.revision});
 },{text:'检查项目现有维护工作并按需同步。'});
 assert.equal(first.error,undefined);
 const approval = first.snapshot.messages.find(message=>message.kind==='approval');
 assert.equal(approval.approval_title,'创建项目发布方式');
 assert.equal(approval.approval_allow_turn,true);
 assert.match(approval.content,/Project\n本机安装包\ntrue/);
 assert.match(approval.content,/\.arcorbit\/releases\/local-package\.json/);
 assert.deepEqual(await command('publication.list'),[]);
 assert.deepEqual(nativeDialogs,[]);
 await chat.select({session_id:other.id});
 const background = await chat.getSnapshot();
 assert.equal(background.selected_session_id,other.id);
 assert.equal(background.messages.some(message=>message.kind==='approval'),false);
 assert.equal(background.pending_approvals[0].session_id,first.id);
 await assert.rejects(chat.decideApproval({session_id:other.id,request_id:approval.approval_request_id,decision:'accept_turn'}),/no longer active/);
 await chat.select({session_id:first.id});
 await chat.decideApproval({session_id:first.id,request_id:approval.approval_request_id,decision:'accept_turn'});
 const completed = await waitForTurn(first.id,'completed');
 assert.equal(completed.messages.filter(message=>message.kind==='approval').length,1);
 assert.equal(completed.messages.find(message=>message.kind==='approval').status,'completed');
 assert.equal(archived.definition.archived,true);
 assert.deepEqual(nativeDialogs,['运行项目发布方式']);
 assert.deepEqual(await command('publication.history'),[]);
 await assert.rejects(command('publication.start',{id:definition.id,revision:archived.revision}),/已归档/);
 const restore = options => tool(options,{action:'save',revision:archived.revision,definition:{...definition,archived:false}});
 const next = await send(first.id,restore);
 const pending = next.snapshot.pending_approvals.find(message=>message.session_id===first.id);
 assert.equal(pending.approval_title,'更新项目发布方式');
 await chat.decideApproval({session_id:first.id,request_id:pending.approval_request_id,decision:'decline'});
 const declined = await waitForTurn(first.id,'completed');
 assert.equal(declined.messages.find(message=>message.approval_request_id===pending.approval_request_id).status,'failed');
 assert.equal((await command('publication.list'))[0].revision,archived.revision);

 const stopped = await send(first.id,restore);
 const stoppedApproval = stopped.snapshot.pending_approvals.find(message=>message.session_id===first.id);
 await chat.interrupt({session_id:first.id});
 const interrupted = await waitForTurn(first.id,'interrupted');
 assert.deepEqual(interrupted.pending_approvals,[]);
 await assert.rejects(chat.decideApproval({session_id:first.id,request_id:stoppedApproval.approval_request_id,decision:'accept'}),/no longer active/);
 assert.equal((await command('publication.list'))[0].revision,archived.revision);
 assert.deepEqual(nativeDialogs,['运行项目发布方式']);
});

test('Agent release from plain Chat and Release binds a current on-demand invocation and real receipt references',async t=>{
 const prompts=[];
 const releaseAdapter=()=>({async *runTurn({options,prompt}){
  prompts.push(prompt);
  assert(options.sceneSkillBinding.onDemand.some(s=>s.qualifiedName==='testflight-fixture'));
  await options.onThreadBound({threadId:'release-fixture'});
  yield {type:'codex.turn.started',turn_id:'turn'};
  await options.dynamicToolProvider({tool:'release_report_receipt',arguments:{kind:'channel',id:'internal-42',url:'https://example.invalid/build/42'}});
  yield {type:'codex.item.completed',params:{item:{type:'agentMessage',id:'reply',text:'Provider returned internal-42'}}};
  yield {type:'codex.turn.completed',turn:{status:'completed'}};
 },async close(){},async interrupt(){}});
 const releaseSkills=async()=>({skills:[{name:'arcforge-on-demand'}],onDemand:[{qualifiedName:'testflight-fixture'}],catalogContext:{},fingerprint:'test'});
 const {send,release}=await fixture(t,{withRelease:true,releaseAdapter,releaseSkills});
 const call=(options,args)=>options.dynamicToolProvider({tool:'arcorbit_release',arguments:args});
 const d={version:1,id:'agent-team',name:'团队发布',purpose:'复用受限 Agent 流程',target:'内部渠道',
  executor:{kind:'agent',prompt:'Observe external fixture only.',skill:'testflight-fixture'},completion:{kind:'external'}};
 const result=await send('',async options=>{
  const saved=await call(options,{action:'save',revision:null,definition:d});
  return call(options,{action:'start',id:d.id,revision:saved.revision});
 },{},'accept');
 assert.equal(result.error,undefined);
 assert.match(result.result.session_id,/^CHAT-/);
 const command=(action,input)=>release.command(action,{...input,project_id:'p'});
 async function wait(id,state){
  for(let n=0;n<120;n++){
   const run=await command('publication.read',{id});
   if(run.status===state)return run;
   await new Promise(resolve=>setTimeout(resolve,20));
  }
  assert.fail('run did not reach '+state);
 }
 const first=await wait(result.result.id,'awaiting_evidence');
 const transcript=await release.chatAction({project_id:'p',publication_id:first.id,action:'snapshot'});
 assert(transcript.messages.some(m=>m.content==='Provider returned internal-42'));
 const second=await command('publication.start',{id:d.id,revision:first.definition_revision});
 const finished=await wait(second.id,'awaiting_evidence');
 assert.notEqual(first.session_id,finished.session_id);
 assert.equal(finished.evidence.find(x=>x.kind==='channel')?.verification,'reported');
 assert(prompts.every(prompt=>prompt.includes('显式调用 $arcforge-on-demand')&&prompt.includes('testflight-fixture')));
 assert.deepEqual((await command('publication.history')).map(x=>x.origin),['release','chat']);
 const disabled=await command('publication.save',{revision:null,definition:{...d,id:'disabled',executor:{...d.executor,skill:'disabled-fixture'}}});
 const unavailable=await command('publication.start',{id:'disabled',revision:disabled.revision});
 assert.match((await wait(unavailable.id,'failed')).message,/无法调用 Skill/);
 assert.equal(prompts.length,2);
});

test('scheduled Chat keeps its system receipt and does not inherit current-user mutation authority', {timeout:5000}, async t => {
 const f = await fixture(t);
 const opened = await f.native.openScheduledTask({project_id:'local',remote_project_id:'p',task_id:'1'}, 'account:7');
 const input = {runId:'12'.repeat(32),sessionId:opened.session_id,accountScope:'account:7',workspaceId:'local',projectId:'p',taskId:'1',text:'existing'};
 await f.chat.delete({session_id:input.sessionId});
 assert.equal((await f.chat.getSnapshot()).sessions.some(session=>session.id===input.sessionId),false);
 let verifyTools;
 const verified = new Promise((resolve, reject) => {
  verifyTools=async options=>{
   try {
    const read=await f.call(options,{action:'read',task_id:'1'});
    assert.equal(read.task.id,'1');
    for (const action of ['auto.request','task.complete']) {
     await assert.rejects(options.dynamicToolProvider({tool:'arcorbit_call',arguments:{
      action,request_id:action,input:{authorization_quote:input.text}
     }}),/派发授权/);
    }
    resolve();
   } catch (error) { reject(error); throw error; }
  };
 });
 f.setOperation(verifyTools);
 await assert.rejects(f.chat.send({session_id:input.sessionId,client_request_id:`scheduled:${input.runId}:start`,text:input.text}), /来源/);
 await f.chat.sendScheduled(input);
 await verified;
 assert.equal((await f.chat.getSnapshot()).sessions.find(session=>session.id===input.sessionId)?.has_messages,true);
 const options=f.getOptions();
 assert.match(options.testPrompt,/定时计划触发/);
 assert.doesNotMatch(options.testPrompt,/判断后续谁需要恢复它/);
 assert.equal(options.yoloMode,false);
 const replay = await f.chat.sendScheduled(input);
 assert.deepEqual(replay.messages.filter(m=>m.kind==='text').map(m=>[m.role,m.content]), [['system',input.text]]);
 assert.equal(replay.selected_session_id,input.sessionId);
 await assert.rejects(f.chat.sendScheduled({...input,text:'不同内容'}), /其他内容/);
 const raw=await f.db.readStore();
 assert.equal(raw.chat.selected_session_id,'');
 assert.ok(!raw.sessions.local.find(session=>session.id===input.sessionId).brief_pending_message);
 f.setAccount('account:8');
 await assert.rejects(f.native.openScheduledTask({project_id:'local',remote_project_id:'p',task_id:'1'},'account:7'),/账号/);
});

test('scheduled result is persisted on the bound system turn and only the host writes completion', async t => {
 const f=await fixture(t);
 const {session_id:sessionId}=await f.native.openScheduledTask({project_id:'local',remote_project_id:'p',task_id:'1'},'account:7');
 const runId='ab'.repeat(32);
 const destination={sessionId,runId,accountScope:'account:7',workspaceId:'local',projectId:'p',taskId:'1',
  planRevision:3,taskContent:'existing',requestId:`scheduled:${runId}:start`};
 f.setOperation(async options=>{
  const call=arguments_=>options.dynamicToolProvider({tool:'arcorbit_scheduled_result',arguments:arguments_});
  await assert.rejects(call({outcome:'completed',summary:'没有证据'}),/证据/);
  await assert.rejects(call({outcome:'auto',summary:'未授权'}),/未授权/);
  const result={outcome:'completed',summary:'已写反馈摘要',evidence:['feedback-summary.md']};
  const receipt=await call(result);
  assert.equal(receipt.plan_revision,3);
  assert.equal(receipt.request_id,destination.requestId);
  assert.deepEqual(await call(result),receipt);
  assert.equal(f.work.tasks[0].state,'pending_review');
 });
 await f.chat.sendScheduled({...destination,text:'existing'});
 let turn;
 for(let attempts=0;attempts<100;attempts++){
  turn=await f.chat.readScheduledTurn(destination);
  if(turn.status==='completed' && !turn.busy)break;
  await new Promise(resolve=>setTimeout(resolve,10));
 }
 assert.equal(turn.status,'completed');
 assert.deepEqual(turn.result?.evidence,['feedback-summary.md']);
 assert.equal(turn.busy,false);
 await assert.rejects(f.chat.readScheduledTurn({...destination,planRevision:4}),/版本/);
 await f.native.completeScheduledTask(destination);
 await f.native.completeScheduledTask(destination);
 assert.equal(f.work.tasks[0].state,'completed');
 assert.equal(f.calls.filter(call=>call.action==='task.write').length,1);
});

test('the host transfers the exact scheduled brief and existing Chat to Auto without user authority', async t => {
 const f=await fixture(t);
 const {session_id:sessionId}=await f.native.openScheduledTask({project_id:'local',remote_project_id:'p',task_id:'1'},'account:7');
 const destination={sessionId,runId:'ef'.repeat(32),accountScope:'account:7',workspaceId:'local',projectId:'p',taskId:'1',
  planRevision:4,taskContent:'existing',allowAuto:true};
 f.automation.enqueueTask=async id=>{
  assert.equal(id,'1');
  const session=(await f.db.readStore()).sessions.local.find(item=>item.id===sessionId);
  assert.equal(session.brief_authorized_snapshot.scheduled_run_id,destination.runId);
  assert.equal(session.brief_authorized_snapshot.content,'existing');
  assert.equal(f.work.tasks[0].state,'pending');
  f.runtime.active_executions.push({task_id:id,session_id:sessionId,execution_id:'EXEC-SCHEDULED',phase:'running',
   brief_snapshot:session.brief_authorized_snapshot});
 };
 await assert.rejects(f.native.startScheduledAuto({...destination,allowAuto:false}),/未授权/);
 await f.native.startScheduledAuto(destination);
 assert.equal((await f.native.observeScheduledAuto(destination)).auto_execution_id,'EXEC-SCHEDULED');
 assert.equal(await f.native.observeScheduledAuto({...destination,runId:'aa'.repeat(32)}),null);
 assert.equal((await f.db.readStore()).messages[sessionId].length,0);
 await assert.rejects(f.native.completeScheduledTask(destination),/Auto 持有/);
});

const scheduledPlanInput={
 action:'create',name:'反馈摘要',content:'在 Workshop 获取本项目上一个工作日的反馈并汇总',
 output:'feedback.md',instructions:'按问题汇总并附反馈引用',completion:'反馈数量和引用可核对',
 trigger:{kind:'weekly',weekdays:[1,2,3,4,5],time:'09:00',time_zone:'Asia/Shanghai'}
};
const planCall=(options,arguments_)=>options.dynamicToolProvider({tool:'arcorbit_scheduled_plan',arguments:arguments_});

test('explicit Chat request creates and acknowledges one real plan through the page service',async t=>{
 const f=await fixture(t,{autoAssociate:true,scheduling:true});
 const text='每个工作日上午 9 点汇总项目新增反馈';
 const result=await f.send('',async options=>{
  await assert.rejects(planCall(options,{...scheduledPlanInput,authorization_quote:'另一条消息'}),/原文/);
  await assert.rejects(planCall(options,{...scheduledPlanInput,authorization_quote:text,allow_auto:true}),/尚未明确授权/);
  await assert.rejects(planCall(options,{...scheduledPlanInput,authorization_quote:text,project_id:'not-accessible'}),/工作区/);
  const input={...scheduledPlanInput,authorization_quote:text};
  const calls=await Promise.all([planCall(options,input),planCall(options,input)]);
  assert.deepEqual(calls[0],calls[1]);
  return calls[0];
 },{text});
 assert.equal(result.error,undefined);
 assert.match(f.getOptions().testPrompt,/独立可执行/);
 assert.equal(f.work.tasks.length,2);
 const saved=(await f.scheduledPlans.command('snapshot')).plans;
 assert.equal(saved.length,1);
 assert.equal(saved[0].id,result.result.plan.id);
 assert.equal(saved[0].definition.allow_auto,false);
 const receipts=result.snapshot.messages.filter(message=>message.native_result?.action==='scheduled_plan.create');
 assert.equal(receipts.length,1);
 assert.equal(receipts[0].native_result.plan.project_name,'Project');
 assert.equal(receipts[0].native_result.plan.time_zone,'Asia/Shanghai');
});

test('discussion, quoted commands, negation and another account cannot create a scheduled plan',async t=>{
 const f=await fixture(t,{scheduling:true});
 for(const text of ['你觉得如何创建定时任务？','讨论如下命令：\n> 请创建每天 9 点的定时任务',
  '请不要创建定时任务','创建一份定时任务说明','下面是示例：\n\x60\x60\x60\n请创建定时任务\n\x60\x60\x60']){
  const result=await f.send('',options=>planCall(options,{...scheduledPlanInput,authorization_quote:text}),{text});
  assert.match(result.error?.message,/当前用户明确要求/);
 }
 const text='请创建定时任务，每天 9 点检查本项目反馈';
 let audited;
 const check=new Promise((resolve,reject)=>{
  audited=async options=>{
   f.setAccount('account:8');
   try {
    await assert.rejects(planCall(options,{...scheduledPlanInput,authorization_quote:text}),/expired|过期|授权/);
    resolve();
   } catch(error) { reject(error); throw error; }
   finally { f.setAccount('account:7'); }
  };
 });
 await Promise.all([check,f.send('',audited,{text})]);
 assert.deepEqual((await f.scheduledPlans.command('snapshot')).plans,[]);
});

test('a reply to a missing trigger can complete the original creation in the same Chat',async t=>{
 const f=await fixture(t,{scheduling:true});
 const initial='请创建定时任务，自动保存项目反馈摘要';
 const first=await f.send('',options=>planCall(options,{action:'clarify',missing:['trigger'],authorization_quote:initial}),{text:initial});
 assert.equal(first.error,undefined);
 assert.equal((await f.scheduledService.snapshot('account:7')).plans.length,0);
 const answer='每周一 09:00，北京时间';
 const second=await f.send(first.id,options=>planCall(options,{...scheduledPlanInput,authorization_quote:answer,
  trigger:{...scheduledPlanInput.trigger,weekdays:[1]}}),{text:answer});
 assert.equal(second.error,undefined);
 const plan=(await f.scheduledService.snapshot('account:7')).plans[0];
 assert.deepEqual(plan.definition.trigger.weekdays,[1]);
 assert.equal((await f.db.readStore()).sessions.local.find(session=>session.id===first.id).scheduled_creation_pending,undefined);
});

test('unbound chat traces feedback through release and work, atomic conversion can be retried',async t=>{
 const feedback={id:'F',project_id:'p',content:'report',updated_at:'v1',feedback_source:'v2'};
 let writes=0;
 const f=await fixture(t,{withRelease:true,productPlatform:{
  feedback:async()=>[feedback,{...feedback,id:'foreign',project_id:'q'}],
  convert:async input=>{
   assert.deepEqual(input,{project_id:'p',feedback_id:'F',state:'pending_review',content:'fix report'});
   writes++;
   feedback.linked_task_id='2';
   const task={id:'2',project_id:'p',content:input.content,state:input.state};
   f.work.tasks.push(task);
   return {task};
  }
 }});
 const ref={kind:'feedback',id:'F',project_id:'local',remote_project_id:'p',updated_at:'v1'};
 const result=await f.send('',async options=>{
  const product=args=>options.dynamicToolProvider({tool:'arcorbit_product',arguments:args});
  assert.deepEqual((await product({action:'feedback.list'})).map(r=>r.id),['F']);
  const row=await product({action:'feedback.read',id:'F'});
  await options.dynamicToolProvider({tool:'arcorbit_release',arguments:{action:'history'}});
  assert.equal((await f.call(options,{action:'read',task_id:'1'})).task.id,'1');
  const args={action:'feedback.convert',id:'F',content:'fix report',version:row.version,authorization_quote:'转待办'};
  assert.equal((await product(args)).task.id,'2');
  return product(args);
 },{text:'查历史、核对后转待办',native_context:{refs:[ref]}},'accept');
 assert.ifError(result.error);
 assert.equal(writes,1);
 assert.equal(result.result.existing,true);
 assert.equal(result.snapshot.sessions.find(s=>s.id===result.id).task_id,'');
 assert.ok(result.snapshot.messages.some(m=>m.native_result?.feedback_id==='F' && m.native_result.task_id==='2'));
 assert.equal(result.snapshot.messages.find(m=>m.role==='user').native_context.refs[0].remote_project_id,'p');
 await assert.rejects(f.native.authorizeProductQuestion({project_id:'local',session_id:result.id,
   product_context:{product_id:'p',account:'account:7',task_id:''},native_context:{refs:[{...ref,updated_at:'stale'}]}}),/失效/);
});

test('product feedback refuses stale, unapproved and foreign actions, and Auto inspection stays read-only',async t=>{
 let sends=0;
 const feedback={id:'F',project_id:'p',content:'report',feedback_source:'v2'};
 const f=await fixture(t,{productPlatform:{feedback:async()=>[feedback],reply:async()=>{sends++;return {id:'M'}}}});
 f.runtime.active_executions.push({project_id:'p',execution_id:'E',task_id:'1'},{project_id:'other',execution_id:'hidden'});
 const result=await f.send('',async options=>{
  const product=args=>options.dynamicToolProvider({tool:'arcorbit_product',arguments:args});
  assert.deepEqual((await product({action:'executions'})).map(x=>x.execution_id),['E']);
  await assert.rejects(product({action:'feedback.read',id:'missing'}),/不存在/);
  const row=await product({action:'feedback.read',id:'F'});
  const args={action:'feedback.reply',id:'F',version:row.version,content:'reply',authorization_quote:'回复'};
  await assert.rejects(product({...args,authorization_quote:'未授权'}),/授权/);
  assert.equal((await product(args)).cancelled,true);
  feedback.content='changed';
  await assert.rejects(product(args),/最新反馈/);
  f.setAccount('account:8');
  await assert.rejects(product({action:'feedback.list'}),/authorization expired/);
 },{text:'回复'},'decline');
 assert.ifError(result.error);
 assert.equal(sends,0);
});

test('product materials support a versioned proposal without editing the record or creating a task',async t=>{
 const calls=[];
 const record={revision:3,description:'existing'};
 const f=await fixture(t,{productPlatform:{
  materials:async id=>{assert.equal(id,'p');return {id:'idea',record}},
  idea:async (id,action,input)=>{calls.push({id,action});return {proposal:{id:'proposal',...input}}}
 }});
 const result=await f.send('',async options=>{
  const product=args=>options.dynamicToolProvider({tool:'arcorbit_product',arguments:args});
  assert.deepEqual((await product({action:'materials'})).record,record);
  await assert.rejects(product({action:'idea.execute',authorization_quote:'request'}),/确认/);
  await assert.rejects(product({action:'idea.propose',revision:2,patch:{description:'old'}}),/最新/);
  return product({action:'idea.propose',revision:3,patch:{description:'new'}});
 });
 assert.ifError(result.error);
 assert.equal(result.result.id,'proposal');
 assert.equal(result.snapshot.messages.find(m=>m.native_result)?.native_result.status,'proposed');
 assert.equal(record.description,'existing');
 assert.deepEqual(calls,[{id:'idea',action:'product_propose'}]);
});

test('feedback reply displays the exact body for approval and writes only after acceptance',async t=>{
 const sent=[];
 const f=await fixture(t,{productPlatform:{
  feedback:async()=>[{id:'F',project_id:'p',feedback_source:'v2',content:'test'}],
  reply:async input=>{sent.push(input);return {id:'M',feedback_id:'F',project_id:'p'}}
 }});
 const result=await f.send('',async options=>{
  const product=args=>options.dynamicToolProvider({tool:'arcorbit_product',arguments:args});
  const {version}=await product({action:'feedback.read',id:'F'});
  return product({action:'feedback.reply',id:'F',version,content:'已收到',authorization_quote:'回复'});
 },{text:'请回复已收到'},'accept');
 assert.ifError(result.error);
 assert.match(result.snapshot.messages.find(m=>m.approval_method==='feedback.reply').content,/已收到/);
 assert.deepEqual(sent,[{project_id:'p',feedback_id:'F',content:'已收到'}]);
 assert.equal(result.result.message.id,'M');
});

test('lost feedback response preserves a recoverable receipt and reuses the linked task',async t=>{
 let calls=0;
 const row={id:'F',project_id:'p',feedback_source:'v2',content:'report'};
 const f=await fixture(t,{productPlatform:{
  feedback:async()=>[row],
  convert:async()=>{calls++;row.linked_task_id='2';throw Error('connection lost')},
  messages:async()=>[{feedback_id:'F',project_id:'p',id:'ok'},{feedback_id:'F',project_id:'other',id:'foreign'},{feedback_id:'X',id:'unrelated'}]
 }});
 const result=await f.send('',async options=>{
  const product=args=>options.dynamicToolProvider({tool:'arcorbit_product',arguments:args});
  const {version}=await product({action:'feedback.read',id:'F'});
  const args={action:'feedback.convert',id:'F',version,content:'fix',authorization_quote:'转待办'};
  await assert.rejects(product(args),/connection lost/);
  assert.deepEqual((await product({action:'feedback.messages',id:'F'})).map(m=>m.id),['ok']);
  return product(args);
 },{text:'转待办'},'accept');
 assert.ifError(result.error);
 assert.equal(calls,1);
 assert.equal(result.result.task_id,'2');
 const failed=result.snapshot.messages.find(m=>m.native_result?.status==='failed');
 assert.equal(failed.native_result.feedback_id,'F');
 const {renderConversationSurfaceMessage}=await import('../desktop/renderer/conversation-surface.mjs');
 assert.match(renderConversationSurfaceMessage(failed),/data-recover-feedback="F"/);
});
