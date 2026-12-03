import {createDecisionReview} from './decision-review.mjs';
import { autoControl } from '../../src/workbench/auto-control.mjs';
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const labels = {pending_review:'待确认',pending:'待执行',in_progress:'任务进行中',blocked:'已阻塞',completed:'待验收',accepted:'已验收'};
export function createChatWorkSurface({api,coordinator,getSession,render}) {
  const controls=document.createElement('div');controls.id='chatAutoControls';controls.className='chat-auto-controls';document.querySelector('.chat-header-copy').append(controls);
  const revisions=document.createElement('dialog');revisions.className='chat-brief-revisions';revisions.setAttribute('aria-label','待办说明修订记录');document.body.append(revisions);
  const decisionReview=createDecisionReview({api,onSaved:()=>refreshDetail()});
  let controlsKey='',selectedKey='',detail=null,detailError='',detailGeneration=0,busy=false;
  const requestIds=new Map();
  const owner=()=>getSession()?.id||'';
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
        try{const next=await api.projectWorkbenchDetail(session.task_id,{view:'chat-controls'});if(id!==detailGeneration||owner()!==session.id)continue;detail=next;detailError='';}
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
    const notice=(control.requires_brief_review?'':control.reason) || control.notice || (['failed','interrupted','unconfirmed'].includes(request?.status)?request.reason:'');
    const disabled=busy||(!control.enabled&&!control.requires_brief_review)||(['auto.start','auto.resume'].includes(action)&&running)||(action==='auto.pause'&&detail?.scene?.pause_requested);
    const html=`<span>#${esc(s.task_id)} · ${esc(labels[detail?.task?.state]||'读取状态中')} · ${esc(control.label)}</span>${action?`<button type="button" data-auto="${action}" ${disabled?'disabled':''}>${label}</button>`:''}${notice?`<span role="status">${esc(notice)}</span>`:''}${detailError?`<span role="status">${esc(detailError)}</span><button type="button" data-retry>重试</button>`:''}`;
    const reviewHTML=(detail?.decisions?.length?`<button type="button" data-decision-review>决策复核（${detail.decisions.length}）· 待复核 ${detail.decisions.filter(r=>r.review_status!=='accepted').length} · 相关工作等待 ${detail.decisions.filter(r=>r.execution_status==='waiting').length}</button>`:'')+(detail?.scene?.content_history?.length?'<button type="button" data-brief-history>修订记录</button>':'');
    const key=s.id+html+reviewHTML;if(key===controlsKey)return;controlsKey=key;controls.innerHTML=html+reviewHTML;
    controls.querySelector('[data-brief-history]')?.addEventListener('click',()=>{const trigger=controls.querySelector('[data-brief-history]');revisions.innerHTML='<form method="dialog"><button aria-label="关闭修订记录">关闭</button></form><h3>待办说明修订记录</h3><p>本机记录；版本变化不代表工作已完成。</p>'+(detail.scene.content_history||[]).slice().reverse().map(h=>`<section><p>${esc(h.at)} · ${esc(h.source==='agent'?'Agent 整理':'用户编辑')}</p><p>${esc(h.reason)}</p><details><summary>查看修改前后</summary><h4>修改前</h4><pre>${esc(h.before)}</pre><h4>修改后</h4><pre>${esc(h.after)}</pre></details></section>`).join('');revisions.onclose=()=>trigger?.isConnected&&trigger.focus();revisions.showModal();});
    controls.querySelector('[data-decision-review]')?.addEventListener('click',e=>decisionReview.open(s.task_id,detail.decisions,e.currentTarget));
    controls.querySelector('[data-retry]')?.addEventListener('click',()=>void refreshDetail());
    controls.querySelector('[data-auto]')?.addEventListener('click',async e=>{
      if(busy)return;const current=getSession();if(current?.id!==s.id||!detail)return;busy=true;const action=e.currentTarget.dataset.auto,key=JSON.stringify([s.id,action,detail.scene.revision]);if(!requestIds.has(key))requestIds.set(key,crypto.randomUUID());const revision=detail.scene.revision;paintControls();
      try{await coordinator.flushDraft();if(control.requires_brief_review){await coordinator.send({text:`请核对最新讨论与待办说明，确认可执行目标和授权范围；如有影响执行的歧义先澄清，否则提交 review 并${action==='auto.resume'?'继续 Auto':'将当前待办交给 Auto'}。`,preserve_draft:true});await refreshDetail();return;}await api.projectWorkbenchCommand(action,{task_id:s.task_id,expected_revision:revision,request_id:requestIds.get(key),input:{}});requestIds.delete(key);await coordinator.refresh();await refreshDetail();render();}
      catch(failure){if(owner()===s.id)detailError=failure.message;}finally{busy=false;paintControls();}
    });
  }
  function update(){const id=JSON.stringify([owner(),getSession()?.task_id||'']);if(id!==selectedKey){if(revisions.open)revisions.close();decisionReview.close();selectedKey=id;detail=null;detailError='';void refreshDetail();}paintControls();}
  return {render:update,refresh(){void refreshDetail();}};
}
