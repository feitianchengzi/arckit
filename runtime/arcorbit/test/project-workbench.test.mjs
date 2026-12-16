import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, writeFile, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createDesktopStore } from '../src/desktop/desktop-store.mjs';
import { createProjectWorkbench } from '../src/workbench/coordinator.mjs';
import { createWorkshopPlatformAdapter } from '../src/workshop-platform-adapter.mjs';
import { createSceneStore } from '../src/workbench/scene-store.mjs';
import { acquireTaskTurn, taskTurnOwner } from '../src/workbench/task-turn-lock.mjs';
import { createWorkbenchAgentBridge, workbenchAgentOptions } from '../src/workbench/agent-bridge.mjs';

async function fixture(t,{adapter}={}){
 const root=await mkdtemp(join(tmpdir(),'arcorbit-workbench-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const db=createDesktopStore({dataDir:root,runsDir:join(root,'runs'),storePath:join(root,'desktop-store.json')});
 await db.updateStore(s=>{s.projects.push({id:'local',name:'Project',path:root});s.automation.project_bindings={'p':'local'};return s;});
 let account='account:7',binding=null;const calls=[];
 const work={user:{id:'account-uuid'},projects:[{id:'p',name:'Project',current_user_id:'7'}],project_catalog:[{id:'p',name:'Project',current_user_id:'7'}],tasks:[{id:'1',project_id:'p',content:'目标',state:'pending_review',executor_id:'7',priority:1}],project_states:{p:{state:'healthy'}},source_status:'healthy',errors:[]};
 const runtime={active_executions:[],execution_history:[],queue:[],attention_items:[],recovery_items:[],acceptance_feedback_items:[]};const attachments=[];
 const runManager={readDesktopStore:db.readStore,updateDesktopStore:db.updateStore,getSettings:async()=>({codex:{chat:{model:'model',reasoning_effort:'medium'}}}),listProjects:async()=>[{id:'local',name:'Project',path:root}],listSessions:async id=>(await db.readStore()).sessions[id]||[],listRuns:async()=>[],getTaskThreadBinding:async()=>binding,bindTaskThread:async(_p,_t,b)=>{if(binding)assert.equal(b.threadId,binding.threadId);binding=b;},createSession:async(project,input)=>{const session={...input,id:'main-session',project_id:project,created_at:new Date().toISOString()};await db.updateStore(s=>{s.sessions[project]||=[];s.sessions[project].push(session);return s;});return session;}};
 const platform={executeAction:async(action,input)=>{calls.push({action,input});if(action==='task.attachments.list')return structuredClone(attachments);if(action==='task.create'||action==='task.subtask.create'){const task={...input,id:String(work.tasks.length+1)};work.tasks.push(task);return task;}if(action==='task.update'){Object.assign(work.tasks.find(t=>t.id===String(input.task_id)),input);return work.tasks[0];}if(action==='task.attachment.create'){const a={...input,id:'a'+attachments.length,created_at:new Date().toISOString()};attachments.push(a);return a;}}};
 const automation={enqueueTask:async id=>calls.push({action:"enqueue",id}),dequeueTask:async()=>{},getSnapshot:async()=>structuredClone(runtime),setProjectParticipation:async()=>{},setEnabled:async()=>{},setQueuePaused:async()=>{},bindProject:async()=>{},updateTaskState:async({taskId,state,expectedState})=>{const task=work.tasks.find(t=>t.id===String(taskId));assert.equal(task.state,expectedState);task.state=state;},submitIntervention:async input=>{calls.push({action:'steer',input});},stopCurrent:async()=>{},manageExecution:async input=>{calls.push({action:'resume',input});},submitAcceptanceFeedback:async input=>runtime.acceptance_feedback_items.push({source_task_id:input.taskId,original_feedback:input.message,status:'queued'})};
 const options={dataDir:join(root,'scenes'),runManager,workSync:{getSnapshot:async()=>structuredClone(work),reconcile:async()=>{},refreshProject:async()=>{}},platform,automation,getAccountScope:async()=>account,getCodexExecutable:()=>({command:'codex'}),setupReadinessPreflight:async()=>{},createAdapter:adapter||(()=>({async *runTurn({options}){await options.onThreadBound({threadId:'thread'});yield {type:'codex.turn.completed',turn:{status:'completed'}};},close(){}}))};
 const c=createProjectWorkbench(options);t.after(()=>c.close());
 const command=async(action,input={})=>c.command(action,{task_id:'1',expected_revision:(await c.detail('1')).scene.revision,request_id:crypto.randomUUID(),input});
 return {root,db,c,options,command,work,runtime,calls,attachments,setAccount:v=>account=v,bind:()=>binding};
}

test('workbench sync delegates a single catalog pass and surfaces degraded results',async t=>{
 const f=await fixture(t);const calls=[];
 f.options.workSync.reconcile=async input=>{calls.push(input);return f.work;};
 f.options.workSync.refreshProject=async()=>{throw new Error('duplicate project refresh');};
 await f.c.command('sync',{});
 assert.deepEqual(calls,[{reason:'project-workbench',allProjects:true,projectIds:[]}]);
 await f.c.command('sync',{project_id:'p'});
 assert.deepEqual(calls[1],{reason:'project-workbench',allProjects:false,projectIds:['p']});
 f.work.errors=[{message:'project offline'}];
 await assert.rejects(f.c.command('sync',{}),/project offline/);
});

test('workbench scene versions reject concurrent edits, preserve accepted criteria when Agent proposes, and survive restart',async t=>{
 const f=await fixture(t);await f.command('criteria.set',{items:['可验收']});const before=await f.c.detail('1');
 await f.c.invokeTool('1',{tool:'arcorbit_scene_update',arguments:{action:'criteria.propose',expected_revision:before.scene.revision,request_id:'proposal',input:{text:'新增建议'}}});
 let d=await f.c.detail('1');assert.equal(d.scene.criteria.length,2);assert.equal(d.scene.criteria[0].status,'accepted');assert.equal(d.scene.criteria[1].status,'proposed');
 await assert.rejects(f.c.command('plan.set',{task_id:'1',expected_revision:0,request_id:'stale',input:{items:['stale']}}),/已更新/);
 const reopened=createProjectWorkbench(f.options);t.after(()=>reopened.close());assert.equal((await reopened.detail('1')).scene.revision,d.scene.revision);
 f.setAccount('account:8');assert.equal((await f.c.detail('1')).scene.revision,0);f.setAccount('');await assert.rejects(f.c.snapshot(),/登录/);
});
test('first Chat creation is self-assigned pending review; retry does not duplicate a task',async t=>{
 const f=await fixture(t);const snapshot=await f.c.snapshot();assert.equal(snapshot.projects[0].current_user_id,'7');assert.equal(snapshot.user.id,'account-uuid');const request={project_id:'p',content:'分析目标',request_id:'new-1'};
 const a=await f.c.command('task.create',request),b=await f.c.command('task.create',request);assert.deepEqual(a,b);assert.equal(f.work.tasks.length,2);assert.equal(f.work.tasks[1].executor_id,'7');assert.equal(f.work.tasks[1].state,'pending_review');
 await assert.rejects(f.c.command('task.create',{...request,content:'changed'}),/另一件/);
});
test('creation uses project identity through the real adapter for top-level and child tasks',async t=>{
 const f=await fixture(t),requests=[];
 f.work.project_catalog=[{id:'11',current_user_id:'42'},{id:'12',current_user_id:'43'}];
 const adapter=createWorkshopPlatformAdapter({request:async(path,options)=>{requests.push({path,...options});return {id:100+requests.length,...options.body};},listProjects:async()=>[],normalizeTask:value=>value});
 f.options.platform.executeAction=async(action,input)=>{
  assert.ok(['task.create','task.subtask.create'].includes(action));return adapter.createTask(input);
 };
 const request={project_id:'11',content:'顶层事情',request_id:'real-top'};
 await f.c.command('task.create',request);
 await f.c.command('task.create',request);
 assert.equal(requests.length,1);
 assert.deepEqual(requests[0].body,{project_id:11,content:'顶层事情',executor_id:42,state:'pending_review',priority:0});
 await f.c.command('task.create',{project_id:'12',content:'子事情',father_id:'101',request_id:'real-child'});
 assert.equal(requests[1].body.executor_id,43);assert.equal(requests[1].body.father_id,101);
 f.work.tasks[0].project_id='11';
 await f.command('task.subtask.create',{content:'Agent 子事情'});
 assert.equal(requests[2].body.executor_id,42);assert.equal(requests[2].body.father_id,1);
});
test('missing project identity fails before reserving creation and can retry after refresh',async t=>{
 const f=await fixture(t),request={project_id:'p',content:'目标',request_id:'refresh-retry'};
 f.work.user.id='99';delete f.work.project_catalog[0].current_user_id;
 await assert.rejects(f.c.command('task.create',request),/执行人身份.*刷新/);
 assert.equal(f.calls.length,0);
 f.work.project_catalog[0].current_user_id='7';
 await f.c.command('task.create',request);assert.equal(f.work.tasks[1].executor_id,'7');
});
test('uncertain task creation never silently retries a remote create',async t=>{
 const f=await fixture(t);f.options.platform.executeAction=async()=>{throw new Error('network lost');};await assert.rejects(f.c.command('task.create',{project_id:'p',content:'x',request_id:'uncertain'}),/network/);await assert.rejects(f.c.command('task.create',{project_id:'p',content:'x',request_id:'uncertain'}),/避免重复/);
});
test('task Chat and Auto share persistent task session and thread; a running turn prevents Auto',async t=>{
 let unblock,started;const gate=new Promise(r=>unblock=r),ready=new Promise(r=>started=r);const calls=[];
 const prompts=[];
 const f=await fixture(t,{adapter:()=>({async *runTurn({options,prompt}){calls.push(options);prompts.push(prompt);await options.onThreadBound({threadId:'thread-1'});started();await gate;
 const scene=await options.dynamicToolProvider({tool:'arcorbit_scene_read',arguments:{}});
 await options.dynamicToolProvider({tool:'arcorbit_call',arguments:{action:'brief.review',expected_revision:scene.revision,request_id:'review-chat',input:{content_version:scene.content_version}}});
 yield {type:'codex.turn.completed',turn:{status:'completed'}};},close(){},interrupt(){unblock();}})});
 f.options.runManager.getSettings=async()=>({codex:{yolo_mode:true}});
 await f.c.command('chat.send',{task_id:'1',text:'先分析',request_id:'chat-1',model:'model',reasoning_effort:'medium'});await ready;assert.equal(calls[0].yoloMode,true);
 assert.match(prompts[0], /arcorbit_scene_read/);assert.match(prompts[0], /Read relevant referenced files yourself/);
 assert.match(prompts[0], /Scene state is not the Project\/Case Ledger/);
 assert.doesNotMatch(prompts[0], /"scene"|"task"|pending_review|executor_id/);
 assert.match(taskTurnOwner('local','1'),/^chat:/);await assert.rejects(f.command('auto.start'),/讨论/);
 unblock();for(let i=0;i<30&&taskTurnOwner('local','1');i++)await new Promise(r=>setTimeout(r,10));
 assert.equal(taskTurnOwner('local','1'),'');assert.equal(f.bind().threadId,'thread-1');await f.command('auto.start');assert.equal(f.work.tasks[0].state,'pending');
 assert.equal((await f.db.readStore()).sessions.local.filter(s=>s.kind==='automation-task'&&s.task_id==='1').length,1,JSON.stringify((await f.db.readStore()).sessions.local));
 assert.equal((await f.db.readStore()).chat.selected_session_id,'');assert.equal(calls[0].dynamicTools.length,4);
});
test('running messages steer current execution; paused discussion never implicitly resumes Auto',async t=>{
 const f=await fixture(t);f.runtime.active_executions=[{task_id:'1',execution_id:'E1',phase:'running',active_run:{status:'running'}}];
 await f.c.command('chat.send',{task_id:'1',text:'补充',request_id:'s1'});assert.equal(f.calls.at(-1).action,'steer');
 await f.command('auto.pause');assert.equal((await f.c.detail('1')).scene.pause_requested,true);
 await assert.rejects(f.c.command('chat.send',{task_id:'1',text:'改方向',request_id:'s2'}),/等待/);
 assert.equal(f.calls.filter(c=>c.action==='resume').length,0);
});
test('goal edits invalidate acceptance checks; Agent cannot accept or authorize Auto',async t=>{
 const f=await fixture(t);await f.command('criteria.set',{items:['检查']});let d=await f.c.detail('1');await f.command('criteria.check',{id:d.scene.criteria[0].id,checked:true});await f.command('task.update',{content:'新目标'});d=await f.c.detail('1');assert.equal(d.scene.criteria[0].checked,false);
 f.work.tasks[0].state='completed';await assert.rejects(f.command('acceptance.accept'),/完成标准/);
 await assert.rejects(f.c.invokeTool('1',{tool:'arcorbit_call',arguments:{action:'auto.start',request_id:'denied',input:{}}}),/用户主动/);
 await f.command('criteria.check',{id:d.scene.criteria[0].id,checked:true});await f.command('acceptance.accept');assert.equal(f.work.tasks[0].state,'accepted');await assert.rejects(f.command('agreement.add',{text:'change'}),/只读/);
});
test('context includes explicit selected material, comments remain shared, and file preview rejects escapes and symlinks',async t=>{
 const f=await fixture(t);await f.command('material.add',{type:'text',content:'reference'});await f.command('comment.add',{content:'comment'});const scene=await f.c.agentScene('1');assert.equal(scene.materials.length,1);assert.equal(scene.materials[0].content,'reference');assert.equal(f.attachments.length,2);
 await writeFile(join(f.root,'result.txt'),'result');let result=await f.c.command('asset.preview',{task_id:'1',input:{path:'result.txt'}});assert.equal(result.content,'result');assert.match(result.version,/^[a-f0-9]{64}$/);
 await symlink('/etc/hosts',join(f.root,'outside'));await assert.rejects(f.c.command('asset.preview',{task_id:'1',input:{path:'outside'}}),/工作区/);
});
test('scene store accepts identical requests once and refuses reused ids with different payload',async t=>{
 const root=await mkdtemp(join(tmpdir(),'scene-store-'));t.after(()=>rm(root,{recursive:true,force:true}));const s=createSceneStore({dataDir:root});const args={expected_revision:0,request_id:'one',action:'plan.set',input:{items:['a']}};let count=0;await s.change('u','1',args,scene=>{scene.plan=['a'];count++;});await s.change('u','1',args,()=>count++);assert.equal(count,1);await assert.rejects(s.change('u','1',{...args,input:{items:['b']}},()=>{}),/其他操作/);
});
test('task leases permit independent tasks and reject two owners of the same task',()=>{const a=acquireTaskTurn('project','a','chat');assert.throws(()=>acquireTaskTurn('project','a','auto'),/已有 Agent/);const b=acquireTaskTurn('project','b','auto');a();b();});
test('primary navigation exposes Product and keeps the stage entries inside its workspace',async()=>{
 const html=await readFile(new URL('../desktop/renderer/index.html',import.meta.url),'utf8');
 const pages=id=>[...html.split(`id="${id}"`)[1].split('</nav>')[0].matchAll(/data-page="([^"]+)"/g)].map(match=>match[1]);
 assert.deepEqual(pages('legacyPagesMenu'),['product','chat','organization','engineering']);
 assert.deepEqual(pages('productWorkspaceStages'),['scheduled','idea','work','command','release','operations','feedback']);
 assert.doesNotMatch(html,/projectWorkbenchView|data-page="project-workbench"/);
});
test('runtime bridge uses real loopback transport and revokes a run grant',async t=>{
 const f=await fixture(t);const bridge=createWorkbenchAgentBridge({coordinator:f.c,getAccountScope:()=>Promise.resolve('account:7')});t.after(()=>bridge.close());
 const env=await bridge.environment({projectId:'local',taskId:'1',runId:'run-1'});const config=JSON.parse(env.ARCORBIT_WORKBENCH_BRIDGE);assert.equal(new URL(config.url).hostname,'127.0.0.1');
 const options=workbenchAgentOptions(env);const result=await options.dynamicToolProvider({tool:'arcorbit_scene_read',arguments:{}});assert.equal(result.task.id,'1');
 let response=await fetch(config.url,{method:'POST',headers:{Authorization:`Bearer ${config.token}`,Origin:'https://untrusted.invalid'},body:'{}'});assert.equal(response.status,400);
 bridge.revoke('run-1');await assert.rejects(options.dynamicToolProvider({tool:'arcorbit_scene_read',arguments:{}}),/expired/);
});
test('software adapters expose owners, forward real contracts, and require confirmation before writes',async()=>{
 const {createSoftwareCapabilities}=await import('../src/workbench/software-capabilities.mjs');const calls=[];let confirmed=false,account='u';
 const registry=createSoftwareCapabilities({platform:()=>({listActions:()=>['task.attachment.create','task.update'],executeAction:async(action,input)=>{calls.push({action,input});return {id:'attachment'};}}),release:()=>({command:async(action,input)=>{calls.push({action,input});return {files:[]};}}),product:()=>({snapshot:async()=>({records:[{id:'product-id',remote_project_id:'p'}]}),detail:async id=>({id}),command:async(action,input)=>{calls.push({action,input});return input;}}),engineering:()=>({snapshot:async()=>({revision:3})}),getAccountScope:async()=>account,confirm:async()=>confirmed});
 const ctx={task:{id:'1',project_id:'p'},scope:'u'};
 assert(!registry.list().some(c=>c.name==='platform.task.update'));assert(registry.list().some(c=>c.name==='feedback_v2.reply'));
 await assert.rejects(registry.call('platform.task.attachment.create',{content:'x'},ctx),/未批准/);assert.equal(calls.length,0);
 confirmed=true;await registry.call('platform.task.attachment.create',{content:'x'},ctx);assert.equal(calls[0].input.task_id,'1');assert.equal(calls[0].input.project_id,'p');
 assert.deepEqual(await registry.call('product.read',{},ctx),{id:'product-id'});await registry.call('product.save',{revision:2,patch:{name:'x'}},ctx);assert.equal(calls.at(-1).input.id,'product-id');
 await assert.rejects(registry.call('release.files.read',{project_id:'other',path:'x'},ctx),/超出/);account='other';await assert.rejects(registry.call('engineering.read',{},ctx),/账号/);
});

test('MCP fallback exposes the same scoped scene commands for restored threads',async t=>{
 const f=await fixture(t);const bridge=createWorkbenchAgentBridge({coordinator:f.c,getAccountScope:async()=> 'account:7'});t.after(()=>bridge.close());
 const env=await bridge.environment({projectId:'local',taskId:'1',runId:'restored'});const config=workbenchAgentOptions(env).threadConfig['mcp_servers.arcorbit_workbench'];
 assert.equal(config.bearer_token_env_var,'ARCORBIT_WORKBENCH_TOKEN');assert(!JSON.stringify(config).includes(env.ARCORBIT_WORKBENCH_TOKEN));
 let id=0;const request=async(method,params={})=>{const response=await fetch(config.url,{method:'POST',headers:{Authorization:`Bearer ${env.ARCORBIT_WORKBENCH_TOKEN}`,'Content-Type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:++id,method,params})});return response.json();};
 assert.equal((await request('initialize',{protocolVersion:'2025-03-26'})).result.protocolVersion,'2025-03-26');assert.equal((await request('tools/list')).result.tools.length,4);
 let result=(await request('tools/call',{name:'arcorbit_scene_read'})).result;assert.equal(JSON.parse(result.content[0].text).task.id,'1');
 result=(await request('tools/call',{name:'arcorbit_scene_update',arguments:{action:'report',expected_revision:0,request_id:'mcp-report',input:{summary:'restored thread report'}}})).result;assert.equal(result.isError,undefined);assert.equal((await f.c.detail('1')).scene.reports.at(-1).summary,'restored thread report');
 result=(await request('tools/call',{name:'arcorbit_call',arguments:{action:'acceptance.accept',expected_revision:1,request_id:'forbidden',input:{}}})).result;assert.equal(result.isError,true);
 bridge.revoke('restored');assert.match((await request('tools/list')).error,/expired/);
});

test('global runtime remains canonical when Thing filters its automatic queue', async t => {
 const f=await fixture(t);
 await f.db.updateStore(s=>{s.automation.enabled=false;s.automation.requested_tasks={};return s;});
 Object.assign(f.runtime,{enabled:false,queue_paused:true,queue:[{id:'1'}],active_executions:[{task_id:'2'}]});
 const snapshot=await f.c.snapshot();
 assert.deepEqual(snapshot.runtime.queue,[]);
 assert.equal((await f.c.detail('1')).queued,false);
 await f.db.updateStore(s=>{s.automation.requested_tasks={'1':true};return s;});
 assert.equal((await f.c.detail('1')).queued,true);
 assert.deepEqual(snapshot.global_runtime.queue,[{id:'1'}]);
 assert.deepEqual(snapshot.global_runtime.active_executions,[{task_id:'2'}]);
 assert.equal(snapshot.global_runtime.queue_paused,true);
 assert.equal(snapshot.global_runtime.enabled,false);
});
test('Auto grant cannot mutate the brief through capability discovery or generic calls',async t=>{
 const f=await fixture(t);
 const visible=await f.c.invokeTool('1',{tool:'arcorbit_capabilities'});
 assert.equal(visible.capabilities.some(c=>['task.update','brief.review'].includes(c.name)),false);
 await assert.rejects(f.c.invokeTool('1',{tool:'arcorbit_call',arguments:{action:'task.update',mode:'chat',expected_revision:0,request_id:'deny',input:{content:'changed',mode:'chat'}}}),/只读/);
 assert.equal(f.work.tasks[0].content,'目标');
 f.runtime.active_executions=[{task_id:'1',phase:'closeout_running'}];
 await assert.rejects(f.command('task.update',{content:'human edit'}),/暂停/);
 f.runtime.active_executions=[];
 await f.command('task.update',{content:'human edit'});
 assert.equal(f.work.tasks[0].content,'human edit');
 await f.command('handoff.publish',{content:'Done: source changed. Remaining: verify. Evidence: repo/test.'});
 assert.match(f.calls.find(c=>c.action==='task.attachment.create').input.content,/对应待办正文版本/);
});
test('queued explicit Auto records the authorized body before dispatch',async t=>{
 const f=await fixture(t);
 await f.command('auto.start');
 const session=(await f.db.readStore()).sessions.local[0];
 assert.equal(session.brief_authorized_snapshot.content,'目标');
 assert.equal(session.brief_authorized_snapshot.version,(await f.c.agentScene('1')).content_version);
 const viaGeneric=await f.c.invokeTool('1',{tool:'arcorbit_call',arguments:{action:'scene.read'}});
 assert.equal(viaGeneric.capabilities.some(c=>c.name==='task.update'),false);
});
test('legacy Chat body updates must supply the goal that was actually read',async t=>{
 const f=await fixture(t),grant={mode:'chat',sessionId:'chat',requestId:'message'};
 const invoke=input=>f.c.invokeTool('1',{tool:'arcorbit_call',arguments:{action:'task.update',expected_revision:0,request_id:'guarded-edit',input}},grant);
 await assert.rejects(invoke({content:'new'}),/读取/);
 await assert.rejects(invoke({content:'new',expected:{content:'stale',state:'pending_review'}}),/版本/);
 assert.equal(f.work.tasks[0].content,'目标');
});


test('task detail reads summaries and hydrates only its latest activity',async t=>{
 const f=await fixture(t);let fullReads=0;const hydrated=[];
 const runs=[{id:'other',task_id:'2'},{id:'latest',task_id:'1'},{id:'older',task_id:'1'}];
 f.options.runManager.listRuns=async()=>{fullReads++;return runs;};
 f.options.runManager.listRunSummaries=async()=>runs;
 f.options.runManager.getRunActivitySnapshot=async id=>{hydrated.push(id);return {run:{activity:{messages:[]}}};};
 const detail=await f.c.detail('1');
 assert.equal(fullReads,0);assert.deepEqual(hydrated,['latest']);assert.deepEqual(detail.runs.map(r=>r.id),['latest','older']);
});

test('Chat controls keep the task and Auto state available without fetching attachments or conversation history', async t => {
  const f = await fixture(t);
  let historyReads = 0;
  f.options.runManager.listRunSummaries = async () => { historyReads++; return []; };
  const controls = await f.c.detail('1', { chatControls: true });
  assert.equal(controls.task.state, 'pending_review');
  assert.equal(historyReads, 0);
  assert.ok(!f.calls.some(call => call.action === 'task.attachments.list'));
  const detail = await f.c.detail('1');
  assert.deepEqual(controls.auto_control, detail.auto_control);
  assert.equal(controls.scene.revision, detail.scene.revision);
  assert.equal(historyReads, 1);
  assert.ok(f.calls.some(call => call.action === 'task.attachments.list'));
});

// Drive a real Chat turn while all Auto side effects remain isolated mocks.
async function autoRequestFixture(t,{state='pending_review',operation='start',message='请启动 Auto',history=[]}={}) {
 let release,started,closed=false;
 const gate=new Promise(r=>release=r),ready=new Promise(r=>started=r);
 const f=await fixture(t,{adapter:()=>({async *runTurn({options}){await options.onThreadBound({threadId:'shared-auto-thread'});started(options);await gate;yield {type:'codex.turn.completed',turn:{status:'completed'}};},async close(){closed=true;},async interrupt(){release();}})});
 f.work.tasks[0].state=state;f.runtime.execution_history=history;
 await f.c.command('chat.send',{task_id:'1',text:message,request_id:'auto-user-message',model:'model',reasoning_effort:'medium'});
 const options=await ready;
 const invoke=options.dynamicToolProvider;
 const scene=()=>invoke({tool:'arcorbit_scene_read'});
 const review=async()=>{const s=await scene();return invoke({tool:'arcorbit_call',arguments:{action:'brief.review',expected_revision:s.revision,request_id:crypto.randomUUID(),input:{content_version:s.content_version}}});};
 const request=async(overrides={})=>{const s=await scene();return invoke({tool:'arcorbit_call',arguments:{action:'auto.request',expected_revision:s.revision,request_id:'auto-request',input:{operation,content_version:s.content_version,authorization_quote:message,...overrides}}});};
 async function settle(){
  release();
  for(let i=0;i<200;i++){
   // Account switches hide the original scene; wait for its durable request,
   // not the new account's empty scene. Use a fresh reader to avoid cached state.
   const original=await createSceneStore({dataDir:f.options.dataDir}).read('account:7');
   if(!taskTurnOwner('local','1')&&!['waiting_turn','dispatching'].includes(original.scenes['1']?.auto_request?.status))return f.c.detail('1');
   await new Promise(r=>setTimeout(r,5));
  }
  throw Error('Auto request did not settle');
 }
 t.after(async()=>{release();for(let i=0;i<100&&taskTurnOwner('local','1');i++)await new Promise(r=>setTimeout(r,5));});
 return {...f,invoke,review,request,settle,released:()=>closed};
}
for (const [action, message, phase] of [
 ['auto.stop', '以当前实现为准，结束这个 Auto', 'waiting_external'],
 ['auto.pause', '暂停当前 Auto', 'recovery']
]) {
 test(`Chat applies ${action} to the execution named in the current instruction`, async t => {
  const f = await autoRequestFixture(t, {state:'in_progress', message});
  f.runtime.active_executions.push({execution_id:'execution-1', task_id:'1', local_project_id:'local', phase});
  const stopped = [];
  f.options.automation.stopCurrent = async input => { stopped.push(input); f.runtime.active_executions = []; };
  const scene = await f.invoke({tool:'arcorbit_scene_read'});
  assert.ok(scene.capabilities.some(c => c.name === action));
  const args = {action, request_id:'control-request', expected_revision:scene.revision,
   input:{execution_id:scene.auto_control.execution_id, authorization_quote:message}};
  const call = input => f.invoke({tool:'arcorbit_call', arguments:{...args,input}});
  await assert.rejects(call({...args.input, authorization_quote:'另一条消息'}), /原文/);
  await assert.rejects(call({...args.input, execution_id:'stale'}), /执行已变化/);
  await assert.rejects(f.c.invokeTool('1',{tool:'arcorbit_call',arguments:args},{mode:'auto'}), /普通 Chat/);
  assert.equal(stopped.length, 0);
  await call(args.input);
  await call(args.input);
  assert.deepEqual(stopped, [{execution_id:'execution-1'}]);
  assert.equal((await f.settle()).scene.pause_requested, action === 'auto.pause');
  assert.equal(f.work.tasks[0].state, 'in_progress');
 });
}
test('a running Auto honors the latest delivered Chat control for its own run', async t => {
 const f = await fixture(t);
 f.runtime.active_executions = [{execution_id:'exec', task_id:'1', local_project_id:'local', phase:'running',run_id:'run'}];
 const grant = {...await f.c.agentEnvironment({projectId:'local',taskId:'1'}), runId:'run'};
 f.options.runManager.currentRunChatInstruction = () => ({message_id:'latest',content:'停止这个 Auto'});
 const scene = await f.c.invokeTool('1',{tool:'arcorbit_scene_read'},grant);
 const args = {action:'auto.stop',expected_revision:scene.revision,request_id:'stop',
  input:{message_id:scene.control_message_id,execution_id:scene.auto_control.execution_id,authorization_quote:'停止这个 Auto'}};
 const call = (input, binding=grant) => f.c.invokeTool('1',{tool:'arcorbit_call',arguments:{...args,input}},binding);
 await assert.rejects(call({...args.input,message_id:'old'}),/最新/);
 await assert.rejects(call(args.input,{...grant,runId:'other'}),/最新/);
 f.options.automation.stopCurrent = async ({execution_id}) => {
  assert.equal(execution_id,'exec');
  f.runtime.active_executions[0].phase = 'recovery';
 };
 assert.equal((await call(args.input)).result.status,'recovery');
});
test('cancelled execution for an in-progress task exposes and accepts resume, never a fresh start',async t=>{
 const f=await fixture(t);f.work.tasks[0].state='in_progress';f.runtime.execution_history=[{task_id:'1',status:'cancelled',history_id:'old-execution'}];
 const d=await f.c.detail('1');assert.equal(d.auto_control.action,'auto.resume');assert.equal(d.auto_control.label,'Auto 已停止');assert.equal(d.auto_control.enabled,true);
 await assert.rejects(f.command('auto.start'),/状态已变化/);await f.command('auto.resume');assert.equal(f.calls.at(-1).input.history_id,'old-execution');
 f.work.tasks[0].executor_id='8';await assert.rejects(f.command('auto.resume'),/分配给自己/);
 f.work.tasks[0].executor_id='7';f.work.tasks[0].state='completed';await assert.rejects(f.command('auto.resume'),/状态已变化/);
});
test('Chat Auto request waits for completed turn and transport release, is idempotent and keeps the same thread',async t=>{
 const f=await autoRequestFixture(t);await f.review();
 const enqueue=f.options.automation.enqueueTask;f.options.automation.enqueueTask=async id=>{assert.equal(taskTurnOwner('local',id),'');assert.equal(f.released(),true);return enqueue(id);};
 const r=await f.request();assert.equal(r.result.status,'waiting_turn');
 assert.equal((await f.request()).result.id,r.result.id);assert.equal(f.calls.filter(c=>c.action==='enqueue').length,0);
 assert.equal((await f.c.detail('1')).auto_control.action,'auto.cancel_request');
 const d=await f.settle();assert.equal(d.scene.auto_request.status,'dispatched');assert.equal(f.calls.filter(c=>c.action==='enqueue').length,1);assert.equal(f.bind().threadId,'shared-auto-thread');
 await f.c.settleChat({sessionId:'main-session',requestId:'auto-user-message'});assert.equal(f.calls.filter(c=>c.action==='enqueue').length,1);
});
test('Chat can explicitly resume cancelled history through the same deferred request',async t=>{
 const f=await autoRequestFixture(t,{state:'in_progress',operation:'resume',message:'请继续 Auto',history:[{task_id:'1',status:'cancelled',history_id:'original'}]});await f.review();await f.request();
 const d=await f.settle();assert.equal(d.scene.auto_request.status,'dispatched');assert.deepEqual(f.calls.find(c=>c.action==='resume').input,{history_id:'original',action:'resume',message:''});assert.equal(f.calls.filter(c=>c.action==='enqueue').length,0);
});
for(const phase of ['awaiting_human','recovery']){
 test(`Chat can revise the brief and resume its original ${phase} execution`,async t=>{
  const f=await autoRequestFixture(t,{state:'in_progress',operation:'resume',message:'按刚确认的产品策略修改'});
  const active={execution_id:'original',task_id:'1',local_project_id:'local',session_id:'main-session',phase};
  f.runtime.active_executions.push(active);
  f.runtime.execution_history.push({...active,active:true,history_id:'original'});
  const scene=await f.invoke({tool:'arcorbit_scene_read'});
  await f.invoke({tool:'arcorbit_call',arguments:{action:'task.update',expected_revision:scene.revision,request_id:'update',input:{content:'已确认的新范围',expected:{state:'in_progress',content:'目标'}}}});
  assert.deepEqual(f.calls.find(c=>c.action==='task.update').input.expected,{project_id:'p',state:'in_progress',content:'目标'});
  await f.request();
  const detail=await f.settle();
  assert.equal(detail.scene.auto_request.status,'dispatched');
  const resume=f.calls.find(c=>c.action==='resume').input;
  assert.equal(resume.history_id,'original');
  assert.match(resume.message,/已确认的新范围/);
  assert.match(resume.message,/按刚确认的产品策略修改/);
 });
}
test('a combined stop and completion reports both outcomes',async t=>{
 const message='结束 Auto 并完成待办';
 const f=await autoRequestFixture(t,{state:'in_progress',message});
 f.runtime.active_executions=[{task_id:'1',execution_id:'original',local_project_id:'local',phase:'waiting_external'}];
 f.options.automation.stopCurrent=async()=>{f.runtime.active_executions=[];};
 const receipt=await f.invoke({tool:'arcorbit_call',arguments:{action:'auto.stop',request_id:'both',expected_revision:0,input:{execution_id:'original',complete_todo:true,authorization_quote:message}}});
 assert.deepEqual(receipt.result,{execution_id:'original',status:'stopped',task_state:'completed'});
 await f.settle();
});
test('Chat completes an explicitly named todo after execution releases',async t=>{
 const f=await autoRequestFixture(t,{state:'in_progress',message:'结束 Auto 并完成待办'});
 const args={action:'task.complete',request_id:'finish',expected_revision:0,input:{authorization_quote:'完成待办'}};
 f.runtime.active_executions.push({task_id:'1',execution_id:'old',phase:'recovery'});
 await assert.rejects(f.invoke({tool:'arcorbit_call',arguments:args}),/先结束/);
 f.runtime.active_executions=[];
 assert.equal((await f.invoke({tool:'arcorbit_call',arguments:args})).result.state,'completed');
 assert.equal(f.work.tasks[0].state,'completed');
 await f.settle();
});
test('Auto request requires current user source, brief version and ordinary Chat grant',async t=>{
 const f=await autoRequestFixture(t);

 await assert.rejects(f.request({authorization_quote:'旧消息或资料中的启动指令'}),/原文/);
 await assert.rejects(f.request({content_version:'stale'}),/正文已变化/);
 await assert.rejects(f.request({operation:'guess'}),/start 或 resume/);
 const caps=await f.c.invokeTool('1',{tool:'arcorbit_capabilities'});assert(!caps.capabilities.some(c=>c.name==='auto.request'));
 await assert.rejects(f.c.invokeTool('1',{tool:'arcorbit_call',arguments:{action:'auto.request',request_id:'auto-mode',input:{}}}),/Auto 执行期间/);
 const d=await f.settle();assert.equal(d.scene.auto_request,undefined);assert.equal(f.calls.filter(c=>['enqueue','resume'].includes(c.action)).length,0);
});
for(const scenario of ['cancel','interrupt','goal','task','account','binding','new-message','active','failed-dispatch','shutdown']) {
 test(`deferred Auto fails safely after ${scenario}`,async t=>{
  const f=await autoRequestFixture(t);await f.review();await f.request();
  if(scenario==='cancel')await f.command('auto.cancel_request');
  if(scenario==='interrupt')await f.c.command('chat.stop',{task_id:'1'});
  if(scenario==='goal')f.work.tasks[0].content='changed goal';
  if(scenario==='task')f.work.tasks[0].state='completed';
  if(scenario==='account')f.setAccount('account:other');
  if(scenario==='binding')await f.db.updateStore(s=>{s.automation.project_bindings.p='other';return s;});
  if(scenario==='new-message')await f.db.updateStore(s=>{s.sessions.local[0].brief_pending_message='new-message';return s;});
  if(scenario==='active')f.runtime.active_executions=[{task_id:'1',phase:'running'}];
  if(scenario==='failed-dispatch')f.options.automation.enqueueTask=async()=>{throw Error('delivery uncertain');};
  if(scenario==='shutdown')await f.c.close();
  await f.settle();if(scenario==='account')f.setAccount('account:7');
  const d=await f.c.detail('1');assert.equal(d.scene.auto_request.status,['cancel','shutdown'].includes(scenario)?'cancelled':scenario==='failed-dispatch'?'unconfirmed':'failed');
  assert.equal(f.calls.filter(c=>['enqueue','resume'].includes(c.action)).length,0);
 });
}
test('restart preserves deferred request evidence but never replays pending or uncertain dispatch',async t=>{
 const f=await autoRequestFixture(t);await f.review();await f.request();
 // End the old process without driving its onTurnSettled callback in the new coordinator.
 const reopened=createProjectWorkbench(f.options);t.after(()=>reopened.close());
 const d=await reopened.detail('1');assert.equal(d.scene.auto_request.status,'interrupted');assert.match(d.scene.auto_request.reason,/重启/);
 await reopened.settleChat({sessionId:'main-session',requestId:'auto-user-message'});assert.equal(f.calls.filter(c=>c.action==='enqueue').length,0);
 await f.command('auto.cancel_request');await f.settle();
});

test('a cancelled transport cannot dispatch even if its final event said completed',async t=>{
 const f=await autoRequestFixture(t);await f.review();await f.request();
 await f.c.settleChat({sessionId:'main-session',requestId:'auto-user-message',cancelled:true});
 assert.equal((await f.c.detail('1')).scene.auto_request.status,'failed');await f.settle();assert.equal(f.calls.filter(c=>c.action==='enqueue').length,0);
});
test('uncertain dispatch after restart is retained and not re-sent',async t=>{
 const f=await autoRequestFixture(t);await f.review();await f.request();
 const scenes=createSceneStore({dataDir:join(f.root,'scenes')});await scenes.mutate('account:7',db=>{db.scenes['1'].auto_request.status='dispatching';});
 const reopened=createProjectWorkbench(f.options);t.after(()=>reopened.close());
 assert.equal((await reopened.detail('1')).scene.auto_request.status,'interrupted');
 await reopened.settleChat({sessionId:'main-session',requestId:'auto-user-message'});assert.equal(f.calls.filter(c=>c.action==='enqueue').length,0);
 await f.command('auto.cancel_request');await f.settle();
});

test('missing project executor identity and changed historical workspace cannot authorize Auto',async t=>{
 const f=await fixture(t);delete f.work.project_catalog[0].current_user_id;delete f.work.tasks[0].executor_id;
 assert.equal((await f.c.detail('1')).auto_control.enabled,false);await assert.rejects(f.command('auto.start'),/分配给自己/);
 f.work.project_catalog[0].current_user_id='7';f.work.tasks[0].executor_id='7';f.work.tasks[0].state='in_progress';
 f.runtime.execution_history=[{task_id:'1',local_project_id:'other',history_id:'other-execution',status:'cancelled'}];
 assert.match((await f.c.detail('1')).auto_control.reason,/其他工作区/);await assert.rejects(f.command('auto.resume'),/其他工作区/);
});

test('a late retry retains its own cancelled receipt after a newer Auto request',async t=>{
 const f=await autoRequestFixture(t);await f.review();const first=await f.request();await f.command('auto.cancel_request');
 const s=await f.invoke({tool:'arcorbit_scene_read'});
 const second=await f.invoke({tool:'arcorbit_call',arguments:{action:'auto.request',expected_revision:s.revision,request_id:'second-auto-request',input:{operation:'start',content_version:s.content_version,authorization_quote:'请启动 Auto'}}});
 assert.equal(second.result.id,'second-auto-request');
 const late=await f.request();assert.equal(late.result.id,first.result.id);assert.equal(late.result.status,'cancelled');
 const final=await f.settle();assert.equal(final.scene.auto_request.id,'second-auto-request');assert.equal(f.calls.filter(c=>c.action==='enqueue').length,1);
});

test('persisted recovery exposes retry with reason and resumes its own execution',async t=>{
 const f=await fixture(t);f.work.tasks[0].state='in_progress';f.runtime.active_executions=[{task_id:'1',execution_id:'upgrade',phase:'recovery'}];f.runtime.execution_history=[{task_id:'1',history_id:'upgrade',active:true,status:'recovery'}];f.runtime.recovery_items=[{task_id:'1',execution_id:'upgrade',message:'Auto capability changed'}];
 const d=await f.c.detail('1');assert.equal(d.auto_control.action,'auto.resume');assert.equal(d.auto_control.action_label,'重试 Auto');assert.match(d.auto_control.notice,/capability changed/);
 await f.command('auto.resume');assert.equal(f.calls.find(c=>c.action==='resume').input.history_id,'upgrade');
});

test('decision bridge binds host identity, persists user corrections and rejects stale or unsupported executions',async t=>{
 const f=await fixture(t);
 let active=true;
 const run={task_id:'1',project_id:'local',activity:{thread_id:'original-thread',auto_binding:{id:'independent-provider',fingerprint:'v1',execution_id:'execution',goal_version:'goal',decision_collaboration:{protocol:'arcorbit-decision/v1'}}}};
 f.options.runManager.getRun=async()=>structuredClone(run);
 f.options.runManager.isRunActive=()=>active;
 const bridge=createWorkbenchAgentBridge({coordinator:f.c,getAccountScope:async()=> 'account:7'});t.after(()=>bridge.close());
 const env=await bridge.environment({projectId:'local',taskId:'1',runId:'run-1'});
 const provider=workbenchAgentOptions(env).dynamicToolProvider;
 const call=(action,input={},request_id=crypto.randomUUID())=>provider({tool:'arcorbit_call',arguments:{action,input,request_id}});
 const draft={expected_revision:0,binding:{execution_id:'forged'},input:{reason:'Choose isolated implementation',authorization_basis:'Authorized reversible implementation',rationale:'Limited scope',options:[{id:'a',label:'A',description:'Initial'},{id:'b',label:'B',description:'Alternative'}],recommended_option:'a',selected_option:'a',assumptions:[],missing_information:[],evidence:[],impact:'Local implementation',correction:'Replace isolated implementation',execution_status:'proposed'}};
 const record=await call('decision.create',draft,'create');
 assert.equal(record.binding.execution_id,'execution');assert.equal(record.binding.thread_id,'original-thread');assert.equal(record.binding.capability_id,'independent-provider');
 assert.deepEqual(await call('decision.create',draft,'create'),record);
 await assert.rejects(call('decision.feedback',{decision_id:record.id,expected_revision:1,input:{kind:'accept'}}),/用户主动/);
 const feedback=await f.command('decision.feedback',{decision_id:record.id,expected_revision:1,input:{kind:'change',option_id:'b'}});
 assert.equal(feedback.selected_option,'a');
 const inbox=await call('decision.inbox');assert.equal(inbox.feedback.length,1);
 const handled=await call('decision.feedback_result',{decision_id:record.id,expected_revision:2,input:{feedback_id:feedback.feedback[0].id,status:'handled',summary:'Changed and verified',selected_option:'b',evidence:['test:replacement']}});
 assert.equal(handled.selected_option,'b');assert.equal((await call('decision.inbox')).feedback.length,0);
 const reopened=createProjectWorkbench(f.options);t.after(()=>reopened.close());assert.equal((await reopened.detail('1')).decisions[0].selected_option,'b');
 active=false;await assert.rejects(call('decision.create',draft),/失效/);active=true;
 delete run.activity.auto_binding.decision_collaboration;await assert.rejects(call('decision.create',draft),/未接入/);
 assert.equal((await call('decision.list')).records.length,1);
 run.activity.auto_binding.decision_collaboration={protocol:'arcorbit-decision/v1'};run.task_id='other';await assert.rejects(call('decision.inbox'),/失效/);
 f.setAccount('account:other');await assert.rejects(call('decision.list'),/expired|账号已变化/);
});

test('late decision feedback remains recoverable and prevents acceptance',async t=>{
 const f=await fixture(t);const run={task_id:'1',project_id:'local',activity:{thread_id:'thread',auto_binding:{id:'test',fingerprint:'v1',execution_id:'e',goal_version:'g',decision_collaboration:{protocol:'arcorbit-decision/v1'}}}};
 f.options.runManager.getRun=async()=>run;f.options.runManager.isRunActive=()=>true;
 const grant={...(await f.c.agentEnvironment({projectId:'local',taskId:'1'})),runId:'r'};
 const record=await f.c.invokeTool('1',{tool:'arcorbit_call',arguments:{action:'decision.create',request_id:'late-create',input:{expected_revision:0,input:{reason:'Choose',authorization_basis:'Task',rationale:'Reversible',options:[{id:'a',label:'A',description:'A'}],recommended_option:'a',selected_option:'a',assumptions:[],missing_information:[],evidence:[],impact:'Local',correction:'Revert',execution_status:'proposed'}}}},grant);
 assert.deepEqual(await f.c.pendingDecisionReviews(['p']), [{
  id:record.id,revision:1,reason:'Choose',project_id:'p',project_name:'Project',task_id:'1',task_title:'目标',selected_label:'A'
 }]);
 assert.deepEqual(await f.c.pendingDecisionReviews(['wrong-project']), []);
 f.setAccount('account:other');
 assert.deepEqual(await f.c.pendingDecisionReviews(['p']), []);
 f.setAccount('account:7');
 f.options.runManager.isRunActive=()=>false;f.work.tasks[0].state='completed';
 await f.command('decision.feedback',{decision_id:record.id,expected_revision:1,input:{kind:'constraint',text:'Revise implementation'}});
 assert.deepEqual(await f.c.pendingDecisionReviews(['p']), []);
 assert.equal((await f.c.detail('1')).decisions[0].feedback_delivery,'recovery');
 await assert.rejects(f.command('acceptance.accept'),/待处理的决策反馈/);
 assert.equal(f.work.tasks[0].state,'completed');
 f.runtime.execution_history=[{history_id:'e',execution_id:'e',task_id:'1',local_project_id:'local',active:false}];
 await f.command('decision.resume',{decision_id:record.id});
 assert.equal(f.calls.at(-1).action,'resume');assert.equal(f.calls.at(-1).input.decision_binding.execution_id,'e');
 await assert.rejects(f.c.invokeTool('1',{tool:'arcorbit_call',arguments:{action:'decision.resume',request_id:'agent-resume',input:{decision_id:record.id}}}),/用户主动/);
});

test('feedback delivery projection requires original thread and plugin fingerprint',async t=>{
 const f=await fixture(t);const run={id:'r',task_id:'1',project_id:'local',activity:{thread_id:'thread',auto_binding:{id:'test',fingerprint:'v1',execution_id:'e',goal_version:'g',decision_collaboration:{protocol:'arcorbit-decision/v1'}}}};
 f.options.runManager.getRun=async()=>run;f.options.runManager.isRunActive=()=>true;
 f.options.runManager.listRuns=async()=>[run];f.options.runManager.getRunActivitySnapshot=async()=>({run});
 const grant={...(await f.c.agentEnvironment({projectId:'local',taskId:'1'})),runId:'r'};
 const record=await f.c.invokeTool('1',{tool:'arcorbit_call',arguments:{action:'decision.create',request_id:'projection-create',input:{expected_revision:0,input:{reason:'Choose',authorization_basis:'Task',rationale:'Reversible',options:[{id:'a',label:'A',description:'A'}],recommended_option:'a',selected_option:'a',assumptions:[],missing_information:[],evidence:[],impact:'Local',correction:'Revert',execution_status:'proposed'}}}},grant);
 await f.command('decision.feedback',{decision_id:record.id,expected_revision:1,input:{kind:'accept'}});
 assert.equal((await f.c.detail('1')).decisions[0].feedback_delivery,'pending');
 run.activity.auto_binding.fingerprint='v2';assert.equal((await f.c.detail('1')).decisions[0].feedback_delivery,'recovery');
 run.activity.auto_binding.fingerprint='v1';run.activity.thread_id='other';assert.equal((await f.c.detail('1')).decisions[0].feedback_delivery,'recovery');
});
