import {createDecisionReview} from './decision-review.mjs';
import { autoControl } from '../../src/workbench/auto-control.mjs';
import { chatSessionVisibility, CHAT_SESSION_PREVIEW_LIMIT } from './chat-session-groups.mjs';
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const labels = {pending_review:'待确认',pending:'待执行',in_progress:'任务进行中',blocked:'已阻塞',completed:'待验收',accepted:'已验收'};
export function createChatWorkSurface({api,coordinator,getProjects,getSession,render,onTaskOpened=()=>{},onCreateTask=()=>{}}) {
  const sessions=document.getElementById('chatSessionList');
  const tabs=document.createElement('div'); tabs.className='chat-work-tabs'; tabs.setAttribute('role','tablist'); tabs.setAttribute('aria-label','工作列表视角');
  tabs.innerHTML='<button type="button" role="tab" data-mode="chat">对话</button><button type="button" role="tab" data-mode="tasks">待办</button>';
  const panel=document.createElement('div');panel.className='chat-work-list';panel.hidden=true;
  panel.innerHTML='<p role="status" data-error></p><div data-rows></div>';
  sessions.before(tabs);sessions.after(panel);
  const controls=document.createElement('div');controls.id='chatAutoControls';controls.className='chat-auto-controls';document.querySelector('.chat-header-copy').append(controls);
  const revisions=document.createElement('dialog');revisions.className='chat-brief-revisions';revisions.setAttribute('aria-label','待办说明修订记录');document.body.append(revisions);
  const decisionReview=createDecisionReview({api,onSaved:()=>refreshDetail()});
  let tasksHTML='',controlsKey='';
  let mode='chat',groups=[],error='',loading=false,scopeKey='',selectedKey='',detail=null,detailError='',generation=0,detailGeneration=0,busy=false;
  const requestIds=new Map(),collapsedProjects=new Set(),projectLimits=new Map();
  const scope=()=>JSON.stringify(getProjects().map(p=>p.id));
  const owner=()=>getSession()?.id||'';
  function setMode(next){mode=next;paint();if(mode==='tasks')void refreshTasks();}
  tabs.addEventListener('click',e=>{if(e.target.dataset.mode)setMode(e.target.dataset.mode)});
  tabs.addEventListener('keydown',e=>{if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;e.preventDefault();setMode(e.key==='Home'?'chat':e.key==='End'?'tasks':mode==='chat'?'tasks':'chat');tabs.querySelector(`[data-mode="${mode}"]`).focus()});
  async function refreshTasks(force=false){
    const key=scope(),id=++generation;loading=true;paintTasks();
    const results=await Promise.all(getProjects().map(async project=>{try{return {project,...await api.chatNativeCatalog({project_id:project.id,tasks_only:true,refresh:force})}}catch(e){return {project,tasks:[],error:e.message}}}));
    if(id!==generation||key!==scope())return;
    // Preserve the last known list on a failed refresh, with an explicit stale-data message.
    groups=results.map(g=>g.error?{...g,tasks:groups.find(old=>old.project.id===g.project.id)?.tasks||g.tasks}:g);
    error=groups.filter(g=>g.error).map(g=>`${g.project.name}：${g.error}`).join('；');loading=false;paintTasks();
  }
  function paintTasks(){
    panel.querySelector('[data-error]').textContent=error||(loading?'正在读取待办…':'');
    const html=groups.map(g=>{
      const id=String(g.project.id),tasks=g.tasks||[];
      const visibility=chatSessionVisibility({sessions:tasks},{collapsed:collapsedProjects.has(id),limit:projectLimits.get(id)});
      return `<section class="chat-project-group"><div class="chat-project-heading"><button type="button" class="chat-project-group-head" data-task-project-toggle="${esc(id)}" aria-expanded="${!visibility.collapsed}"><span aria-hidden="true">${visibility.collapsed?'▸':'▾'}</span><strong>${esc(g.project.name)}</strong><span>${tasks.length}</span></button><button class="chat-project-add" type="button" data-create="${esc(id)}" aria-label="在 ${esc(g.project.name)} 新建待办" title="新建待办">＋</button></div><div class="chat-project-sessions" ${visibility.collapsed?'hidden':''}>${visibility.sessions.map(t=>`<button class="chat-session ${String(getSession()?.task_id)===String(t.id)?'is-active':''}" type="button" data-task="${esc(t.id)}" data-project="${esc(id)}" title="#${esc(t.id)} · ${esc(labels[t.state]||t.state)} · ${esc(t.content)}"><strong>${esc(t.title)}</strong></button>`).join('')||(!visibility.collapsed?'<p class="chat-empty-list">暂无待办</p>':'')}</div>${!visibility.collapsed&&visibility.hidden_count?`<button class="chat-history-toggle" type="button" data-task-history="${esc(id)}">查看更多（剩余 ${visibility.hidden_count} 个）</button>`:''}</section>`;
    }).join('')||'<p class="chat-empty-list">暂无可访问项目</p>';
    if(html!==tasksHTML){tasksHTML=html;panel.querySelector('[data-rows]').innerHTML=html;}
  }
  panel.addEventListener('click',async e=>{
    const toggle=e.target.closest('[data-task-project-toggle]');if(toggle){const id=toggle.dataset.taskProjectToggle;collapsedProjects.has(id)?collapsedProjects.delete(id):collapsedProjects.add(id);paintTasks();panel.querySelectorAll('[data-task-project-toggle]').forEach(b=>{if(b.dataset.taskProjectToggle===id)b.focus()});return;}
    const more=e.target.closest('[data-task-history]');if(more){const id=more.dataset.taskHistory;projectLimits.set(id,(projectLimits.get(id)||CHAT_SESSION_PREVIEW_LIMIT)+CHAT_SESSION_PREVIEW_LIMIT);paintTasks();return;}
    const create=e.target.closest('[data-create]');if(create){try{await coordinator.flushDraft();await onCreateTask(create.dataset.create,create);}catch(failure){error=failure.message;paintTasks()}return;}
    const row=e.target.closest('[data-task]');if(!row)return;const before=owner();row.disabled=true;
    try{await coordinator.flushDraft();const result=await api.chatNativeOpen({project_id:row.dataset.project,task_id:row.dataset.task});if(owner()!==before||!getProjects().some(p=>p.id===row.dataset.project))return;await coordinator.selectSession(result.session_id);onTaskOpened();render();}
    catch(failure){error=failure.message;paintTasks()}finally{row.disabled=false}
  });
  let detailRefresh=null,detailRefreshPending=false;
  function refreshDetail(){
    ++detailGeneration;
    detailRefreshPending=true;
    if(detailRefresh)return detailRefresh;
    // Event bursts invalidate the result but must not multiply expensive IPC reads.
    // Retain one trailing refresh so changes received during a read are not lost.
    detailRefresh=(async()=>{
      while(detailRefreshPending){
        detailRefreshPending=false;
        const session=getSession(),id=detailGeneration;
        if(!session?.task_id){detail=null;paintControls();continue;}
        try{const next=await api.projectWorkbenchDetail(session.task_id);if(id!==detailGeneration||owner()!==session.id)continue;detail=next;detailError='';}
        catch(e){if(id!==detailGeneration||owner()!==session.id)continue;detail=null;detailError=e.message;}
        paintControls();
      }
    })().finally(()=>{detailRefresh=null;if(detailRefreshPending)return refreshDetail();});
    return detailRefresh;
  }
  function paintControls(){
    const s=getSession();if(!s?.task_id){controls.textContent='';controlsKey='';return;}
    const active=detail?.executions?.[0],queued=!active&&detail?.queued;
    const running=['starting','running','waiting_approval','interrupting'].includes(s.status)&&!active;
    const control=detail?.auto_control || autoControl({task:detail?.task,executions:detail?.executions,history:detail?.history,recovery:detail?.recovery,queued,request:detail?.scene?.auto_request,discussion:running,brief:detail?.brief});
    const action=control.action,label=control.action_label;
    const request=detail?.scene?.auto_request;
    const notice=control.reason || control.notice || (['failed','interrupted','unconfirmed'].includes(request?.status)?request.reason:'');
    const disabled=busy||!control.enabled||(['auto.start','auto.resume'].includes(action)&&running)||(action==='auto.pause'&&detail?.scene?.pause_requested);
    const html=`<span>#${esc(s.task_id)} · ${esc(labels[detail?.task?.state]||'读取状态中')} · ${esc(control.label)}</span>${action?`<button type="button" data-auto="${action}" ${disabled?'disabled':''}>${label}</button>`:''}${notice?`<span role="status">${esc(notice)}</span>`:''}${detailError?`<span role="status">${esc(detailError)}</span><button type="button" data-retry>重试</button>`:''}`;
    const needsReview=['auto.start','auto.resume'].includes(action)&&detail?.brief?.ready===false;
    const reviewHTML=(detail?.decisions?.length?`<button type="button" data-decision-review>决策复核（${detail.decisions.length}）· 待复核 ${detail.decisions.filter(r=>r.review_status!=='accepted').length} · 相关工作等待 ${detail.decisions.filter(r=>r.execution_status==='waiting').length}</button>`:'')+(needsReview?'<span title="请在普通 Chat 中核对最新讨论与待办正文">说明待同步</span><button type="button" data-brief-review>整理待办说明</button>':'')+(detail?.scene?.content_history?.length?'<button type="button" data-brief-history>修订记录</button>':'');
    const key=s.id+html+reviewHTML;if(key===controlsKey)return;controlsKey=key;controls.innerHTML=html+reviewHTML;
    if(needsReview)controls.querySelector('[data-auto]')?.setAttribute('disabled','');
    controls.querySelector('[data-brief-history]')?.addEventListener('click',()=>{const trigger=controls.querySelector('[data-brief-history]');revisions.innerHTML='<form method="dialog"><button aria-label="关闭修订记录">关闭</button></form><h3>待办说明修订记录</h3><p>本机记录；版本变化不代表工作已完成。</p>'+(detail.scene.content_history||[]).slice().reverse().map(h=>`<section><p>${esc(h.at)} · ${esc(h.source==='agent'?'Agent 整理':'用户编辑')}</p><p>${esc(h.reason)}</p><details><summary>查看修改前后</summary><h4>修改前</h4><pre>${esc(h.before)}</pre><h4>修改后</h4><pre>${esc(h.after)}</pre></details></section>`).join('');revisions.onclose=()=>trigger?.isConnected&&trigger.focus();revisions.showModal();});
    controls.querySelector('[data-decision-review]')?.addEventListener('click',e=>decisionReview.open(s.task_id,detail.decisions,e.currentTarget));
    const reviewButton=controls.querySelector('[data-brief-review]');
    if(reviewButton){reviewButton.disabled=busy||running;reviewButton.onclick=async()=>{if(busy)return;busy=true;paintControls();try{await coordinator.send({text:'请结合当前对话维护主待办的有效工作说明，保留已确认要求和未决问题，不把进展写入正文；完成后核对说明版本。',preserve_draft:true});}catch(e){if(owner()===s.id)detailError=e.message;}finally{busy=false;render();paintControls();}};}
    controls.querySelector('[data-retry]')?.addEventListener('click',()=>void refreshDetail());
    controls.querySelector('[data-auto]')?.addEventListener('click',async e=>{
      if(busy)return;const current=getSession();if(current?.id!==s.id||!detail)return;busy=true;const action=e.currentTarget.dataset.auto,key=JSON.stringify([s.id,action,detail.scene.revision]);if(!requestIds.has(key))requestIds.set(key,crypto.randomUUID());const revision=detail.scene.revision;paintControls();
      try{await coordinator.flushDraft();await api.projectWorkbenchCommand(action,{task_id:s.task_id,expected_revision:revision,request_id:requestIds.get(key),input:{}});requestIds.delete(key);await coordinator.refresh();await refreshDetail();if(mode==='tasks')await refreshTasks();render();}
      catch(failure){if(owner()===s.id)detailError=failure.message;}finally{busy=false;paintControls();}
    });
  }
  function paint(){sessions.hidden=mode!=='chat';panel.hidden=mode!=='tasks';tabs.querySelectorAll('[role=tab]').forEach(b=>{b.setAttribute('aria-selected',String(b.dataset.mode===mode));b.tabIndex=b.dataset.mode===mode?0:-1});paintTasks();paintControls();}
  function update(){const key=scope();if(key!==scopeKey){scopeKey=key;groups=[];generation++;if(mode==='tasks')void refreshTasks();}const id=JSON.stringify([owner(),getSession()?.task_id||'']);if(id!==selectedKey){if(revisions.open)revisions.close();decisionReview.close();selectedKey=id;detail=null;detailError='';void refreshDetail();}paint();}
  return {render:update,refresh(force=false){if(mode==='tasks')void refreshTasks(force);void refreshDetail();}};
}
