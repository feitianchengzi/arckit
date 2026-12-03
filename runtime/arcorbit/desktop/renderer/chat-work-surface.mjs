import {createDecisionReview} from './decision-review.mjs';
import { autoControl } from '../../src/workbench/auto-control.mjs';
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function createChatWorkSurface({api,coordinator,getSession,getProject=()=>true,sendAuto=()=>coordinator.send({start_auto:true}),onDecisionAttention=()=>{},onDetail=()=>{},render}) {
  const controls=document.createElement('div');controls.id='chatAutoControls';controls.className='chat-auto-controls';document.getElementById('chatSendButton').before(controls);
  const decisionSlot=document.getElementById('chatAutoDecisionSlot');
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
        if(!session?.task_id){detail=null;paintControls();onDetail();continue;}
        try{const next=await api.projectWorkbenchDetail(session.task_id,{view:'chat-controls'});if(id!==detailGeneration||owner()!==session.id)continue;detail=next;detailError='';}
        catch(e){if(id!==detailGeneration||owner()!==session.id)continue;detail=null;detailError=e.message;}
        paintControls();
        onDetail();
      }
    })().finally(()=>{detailRefresh=null;if(detailRefreshPending)return refreshDetail();});
    return detailRefresh;
  }
  function paintSidebars(){
    const scoped=selectedKey===currentKey()?detail:null;
    const history=scoped?.scene?.content_history||[];
    const revisions=document.querySelector('#chatTaskInspector [data-chat-brief-history]');
    if(revisions){
      const key=JSON.stringify([selectedKey,history]);
      if(revisions.dataset.key!==key){
        const open=revisions.querySelector('details')?.open;
        revisions.dataset.key=key;
        revisions.hidden=!history.length;
        revisions.innerHTML=history.length?`<details ${open?'open':''}><summary>修订记录（${history.length}）</summary><p>本机记录</p>${history.slice().reverse().map(entry=>`<section><p>${esc(entry.at)} · ${entry.source==='agent'?'Agent 整理':'用户编辑'}</p><p>${esc(entry.reason)}</p><details><summary>查看修改前后</summary><h4>修改前</h4><pre>${esc(entry.before)}</pre><h4>修改后</h4><pre>${esc(entry.after)}</pre></details></section>`).join('')}</details>`:'';
      }
    }
    const decisions=scoped?.decisions||[];
    const attention=decisions.filter(entry=>entry.review_status==='pending'||entry.execution_status==='waiting'||entry.feedback_delivery==='recovery').length;
    onDecisionAttention(attention);
    const key=JSON.stringify([selectedKey,decisions.length,attention]);
    if(decisionSlot.dataset.key===key)return;
    decisionSlot.dataset.key=key;
    decisionSlot.innerHTML=decisions.length?`<button class="secondary-button" type="button" data-decision-review>决策复核${attention?` · ${attention} 项待处理`:''}</button>`:'';
    decisionSlot.querySelector('[data-decision-review]')?.addEventListener('click',event=>decisionReview.open(getSession()?.task_id,detail?.decisions||[],event.currentTarget));
  }
  function paintControls(){
    paintSidebars();
    const s=getSession(),taskId=s?.task_id;
    const active=detail?.executions?.[0],queued=!active&&detail?.queued;
    const running=coordinator.getState().sending||(['starting','running','waiting_approval','interrupting'].includes(s?.status)&&!active);
    const control=detail?.auto_control || autoControl({chatResume:true,task:detail?.task,executions:detail?.executions,history:detail?.history,recovery:detail?.recovery,queued,request:detail?.scene?.auto_request,discussion:running,brief:detail?.brief});
    const action=taskId ? control.action : 'auto.start';
    const handoff=action==='auto.start'||action==='auto.resume';
    const label=action==='auto.start'?'交给 Auto':control.requires_brief_review?'继续 Auto':control.action_label;
    const request=detail?.scene?.auto_request;
    const notice=(control.requires_brief_review?'':control.reason) || control.notice || (['failed','interrupted','unconfirmed'].includes(request?.status)?request.reason:'');
    const disabled=busy||!getProject()||(taskId&&!control.enabled&&!control.requires_brief_review)||(handoff&&running)||(action==='auto.pause'&&detail?.scene?.pause_requested);
    const status=busy&&handoff?'正在核对待办':taskId&&(detail?control.label:!detailError?'正在读取 Auto 状态':'');
    const html=`${status?`<span role="status">${esc(status)}</span>`:''}${action?`<button class="secondary-button" type="button" data-auto="${action}" ${disabled?'disabled':''}>${esc(label)}</button>`:''}${notice?`<span role="status">${esc(notice)}</span>`:''}${detailError?`<span role="status">${esc(detailError)}</span>${taskId?'<button class="secondary-button" type="button" data-retry>重试读取</button>':''}`:''}`;
    const key=owner()+html;if(key===controlsKey)return;controlsKey=key;controls.innerHTML=html;
    controls.querySelector('[data-retry]')?.addEventListener('click',()=>void refreshDetail());
    controls.querySelector('[data-auto]')?.addEventListener('click',async e=>{
      if(disabled||busy||owner()!==(s?.id||'')||(!handoff&&!detail))return;
      busy=true;detailError='';paintControls();
      try{
        if(handoff){
          await sendAuto();
        }else{
          const revision=detail.scene.revision,key=JSON.stringify([s.id,action,revision]);
          if(!requestIds.has(key))requestIds.set(key,crypto.randomUUID());
          await coordinator.flushDraft();
          if(owner()!==s.id)return;
          await api.projectWorkbenchCommand(action,{task_id:taskId,expected_revision:revision,request_id:requestIds.get(key),input:{}});
          requestIds.delete(key);
          await coordinator.refresh();
        }
        await refreshDetail();render();
      }
      catch(failure){if(owner()===(s?.id||''))detailError=failure.message;}finally{busy=false;paintControls();}
    });
  }
  const currentKey=()=>JSON.stringify([owner(),getSession()?.task_id||'']);
  function update(){const id=currentKey();if(id!==selectedKey){decisionReview.close();selectedKey=id;detail=null;detailError='';void refreshDetail();}paintControls();}
  return {render:update,paintSidebars,getDetail:()=>selectedKey===currentKey()?detail:null,getDetailError:()=>selectedKey===currentKey()?detailError:'',refresh(){void refreshDetail();}};
}
