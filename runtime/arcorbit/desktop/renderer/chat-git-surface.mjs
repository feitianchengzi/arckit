import { fitGitPath, sortGitPaths } from './git-path-label.mjs';
import { renderGitPatch, gitHunkPatch } from './git-diff-view.mjs';
import { createFileDialog } from './chat-files-dialog.mjs';
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const stamp = value => value ? new Date(value).toLocaleString() : '尚未成功读取';
const group = (icon, count = null) => ({ icon, count });
const paths = files => new Set(files.map(file => file.path)).size;
function gitCounts(value) {
  const files = value?.files || [];
  return {
    conflicts: new Set(value?.conflicted || []).size,
    staged: paths(files.filter(file => file.index && file.index !== ' ' && file.index !== '?')),
    modified: paths(files.filter(file => file.working_dir && file.working_dir !== ' ' && file.working_dir !== '?')),
    untracked: paths(files.filter(file => file.index === '?' && file.working_dir === '?'))
  };
}
function valueGroups(value, { remote = true } = {}) {
  const counts = gitCounts(value), groups = [];
  for (const [icon, count] of [['!', counts.conflicts], ['+', counts.staged], ['M', counts.modified], ['?', counts.untracked]]) {
    if (count) groups.push(group(icon, count));
  }
  if (!groups.length) groups.push(group('✓', 0));
  if (remote && value?.tracking && value.comparison_available !== false) {
    if (value.ahead) groups.push(group('↑', value.ahead));
    if (value.behind) groups.push(group('↓', value.behind));
  }
  return { counts, groups };
}
function valueMeaning(value, counts) {
  const local = counts.conflicts || counts.staged || counts.modified || counts.untracked
    ? [`冲突 ${counts.conflicts}`, `已暂存 ${counts.staged}`, `未暂存修改 ${counts.modified}`, `未跟踪 ${counts.untracked}`].join('，')
    : '0 项本地变更';
  const comparable = value?.tracking && value.comparison_available !== false;
  const comparison = comparable
    ? `缓存中待推送 ${value.ahead || 0}、待拉取 ${value.behind || 0}`
    : value?.upstream_kind === 'local' ? '上游为本地分支，无法比较远端' : '未设置可比较的上游';
  return `${local}；${comparison}`;
}
export function gitSummary(state) {
  if (!state) return { groups:[group('…')], label:'…', muted:true, meaning:'尚未取得本地 Git 状态，数量尚不可确认' };
  if (state.unavailable) return { groups:[group('◇')], label:'◇', muted:true, meaning:state.error || '项目没有绑定可访问的本地工作区' };
  const value = state.value;
  if (!value) {
    const groups = state.error ? [group('×')] : [group('…')];
    return { groups, label:groups[0].icon, muted:!state.error,
      meaning:state.error ? `本地 Git 状态读取失败：${state.error}` : '尚未取得本地 Git 状态，数量尚不可确认' };
  }
  if (value.kind === 'not_repository') return { groups:[group('⊘')], label:'⊘', muted:true, meaning:'绑定目录不是 Git 仓库' };
  const local = valueGroups(value, { remote:!state.remote?.error });
  const meta = state.error ? group('×') : state.stale ? group('◷') : state.remote?.error ? group('⇅×') : null;
  const groups = meta ? [meta, ...local.groups] : local.groups;
  const freshness = state.error ? `本地 Git 状态读取失败：${state.error}；保留上次可信数字。`
    : state.stale ? '状态已过期；保留上次可信数字。'
      : state.remote?.error ? `远端获取失败：${state.remote.error}；本地状态仍为当前结果。` : '';
  const remote = state.remote?.checked_at ? `远端最近获取 ${stamp(state.remote.checked_at)}` : '本次观察尚未获取远端更新';
  return { groups, label:groups.map(item => `${item.icon}${item.count ?? ''}`).join(' '),
    muted:groups.every(item => item.icon === '✓' || item.icon === '…' || item.icon === '◇' || item.icon === '⊘'),
    meaning:`${freshness}${valueMeaning(value, local.counts)}；${remote}。不是实时远端状态。` };
}
export function gitSummaryMarkup(summary) {
  return summary.groups.map(item => `<span class="chat-git-status-group" aria-hidden="true"><span class="chat-git-status-icon">${esc(item.icon)}</span>${item.count === null ? '' : `<span>${esc(item.count)}</span>`}</span>`).join('');
}
export function gitSummaryButton(id,name,state) {
  const s=gitSummary(state);
  return `<button type="button" class="chat-git-summary text-button ${s.muted?'is-muted':''}" data-chat-git-project="${esc(id)}" title="${esc(s.meaning)}" aria-label="${esc(name)} Git：${esc(s.meaning)}">${gitSummaryMarkup(s)}</button>`;
}

