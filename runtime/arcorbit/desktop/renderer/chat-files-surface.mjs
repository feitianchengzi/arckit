import { renderRestrictedMarkdown } from './restricted-markdown.mjs';
import { createChatPageTabs } from './chat-page-tabs.mjs';
import { createChatFilesState, fileParent, fileName, fileDirty, fileFocusFallback } from './chat-files-state.mjs';
import { createFileDialog, fileEscape as esc } from './chat-files-dialog.mjs';
import { projectFileGitStatus } from './chat-file-git-status.mjs';
const button = (action, label, path = '', extra = '') => `<button type="button" data-chat-file="${action}" data-path="${esc(path)}" ${extra}>${label}</button>`;
const bookmark = retained => `<svg width="14" height="14" viewBox="0 0 20 20" aria-hidden="true"><path d="M6 3h8v14l-4-3-4 3z" fill="${retained?'currentColor':'none'}" stroke="currentColor"/></svg>`;
const pinButton = (action, path, retained) => {
  const label = retained ? '取消钉住' : '钉住此页';
  return button(action, bookmark(retained), path, `title="${label}" aria-label="${label}" aria-pressed="${!!retained}"`);
};
const language = path => ({js:'javascript',mjs:'javascript',cjs:'javascript',ts:'typescript',tsx:'typescript',jsx:'javascript',md:'markdown',css:'css',html:'html',py:'python',go:'go'})[path.split('.').pop()] || 'plaintext';
const treeIcon = kind => kind === 'directory'
  ? '<span class="chat-file-disclosure" aria-hidden="true"><svg viewBox="0 0 16 16"><path d="m5.5 3.5 4.5 4.5-4.5 4.5"/></svg></span>'
  : `<span class="chat-file-entry-icon" aria-hidden="true">${kind === 'link' ? '↗' : '·'}</span>`;
let vendorPromise;
const vendor = () => vendorPromise ||= import('./vendor/release-vendor.js').catch(e => {vendorPromise=null;throw e;});

