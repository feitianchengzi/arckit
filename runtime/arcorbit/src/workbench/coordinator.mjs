import {projectExecutorId} from '../project-executor.mjs';
import {createDecisionStore} from '../auto/decision-store.mjs';
import {autoControl,pendingAutoRequest,canDiscussExecution} from './auto-control.mjs';
import {briefReadiness,briefSnapshot,briefVersion,CHAT_CONTEXT_INSTRUCTIONS,CHAT_BRIEF_INSTRUCTIONS,AUTO_BRIEF_INSTRUCTIONS} from './brief-policy.mjs';
import { workbenchAgentOptions } from './agent-bridge.mjs';
import { workbenchTools } from './protocol.mjs';
import { randomUUID, createHash } from 'node:crypto';
import { realpath, readFile, stat } from 'node:fs/promises';
import { resolve, relative, basename, isAbsolute } from 'node:path';
import { EventEmitter } from 'node:events';
import { createChatCoordinator } from '../chat-coordinator.mjs';
import { taskDisplayTitle } from '../task-display-title.mjs';
import { traceStallOperation } from '../desktop/stall-operations.mjs';
import { normalizeTaskAttachmentUrl } from '../work-task-attachment-content.mjs';
import { createSceneStore, emptyScene, goalVersion } from './scene-store.mjs';
import { acquireTaskTurn, taskTurnOwner } from './task-turn-lock.mjs';

const activeChat = status => ['starting', 'running', 'waiting_approval', 'interrupting'].includes(status);
const text = (value, max = 100000) => String(value || '').trim().slice(0, max);
const list = value => Array.isArray(value) ? value : [];
function assignedToCurrentUser(ctx) {
  try {return String(ctx.task.executor_id)===projectExecutorId(ctx.work,ctx.task.project_id);} catch {return false;}
}
const chatOnlyActions = new Set(['task.update','brief.review','auto.request','task.complete']);
const stopActions = new Set(['auto.pause','auto.stop']);
const capabilities = [
  ['decision.list','读取当前待办决策记录',{}],
  ['decision.inbox','读取当前执行待处理反馈',{}],
  ['decision.create','执行动作前记录暂定决策',{expected_revision:'0',input:{reason:'string',authorization_basis:'string',rationale:'string',options:'{id,label,description}[]',recommended_option:'option id',selected_option:'option id | null',assumptions:'string[]',missing_information:'string[]',evidence:'string[]',impact:'string',correction:'string',execution_status:'proposed | waiting'}}],
  ['decision.execution','记录实际执行结果',{decision_id:'string',expected_revision:'integer',input:'status, summary, evidence'}],
  ['decision.feedback_result','记录反馈处理及验证结果',{decision_id:'string',expected_revision:'integer',input:'feedback_id, status, summary, evidence, selected_option?'}],
  ['scene.read', '读取事情、上下文及版本', {}],
  ['auto.request','仅在用户明确要求启动或继续当前待办 Auto 时调用；回答原 Auto 等待中的决定并授权实施也可 resume；先核对最新待办和本轮授权，必要时更新正文，请求会记录核对版本；绑定本条用户消息，待本回合成功结束并释放执行权后再校验交接。普通执行要求不等于 Auto 授权。',{operation:'start | resume',content_version:'string',authorization_quote:'本条用户明确授权 Auto 的原文'}],
  ['auto.pause','用户在本条 Chat 消息明确要求暂停当前 Auto 时，读取场景并暂停指定执行。',{execution_id:'auto_control.execution_id',authorization_quote:'本条用户暂停指令原文',message_id:'运行中使用场景的 control_message_id'}],
  ['auto.stop','用户明确结束当前 Auto 时停止指定执行。仅当同一指令还要求完成待办时，引用包含两项要求的原文并设置 complete_todo。',{execution_id:'auto_control.execution_id',authorization_quote:'本条用户停止指令原文',complete_todo:'可选 boolean',message_id:'运行中使用场景的 control_message_id'}],
  ['task.complete','用户明确要求完成当前待办时使用。如同时要求结束 Auto，先停止并确认执行释放。',{authorization_quote:'本条用户要求完成待办的原文'}],
  ['brief.review','Auto 交接前核对本轮讨论与当前正文版本；普通 Chat 无需例行调用',{content_version:'string'}],
  ['report', '提交 Agent 当前工作、进展、剩余问题与成果声明', { current:'string', advances:'string[]', remaining:'string[]', next:'string', plan:'string[]', artifacts:'{path, summary, version}[]' }],
  ['agreement.propose','提出待采纳的约定',{text:'string'}], ['criteria.propose','提出待采纳的完成标准',{text:'string'}],
  ['material.add','添加共享文本或链接资料',{type:'text | url',content:'string'}],
  ['comment.add','发表共享事情留言',{content:'string'}],
  ['task.update','更新当前事情正文或优先级',{content:'string?',priority:'integer?',expected:'{content,state,priority}',reason:'string?'}],
  ['handoff.publish','将交接说明保存为共享工作记录（Agent 声明，不是验收）',{content:'string'}],
  ['task.subtask.create','在当前事情下创建待评审子事情',{content:'string'}]
].map(([name,description,input]) => ({name,description,input,scope:'current_task',owner: name.startsWith('task.') || name.startsWith('material') || name.startsWith('comment') ? 'workshop' : 'workbench_scene'}));

