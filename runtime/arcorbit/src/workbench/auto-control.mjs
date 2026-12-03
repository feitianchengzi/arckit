// Shared, deterministic lifecycle projection. Task business state is not liveness.
export const pendingAutoRequest = request => ['waiting_turn','dispatching'].includes(request?.status);
export const resumableExecution = history => Boolean(history && !history.active && !history.archived_at && !['resolved','cli_handoff','switching_to_cli'].includes(history.status));
export const canDiscussExecution = active => ['awaiting_human','waiting_external','recovery','recovery_pending'].includes(active?.phase) && active.active_run?.status!=='running';
export function autoControl({chatResume=false,task, executions=[], history=[], recovery=[], queued=false, request, discussion=false, local=true, assigned=true, workspaceId='', unavailable='', brief={ready:true}}) {
  const active=executions[0], previous=history.find(h=>!h.archived_at);
  const resumeTarget=active || previous;
  const activeHistory=active && history.find(h=>active.execution_id && (h.execution_id===active.execution_id || h.history_id===active.execution_id));
  let status='idle', label='Auto 未运行', action='', action_label='', reason='';
  if(active) {
    status=active.phase || 'running';
    label=({starting:'Auto 准备执行',running:'Auto 推进中',continuing:'Auto 续轮中',closeout_running:'Auto 交付中',awaiting_human:'Auto 等待决定',waiting_external:'Auto 等待外部条件',recovery:'Auto 等待恢复',recovery_pending:'Auto 等待恢复',cli_handoff:'终端接管中',switching_to_cli:'正在接管'})[status] || 'Auto 待处理';
    action='auto.pause';action_label='暂停并讨论';
    if(canDiscussExecution(active) && (chatResume || ['recovery','recovery_pending'].includes(status))){
      action='auto.resume';action_label=['recovery','recovery_pending'].includes(status)?'重试 Auto':'继续 Auto';
    }
  } else if(pendingAutoRequest(request)) {
    status=request.status;label=status==='waiting_turn'?'Auto 等待本轮结束':'Auto 正在交接';action='auto.cancel_request';action_label='取消启动';
  } else if(queued) {status='queued';label='Auto 已排队';action='auto.unqueue';action_label='取消排队';}
  else if(['completed','accepted','cancelled'].includes(task?.state)) {label='Auto 未运行';}
  else if(['cli_handoff','switching_to_cli'].includes(previous?.status)) {status='unavailable';label='终端执行待确认';reason='请先确认终端接管已释放，再恢复执行。';}
  else if(['in_progress','blocked'].includes(task?.state) && resumableExecution(previous)) {status='stopped';label='Auto 已停止';action='auto.resume';action_label='继续 Auto';}
  else if(['pending_review','pending','blocked'].includes(task?.state)) {action='auto.start';action_label='交给 Auto';}
  else if(task?.state==='in_progress') {status='unavailable';label='Auto 未运行';reason='没有可恢复的本地执行记录，请检查工作区绑定或执行恢复记录。';}
  if(['auto.start','auto.resume'].includes(action)) {
    reason=unavailable || (action==='auto.resume'&&workspaceId&&resumeTarget?.local_project_id&&resumeTarget.local_project_id!==workspaceId?'历史执行属于其他工作区，请恢复原绑定后继续。':'') || (!local?'请先绑定本地工作区。':!assigned?'只有分配给自己的事情可以在此设备 Auto。':discussion?'请等待当前讨论结束。':brief.ready===false?brief.reason||'最新讨论尚未核对到待办说明。':'');
  }
  const requires_brief_review=['auto.start','auto.resume'].includes(action)&&brief.ready===false&&reason===(brief.reason||'最新讨论尚未核对到待办说明。');
  return {execution_id:active?.execution_id || '',status,label,action,action_label:requires_brief_review?'核对待办并继续':action_label,requires_brief_review,notice:['recovery','recovery_pending'].includes(status)?recovery.find(r=>!r.execution_id||r.execution_id===active?.execution_id)?.message||'上次执行失败，请重试或暂停讨论。':'',enabled:Boolean(action)&&!reason,reason,history_id:active ? activeHistory?.history_id || active.execution_id : previous?.history_id||''};
}