export function createChatFilesSurface({api, workspace, coordinator, getOwner, isVisible, getPanel, setPanel, closeList, openList, notify, setChatSuspended = () => {}, getGitState = () => null, refreshGit = async () => {}, getProjects=()=>[], selectProject=async()=>{}, getChatTitle=()=> 'Chat', newChat=async()=>{}, onChatChanged=()=>{}, canOpenChatPage}) {
  const root = document.getElementById('chatView'), sidebar = document.getElementById('chatDetailsPanel');
  const main = root.querySelector('.chat-main');
  const treeHost = document.createElement('section'); treeHost.id = 'chatFilesTree'; treeHost.className = 'chat-files-tree-host'; sidebar.append(treeHost);
  treeHost.addEventListener('change', async event => {
    if (!event.target.matches('[data-files-project]')) return;
    const id = event.target.value;
    event.target.disabled = true;
    try { await selectProject(id); } catch (error) { notify(error.message); } finally { lastTree = ''; render(); }
  });
  const chats=createChatPageTabs({scoped:workspace?.scoped,coordinator,getTitle:getChatTitle,canOpen:canOpenChatPage,changed:()=>{render();onChatChanged();}});
  const tabs = document.createElement('div'); tabs.className = 'chat-file-tabs'; tabs.setAttribute('role','tablist'); tabs.setAttribute('aria-label','工作区页面'); main.prepend(tabs);
  const pane = document.createElement('section'); pane.className = 'chat-file-pane'; pane.innerHTML = `<div class="chat-file-tools"><strong></strong>${button('save','保存')}${button('wrap','自动换行')}${button('preview','预览')}${button('open-system','用系统打开')}${button('reload','重新读取')}${button('disk','查看磁盘')}${button('copy-draft','复制草稿')}${button('reveal','在系统中显示')}${button('editor-retry','重试编辑器')}</div><p class="chat-file-status" role="status"></p><div class="chat-file-editor"></div>`; main.append(pane);
  const preview = document.createElement('article');
  preview.className = 'chat-file-preview task-markdown';
  preview.hidden = true;
  pane.append(preview);
  const tool = name => pane.querySelector(`[data-chat-file="${name}"]`);
  let wrap = false, previewTab, previewText;
  const externalHost=document.createElement('section');externalHost.className='chat-git-document';externalHost.hidden=true;pane.append(externalHost);
  externalHost.addEventListener('click',e=>{const doc=active()?.external;if(doc)void doc.onClick?.(e);});
  const menu = document.createElement('div'); menu.className = 'chat-file-menu'; menu.hidden = true; menu.role = 'menu'; document.body.append(menu);
  const dialog = createFileDialog();
  const model = createChatFilesState({api, changed: render});
  let requestedChatOwner = null;
  let editor, monacoApi, attached, editorRequest = 0, menuSession, menuPath, menuAnchor, cursor = {start:0,end:0}, lastTabs = '', lastTree = '', lastGit = null, wasVisible = false;
  const active = () => {const s=model.current();return ownerMatches(s) ? s.tabs.find(t=>t.path===s.active) : null;};
  const ownerMatches = s => Boolean(s) && model.current() === s && s.owner.project_id === getOwner().project_id;
  const assertOwner = s => {if(!ownerMatches(s))throw Error('项目已切换，旧文件操作已取消。');};
  const focusRow = path => [...treeHost.querySelectorAll('[data-file-row]')].find(n=>n.dataset.fileRow===path)?.focus();
  const hideMenu = (restore=false) => {menu.hidden=true;if(restore){if(menuAnchor?.isConnected)menuAnchor.focus();else focusRow(menuPath);}};
  const gitBadge = status => status ? `<span class="chat-file-git chat-file-git-${status.category}" title="${esc(status.meaning)}" aria-hidden="true">${status.markers ? status.markers.map(item=>`<span>${esc(item.code)}</span>`).join('') : `<span>${esc(status.label)}</span>`}</span>` : '';
  function gitView(s) {
    const state = getGitState(s.owner.project_id);
    if (!state || state.workspace !== s.workspace) return {projection:null,notice:''};
    let projection = lastGit?.workspace === s.workspace ? lastGit.projection : null, projectionError = '';
    if (state.value) {
      try { projection = projectFileGitStatus(state.value); lastGit = {workspace:s.workspace,projection}; }
      catch (error) { projectionError = error.message; }
    }
    const problem = projectionError || state.error || (state.unavailable ? 'Git 状态暂不可用。' : '');
    if (projection?.kind === 'not_repository' && !problem) return {projection,notice:'此工作区不是 Git 仓库。'};
    if (!problem && !state.stale) return {projection,notice:''};
    const message = problem || 'Git 状态可能已过期。';
    return {projection,notice:`${esc(message)}${button('git-refresh','重试 Git 状态')}`};
  }
  function treeRows(s, git, dir='', depth=1) {
    const state=s.directories.get(dir);
    if(!state)return button('load','加载目录',dir);
    return (state.error?`<p role="alert">${esc(state.error)}${button('load','重试',dir)}</p>`:'')+state.entries.map(e=>{const status=e.kind==='directory'?git?.directories.get(e.path):git?.files.get(e.path),gitLabel=status?`，${status.meaning.startsWith('Git：')?'':'Git：'}${status.meaning}`:'';return `<div class="chat-file-row" role="treeitem" tabindex="${s.selected===e.path?0:-1}" aria-level="${depth}" aria-selected="${s.selected===e.path}" ${e.kind==='directory'?`aria-expanded="${s.expanded.has(e.path)}"`:''} data-file-row="${esc(e.path)}" style="--depth:${depth}">${button('open',`${treeIcon(e.kind)}<span>${esc(e.name)}</span>${e.kind==='link'?'<small>链接</small>':''}${gitBadge(status)}`,e.path,`class="chat-file-name" tabindex="-1" aria-label="${esc(e.name+gitLabel)}"`)}${button('menu','⋯',e.path,`aria-label="${esc(e.name)} 更多操作" class="chat-file-more" tabindex="-1"`)}</div>${e.kind==='directory'&&s.expanded.has(e.path)?`<div role="group">${treeRows(s,git,e.path,depth+1)}</div>`:''}`;}).join('')+(state.loading?'<p role="status">正在读取…</p>':state.next_offset!=null?button('more',`加载更多（剩余 ${state.total-state.entries.length} 项）`,dir):!state.entries.length&&!state.error?'<p class="chat-file-empty">空文件夹</p>':'');
  }
  function render() {
    const state=model.current();
    const s=ownerMatches(state) ? state : null;
    if (requestedChatOwner) {
      const { project_id, session_id } = getOwner();
      if (requestedChatOwner.project_id !== project_id || requestedChatOwner.session_id !== session_id) {
        requestedChatOwner = null;
      } else if (s?.owner.project_id === project_id && s.owner.session_id === session_id) {
        s.active = '';
        requestedChatOwner = null;
      }
    }
    const t=active();
    if (!s) hideMenu();
    if (workspace) {
      const selected = document.querySelector('#chatSessionList .chat-session.is-active');
      selected?.classList.toggle('is-linked', !workspace.inChat() || Boolean(t));
    }
    treeHost.hidden=getPanel()!=='files';
    const git=s?gitView(s):{projection:null,notice:''}, rootGit=git.projection?.directories.get('');
    const picker=`<label class="chat-workspace-picker">项目<select data-files-project aria-label="文件项目">${getProjects().map(p=>`<option value="${esc(p.id)}" ${p.id===getOwner().project_id?'selected':''}>${esc(p.name)}</option>`).join('')}</select></label>`;
    const html=picker+(s?`<div class="chat-file-tree-tools"><strong${rootGit?` title="${esc(rootGit.meaning)}" aria-label="${esc(s.name+'，'+rootGit.meaning)}"`:''}>${esc(s.name)}</strong>${gitBadge(rootGit)}${button('menu','⋯','',`class="chat-file-root-menu" data-root-menu="true" aria-label="${esc(s.name)} 项目根目录更多操作"`)}</div>${s.error?`<p role="alert">${esc(s.error)}</p>`:''}${s.watch_error?`<p class="chat-file-stale" role="status">文件变化监听受限，正在定期核对。${esc(s.watch_error)}</p>`:''}${git.notice?`<p class="chat-file-stale" role="status">${git.notice}</p>`:''}${s.invalid?button('discard-workspace','放弃旧工作区草稿并重新打开'):''}<div class="chat-file-tree" role="tree" aria-label="项目文件">${treeRows(s,git.projection)}</div>${s.opening?.size?'<p role="status">正在打开文件…</p>':''}`:`<p role="status">${esc(model.error()||'正在读取工作区…')}</p>${button('context-retry','重试')}`);
    if(html!==lastTree){
      const scroll=treeHost.querySelector('.chat-file-tree')?.scrollTop||0, oldRows=[...treeHost.querySelectorAll('[data-file-row]')], before=oldRows.map(row=>row.dataset.fileRow);
      const focus=document.activeElement?.closest?.('[data-file-row]')?.dataset.fileRow||'';
      treeHost.innerHTML=html;lastTree=html;
      const tree=treeHost.querySelector('.chat-file-tree'), newRows=[...treeHost.querySelectorAll('[data-file-row]')], after=newRows.map(row=>row.dataset.fileRow), recovery=s?.focusRecovery;
      if(tree)tree.scrollTop=scroll;
      const focusTarget=focus&&(after.includes(focus)?focus:(recovery?.removed===focus?recovery.target:fileFocusFallback(focus,before,after)));
      if(!treeHost.querySelector('[tabindex="0"]'))(newRows.find(row=>row.dataset.fileRow===(recovery?.target||focusTarget))||newRows[0])?.setAttribute('tabindex','0');
      if(focusTarget)focusRow(focusTarget);
      if(s)s.focusRecovery=null;
    }
    const stage = workspace?.stage();
    if (!workspace || workspace.inChat()) chats.sync();
    const chatPages = chats.list().filter(p => !workspace?.scoped() || p.project === getOwner().project_id);
    const docs = workspace?.documents?.tabs(Boolean(t)) || [];
    const documentActive = docs.some(page=>page.selected);
    const documentTabs = docs.map(page=>'<span class="chat-file-tab">'+
      button('object',esc(page.label),page.path,'role="tab" title="'+esc(page.label)+'" aria-selected="'+page.selected+'"')+
      pinButton('object-retain',page.path,page.retained)+
      button('object-close','×',page.path,'aria-label="关闭 '+esc(page.label)+'"')+'</span>').join('');
    const stages = workspace?.pages() || [];
    const stageTabs = stages.map(({id,title,retained}) => '<span class="chat-file-tab">' +
      button('stage',esc(title),id,'role="tab" aria-selected="'+(!t && !documentActive && stage === id)+'"') +
      pinButton('stage-retain',id,retained)+
      button('stage-close','×',id,'aria-label="关闭 '+esc(title)+'"') + '</span>').join('');
    tabs.hidden = !documentTabs && !stageTabs && !s && !chatPages.length;
    const chatTabs = chatPages.map(p=>`<span class="chat-file-tab">${button('chat-page',esc(workspace?.label(p) || p.title),p.id,`role="tab" aria-selected="${!documentActive&&!stage&&!s?.active&&chats.current()===p.id}"`)}${pinButton('chat-retain',p.id,p.retained)}${button('chat-close','×',p.id,`aria-label="关闭 ${esc(p.title)}"`)}</span>`).join('');
    const fileTabs = s ? s.tabs.map(x=>`<span class="chat-file-tab">${button('tab',`${x.external?'Git · ':''}${esc(fileName(x.displayPath||x.path))}${s.tabs.some(y=>y!==x&&fileName(y.path)===fileName(x.path))?' · '+esc(fileParent(x.path)):''}${fileDirty(x)?' ●':''}`,x.path,`role="tab" title="${esc(x.displayPath||x.path)}" aria-selected="${s.active===x.path}"`)}${pinButton('retain',x.path,x.retained)}${button('close','×',x.path,`aria-label="关闭 ${esc(x.path)}"`)}</span>`).join('')+button('show-files','文件','','class="chat-file-drawer-toggle"') : '';
    const tabHtml = stageTabs + chatTabs + documentTabs + fileTabs;
    if(tabHtml!==lastTabs){tabs.innerHTML=tabHtml;lastTabs=tabHtml;const chosen=tabs.querySelector('[aria-selected="true"]')?.closest('.chat-file-tab');if(chosen){const r=chosen.getBoundingClientRect(),b=tabs.getBoundingClientRect();if(r.left<b.left)tabs.scrollLeft+=r.left-b.left;else if(r.right>b.right)tabs.scrollLeft+=r.right-b.right;}}
    if(t||documentActive||stage||!isVisible())setChatSuspended(true);
    pane.hidden=!t; main.classList.toggle('has-chat-file',Boolean(t));
    if(!t&&!documentActive&&!stage&&isVisible())setChatSuspended(false);
    if(editor&&attached!==t){if(attached&&!attached.model?.isDisposed())attached.view=editor.saveViewState();editor.setModel(null);attached=null;}
    const markdown = t?.text != null && /\.md$/i.test(t.path);
    const showingPreview = Boolean(markdown && t.preview);
    preview.hidden = !showingPreview;
    if (showingPreview && (previewTab !== t || previewText !== t.text)) {
      preview.innerHTML = t.text.trim() ? renderRestrictedMarkdown(t.text) : '';
      if (previewTab !== t) preview.scrollTop = 0;
      previewTab = t;
      previewText = t.text;
    } else if (!showingPreview && previewTab) {
      preview.replaceChildren();
      previewTab = previewText = null;
    }
    externalHost.hidden=!t?.external;
    for(const node of pane.querySelectorAll('.chat-file-tools,.chat-file-status'))node.hidden=Boolean(t?.external);
    if(t?.external){pane.querySelector('.chat-file-editor').hidden=true;const html=t.external.render();if(externalHost.dataset.key!==t.path||externalHost.innerHTML!==html){const scroll=externalHost.dataset.key===t.path?externalHost.scrollTop:0;externalHost.innerHTML=html;externalHost.dataset.key=t.path;externalHost.scrollTop=scroll;}return;}
    if(t){pane.querySelector('strong').textContent=t.path;pane.querySelector('.chat-file-status').textContent=t.error||(t.unsupported?(t.unsupported+(t.target?' 目标：'+t.target:'')):'')||(t.saving?'正在保存…':fileDirty(t)?'未保存':'已保存');
      tool('wrap').hidden = t.text == null || showingPreview;
      tool('wrap').setAttribute('aria-pressed', String(wrap));
      tool('preview').hidden = !markdown;
      tool('preview').textContent = showingPreview ? '返回编辑' : '预览';
      tool('open-system').hidden = !(t.kind === 'file' && t.unsupported && t.text == null);
      tool('open-system').disabled = s.invalid;
      pane.querySelector('[data-chat-file="save"]').disabled=t.text==null||Boolean(t.saving)||s.invalid;
      pane.querySelector('[data-chat-file="reload"]').disabled=Boolean(t.saving)||s.invalid;
      pane.querySelector('[data-chat-file="editor-retry"]').hidden=!t.editorFailed;
      pane.querySelector('[data-chat-file="copy-draft"]').disabled=t.text==null;
      if(t.model&&monacoApi&&t.model.getLanguageId()!==language(t.path))monacoApi.editor.setModelLanguage(t.model,language(t.path));
      const host=pane.querySelector('.chat-file-editor');host.hidden=t.text==null||showingPreview;
      if(t.text!=null&&!t.editorLoading&&!t.editorFailed&&attached!==t)void attach(s,t);
    }
  }
  async function attach(s,t) {
    const token=++editorRequest;t.editorLoading=true;
    try {
      const {monaco}=await vendor();
      monacoApi=monaco;
      if(token!==editorRequest||active()!==t||model.current()!==s)return;
      const theme=()=>monaco.editor.setTheme(document.documentElement.dataset.theme==='dark'?'vs-dark':'vs'); theme();
      if(!editor){editor=monaco.editor.create(pane.querySelector('.chat-file-editor'),{model:null,automaticLayout:true,wordWrap:wrap?'on':'off',minimap:{enabled:false},fontSize:13,scrollBeyondLastLine:false});window.addEventListener('arcorbit:appearance',theme);editor.addCommand(monaco.KeyMod.CtrlCmd|monaco.KeyCode.KeyS,()=>void run('save'));}
      if(!t.model){t.model=monaco.editor.createModel(t.text,language(t.path),monaco.Uri.parse(`arcorbit-chat://workspace/${s.workspace}/${encodeURIComponent(t.id)}/${t.path.split('/').map(encodeURIComponent).join('/')}`));t.subscription=t.model.onDidChangeContent(()=>{t.text=t.model.getValue();model.changed();});}
      editor.setModel(t.model);attached=t;if(t.view)editor.restoreViewState(t.view);editor.layout();
    }catch(e){t.editorFailed=true;t.error='编辑器加载失败：'+e.message;}
    finally{
      t.editorLoading=false;
      // A stale request may have prevented the active tab from starting another
      // attachment while its loading flag was set. Reconcile the current tab,
      // including when the old tab was closed or its workspace changed.
      render();
    }
  }
  async function confirmDirty(s,targets,title,proceed) {
    if(!targets.some(fileDirty)){await proceed();return true;}
    return dialog.show({title,body:`<p>${targets.filter(fileDirty).map(t=>esc(t.path)).join('<br>')}</p><p>这些文件有未保存修改。</p>`,actions:[{label:'保存并继续',run:async()=>{for(const t of targets.filter(fileDirty))await model.save(s,t);if(targets.some(fileDirty))throw Error('保存期间有新输入，请再次保存。');await proceed();}},{label:'放弃修改',run:proceed}]});
  }
  async function action(name,path='',s=model.current()) {
    if(name==='context-retry'){return model.select(getOwner(),true);}
    if(name==='show-files'){setPanel('files');openList();return;}
    if(name==='object-retain')return workspace.documents.retain(path);
    if(name==='object'||name==='object-close')return workspace.documents.choose(path,name==='object-close');
    if(name==='stage')return workspace.open(path);
    if(name==='stage-retain')return workspace.retain(path);
    if(name==='stage-close')return workspace.close(path,Boolean(active()));
    if(name==='chat-page'){
      const project = getOwner().project_id;
      await chats.select(path);
      if(workspace && ((workspace.scoped() && project !== getOwner().project_id) || chats.current() !== path))return;
      showChat({followOwner:true});
      workspace?.activateChat();
      return;
    }
    if(name==='chat-close'){
      const wasActive=chats.current()===path && !active() && !workspace?.stage();
      await chats.close(path);
      if(workspace?.inChat() && !chats.current())return workspace.fallback(Boolean(active()));
      if(wasActive)showChat({followOwner:true});
      return;
    }
    if(name==='chat-retain'){
      const wasRetained=chats.list().some(page=>page.id===path && page.retained);
      await chats.retain(path);
      if(wasRetained)showChat({followOwner:true});
      return;
    }
    if(!s)return;assertOwner(s);
    if(name==='git-refresh'){return refreshGit(s.owner.project_id);}
    const t=s.tabs.find(t=>t.path===(path||s.active)), entry=[...s.directories.values()].flatMap(d=>d.entries).find(e=>e.path===(path||s.selected));
    if(name==='chat'){s.active='';render();document.getElementById('chatInput').focus();return;}
    if(name==='tab'){s.openIntent=path;s.active=path;render();if(!t.external)await model.check(s,t);return;}
    if(name==='retain'){
      if(t.retained){ model.replacePreview(s,t); s.active=t.path; }
      t.retained=!t.retained;
      render();
      return;
    }
    if(name==='open'){
      s.selected=path;
      if(entry?.kind==='directory'){await model.setExpanded(s,path,!s.expanded.has(path));render();focusRow(path);return;}
      const tab=await model.openFile(s,path);if(tab&&ownerMatches(s)&&s.active===path){closeList();render();editor?.focus();}return;
    }
    if(name==='refresh'){await model.select(getOwner(),true);if(model.current()===s&&!s.invalid)await model.refresh(s);return;}
    if(name==='load'||name==='more')return model.list(s,path,name==='more');
    if (name === 'wrap') {
      wrap = !wrap;
      editor?.updateOptions({wordWrap: wrap ? 'on' : 'off'});
      render();
      return;
    }
    if (name === 'preview') {
      t.preview = !t.preview;
      render();
      if (!t.preview && attached === t) { editor.layout(); editor.focus(); }
      return;
    }
    if (name === 'open-system') return model.command(s, name, {path:t.path});
    if(name==='save')return t?.external?undefined:model.save(s,t);
    if(name==='editor-retry'){if(t){t.error='';t.editorFailed=false;await attach(s,t);render();}return;}
    if(name==='close'){if(t.saving)await t.saving;return confirmDirty(s,[t],'关闭文件？',async()=>{assertOwner(s);model.close(s,t);});}
    if(name==='reload')return dialog.show({title:'重新读取文件？',body:'<p>放弃当前草稿并加载磁盘内容。</p>',actions:[{label:'放弃并重新读取',run:async()=>{assertOwner(s);await model.reload(s,t);}}]});
    if(name==='disk'){const disk=await model.command(s,'read',{path:t.path});assertOwner(s);return dialog.show({title:'当前磁盘内容',body:`<pre>${esc(disk.text??disk.unsupported)}</pre>`,actions:[{label:'返回编辑',run:async()=>{}}]});}
    if(name==='copy-draft'){await navigator.clipboard.writeText(t.text||'');notify('草稿已复制。');return;}
    if(name==='reveal-root')return model.command(s,'reveal',{path:''});
    if(name==='reveal')return model.command(s,'reveal',{path:path||t?.path||s.selected});
    if(name==='copy-path'||name==='reference'){
      const value=path+(entry?.kind==='directory'?'/':'');
      if(name==='copy-path'){await navigator.clipboard.writeText(value);notify('相对路径已复制。');return;}
      if(workspace)await workspace.ensureChat(s.owner.project_id);
      assertOwner(s);
      const context=await api.chatFiles('context',getOwner());assertOwner(s);if(context.workspace!==s.workspace)throw Error('工作区已变化，引用已取消。');
      const text=coordinator.getState().draft||'',start=Math.min(cursor.start,text.length),end=Math.min(cursor.end,text.length),before=text.slice(0,start),after=text.slice(end);
      const insert=(before&&!/\s$/.test(before)?' ':'')+value+(after&&!/^\s/.test(after)?' ':'');coordinator.setDraft(before+insert+after);await coordinator.flushDraft();
      s.active='';closeList();render();const input=document.getElementById('chatInput');input.value=coordinator.getState().draft;input.focus();input.setSelectionRange((before+insert).length,(before+insert).length);return;
    }
    if(name==='new-file'||name==='new-directory'||name==='new-file-root'||name==='new-directory-root'||name==='rename'){
      const rootCreate=name.endsWith('-root'),createAction=rootCreate?name.slice(0,-5):name;
      const target=rootCreate?'':path||s.selected,dir=rootCreate?'':entry?.kind==='directory'?target:fileParent(target);
      return dialog.show({title:name==='rename'?'重命名':createAction==='new-file'?'新建文件':'新建文件夹',body:`<p>${esc(name==='rename'?target:dir||'工作区根目录')}</p><label>名称<input name="name" required value="${esc(name==='rename'?fileName(target):'')}"></label>`,actions:[{label:'确定',run:async data=>{assertOwner(s);if(name==='rename')await model.rename(s,target,data.get('name'));else{const result=await model.command(s,createAction==='new-file'?'create-file':'create-directory',{path:dir,name:data.get('name')});await model.setExpanded(s,dir,true);s.selected=result.path;await model.reconcile(s,dir);if(createAction==='new-file')await model.openFile(s,result.path);}render();}}]});
    }
    if(name==='trash'){
      const targets=model.affected(s,path),dirty=targets.some(fileDirty);
      return dialog.show({title:'移入系统废纸篓？',body:`<p>${esc(path)}${entry?.kind==='directory'?' 及其中全部内容':''}</p>${dirty?'<p>包含未保存文件。</p>':''}`,actions:[{label:dirty?'保存并删除':'确认删除',run:async()=>{assertOwner(s);for(const t of targets.filter(fileDirty))await model.save(s,t);if(targets.some(fileDirty))throw Error('有新输入，请再次保存。');await model.trash(s,path);}},...(dirty?[{label:'放弃修改并删除',run:async()=>{assertOwner(s);await model.trash(s,path);}}]:[])]});
    }
    if(name==='discard-workspace')return dialog.show({title:'放弃旧工作区草稿？',body:'<p>放弃后将读取新的工作区。需要保留的内容请先复制。</p>',actions:[{label:'放弃并重新打开',run:async()=>{model.discardSession(s);await model.select(getOwner(),true);}}]});
  }
  async function run(name,path,s){const current=s||model.current();if(current&&!current.invalid)current.error='';try{await action(name,path,s);}catch(e){const message=e.message.replace(/^Error invoking remote method '[^']+': Error: /,'');notify(message);if(current){current.error=message;render();}}}
  function showMenu(path,anchor,rootMenu=false){menuSession=model.current();menuPath=path;menuAnchor=anchor;const actions=rootMenu?[['refresh','刷新'],['new-file-root','新建文件'],['new-directory-root','新建文件夹'],['reveal-root','在系统中显示']]:[['open','打开 / 展开'],['new-file','新建文件'],['new-directory','新建文件夹'],['rename','重命名'],['trash','删除到废纸篓'],['copy-path','复制相对路径'],['reference','添加相对路径引用到 Chat'],['reveal','在系统中显示']];menu.innerHTML=actions.map(([a,l])=>button(a,l,path,'role="menuitem"')).join('');menu.hidden=false;const r=anchor.getBoundingClientRect();menu.style.left=Math.max(8,Math.min(r.left,innerWidth-menu.offsetWidth-8))+'px';menu.style.top=Math.max(8,Math.min(r.bottom,innerHeight-menu.offsetHeight-8))+'px';menu.querySelector('button').focus();}
  document.addEventListener('click',e=>{const b=e.target.closest('[data-chat-file]');if(!b){hideMenu();return;}const s=menu.contains(b)?menuSession:model.current();if(b.dataset.chatFile==='menu'){showMenu(b.dataset.path,b,b.dataset.rootMenu==='true');return;}hideMenu();void run(b.dataset.chatFile,b.dataset.path,s);});
  treeHost.addEventListener('contextmenu',e=>{const row=e.target.closest('[data-file-row]');if(row){e.preventDefault();showMenu(row.dataset.fileRow,row);}});
  for(const event of ['select','keyup','click','input'])document.getElementById('chatInput').addEventListener(event,e=>{cursor={start:e.target.selectionStart,end:e.target.selectionEnd};});
  document.addEventListener('keydown',e=>{
    if(dialog.isOpen())return;
    if(!menu.hidden){if(e.key==='Escape'){e.preventDefault();hideMenu(true);}if(['ArrowDown','ArrowUp'].includes(e.key)){e.preventDefault();const items=[...menu.querySelectorAll('button')],i=items.indexOf(document.activeElement);items[(i+(e.key==='ArrowDown'?1:items.length-1))%items.length].focus();}return;}
    const row=e.target.closest('[data-file-row]'),s=model.current();
    if(row){const path=row.dataset.fileRow,rows=[...treeHost.querySelectorAll('[data-file-row]')],i=rows.indexOf(row);
      if(e.key==='Escape'&&s.selected){e.preventDefault();const selected=rows.find(item=>item.dataset.fileRow===s.selected);s.selected='';selected?.setAttribute('aria-selected','false');}
      if(['ArrowDown','ArrowUp','ArrowLeft','ArrowRight','Home','End','Enter','F2','ContextMenu'].includes(e.key)||(e.shiftKey&&e.key==='F10'))e.preventDefault();
      if(['ArrowDown','ArrowUp','Home','End'].includes(e.key)){const next=rows[e.key==='Home'?0:e.key==='End'?rows.length-1:Math.max(0,Math.min(rows.length-1,i+(e.key==='ArrowDown'?1:-1)))];s.selected=next.dataset.fileRow;render();focusRow(s.selected);}
      if(e.key==='Enter'||e.key==='ArrowRight'&&!s.expanded.has(path))void run('open',path);
      if(e.key==='ArrowLeft'){if(s.expanded.has(path)){void model.setExpanded(s,path,false).then(()=>focusRow(path));}else focusRow(fileParent(path));}
      if(e.key==='F2')void run('rename',path);
      if(e.key==='ContextMenu'||e.shiftKey&&e.key==='F10')showMenu(path,row);
    }
    if(tabs.contains(e.target)&&['ArrowLeft','ArrowRight','Home','End'].includes(e.key)){e.preventDefault();const list=[...tabs.querySelectorAll('[role="tab"]')],i=list.indexOf(e.target),next=list[e.key==='Home'?0:e.key==='End'?list.length-1:(i+(e.key==='ArrowRight'?1:list.length-1))%list.length];void action(next.dataset.chatFile,next.dataset.path).then(()=>tabs.querySelector('[aria-selected="true"]')?.focus());}
    if(isVisible()&&active()&&(e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='s'){e.preventDefault();void run('save');}
  });
  window.addEventListener('focus',()=>{if(isVisible())void model.select(getOwner(),true).then(()=>{const s=model.current();if(s&&!s.invalid)for(const t of s.tabs)void model.check(s,t);});});
  window.addEventListener('beforeunload',e=>{if(model.dirty().length||model.pendingSaves().length){e.preventDefault();e.returnValue=false;}});
  async function prepareLeave(){await model.settleSaves();const dirty=model.dirty();if(!dirty.length)return true;return dialog.show({title:'保存文件修改后离开？',body:`<p>${dirty.map(({s,t})=>esc(s.name+' / '+t.path)).join('<br>')}</p>`,actions:[{label:'全部保存并继续',run:async()=>{for(const {s,t} of dirty)await model.save(s,t);if(model.dirty().length)throw Error('仍有未保存修改，请处理后继续。');}},{label:'放弃修改并继续',run:async()=>{model.reset();}}]});}
  function showChat({ followOwner = false } = {}) {
    workspace?.documents?.leave();
    const state = model.current();
    requestedChatOwner = followOwner ? getOwner() : null;
    if (state && (!followOwner || ownerMatches(state))) { state.openIntent = ''; state.active = ''; }
    render();
  }
  async function addGitReference(ref) {
    const state = model.current();
    if (!ownerMatches(state) || state.owner.project_id !== ref.projectId) throw Error('请先打开该项目的 Chat。');

    if(workspace)await workspace.ensureChat(ref.projectId);
    const pages = chats.list().filter(page => page.project === ref.projectId);
    let target = pages.find(page => page.id === chats.current()) || pages[0];
    if (state.active && pages.length > 1) {
      const options = pages.map(page => `<option value="${esc(page.id)}">${esc(page.title)}</option>`).join('');
      const chosen = await dialog.show({
        title: '添加到 Chat',
        body: `<label>选择对话<select name="chat">${options}</select></label>`,
        actions: [{label: '添加', run: async form => { target = pages.find(page => page.id === form.get('chat')); }}],
      });
      if (!chosen) return;
    }

    if (!target) await newChat();
    else if (target.id !== chats.current()) await chats.select(target.id);
    if (getOwner().project_id !== ref.projectId || (target && target.id !== chats.current())) {
      throw Error('目标 Chat 已变化，请重新选择引用。');
    }

    const context = structuredClone(coordinator.getState().native_context || {capability: null, refs: []});
    const id = `git:${ref.mode}:${ref.commit || ''}:${ref.path}`;
    if (!context.refs.some(item => item.id === id)) {
      const content = ref.content.length > 63000
        ? ref.content.slice(0, 63000) + '\n[内容过长，此引用已截断；请从工作区核对完整差异。]'
        : ref.content;
      context.refs.push({kind: 'git', id, label: fileName(ref.path), path: ref.path, project_id: ref.projectId,
        mode: ref.mode, commit: ref.commit || '', revision: ref.revision, content});
    }
    coordinator.setNativeContext(context);
    await coordinator.flushDraft();
    showChat({followOwner: true});
    onChatChanged();
    document.getElementById('chatInput').focus();
  }
  return {chats,async openFile(path){await model.select(getOwner());const s=model.current();if(!s||!ownerMatches(s)||s.invalid)throw Error('工作区不可用。');await model.openFile(s,path);render();},addGitReference,async openDocument(doc){await model.select(getOwner());const s=model.current();if(!s||!ownerMatches(s)||s.invalid)throw Error('工作区不可用。');let t=s.tabs.find(t=>t.path===doc.key);if(!t){model.replacePreview(s,{external:doc});t={retained:false,path:doc.key,displayPath:doc.path,text:null,id:crypto.randomUUID(),external:doc};s.tabs.push(t);}else t.external=doc;s.openIntent=t.path;s.active=t.path;render();closeList();},refreshDocument(){render();},showChat,sync(){const visible=isVisible();if(visible)void model.select(getOwner());else if(wasVisible)void model.deactivate();wasVisible=visible;render();},prepareLeave,reset(){workspace?.documents?.reset();workspace?.reset();chats.reset();lastGit=null;wasVisible=false;requestedChatOwner=null;model.reset();},model,editor:()=>editor,fileActive:()=>Boolean(active())};
}
