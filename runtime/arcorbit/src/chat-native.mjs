import {productTool,productAction,checkFeedbackRefs} from './chat-product.mjs';
import { publicationTool } from './release/publication-tool.mjs';
import {pendingAutoRequest,canDiscussExecution} from './workbench/auto-control.mjs';
import { AUTO_HANDOFF_INSTRUCTIONS, AUTO_START_AUTHORIZATION } from './chat-auto-mode.mjs';
import {briefSnapshot,briefVersion,CHAT_CONTEXT_INSTRUCTIONS,CHAT_BRIEF_INSTRUCTIONS,AUTO_BRIEF_INSTRUCTIONS} from './workbench/brief-policy.mjs';
import { matchesLocalTask } from './task-filter.mjs';
import {createHash,randomUUID} from 'node:crypto';
import {findSessionById} from './desktop/desktop-store.mjs';
import {normalizeChatContext} from './chat-context.mjs';
import {acquireTaskTurn,taskTurnOwner} from './workbench/task-turn-lock.mjs';
import {createWorkbenchAgentBridge,workbenchAgentOptions} from './workbench/agent-bridge.mjs';
import {workbenchTools} from './workbench/protocol.mjs';
import { consultationTool } from './chat-consultations.mjs';
import { normalizeScheduledResult, scheduledResultTool } from './scheduling/result.mjs';
import { answersScheduledPlanQuestion, explicitlyAllowsScheduledAuto, explicitlyDisallowsScheduledAuto, isScheduleCreationRequest, requiredScheduleDetails, scheduledPlanTool } from './scheduling/chat-plan.mjs';
import {listWorkspaceFiles,workspacePath} from './release/workspace-files.mjs';
const active=s=>['starting','running','waiting_approval'].includes(s?.status);
const version=t=>createHash('sha256').update(JSON.stringify([t.content,t.priority,t.state,t.updated_at])).digest('hex');
const nativeTools=[{
 name:'arcorbit_todo',
 description:[
  'List, read, create, associate, update or review Workshop todos in the current project. list/read/create return full objects; update/review return compact receipts.',
  'brief_origin describes provenance: seed is raw initial input, curated is organized content, and unknown has no provenance. A provenance label does not indicate approval or readiness.',
  'Before updating, read the current todo. update requires the latest version and a reason. On conflict, reread before retrying. review records the current version for the associated todo. These operations neither finish the task nor authorize Auto.',
  'create requires a stable request_id reused on retries; associate=true binds this thread only if no main todo exists, false creates another task. bind requires task_id, expected_task_id (empty when unassociated), and a stable request_id. Only empty targets are supported, and rebinding requires both todos and the session to have no thread or execution history. Conflicts never switch or merge conversations.'
 ].join(' '),
 inputSchema:{type:'object',properties:{action:{type:'string',enum:['list','read','create','bind','update','review']},task_id:{type:'string'},content:{type:'string'},priority:{type:'integer'},version:{type:'string'},request_id:{type:'string'},associate:{type:'boolean'},expected_task_id:{type:'string'},reason:{type:'string'}},required:['action'],additionalProperties:false}
}];
export function createChatNative({productPlatform,runManager,workSync,workbench,automation,chat,getAccountScope,resolveSceneSkills,listProjectMembers=async()=>[],autoAssociate=true,consultations=null,release=null,scheduledPlans=null}){
 const tools=[...nativeTools,...(productPlatform?[productTool]:[]),...(release?[publicationTool]:[]),...(consultations?[consultationTool]:[]),...(scheduledPlans?[scheduledPlanTool]:[]),...workbenchTools];
 const leases=new Map(),turns=new Map(),queues=new Map();
 // Catalog, authorization and task context use metadata only. Receipts still update messages.
 const readStore=()=>runManager.readDesktopChatMetadata?.() || runManager.readDesktopStore();
 const queryWork=(select,view)=>workSync.querySnapshot ? workSync.querySnapshot(select,{},view) : workSync.getSnapshot().then(snapshot=>select(snapshot));
 const projectCatalog=work=>work.project_catalog?.length?work.project_catalog:work.projects||[];
 const updateStore=fn=>runManager.updateDesktopStoreWithMessages?.(fn) || runManager.updateDesktopStore(fn);
 const readSessionMessages=sessionId=>runManager.readDesktopChatSnapshotStore?.({session_id:sessionId}) ||
  runManager.readDesktopStoreWithMessages?.() || runManager.readDesktopStore();
 async function projectContext(projectId,sessionId='',taskId=null,remoteProjectId=''){
  const view=await runManager.captureDesktopStateView?.();
  const [scope,store]=await Promise.all([getAccountScope(view),view?.state || readStore()]);
  if(!scope)throw Error('请先登录 Workshop 后使用待办能力。');
  const local=store.projects.find(p=>p.id===projectId);if(!local)throw Error('本地工作区不可用。');
  const session=sessionId?findSessionById(store,sessionId)?.session:null;
  if(sessionId&&(!session||session.project_id!==projectId))throw Error('会话与工作区不匹配。');
  if(session?.workbench_account_scope&&session.workbench_account_scope!==scope)throw Error('会话属于另一个账号。');
  const {project,work,ownerId}=await queryWork((snapshot,readProject)=>{
   const remote=projectCatalog(snapshot).filter(p=>store.automation.project_bindings?.[p.id]===projectId);
   const boundProjectId = session?.remote_project_id || remoteProjectId;
   const project=boundProjectId?remote.find(p=>String(p.id)===String(boundProjectId)):remote.length===1?remote[0]:null;
   if(!project)throw Error('请为当前工作区绑定唯一的可访问项目。');
   const ownerId=String(project.current_user_id || snapshot.user?.id || '');
   if(taskId==='')return {project,ownerId,work:{tasks:[],tags:[]}};
   const record=readProject?.(project.id);
   const tasks=(readProject ? record?.tasks || [] : snapshot.tasks || []).filter(t=>String(t.project_id)===String(project.id)&&(taskId===null||String(t.id)===taskId));
   const tags=taskId===null?(readProject ? record?.tags || [] : snapshot.tags || []).filter(t=>String(t.project_id)===String(project.id)):[];
   return {project,ownerId,work:{tasks,tags}};
  },view);
  return {scope,store,work,local,project,session,ownerId};
 }
 async function authorizeSession(session,accessContext){
  if(!session.workbench_account_scope)return true;
  if(accessContext){
   accessContext.nativeScope ||= Promise.all([accessContext.accountScope ?? getAccountScope(),queryWork(snapshot=>({project_catalog:projectCatalog(snapshot)}))]);
   const [scope,work]=await accessContext.nativeScope,store=accessContext.store;
   return scope===session.workbench_account_scope&&(work.project_catalog?.length?work.project_catalog:work.projects||[]).some(p=>String(p.id)===String(session.remote_project_id)&&store.automation.project_bindings?.[p.id]===session.project_id);
  }
  try{await projectContext(session.project_id,session.id,'');return true}catch{return false}
 }
 function taskIn(ctx,id){const t=(ctx.work.tasks||[]).find(t=>String(t.id)===String(id)&&String(t.project_id)===String(ctx.project.id));if(!t)throw Error('待办不存在、不可访问或不属于当前项目。');return t}
 async function sync(ctx,taskId=null){
  const reconcile=workSync.reconcileStatus || workSync.reconcile;
  const result=await reconcile({reason:'chat-native',allProjects:false,projectIds:[String(ctx.project.id)]});
  const errors=(result?.errors||[]).filter(e=>!e.project_id||String(e.project_id)===String(ctx.project.id));
  if(errors.length)throw Error('待办同步失败：'+errors.map(e=>e.message).join('；'));
  const next=await projectContext(ctx.local.id,ctx.session?.id,taskId,String(ctx.project.id));
  if(next.scope!==ctx.scope||String(next.project.id)!==String(ctx.project.id))throw Error('账号或项目绑定已变化，请重试。');
  return next;
 }
 function sourceKey(ctx,id){return JSON.stringify([ctx.scope,String(id)])}
 function publicTask(ctx,t){const s=Object.values(ctx.store.sessions||{}).flat().find(s=>String(s.task_id)===String(t.id)&&s.project_id===ctx.local.id&&(!s.workbench_account_scope||s.workbench_account_scope===ctx.scope));return {id:String(t.id),project_id:ctx.local.id,remote_project_id:String(t.project_id),content:t.content,title:String(t.content||'待办').split('\n')[0].replace(/^#+\s*/, '').slice(0,100),brief_origin:s?.brief_curated_version===briefVersion(t.content)?'curated':s?.main_task_creation?.content===t.content?'seed':'unknown',state:t.state,is_mine:String(t.executor_id)===String(ctx.project.current_user_id),version:version(t),session_id:s?.id||'',source_session_id:ctx.store.chat?.task_sources?.[sourceKey(ctx,t.id)]||''}}
 async function ensureMainTask(projectId,sessionId,content,{curated=false}={}){
  return serial('main:'+sessionId,async()=>{
   let ctx=await projectContext(projectId,sessionId);
   if(ctx.session.pending_task_binding){await bindTask({...ctx.session.pending_task_binding,project_id:projectId,session_id:sessionId},{agent:true});return projectContext(projectId,sessionId);}
   if(ctx.session.task_id)return ctx;
   if(!active(ctx.session))throw Error('当前回合已停止，未创建主待办。');
   if(curated&&!ctx.session.thread_id)throw Error('会话尚未完成绑定，请在本对话重试交接。');
   let goal=content;
   if(!curated && !ctx.session.main_task_creation){
    const history=await (runManager.readDesktopChatSnapshotStore?.({session_id:sessionId}) || runManager.readDesktopStoreWithMessages?.() || runManager.readDesktopStore());
    const first=(history.messages?.[sessionId]||[]).find(message=>message.role==='user'&&!message.start_auto)?.content;
    if(first&&first!==content)goal=`${first}\n\n本次补充：\n${content}`;
   }
   // Persist the creation identity/content before any remote write. Retry never invents another todo.
   await updateStore(store=>{const s=findSessionById(store,sessionId).session;
    s.workbench_account_scope=ctx.scope;s.remote_project_id=String(ctx.project.id);
    s.main_task_creation ||= {request_id:'chat-main:'+sessionId,content:String(goal).trim(),...(curated?{curated:true}:{})};return store});
   ctx=await projectContext(projectId,sessionId);
   const pending=ctx.session.main_task_creation;
   const result=await workbench.command('task.create',{project_id:String(ctx.project.id),request_id:pending.request_id,content:pending.content});
   ctx=await sync(ctx);const task=taskIn(ctx,result.task_id);
   if(curated&&!leases.has(sessionId))leases.set(sessionId,acquireTaskTurn(projectId,task.id,`chat:${sessionId}`));
   if(ctx.session.thread_id)await runManager.bindTaskThread(projectId,task.id,{threadId:ctx.session.thread_id});
   await updateStore(store=>{const s=findSessionById(store,sessionId).session;
    if(s.workbench_account_scope!==ctx.scope)throw Error('账号已变化，未关联待办。');
    const other=(store.sessions[projectId]||[]).find(x=>String(x.task_id)===String(task.id)&&x.id!==sessionId);
    if(other)throw Error('该待办已有主会话，不能替换对话历史。');
    Object.assign(s,{kind:'automation-task',task_id:String(task.id),remote_project_id:String(task.project_id),chat_hidden:false});
    if(pending.curated&&pending.content===task.content)s.brief_curated_version=briefVersion(task.content);
    return store});
   chat.notifyNative?.(sessionId);return projectContext(projectId,sessionId);
  });
 }
 async function createTask(input){
  let ctx=await projectContext(input.project_id);
  if(!String(input.content||'').trim()||!input.request_id)throw Error('请输入目标与创建标识。');
  const result=await workbench.command('task.create',{project_id:String(ctx.project.id),content:input.content,request_id:input.request_id,...(input.executor_id?{executor_id:input.executor_id}:{})});
  ctx=await sync(ctx);return {task:publicTask(ctx,taskIn(ctx,result.task_id))};
 }
 async function catalog(input){
  const store=await readStore(),session=input.session_id?findSessionById(store,input.session_id)?.session:null;
  const projectId=session?.project_id||input.project_id;const local=store.projects.find(p=>p.id===projectId);if(!local)throw Error('请选择工作区。');
  let ctx=null,error='';try{ctx=await projectContext(projectId,input.session_id);if(input.refresh)ctx=await sync(ctx)}catch(e){error=e.message}
  if(input.tasks_only)return {project_id:projectId,remote_project_id:ctx?String(ctx.project.id):"",error,tasks:ctx?ctx.work.tasks.map(t=>publicTask(ctx,t)):[]};
  const binding=await resolveSceneSkills(local.path);
  const skills=(binding?.skills||[]).filter(s=>!s.disabled).map(s=>({id:s.name,kind:'skill',label:s.name,path:s.skillPath,project_id:projectId}));
  // The composer offers root files, not directory browsing; Chat's file tree owns navigation.
  const files=await listWorkspaceFiles(local.path,'',{filesOnly:true});
  let filterMembers=[],filterError='';
  if(ctx&&input.include_task_filters){try{filterMembers=await listProjectMembers(String(ctx.project.id))}catch(e){filterError='筛选成员读取失败：'+e.message}}
  const projectTasks=ctx?(ctx.work.tasks||[]).filter(t=>String(t.project_id)===String(ctx.project.id)):[];
  const taskFilters=input.task_filters||{};
  return {project_id:projectId,error,filter_error:filterError,filter_members:filterMembers,filter_tags:ctx?(ctx.work.tags||[]).filter(t=>String(t.project_id)===String(ctx.project.id)):[],task_list:projectTasks.filter(t=>matchesLocalTask(t,taskFilters)).map(t=>publicTask(ctx,t)),tasks:ctx?(ctx.work.tasks||[]).filter(t=>String(t.project_id)===String(ctx.project.id)).map(t=>publicTask(ctx,t)):[],capabilities:ctx?[{id:'create',kind:'native',label:'创建待办'},{id:'summarize',kind:'native',label:'整理为待办'}]:[],skills,files:files.map(f=>({...f,kind:'file',id:f.path,label:f.path,project_id:projectId}))};
 }
 async function openTask(input, scheduledScope=''){
  return serial('bind:'+input.project_id,async()=>{
   const taskId = String(input.task_id || '');
   const existingOnly = input.existing_only === true;
   let ctx = await projectContext(input.project_id, '', existingOnly ? taskId : '', existingOnly || scheduledScope ? input.remote_project_id : '');
   if (scheduledScope && ctx.scope !== scheduledScope) throw Error('定时派发的账号已变化。');
   if (!existingOnly) ctx = await sync(ctx, taskId);
   if (scheduledScope && (ctx.scope !== scheduledScope || await getAccountScope() !== scheduledScope)) throw Error('定时派发的账号已变化。');
   const task = taskIn(ctx, taskId);
   let session=Object.values(ctx.store.sessions||{}).flat().find(s=>s.project_id===ctx.local.id&&String(s.task_id)===String(task.id));
   if(session?.workbench_account_scope&&session.workbench_account_scope!==ctx.scope)throw Error('该待办会话属于其他账号。');
   if(scheduledScope && session?.remote_project_id && session.remote_project_id!==String(task.project_id))throw Error('该待办会话属于其他项目。');
   if (existingOnly && (!session || (session.remote_project_id && String(session.remote_project_id) !== String(task.project_id)))) {
    throw Error('找不到该待办对应的本机 Chat 对话。');
   }
   if(Object.values(ctx.store.sessions||{}).flat().some(s=>s.project_id===ctx.local.id&&s.pending_task_binding?.task_id===String(task.id)))throw Error('待办有未完成的绑定请求，请先重试原请求。');
   const binding=await runManager.getTaskThreadBinding(ctx.local.id,task.id);
   if(!session)session=await runManager.createSession(ctx.local.id,{kind:'automation-task',task_id:String(task.id),remote_project_id:String(task.project_id),title:publicTask(ctx,task).title});
   const updateMetadata = runManager.updateDesktopChatMetadata || updateStore;
   await updateMetadata(store=>{const s=findSessionById(store,session.id).session;if(s.workbench_account_scope&&s.workbench_account_scope!==ctx.scope)throw Error('该待办会话属于其他账号。');s.workbench_account_scope=ctx.scope;s.chat_hidden=false;s.thread_id=binding?.threadId||s.thread_id||'';s.source_session_id=store.chat?.task_sources?.[sourceKey(ctx,task.id)]||'';return store});
   // Opening only selects the shared identity; reading never starts an Agent turn.
   return {session_id:session.id,task:publicTask(ctx,task)};
  });
 }
 // One implementation for Desktop and the Agent. Task leases also exclude Runtime starts.
 async function bindTask(input,{agent=false}={}){
  const target=String(input.task_id||'').trim(),requestId=String(input.request_id||'').trim();
  if(!target||!requestId||typeof input.expected_task_id!=='string')throw Error('绑定需要 task_id、expected_task_id 与稳定 request_id。');
  return serial('bind:'+input.project_id,async()=>{
   let ctx=await sync(await projectContext(input.project_id,input.session_id));
   const session=ctx.session;if(!session)throw Error('请先选择会话。');
   const task=taskIn(ctx,target),source=String(session.task_id||'');
   if(source===target)return {action:'bind',task:publicTask(ctx,task),already_associated:true,session_id:session.id};
   if(source!==input.expected_task_id)throw Error('当前关联已变化，请刷新后重试。');
   if((active(session)||session.status==='interrupting')&&!agent)throw Error('会话正在执行，请等待当前轮结束。');
   const pending=session.pending_task_binding;
   if(pending&&pending.account_scope!==ctx.scope)throw Error('未完成绑定属于其他账号。');
   if(pending&&(pending.task_id!==target||pending.request_id!==requestId))throw Error('存在未完成的绑定，请重试原请求。');
   const owner=`chat:${session.id}`,releases=[];let targetRelease;
   try{
    for(const id of [...new Set([source,target].filter(Boolean))].sort()){
     if(taskTurnOwner(ctx.local.id,id)===owner&&agent)continue;
     const release=acquireTaskTurn(ctx.local.id,id,owner);releases.push(release);if(id===target)targetRelease=release;
    }
    const runtime=await automation.getSnapshot({});
    const runs=await runManager.listRuns({projectId:ctx.local.id});
    const allSessions=Object.values(ctx.store.sessions||{}).flat();
    if(allSessions.some(s=>s.id!==session.id&&s.project_id===ctx.local.id&&(String(s.task_id)===target||s.pending_task_binding?.task_id===target)))throw Error('目标待办已有会话，请使用“打开待办会话”。');
    for(const id of [source,target].filter(Boolean)){
     if(taskIn(ctx,id).state==='in_progress')throw Error('待办正在执行，不能绑定或改绑。');
     const binding=await runManager.getTaskThreadBinding(ctx.local.id,id);
     // Only a persisted interrupted request may finish its own binding write.
     if(binding?.threadId&&!(pending&&id===target&&binding.threadId===pending.thread_id))throw Error('待办已有 thread，不能绑定或改绑。');
     if([...runtime.active_executions||[],...runtime.execution_history||[],...runtime.queue||[],...runs].some(x=>String(x.task_id)===id))throw Error('待办已有执行记录或正在排队，不能绑定或改绑。');
     const scene=await workbench.agentScene(id);
     if(pendingAutoRequest(scene.auto_request))throw Error('待办存在待处理的 Auto 请求。');
    }
    if(source&&(session.thread_id||session.turn_id))throw Error('当前关联会话已有 thread，不能改绑。');
    // Persist the intent before the separate thread file write. Retrying the same request
    // recovers a crash between stores without treating someone else's thread as empty.
    await updateStore(store=>{
     const s=findSessionById(store,session.id)?.session;
     if(!s||String(s.task_id||'')!==source||s.thread_id!==session.thread_id||(!agent&&(active(s)||s.status==='interrupting'))||(agent&&!active(s)))throw Error('会话已变化，请刷新后重试。');
     if(Object.values(store.sessions||{}).flat().some(x=>x.id!==s.id&&x.project_id===ctx.local.id&&(String(x.task_id)===target||x.pending_task_binding?.task_id===target)))throw Error('目标待办已有会话。');
     s.pending_task_binding={account_scope:ctx.scope,task_id:target,expected_task_id:source,request_id:requestId,thread_id:session.thread_id||''};return store;
    });
    if(session.thread_id)await runManager.bindTaskThread(ctx.local.id,target,{threadId:session.thread_id});
    await updateStore(store=>{
     const s=findSessionById(store,session.id)?.session;
     if(!s||String(s.task_id||'')!==source||s.pending_task_binding?.request_id!==requestId||(agent&&!active(s)))throw Error('会话已变化，绑定待重试。');
     Object.assign(s,{kind:'automation-task',task_id:target,remote_project_id:String(task.project_id),workbench_account_scope:ctx.scope,chat_hidden:false,auto_associate_task:true});
     delete s.pending_task_binding;delete s.brief_review;delete s.brief_curated_version;delete s.main_task_creation;delete s.source_session_id;
     return store;
    });
    if(agent){leases.get(session.id)?.();leases.set(session.id,targetRelease);releases.splice(releases.indexOf(targetRelease),1);}
    ctx=await projectContext(ctx.local.id,session.id);
    chat.notifyNative?.(session.id);
    return {action:'bind',task:publicTask(ctx,task),associated:true,session_id:session.id};
   }finally{for(const release of releases.reverse())release();}
  });
 }
 function compactTask(task){const {content,...rest}=task;return rest}
 async function receipt(ctx,result){
  result={...result,task:compactTask(result.task)};
  await updateStore(store=>{(store.messages[ctx.session.id] ||= []).push({id:'NATIVE-'+randomUUID(),session_id:ctx.session.id,role:'tool',kind:'tool',content:`待办 #${result.task.id} · ${result.action}`,native_result:result,status:'completed',created_at:new Date().toISOString()});return store});
  chat.notifyNative?.(ctx.session.id);
 }
 async function invokeTool(sessionId,params){
  const turn=turns.get(sessionId);if(!turn)throw Error('该轮原生能力已失效。');
  const args=typeof params.arguments==='string'?JSON.parse(params.arguments):params.arguments||{};
  if(params.tool===scheduledPlanTool.name)return invokeScheduledPlan(sessionId,turn,args);
  if(turn.scheduleCreation && params.tool!=='arcorbit_todo')throw Error('本轮仅处理定时计划创建。');
  let ctx=await projectContext(turn.projectId,sessionId);if(ctx.scope!==turn.scope||ctx.local.path!==turn.workspace)throw Error('账号或工作区已变化。');
  if(!active(ctx.session))throw Error('该轮已经结束。');
  if(turn.scheduleCreation && !['read','list'].includes(args.action))throw Error('本轮不修改待办。');
  if(params.tool===scheduledResultTool.name){
   if(!turn.scheduled || ctx.session.task_id!==turn.scheduled.taskId ||
    String(ctx.project.id)!==turn.scheduled.projectId)throw Error('需要本次定时计划的有效回合。');
   const result=normalizeScheduledResult(args,turn.scheduled.allowAuto);
   await updateStore(store=>{
    const session=findSessionById(store,sessionId)?.session;
    const message=store.messages[sessionId]?.find(item=>item.role==='system' && item.client_request_id===turn.requestId);
    if(!active(session)||session.retry_client_request_id!==turn.requestId||!message||
      message.scheduled_plan_revision!==turn.scheduled.planRevision||message.scheduled_turn_status)throw Error('定时回合已结束或版本已变化。');
    if(message.scheduled_result && JSON.stringify(message.scheduled_result)!==JSON.stringify(result))throw Error('本轮已有结论。');
    message.scheduled_result=result;
    return store;
   });
   return { received:true,plan_revision:turn.scheduled.planRevision,request_id:turn.requestId };
  }
  if(turn.scheduled && !(params.tool==='arcorbit_todo' && ['read','list'].includes(args.action)
    || params.tool==='arcorbit_call' && args.action==='scene.read')) {
   throw Error('定时运行只可使用本次派发授权的待办能力。');
  }
  if(params.tool===productTool.name && productPlatform){
   const verify=async()=>{
    const latest=await projectContext(turn.projectId,sessionId);
    if(turns.get(sessionId)!==turn || !active(latest.session) || latest.scope!==turn.scope ||
       latest.local.path!==turn.workspace || String(latest.project.id)!==turn.remoteProjectId ||
       turn.startAuto || turn.scheduled) throw Error('当前会话或产品已变化。');
   };
   const operationId='NATIVE-'+randomUUID();
   const record=async result=>{
    await verify();
    const native_result={...result,product_action:true,project_id:turn.remoteProjectId};
    await updateStore(store=>{
     const session=findSessionById(store,sessionId)?.session;
     if (!active(session) || session.workbench_account_scope!==turn.scope || session.remote_project_id!==turn.remoteProjectId)
       throw Error('会话已失效。');
     const messages=store.messages[sessionId] ||= [];
     const previous=messages.find(m=>m.id===operationId);
     const message=previous || {id:operationId,session_id:sessionId,role:'tool',kind:'tool',created_at:new Date().toISOString()};
     Object.assign(message,{content:result.error || result.action,native_result,status:result.status,updated_at:new Date().toISOString()});
     if(!previous) messages.push(message);
     return store;
    });
    chat.notifyNative?.(sessionId);
   };
   return serial('product:'+turn.scope+':'+sessionId,async()=>{
    await verify();
    try {
     return await productAction({ctx,args,turn,platform:productPlatform,automation,verify,record});
    } catch(error) {
     if(args.action==='idea.execute' && turn.executingIdea) {
      await record({action:args.action,idea_id:turn.executingIdea,status:'failed',error:error.message});
     }
     if(['feedback.convert','feedback.reply'].includes(args.action) && turn.feedbackReads.has(args.id)){
      await record({action:args.action,feedback_id:args.id,status:'failed',error:error.message});
     }
     throw error;
    } finally { delete turn.executingIdea; }
   });
  }
  if(params.tool===publicationTool.name && release){
   const verifyTurn=async()=>{
    const latest=await projectContext(turn.projectId,sessionId);
    if(turns.get(sessionId)!==turn || !active(latest.session) || latest.scope!==turn.scope ||
      latest.local.path!==turn.workspace || latest.project.id!==ctx.project.id || turn.startAuto){
     throw Error('只有当前普通 Chat 的有效回合可操作项目发布。');
    }
   };
   await verifyTurn();
   const result=await release(String(ctx.project.id),ctx.local.path,args,verifyTurn,turn.releaseMaintenance);
   if(args.action==='read' && result?.id && String(result.project_id)===turn.remoteProjectId){
    await verifyTurn();
    const native_result={product_action:true,action:'publication.read',project_id:turn.remoteProjectId,
      run_id:result.id,run_status:result.status,status:'completed'};
    await updateStore(store=>{
     (store.messages[sessionId] ||= []).push({id:'NATIVE-'+randomUUID(),session_id:sessionId,role:'tool',kind:'tool',
      status:'completed',content:'已读取发布记录',native_result,created_at:new Date().toISOString()});
     return store;
    });
    chat.notifyNative?.(sessionId);
   }
   if(args.action==='start' && result?.id && !result.cancelled){
    const nativeResult={action:'publication.start',run_id:result.id,project_id:result.project_id,name:result.definition.name};
    await updateStore(store=>{
     const session=findSessionById(store,sessionId)?.session;
     if(!session || session.workbench_account_scope!==turn.scope || session.remote_project_id!==String(ctx.project.id))return store;
     const messages=store.messages[sessionId] ||= [];
     if(!messages.some(message=>message.native_result?.run_id===result.id)){
      messages.push({id:'NATIVE-'+randomUUID(),session_id:sessionId,role:'tool',kind:'tool',status:'completed',
       content:'发布运行已记录',native_result:nativeResult,created_at:new Date().toISOString()});
     }
     return store;
    });
    chat.notifyNative?.(sessionId);
   }
   return result;
  }
  if(params.tool===consultationTool.name && consultations){
   const assertActive=async()=>{
    const latest=await projectContext(turn.projectId,sessionId);
    if(turns.get(sessionId)!==turn || !active(latest.session) || latest.scope!==turn.scope ||
      latest.local.path!==turn.workspace || latest.project.id!==ctx.project.id || turn.startAuto){
     throw Error('只有当前普通 Chat 的有效回合可写入协同。');
    }
   };
   return consultations.invoke(ctx,args,{requestId:turn.requestId,userText:turn.userText,assertActive});
  }
  if(params.tool!=='arcorbit_todo'){
   if(args.action==='task.update')throw Error('Chat 待办写入请使用 arcorbit_todo read/update，并携带读取版本。');
   if(!ctx.session.task_id)throw Error('先创建或选择待办，再使用事情上下文能力。');
   return workbench.invokeTool(ctx.session.task_id,params,{mode:'chat',sessionId,requestId:turn.requestId});
  }
  return serial('tool:'+ctx.scope+':'+ctx.project.id,async()=>{
   ctx=await sync(ctx);
   if(!turns.has(sessionId)||!active(ctx.session))throw Error('该轮已停止，未提交的操作不会执行。');
   if(ctx.session.pending_task_binding&&args.action!=='bind'&&!['list','read'].includes(args.action))throw Error('存在未完成的绑定，请先重试原请求。');
   if(args.action==='bind'){const result=await bindTask({...args,project_id:ctx.local.id,session_id:sessionId},{agent:true});await receipt(await projectContext(ctx.local.id,sessionId),result);return result;}
   if(args.action==='list')return {tasks:ctx.work.tasks.filter(t=>String(t.project_id)===String(ctx.project.id)).map(t=>publicTask(ctx,t))};
   if(args.action==='read'){const task=publicTask(ctx,taskIn(ctx,args.task_id||ctx.session.task_id));await receipt(ctx,{action:'read',task});return {task}}
   if(args.action==='create'){
    if(args.associate&&ctx.session.task_id)return {task:publicTask(ctx,taskIn(ctx,ctx.session.task_id)),already_associated:true};
    if(!String(args.content||'').trim()||!String(args.request_id||'').trim())throw Error('创建需要内容与稳定 request_id。');
    if(turn.startAuto){
     if(args.associate!==true)throw Error('Auto 交接须创建当前会话的关联待办。');
     ctx=await ensureMainTask(ctx.local.id,sessionId,args.content,{curated:true});
     const response={action:'create',task:publicTask(ctx,taskIn(ctx,ctx.session.task_id)),associated:true};
     await receipt(ctx,response);return response;
    }
    const requestId=createHash('sha256').update(JSON.stringify([ctx.scope,sessionId,args.request_id])).digest('hex');
    const result=await workbench.command('task.create',{project_id:String(ctx.project.id),content:args.content,priority:args.priority||0,request_id:requestId});
    ctx=await sync(ctx);const task=taskIn(ctx,result.task_id);
    if(args.associate){
     if(!ctx.session.thread_id)throw Error('thread 尚未持久绑定，请在当前对话重试关联。');
     const release=acquireTaskTurn(ctx.local.id,task.id,`chat:${sessionId}`);leases.set(sessionId,release);
     await runManager.bindTaskThread(ctx.local.id,task.id,{threadId:ctx.session.thread_id});
    }
    await updateStore(store=>{store.chat.task_sources ||= {};store.chat.task_sources[sourceKey(ctx,task.id)] ||= sessionId;if(args.associate){const s=findSessionById(store,sessionId).session;Object.assign(s,{kind:'automation-task',task_id:String(task.id),remote_project_id:String(task.project_id),workbench_account_scope:ctx.scope});}return store});
    ctx=await projectContext(ctx.local.id,sessionId);const response={action:'create',task:publicTask(ctx,task),associated:Boolean(args.associate)};await receipt(ctx,response);return response;
   }
   if(args.action==='review'){
    const task=taskIn(ctx,ctx.session.task_id);
    if(args.task_id && String(args.task_id)!==String(task.id))throw Error('只能核对当前主待办。');
    if(args.version!==version(task))throw Error('待办版本已变化，请重新读取后核对。');
    await updateStore(store=>{const s=findSessionById(store,sessionId).session;s.brief_review={message_id:turn.requestId,content_version:briefVersion(task.content),at:new Date().toISOString()};return store});
    const result={action:'review',task:compactTask(publicTask(ctx,task)),reviewed_message:turn.requestId};await receipt(ctx,result);return result;
   }
   if(args.action==='update'){
    const task=taskIn(ctx,args.task_id||ctx.session.task_id);if(args.version!==version(task))throw Error('待办版本已变化，请重新读取后再修改。');
    if(turn.startAuto&&String(task.id)!==String(ctx.session.task_id||''))throw Error('Auto 交接只能更新当前会话的关联待办。');
    const owner=taskTurnOwner(ctx.local.id,task.id);if(owner&&owner!==`chat:${sessionId}`)throw Error('待办由其他执行占用。');
    const scene=await workbench.agentScene(task.id);
    await workbench.command('task.update',{task_id:String(task.id),expected_revision:scene.revision,request_id:args.request_id||randomUUID(),input:{expected:{content:task.content,state:task.state,priority:task.priority??null},reason:String(args.reason||''),...(args.content!==undefined?{content:args.content}:{}),...(args.priority!==undefined?{priority:args.priority}:{})}},'agent',{mode:'chat',sessionId,requestId:turn.requestId});
    ctx=await sync(ctx);
    if(args.content!==undefined){await updateStore(store=>{const s=Object.values(store.sessions||{}).flat().find(s=>s.project_id===ctx.local.id&&String(s.task_id)===String(task.id)&&s.workbench_account_scope===ctx.scope);if(s)s.brief_curated_version=briefVersion(taskIn(ctx,task.id).content);return store});ctx=await projectContext(ctx.local.id,sessionId);}
    const result={action:'update',task:compactTask(publicTask(ctx,taskIn(ctx,task.id))),continuation:'Continue the current user request; this receipt only confirms the todo update.'};await receipt(ctx,result);return result;
   }
   throw Error('未知待办能力。');
  });
 }
 async function serial(key,fn){const p=(queues.get(key)||Promise.resolve()).catch(()=>{}).then(fn);queues.set(key,p);try{return await p}finally{if(queues.get(key)===p)queues.delete(key)}}
 const bridge=createWorkbenchAgentBridge({tools:[...tools,scheduledResultTool],getAccountScope,instructions:'Tools are bound to this Chat account, project and current turn. arcorbit_todo can create a todo even when the Chat has no associated task. Read current versions before writing.',coordinator:{
  async agentEnvironment({projectId,taskId}){const turn=turns.get(taskId);if(!turn)return null;return {taskId,scope:turn.scope,projectId,workspace:turn.workspace}},
  async assertAgentGrant(grant){const turn=turns.get(grant.taskId);if(!turn||turn.scope!==grant.scope)throw Error('原生能力已过期。');
   if(turn.scheduleCreation){await assertScheduleMessage(grant.taskId,turn);return;}
   const ctx=await projectContext(grant.projectId,grant.taskId);if(ctx.scope!==grant.scope||ctx.local.path!==grant.workspace)throw Error('原生能力范围已变化。')},invokeTool
 }});

 async function scheduleAuthorization({sessionId,text,requestId}){
  if(!scheduledPlans)return null;
  const session=findSessionById(await readStore(),sessionId)?.session;
  const pending=session?.scheduled_creation_pending;
  const direct=isScheduleCreationRequest(text);
  if(!direct&&!pending)return null;
  const scope=await getAccountScope();
  if(!scope || (session?.workbench_account_scope && session.workbench_account_scope!==scope)){
   if(direct)throw Error('请登录当前会话对应的 Workshop 账号后创建定时计划。');
   return null;
  }
  if(direct)return {scope,origin:requestId,allowAuto:explicitlyAllowsScheduledAuto(text)};
  if(pending.scope===scope && answersScheduledPlanQuestion(text,pending.missing,
   pending.missing.includes('project') ? await scheduledPlans.projects(scope) : [])){
   return {scope,origin:pending.origin,allowAuto:!explicitlyDisallowsScheduledAuto(text) &&
    (pending.allowAuto||explicitlyAllowsScheduledAuto(text))};
  }
  const updateMetadata=runManager.updateDesktopChatMetadata || updateStore;
  await updateMetadata(store=>{
   const current=findSessionById(store,sessionId)?.session;
   if(current?.retry_client_request_id===requestId)delete current.scheduled_creation_pending;
   return store;
  });
  return null;
 }

 async function assertScheduleMessage(sessionId,turn){
  if(!turn.scheduleCreation||turn.scheduled||turn.startAuto||turns.get(sessionId)!==turn||
   await getAccountScope()!==turn.scope)throw Error('只有当前用户明确要求创建定时计划的 Chat 回合才可操作。');
  const store=await readSessionMessages(sessionId);
  const session=findSessionById(store,sessionId)?.session;
  const local=store.projects.find(item=>item.id===turn.projectId);
  if(!active(session)||session.workbench_account_scope!==turn.scope || session.project_id!==turn.projectId ||
   local?.path!==turn.workspace || session.retry_client_request_id!==turn.requestId)throw Error('当前用户消息或工作区已变化。');
  const source=store.messages[sessionId]?.find(message=>message.role==='user'&&message.client_request_id===turn.requestId);
  if(!source || source.content!==turn.userText)throw Error('请引用当前用户消息。');
  return source;
 }

 async function invokeScheduledPlan(sessionId,turn,args){
  const source=await assertScheduleMessage(sessionId,turn);
  if(args.action==='projects')return {projects:await scheduledPlans.projects(turn.scope)};
  const quote=typeof args.authorization_quote==='string' ? args.authorization_quote.trim() : '';
  if(!quote || quote.length>4000 || !source.content.includes(quote))throw Error('请引用当前用户明确要求或补齐计划的原文。');
  if(args.action==='clarify'){
   const missing=[...new Set(Array.isArray(args.missing) ? args.missing : [])];
   if(!missing.length||missing.some(field=>!requiredScheduleDetails.includes(field)))throw Error('请说明确实无法确定的计划信息。');
   await updateStore(store=>{
    const session=findSessionById(store,sessionId)?.session;
    if(!active(session)||session.retry_client_request_id!==turn.requestId)throw Error('该轮已经结束。');
    session.scheduled_creation_pending={...turn.scheduleCreation,missing};
    return store;
   });
   return {missing};
  }
  if(args.action!=='create')throw Error('未知定时计划操作。');
  if(args.allow_auto===true && !turn.scheduleCreation.allowAuto)throw Error('用户尚未明确授权计划可调用待办 Auto。');
  const origin=turn.scheduleCreation.origin;
  const requestId='chat:'+JSON.stringify([sessionId,origin]);
  const {plan,project}=await scheduledPlans.createFromChat(args,{
   scope:turn.scope,workspaceId:turn.projectId,defaultProjectId:turn.remoteProjectId,requestId,
   assertCurrent:()=>assertScheduleMessage(sessionId,turn)
  });
  const result={action:'scheduled_plan.create',plan:{
   id:plan.id,name:plan.definition.name,project_name:project.name,project_id:project.id,
   enabled:plan.enabled,next_at:plan.next_at,time_zone:plan.definition.trigger.time_zone
  }};
  await updateStore(store=>{
   const session=findSessionById(store,sessionId)?.session;
   if(!session || session.workbench_account_scope!==turn.scope)throw Error('计划已保存，会话账号已变化，请从定时任务页面查看。');
   const messages=store.messages[sessionId] ||= [];
   if(!messages.some(message=>message.scheduled_creation_origin===origin)){
    messages.push({id:'NATIVE-'+randomUUID(),session_id:sessionId,role:'tool',kind:'tool',status:'completed',
     content:'定时计划已保存',scheduled_creation_origin:origin,native_result:result,created_at:new Date().toISOString()});
   }
   if(session.scheduled_creation_pending?.origin===origin)delete session.scheduled_creation_pending;
   return store;
  });
  chat.notifyNative?.(sessionId);
  return result;
 }

 async function turnContext({project,sessionId,productContext,text,nativeContext,requestId,startAuto=false,scheduled=null,requestApproval}){
  const binding=await resolveSceneSkills(project.path);const context=normalizeChatContext(nativeContext);
  for(const ref of context.refs){if(ref.project_id!==project.id)throw Error('引用属于其他项目。');if(ref.kind==='file')await workspacePath(project.path,ref.path||ref.id)}
  if(context.capability?.kind==='skill'&&!binding.skills.some(s=>s.name===context.capability.id))throw Error('该 Skill 已不可用。');
  const scheduleCreation=scheduled||startAuto ? null : await scheduleAuthorization({sessionId,text,requestId});
  let ctx;
  try {
   ctx=await projectContext(project.id,sessionId);
   if(productContext && (ctx.scope!==productContext.account || String(ctx.project.id)!==productContext.product_id ||
      String(ctx.session.task_id||'')!==productContext.task_id || ctx.session.pending_task_binding)) throw Error('产品或待办关联已变化，请核对后重试。');
   if(!productContext&&!scheduled&&!scheduleCreation&&!startAuto&&autoAssociate&&ctx.session.auto_associate_task!==false&&!ctx.session.task_id)ctx=await ensureMainTask(project.id,sessionId,text);
  } catch (error) {
   if(productContext)throw error;
   if(scheduleCreation){
    const session=findSessionById(await readStore(),sessionId)?.session;
    if(!session||session.project_id!==project.id||session.task_id||session.remote_project_id||context.refs.some(ref=>ref.kind==='task'))throw error;
    ctx={scope:scheduleCreation.scope,session,project:null};
   } else {
    if(scheduled||autoAssociate||startAuto||nativeContext?.capability?.kind==='native'||nativeContext?.refs?.some(ref=>ref.kind==='task'))throw error;
    return {prompt:`${text}\n\n${CHAT_CONTEXT_INSTRUCTIONS}\n本条用户显式能力与引用：${JSON.stringify(context)}${context.capability?.kind==='skill'?`\n$${context.capability.id}`:''}`,options:{sceneSkillBinding:binding}};
   }
  }
  if(scheduled&&(ctx.scope!==scheduled.accountScope||String(ctx.project.id)!==scheduled.projectId||ctx.session.task_id!==scheduled.taskId))throw Error('定时派发的账号、项目或待办关联已变化。');
  await checkFeedbackRefs(ctx,context.refs,productPlatform);
  for(const ref of context.refs){if(ref.project_id!==project.id)throw Error('引用属于其他项目。');if(ref.kind==='task')taskIn(ctx,ref.id);else if(ref.kind==='file')await workspacePath(project.path,ref.path||ref.id)}
  if(context.capability?.kind==='skill'&&!binding.skills.some(s=>s.name===context.capability.id))throw Error('该 Skill 已不可用。');
  if(ctx.session.pending_task_binding){
   if(startAuto)throw Error('当前会话有尚未完成的待办绑定，请先在待办详情恢复绑定。');
   await bindTask({...ctx.session.pending_task_binding,project_id:project.id,session_id:sessionId},{agent:true});
   ctx=await projectContext(project.id,sessionId);
  }
  const task=ctx.session.task_id?taskIn(ctx,ctx.session.task_id):null;
  if(scheduled&&(!task||task.state!=='pending_review'||task.content!==(scheduled.taskContent ?? text)||
    String(task.executor_id)!==ctx.ownerId))throw Error('定时待办的正文、状态或执行人已变化。');
  let threadBinding=null, waitingContext='';
  if(task){
   const runtime=await automation.getSnapshot({});
   const execution=(runtime.active_executions||[]).find(e=>String(e.task_id)===String(task.id));
   if(canDiscussExecution(execution)) waitingContext=`当前 Auto 状态为 ${execution.phase}。待解决事项：${execution.intervention_resume_condition || execution.intervention_reason || runtime.recovery_items?.find(r=>r.execution_id===execution.execution_id)?.message || '请读取当前场景'}。若本轮仅询问，直接解释；若已明确决定并要求实施，按决定核对或更新原待办，调用 auto.request resume 交回原执行，不需要用户重复启动，也不要在普通 Chat 重做实施。`;
   if(execution && (runManager.isRunActive?.(execution.run_id)||['cli_handoff','switching_to_cli','starting'].includes(execution.phase)))throw Error('待办正由其他执行持有，请等待或先暂停。');
   if(taskTurnOwner(project.id,task.id)!==`chat:${sessionId}`)leases.set(sessionId,acquireTaskTurn(project.id,task.id,`chat:${sessionId}`));
   threadBinding=await runManager.getTaskThreadBinding(project.id,task.id);
  }
  await updateStore(store=>{const s=findSessionById(store,sessionId).session;s.workbench_account_scope=ctx.scope;s.remote_project_id=String(ctx.project?.id || '');return store});
  turns.set(sessionId,{feedbackReads:new Map(),projectId:project.id,scope:ctx.scope,workspace:project.path,requestId,userText:scheduled?'':text,
   startAuto,scheduled,scheduleCreation,releaseMaintenance:{requestApproval,allowTurn:true},remoteProjectId:ctx.project?.id ? String(ctx.project.id) : ''});
  const env=await bridge.environment({projectId:project.id,taskId:sessionId,runId:sessionId});
  const options=workbenchAgentOptions(env,scheduled?[...tools,scheduledResultTool]:tools);
  if(scheduled)return {prompt:`ArcOrbit 定时计划触发了本轮，关联待办 #${task.id}。按固定计划及本轮说明工作。收束前调用 arcorbit_scheduled_result 提交结论。完成须附具体产物或条件证据；缺用户输入时提交 waiting 并说明所需输入。${scheduled.allowAuto?'计划已授权在确有需要时提交 auto 交接。':''}\n\n${text}`,
   options:{...options,extraEnvironment:env,sceneSkillBinding:binding,threadId:threadBinding?.threadId||ctx.session.thread_id||'',
    onThreadBound:async b=>{const latest=await projectContext(project.id,sessionId);if(latest.scope!==ctx.scope||latest.session.task_id!==scheduled.taskId)throw Error('定时派发归属已变化。');await runManager.bindTaskThread(project.id,scheduled.taskId,b)}}};
  const collaborationInstruction = consultations ? `
以下仅为同事协同的操作约束。仅当用户明确要求开展或查看同事协同、当前任务确实需要使用某个具体协同请求，或上下文确认当前任务正续接同一已启动的协同事项时，才调用 arcorbit_consultation。
工具名称、通用规则、当前任务无需使用的请求引用和历史案例均属于背景信息。普通本地任务继续使用完成任务所需的本地信息。
处理已有请求时，先读取相关请求。发起新协同可直接进入创建流程。仅在用户要求查看列表，或确实需要通过列表定位当前任务相关的请求时，才调用 list。
仅在用户本轮明确要求请同事、发送回复或结束协同时，才引用本轮授权原文请求对应的共享写入，由桌面预览并请用户确认。讨论、草拟和收到回复可在本地处理。` : '';
  const scheduleInstruction=scheduleCreation
   ? `\n本轮使用 arcorbit_scheduled_plan 保存真实计划。现在为 ${new Date().toISOString()}，本机时区为 ${Intl.DateTimeFormat().resolvedOptions().timeZone}。用户未指定其他时区时可使用本机时区。优先使用当前项目 ${ctx.project?.name || '（未确定，可调用 projects）'}。把此前提到的来源、范围、产物和验收整理成独立可执行说明，留空可选执行说明。必需信息仍不明确时调用 clarify 记录缺少的字段并只追问这些字段。用户消息授权原文用于 authorization_quote。只有工具保存成功才回显创建，工具回执自带打开计划入口。\n`
   : '';
  const autoInstruction=startAuto?`\n\n${AUTO_START_AUTHORIZATION}\n${AUTO_HANDOFF_INSTRUCTIONS}`:'';
  const ordinaryChat=!startAuto&&!scheduleCreation;
  const maintenanceInstruction=ordinaryChat?`\n\n${CHAT_CONTEXT_INSTRUCTIONS}`:'';
  const taskInstruction=task
   ? `当前关联待办 #${task.id}。${ordinaryChat?`\n${CHAT_BRIEF_INSTRUCTIONS}`:''}${waitingContext?`\n${waitingContext}`:''}`
   : `尚无主待办。${!startAuto&&ctx.session.auto_associate_task===false?' 本会话选择不关联待办，仅在用户明确要求时创建。':''}`;
  return {prompt:`${text}${autoInstruction}${collaborationInstruction}${scheduleInstruction}${maintenanceInstruction}\n\n${taskInstruction}\n本条消息标识：${requestId}。显式能力与引用：${JSON.stringify(context)}${context.capability?.kind==='skill'?`\n用户显式调用 $${context.capability.id}`:''}`,options:{...options,extraEnvironment:env,sceneSkillBinding:binding,threadId:threadBinding?.threadId||ctx.session.thread_id||'',onThreadBound:async b=>{if(scheduleCreation&&!ctx.session.task_id)return;const latest=await projectContext(project.id,sessionId);if(latest.session.task_id)await runManager.bindTaskThread(project.id,latest.session.task_id,b)}}};
 }
 async function supplement(input,session){
  const ctx=await projectContext(session.project_id,session.id);taskIn(ctx,session.task_id);
  const context=normalizeChatContext(input.native_context);
  const binding=await resolveSceneSkills(ctx.local.path);
  if(context.refs.some(r=>r.kind==='feedback'))throw Error('请在普通产品对话中引用反馈。');
  for(const ref of context.refs){if(ref.project_id!==ctx.local.id)throw Error('引用属于其他项目。');if(ref.kind==='task')taskIn(ctx,ref.id);else if(ref.kind==='file')await workspacePath(ctx.local.path,ref.path||ref.id)}
  if(context.capability?.kind==='skill'&&!binding.skills.some(s=>s.name===context.capability.id&&!s.disabled))throw Error('该 Skill 已不可用。');
  return `${input.text}\n${AUTO_BRIEF_INSTRUCTIONS}\n用户补充消息 ${input.client_request_id}；显式能力与引用：${JSON.stringify(context)}${context.capability?.kind==='skill'?`\n用户显式调用 $${context.capability.id}`:''}`;
 }
 async function settled(sessionId){turns.delete(sessionId);bridge.revoke(sessionId);leases.get(sessionId)?.();leases.delete(sessionId)}

 async function scheduledContext(destination, refresh=false) {
  const {workspaceId,sessionId,taskId,projectId,accountScope,taskContent}=destination;
  let ctx=await projectContext(workspaceId,sessionId,taskId);
  if(refresh)ctx=await sync(ctx,taskId);
  const task=taskIn(ctx,taskId);
  if(ctx.scope!==accountScope || ctx.session.task_id!==taskId || String(ctx.project.id)!==projectId ||
    task.content!==taskContent || String(task.executor_id)!==ctx.ownerId)throw Error('定时待办的绑定、正文或执行人已变化。');
  return {ctx,task};
 }

 async function writeScheduledState(destination,state) {
  const {workspaceId,taskId,sessionId,accountScope,projectId,taskContent,runId,planRevision}=destination;
  const releaseTurn=acquireTaskTurn(workspaceId,taskId,`scheduled:${runId}`);
  try {
   const {ctx,task}=await scheduledContext(destination,true);
   if(['starting','running','waiting_approval','interrupting'].includes(ctx.session.status))throw Error('原 Chat 仍在执行。');
   const execution=(await automation.getSnapshot({})).active_executions?.find(item=>String(item.task_id)===taskId);
   if(execution)throw Error('原待办已由 Auto 持有。');
   if(state==='pending'){
    if(!destination.allowAuto)throw Error('本次计划版本未授权 Auto。');
    if(!['pending_review','pending'].includes(task.state))throw Error('原待办不再可交给 Auto。');
    if(task.state==='pending' && ctx.session.scheduled_auto?.run_id!==runId)throw Error('原待办已由其他操作排队。');
    await updateStore(store=>{
     const session=findSessionById(store,sessionId)?.session;
     if(!session || session.task_id!==taskId || session.workbench_account_scope!==accountScope ||
      session.brief_pending_message || ['starting','running','waiting_approval','interrupting'].includes(session.status)) {
      throw Error('原 Chat 已由用户接手。');
     }
     session.scheduled_auto={run_id:runId,plan_revision:planRevision};
     session.brief_authorized_snapshot={...briefSnapshot(task.content,session),scheduled_run_id:runId,plan_revision:planRevision};
     return store;
    });
   } else {
    if(['completed','accepted'].includes(task.state))return true;
    if(destination.readOnly || ctx.session.brief_pending_message)return false;
   }
   if(task.state===state)return;
   if(task.state!=='pending_review')throw Error('原待办状态已变化。');
   await workSync.updateTask(taskId,{state},{
    accountScope,expectedState:task.state,expected:{project_id:projectId,state:task.state,content:taskContent}
   });
   return true;
  } finally {
   releaseTurn();
  }
 }

 async function startScheduledAuto(destination) {
  await writeScheduledState(destination,'pending');
  const {ctx}=await scheduledContext(destination);
  if(ctx.session.scheduled_auto?.run_id!==destination.runId || !destination.allowAuto)throw Error('定时 Auto 授权已变化。');
  return automation.enqueueTask(destination.taskId);
 }

 async function observeScheduledAuto(destination, executionId) {
  const {ctx,task}=await scheduledContext(destination);
  if(ctx.session.scheduled_auto?.run_id!==destination.runId || ctx.session.scheduled_auto?.plan_revision!==destination.planRevision) return null;
  const automationState=ctx.store.automation;
  const completion=(automationState.recent_completions || []).find(item=>
   item.scheduled_run_id===destination.runId && item.session_id===destination.sessionId && String(item.task_id)===destination.taskId);
  if(completion && ['completed','accepted'].includes(task.state)) {
   return {status:'completed',completed_at:Date.parse(completion.completed_at),reason:'',auto_execution_id:completion.execution_id};
  }
  const runtime=await automation.getSnapshot({});
  const match=item=>item.brief_snapshot?.scheduled_run_id===destination.runId &&
   item.session_id===destination.sessionId && String(item.task_id)===destination.taskId &&
   (!executionId || item.execution_id===executionId);
  const activeExecution=runtime.active_executions?.find(match);
  if(activeExecution){
   return {status:'auto_running',auto_execution_id:activeExecution.execution_id,
    reason:activeExecution.intervention_reason || activeExecution.phase,recovery_attempts:0,retry_at:null};
  }
  const stopped=(runtime.execution_history || []).find(match);
  if(stopped?.status==='completed')return null; // Wait for the confirmed Workshop state and completion receipt.
  if(stopped)return {status:'auto_running',auto_execution_id:stopped.execution_id,reason:'Auto 已停止，等待从原待办恢复。'};
  if(automationState.requested_tasks?.[destination.taskId])return {status:'auto_running',reason:'等待 Auto 领取。'};
  if(executionId)return {status:'auto_running',auto_execution_id:executionId,reason:'等待恢复既有 Auto 执行。'};
  return null;
 }

 return {catalog,openTask:input=>openTask(input),openScheduledTask:openTask,bindTask,createTask,ensureMainTask,
  async authorizeProductQuestion({project_id, session_id, product_context: scope, native_context}) {
   const ctx = await projectContext(project_id, session_id, null, scope.product_id);
   if (ctx.scope !== scope.account || String(ctx.project.id) !== scope.product_id ||
       String(ctx.session?.task_id || '') !== scope.task_id) throw Error('账号、产品或会话关联已变化，请重新选择。');
   await checkFeedbackRefs(ctx,normalizeChatContext(native_context).refs,productPlatform);
   for (const ref of normalizeChatContext(native_context).refs) {
    if (ref.project_id !== project_id) throw Error('引用属于其他工作区。');
    if (ref.kind === 'task') taskIn(ctx, ref.id);
   }
  },
  turnContext,supplement,settled,authorizeSession,invokeTool,
  completeScheduledTask:destination=>writeScheduledState(destination,'completed'),startScheduledAuto,observeScheduledAuto,
  async close(){for(const id of turns.keys())await settled(id);bridge.close()}};
}
