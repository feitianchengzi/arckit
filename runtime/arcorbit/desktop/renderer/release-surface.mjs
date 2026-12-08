import { publicationOverview, publicationPanel, choosePublicationInputs, viewPublication } from './publication-panel.mjs';
import { createConversationSurface } from './conversation-surface.mjs';
import { createConversationComposer } from './conversation-composer.mjs';
import { createChatStateCoordinator } from './chat-state-coordinator.mjs';
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const button=(action,label,extra='')=>`<button type="button" class="secondary-button" data-release="${action}" ${extra}>${esc(label)}</button>`;
const active=s=>['starting','running','stopping'].includes(s);
const labels={starting:'准备中',running:'运行中',stopping:'正在停止',stopped:'已停止',completed:'已完成',failed:'失败',interrupted:'已中断'};
let vendorPromise;
const editorTheme = () => document.documentElement.dataset.theme === 'dark' ? 'vs-dark' : 'vs';
const vendor=()=>vendorPromise ||= import('./vendor/release-vendor.js').then(value => {
 value.monaco.editor.setTheme(editorTheme());
 window.addEventListener('arcorbit:appearance', () => value.monaco.editor.setTheme(editorTheme()));
 return value;
});
export function createReleaseSurface({api,normalizeChatSnapshot,formatTime,performAction,navigateSetup=()=>{},navigateChat=()=>{},openDetails}){
 const root=document.getElementById('releaseView');
 root.innerHTML = `
  <div class="release-shell">
   <header class="release-toolbar">
    <h1>发布</h1>
    <div class="release-actions">${openDetails ? button('details','概览／Agent','id="releaseDetailsButton"') : ''}${button('activities','本机活动')}${button('refresh','刷新')}${button('terminal','终端')}</div>
   </header>
   <div id="releaseError" class="release-error hidden" role="alert"></div>
   <div class="release-body">
    <nav class="release-navigation" ${openDetails ? 'hidden' : ''} aria-labelledby="releaseProjectsTitle">
     <h2 id="releaseProjectsTitle">项目</h2>
     <div id="releaseProjects" class="release-project-list"></div>
    </nav>
    <div class="release-workspace">
     <header id="releaseContext" class="release-context"></header>
     <nav id="releaseTabs" class="release-tabs" aria-label="项目功能"></nav>
     <main id="releaseMain" class="release-main" aria-labelledby="releaseProjectTitle"></main>
     <div id="releaseResize" class="release-resize" tabindex="0" role="separator" aria-label="调整终端高度" aria-orientation="horizontal"></div>
     <section id="releaseTerminal" class="release-terminal hidden" aria-label="终端">
      <header>
       <div id="releaseTerminalTabs"></div>
       <div>${button('split','分屏')}${button('search-terminal','搜索')}${button('clear-terminal','清屏')}${button('terminal','＋','aria-label="新建终端"')}${button('hide-terminal','收起')}</div>
      </header>
      <div id="releaseTerminalPanes" class="release-terminal-panes"></div>
     </section>
    </div>
    <aside class="release-inspector" ${openDetails ? 'data-product-detail="release" hidden' : ''} aria-label="发布辅助面板">
     <nav class="release-inspector-nav" aria-label="辅助面板视图">
      ${button('overview','概览','aria-pressed="true" aria-controls="releaseOverview"')}
      ${button('agent','Agent','aria-pressed="false" aria-controls="releaseAgent" disabled')}
     </nav>
     <section id="releaseOverview" class="release-overview" aria-label="发布概览"></section>
     <section id="releaseAgent" class="release-agent hidden" aria-label="项目 Agent">
      <header><strong id="releaseAgentTitle">Agent</strong>${button('project-agent','项目会话','id="releaseProjectAgent" hidden')}</header>
      <div id="releaseChatStatus" class="release-chat-status"></div>
      <div id="releaseTranscript" class="release-transcript"></div>
      <button id="releaseJump" class="secondary-button hidden">回到最新</button>
      <div id="releaseComposer" class="release-composer">
       <textarea id="releaseChatInput" disabled placeholder="说明你希望 Agent 完成什么…"></textarea>
       <div><span id="releaseChatHint"></span><button id="releaseChatSend" class="primary-button" disabled>发送</button><button id="releaseChatStop" class="secondary-button hidden">停止</button></div>
      </div>
     </section>
    </aside>
   </div>
  </div>`;
 const el = id => document.getElementById(id);
 const cache = new Map();
 const scopeSelections = new Map();
 const terminals = new Map();
 const chats = new Map();
 const markupByPanel = new WeakMap();
 const publicationFilters = new Map();
 const drafts = new Map();
 const commitDrafts = new Map();
 const overviewButton = root.querySelector('[data-release="overview"]');
 const agentButton = root.querySelector('[data-release="agent"]');
 const inspector = root.querySelector('.release-inspector');
 let selected = '', tab = 'publish', scopeId = 'all', scopeIds = [];
 let visible = false, contextKey = '', selectionEpoch = 0, editorRequest = 0, loadingDiff = 0;
 let all = {projects:[],records:[]}, detail = null, detailError = '', snapshotLoaded = false, activitiesOpen = false;
 let terminalId = '', split = false, editor = null, diffEditor = null, currentFile = null, filesPath = '';
 let refreshTimer, chat = null, activePublication = null, chatRequest = 0, updating = false;
 let gitStaged = false, gitFile = '', gitDiff = null;

 // Preserve the active control across background updates to a list or a panel.
 function updatePanel(id, markup) {
  const panel = el(id);
  const previous = markupByPanel.get(panel);
  if (previous?.markup === markup && previous.firstChild === panel.firstChild) return;
  const activeControl = document.activeElement;
  const focus = activeControl && panel.contains(activeControl) ? activeControl : null;
  panel.innerHTML = markup;
  markupByPanel.set(panel, {markup, firstChild:panel.firstChild});
  if (!focus) return;
  const controls = [...panel.querySelectorAll('[data-release]')];
  const before = focus.dataset;
  const match = focus.id ? el(focus.id) : controls.find(control => {
   const after = control.dataset;
   return after.release === before.release && after.id === before.id &&
    after.project === before.project && after.method === before.method;
  });
  if (match) match.focus({preventScroll:true});
  else if (id === 'releaseProjects') panel.querySelector('[aria-current="true"]')?.focus({preventScroll:true});
  else if (id === 'releaseOverview') overviewButton.focus({preventScroll:true});
 }

 function error(message='',kind='error'){el('releaseError').dataset.kind=kind;el('releaseError').textContent=message;el('releaseError').classList.toggle('hidden',!message);}
 async function action(fn){try{error();return await fn();}catch(e){error(e.message);throw e;}}
 const run=fn=>performAction(()=>action(fn));
 const command=(action,input={},projectId=selected)=>api.releaseCommand(action,{expected_workspace:cache.get(projectId)?.project.path,...input,project_id:projectId});
 function saveEditor(){if(editor&&currentFile){drafts.set(currentFile.key,{...currentFile,text:editor.getValue()});}}
 function clearDiffModel(){const models=diffEditor?.getModel();diffEditor?.setModel(null);models?.original.dispose();models?.modified.dispose();}
 function disposeEditors(){saveEditor();const model=editor?.getModel();editor?.dispose();model?.dispose();editor=null;clearDiffModel();diffEditor?.dispose();diffEditor=null;currentFile=null;}

 const projectById = id => all.projects.find(project => project.id === id);
 const projectName = id => projectById(id)?.name || id;
 const scopedProjects = () => all.projects.filter(project => scopeIds.includes(project.id) && (scopeId === 'all' || project.id === scopeId));
 const isAgentOpen = () => !el('releaseAgent').classList.contains('hidden');

 async function loadDetail(id) {
  if (!id || !projectById(id)?.path) return {value:null, error:''};
  try {
   return {value:await api.releaseDetail(id), error:''};
  } catch (error) {
   return {value:null, error:error.message};
  }
 }

 async function refresh() {
  if (updating) return;
  updating = true;
  const token = selectionEpoch;
  const id = selected;
  try {
   const snapshot = await api.releaseSnapshot();
   if (token !== selectionEpoch) return;
   all = snapshot;
   snapshotLoaded = true;
   const {value,error:message} = await loadDetail(id);
   if (token !== selectionEpoch) return;
   const rebound = detail?.project.path !== value?.project.path;
   detail = value;
   detailError = message;
   if (value) cache.set(id,value);
   else cache.delete(id);
   if (rebound) {
    selectionEpoch++;
    chat = null;
    activePublication = null;
    renderChat();
   }
   renderContext();
   if (!rebound && editor && currentFile) {
    const file = currentFile;
    const disk = await command('files.read',{path:file.path,expected_workspace:file.expected_workspace},file.project).catch(()=>null);
    if (token !== selectionEpoch) return;
    if (currentFile === file && disk && disk.revision !== file.revision) {
     const title = el(tab === 'git' ? 'releaseDiffActions' : 'releaseFileActions')?.querySelector('strong');
     if (title) title.textContent = file.path + ' · 磁盘已变化，请对比后保存';
    }
   }
   if (activitiesOpen || !id || !detail || rebound || tab === 'history' || tab === 'publish') renderMain();
   else if (tab === 'tasks') {
    if (el('releaseTaskRecords')) updatePanel('releaseTaskRecords',recordsHtml((detail.records || []).slice(0,12)));
    else renderMain();
   } else if (tab === 'git' && !editor && !diffEditor && !loadingDiff) renderMain();
   renderTerminalTabs();
   if (rebound && detail && isAgentOpen()) await loadChat();
  } finally {
   updating = false;
  }
 }

 async function select(projectId) {
  const id = String(projectId || '');
  const wasInActivities = activitiesOpen;
  activitiesOpen = false;
  if (id === selected && snapshotLoaded) {
   if (wasInActivities) renderMain();
   return;
  }
  loadingDiff = 0;
  disposeEditors();
  selected = id;
  const token = ++selectionEpoch;
  detail = null;
  detailError = '';
  gitFile = '';
  gitDiff = null;
  filesPath = '';
  chat = null;
  activePublication = null;
  renderChat();
  renderMain();
  el('releaseMain').scrollTop = 0;
  if (![...terminals.values()].some(item => item.record.project_id === id)) el('releaseTerminal').classList.add('hidden');
  renderTerminalTabs();

  if (!snapshotLoaded) {
   const snapshot = await api.releaseSnapshot();
   if (token !== selectionEpoch) return;
   all = snapshot;
   snapshotLoaded = true;
   renderContext();
  }
  const {value,error:message} = await loadDetail(id);
  if (token !== selectionEpoch) return;
  detail = value;
  detailError = message;
  if (value) cache.set(id,value);
  else cache.delete(id);
  renderMain();
  if (detail && isAgentOpen()) await loadChat();
 }

 function renderContext() {
  const projects = scopedProjects();
  const allLink = scopeId === 'all' && projects.length
   ? button('back','全部项目',`aria-current="${!selected && !activitiesOpen}"`)
   : '';
  updatePanel('releaseProjects', allLink + (projects.map(project => `
   <button type="button" class="release-project-option" data-release="project" data-project="${esc(project.id)}"
    aria-current="${project.id === selected && !activitiesOpen}">
    <span title="${esc(project.name)}">${esc(project.name)}</span>
    ${project.path ? '' : '<small>未关联目录</small>'}
   </button>`).join('') || ''));

  const project = detail?.project || projectById(selected);
  const title = activitiesOpen ? '本机活动' : selected ? project?.name || '项目' : '全部项目';
  updatePanel('releaseContext', `
   <h2 id="releaseProjectTitle" title="${esc(title)}">${esc(title)}</h2>
   ${selected && !activitiesOpen ? `
    <div class="release-project-meta">
     ${detail?.repository?.branch ? `<span class="release-branch">分支 ${esc(detail.repository.branch)}</span>` : ''}
     ${project?.path ? `<code title="${esc(project.path)}">${esc(project.path)}</code>` : ''}
     ${project && !projects.some(item=>item.id === project.id) ? '<span>当前范围外</span>' : ''}
    </div>` : ''}`);

  const tabs = detail && !activitiesOpen ? [
   ['publish','项目发布'],['tasks','本地运行'],['git','Git 变更'],['files','源码'],['history','本地执行记录']
  ] : [];
  updatePanel('releaseTabs',tabs.map(([key,label])=>button(`tab:${key}`,label,`data-active="${tab === key}" aria-current="${tab === key}"`)).join(''));
  renderInspector();
 }

 function renderInspector() {
  agentButton.disabled = !detail;
  const agentOpen = isAgentOpen() && !!detail;
  el('releaseAgent').classList.toggle('is-loading-project',!detail);
  agentButton.setAttribute('aria-pressed', String(agentOpen));
  overviewButton.setAttribute('aria-pressed', String(!agentOpen));
  el('releaseOverview').classList.toggle('hidden',agentOpen);
  const markup = detail
   ? publicationOverview(detail.publications || [],formatTime)
   : `<p class="release-empty">${selected ? '工作区就绪后可查看发布状态。' : '选择项目后查看发布状态。'}</p>`;
  updatePanel('releaseOverview',markup);
 }

 function showAgent(open) {
  if (open) openDetails?.();
  el('releaseAgent').classList.toggle('hidden',!open);
  renderInspector();
 }

 function recordsHtml(records){return records.length?records.map(r=>`<article class="release-record"><div><strong>${esc(r.title)}</strong><small>${esc(projectName(r.project_id))} · ${esc(formatTime(r.created_at))} · ${esc(r.source?.commit?.slice(0,7)||'本机')}${r.source?.dirty?' · 未提交修改':''}</small></div><span class="release-state ${esc(r.status)}">${labels[r.status]||r.status}</span><div>${button('logs','日志',`data-id="${r.id}" data-project="${r.project_id}"`)}${active(r.status)?button('stop','停止',`data-id="${r.id}" data-project="${r.project_id}"`):r.kind==='task'?button('retry','重试',`data-id="${r.id}" data-project="${r.project_id}"`):''}${r.status==='failed'?button('analyze','分析失败',`data-id="${r.id}" data-project="${r.project_id}"`):''}</div></article>`).join(''):'<div class="release-empty">还没有执行记录。运行项目命令后，结果会保存在这里。</div>';}
 function renderMain(){editorRequest++;disposeEditors();const main=el('releaseMain');renderContext();
  if (activitiesOpen) {
   const accessible = new Set(all.projects.map(project => project.id));
   updatePanel('releaseMain',`
    <div class="release-section-title"><h3>全部可访问项目</h3>${button('return','返回工作台')}</div>
    ${recordsHtml(all.records.filter(record => accessible.has(record.project_id) && active(record.status)))}`);
   return;
  }
  if (!selected) {
   const ids = new Set(scopedProjects().map(project => project.id));
   if (!ids.size) {
    const message = snapshotLoaded ? '当前范围没有项目。可在顶部管理产品集。' : '正在读取项目…';
    updatePanel('releaseMain',`<p class="release-empty" role="status">${message}</p>`);
    return;
   }
   updatePanel('releaseMain',`
    <h3>最近执行</h3>
    ${recordsHtml(all.records.filter(record => ids.has(record.project_id)).slice(0,15))}`);
   return;
  }
  if (!detail) {
   const project = projectById(selected);
   const unbound = project && !project.path;
   let message = '正在读取工作区…';
   if (snapshotLoaded && !project) message = '当前账号无法访问这个项目。';
   if (unbound) message = '项目尚未关联本地工作区。';
   if (detailError) message = detailError;
   updatePanel('releaseMain',`
    <p class="release-empty" role="status">${esc(message)}</p>
    ${unbound ? button('setup','打开项目设置') : detailError ? button('refresh','重新读取') : ''}`);
   return;
  }
  if(tab==='tasks')main.innerHTML=`<div class="release-section-title"><h2>运行项目命令</h2>${button('lazygit',detail.tools?.lazygit.available?'高级 Git · Lazygit':'Lazygit · 未安装')}</div><div class="release-scripts">${Object.entries(detail.scripts).map(([name,value])=>`<button data-release="script" data-script="${esc(name)}"><strong>${esc(name)}</strong><code>${esc(value)}</code><span>运行 →</span></button>`).join('')||'<p>当前目录没有 package scripts，可以直接输入项目命令。</p>'}</div><form id="releaseCommandForm" class="release-command-form"><input id="releaseCommandInput" placeholder="输入本机命令，例如 npm run build" value="${esc(drafts.get('command:'+selected)||'')}"><button class="primary-button">运行</button></form><h2>执行与运行实例</h2><div id="releaseTaskRecords">${recordsHtml((detail.records||[]).slice(0,12))}</div>`;
  if(tab==='history')main.innerHTML=`<h2>执行记录</h2>${recordsHtml(detail.records||[])}`;
  if(tab==='publish'){
   const filter=publicationFilters.get(selected)||'';
   updatePanel('releaseMain',publicationPanel({definitions:detail.definitions,runs:detail.publications,filter,formatTime}));
   el('releasePublicationFilter').onchange=event=>{
    publicationFilters.set(selected,event.target.value);
    renderMain();
    el('releasePublicationFilter').focus();
   };
  }
  if(tab==='git')renderGit();if(tab==='files')renderFiles().catch(e=>error(e.message));
  const form=el('releaseCommandForm');if(form){el('releaseCommandInput').oninput=e=>drafts.set('command:'+selected,e.target.value);form.onsubmit=e=>{e.preventDefault();const id=selected;const cmd=el('releaseCommandInput').value;run(()=>startTask(cmd,id));};}
 }
 function renderGit(){const repo=detail.repository;const main=el('releaseMain');if(!repo){main.innerHTML=`<p>${esc(detail.gitError||'当前目录不是 Git 仓库。')}</p>${button('terminal','打开终端')}`;return;}
  main.innerHTML=`<div class="release-git-toolbar"><strong>⑂ ${esc(repo.branch||'未提交')}</strong><span>↑${repo.ahead} ↓${repo.behind}</span>${button('git:fetch','Fetch')}${button('git:pull','Pull')}${button('git:push','Push')}${button('lazygit','Lazygit')}<select id="releaseGitAction"><option value="">更多 Git 操作…</option>${['switch','branch','delete-branch','tag','delete-tag','stash','stash-pop','merge','rebase','cherry-pick','revert','reset','continue','abort'].map(x=>`<option>${x}</option>`).join('')}</select></div><small class="release-repo-root">仓库 ${esc(repo.root)}</small>${repo.conflicted.length?`<p class="release-warning">${repo.conflicted.length} 个冲突。选择文件比较和编辑，保存后暂存，再继续整合。</p>`:''}<div class="release-git-layout"><aside><div class="release-actions">${button('git-mode:work','工作区')}${button('git-mode:index','已暂存')}</div><div id="releaseFileChanges">${repo.files.filter(f=>gitStaged?f.index!==' '&&f.index!=='?':f.working_dir!==' '||f.index==='?').map(f=>`<div class="release-file-row"><button data-release="diff" data-path="${esc(f.path)}"><b>${esc(f.index+f.working_dir)}</b> ${esc(f.path)}</button>${button(gitStaged?'unstage-file':'stage-file',gitStaged?'－':'＋',`data-path="${esc(f.path)}"`)}</div>`).join('')||'<p>没有相应变更。</p>'}</div><textarea id="releaseCommitMessage" placeholder="提交说明">${esc(commitDrafts.get(selected)||'')}</textarea><div class="release-actions">${button('commit','提交暂存区')}${button('amend','Amend')}</div><details><summary>分支 · Tag · Stash · 历史</summary><p>${esc(repo.branches.join(' · '))}</p><p>${esc(repo.tags.join(' · '))}</p>${repo.stashes.map(s=>`<p>${esc(s.message)}</p>`).join('')}${repo.log.slice(0,30).map(c=>`<p><code>${esc(c.hash.slice(0,7))}</code> ${esc(c.message)}</p>`).join('')}</details></aside><section><div id="releaseDiffActions"></div><div id="releaseEditor" class="release-editor"><div class="release-empty">选择文件查看差异。</div></div><div id="releaseHunks"></div></section></div>`;
  el('releaseCommitMessage').oninput=e=>commitDrafts.set(selected,e.target.value);el('releaseGitAction').onchange=e=>{const value=e.target.value;e.target.value='';if(value)run(()=>gitAction(value));};
 }
 async function gitAction(action,input={}){const id=selected,repository=detail.repository,workspace=detail.project.path;if(['switch','branch','delete-branch','tag','delete-tag','merge','rebase','cherry-pick','revert'].includes(action)){const value=await ask('Git '+action,'分支、标签或提交引用');if(value===null)return;input.ref=value;}
  if(action==='reset'){const ref=await ask('Reset','目标提交');if(ref===null)return;const mode=await ask('Reset 模式','soft / mixed / hard','mixed');if(mode===null)return;input={ref,mode};}
  if(['continue','abort'].includes(action)){const operation=await ask('整合操作','merge / rebase / cherry-pick / revert',repository.state.some(s=>s.startsWith('rebase'))?'rebase':repository.state.includes('CHERRY_PICK_HEAD')?'cherry-pick':'merge');if(operation===null)return;input.operation=operation;}
  const result=await command('git.execute',{expected_workspace:workspace,action,input:{revision:repository.revision,...input}},id);if(result.snapshot){cache.set(id,{...cache.get(id),repository:result.snapshot});if(selected===id)detail=cache.get(id);}if(selected===id){renderMain();if(!result.ok)error(result.error);}return result;
 }
 async function showDiff(path){
  const request=++editorRequest,id=selected,token=selectionEpoch;
  gitFile=path;
  loadingDiff=request;
  try{
   const value=await command('git.diff',{path,staged:gitStaged,conflict:detail.repository.conflicted.includes(path)},id);
   if(token!==selectionEpoch||request!==editorRequest||tab!=='git')return;
   const v=await vendor();
   if(token!==selectionEpoch||request!==editorRequest)return;
   gitDiff=value;
   disposeEditors();
   const host=el('releaseEditor');
   host.innerHTML='';
   diffEditor=v.monaco.editor.createDiffEditor(host,{automaticLayout:true,readOnly:true,renderSideBySide:true,minimap:{enabled:false},fontSize:13,scrollBeyondLastLine:false});
   diffEditor.setModel({original:v.monaco.editor.createModel(gitDiff.base||'',language(path)),modified:v.monaco.editor.createModel(gitDiff.modified||'',language(path))});
   el('releaseDiffActions').innerHTML=`<strong>${esc(path)}</strong>${Object.keys(gitDiff.conflicts||{}).length?button('conflict-sides','对比双方')+button('conflict-base','基线 / 当前') : ''}${button('file-history','文件历史')}${button('edit-git-file','编辑文件')}${!gitStaged?button('discard-file','放弃工作区修改'):''}`;
   if(gitDiff.binary)host.innerHTML='<div class="release-empty">二进制或过大文件不按文本显示。可以暂存文件，或使用终端处理。</div>';
   el('releaseHunks').innerHTML=splitPatch(gitDiff.patch).map((h,i)=>`<details><summary>${esc(h.label)} ${button('patch-hunk',gitStaged?'撤销暂存此块':'暂存此块',`data-hunk="${i}"`)}</summary><pre>${esc(h.patch)}</pre></details>`).join('');
  }finally{
   if(loadingDiff===request)loadingDiff=0;
  }
 }
 async function renderFiles(){const request=++editorRequest;disposeEditors();const id=selected,token=selectionEpoch;const files=await command('files.list',{path:filesPath},id);if(token!==selectionEpoch||request!==editorRequest||tab!=='files')return;el('releaseMain').innerHTML=`<div class="release-files-toolbar"><strong>${esc(filesPath||'工作区')}</strong>${button('parent-dir','上级')}<input id="releaseSourceQuery" placeholder="搜索文件名或内容"><button data-release="search-files" class="secondary-button">搜索</button></div><div class="release-git-layout"><aside id="releaseSourceTree">${files.map(f=>button(f.directory?'directory':'file',`${f.directory?'▸':'·'} ${f.name}`,`data-path="${esc(f.path)}"`)).join('')}</aside><section><div id="releaseFileActions"></div><div id="releaseEditor" class="release-editor"><div class="release-empty">选择文件阅读或编辑。</div></div></section></div>`;}
 async function openFile(path,{repoFile=false}={}){const request=++editorRequest,id=selected,token=selectionEpoch;let relativePath=path;if(repoFile){const repo=detail.repository.root;const root=detail.project.path;if(repo!==root){if(!path.startsWith(root.slice(repo.length+1)+'/'))throw new Error('文件在当前项目目录之外，请在终端或对应项目中编辑。');relativePath=path.slice(root.length-repo.length);}}
  const value=await command('files.read',{path:relativePath},id);const v=await vendor();if(token!==selectionEpoch||request!==editorRequest)return;disposeEditors();const key=id+':'+detail.project.path+':'+relativePath;const draft=drafts.get(key);currentFile={...value,key,project:id,expected_workspace:detail.project.path};const host=el('releaseEditor');host.innerHTML='';editor=v.monaco.editor.create(host,{model:v.monaco.editor.createModel(draft?.text??value.text,language(path),v.monaco.Uri.parse('arcorbit://workspace/'+encodeURIComponent(id+':'+detail.project.path)+'/'+relativePath.split('/').map(encodeURIComponent).join('/'))),automaticLayout:true,minimap:{enabled:false},fontSize:13,scrollBeyondLastLine:false});currentFile.revision=draft?.revision||value.revision;
  const actions=el(tab==='git'?'releaseDiffActions':'releaseFileActions');actions.innerHTML=`<strong>${esc(relativePath)}</strong>${button('save-file','保存')}${button('compare-file','对比磁盘')}${button('reload-file','重新读取')}`;editor.onDidChangeModelContent(()=>{saveEditor();actions.querySelector('strong').textContent=relativePath+(editor.getValue()!==value.text?' · 未保存':'');});
 }
 async function loadChat(publication=null){
  const id=selected,token=selectionEpoch,request=++chatRequest;if(!detail)return;
  const workspace=detail.project.path;
  const key=[id,workspace,publication?.id||''].join(':');
  if(!chats.has(key)){
   const call=(action,input={})=>api.releaseChat({...input,project_id:id,action,expected_workspace:workspace,publication_id:publication?.id});
   const coordinator=createChatStateCoordinator({api:{createChat:i=>call('draft',i),selectChat:i=>call('snapshot',i),
    deleteChat:()=>Promise.reject(new Error('场景会话保留')),renameChat:()=>Promise.reject(new Error('场景使用项目名称')),
    interruptChat:i=>call('stop',i),decideChatApproval:i=>call('approval',i),sendChatMessage:i=>call('send',i),chatSnapshot:i=>call('snapshot',i)},
    normalizeSnapshot:normalizeChatSnapshot,createRequestId:()=>crypto.randomUUID()});
   await coordinator.initialize(await call('snapshot'));
   chats.set(key,coordinator);
  }
  if(token!==selectionEpoch || request!==chatRequest)return;
  activePublication=publication;
  chat=chats.get(key);
  await chat.refresh();
  if(token===selectionEpoch && request===chatRequest)renderChat();
 }
 async function openPublicationAgent(publication){
  showAgent(true);
  agentButton.focus();
  await loadChat(publication);
  fitTerminals();
 }
 const conversation=createConversationSurface({element:el('releaseTranscript'),jumpButton:el('releaseJump'),formatTime,performAction,onApproval:(message,decision)=>run(async()=>{const c=chat;await c.decideApproval(message.approval_request_id,decision);renderChat();}),onExternalLink:url=>api.openWorkExternalLink(url)});
 const composer=createConversationComposer({input:el('releaseChatInput'),sendButton:el('releaseChatSend'),stopButton:el('releaseChatStop'),hint:el('releaseChatHint'),performAction:run,onInput:value=>{chat?.setDraft(value);renderChat();},onSend:async()=>{const c=chat;try{await c.send();}finally{renderChat();}},onStop:async()=>{await chat.interruptCurrentSession();renderChat();}});
 function renderChat() {
  const state = chat?.getState();
  const session = state?.snapshot.sessions.find(item => item.id === state.owner.session_id);
  const status = session?.status;
  el('releaseAgentTitle').textContent = activePublication?.definition.name || `${detail?.project.name || '项目'} · Agent`;
  el('releaseProjectAgent').hidden = !activePublication;
  el('releaseChatStatus').textContent = state?.error || session?.error || labels[status] || status || '独立项目会话';
  conversation.render({contextId:session?.id || selected,messages:state?.snapshot.messages || [],
   emptyHtml:'<div class="release-empty">让 Agent 解释构建失败、检查源码或处理 Git。工具结果与项目详情同步。</div>'});
  el('releaseComposer').classList.toggle('publication-composer',!!activePublication);
  el('releaseComposer').classList.toggle('hidden',!!activePublication && !active(status) && status!=='waiting_approval' && status!=='interrupting');
  composer.render({draft:state?.draft || '',available:!!chat && !activePublication,
   active:['starting','running','waiting_approval','interrupting'].includes(status),sending:state?.sending,
   stopping:status==='interrupting',waiting:status==='waiting_approval'});
 }
 async function startTask(cmd,id=selected){const r=await command('task.start',{command:cmd},id);await refresh();if(selected===id)await openTerminal(r);}
 async function openTerminal(record){const v=await vendor();let item=terminals.get(record.id);if(!item){const node=document.createElement('div');node.className='release-terminal-pane';node.dataset.id=record.id;el('releaseTerminalPanes').append(node);const term=new v.Terminal({convertEol:record.kind!=='terminal',cursorBlink:true,disableStdin:record.kind!=='terminal',scrollback:5000,fontSize:13,fontFamily:'Menlo, monospace',theme:{background:getComputedStyle(node).getPropertyValue('--colors-ink-950').trim(),foreground:getComputedStyle(node).getPropertyValue('--colors-ink-200').trim()}});const fit=new v.FitAddon(),search=new v.SearchAddon();term.loadAddon(fit);term.loadAddon(search);term.loadAddon(new v.WebLinksAddon((_e,url)=>api.openWorkExternalLink(url)));term.open(node);item={record,node,term,fit,search,sequence:record.sequence||0};term.write(record.log||'');term.onData(data=>command('execution.control',{id:record.id,expected_workspace:record.workspace,action:'write',data},record.project_id).catch(e=>error(e.message)));term.onResize(({cols,rows})=>{if(record.kind==='terminal'&&active(item.record.status))command('execution.control',{id:record.id,expected_workspace:record.workspace,action:'resize',cols,rows},record.project_id).catch(()=>{});});terminals.set(record.id,item);item.pending=[];const latest=await command('execution.read',{id:record.id},record.project_id);term.reset();term.write(latest.log||'');item.sequence=latest.sequence||0;item.record=latest;for(const e of item.pending)if(e.sequence>item.sequence){term.write(e.data);item.sequence=e.sequence;}item.pending=null;}terminalId=record.id;el('releaseTerminal').classList.remove('hidden');renderTerminalTabs();setTimeout(()=>fitTerminals(),0);}
 function renderTerminalTabs(){const items=[...terminals.values()].filter(t=>t.record.project_id===selected);if(!items.some(t=>t.record.id===terminalId))terminalId=items.at(-1)?.record.id||'';el('releaseTerminalTabs').innerHTML=items.map(t=>`<span class="${t.record.id===terminalId?'is-active':''}">${button('terminal-tab',t.record.kind==='terminal'?t.record.title:t.record.title.slice(0,25),`data-id="${t.record.id}"`)}${button('terminal-close','×',`data-id="${t.record.id}" aria-label="关闭终端"`)}</span>`).join('');const shown=split?items.slice(-2):items.filter(t=>t.record.id===terminalId);for(const t of terminals.values())t.node.classList.toggle('hidden',!shown.includes(t));el('releaseTerminalPanes').classList.toggle('is-split',split);fitTerminals();}
 function fitTerminals(){for(const t of terminals.values())if(!t.node.classList.contains('hidden')&&visible&&!el('releaseTerminal').classList.contains('hidden')){try{t.fit.fit();}catch{}}}
 async function requireProject(){if(selected)return !!detail;const options=scopedProjects().filter(project=>project.path);if(!options.length){error('当前范围没有已关联工作区。');return false;}const id=await chooseProject(options);if(!id)return false;await select(id);return !!detail;}
 async function activities(){activitiesOpen=true;renderMain();await refresh();}
 async function startPublication(id,previous){
  const project=selected,workspace=detail.project.path;
  const item=detail.definitions?.find(entry=>entry.definition?.id===id);
  if(!item)throw new Error('当前工作区没有这个发布方式。');
  const inputs=await choosePublicationInputs(item,previous?.params);
  if(inputs===null||selected!==project)return;
  const needsCheck=previous?.status==='awaiting_evidence'&&['external','git-ref'].includes(previous.definition.completion.kind);
  if(needsCheck&&!await confirmDialog('确认重试','请先核对上次外部发布的实际结果。确认后可准备新的运行。'))return;
  if(selected!==project)return;
  const result=await command('publication.start',{id,revision:item.revision,inputs,retry_of:previous?.id,external_checked:needsCheck,expected_workspace:workspace},project);
  if(!result.cancelled){await refresh();if(selected===project&&result.session_id)await openPublicationAgent(result);}
 }
 async function handle(b){const name=b.dataset.release;
  if(name==='details'){openDetails?.();return;}
  if(name==='publication-chat')return navigateChat(detail.project);
  if(name==='publication-start')return startPublication(b.dataset.method);
  if(name==='publication-detail'){
   const project=selected,token=selectionEpoch;
   const result=await command('publication.read',{id:b.dataset.id},project);
   if(token!==selectionEpoch)return;
   const canRetry=!active(result.status)&&result.workspace===detail.project.path&&detail.definitions?.some(item=>item.definition?.id===result.definition.id);
   return viewPublication(result,{canRetry,onRetry:()=>run(()=>startPublication(result.definition.id,result)),onOpenAgent:()=>run(()=>openPublicationAgent(result))});
  }

  if(name==='project')return select(b.dataset.project);
  if(name==='back')return select('');
  if(name==='setup')return navigateSetup();
  if(name==='activities')return activities();
  if(name==='refresh')return refresh();
  if(name==='return'){activitiesOpen=false;return renderMain();}
  if(name.startsWith('tab:')){tab=name.slice(4);renderMain();el('releaseMain').scrollTop=0;return;}
  if(name==='overview'){showAgent(false);return;}
  if(name==='agent' || name==='project-agent'){
   if(!detail)return;
   showAgent(true);
   if(!chat || activePublication){
    if(name==='project-agent')agentButton.focus();
    await loadChat();
   }
   return;
  }
  if(['terminal','lazygit'].includes(name)){if(!await requireProject())return;const r=await command('terminal.start',{lazygit:name==='lazygit'});await openTerminal(r);return;}
  if(name==='script'){if(navigator.platform.startsWith('Win')){if(!/^[a-zA-Z0-9:._-]+$/.test(b.dataset.script))throw new Error('这个脚本名需要通过终端运行。');return startTask('npm run '+b.dataset.script);}const shellQuote=v=>"'"+v.replaceAll("'","'\\''")+"'";return startTask('npm run '+shellQuote(b.dataset.script));}
  if(['logs','stop','retry','analyze'].includes(name)){const id=b.dataset.project;const r=await command('execution.read',{id:b.dataset.id},id);if(name==='stop'){await command('execution.control',{id:r.id,action:'stop'},id);return refresh();}if(name==='retry'){if(cache.get(id)?.project.path&&cache.get(id).project.path!==r.workspace)throw new Error('原工作区绑定已变化，不能自动重试旧任务。');const fresh=await api.releaseDetail(id);if(fresh.project.path!==r.workspace)throw new Error('原工作区绑定已变化，不能自动重试旧任务。');return startTask(r.command,id);}if(selected!==id)await select(id);if(name==='logs')return openTerminal(r);if(!detail)return;showAgent(true);await loadChat();if(selected!==id || !chat)return;chat.setDraft(`请分析并修复这次执行失败。任务 ID：${r.id}\n项目：${projectName(id)}\n目录：${r.workspace}\n命令：${r.command}\n退出码：${r.exit_code}\n请通过 release_task 读取真实日志，检查源码后修改，并重新验证。`);renderChat();return;}
  if(name==='hide-terminal'){el('releaseTerminal').classList.add('hidden');return;}if(name==='split'){split=!split;renderTerminalTabs();return;}if(name==='terminal-tab'){terminalId=b.dataset.id;renderTerminalTabs();return;}
  if(name==='terminal-close'){const item=terminals.get(b.dataset.id);if(active(item.record.status)){if(!await confirmDialog('关闭终端','仍有程序运行。关闭会停止该会话。'))return;await command('execution.control',{id:item.record.id,action:'stop'},item.record.project_id);}item.term.dispose();item.node.remove();terminals.delete(item.record.id);renderTerminalTabs();return;}
  if(name==='clear-terminal'){terminals.get(terminalId)?.term.clear();return;}if(name==='search-terminal'){const q=await ask('搜索终端','搜索文本');if(q)terminals.get(terminalId)?.search.findNext(q);return;}
  if(name==='open-artifact'){const path=await ask('打开本地产物','工作区内相对路径');if(path)return command('artifact.open',{path});return;}
  if(name.startsWith('git:'))return gitAction(name.slice(4));if(name.startsWith('git-mode:')){gitStaged=name.endsWith('index');renderMain();return;}
  if(name==='diff')return showDiff(b.dataset.path);if(['stage-file','unstage-file'].includes(name))return gitAction(name==='stage-file'?'stage':'unstage',{paths:[b.dataset.path]});
  if(['commit','amend'].includes(name)){const result=await gitAction('commit',{message:commitDrafts.get(selected)||'',amend:name==='amend'});if(result?.ok){commitDrafts.set(selected,'');renderMain();}return;}
  if(name==='patch-hunk'){const h=splitPatch(gitDiff.patch)[Number(b.dataset.hunk)];return gitAction('patch',{patch:h.patch,reverse:gitStaged,revision:gitDiff.revision});}
  if(name==='conflict-sides'||name==='conflict-base'){const v=await vendor();const original=name==='conflict-sides'?gitDiff.conflicts.ours:gitDiff.conflicts.base;const modified=name==='conflict-sides'?gitDiff.conflicts.theirs:gitDiff.modified;clearDiffModel();diffEditor?.setModel({original:v.monaco.editor.createModel(original||'',language(gitFile)),modified:v.monaco.editor.createModel(modified||'',language(gitFile))});el('releaseDiffActions').querySelector('strong').textContent=gitFile+(name==='conflict-sides'?' · 左：当前分支 / 右：合入分支':' · 左：基线 / 右：工作区');return;}
  if(name==='file-history'){const id=selected,path=gitFile;const history=await command('git.history',{path},id);if(selected!==id)return;el('releaseHunks').innerHTML='<h3>文件历史</h3>'+history.map(c=>button('history-diff',c.hash.slice(0,7)+' '+c.message,`data-ref="${c.hash}" data-path="${esc(path)}"`)).join('');return;}
  if(name==='history-diff'){const value=await command('git.diff',{path:b.dataset.path,ref:b.dataset.ref});const v=await vendor();if(!diffEditor)return;clearDiffModel();diffEditor.setModel({original:v.monaco.editor.createModel(value.base||'',language(b.dataset.path)),modified:v.monaco.editor.createModel(value.modified||'',language(b.dataset.path))});el('releaseDiffActions').querySelector('strong').textContent=b.dataset.path+' · '+b.dataset.ref.slice(0,7);return;}
  if(name==='compare-file'){saveEditor();const file={...drafts.get(currentFile.key)};const value=await command('files.read',{path:file.path,expected_workspace:file.expected_workspace},file.project);const v=await vendor();if(currentFile?.key!==file.key)return;disposeEditors();const host=el('releaseEditor');host.innerHTML='';diffEditor=v.monaco.editor.createDiffEditor(host,{automaticLayout:true,readOnly:true,minimap:{enabled:false}});diffEditor.setModel({original:v.monaco.editor.createModel(value.text,language(file.path)),modified:v.monaco.editor.createModel(file.text,language(file.path))});el(tab==='git'?'releaseDiffActions':'releaseFileActions').innerHTML=`<strong>左：当前磁盘 / 右：保留草稿</strong>${button('file','返回编辑',`data-path="${esc(file.path)}"`)}`;return;}
  if(name==='discard-file')return gitAction('discard',{paths:[gitFile]});if(name==='edit-git-file')return openFile(gitFile,{repoFile:true});
  if(name==='directory'){filesPath=b.dataset.path;return renderFiles();}if(name==='parent-dir'){filesPath=filesPath.split('/').slice(0,-1).join('/');return renderFiles();}if(name==='file')return openFile(b.dataset.path);
  if(name==='search-files'){const result=await command('files.search',{query:el('releaseSourceQuery').value});el('releaseSourceTree').innerHTML=result.results.map(r=>button('file',`${r.path}:${r.line} ${r.text}`,`data-path="${esc(r.path)}"`)).join('')||'<p>没有匹配项。</p>';return;}
  if(name==='save-file'){saveEditor();const file={...drafts.get(currentFile.key)};const result=await command('files.save',file,file.project);const latest=drafts.get(file.key);if(latest?.text===file.text)drafts.delete(file.key);else if(latest)drafts.set(file.key,{...latest,revision:result.revision});if(currentFile?.key===file.key){currentFile={...currentFile,revision:result.revision};error('已保存','success');}return;}
  if(name==='reload-file'){if(!await confirmDialog('重新读取文件','放弃此编辑器内尚未保存的草稿并重新读取？'))return;const path=currentFile.path;drafts.delete(currentFile.key);editor?.getModel()?.dispose();editor?.dispose();editor=null;currentFile=null;return openFile(path);}
 }
 const handleClick=e=>{const b=e.target.closest('[data-release]');if(b)run(()=>handle(b));};
 root.addEventListener('click',e=>{if(!inspector.contains(e.target))handleClick(e);});
 inspector.addEventListener('click',handleClick);
 api.onReleaseEvent?.(event=>{if(event.type==='output'){const t=terminals.get(event.id);if(t?.pending){t.pending.push(event);return;}if(t&&event.sequence>t.sequence){t.term.write(event.data);t.sequence=event.sequence;}return;}if(event.record){const t=terminals.get(event.id);if(t)t.record=event.record;}if(event.type==='chat'){const key=[event.project_id,event.workspace,event.publication_id||''].join(':');const session=chats.get(key);if(session)session.refresh().then(()=>{if(chat===session)renderChat();}).catch(e=>error(e.message));}else if(visible){clearTimeout(refreshTimer);refreshTimer=setTimeout(()=>refresh().catch(e=>error(e.message)),200);}});
 const observer=new ResizeObserver(()=>fitTerminals());observer.observe(el('releaseTerminalPanes'));
 el('releaseResize').onpointerdown=e=>{const start=e.clientY,height=el('releaseTerminal').getBoundingClientRect().height;const move=e=>{root.style.setProperty('--release-terminal-height',Math.max(140,Math.min(600,height+start-e.clientY))+'px');fitTerminals();};const up=()=>{window.removeEventListener('pointermove',move);window.removeEventListener('pointerup',up);};window.addEventListener('pointermove',move);window.addEventListener('pointerup',up);};
 el('releaseResize').onkeydown=e=>{if(['ArrowUp','ArrowDown'].includes(e.key)){e.preventDefault();root.style.setProperty('--release-terminal-height',Math.max(140,Math.min(600,el('releaseTerminal').getBoundingClientRect().height+(e.key==='ArrowUp'?20:-20)))+'px');}};
 window.addEventListener('keydown',e=>{if(visible&&(e.ctrlKey||e.metaKey)&&e.code==='Backquote'){e.preventDefault();el('releaseTerminal').classList.toggle('hidden');fitTerminals();}if(visible&&(e.ctrlKey||e.metaKey)&&e.key==='s'&&editor){e.preventDefault();run(()=>handle({dataset:{release:'save-file'}}));}});
 const polling=setInterval(()=>{if(visible)refresh().catch(()=>{});},5000);
 return {show({active:shown,projectId,workset}){const wasVisible=visible;visible=shown;if(!shown)return;scopeId=String(projectId||'all');scopeIds=(workset?.project_ids||[]).map(String);const key=scopeId+':'+workset?.id+':'+scopeIds.join(',');if(key!==contextKey){if(contextKey)scopeSelections.set(contextKey,selected);contextKey=key;const eligible=scopeId==='all'?scopeIds:scopeIds.filter(id=>id===scopeId);const remembered=scopeSelections.get(key)||'';const next=eligible.includes(selected)?selected:eligible.includes(remembered)?remembered:scopeId==='all'?'':eligible[0]||'';if(next!==selected)run(()=>select(next));else{renderContext();run(refresh);}}else if(!wasVisible||!snapshotLoaded)run(refresh);fitTerminals();},reset(){selectionEpoch++;disposeEditors();selected='';contextKey='';scopeSelections.clear();publicationFilters.clear();cache.clear();activitiesOpen=false;snapshotLoaded=false;tab='publish';detail=null;detailError='';showAgent(false);all={projects:[],records:[]};chat=null;activePublication=null;chats.clear();drafts.clear();commitDrafts.clear();for(const t of terminals.values()){t.term.dispose();t.node.remove();}terminals.clear();conversation.render({contextId:'logout',messages:[]});},destroy(){clearInterval(polling);clearTimeout(refreshTimer);observer.disconnect();composer.destroy();}};
}
export function splitPatch(patch){const lines=patch.split('\n');const first=lines.findIndex(l=>l.startsWith('@@ '));if(first<0||lines.some(l=>l.startsWith('GIT binary patch'))||!lines.some(l=>l.startsWith('--- ')))return [];const header=lines.slice(0,first).join('\n')+'\n';const starts=lines.map((l,i)=>l.startsWith('@@ ')?i:-1).filter(i=>i>=0);return starts.map((start,i)=>({label:lines[start],patch:header+lines.slice(start,starts[i+1]??lines.length).join('\n').replace(/\n*$/,'\n')}));}
function language(path){return ({js:'javascript',mjs:'javascript',cjs:'javascript',ts:'typescript',tsx:'typescript',jsx:'javascript',json:'json',md:'markdown',css:'css',html:'html',py:'python',go:'go'})[path.split('.').pop()]||'plaintext';}
function ask(title,label,value=''){return new Promise(resolve=>{const dialog=document.createElement('dialog');dialog.className='release-dialog';dialog.innerHTML=`<form method="dialog"><h2>${esc(title)}</h2><label>${esc(label)}<input name="value" value="${esc(value)}" autofocus></label><div><button value="cancel" class="secondary-button">取消</button><button value="ok" class="primary-button">确定</button></div></form>`;document.body.append(dialog);dialog.addEventListener('close',()=>{const result=dialog.returnValue==='ok'?dialog.querySelector('input').value:null;dialog.remove();resolve(result);},{once:true});dialog.showModal();});}
function confirmDialog(title,message){return new Promise(resolve=>{const dialog=document.createElement('dialog');dialog.className='release-dialog';dialog.innerHTML=`<form method="dialog"><h2>${esc(title)}</h2><p>${esc(message)}</p><div><button value="cancel" class="secondary-button">取消</button><button value="ok" class="primary-button">继续</button></div></form>`;document.body.append(dialog);dialog.addEventListener('close',()=>{const yes=dialog.returnValue==='ok';dialog.remove();resolve(yes);},{once:true});dialog.showModal();});}
function chooseProject(projects){return new Promise(resolve=>{const dialog=document.createElement('dialog');dialog.className='release-dialog';dialog.innerHTML=`<h2>选择操作项目</h2><p>使用已有工作区</p>${projects.map(p=>button('choose',p.name,`data-id="${p.id}"`)).join('')}<form method="dialog"><button class="secondary-button">取消</button></form>`;document.body.append(dialog);let id=null;dialog.onclick=e=>{const b=e.target.closest('[data-id]');if(b){id=b.dataset.id;dialog.close();}};dialog.onclose=()=>{dialog.remove();resolve(id);};dialog.showModal();});}