export function createChatGitSurface({api,states,host,getProjects,getPanel,setPanel,getProjectId,selectProject=async()=>{},openDocument,refreshDocument,editFile,newChat,addReference}) {
  let projectId='',workspace='',snapshot=null,busy=false,error='',epoch=0,tab='changes',message='',last='',observed='';
  let commitSelection=null,commitRequest=0,historyScroll=0;
  const dialog=createFileDialog(), docs=new Set();
  const b=(action,label,attrs='')=>`<button type="button" data-git-action="${action}" ${attrs}>${label}</button>`;
  const selected=()=>getProjects().find(p=>p.id===projectId);
  async function command(action,extra={}){const id=projectId,token=workspace;if(!token)throw Error('工作区尚未就绪，请刷新。');const result=await api.chatGit(action,{project_id:id,expected_workspace:token,...extra});if(id!==projectId||token!==workspace||result.workspace!==token)throw Error('工作区已变化，结果已丢弃。');return result.data;}
  async function refresh(){const seq=++epoch;observed=JSON.stringify([states.get(projectId)?.workspace,states.get(projectId)?.version]);busy=true;error='';render();try{if(!states.get(projectId)?.workspace)await states.retry();workspace=states.get(projectId)?.workspace||'';const value=await command('workspace');if(seq===epoch){snapshot=value;for(const doc of docs)if(doc.data.revision!==value.revision)doc.stale=true;refreshDocument?.();}}catch(e){if(seq===epoch)error=e.message;}finally{if(seq===epoch){busy=false;render();}}}
  async function change(operation,args={}){
    if(busy)return;busy=true;error='';render();
    try{let input={revision:snapshot?.revision,...args};if(operation==='push'){if(!snapshot.tracking){const remotes=snapshot.remotes||[];if(!remotes.length)throw Error('尚未配置远端，请先配置仓库远端。');input={...input,setUpstream:true,remote:remotes.find(r=>r.name==='origin')?.name||remotes[0].name,ref:snapshot.branch};}const prep=await command('prepare-change',{operation,args:input});const ok=await dialog.show({title:'推送当前分支？',body:`<p>${esc(prep.branch)}</p><p>${esc(prep.command.join(' '))}</p>`,actions:[{label:'推送',run:async()=>{}}]});if(!ok)return;input={...input,token:prep.token};}
      const result=await command('change',{operation,args:input});if(result.snapshot)snapshot=result.snapshot;for(const doc of docs)doc.stale=true;if(!result.ok)throw Error(result.error||'Git 操作失败。');
    }catch(e){error=e.message;}finally{busy=false;render();refreshDocument?.();}
  }
  function groups(){return sortGitPaths(snapshot?.files||[]).map(f=>{
    const staged=!!f.index&&f.index!==' '&&f.index!=='?'&&f.index!=='U'&&!(snapshot?.conflicted||[]).includes(f.path),dirty=!!f.working_dir&&f.working_dir!==' ';
    const mode=f.index==='?'?'untracked':dirty?'worktree':'staged';
    const conflicted=(snapshot?.conflicted||[]).includes(f.path)||f.index==='U'||f.working_dir==='U'||['AA','DD'].includes(f.index+f.working_dir);
    const status=conflicted?'U':f.index==='?'?'?':dirty?f.working_dir:f.index;
    const meaning=({A:'新增',M:'修改',D:'删除',R:'重命名',C:'复制',U:'冲突','?':'未跟踪'})[status]||status;
    const description=meaning+' · '+(staged?(dirty?'部分暂存':'已暂存'):'未暂存');
    return `<div class="git-change-row" data-git-row data-path="${esc(f.path)}" data-mode="${mode}" data-staged="${staged}"><input type="checkbox" data-git-stage data-path="${esc(f.path)}" ${staged?'checked':''} data-mixed="${staged&&dirty}" aria-label="暂存 ${esc(f.path)}" ${busy?'disabled':''}>${b('file',`<span class="git-change-name" data-full-path="${esc(f.path)}">${esc(f.path)}</span>`,`data-path="${esc(f.path)}" data-mode="${mode}" class="git-change-open" title="${esc(f.path)}" aria-label="查看 ${esc(f.path)} 差异"`)}<span class="git-file-status" data-status="${esc(status)}" title="${esc(description)}" aria-label="${esc(description)}">${esc(status==='U'?'!':status)}</span></div>`;
  }).join('');}
  function history(){
    if(!commitSelection)return (snapshot?.log||[]).map(c=>{
      const subject=String(c.message||c.subject||c.hash?.slice(0,8)||'').split(/\r?\n/)[0];
      return b('commit',`<span class="git-history-subject">${esc(subject)}</span><small>${esc(c.hash?.slice(0,8)||'')}</small>`,`data-commit="${esc(c.hash)}" class="git-history-row" title="${esc(subject+' · '+(c.author_name||'')+' · '+(c.date||''))}" aria-label="${esc('查看提交 '+subject+' '+c.hash?.slice(0,8))}"`);
    }).join('')||'<p class="empty-state">暂无提交</p>';
    const c=commitSelection;
    return `<section class="git-commit-details"><div class="git-commit-detail-head">${b('history-back','← 返回历史')}<strong>${esc(c.id.slice(0,8))}</strong></div>${c.loading?'<p role="status">正在读取提交文件…</p>':c.error?`<p role="alert" class="git-error">${esc(c.error)}</p>${b('commit','重试',`data-commit="${esc(c.id)}"`)}`:`<details class="git-commit-description" ${c.expanded?'open':''}><summary>提交说明 · ${c.files.length} 个文件</summary><pre>${esc(c.description)}</pre></details><div class="git-commit-files">${c.files.map(path=>b('commit-file',`<span class="git-change-name" data-full-path="${esc(path)}">${esc(path)}</span>`,`class="git-commit-file" data-path="${esc(path)}" data-commit="${esc(c.id)}" title="${esc(path)}" aria-pressed="${c.selectedPath===path}"`)).join('')||'<p class="empty-state">此提交没有文件变更</p>'}</div>`}</section>`;
  }
  async function showCommit(id){
    if(!commitSelection)historyScroll=host.querySelector('.git-change-list')?.scrollTop||0;
    const request=++commitRequest;
    commitSelection={id,loading:true,files:[]};render();host.querySelector('[data-git-action="history-back"]')?.focus();
    const list=host.querySelector('.git-change-list');if(list)list.scrollTop=0;
    try{const data=await command('commit',{commit:id});if(request!==commitRequest)return;commitSelection={...data,files:sortGitPaths(data.files.map(path=>({path}))).map(f=>f.path),loading:false};}
    catch(e){if(request!==commitRequest)return;commitSelection={id,loading:false,error:e.message,files:[]};}
    render();host.querySelector('[data-git-action="history-back"]')?.focus();
  }
  const measureContext=document.createElement('canvas').getContext('2d');
  function fitPaths(){for(const label of host.querySelectorAll('[data-full-path]')){if(!label.clientWidth)continue;measureContext.font=getComputedStyle(label).font;label.textContent=fitGitPath(label.dataset.fullPath,label.clientWidth,text=>measureContext.measureText(text).width);}}
  const pathObserver=new ResizeObserver(fitPaths);pathObserver.observe(host);
  document.fonts?.ready.then(fitPaths);
  function closeMenu(){host.querySelector('.git-file-menu')?.remove();host.querySelector('.git-branch-picker')?.setAttribute('aria-expanded','false');}
  function showBranchMenu(anchor){
    if(busy||!snapshot)return;
    const entries=snapshot.branch_entries||(snapshot.branches||[]).map(name=>({name,ref:name,remote:false}));
    const menu=document.createElement('div');menu.className='git-file-menu git-branch-menu';menu.id='chat-git-branches';menu.setAttribute('role','menu');menu.setAttribute('aria-label','分支');
    menu.innerHTML=['本地分支','远端分支'].map((label,index)=>{
      const rows=entries.filter(entry=>entry.remote===Boolean(index));
      return `<div class="git-menu-label" role="presentation">${label}</div>${rows.length?rows.map(entry=>{
        const current=!entry.remote&&entry.name===snapshot.branch;
        return b('switch-branch',`<span class="git-branch-check" aria-hidden="true">${current?'✓':''}</span><span class="git-branch-name">${esc(entry.name)}</span>`,`role="menuitemradio" aria-checked="${current}" data-ref="${esc(entry.remote?entry.ref:entry.name)}" title="${esc(entry.name)}${entry.remote?' · 创建并切换到跟踪分支':''}" ${current?'disabled':''}`);
      }).join(''):'<small class="git-menu-label">暂无分支</small>'}`;
    }).join('')+`<div class="git-menu-separator" role="separator"></div>`+b('new-branch','新建分支…','role="menuitem"')+b('merge-branch','合并分支到当前分支…',`role="menuitem" ${snapshot.dirty||snapshot.state?.length?'disabled':''}`)+b('refresh','刷新分支','role="menuitem"');
    host.append(menu);anchor.setAttribute('aria-expanded','true');const rect=anchor.getBoundingClientRect();menu.style.width=Math.min(Math.max(rect.width,240),innerWidth-16)+'px';menu.style.left=Math.max(8,Math.min(rect.left,innerWidth-menu.offsetWidth-8))+'px';menu.style.maxHeight=Math.max(120,innerHeight-rect.bottom-16)+'px';menu.style.top=Math.max(8,Math.min(rect.bottom+4,innerHeight-menu.offsetHeight-8))+'px';menu.querySelector('button:not(:disabled)')?.focus();
  }
  function showMenu(row){
    closeMenu();const menu=document.createElement('div');menu.className='git-file-menu';menu.setAttribute('role','menu');
    const attrs=`data-path="${esc(row.dataset.path)}" data-mode="${row.dataset.mode}" role="menuitem"`;
    menu.innerHTML=b('file','查看差异',attrs)+(row.dataset.staged==='true'&&row.dataset.mode==='worktree'?b('file','查看已暂存差异',attrs.replace('data-mode="worktree"','data-mode="staged"')):'')+b('reference','添加到 Chat',attrs)+b(row.dataset.staged==='true'?'unstage':'stage',row.dataset.staged==='true'?'取消暂存':'暂存',attrs+(busy?' disabled':''));
    host.append(menu);const rect=row.getBoundingClientRect();menu.style.left=Math.max(8,Math.min(rect.left,innerWidth-menu.offsetWidth-8))+'px';menu.style.top=Math.max(8,Math.min(rect.bottom,innerHeight-menu.offsetHeight-8))+'px';menu.querySelector('button')?.focus();
  }
  host.addEventListener('contextmenu',event=>{const row=event.target.closest('[data-git-row]');if(row){event.preventDefault();showMenu(row);}});
  host.addEventListener('keydown',event=>{const row=event.target.closest('[data-git-row]');if(row&&(event.key==='ContextMenu'||event.shiftKey&&event.key==='F10')){event.preventDefault();showMenu(row);}const menu=event.target.closest('.git-file-menu');if(menu){const items=[...menu.querySelectorAll('button:not(:disabled)')];if(event.key==='Escape'){event.preventDefault();const path=event.target.dataset.path,branch=menu.classList.contains('git-branch-menu');closeMenu();if(branch)host.querySelector('.git-branch-picker')?.focus();else [...host.querySelectorAll('.git-change-open')].find(el=>el.dataset.path===path)?.focus();}else if(['ArrowDown','ArrowUp','Home','End'].includes(event.key)){event.preventDefault();const i=items.indexOf(document.activeElement);items[event.key==='Home'?0:event.key==='End'?items.length-1:(i+(event.key==='ArrowDown'?1:-1)+items.length)%items.length]?.focus();}else if(event.key==='Tab')closeMenu();}});
  document.addEventListener('pointerdown',event=>{if(!event.target.closest('.git-file-menu,.git-branch-picker'))closeMenu();});
  host.addEventListener('change',event=>{if(event.target.matches('[data-git-stage]'))void change(event.target.dataset.mixed==='true'||event.target.checked?'stage':'unstage',{paths:[event.target.dataset.path]});});
  function render(){host.hidden=getPanel()!=='git';if(host.hidden)return;
    const current=getProjectId?.();if(current&&projectId!==current){projectId=current;workspace=states.get(current)?.workspace||'';snapshot=null;message='';error='';commitSelection=null;commitRequest++;historyScroll=0;epoch++;queueMicrotask(refresh);}
    const state=states.get(projectId);const version=JSON.stringify([state?.workspace,state?.version]);if(!busy&&state?.workspace&&version!==observed){observed=version;queueMicrotask(refresh);}const valid=selected()&&workspace===state?.workspace;
    const body=`<label class="chat-workspace-picker">项目<select data-git-project aria-label="Git 项目" ${busy?'disabled':''}>${getProjects().map(p=>`<option value="${esc(p.id)}" ${p.id===projectId?'selected':''}>${esc(p.name)}</option>`).join('')}</select></label><div class="git-repository-head">${b('refresh','↻',`aria-label="刷新 Git" ${busy?'disabled':''}`)}${b('branch','⑂ '+esc(snapshot?.branch||'选择分支'),`class="git-branch-picker" aria-haspopup="menu" aria-expanded="false" aria-controls="chat-git-branches" ${busy||!snapshot?'disabled':''}`)}</div><div class="chat-git-actions">${b('fetch','获取',busy?'disabled':'')}${b('pull','拉取',busy?'disabled':'')}${b('push','推送',busy?'disabled':'')}<small title="本地远端跟踪缓存">↑ ${snapshot?.ahead||0} ↓ ${snapshot?.behind||0}</small></div><div class="chat-git-actions">${b('changes','变更',`aria-pressed="${tab==='changes'}"`)}${b('history','历史',`aria-pressed="${tab==='history'}"`)}${b('new-chat','＋ 新对话','class="git-new-chat"')}</div>${busy?'<small role="status">正在处理…</small>':''}${error?`<p role="alert" class="git-error">${esc(error)}</p>`:''}${!valid?'<p>工作区状态待确认，请刷新。</p>':''}${snapshot?.state?.length?`<div class="git-conflict-banner">${snapshot.conflicted.length} 个文件冲突。点击文件查看并在文件编辑器中解决，再暂存。${b('continue','继续操作')}${b('abort','中止操作')}</div>`:''}<div class="git-change-list">${tab==='changes'?groups():history()}${snapshot&&!snapshot.files.length&&tab==='changes'?'<p class="empty-state">没有未提交修改</p>':''}</div>${tab==='changes'?`<form class="git-commit-form"><input name="message" aria-label="提交说明" placeholder="描述这次提交…" value="${esc(message)}"><button type="submit" ${busy||!snapshot?.files.some(f=>f.index&&f.index!==' '&&f.index!=='?')?'disabled':''}>提交已暂存内容</button></form>`:''}`;
    if(body!==last){const scroll=host.querySelector('.git-change-list')?.scrollTop||0;const focused=host.contains(document.activeElement)&&document.activeElement.name==='message'?{start:document.activeElement.selectionStart,end:document.activeElement.selectionEnd}:null;host.innerHTML=body;if(focused){const input=host.querySelector('[name=message]');input?.focus({preventScroll:true});input?.setSelectionRange(focused.start,focused.end);}last=body;const list=host.querySelector('.git-change-list');if(list)list.scrollTop=scroll;for(const input of host.querySelectorAll('[data-git-stage]'))input.indeterminate=input.dataset.mixed==='true';fitPaths();}
  }
  async function showDiff(path,mode,commit){const id=projectId,token=workspace;
    const data=await command('workspace-diff',{path,mode,commit});const doc={key:`git:${id}:${mode}:${commit||''}:${path}`,path,data,stale:false,split:false};docs.add(doc);
    const isCurrent=()=>id===getProjectId?.()&&token===states.get(id)?.workspace;
    doc.render=()=>`<div class="git-document-toolbar"><strong>${esc(path)}</strong><small>${mode==='staged'?'HEAD → 暂存区':mode==='commit'?'父提交 → 此提交':'暂存区 → 工作区'}</small>${mode!=='commit'?'<button data-git-doc="edit">编辑文件</button>':''}<button data-git-doc="layout">${doc.split?'统一视图':'并排视图'}</button><button data-git-doc="reload">重新读取</button><button data-git-doc="reference">添加到 Chat</button>${mode!=='commit'?`<button data-git-doc="stage" ${doc.stale||!isCurrent()?'disabled':''}>${mode==='staged'?'取消暂存文件':'暂存文件'}</button>`:''}</div>${doc.stale?'<p class="git-stale">仓库已变化，当前为阅读快照；操作前请重新读取。</p>':''}${renderGitPatch(mode==='untracked'?{...doc.data,patch:''}:doc.data,{split:doc.split,canStage:mode!=='commit'&&mode!=='untracked'&&!doc.stale&&isCurrent(),staged:mode==='staged'})}`;
    doc.onClick=async event=>{const action=event.target.closest('[data-git-doc]');if(!action)return;try{if(!isCurrent())throw Error('工作区已变化，请重新打开。');if(action.dataset.gitDoc==='edit')await editFile?.(path);else if(action.dataset.gitDoc==='layout')doc.split=!doc.split;else if(action.dataset.gitDoc==='reload'){doc.data=await command('workspace-diff',{path,mode,commit});doc.stale=false;}else if(action.dataset.gitDoc==='reference')await addReference({projectId:id,path,mode,commit,revision:doc.data.revision,content:(mode==='untracked'?doc.data.modified:doc.data.patch)||''});else if(action.dataset.gitDoc==='stage')await change(mode==='staged'?'unstage':'stage',{paths:[path],revision:doc.data.revision});else if(action.dataset.gitDoc==='hunk')await change('patch',{patch:gitHunkPatch(doc.data.patch,+action.dataset.index),reverse:mode==='staged',revision:doc.data.revision});}catch(e){error=e.message;render();}refreshDocument?.();};
    await openDocument(doc);
  }
  host.addEventListener('change',async event=>{if(!event.target.matches('[data-git-project]'))return;event.target.disabled=true;try{await selectProject(event.target.value);}catch(e){error=e.message;}finally{last='';render();}});
  host.addEventListener('input',e=>{if(e.target.name==='message')message=e.target.value;});
  host.addEventListener('toggle',event=>{if(event.target.matches('.git-commit-description')&&commitSelection)commitSelection.expanded=event.target.open;},true);
  host.addEventListener('submit',async e=>{e.preventDefault();if(!message.trim())return;await change('commit',{message});if(!error)message='';render();});
  host.addEventListener('click',async e=>{const el=e.target.closest('[data-git-action]');if(!el||el.disabled)return;const action=el.dataset.gitAction;const branchWasOpen=!!host.querySelector('.git-branch-menu');closeMenu();try{
    if(action==='refresh')await refresh();else if(action==='changes'||action==='history'){tab=action;if(!snapshot)await refresh();else render();}
    else if(action==='file')await showDiff(el.dataset.path,el.dataset.mode);
    else if(action==='reference'){const data=await command('workspace-diff',{path:el.dataset.path,mode:el.dataset.mode});await addReference({projectId,path:el.dataset.path,mode:el.dataset.mode,revision:data.revision,content:(el.dataset.mode==='untracked'?data.modified:data.patch)||''});}
    else if(action==='new-chat')await newChat(projectId);
    else if(action==='fetch'){await states.fetch(projectId);await refresh();}
    else if(['stage','unstage','pull','push'].includes(action))await change(action,el.dataset.path?{paths:[el.dataset.path]}:{});
    else if(action==='branch'){if(!branchWasOpen)showBranchMenu(el);}
    else if(action==='merge-branch'){
      const target=snapshot.branch,revision=snapshot.revision,id=projectId,token=workspace;
      const entries=(snapshot.branch_entries||(snapshot.branches||[]).map(name=>({name,ref:name,remote:false}))).filter(entry=>entry.remote||entry.name!==target);
      if(!entries.length)throw Error('没有可合并的其他分支。');
      await dialog.show({title:'合并到 '+target,body:`<p>将所选分支合并到当前分支 <strong>${esc(target)}</strong>。可能产生合并提交；如有冲突，可解决后继续或中止合并。</p><label>来源分支<select name="source" required>${entries.map(entry=>`<option value="${esc(entry.ref)}">${esc(entry.name)}${entry.remote?'（远端跟踪）':''}</option>`).join('')}</select></label>`,actions:[{label:'合并到 '+target,run:async form=>{if(id!==projectId||token!==workspace||getProjectId?.()!==id)throw Error('工作区已变化，请重新选择分支。');await change('merge',{ref:form.get('source'),revision});}}]});
    }
    else if(action==='switch-branch')await change('switch',{ref:el.dataset.ref});
    else if(action==='new-branch')await dialog.show({title:'新建分支',body:'<label>分支名称<input name="branch" required placeholder="feature/new-work"></label>',actions:[{label:'创建并切换',run:async form=>change('branch',{ref:form.get('branch')})}]});
    else if(action==='commit')await showCommit(el.dataset.commit);
    else if(action==='history-back'){const id=commitSelection?.id;commitRequest++;commitSelection=null;render();const list=host.querySelector('.git-change-list');if(list)list.scrollTop=historyScroll;[...host.querySelectorAll('.git-history-row')].find(row=>row.dataset.commit===id)?.focus({preventScroll:true});}
    else if(action==='commit-file'){await showDiff(el.dataset.path,'commit',el.dataset.commit);if(commitSelection?.id===el.dataset.commit){commitSelection.selectedPath=el.dataset.path;render();[...host.querySelectorAll('.git-commit-file')].find(row=>row.dataset.path===el.dataset.path)?.focus({preventScroll:true});}}

    else if(action==='continue'||action==='abort'){const operation=(snapshot?.state||[]).map(marker=>({'MERGE_HEAD':'merge','CHERRY_PICK_HEAD':'cherry-pick','REVERT_HEAD':'revert','rebase-merge':'rebase','rebase-apply':'rebase'}[marker])).find(Boolean);await dialog.show({title:action==='abort'?'中止当前整合操作？':'继续当前整合操作？',body:'<p>请先检查冲突文件及工作区状态。</p>',actions:[{label:action==='abort'?'中止':'继续',run:async()=>change(action,{operation})}]});}
  }catch(e){error=e.message;render();}});
  return {render,open(id){commitSelection=null;commitRequest++;historyScroll=0;projectId=id;workspace=states.get(id)?.workspace||'';snapshot=null;setPanel('git');void refresh();},reset(){epoch++;commitRequest++;commitSelection=null;historyScroll=0;projectId='';workspace='';snapshot=null;last='';docs.clear();host.replaceChildren();}};
}