export function createProjectWorkbench({ dataDir, runManager, workSync, platform, automation, getAccountScope,
  getCodexExecutable, setupReadinessPreflight, getAgentEnvironment = async () => ({}), revokeAgentEnvironment = () => {}, softwareCapabilities = () => [], callSoftware = async () => { throw new Error("软件能力不可用。"); }, resolveSceneSkills = async () => null, createAdapter, chatCoordinator = null, now = () => new Date().toISOString() }) {
  const scenes = createSceneStore({ dataDir, now });
  const decisions = createDecisionStore({storage:scenes, now});
  const emitter = new EventEmitter();
  const turnLeases = new Map();
  const instanceId=randomUUID();
  const deferredTurns=new Map();
  const commandQueues = new Map();
  const changed = () => emitter.emit('event', { type:'workbench.changed' });
  const chat = chatCoordinator || createChatCoordinator({ runManager, getCodexExecutable, setupReadinessPreflight, createAdapter,
    sessionKind:'automation-task', getTurnContext: turnContext,
    onTurnSettled: settleChat
  });
  chat.onEvent(event => emitter.emit('event', { ...event, type: `workbench.${event.type}` }));
  async function authority(view) {
    const scope = await getAccountScope(view);
    if (!scope) throw new Error('请先登录 Workshop。');
    return scope;
  }
  async function snapshot() {
    const view = runManager.captureDesktopStateView ? await runManager.captureDesktopStateView() : null;
    const scope = await authority(view);
    const [work, runtime, store, local, db] = await Promise.all([workSync.getSnapshot({}, view), automation.getSnapshot({}, view), view?.state || runManager.readDesktopStore(), view && runManager.listProjectsFromStateView ? runManager.listProjectsFromStateView(view) : runManager.listProjects(), scenes.read(scope)]);
    const projects = (work.project_catalog?.length ? work.project_catalog : work.projects || []).map(project => ({ id:String(project.id), name:project.name, current_user_id:String(project.current_user_id || ''),
      local_project_id:store.automation.project_bindings?.[project.id] || '', participating:Boolean(store.automation.project_participation?.[project.id]), members:project.raw?.members || project.members || [],
      state:work.project_states?.[project.id]?.state || 'not_loaded' }));
    const ids = new Set(projects.map(p => p.id));
    return { account_scope:scope, user:work.user, projects, local_projects:local.map(({id,name})=>({id,name})), tasks:work.tasks.filter(task => ids.has(String(task.project_id))),
      runtime:{...runtime,queue:store.automation.enabled?runtime.queue:list(runtime.queue).filter(t=>store.automation.requested_tasks?.[t.id])}, scenes:Object.fromEntries(Object.entries(db.scenes).filter(([id])=>work.tasks.some(task=>String(task.id)===id)).map(([id,s])=>[id,{revision:s.revision,pause_requested:s.pause_requested}])),
      global_runtime:Object.fromEntries(['enabled','queue_paused','queue','active_executions','attention_items','recovery_items'].map(key=>[key,runtime[key]])),
      source_status:work.source_status, synced_at:work.synced_at, realtime:work.realtime, errors:work.errors, settings:await runManager.getSettings() };
  }
  async function taskContext(taskId) {
    const view = runManager.captureDesktopStateView ? await runManager.captureDesktopStateView() : null;
    const scope = await authority(view);
    const [work, store, db] = await Promise.all([
      workSync.getTaskContext ? workSync.getTaskContext(taskId, view) : workSync.getSnapshot({}, view),
      view?.state || runManager.readDesktopStore(),
      scenes.read(scope)
    ]);
    const task = work?.task || work?.tasks?.find(t=>String(t.id)===String(taskId));
    if (!task) throw new Error('事情不存在或当前账号无权访问，请同步后重试。');
    const localId = store.automation.project_bindings?.[task.project_id] || '';
    const local = store.projects.find(p=>p.id===localId);
    return {scope,task,work,store,view,local,scene:db.scenes[task.id] || emptyScene(task.id)};
  }
  async function pendingDecisionReviews(projectIds) {
    const view = await runManager.captureDesktopStateView?.();
    const scope = await authority(view);
    const requested = new Set(list(projectIds).map(String));
    const records = (await decisions.listPending(scope)).filter(record => requested.has(record.binding.project_id));
    if (!records.length) return [];
    const taskKeys = new Set(records.map(({ binding }) => JSON.stringify([binding.project_id, binding.task_id])));
    const projectKeys = new Set(records.map(({ binding }) => binding.project_id));
    const selectProjects = (work, readProject) => {
      const catalog = work.project_catalog?.length ? work.project_catalog : work.projects;
      return list(catalog).filter(project => projectKeys.has(String(project.id))).map(project => ({
        id: String(project.id),
        name: project.name,
        tasks: list(readProject ? readProject(project.id)?.tasks : work.tasks)
          .filter(task => String(task.project_id) === String(project.id) && taskKeys.has(JSON.stringify([String(task.project_id), String(task.id)])))
          .map(task => ({ id: String(task.id), title: taskDisplayTitle(task.display_title || task.content, `#${task.id}`) }))
      }));
    };
    const projects = workSync.querySnapshot ? await workSync.querySnapshot(selectProjects, {}, view)
      : selectProjects(await workSync.getSnapshot({}, view));
    if (await authority() !== scope) throw Error('账号已变化，请刷新决策。');
    const visibleProjects = new Map(projects.map(project => [project.id, {
      name: project.name,
      tasks: new Map(project.tasks.map(task => [task.id, task.title]))
    }]));
    return records.sort((a, b) => b.updated_at.localeCompare(a.updated_at)).flatMap(record => {
      const { project_id, task_id } = record.binding;
      const project = visibleProjects.get(project_id);
      const taskTitle = project?.tasks.get(task_id);
      if (!taskTitle) return [];
      return [{
        id: record.id, revision: record.revision, reason: record.reason,
        project_id, project_name: project.name, task_id, task_title: taskTitle,
        selected_label: record.options.find(option => option.id === record.selected_option)?.label || ''
      }];
    });
  }
  async function detail(taskId, { chatControls = false } = {}) {
    const ctx = await taskContext(taskId);
    const {task, scene, local, store} = ctx;
    const byTask = item => String(item.task_id) === String(task.id);
    const selectRuntime = runtime => ({
      executions: list(runtime.active_executions).filter(byTask),
      history: list(runtime.execution_history).filter(e=>String(e.task_id || e.source_task_id)===String(task.id)),
      recovery: list(runtime.recovery_items).filter(byTask),
      attention: list(runtime.attention_items).filter(byTask),
      queued: list(runtime.queue).some(item=>String(item.id)===String(task.id)&&item.eligible!==false)
    });
    const filter = { include_tasks: false };
    const runtime = await traceStallOperation('workbench:automation', async () => automation.querySnapshot
      ? automation.querySnapshot(selectRuntime, filter, ctx.view)
      : selectRuntime(await automation.getSnapshot(filter, ctx.view)));
    const { executions, history, recovery, attention } = runtime;
    const sessions = local ? await runManager.listSessions(local.id) : [];
    const boundSession = sessions.find(s=>s.id===scene.session_id) || sessions.find(s=>s.kind==='automation-task' && String(s.task_id)===String(task.id));
    const otherAccount=boundSession?.workbench_account_scope && boundSession.workbench_account_scope!==ctx.scope;
    const session=otherAccount?null:boundSession;
    const discussion = session && !chatControls ? await chat.getSnapshot({session_id:session.id}) : {messages:[],sessions:[]};
    const decisionRecords=await decisions.list(ctx.scope,task.project_id,task.id);
    const needsDecisionActivity = decisionRecords.some(record => record.feedback.some(item => item.status !== 'handled'));
    const runs = local && !otherAccount && (!chatControls || needsDecisionActivity)
      ? (await (runManager.listRunSummaries || runManager.listRuns).call(runManager,{projectId:local.id})).filter(r=>String(r.task_id)===String(task.id)) : [];
    const latestRun = runs[0] || null;
    // Hydrate only the selected task's latest activity, never all historical transcripts.
    const activity = latestRun ? (await runManager.getRunActivitySnapshot(latestRun.id))?.run?.activity : null;
    let attachments = [], attachmentError = '';
    try {
      if (!chatControls) attachments = await traceStallOperation('workbench:attachments', () => platform.executeAction('task.attachments.list',{task_id:task.id}));
    }
    catch(error) { attachmentError=error.message; }
    await recoverAutoRequest(ctx);
    const effectiveScene = structuredClone(ctx.scene);
    if (effectiveScene.goal_version && effectiveScene.goal_version !== goalVersion(task.content)) effectiveScene.criteria = effectiveScene.criteria.map(c=>({...c,checked:false}));
    const results = activity?.agent_loop_result || null;
    const queued=Boolean(store.automation.enabled || store.automation.requested_tasks?.[task.id]) && runtime.queued;
    const control=autoControl({chatResume:chatControls,task,executions,history,recovery,queued,request:effectiveScene.auto_request,discussion:Boolean(local&&taskTurnOwner(local.id,task.id)),local:Boolean(local),assigned:assignedToCurrentUser(ctx),workspaceId:local?.id,unavailable:otherAccount?'本机主会话属于另一个账号。':'',brief:briefReadiness(session,task.content)});
    const activeBinding=activity?.auto_binding;
    const decisionProjection=decisionRecords.map(record=>({...record,feedback_delivery:record.feedback.some(f=>f.status!=='handled') ? (latestRun && runManager.isRunActive?.(latestRun.id) && ['execution_id','goal_version'].every(k=>record.binding[k]===activeBinding?.[k]) && record.binding.capability_id===activeBinding?.id && record.binding.capability_fingerprint===activeBinding?.fingerprint && record.binding.thread_id===activity?.thread_id ? 'pending' : 'recovery') : 'idle'}));
    if (chatControls) return {
      task: { id: task.id, state: task.state },
      decisions: decisionProjection,
      executions: otherAccount ? [] : executions,
      history: otherAccount ? [] : history,
      recovery: otherAccount ? [] : recovery,
      attention: otherAccount ? [] : attention,
      auto_control: control,
      scene: {
        revision: effectiveScene.revision,
        auto_request: effectiveScene.auto_request,
        pause_requested: effectiveScene.pause_requested,
        content_history: effectiveScene.content_history
      }
    };
    return { task, decisions:decisionProjection, auto_control:control, scene:effectiveScene, local_project:local ? {id:local.id,name:local.name} : null,
      session:discussion.sessions.find(s=>s.id===session?.id) || null, thread_bound:Boolean(session?.thread_id || latestRun?.thread_id),
      messages:discussion.messages, runs:runs.map(r=>({id:r.id,status:r.status,started_at:r.started_at,finished_at:r.finished_at,run_summary:r.run_summary})),
      brief:briefReadiness(session,task.content), brief_snapshot:scene.brief_snapshot||null, activity, result:results, executions, history, queued, attachments:list(attachments), attachment_error:attachmentError,
      feedback:list(store.automation.acceptance_feedback_items).filter(i=>String(i.source_task_id)===String(task.id)),
      recovery,
      attention,
      conversation_unavailable:otherAccount?'本机主会话属于另一个账号，需要原账号移交。':'',
      current_turn_owner:local ? taskTurnOwner(local.id,task.id) : '',
      children:ctx.work.children || ctx.work.tasks.filter(t=>String(t.father_id)===String(task.id)),
      user:ctx.work.user, members:(ctx.work.project_catalog || []).find(p=>String(p.id)===String(task.project_id))?.raw?.members || [] };
  }
  async function recoverAutoRequest(ctx) {
    const request=ctx.scene.auto_request;
    if(!pendingAutoRequest(request)||request.instance_id===instanceId)return;
    await scenes.mutate(ctx.scope,db=>{
      const scene=db.scenes[ctx.task.id];
      if(scene?.auto_request?.id!==request.id||!pendingAutoRequest(scene.auto_request))return;
      scene.auto_request.status='interrupted';scene.auto_request.reason='应用已重启，启动交接未确认；请核对当前状态后重新请求。';scene.auto_request.updated_at=now();scene.revision++;
      ctx.scene=structuredClone(scene);
    });
  }
  async function controlFor(ctx,runtime,session,ignoreRequest=false,chatResume=false) {
    session ||= ctx.local ? (await runManager.listSessions(ctx.local.id)).find(s=>String(s.task_id)===String(ctx.task.id)) : null;
    return autoControl({chatResume,task:ctx.task,recovery:list(runtime.recovery_items).filter(r=>String(r.task_id)===String(ctx.task.id)),
      executions:list(runtime.active_executions).filter(e=>String(e.task_id)===String(ctx.task.id)),
      history:list(runtime.execution_history).filter(e=>String(e.task_id||e.source_task_id)===String(ctx.task.id)),
      queued:Boolean(ctx.store.automation.enabled||ctx.store.automation.requested_tasks?.[ctx.task.id])&&list(runtime.queue).some(t=>String(t.id)===String(ctx.task.id)&&t.eligible!==false),
      request:ignoreRequest?null:ctx.scene.auto_request,local:Boolean(ctx.local),assigned:assignedToCurrentUser(ctx),workspaceId:ctx.local?.id,
      unavailable:session?.workbench_account_scope&&session.workbench_account_scope!==ctx.scope?'本机主会话属于另一个账号。':'',brief:briefReadiness(session,ctx.task.content)});
  }
  async function assertAutoControl(ctx,runtime,action,ignoreRequest=false) {
    if(taskTurnOwner(ctx.local?.id,ctx.task.id))throw Error('请等待当前讨论结束。');
    const control=await controlFor(ctx,runtime,null,ignoreRequest,ignoreRequest && action==='auto.resume');
    if(control.action!==action||!control.enabled)throw Error(control.reason||'当前执行状态已变化，请刷新后重试。');
    return control;
  }
  async function performAuto(ctx,scene,action,payload={},ignoreRequest=false) {
    const latest=await taskContext(ctx.task.id);
    if(latest.scope!==ctx.scope||latest.local?.id!==ctx.local?.id||latest.local?.path!==ctx.local?.path||briefVersion(latest.task.content)!==briefVersion(ctx.task.content)||latest.task.state!==ctx.task.state)throw Error('账号、工作区或目标已变化，请刷新后重新请求 Auto。');
    const runtime=await automation.getSnapshot({});
    const control=await assertAutoControl(latest,runtime,action,ignoreRequest);
    if(payload.history_id && control.history_id!==payload.history_id)throw Error('原执行已变化，请重新读取。');
    const session=await ensureSession(ctx,false),readiness=briefReadiness(session,ctx.task.content);
    if(!readiness.ready)throw Error(readiness.reason);
    scene.brief_snapshot=briefSnapshot(ctx.task.content,session);
    if(action==='auto.start') {
      await runManager.updateDesktopStore(store=>{const bound=(store.sessions[ctx.local.id]||[]).find(s=>s.id===session.id);if(bound)bound.brief_authorized_snapshot=scene.brief_snapshot;return store;});
      await automation.updateTaskState({taskId:ctx.task.id,state:'pending',expectedState:ctx.task.state});
      await automation.enqueueTask(ctx.task.id);
    } else {
      await automation.manageExecution({history_id:control.history_id,action:'resume',message:payload.message||''});
    }
    scene.pause_requested=false;
  }
  async function settleChat(input) {
    const sessionId=typeof input==='string'?input:input.sessionId;
    const turn=deferredTurns.get(sessionId);
    if(turn&&input.requestId&&input.requestId!==turn.requestId)return;
    revokeAgentEnvironment(`chat:${sessionId}`);turnLeases.get(sessionId)?.();turnLeases.delete(sessionId);
    if(turn && (!input.requestId||input.requestId===turn.requestId)) {
      deferredTurns.delete(sessionId);
      const key=`${turn.scope}:${turn.taskId}`;
      const operation=(commandQueues.get(key)||Promise.resolve()).then(()=>dispatchAutoRequest(turn,sessionId,Boolean(input.cancelled)));
      commandQueues.set(key,operation.catch(()=>{}));
      await operation;
    }
    changed();await automation.maybeStartNext?.();
  }
  async function dispatchAutoRequest(turn,sessionId,cancelled) {
    const stored=(await scenes.read(turn.scope)).scenes[turn.taskId];
    const request=stored?.auto_request;
    if(request?.status!=='waiting_turn'||request.message_id!==turn.requestId||request.instance_id!==instanceId)return;
    const finish=async(status,reason,patch={})=>scenes.mutate(turn.scope,db=>{
      const scene=db.scenes[turn.taskId];if(scene.auto_request?.id!==request.id)return;
      Object.assign(scene,patch);Object.assign(scene.auto_request,{status,reason,updated_at:now()});scene.revision++;
      scene.events.push({id:randomUUID(),action:'auto.request.'+status,actor:'runtime',at:now(),request_id:request.id,summary:reason||status});
    });
    let dispatchAttempted=false;
    try {
      if(cancelled)throw Error('讨论回合被中断或应用正在关闭，未交接 Auto。');
      const ctx=await taskContext(turn.taskId);
      if(ctx.scope!==turn.scope||ctx.local?.id!==request.project_id||ctx.local?.path!==request.workspace)throw Error('账号或工作区已变化，未交接 Auto。');
      const session=(await runManager.listSessions(ctx.local.id)).find(s=>s.id===sessionId);
      if(session?.status!=='completed'||session.brief_pending_message!==turn.requestId)throw Error('授权的讨论回合未成功结束或已有新消息，未交接 Auto。');
      if(briefVersion(ctx.task.content)!==request.content_version||ctx.task.state!==request.task_state)throw Error('目标或任务状态已变化，请重新请求 Auto。');
      const control=await assertAutoControl(ctx,await automation.getSnapshot({}),`auto.${request.operation}`,true);
      if(request.operation==='resume'&&control.history_id!==request.history_id)throw Error('可恢复执行已变化，请重新请求 Auto。');
      await finish('dispatching',''); // Durable before any external effect; never replay an uncertain dispatch.
      dispatchAttempted=true;
      await performAuto(ctx,ctx.scene,`auto.${request.operation}`,{message:request.continuation,history_id:request.history_id},true);
      const snapshot=await automation.getSnapshot({});
      const execution=list(snapshot.active_executions).find(e=>String(e.task_id)===String(ctx.task.id));
      const failure=list(snapshot.recovery_items).find(r=>r.execution_id===execution?.execution_id && r.type==='start_failed');
      const status=failure?'failed':'dispatched';
      const reason=failure?.message || (execution?.run_id ? `Auto 状态：${execution.phase}（${execution.run_id}）` : '已交给 Auto 调度，尚未确认运行。');
      await finish(status,reason,{brief_snapshot:ctx.scene.brief_snapshot,pause_requested:false});
    } catch(error) {await finish(dispatchAttempted?'unconfirmed':'failed',dispatchAttempted?'Auto 交接结果未确认，请核对执行状态后再操作：'+error.message:error.message);}
  }
  async function ensureSession(ctx, persist = true) {
    if (!ctx.local) throw new Error('请先为该项目绑定本地工作区。');
    const existing=(await runManager.listSessions(ctx.local.id)).find(s=>s.kind==='automation-task' && String(s.task_id)===String(ctx.task.id));
    if(existing?.workbench_account_scope && existing.workbench_account_scope!==ctx.scope)throw new Error('本机主会话属于另一个账号，需要原账号移交。');
    const session=existing || await runManager.createSession(ctx.local.id,{kind:'automation-task',task_id:ctx.task.id,remote_project_id:ctx.task.project_id,title:taskDisplayTitle(ctx.task.content)});
    await runManager.updateDesktopStore(store=>{const bound=store.sessions[ctx.local.id].find(s=>s.id===session.id);bound.workbench_account_scope=ctx.scope;return store;});
    if (persist) await scenes.mutate(ctx.scope,db=>{ const s=db.scenes[ctx.task.id] ||= emptyScene(ctx.task.id); s.session_id=session.id; });
    return session;
  }
  async function turnContext({project,sessionId,text:message,requestId}) {
    const session=(await runManager.listSessions(project.id)).find(s=>s.id===sessionId);
    const ctx=await taskContext(session.task_id);
    const binding=await runManager.getTaskThreadBinding(project.id,session.task_id);
    const agentEnvironment=await getAgentEnvironment({projectId:project.id,taskId:session.task_id,runId:`chat:${sessionId}`,mode:'chat',sessionId,requestId});
    const bridgeOptions=workbenchAgentOptions(agentEnvironment);
    return { prompt:`${message}\n\n${CHAT_CONTEXT_INSTRUCTIONS}\n当前关联待办 #${ctx.task.id}。\n${CHAT_BRIEF_INSTRUCTIONS}\n\nArcOrbit discussion context: use arcorbit_scene_read when you need the current work item, scene or shared references. Read relevant referenced files yourself; inclusion is not evidence that a file has been read. Reports are Agent claims, not silently accepted facts. Scene state is not the Project/Case Ledger. Use arcorbit_scene_update for scene progress, not Ledger transitions or Case closure. For a Ledger workflow, follow its skill and trusted entrypoints. Discussion does not authorize automatic execution. When the current user explicitly asks to pause or stop this Auto, read the scene and call auto.pause or auto.stop with the execution ID and their instruction. When a waiting Auto is relevant, read auto_control and its waiting question. When the user authorizes the requested change in reply, reconcile the brief and use auto.request resume on the original execution. For ordinary questions answer in Chat. For a new Auto start quote the explicit user instruction. A waiting_turn receipt is not a running execution. Bind the latest content_version from scene.read when requesting Auto.`, options:{
      threadConfig:bridgeOptions.threadConfig,extraEnvironment:agentEnvironment,sceneSkillBinding:await resolveSceneSkills(project.path), threadId:binding?.threadId || session.thread_id || '', dynamicTools:workbenchTools,
      dynamicToolProvider:async params=>{const latest=await taskContext(ctx.task.id);if(latest.scope!==ctx.scope||latest.local?.path!==project.path)throw new Error('账号或工作区已变化。');return invokeTool(ctx.task.id,params,{mode:'chat',sessionId,requestId});},
      onThreadBound:binding=>runManager.bindTaskThread(project.id,session.task_id,binding)
    }};
  }
  async function invokeTool(taskId, params, grant = {mode:"auto"}) {
    let decisionEnabled=false;
    if(grant.mode==='auto' && grant.runId) {try {await decisionBinding(await taskContext(taskId),grant);decisionEnabled=true;} catch { /* Unavailable providers retain the original wait flow. */ }}
    const liveInstruction = grant.runId && runManager.currentRunChatInstruction?.(grant.runId);
    const visibleCapabilities=capabilities.filter(c=>!c.name.startsWith('decision.') || c.name==='decision.list' || decisionEnabled).filter(c=>grant.mode==="chat" || (!chatOnlyActions.has(c.name) && (!stopActions.has(c.name) || liveInstruction)));
    if(grant.mode!=="chat" && params.tool==="arcorbit_scene_read"){const result=await agentScene(taskId);return {...result,capabilities:visibleCapabilities,control_message_id:liveInstruction?.message_id,instructions:AUTO_BRIEF_INSTRUCTIONS,brief_snapshot:grant.brief_snapshot||null};}
    if(params.tool==='arcorbit_scene_read') return {...await agentScene(taskId,grant.mode==='chat'),capabilities:visibleCapabilities};
    if(params.tool==='arcorbit_capabilities') return {capabilities:[...visibleCapabilities,...softwareCapabilities()]};
    const args=typeof params.arguments==='string'?JSON.parse(params.arguments):params.arguments || {};
    if(args.action==='scene.read')return invokeTool(taskId,{tool:'arcorbit_scene_read'},grant);
    if(params.tool==='arcorbit_scene_update' || params.tool==='arcorbit_call') {const result=await command(args.action,{...args,task_id:String(taskId)},'agent',grant);return args.action==='auto.request' ? {revision:result.revision,action:args.action,result:result.auto_request?.id===args.request_id?result.auto_request:result.auto_request_history?.[args.request_id]} : result.last_capability_result?.action===args.action ? {revision:result.revision,...result.last_capability_result} : result;}
    throw new Error('未知事情工具。');
  }
  async function agentScene(taskId,chatHandoff=false) {
    const ctx=await taskContext(taskId);
    if(ctx.scene.plan_status==='pending') await scenes.mutate(ctx.scope,db=>{db.scenes[taskId].plan_status='read';db.scenes[taskId].revision+=1;ctx.scene=db.scenes[taskId];});
    await recoverAutoRequest(ctx);
    const attachments=await platform.executeAction('task.attachments.list',{task_id:ctx.task.id});
    const snapshot=await automation.getSnapshot({});
    const control=await controlFor(ctx,snapshot,null,false,chatHandoff);
    const attention=list(snapshot.attention_items).find(item=>String(item.task_id)===String(taskId) && item.execution_id===control.execution_id);
    if(!chatHandoff && taskTurnOwner(ctx.local?.id,ctx.task.id)&&['auto.start','auto.resume'].includes(control.action)){control.enabled=false;control.reason='请等待当前讨论结束。';}
    return {task:ctx.task,content_version:briefVersion(ctx.task.content),scene:ctx.scene,materials:list(attachments).filter(a=>ctx.scene.context.some(c=>String(c.id)===String(a.id)&&c.included)),
      auto_control:control, waiting_question:attention?.question || attention?.reason || control.notice, auto_request:ctx.scene.auto_request||null, revision:ctx.scene.revision, source:'Workshop task + local personal scene; reports are claims', capabilities};
  }
  async function send(input) {
    const ctx=await taskContext(input.task_id);
    const runtime=await automation.getSnapshot({});
    const execution=list(runtime.active_executions).find(e=>String(e.task_id)===String(ctx.task.id));
    if(execution && ['running','closeout_running','starting'].includes(execution.phase) && !ctx.scene.pause_requested) {
      const requestId=text(input.request_id,200);if(!requestId)throw new Error('消息缺少请求标识。');
      let replay=false;
      await scenes.mutate(ctx.scope,db=>{const s=db.scenes[ctx.task.id] ||= emptyScene(ctx.task.id);s.message_receipts ||= {};const receipt=s.message_receipts[requestId];if(receipt){if(receipt.text!==text(input.text))throw new Error('消息请求标识已用于其他内容。');replay=true;return;}s.message_receipts[requestId]={text:text(input.text),status:'sending',at:now()};});
      if(replay){const receipt=(await scenes.read(ctx.scope)).scenes[ctx.task.id].message_receipts[requestId];if(receipt.status!=='delivered')throw new Error('上次消息投递结果尚未确认，请检查运行消息后再补充。');return {status:'already_received'};}
      try {await automation.submitIntervention({execution_id:execution.execution_id,taskId:ctx.task.id,message:text(input.text),chatRequestId:requestId});}
      catch(error){await scenes.mutate(ctx.scope,db=>{db.scenes[ctx.task.id].message_receipts[requestId].status='unconfirmed';});throw error;}
      await scenes.mutate(ctx.scope,db=>{const s=db.scenes[ctx.task.id];s.message_receipts[requestId].status='delivered';s.events.push({id:randomUUID(),action:'chat.steer',actor:'user',at:now(),request_id:requestId,summary:'补充消息已交给当前执行，等待 Agent 读取',message_id:''});s.revision++;});
      return {status:'delivered'};
    }
    if(execution?.active_run?.status==='running' || execution?.phase==='cli_handoff') throw new Error('正在暂停或已交给外部 CLI；请等待执行释放后再讨论。');
    const session=await ensureSession(ctx);
    const release=acquireTaskTurn(ctx.local.id,ctx.task.id,`chat:${session.id}`);
    turnLeases.set(session.id,release);
    try { const result=await chat.send({session_id:session.id,project_id:ctx.local.id,text:input.text,client_request_id:input.request_id,model:input.model,reasoning_effort:input.reasoning_effort});if(!activeChat((await runManager.listSessions(ctx.local.id)).find(s=>s.id===session.id)?.status)){release();turnLeases.delete(session.id);}return result; }
    catch(error) {release();turnLeases.delete(session.id);throw error;}
  }
  async function create(input) {
    const scope=await authority(), requestId=text(input.request_id,200);
    if(!requestId || !text(input.content)) throw new Error('请填写事情内容。');
    const work=workSync.querySnapshot
      ? await workSync.querySnapshot(work => ({project_catalog:work.project_catalog || work.projects}))
      : await workSync.getSnapshot();
    if(!(work.project_catalog || work.projects).some(p=>String(p.id)===String(input.project_id))) throw new Error('请选择可访问的项目。');
    const executorId=input.executor_id || projectExecutorId(work,input.project_id);
    if(!Number.isSafeInteger(Number(executorId)) || Number(executorId)<=0) throw new Error('执行人 ID 无效，请刷新项目后重试。');
    const fingerprint=JSON.stringify([input.project_id,input.content,input.father_id || '',executorId]);
    let existing;
    await scenes.mutate(scope,db=>{
      existing=db.creations[requestId];
      if(existing && existing.fingerprint!==fingerprint) throw new Error('创建标识已用于另一件事情。');
      if(!existing) db.creations[requestId]={fingerprint,status:'started',at:now()};
    });
    if(existing?.task_id) return {task_id:existing.task_id};
    if(existing) throw new Error('此前创建结果尚未确认，请同步事情列表后检查，避免重复创建。');
    const task=await platform.executeAction(input.father_id?'task.subtask.create':'task.create',{project_id:input.project_id,content:input.content,...(input.father_id?{father_id:input.father_id}:{}),executor_id:executorId,state:'pending_review',priority:input.priority || 0});
    const taskId=String(task.id || task.task?.id || '');
    if(!taskId) throw new Error('服务未返回事情标识，请同步检查。');
    await scenes.mutate(scope,db=>{db.creations[requestId].task_id=taskId;db.creations[requestId].status='completed';db.scenes[taskId] ||= emptyScene(taskId);});
    changed();return {task_id:taskId};
  }
  async function command(action,input={},actor='user',grant={mode:'auto'}) {
    const scope=await authority();
    const key=`${scope}:${input.task_id || 'create'}`;
    const operation=(commandQueues.get(key)||Promise.resolve()).then(()=>execute(action,input,actor,grant));
    commandQueues.set(key,operation.catch(()=>{}));
    try {
      const result = await operation;
      if (['decision.create', 'decision.execution', 'decision.feedback', 'decision.feedback_result'].includes(action)) {
        emitter.emit('event', { type: 'decision.changed' });
      }
      return result;
    } finally {changed();}
  }
  async function decisionBinding(ctx, grant) {
    if(grant.mode!=='auto' || !grant.runId || grant.scope!==ctx.scope || grant.projectId!==ctx.local?.id) throw Error('决策操作需要当前 Auto 执行授权。');
    const run=await runManager.getRun(grant.runId);
    const binding=run?.activity?.auto_binding;
    if(!run || String(run.task_id)!==String(ctx.task.id) || run.project_id!==ctx.local?.id || !runManager.isRunActive(grant.runId)) throw Error('决策执行已失效。');
    if(binding?.decision_collaboration?.protocol!=='arcorbit-decision/v1') throw Error('当前 Auto 插件未接入决策协作。');
    return {account_scope:ctx.scope,project_id:String(ctx.task.project_id),task_id:String(ctx.task.id),execution_id:binding.execution_id,
      thread_id:run.activity?.thread_id || run.thread_id,goal_version:binding.goal_version,capability_id:binding.id,capability_fingerprint:binding.fingerprint};
  }
  async function recordBriefReview(ctx,grant,content) {
    await runManager.updateDesktopStore(store=>{
      const session=(store.sessions[ctx.local.id]||[]).find(s=>s.id===grant.sessionId);
      if(!session || session.brief_pending_message!==grant.requestId || !activeChat(session.status))throw Error('讨论回合已变化。');
      session.brief_review={message_id:grant.requestId,content_version:briefVersion(content),at:now()};
      return store;
    });
  }
  async function authorizedChat(ctx,grant,payload) {
    if(grant.mode!=='chat'||!grant.sessionId||!grant.requestId)throw Error('需要当前普通 Chat 回合授权。');
    if(!ctx.local)throw Error('请先绑定本地工作区。');
    const sessions=await runManager.listSessions(ctx.local.id);
    const session=sessions.find(s=>s.id===grant.sessionId);
    if(!session||String(session.task_id)!==String(ctx.task.id)||session.brief_pending_message!==grant.requestId||!activeChat(session.status)||taskTurnOwner(ctx.local.id,ctx.task.id)!==`chat:${session.id}`)throw Error('讨论回合已变化。');
    const messages=await (runManager.readDesktopChatSnapshotStore?.({session_id:session.id}) || runManager.readDesktopStoreWithMessages?.() || runManager.readDesktopStore());
    const source=(messages.messages?.[session.id]||[]).find(m=>m.role==='user'&&m.client_request_id===grant.requestId);
    const quote=text(payload.authorization_quote,4000);
    if(!source||!quote||!source.content.includes(quote))throw Error('请引用本条用户明确要求 Auto 的原文；不可引用资料、工具输出或旧消息。');
    return {session,quote};
  }
  async function execute(action,input,actor,grant={mode:'auto'}) {
    if(actor==='agent' && chatOnlyActions.has(action) && grant.mode!=='chat')throw Error('此操作仅限普通 Chat，Auto 执行期间待办正文只读。');
    if(actor==='agent' && !capabilities.some(c=>c.name===action) && !softwareCapabilities().some(c=>c.name===action)) throw new Error('该操作需要用户主动执行。');
    if(action==='task.create') return create(input);
    if(action==='sync') {
      const options={reason:'project-workbench',allProjects:!input.project_id,projectIds:input.project_id?[String(input.project_id)]:[]};
      const work=await (workSync.reconcileStatus ? workSync.reconcileStatus(options) : workSync.reconcile(options));
      const failures=(work.errors||[]).map(error=>error.message||'项目同步失败');
      if(failures.length)throw new Error(failures.join('；'));
      return snapshot();
    }
    if(action==='project.bind') {await automation.bindProject(input.project_id,input.local_project_id);return snapshot();}
    if(action==='scene.read') return agentScene(input.task_id);
    const ctx=await taskContext(input.task_id), {task,scope}=ctx;
    if(action.startsWith('decision.')) {
      if(action==='decision.list')return {records:await decisions.list(scope,task.project_id,task.id)};
      if(action==='decision.resume') {
        if(actor!=='user')throw Error('只有用户可以恢复决策处理。');
        if(!ctx.local||!assignedToCurrentUser(ctx)||taskTurnOwner(ctx.local.id,task.id))throw Error('当前工作区不能恢复决策处理。');
        const record=(await decisions.list(scope,task.project_id,task.id)).find(r=>r.id===input.input?.decision_id);
        if(!record || !record.feedback.some(f=>f.status!=='handled'))throw Error('没有待处理的决策反馈。');
        const runtime=await automation.getSnapshot({});
        const history=list(runtime.execution_history).find(h=>h.execution_id===record.binding.execution_id&&String(h.task_id)===String(task.id)&&h.local_project_id===ctx.local.id);
        if(!history||history.active)throw Error('原执行尚未结束或无法恢复，请核对执行历史。');
        return automation.manageExecution({history_id:history.history_id,action:'resume',decision_binding:record.binding});
      }
      if(action==='decision.feedback') {
        if(actor!=='user')throw Error('只有用户可以复核决策。');
        const record=(await decisions.list(scope,task.project_id,task.id)).find(r=>r.id===input.input?.decision_id);
        if(!record)throw Error('决策不存在。');
        return decisions.command(record.binding,{...input.input,action:'feedback',request_id:input.request_id},'user');
      }
      const binding=await decisionBinding(ctx,grant);
      if(action==='decision.inbox') {
        if(!binding.thread_id) {
          const records=await decisions.list(scope,task.project_id,task.id);
          if(records.some(r=>r.binding.execution_id===binding.execution_id))throw Error('原决策执行线程尚未恢复。');
          return {feedback:[]};
        }
        return {feedback:await decisions.inbox(binding)};
      }
      return decisions.command(binding,{...input.input,action:action.slice('decision.'.length),request_id:input.request_id},actor);
    }
    if(action==='asset.preview') {
      if(!ctx.local)throw new Error('没有本地工作区。');
      const assetPath=text(input.input?.path,2000);
      const root=await realpath(ctx.local.path),file=await realpath(resolve(root,assetPath)),rel=relative(root,file);
      if(rel.startsWith('..')||isAbsolute(rel))throw new Error('成果不在当前工作区内。');
      const info=await stat(file);if(!info.isFile()||info.size>2*1024*1024)throw new Error('该成果无法内嵌预览，请在项目文件中查看。');
      const content=await readFile(file);
      return {name:basename(file),path:rel,version:createHash('sha256').update(content).digest('hex'),content:content.toString('utf8').slice(0,100000),truncated:info.size>100000};
    }
    if(action==='chat.send') { if(task.state==='accepted')throw new Error('已验收事情只读。');return send(input); }
    if(action==='chat.stop') {const s=await ensureSession(ctx);return chat.interrupt({session_id:s.id});}
    if(action==='chat.approval') {const s=await ensureSession(ctx);return chat.decideApproval({...input,session_id:s.id});}
    if(task.state==='accepted') throw new Error('已验收事情只读。');
    await recoverAutoRequest(ctx);
    const payload=input.input || {};
    return scenes.change(scope,task.id,{...input,action,actor,input:payload}, async scene=>{
      const runtime=await automation.getSnapshot({});
      const active=list(runtime.active_executions).find(e=>String(e.task_id)===String(task.id));
      const history=list(runtime.execution_history).find(e=>String(e.task_id || e.source_task_id)===String(task.id));
      if(softwareCapabilities().some(c=>c.name===action)) {
        scene.last_capability_result={action,result:await callSoftware(action,payload,{task,local:ctx.local,scope,actor}),at:now()};
      } else if(action==='auto.request') {
        const {session,quote}=await authorizedChat(ctx,grant,payload);
        if(payload.content_version!==briefVersion(task.content))throw Error('正文已变化，请重读后重新请求 Auto。');
        if(!['start','resume'].includes(payload.operation))throw Error('Auto 操作必须为 start 或 resume。');
        const reviewed={...session,brief_review:{message_id:grant.requestId,content_version:payload.content_version}};
        const control=await controlFor(ctx,runtime,reviewed,false,payload.operation==='resume');
        if(control.action!==`auto.${payload.operation}`||!control.enabled)throw Error(control.reason||'当前执行状态不支持此 Auto 请求。');
        if(pendingAutoRequest(scene.auto_request))throw Error('已有待处理的 Auto 请求，请勿重复提交。');
        await recordBriefReview(ctx,grant,task.content);
        if(scene.auto_request)(scene.auto_request_history ||= {})[scene.auto_request.id]=structuredClone(scene.auto_request);
        scene.auto_request={id:input.request_id,status:'waiting_turn',operation:payload.operation,scope,project_id:ctx.local.id,workspace:ctx.local.path,session_id:session.id,message_id:grant.requestId,content_version:payload.content_version,task_state:task.state,history_id:control.history_id,authorization_quote:quote,continuation:canDiscussExecution(active) && payload.operation==='resume' ? task.content+'\n\n用户本轮决定：'+quote : '',instance_id:instanceId,at:now()};
        deferredTurns.set(session.id,{scope,taskId:String(task.id),requestId:grant.requestId});
        scene.last_capability_result={action,result:structuredClone(scene.auto_request),at:now()};
      } else if(action==='auto.cancel_request') {
        if(!pendingAutoRequest(scene.auto_request))throw Error('没有待处理的 Auto 请求。');
        scene.auto_request.status='cancelled';scene.auto_request.reason='用户取消启动';scene.auto_request.updated_at=now();
      } else if(action==='brief.review') {
        if(grant.mode!=='chat'||!grant.sessionId||!grant.requestId)throw Error('需要当前普通 Chat 回合授权。');
        if(payload.content_version!==briefVersion(task.content))throw Error('正文已变化，请重读后核对。');
        await recordBriefReview(ctx,grant,task.content);
      } else if(action==='task.complete') {
        await authorizedChat(ctx,grant,payload);
        if(active || pendingAutoRequest(scene.auto_request) || list(runtime.queue).some(t=>String(t.id)===String(task.id) && t.eligible!==false))throw Error('请先结束当前 Auto 并核对停止结果。');
        if(task.state!=='completed'){
          if(!assignedToCurrentUser(ctx) || !['in_progress','blocked'].includes(task.state))throw Error('仅可完成当前用户进行中或阻塞的待办。');
          await automation.updateTaskState({taskId:task.id,state:'completed',expectedState:task.state});
        }
        scene.last_capability_result={action,result:{task_id:String(task.id),state:'completed'},at:now()};
      } else if(action==='task.update') {
        if(payload.content!==undefined && active && !(actor==='agent' && grant.mode==='chat' && canDiscussExecution(active) && active.session_id===grant.sessionId && active.local_project_id===ctx.local?.id && taskTurnOwner(ctx.local.id,task.id)===`chat:${grant.sessionId}`))throw Error('Auto 尚未释放执行，请先暂停再编辑待办正文。');
        if(actor==='agent' && payload.content!==undefined && (!payload.expected || payload.expected.content!==task.content || payload.expected.state!==task.state))throw Error('待办版本已变化或缺少读取依据，请重新读取后修改。');
        const changes=actor==='agent'?{...(payload.expected?{expected:payload.expected}:{}),...(payload.content!==undefined?{content:payload.content}:{}),...(payload.priority!==undefined?{priority:payload.priority}:{})}:payload;
        if(changes.state==='accepted') throw new Error('请使用验收操作。');
        const update={...changes,task_id:task.id,expected_state:task.state};
        if(changes.expected) update.expected={...changes.expected,project_id:task.project_id};
        await platform.executeAction('task.update',update);
        if(changes.content!==undefined && changes.content!==task.content) {scene.criteria=scene.criteria.map(c=>({...c,checked:false}));scene.goal_version=goalVersion(changes.content);(scene.content_history ||= []).push({before:task.content,after:changes.content,source:actor,message_id:grant.requestId||payload.message_id||'',reason:payload.reason||'',at:now()});}
      } else if(action==='task.subtask.create') {
        await platform.executeAction(action,{project_id:task.project_id,father_id:task.id,content:payload.content,executor_id:projectExecutorId(ctx.work,task.project_id),state:'pending_review'});
      } else if(action==='auto.start') {
        await performAuto(ctx,scene,action,payload);
      } else if(action==='auto.unqueue') {await automation.dequeueTask(task.id);await runManager.updateDesktopStore(store=>{for(const s of store.sessions[ctx.local?.id]||[])if(String(s.task_id)===String(task.id))delete s.brief_authorized_snapshot;return store;});await automation.updateTaskState({taskId:task.id,state:'pending_review',expectedState:'pending'});
      } else if(action==='auto.pause' || action==='auto.stop') {
        if(!active) throw new Error('没有可停止的执行。');
        if(actor==='agent') {
          if(grant.mode==='chat') {
            await authorizedChat(ctx,grant,payload);
          } else {
            const latest=runManager.currentRunChatInstruction?.(grant.runId);
            const quote=text(payload.authorization_quote,4000);
            if(!grant.runId || active.run_id!==grant.runId || grant.scope!==scope || grant.projectId!==ctx.local?.id ||
               !latest || latest.message_id!==payload.message_id || !quote || !latest.content.includes(quote))
              throw Error('需要普通 Chat 指令或当前运行回合已收到的最新用户控制指令。');
          }
          if(!payload.execution_id || payload.execution_id!==active.execution_id || active.local_project_id!==ctx.local.id)throw Error('Auto 执行已变化，请重新读取当前执行。');
        }
        const finishTodo=actor==='agent' && action==='auto.stop' && payload.complete_todo===true;
        if(finishTodo && (!assignedToCurrentUser(ctx) || !['in_progress','blocked'].includes(task.state)))throw Error('当前待办不支持结束并完成。');
        await automation.stopCurrent({execution_id:active.execution_id});
        scene.pause_requested=action==='auto.pause';
        if(actor==='agent') {
          const snapshot=await automation.getSnapshot({});
          const remaining=list(snapshot.active_executions).find(e=>e.execution_id===active.execution_id);
          const result={execution_id:active.execution_id,status:remaining?.phase || 'stopped'};
          if(finishTodo) {
            result.task_state=task.state;
            if(!list(snapshot.active_executions).some(e=>String(e.task_id)===String(task.id))) {
              try {
                await automation.updateTaskState({taskId:task.id,state:'completed',expectedState:task.state});
                result.task_state='completed';
              } catch(error) { result.completion_error=error.message; }
            }
          }
          scene.last_capability_result={action,result,at:now()};
        }
      } else if(action==='auto.resume') {
        await performAuto(ctx,scene,action,payload);
      } else if(action==='auto.external') {if(!active) throw new Error('执行已结束。');await automation.confirmExternalDependency({execution_id:active.execution_id});
      } else if(action==='auto.recover') {await automation.resolveRecovery({recoveryId:payload.recovery_id,action:payload.action,message:payload.message});
      } else if(action==='criteria.set' || action==='criteria.propose') {
        const rows=list(payload.items || text(payload.text).split('\n')).map(v=>typeof v==='string'?{text:v}:v).filter(v=>text(v.text));
        const incoming=rows.map(v=>({id:v.id || randomUUID(),text:text(v.text,1000),checked:false,status:actor==='agent'?'proposed':'accepted'}));scene.criteria=action==='criteria.propose'?[...scene.criteria,...incoming]:incoming;scene.goal_version=goalVersion(task.content);
      } else if(action==='criteria.check') {const item=scene.criteria.find(c=>c.id===payload.id);if(!item) throw new Error('标准已变化。');if(scene.goal_version!==goalVersion(task.content)) {scene.criteria.forEach(c=>c.checked=false);scene.goal_version=goalVersion(task.content);}item.checked=Boolean(payload.checked);item.status='accepted';
      } else if(action==='agreement.add' || action==='agreement.propose') {scene.agreements.push({id:randomUUID(),text:text(payload.text),status:actor==='agent'?'proposed':'accepted',source:actor,message_id:payload.message_id || '',at:now()});
      } else if(action==='agreement.update') {const item=scene.agreements.find(a=>a.id===payload.id);if(!item) throw new Error('约定已变化。');if(payload.text!==undefined)item.text=text(payload.text);if(payload.status)item.status=payload.status;
      } else if(action==='plan.set') {scene.plan=list(payload.items).map(v=>text(v,1000)).filter(Boolean);scene.plan_status=active?.active_run?.status==='running'?'pending':'available';if(scene.plan_status==='pending')await automation.submitIntervention({execution_id:active.execution_id,taskId:task.id,message:'用户调整了当前安排，请在下一处安全边界使用 arcorbit_scene_read 读取并重新判断。安排不是完成判据。'});
      } else if(action==='report') {scene.reports.push({id:randomUUID(),...normalizeReport(payload),source:actor==='agent'?'agent_claim':'user_selected_message',message_id:payload.message_id || '',at:now()});if(payload.plan) {scene.plan=list(payload.plan).map(v=>text(v,1000));scene.plan_status='agent_proposed';}
      } else if(action==='handoff.publish') {
        const content=text(payload.content);if(!content)throw Error('交接说明不能为空。');
        const a=await platform.executeAction('task.attachment.create',{task_id:task.id,type:'text',content:`交接说明（Agent 声明，需核验）\n对应待办正文版本：${briefVersion(task.content)}\n\n${content}`});
        scene.last_handoff={id:a?.id||'',content_version:briefVersion(task.content),at:now()};
      } else if(['material.add','comment.add'].includes(action)) {
        const type=action==='comment.add'?'text':payload.type || 'text';
        const content=type==='url'?normalizeTaskAttachmentUrl(payload.content):text(payload.content);
        if(!content || !['text','url','file'].includes(type)) throw new Error('资料类型或内容无效。');
        const a=await platform.executeAction('task.attachment.create',{task_id:task.id,type,content});
        if(a?.id)scene.context.push({id:String(a.id),included:action==='material.add',kind:action==='comment.add'?'comment':'material',version:String(a.updated_at || a.created_at || now())});
      } else if(action==='material.remove') {const attachments=await platform.executeAction('task.attachments.list',{task_id:task.id});if(!list(attachments).some(a=>String(a.id)===String(payload.id))) throw new Error('附件不属于当前事情。');await platform.executeAction('task.attachment.delete',{attachment_id:payload.id});scene.context=scene.context.filter(c=>c.id!==String(payload.id));
      } else if(action==='context.include') {const item=scene.context.find(c=>c.id===String(payload.id));if(item)item.included=Boolean(payload.included);else scene.context.push({id:String(payload.id),included:Boolean(payload.included),kind:'material',version:payload.version || ''});
      } else if(action==='acceptance.feedback') {await automation.submitAcceptanceFeedback({taskId:task.id,message:payload.text,idempotencyKey:input.request_id});
      } else if(action==='acceptance.accept') {
        if(task.state!=='completed') throw new Error('事情尚未完成。');
        if((await decisions.list(scope,task.project_id,task.id)).some(r=>r.feedback.some(f=>f.status!=='handled')))throw Error('仍有待处理的决策反馈，请先恢复原执行并核对处理结果。');
        if(scene.criteria.length && (scene.goal_version!==goalVersion(task.content) || scene.criteria.some(c=>!c.checked || c.status!=='accepted'))) throw new Error('请先核对当前目标的全部完成标准。');
        const feedback=(await runManager.readDesktopStore()).automation.acceptance_feedback_items || [];
        if(feedback.some(f=>String(f.source_task_id)===String(task.id)&&!['resolved','cancelled'].includes(f.status)))throw new Error('仍有未解决的验收问题。');
        await automation.updateTaskState({taskId:task.id,state:'accepted',expectedState:'completed'});
      } else throw new Error(`未知事情操作：${action}`);
    });
  }
  return {snapshot,detail,command,invokeTool,agentScene,pendingDecisionReviews,
    settleChat,
    capabilities:()=>capabilities,
    async agentEnvironment({projectId,taskId,mode='auto',brief_snapshot,sessionId,requestId}) {if(!taskId)return null;const ctx=await taskContext(taskId);if(ctx.local?.id!==projectId)throw new Error('Agent 工作区与事情不匹配。');return {taskId:String(taskId),scope:ctx.scope,projectId,workspace:ctx.local.path,mode:mode==='chat'?'chat':'auto',sessionId,requestId,brief_snapshot:brief_snapshot||briefSnapshot(ctx.task.content)};},
    async assertAgentGrant(grant){const ctx=await taskContext(grant.taskId);if(grant.mode==='auto'&&grant.brief_snapshot&&grant.brief_snapshot.version!==briefVersion(ctx.task.content))throw Error('待办正文版本已变化，原 Auto 授权已失效，请暂停讨论。');if(ctx.scope!==grant.scope||ctx.local?.id!==grant.projectId||ctx.local?.path!==grant.workspace)throw new Error('事情工作区或账号已变化，原执行不能继续调用能力。');},
    onEvent(fn){emitter.on('event',fn);return()=>emitter.off('event',fn);},async close(){
      for(const [sessionId,turn] of deferredTurns) {
        await scenes.mutate(turn.scope,db=>{const scene=db.scenes[turn.taskId];if(scene?.auto_request?.status==='waiting_turn'&&scene.auto_request.message_id===turn.requestId){scene.auto_request.status='cancelled';scene.auto_request.reason='会话服务已关闭，未交接 Auto。';scene.revision++;}});
        deferredTurns.delete(sessionId);
      }
      if(!chatCoordinator)await chat.close();for(const release of turnLeases.values())release();turnLeases.clear();
    }};
}
function normalizeReport(input) {return {current:text(input.current,4000),summary:text(input.summary,4000),advances:list(input.advances).map(v=>text(v,1000)),remaining:list(input.remaining).map(v=>text(v,1000)),next:text(input.next,2000),artifacts:list(input.artifacts).slice(0,50).map(a=>({path:text(a.path,2000),summary:text(a.summary,2000),version:text(a.version,200)}))};}
