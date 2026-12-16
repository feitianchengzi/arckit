// Interaction simulation only: no model requests or repository writes.
(() => {
 const baseMount=mountCenter, baseActivate=activateCenter;
 const ensure=()=>s.ai||(s.ai={threads:[{id:'chat',title:'改善导出体验',draft:s.draft||'',messages:[],refs:[],busy:false,open:true},{id:'chat-review',title:'导出模块审查',draft:'',messages:[],refs:[],busy:true}],selected:[],paired:null,context:null,target:'chat',filter:''});
 const thread=()=>ensure().threads.find(t=>t.id===s.activeCenter)||ensure().threads[0];
 const refHTML=r=>`<div class="ai-reference" title="${esc(r.path+' · '+r.scopeLabel+' · '+r.version)}">▤ ${esc(r.path.split('/').at(-1))}<small>${esc(r.scopeLabel)}</small></div>`;
 function chatHTML(t){return `<section class="ai-conversation" data-thread="${t.id}"><header class="row between"><div><h2>${esc(t.title)}</h2><small>${t.busy?'正在执行 · 新请求将排队':'Arc 研发平台 / arckit'}</small></div></header><div class="ai-messages">${!t.messages.length?`<p class="muted">${t.id==='chat'?'继续这段对话，或从 Git 引入需要讨论的变更。':'想如何处理这个工作区？可以审查改动、整理提交，也可以直接提问。'}</p>`:''}${t.messages.map(m=>`<article class="ai-message ${m.role}"><strong>${m.role==='user'?'你':'ArcOrbit · 模拟回复'}</strong><p>${esc(m.text)}</p>${(m.refs||[]).map(refHTML).join('')}${m.source?button('ai-open-source','查看引用差异',`data-key="${esc(m.source)}"`):''}</article>`).join('')}</div><div class="ai-composer"><div class="attachment-strip">${t.refs.map((r,i)=>`<span class="attachment-chip" title="${esc(r.path+' · '+r.scopeLabel+' · '+r.version)}">▤ ${esc(r.path.split('/').at(-1))}${button('ai-remove-ref','×',`data-index="${i}" data-thread="${t.id}" aria-label="移除 ${esc(r.path)}"`)}</span>`).join('')}</div><textarea id="chat-draft" data-thread="${t.id}" aria-label="对话草稿" placeholder="说明想了解或调整什么…">${esc(t.draft)}</textarea><div class="row between"><small>${t.refs.length?'已附引用；发送时固定此版本':'工作区：arckit'}</small>${button('ai-send',t.busy?'加入队列':'发送',`class="primary" data-thread="${t.id}"`)}</div>${t.queued?`<p class="warning">请求已排队，当前任务未被打断。${button('ai-run-queued','模拟当前任务完成',`data-thread="${t.id}"`)}</p>`:''}</div></section>`;}
 function openChat(t){const ai=ensure();if(!t.open)ai.threads.filter(v=>v.open&&!v.pinned).forEach(v=>v.open=false);t.open=true;s.activeCenter=t.id;}
 openCenter=function(file,scope,commit){if(!file)return;const key=[scope,commit||'',file.path].join(':');let tab=s.centerTabs.find(v=>v.key===key);if(!tab){saveCenter();s.centerTabs=s.centerTabs.filter(v=>v.pinned);tab={key,path:file.path,scope,commit,split:false,context:false,scroll:0};s.centerTabs.push(tab);}baseActivate(key);};
 activateCenter=function(key){const t=ensure().threads.find(v=>v.id===key);if(t)openChat(t);else baseActivate(key);};
 function attach(t,ref){if(!t.refs.some(v=>v.key===ref.key))t.refs.push(ref);t.source=ref.key;openChat(t);}
 function tabsHTML(){return [...ensure().threads.filter(t=>t.open).map(t=>({key:t.id,label:'Chat · '+t.title,pinned:t.pinned,chat:true})),...s.centerTabs.map(t=>({...t,label:t.path.split('/').at(-1)+' · '+(t.scope==='index'?'已暂存':t.scope==='commit'?'提交':'未暂存')}))].map(t=>`<div class="center-tab ${t.key===s.activeCenter?'selected':''}">${button('center-tab',esc(t.label),`data-key="${esc(t.key)}" role="tab" aria-selected="${t.key===s.activeCenter}"`)}${button('ai-pin',`<svg width="15" height="15" viewBox="0 0 20 20" aria-hidden="true"><path d="M6 3.5h8v13l-4-3-4 3z" fill="${t.pinned?'currentColor':'none'}" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>`,`data-key="${esc(t.key)}" aria-pressed="${!!t.pinned}" title="${t.pinned?'恢复为临时页':'保留此页'}" aria-label="${t.pinned?'恢复为临时页':'保留此页'}"`)}${button('ai-close-tab','×',`data-key="${esc(t.key)}" aria-label="关闭 ${esc(t.label)}"`)}</div>`).join('');}
 mountCenter=function(){
   const ai=ensure();baseMount();
   const center=$('.chat'), bar=$('.center-tabbar');
   bar.innerHTML=tabsHTML();
   bar.classList.add('chat-file-tabs');
   bar.querySelectorAll('.center-tab').forEach(n=>{n.classList.add('chat-file-tab');const tab=n.querySelector('[role=tab]');tab.title=tab.textContent;n.dataset.retained=String(n.querySelector('[aria-pressed]')?.getAttribute('aria-pressed')==='true');});
   bar.querySelectorAll('button').forEach(b=>b.dataset.chatFile=b.dataset.action);
   bar.querySelector('[aria-selected="true"]')?.scrollIntoView({block:'nearest',inline:'nearest'});
   if(s.activeCenter.startsWith('chat')){
     const t=thread();$('.center-content').className='center-content ai-chat-page';$('.center-content').innerHTML=chatHTML(t);
   }
   if(s.activeCenter==='empty')$('.center-content').innerHTML='<div class="empty">从左侧打开对话，或从右侧选择文件。</div>';
   center.querySelectorAll('[data-action=reference]').forEach(b=>{b.textContent='添加到 Chat';b.title='添加文件到 Chat 草稿';});
   const panel=$('.panel');
   panel.querySelector('header').innerHTML='<div class="row"><span class="muted">待办　文件</span><strong class="git-tab">Git</strong></div>'+button('refresh','↻','class="quiet" aria-label="刷新 Git 状态" title="刷新"');
   panel.querySelector('.context').innerHTML=`<div class="repo-line"><strong>arckit</strong><small>主工作区</small></div>${button('branch','⑂ '+esc(s.branch)+' ⌄','class="branch-button"')}`;
   panel.querySelector('.sync').innerHTML=`<span class="remote-count" title="基于本地远端跟踪缓存">↑ ${s.ahead}　↓ ${s.behind}</span><div class="row">${button('fetch','获取','class="quiet"')}${button('pull','拉取',s.conflict?'disabled':'class="quiet"')}${button('push',s.error?'重试推送':'推送',s.conflict||!s.ahead?'disabled':'class="quiet"')}</div>`;
   panel.querySelector('.tabs').insertAdjacentHTML('beforebegin',`<section class="git-ai-entry"><div class="row between"><strong>用 Chat 处理</strong>${button('ai-new','＋ 新对话','class="primary"')}</div></section>`);
   const rows=[...panel.querySelectorAll('[data-action=file]')];
   for(const row of rows){const wrap=document.createElement('div');wrap.className='git-file-row';row.before(wrap);wrap.append(row);wrap.insertAdjacentHTML('beforeend',`<div class="file-tools">${button('ai-add-file','↗',`data-file="${row.dataset.file}" data-scope="${row.dataset.scope}" title="添加到 Chat" aria-label="添加 ${esc(s.files[+row.dataset.file].path)} 到 Chat"`)}${button('ai-stage-row',row.dataset.scope==='index'?'−':'+',`data-file="${row.dataset.file}" data-scope="${row.dataset.scope}" title="${row.dataset.scope==='index'?'取消暂存':'暂存文件'}" ${s.stale?'disabled':''}`)}</div>`);}
   $('.sessions').innerHTML=`<h2>对话 <small>／ 待办</small></h2><p>Arc 研发平台</p>${ai.threads.map(t=>button('ai-open-chat',esc(t.title)+(t.busy?' · 执行中':''),`data-thread="${t.id}" class="file"`)).join('')}`;
 };
 function captureRef(){const ai=ensure();const tab=s.centerTabs.find(t=>t.key===s.activeCenter)||s.centerTabs.find(t=>t.key===thread().source);if(!tab)return null;const c=tab.scope==='commit'?s.history.find(c=>c.id===tab.commit):null;const f=(c?c.files:s.files).find(f=>f.path===tab.path);if(!f)return null;const candidates=c?f.hunks:f.hunks.filter(h=>tab.scope==='index'?h.staged:!h.staged);return {key:tab.key,path:f.path,branch:s.branch,scopeLabel:c?'提交 '+c.id:tab.scope==='index'?'HEAD → 暂存区':'暂存区 → 工作区',version:s.stale?'旧快照 v1':'当前快照 v2',hunks:structuredClone(ai.selected.length?candidates.filter(h=>ai.selected.includes(h.id)):candidates)};}
 function reply(t,msg){t.messages.push({role:'assistant',text:msg.refs.length?'已收到你的要求和附加文件。正式运行时，Agent 将结合工作区检查这些内容；本原型只演示对话流程，没有执行代码分析或修改仓库。':'已记录你的补充。这是交互演示，任意输入不会调用真实 AI 或修改仓库。',source:msg.source});}
 document.addEventListener('input',e=>{if(e.target.matches('#chat-draft[data-thread]')){const t=ensure().threads.find(t=>t.id===e.target.dataset.thread);t.draft=e.target.value;}});
 document.addEventListener('change',e=>{if(e.target.id==='ai-target-select')ensure().target=e.target.value;if(e.target.dataset.aiHunk){const ai=ensure(),id=e.target.dataset.aiHunk;ai.selected=e.target.checked?[...new Set([...ai.selected,id])]:ai.selected.filter(v=>v!==id);}});
 document.addEventListener('click',e=>{
   const b=e.target.closest('[data-action]');if(!b)return;const a=b.dataset.action;
   if(a==='file'||a==='history-file'||a==='history-commit')ensure().selected=[];
   if(a!=='reference'&&!a.startsWith('ai-'))return;e.preventDefault();e.stopImmediatePropagation();const ai=ensure();
   if(a==='ai-new'){
     const t={id:'chat-'+Date.now(),title:'Git 工作区 '+(ai.threads.length-1),draft:'',refs:[],messages:[],busy:false};ai.threads.push(t);openChat(t);
   }else if(a==='ai-pin'){
     const t=ai.threads.find(t=>t.id===b.dataset.key)||s.centerTabs.find(t=>t.key===b.dataset.key);t.pinned=!t.pinned;
     if(!t.pinned){if(t.id)ai.threads.filter(v=>v!==t&&v.open&&!v.pinned).forEach(v=>v.open=false);else s.centerTabs=s.centerTabs.filter(v=>v===t||v.pinned);activateCenter(t.id||t.key);}
   }else if(a==='ai-close-tab'){
     const t=ai.threads.find(t=>t.id===b.dataset.key);if(t)t.open=false;else s.centerTabs=s.centerTabs.filter(v=>v.key!==b.dataset.key);
     if(s.activeCenter===b.dataset.key)s.activeCenter=ai.threads.find(v=>v.open)?.id||s.centerTabs.at(-1)?.key||'empty';
   }else if(a==='ai-choose-target'){
     let t=ai.threads.find(t=>t.id===b.dataset.thread);if(!t){t={id:'chat-'+Date.now(),title:'Git 工作区 '+(ai.threads.length-1),draft:'',refs:[],messages:[],busy:false};ai.threads.push(t);}attach(t,ai.pendingRef);ai.pendingRef=null;closeModal();
   }else if(a==='ai-stage-row'){const f=s.files[+b.dataset.file];f.hunks.filter(h=>b.dataset.scope==='index'?h.staged:!h.staged).forEach(h=>h.staged=b.dataset.scope!=='index');
   }else if(a==='reference'||a==='ai-add-file'){
     let ref;
     if(a==='ai-add-file'){const f=s.files[+b.dataset.file],scope=b.dataset.scope;const key=[scope,'',f.path].join(':');ref={key,path:f.path,branch:s.branch,scopeLabel:scope==='index'?'HEAD → 暂存区':'暂存区 → 工作区',version:s.stale?'旧快照 v1':'当前快照 v2',hunks:structuredClone(f.hunks.filter(h=>scope==='index'?h.staged:!h.staged))};}
     else ref=captureRef();
     if(!ref||!ref.hunks.length)return toast('当前没有可添加的差异。');
     const active=ai.threads.find(t=>t.open&&t.id===s.activeCenter),opened=ai.threads.filter(t=>t.open);
     if(active)attach(active,ref);else if(opened.length===1)attach(opened[0],ref);else{ai.pendingRef=ref;modal(`<h2>添加到 Chat</h2><p class="muted">${esc(ref.path.split('/').at(-1))}</p><div class="target-menu">${opened.length?opened.map(t=>button('ai-choose-target',esc(t.title),`data-thread="${t.id}"`)).join(''):button('ai-choose-target','新建 Chat 并添加','data-thread="new"')}${button('dismiss','取消','class="quiet"')}</div>`);return;}
   }else if(a==='ai-open-chat'){openChat(ai.threads.find(t=>t.id===b.dataset.thread));
   }else if(a==='ai-remove-ref'){ai.threads.find(t=>t.id===b.dataset.thread).refs.splice(+b.dataset.index,1);
   }else if(a==='ai-open-source'){const r=ai.threads.flatMap(t=>t.messages.flatMap(m=>m.refs||[])).find(r=>r.key===b.dataset.key);if(r){const [scope,commit]=r.key.split(':');openCenter({path:r.path},scope,commit||undefined);}
   }else if(a==='ai-send'){
     const t=ai.threads.find(t=>t.id===b.dataset.thread);if(!t.draft.trim())return toast('请先输入你的问题或要求。');if(t.queued)return toast('已有待处理请求，请先完成当前示例任务。');
     const msg={role:'user',text:t.draft,refs:structuredClone(t.refs),source:t.refs[0]?.key};t.messages.push(msg);t.draft='';t.refs=[];if(t.busy)t.queued=msg;else reply(t,msg);
   }else if(a==='ai-run-queued'){const t=ai.threads.find(t=>t.id===b.dataset.thread);t.busy=false;reply(t,t.queued);t.queued=null;}
   render();
   if(['ai-new','ai-go','reference','ai-add-file'].includes(a))document.querySelector('#chat-draft')?.focus();
 },true);
 render();
})();
