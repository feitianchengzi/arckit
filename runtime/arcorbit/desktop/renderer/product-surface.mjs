import { renderIdeaIntake } from './idea-intake-view.mjs';
import { intakeMissing } from '../../src/product-intake-state.mjs';
import { createConversationSurface } from './conversation-surface.mjs';
import { createConversationComposer } from './conversation-composer.mjs';
import { createChatStateCoordinator } from './chat-state-coordinator.mjs';
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const statuses={'':'尚未设置',exploring:'探索中',active:'推进中',paused:'暂停',archived:'归档'};
const syncLabels={local:'待共享',shared:'已共享',conflict:'共享冲突',unknown:'共享状态未核对'};
const active=s=>['starting','running','waiting_approval','interrupting'].includes(s);
const button=(action,label,extra='')=>`<button type="button" class="${extra.includes('class="primary-button"')?'primary-button':'secondary-button'}" data-product-action="${action}" ${extra.replace('class="primary-button"','')}>${label}</button>`;
const field=(label,name,value,type='text')=>`<label class="product-field"><span>${label}</span>${type==='textarea'?`<textarea data-field="${name}" rows="3">${esc(value)}</textarea>`:`<input data-field="${name}" value="${esc(value)}">`}</label>`;
const select=(label,name,value,options)=>`<label class="product-field"><span>${label}</span><select data-field="${name}">${options.map(([id,title])=>`<option value="${esc(id)}" ${String(value)===String(id)?'selected':''}>${esc(title)}</option>`).join('')}</select></label>`;
export function createProductSurface({api,normalizeChatSnapshot,formatTime,performAction,navigate,getPlatform,getScope=()=>null,isAuthenticated=()=>true,onCatalogChange=()=>{}}) {
  const el=id=>document.getElementById(id);let snapshot={ideas:[],records:[],projects:[],organizations:[],errors:[]};let current=null;let page='';let tab='overview';let error='';let loaded=false;let chat=null;let epoch=0;let eventTimer;let listPromise;let contextKey='';let catalogEpoch=0;
  const chats=new Map();const drafts=new Map();let manual=false;let confirming=false;let confirmationBinding=null;
  const deletingDrafts=new Set();
  let sidebarRequested=false;
  let newIdeaTarget={id:'',name:''};
  const onIdeaPage=()=>page==='idea'||page==='idea-add';
  function setCurrent(product) {
    if(current?.id!==product?.id)chat=null;
    current=product;manual=Boolean(product?.plan);confirming=false;confirmationBinding=null;
  }
  const draftKey=id=>`arcorbit:product-editor:${id}`;
  function draft(p) {
    if(drafts.has(p.id)){const d=drafts.get(p.id);adoptProposal(p,d);return d;}
    let value;try{value=JSON.parse(localStorage.getItem(draftKey(p.id))||'null');}catch{}
    value ||= {revision:p.record.revision,name:p.name,patch:structuredClone(p.record),plan:p.plan || {mode:p.remote_project_id?'existing':'create',project_id:p.remote_project_id,name:p.name,organization_id:p.intake_organization_id||'',repository:p.remote_project_id?'none':'existing',git_url:p.sync.url || '',github_owner:'',github_name:'',directory:p.material_path?'material':'selected',workspace_path:''},dirty:false};
    if(value.plan?.directory==='managed'){value.plan={...value.plan,directory:'selected',workspace_path:''};value.dirty=true;}
    delete value.patch.product_id;delete value.patch.schema_version;delete value.patch.revision;delete value.patch.idea;
    adoptProposal(p,value);drafts.set(p.id,value);return value;
  }
  function adoptProposal(p,d) {
    const q=p.proposal;if(!q || d.dirty || q.revision!==p.record.revision || d.revision!==p.record.revision || d.dismissed_proposal===q.id)return;
    d.patch={...d.patch,...q.patch};if(q.plan){d.plan={...d.plan,...q.plan};if(q.plan.name)d.name=q.plan.name;}
    d.proposal_id=q.id;d.reason=q.reason;d.dirty=true;manual=true;
  }
  function remember(p,d){drafts.set(p.id,d);localStorage.setItem(draftKey(p.id),JSON.stringify(d));}
  function clearDraft(id){drafts.delete(id);localStorage.removeItem(draftKey(id));}
  function clearDeletedEditors(ids) {
    if (!ids?.length) return;
    for (const id of ids) clearDraft(id);
    // Keep the deletion receipt on disk until the renderer clears its editor cache.
    void api.productCommand('acknowledgeDraftDeletion',{ids}).catch(()=>{});
  }
  const owner=()=>({id:current?.id,epoch,page});
  const isOwner=o=>o.id===current?.id && o.epoch===epoch && o.page===page;
  async function action(fn) {
    const o=owner();return performAction(async()=>{try{error='';await fn();}catch(e){if(isOwner(o)){error=e.message;renderCurrent();}throw e;}});
  }
  async function load(refresh=false) {
    if(!isAuthenticated())return;
    if(listPromise)return listPromise;
    const session=catalogEpoch;
    const pending=(async()=>{
      const next=await api.productSnapshot({refresh});
      if(!isAuthenticated()||catalogEpoch!==session||listPromise!==pending)return;
      clearDeletedEditors(next.deleted_draft_ids);
      snapshot=next;loaded=true;onCatalogChange();
    })();
    listPromise=pending;
    try{await pending;}finally{if(listPromise===pending)listPromise=null;}
  }
  async function scopeChanged(force=false,refresh=false) {
    const scope=getScope();
    if(page==='idea-add'){
      if(contextKey && scope && contextKey!==scope.key){
        epoch++;contextKey='';
        // The scope change may itself be waiting for this view to reconcile.
        void navigate('idea');
        return;
      }
      contextKey=scope?.key||'';
      return;
    }
    if(page!=='idea'&&page!=='product-detail')return;
    const key=scope?.key||'';
    if(contextKey===key&&!force)return;
    const token=++epoch;
    contextKey=key;
    const id=scope?.projectId;
    if(!refresh && current && (!scope || (id!=='all' && current.remote_project_id===id))){
      renderCurrent();
      if(page==='idea')await loadChat();
      return;
    }
    setCurrent(null);error='';renderCurrent();
    if(!id||id==='all')return;
    await load(!loaded||refresh);if(token!==epoch)return;
    let product=snapshot.records.find(p=>String(p.remote_project_id)===id);
    if(!product&&page==='product-detail'){
      product=await api.productCommand('attach',{project_id:id});
      if(token!==epoch)return;
      await load();
    }
    if(token!==epoch)return;
    const detail=product&&await api.productDetail(product.id);
    if(token!==epoch)return;
    setCurrent(detail||null);
    renderCurrent();
    if(page==='idea'&&current)await loadChat();
  }
  function projectFor(p){return snapshot.projects.find(r=>String(r.id)===p?.remote_project_id);}
  function label(p){return p.kind==='formal'?`${p.record.idea?'已录入':'产品资料'} · ${syncLabels[p.sync.status]||'待共享'}`:p.kind==='product'?'产品资料草稿 · 仅本机':'录入未完成 · 仅本机';}
  async function open(id,where='idea-add') {
    const token=++epoch;const p=await api.productDetail(id);if(token!==epoch)return;
    setCurrent(p);error='';page=where;contextKey='';await navigate(where,p.remote_project_id || undefined);
  }
  function startNew(id='',name='') {
    newIdeaTarget={id,name};
    epoch++;setCurrent(null);error='';page='idea-add';contextKey='';
    return navigate('idea-add');
  }
  async function forgetDeletedDraft(id) {
    clearDeletedEditors([id]);
    chats.delete(id);
    // Ignore an older list request that may still include the deleted draft.
    listPromise=null;
    snapshot={...snapshot,ideas:snapshot.ideas.filter(p=>p.id!==id),records:snapshot.records.filter(p=>p.id!==id)};
    if (current?.id!==id) {
      onCatalogChange();
      return;
    }
    epoch++;
    setCurrent(null);
    contextKey='';
    el('ideaEditor').replaceChildren();
    renderChat();
    onCatalogChange();
    await navigate('idea');
  }
  async function deleteLocalIdea(id) {
    const idea=snapshot.records.find(p=>p.id===id && p.can_delete_draft);
    if (!idea || deletingDrafts.has(id)) return;
    if (!window.confirm(`删除 Idea 草稿“${idea.name}”？\n本机编辑和这条 Idea 的 Agent 对话将一并删除。原始材料、开发目录及远端资源会保留。`)) return;
    deletingDrafts.add(id);
    try {
      const result=await api.productCommand('deleteDraft',{id});
      await forgetDeletedDraft(result.deleted_id);
      if (result.cleanup_pending) throw new Error('草稿已移除。专属对话清理尚未完成，重启 ArcOrbit 后会重试。');
    } finally {
      deletingDrafts.delete(id);
    }
  }
  async function loadChat() {
    if(!current || deletingDrafts.has(current.id))return;
    const id=current.id,o=owner();
    if(!chats.has(id)) {
      const call=(method,input={})=>api.productChat({id,action:method,...input});
      chats.set(id,createChatStateCoordinator({api:{createChat:i=>call('draft',i),selectChat:i=>call('snapshot',i),deleteChat:()=>Promise.reject(new Error('场景会话保留')),renameChat:()=>Promise.reject(new Error('场景使用产品名')),interruptChat:i=>call('stop',i),decideChatApproval:i=>call('approval',i),sendChatMessage:i=>call('send',i),chatSnapshot:i=>call('snapshot',i)},normalizeSnapshot:normalizeChatSnapshot,createRequestId:()=>crypto.randomUUID()}));
      await chats.get(id).initialize(await api.productChat({id,action:'snapshot'}));
    }
    if(!isOwner(o)||deletingDrafts.has(id))return;const scene=chats.get(id);await scene.refresh();if(!isOwner(o)||deletingDrafts.has(id))return;chat=scene;renderChat();
  }
  const conversation=createConversationSurface({element:el('ideaTranscript'),jumpButton:el('ideaJump'),formatTime,performAction,
    onApproval:(message,decision)=>action(async()=>{await chat.decideApproval(message.approval_request_id,decision);renderChat();}),onExternalLink:url=>action(()=>api.openWorkExternalLink(url))});
  const composer=createConversationComposer({input:el('ideaChatInput'),sendButton:el('ideaChatSend'),stopButton:el('ideaChatStop'),hint:el('ideaChatHint'),performAction:fn=>action(fn),
    onInput:value=>{chat?.setDraft(value);renderChat();},onSend:async()=>{try{const o=owner(),scene=chat;if(current&&draft(current).dirty&&!await saveReview())return;if(isOwner(o))await scene.send();}finally{renderChat();}},onStop:async()=>{await chat.interruptCurrentSession();renderChat();}});
  function renderChat() {
    const state=chat?.getState();const session=state?.snapshot.sessions.find(s=>s.id===state.owner.session_id);
    el('ideaChatStatus').textContent=session?({starting:'正在连接 Agent',running:'Agent 正在整理',waiting_approval:'等待你的审批',failed:'执行失败，可继续对话',interrupted:'已停止，可继续',completed:'本轮已结束'}[session.status]||session.status):'Agent 的建议可以在左侧修改和采纳。';
    el('ideaChatError').textContent=state?.error||session?.error||'';
    conversation.render({contextId:session?.id||current?.id||'idea',messages:state?.snapshot.messages||[],emptyHtml:'<div class="chat-empty"><strong>从你的想法开始</strong><p>选择材料后会开始整理；你可以补充目标、回答问题或修改左侧方案。</p></div>'});
    composer.render({draft:state?.draft||'',available:Boolean(chat),active:active(session?.status),sending:state?.sending,stopping:session?.status==='interrupting',waiting:session?.status==='waiting_approval'});
  }
  el('ideaChatRetry').onclick=()=>action(loadChat);
  el('ideaBack').onclick=()=>action(()=>navigate('idea'));
  el('ideaProductDetails').onclick=()=>action(()=>navigate('product-detail'));
  el('ideaProjectAttach').onclick=()=>action(async()=>{
    const id=getScope()?.projectId;
    if(!id||id==='all'||page!=='idea')return;
    const o=owner();
    const p=await api.productCommand('attach',{project_id:id});
    if(!isOwner(o)||getScope()?.projectId!==id)return;
    await load();
    if(!isOwner(o)||getScope()?.projectId!==id)return;
    setCurrent(p);renderCurrent();await loadChat();
  });
  let creatingGithub=false;
  el('ideaGithubForm').onsubmit=e=>{e.preventDefault();if(creatingGithub)return;const input=el('ideaGithubUrl');const git_url=input.value;const organization_id=newIdeaTarget.id;const o=owner();creatingGithub=true;el('ideaGithub').disabled=true;el('ideaGithubError').textContent='';return action(async()=>{try{const p=await api.productCommand('create',{git_url,organization_id});await load();if(isOwner(o)){input.value='';await open(p.id);}}catch(e){if(isOwner(o))el('ideaGithubError').textContent=e.message;throw e;}finally{creatingGithub=false;el('ideaGithub').disabled=false;}});};
  el('ideaBlank').onclick=()=>action(async()=>{const o=owner();const p=await api.productCommand('create',{organization_id:newIdeaTarget.id});await load();if(isOwner(o))await open(p.id);});
  el('ideaFolder').onclick=()=>action(async()=>{const o=owner();const p=await api.pickProductMaterial({organization_id:newIdeaTarget.id});if(p){await load();if(!isOwner(o))return;await open(p.id);if(current?.id===p.id&&onIdeaPage())await prepare(true);}});
  function header(title,subtitle){return `<header class="product-heading"><div><p class="eyebrow">PRODUCT</p><h1>${title}</h1><p>${subtitle}</p></div><div>${button('refresh','刷新')}</div></header>`;}
  function errorHtml(){return error?`<div class="product-error" role="alert">${esc(error)}</div>`:'';}
  function editor(p) {
    const d=draft(p);const stale=d.revision!==p.record.revision;const q=p.proposal;
    return `${errorHtml()}${stale?'<div class="product-error">资料已由其他操作更新，你的输入仍保留。请比较最新记录后重新整理。</div>':''}<section class="product-section"><div class="product-section-heading"><h2>产品资料</h2><small>${d.dirty?'有本机编辑草稿':`修订 ${p.record.revision}`}</small></div>${p.remote_project_id?'':field('Idea 名称','name',d.name)}${field('产品说明','description',d.patch.description,'textarea')}${select('产品状态','status',d.patch.status||'',Object.entries(statuses))}${field('目标用户','audience',d.patch.audience,'textarea')}${field('产品理念','vision',d.patch.vision,'textarea')}${field('产品原则','principles',d.patch.principles,'textarea')}<div class="product-actions">${button('save','保存资料',stale?'disabled':'')}${button('reload','采用最新资料')}</div></section>
      <section class="product-section"><h2>核心资产</h2><p>引用本地仓库内已有文档，正文由原页面和维护能力管理。</p><div class="product-assets">${d.patch.assets.map((a,i)=>`<div class="product-asset"><input data-asset="${i}" data-key="title" aria-label="资产标题" value="${esc(a.title)}"><select data-asset="${i}" data-key="kind" aria-label="资产类型">${['spec','interaction','visual','tech','material','other'].map(k=>`<option ${k===a.kind?'selected':''}>${k}</option>`).join('')}</select><input data-asset="${i}" data-key="path" aria-label="仓库相对路径" value="${esc(a.path)}">${button('open-asset','打开',`data-index="${i}"`)}${button('remove-asset','移除',`data-index="${i}"`)}</div>`).join('')}</div>${button('add-asset','添加引用')}</section>
      ${q?`<section class="product-section product-proposal"><h2>Agent 建议 · 待采纳</h2><p>${esc(q.reason)}</p><pre>${esc(JSON.stringify({patch:q.patch,plan:q.plan},null,2))}</pre>${button('accept','采纳建议',d.dirty||stale?'disabled':'')}<small>${d.dirty?'先保存或放弃当前编辑；过期建议需 Agent 重新整理。':''}</small></section>`:''}
      `;
  }
  function renderIntake() {
    const creating=page==='idea-add'&&!current;
    const ideaScope=getScope();
    const project=(getPlatform().projects||[]).find(p=>String(p.id)===ideaScope?.projectId);
    const sourceProjectId=current?.remote_project_id||project?.id;
    const sourceError=sourceProjectId && snapshot.errors.find(item=>String(item.project_id)===String(sourceProjectId));
    el('ideaStart').classList.toggle('hidden',!creating);el('ideaBody').classList.toggle('hidden',!current);
    el('ideaProjectEmpty').classList.toggle('hidden',Boolean(current)||creating);
    el('ideaBack').hidden=page!=='idea-add';
    el('ideaProductDetails').hidden=page!=='idea'||!project||current?.kind==='formal';
    el('ideaSourceIssue').textContent=current?sourceError?.message||'':'';
    el('ideaSourceIssue').hidden=!el('ideaSourceIssue').textContent;
    el('ideaProjectAttach').hidden=!project||!loaded;
    el('ideaProjectMessage').textContent=error||sourceError?.message||(project?(loaded?'还没有 Idea 资料。':'正在读取 Idea 资料…'):'请从左侧选择产品，或新建 Idea。');
    el('ideaTitle').textContent=current?.name||(creating?'新建 Idea':project?.name||'Idea');
    const creationHint='选择文件夹、输入 GitHub 仓库地址，或从空白开始。';
    el('ideaStatus').textContent=current?label(current):creating?[newIdeaTarget.name,creationHint].filter(Boolean).join(' · '):'';
    if(!current)return;
    const host=el('ideaEditor'),scroll=host.scrollTop,focus=document.activeElement;
    const focused=host.contains(focus)?{field:focus.dataset.field,asset:focus.dataset.asset,key:focus.dataset.key,start:focus.selectionStart,end:focus.selectionEnd}:null;
    const opened=[...host.querySelectorAll('details[data-disclosure][open]')].map(e=>e.dataset.disclosure);
    const d=draft(current);const state=chat?.getState();const session=state?.snapshot.sessions.find(s=>s.id===state.owner.session_id);
    const advanced=`${select('产品状态','status',d.patch.status||'',Object.entries(statuses))}${field('目标用户','audience',d.patch.audience,'textarea')}${field('产品理念','vision',d.patch.vision,'textarea')}${field('产品原则','principles',d.patch.principles,'textarea')}<div class="product-assets">${d.patch.assets.map((a,i)=>`<div class="product-asset"><input data-asset="${i}" data-key="title" aria-label="资产标题" value="${esc(a.title)}"><input data-asset="${i}" data-key="path" aria-label="仓库相对路径" value="${esc(a.path)}">${button('remove-asset','移除',`data-index="${i}"`)}</div>`).join('')}</div>${button('add-asset','添加资产引用')}`;
    host.innerHTML=renderIdeaIntake({p:current,d,snapshot,session,manual,confirming,error,field,select,button,advanced});
    for(const e of host.querySelectorAll('details[data-disclosure]'))e.open=opened.includes(e.dataset.disclosure);
    bind(host);bindEditor(host);host.scrollTop=scroll;
    if(focused){const input=[...host.querySelectorAll('[data-field],[data-asset]')].find(e=>focused.field?e.dataset.field===focused.field:e.dataset.asset===focused.asset&&e.dataset.key===focused.key);if(input){input.focus({preventScroll:true});if(typeof input.setSelectionRange==='function'&&focused.start!==null)input.setSelectionRange(focused.start,focused.end);}}
    renderChat();
  }
  function renderDetail() {
    const host=el('productDetailHost');if(!current){host.innerHTML=header('产品详情','请从左侧选择产品。');bind(host);return;}
    const p=current;const remote=projectFor(p);const platform=getPlatform();const workspace=platform.product_workspaces?.find(w=>String(w.project_id||w.id)===p.remote_project_id);
    host.innerHTML=header(esc(p.name),`${esc(statuses[p.record.status||''])} · ${esc(p.kind==='formal'?(syncLabels[p.sync.status]||'待共享'):'资料仅本机')}`)+`<nav class="product-tabs">${[['overview','总览'],['vision','理念'],['assets','核心资产'],['relations','项目关系']].map(([id,title])=>`<button class="${tab===id?'is-active':''}" data-tab="${id}" type="button">${title}</button>`).join('')}</nav>${errorHtml()}`+
    (tab==='overview'?`<section class="product-section"><h2>这个产品要做什么</h2><p>${esc(p.record.description||'尚未整理产品说明')}</p><p>${esc(p.record.vision||'可以和 Agent 一起整理理念，也可以直接编辑。')}</p><div class="product-actions">${button('collaborate','与 Agent 整理')}${button('edit','编辑资料')}</div></section><section class="product-section"><h2>继续推进产品</h2><div class="product-grid">${[['work','Work','待办管理'],['command','Automation','执行与人工介入'],['feedback','Feedback','用户反馈']].map(([key,name,desc])=>`<button class="product-card" data-go="${key}" type="button" ${!p.remote_project_id?'disabled':''}><h3>${name}</h3><p>${desc}</p><small>${workspace?'来自现有业务页面':'进入来源页面读取当前结果'}</small></button>`).join('')}</div></section>${syncPanel(p)}`:
      tab==='relations'?`<section class="product-section"><h2>项目关系</h2><dl><dt>Workshop 项目</dt><dd>${esc(remote?.name||p.remote_project_id||'尚未关联')}</dd><dt>组织</dt><dd>${esc(snapshot.organizations.find(o=>String(o.id)===String(remote?.organization_id))?.name||remote?.organization_id||'个人项目')}</dd><dt>GitHub 仓库</dt><dd>${esc(remote?.git_url||p.sync.url||'尚未关联')}</dd><dt>本地目录</dt><dd>${esc(remote?.local_project_path||p.material_path||'尚未关联')}</dd></dl><p>组织、成员和邀请结果由 Workshop 管理，仓库权限由 GitHub 管理。</p>${button('organization','管理项目与成员',p.remote_project_id?'':'disabled')}${button('collaborate','继续接入 / 整理')}</section>`:editor(p));
    host.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>{tab=b.dataset.tab;renderDetail();});
    host.querySelectorAll('[data-go]').forEach(b=>b.onclick=()=>action(()=>navigate(b.dataset.go,p.remote_project_id)));
    bind(host);bindEditor(host);
  }
  function syncPanel(p){return `<section class="product-section"><h2>产品资料共享</h2><p>${p.kind==='formal'?'正式记录保存在关联工作目录。':'当前资料只保存在本机。'} ${esc(syncLabels[p.sync.status]||'待共享')}</p><p>仅共享产品管理记录；引用的文档正文通过原仓库流程同步。</p><div class="product-actions">${button('read','读取 GitHub 资料',p.sync.url?'':'disabled')}${button('publish','审阅并共享',p.kind==='formal'&&p.sync.url?'':'disabled')}</div>${p.sync.remote?`<div class="product-conflict"><h3>本机与远端均有修改</h3><div><section><h4>本机</h4><pre>${esc(JSON.stringify(p.record,null,2))}</pre></section><section><h4>远端</h4><pre>${esc(JSON.stringify(p.sync.remote.record,null,2))}</pre></section></div>${button('remote','采用已显示的远端资料')}${button('local','保留本机并重新共享')}</div>`:''}</section>`;}
  function bindEditor(host) {
    host.querySelectorAll('[data-field],[data-asset]').forEach(input=>input.addEventListener('input',()=>{
      if(!current)return;const d=draft(current);
      if(input.dataset.asset!==undefined)d.patch.assets[Number(input.dataset.asset)][input.dataset.key]=input.value;
      else {const key=input.dataset.field;if(key.startsWith('plan.'))d.plan[key.slice(5)]=input.value;else if(key==='name'){d.name=input.value;if(d.plan.mode==='create')d.plan.name=input.value;}else d.patch[key]=key==='status'?(input.value||null):input.value;}
      if(d.plan.mode==='existing')d.plan.repository='none';else {d.plan.name=d.name;if(d.plan.repository==='none')d.plan.repository='existing';}
      d.dirty=true;confirming=false;remember(current,d);
      host.querySelectorAll('[data-product-action=approve],[data-product-action=approve-agent],[data-product-action=accept]').forEach(b=>b.disabled=true);
      if(onIdeaPage()||input.tagName==='SELECT')renderCurrent();
    }));
  }
  async function reloadCurrent() {
    if(!current)return;const o=owner(),p=await api.productDetail(o.id);if(!isOwner(o))return;
    current=p;await load();if(isOwner(o))renderCurrent();
  }
  function finishSavedDraft(id,d,sent,saved) {
    if(drafts.get(id)!==d)return;
    if(JSON.stringify(d)===sent)clearDraft(id);
    else {d.revision=saved.record.revision;d.proposal_id='';remember(saved,d);}
  }
  async function save() {
    const o=owner(),d=draft(current),sent=JSON.stringify(d);
    const saved=await api.productCommand('save',{id:o.id,revision:d.revision,patch:structuredClone(d.patch),name:d.name});
    finishSavedDraft(o.id,d,sent,saved);if(!isOwner(o))return false;current=saved;await reloadCurrent();return isOwner(o);
  }
  async function saveReview() {
    const o=owner(),d=draft(current),sent=JSON.stringify(d);
    const saved=await api.productCommand('review',{id:o.id,revision:d.revision,name:d.name,patch:structuredClone(d.patch),plan:manual||current.plan||current.proposal?structuredClone(d.plan):null,proposal_id:d.proposal_id || ''});
    finishSavedDraft(o.id,d,sent,saved);if(!isOwner(o))return false;current=saved;await reloadCurrent();return isOwner(o);
  }
  async function prepare(automatic=false) {
    const o=owner();if(!automatic && draft(current).dirty && !await saveReview())return;
    if(!isOwner(o))return;const text=current.record.description;
    try {
      await api.productChat({id:o.id,action:'prepare',automatic,text});if(!isOwner(o))return;
      await loadChat();if(!isOwner(o))return;const scene=chats.get(o.id);
      const snapshot=await api.productChat({id:o.id,action:'snapshot'});if(!isOwner(o))return;
      await scene.initialize(snapshot);if(isOwner(o))await reloadCurrent();
    } catch(e){if(isOwner(o))await reloadCurrent();throw e;}
  }
  function bind(host) {
    host.querySelectorAll('[data-product-action]').forEach(b=>b.onclick=()=>action(async()=>{
      const a=b.dataset.productAction;
      if(a==='setup')return document.getElementById('settingsButton')?.click();
      if(a==='prepare')return prepare();
      if(a==='manual'){manual=true;confirming=false;return renderCurrent();}
      if(a==='more')return open(current.id,'product-detail');
      if(a==='review-save')return saveReview();
      if(a==='environment'){const o=owner();await api.productCommand('environment',{id:o.id});if(isOwner(o))await reloadCurrent();return;}
      if(a==='workspace'){
        const o=owner(),picked=await api.pickProductWorkspace({id:o.id});if(!picked||!isOwner(o))return;
        const d=draft(current);d.plan.directory='selected';d.plan.workspace_path=picked.path;d.dirty=true;confirming=false;confirmationBinding=null;remember(current,d);return renderCurrent();
      }
      if(a==='project-workspace'){
        const d=draft(current),project=snapshot.projects.find(p=>String(p.id)===d.plan.project_id);
        if(project?.local_project_path){d.plan.directory='selected';d.plan.workspace_path=project.local_project_path;d.dirty=true;confirming=false;confirmationBinding=null;remember(current,d);renderCurrent();}return;
      }
      if(a==='owner'){const d=draft(current);d.plan.github_owner=b.dataset.owner;d.dirty=true;remember(current,d);return renderCurrent();}
      if(a==='focus-missing'){const m=intakeMissing(draft(current).plan,current,snapshot.projects)[0];host.querySelector(`[data-field="${m?.field==='plan.name'?'name':m?.field}"]`)?.focus();return;}
      if(a==='merge-proposal'){
        const d=draft(current);if(d.dirty&&!window.confirm('采用 Agent 新建议将替换这些字段的本机编辑，未涉及字段保留。继续？'))return;
        if(current.proposal.revision!==current.record.revision)throw new Error('建议已过期，请继续整理获取新建议。');
        d.dirty=false;d.revision=current.record.revision;adoptProposal(current,d);remember(current,d);return renderCurrent();
      }
      if(a==='keep-edits'){const d=draft(current);d.dismissed_proposal=current.proposal?.id;d.proposal_id='';return saveReview();}
      if(a==='rebase'){
        if(!window.confirm('保留当前手工字段并以最新修订继续。请确认你已比较当前内容；之后再保存。'))return;
        const d=draft(current);d.revision=current.record.revision;d.proposal_id='';d.dirty=true;remember(current,d);return renderCurrent();
      }
      if(a==='cancel-confirm'){confirming=false;return renderCurrent();}
      if(a==='approve-agent'&&onIdeaPage()){confirmationBinding={revision:current.record.revision,plan_digest:current.plan_digest};confirming=true;renderCurrent();host.querySelector('.idea-confirmation')?.scrollIntoView?.({block:'nearest'});return;}
      if(a==='confirm-agent'||a==='confirm-direct'){
        if(!confirmationBinding)throw new Error('请先审阅接入方案。');const o=owner(),approved=await api.productCommand('approve',{id:o.id,...confirmationBinding});if(!isOwner(o))return;confirming=false;confirmationBinding=null;
        if(a==='confirm-direct'){await api.productCommand('execute',{id:o.id,approved_digest:approved.approved_digest});clearDraft(o.id);if(isOwner(o))await reloadCurrent();return;}
        await loadChat();if(!isOwner(o))return;const scene=chat;scene.setDraft('我已核对并确认界面显示的接入方案。请读取 product_context 中的确认摘要，使用 product_execute 完成接入并核对结果；失败时保留步骤并说明恢复方法。');await scene.send();if(isOwner(o))await reloadCurrent();return;
      }
      if(a==='refresh'){const o=owner();await load(true);if(!isOwner(o))return;if(current)return reloadCurrent();return renderCurrent();}
      if(a==='detail')return open(current.id,'product-detail');
      if(a==='collaborate')return open(current.id,current.remote_project_id?'idea':'idea-add');
      if(a==='organization')return navigate('organization',current.remote_project_id);
      if(a==='edit'){tab='vision';return renderDetail();}
      if(a==='save')return save();
      if(a==='reload'){if(draft(current).dirty&&!window.confirm('放弃本机尚未保存的编辑，采用最新资料？'))return;clearDraft(current.id);return reloadCurrent();}
      if(a==='add-asset'){const d=draft(current);d.patch.assets.push({title:'',kind:'other',path:''});d.dirty=true;remember(current,d);return renderCurrent();}
      if(a==='open-asset'){const asset=draft(current).patch.assets[Number(b.dataset.index)];return api.openProductAsset({id:current.id,path:asset.path});}
      if(a==='remove-asset'){const d=draft(current);d.patch.assets.splice(Number(b.dataset.index),1);d.dirty=true;remember(current,d);return renderCurrent();}
      if(a==='accept'){const o=owner(),p=await api.productCommand('accept',{id:o.id,proposal_id:current.proposal.id});clearDraft(o.id);if(isOwner(o)){current=p;await reloadCurrent();}return;}
      if(a==='folder'||a==='copy'){if(a==='copy'&&!window.confirm('复制所选材料到新目录；原目录保留。继续选择目标父目录？'))return;const o=owner(),p=await api.pickProductMaterial({id:o.id,copy:a==='copy'});if(!isOwner(o))return;if(p){current=p;clearDraft(p.id);await reloadCurrent();if(isOwner(o))return prepare();}return reloadCurrent();}
      if(['read','publish','remote','local'].includes(a)) {
        const o=owner(),p=await api.productDetail(o.id);if(!isOwner(o))return;current=p;
        if(a!=='read'&&!window.confirm(`${a==='remote'?'采用远端资料，将替换当前已保存资料。':'仅共享当前产品管理记录到 GitHub，保留开发分支和其他文件。'}\n${JSON.stringify(a==='remote'?current.sync.remote?.record:current.record,null,2)}`))return;
        const saved=await api.productCommand('sync',{id:o.id,action:a==='read'?'read':'publish',revision:current.record.revision,digest:current.record_digest,...(['remote','local'].includes(a)?{resolution:a,remote_sha:current.sync.remote?.sha}:{})});clearDraft(o.id);if(isOwner(o)){current=saved;return reloadCurrent();}
      }
    }));
  }
  function renderCurrent(){if(onIdeaPage())renderIntake();else if(page==='product-detail')renderDetail();}
  api.onProductEvent?.(event=>{
    if (event.type==='product.draft.deleted') {
      if (!deletingDrafts.has(event.product_id)) void forgetDeletedDraft(event.product_id);
      return;
    }
    if (deletingDrafts.has(event.product_id)) return;
    if(event.product_id===current?.id && chat && event.messages && chat.applyStreamEvent(event)){renderChat();return;}
    clearTimeout(eventTimer);eventTimer=setTimeout(()=>{
      load().then(async()=>{
        if(current?.id===event.product_id && !deletingDrafts.has(event.product_id)){
          const o=owner(),before=current.kind,p=await api.productDetail(o.id);if(!isOwner(o))return;
          current=p;if(before!=='formal'&&p.kind==='formal')clearDraft(o.id);
          const scene=chats.get(o.id);if(scene)await scene.refresh();if(isOwner(o))renderCurrent();
        }else if(onIdeaPage())renderCurrent();
      }).catch(()=>{});
    },100);
  });
  return {
    reset(){
      epoch++;catalogEpoch++;contextKey='';page='';setCurrent(null);loaded=false;sidebarRequested=false;listPromise=null;
      clearTimeout(eventTimer);chats.clear();drafts.clear();
      snapshot={ideas:[],records:[],projects:[],organizations:[],errors:[]};
      for(const id of ['productDetailHost','ideaEditor','ideaTranscript'])el(id).innerHTML='';
    },
    hide(){if(page){epoch++;contextKey='';page='';setCurrent(null);}},
    async loadSidebar(){
      if(!isAuthenticated()||!api.productSnapshot||loaded||sidebarRequested)return;
      sidebarRequested=true;
      await load(true);
    },
    localIdeas:()=>({
      ideas:snapshot.records.filter(p=>!p.remote_project_id && p.kind!=='formal'),
      selectedIdea:page==='idea-add'&&!current?.remote_project_id?current?.id:undefined
    }),
    startNew:(id,name)=>action(()=>startNew(id,name)),
    openLocalIdea:id=>action(()=>open(id)),
    deleteLocalIdea:id=>action(()=>deleteLocalIdea(id)),
    async show(next){
      const changed=page!==next;
      if(changed){epoch++;contextKey='';if(!current?.remote_project_id)setCurrent(null);}
      page=next;
      if(!isAuthenticated()||!api.productSnapshot)return;
      const token=epoch;
      if(next==='idea-add'){
        await scopeChanged();
        if(token!==epoch)return;
        renderCurrent();onCatalogChange();if(current)await loadChat();
        return;
      }
      await scopeChanged(true,changed&&next==='idea');
      if(!loaded)await load(true);
      renderCurrent();onCatalogChange();
    },
    scopeChanged
  };
}
