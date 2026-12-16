const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const status={proposed:'已记录，尚未采用',adopted:'已采用',waiting:'相关工作等待决定',pending:'待复核',accepted:'用户已认可',changes_requested:'用户要求调整',processing:'处理中',handled:'已处理',recovery:'待恢复'};
export function decisionReviewHTML(records){
 return records.map(r=>`<section data-decision="${esc(r.id)}"><h4>${esc(r.reason)}</h4>${r.feedback_delivery==='recovery'?'<p role="status">反馈已保存，原执行当前不可用，待恢复后处理。</p><button type="button" data-resume-decision>恢复原执行处理反馈</button>':''}<p>${esc(status[r.execution_status])} · ${esc(status[r.review_status])}</p><p>推荐：${esc(r.options.find(o=>o.id===r.recommended_option)?.label)} · 实际选择：${esc(r.options.find(o=>o.id===r.selected_option)?.label||'尚未选择')}</p><p>${esc(r.rationale)}</p><details><summary>依据、影响与修正方式</summary>${[['授权依据',r.authorization_basis],['假设',r.assumptions.join('\n')],['缺失信息',r.missing_information.join('\n')],['影响与依赖',r.impact],['修正方式',r.correction],['执行结果',r.execution_result?.summary],['证据',[...r.evidence,...(r.execution_result?.evidence||[])].join('\n')]].map(([label,value])=>`<h5>${label}</h5><pre>${esc(value||'暂无')}</pre>`).join('')}</details><ul>${r.options.map(o=>`<li>${esc(o.label)}：${esc(o.description)}</li>`).join('')}</ul>${r.feedback.map(f=>`<p>反馈：${esc(f.kind==='accept'?'认可当前选择':f.kind==='change'?`改选 ${r.options.find(o=>o.id===f.option_id)?.label}`:f.text)} · ${esc(f.status==='pending'?'已保存，待处理':status[f.status])}<br>${esc(f.result?.summary||'收到反馈不代表已修正；原执行不可用时保留待恢复。')}<br>${esc((f.result?.evidence||[]).join(' · '))}</p>`).join('')}<form data-feedback><label>复核意见 <select name="kind"><option value="accept">认可当前选择</option><option value="change">改选方案</option><option value="constraint">补充约束</option></select></label><label>改选方案 <select name="option_id">${r.options.map(o=>`<option value="${esc(o.id)}">${esc(o.label)}</option>`).join('')}</select></label><label>补充说明 <textarea name="text"></textarea></label><button type="submit">保存反馈</button><p role="status" data-result></p></form></section>`).join('')||'<p>暂无决策记录。</p>';
}
export function createDecisionReview({api,onSaved=()=>{}}){
 const dialog=document.createElement('dialog');dialog.className='chat-brief-revisions';dialog.setAttribute('aria-label','Auto 决策复核');document.body.append(dialog);
 let taskId='',records=[],trigger=null,generation=0;
 const drafts=new Map();
 const draftKey=id=>JSON.stringify([taskId,id]);
 const remember=form=>{const id=form.closest('[data-decision]')?.dataset.decision;if(id)drafts.set(draftKey(id),{kind:form.elements.kind.value,option_id:form.elements.option_id.value,text:form.elements.text.value});};
 const restore=()=>dialog.querySelectorAll('[data-feedback]').forEach(form=>{const draft=drafts.get(draftKey(form.closest('[data-decision]').dataset.decision));if(draft)for(const [key,value] of Object.entries(draft))form.elements[key].value=value;});
 for(const type of ['input','change'])dialog.addEventListener(type,event=>{const form=event.target.closest('[data-feedback]');if(form)remember(form);});
 dialog.addEventListener('click',async event=>{const button=event.target.closest('[data-resume-decision]');if(!button||button.disabled)return;const current=generation,id=button.closest('[data-decision]').dataset.decision;button.disabled=true;try{await api.projectWorkbenchCommand('decision.resume',{task_id:taskId,request_id:crypto.randomUUID(),input:{decision_id:id}});if(current===generation){button.textContent='已请求恢复';await onSaved();}}catch(error){if(current===generation){button.textContent=error.message;button.disabled=false;}}});
 dialog.onclose=()=>{generation++;if(trigger?.isConnected)trigger.focus();};
 dialog.addEventListener('submit',async event=>{
  const form=event.target;if(!form.matches('[data-feedback]'))return;event.preventDefault();
  const record=records.find(r=>r.id===form.closest('[data-decision]').dataset.decision);if(!record||form.dataset.busy)return;
  remember(form);
  const kind=form.elements.kind.value,text=form.elements.text.value,option_id=kind==='change'?form.elements.option_id.value:undefined;
  const payload={decision_id:record.id,expected_revision:record.revision,input:{kind,text,...(option_id?{option_id}:{})}};
  const key=JSON.stringify(payload);if(form.dataset.requestKey!==key){form.dataset.requestKey=key;form.dataset.requestId=crypto.randomUUID();}
  const request_id=form.dataset.requestId,current=generation;form.dataset.busy='true';form.querySelector('button').disabled=true;
  try{
   const updated=await api.projectWorkbenchCommand('decision.feedback',{task_id:taskId,request_id,input:payload});
   if(current!==generation)return;
   drafts.delete(draftKey(updated.id));
   records=records.map(r=>r.id===updated.id?updated:r);
   const section=form.closest('[data-decision]');section.outerHTML=decisionReviewHTML([updated]);
   dialog.querySelectorAll('[data-decision]').forEach(el=>{if(el.dataset.decision===updated.id){el.querySelector('[data-result]').textContent='反馈已保存，等待原执行处理；执行已结束时需恢复。';el.querySelector('button[type=submit]').focus();}});await onSaved();
  }catch(error){if(current===generation)form.querySelector('[data-result]').textContent=`${error.message}。意见已保留；版本冲突时关闭并重新打开，核对最新选择后再提交。`;}
  finally{delete form.dataset.busy;form.querySelector('button').disabled=false;}
 });
 return {open(task,items,button){generation++;taskId=String(task);records=structuredClone(items);trigger=button;dialog.innerHTML='<form method="dialog"><button>关闭</button></form><h3>Auto 决策复核</h3><p>暂定选择与用户确认分开记录。反馈保存后由原执行处理；不会自动启动或恢复 Auto。</p>'+decisionReviewHTML(records);restore();dialog.showModal();},close(){if(dialog.open)dialog.close();drafts.clear();}};
}
