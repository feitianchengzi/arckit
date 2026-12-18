import { consultationLabel } from './chat-consultation-surface.mjs';
import { executionItems, belongsToAutoChat } from './auto-chat-context.mjs';

const byId = id => document.getElementById(id);
const str = value => String(value ?? '');
const esc = value => str(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const key = row => str(row.execution_id || row.history_id);
const link = (action, label, id='', note='') =>
  `<button type="button" data-overview="${action}" data-id="${esc(id)}"><span>${esc(label)}</span>${note ? '<small>'+esc(note)+'</small>' : ''}</button>`;
const pending = r => r.unread || (!r.closed_at && r.waiting_for_id != null && str(r.waiting_for_id) === str(r.viewer_id));
const related = (r, session) => session && (r.local_session_id === session.id ||
  (session.task_id && r.related_task_available && str(r.related_task_id) === str(session.task_id) && str(r.project_id) === str(session.remote_project_id)));
export function historyRows(detail) {
  return executionItems({active_executions:detail?.executions || [], execution_history:detail?.history || []}, {includeArchived:true})
    .sort((a,b) => str(b.updated_at || b.started_at).localeCompare(str(a.updated_at || a.started_at)));
}

export function createConversationOverview({read, scopeKey, phase, time, select, create, edit, onDocument}) {
  const overview = byId('conversationOverview'), list = byId('conversationList');
  const main = document.querySelector('#chatView .chat-main');
  const hosts = {task:byId('chatTaskInspector'), auto:byId('chatAutoPanel'), request:byId('chatConsultationPanel')};
  for (const host of Object.values(hosts)) {
    host.classList.add('conversation-document');
    main.append(host);
  }
  const sets = new Map(), html = new Map();
  let scope, active='', current, origin, position=0;
  function paint(id, value) {
    if (html.get(id) === value) return;
    html.set(id,value);
    byId(id).innerHTML = value;
  }
  function syncOwner() {
    const next = scopeKey();
    if (next !== scope) {
      scope = next;
      active = '';
      current = sets.get(scope) || new Map();
      sets.set(scope,current);
      overview.scrollTop = list.scrollTop = position = 0;
      for (const group of overview.querySelectorAll('details')) group.open = true;
    }
  }
  function render() {
    syncOwner();
    const {session,task,taskError,meta,detail,error,requests,requestError,mode,attention,canEdit,attachments} = read();
    const rows = historyRows(detail);
    const first = rows.find(r => detail?.executions?.some(e => key(e)===key(r))) || rows[0];
    const local = requests.filter(r => related(r,session)).sort((a,b)=>Number(pending(b))-Number(pending(a)));
    const request = r => link('request',r.subject,r.id,[r.requester_id===r.viewer_id?r.expert_name:r.requester_name,consultationLabel(r),r.unread?'未读':''].filter(Boolean).join(' · '));
    const run = r => link('auto',phase(r.phase || r.status),key(r),r.updated_at || r.started_at ? time(r.updated_at || r.started_at) : '查看执行 ›');
    const pendingRuns = [...(detail?.attention || []),...(detail?.recovery || [])];
    const warnings = rows.flatMap(row => {
      const item = pendingRuns.find(r=>belongsToAutoChat(r,row));
      return item ? [link('auto',item.question || item.message || item.reason || '查看执行异常',key(row))] : [];
    });
    const alerts = [
      session?.status==='waiting_approval' ? link('approval','对话等待审批 ›') : '',
      attention ? link('decisions',`Auto · ${attention} 项待复核`) : '',
      ...warnings.slice(0,2),
      ...local.filter(pending).slice(0,2).map(r=>link('request',`${consultationLabel(r)} · ${r.subject}`,r.id)),
      requests.some(r=>pending(r)&&!related(r,session)) ? link('inbox','其他协同有新动态 ›') : ''
    ].join('');
    byId('conversationAttention').hidden=!alerts;
    paint('conversationAttention', alerts && '<strong>需要处理</strong>'+alerts);
    overview.classList.toggle('has-task',Boolean(task));
    const title = task && (task.title || str(task.content).split('\n')[0].replace(/^#+\s*/, '') || '待办');
    paint('conversationTask', task
      ? link('task','#'+task.id+'  '+title,task.id,meta) +
        '<p class="overview-excerpt">'+esc(str(task.content).replace(/^#+\s*/, '').replace(title,'').trim().slice(0,220))+'</p>'+
        '<div class="overview-actions">'+link('comments','评论与附件'+(attachments == null ? '' : ' · '+attachments))+(canEdit?link('edit','编辑'):'')+'</div>'
      : session?.task_id ? link('task',taskError || '正在读取待办…') : '<p>尚未关联待办</p>'+link('create','创建待办'));
    const progress = first?.active_run?.activity?.current_step || first?.progress;
    const emptyAuto = error ? link('retry',error+' · 重试') : '<p>'+esc(detail?.queued?'排队中':session?.task_id&&!detail?'正在读取执行状态…':'暂无执行记录')+'</p>';
    paint('conversationAuto', (first ? run(first)+(progress?'<p class="overview-excerpt">'+esc(progress)+'</p>':'')+
      rows.filter(row=>row!==first).slice(0,2).map(run).join('') : emptyAuto) +
      (session?.task_id && detail && !first && byId('chatAutoControls')?.querySelector('[data-auto="auto.start"]:enabled') ? link('handoff','前往对话交给 Auto ›') : ''));
    byId('chatSidebarAuto').hidden=!rows.length;
    const retry=requestError ? link('retryRequests',requestError+' · 重试') : '';
    paint('conversationRequests',retry+(local.length?local.slice(0,3).map(request).join(''):'<p>暂无关联请求</p>'));
    if (mode==='auto') paint('conversationRows','<h3>执行记录</h3>'+(rows.map(run).join('')||emptyAuto));
    if (mode==='consultation') {
      const section=(name,items)=>'<h3>'+name+'</h3>'+(items.map(request).join('')||'<p>暂无请求</p>');
      const rest=requests.filter(r=>!related(r,session));
      paint('conversationRows',retry+section('当前会话',local)+section('收到',rest.filter(r=>r.viewer_id===r.expert_id))+section('发出',rest.filter(r=>r.viewer_id===r.requester_id)));
    }
  }

  function replacePreview(except) {
    for (const [path,page] of current) {
      if (path !== except && !page.retained) current.delete(path);
    }
  }
  function open(kind,id,anchor) {
    syncOwner();
    const data = read();
    const row = kind==='auto' && historyRows(data.detail).find(r=>key(r)===id);
    const item = kind==='request' && data.requests.find(r=>str(r.id)===id);
    if (kind==='task') id=str(data.session?.task_id);
    if (!id || (kind==='auto'&&!row) || (kind==='request'&&!item)) return;
    const label = kind==='task' ? '待办 #'+id : row ? 'Auto · '+(row.updated_at || row.started_at ? time(row.updated_at || row.started_at) : phase(row.phase || row.status)) : '协同 · '+item.subject;
    globalThis.arcorbitChatFiles.showChat();
    active=kind+':'+id;
    const retained = current.get(active)?.retained || false;
    if (!retained) replacePreview(active);
    current.set(active,{id,kind,label,retained});
    onDocument(kind,id);
    globalThis.arcorbitChatFiles.sync();
    const host = hosts[kind];
    if (anchor==='comments') host.querySelector('.task-comment-panel')?.scrollIntoView({block:'start'});
    if (kind==='task' && !anchor) host.scrollTop=0;
  }
  function handle(event) {
    const button=event.target.closest('[data-overview]');
    if (!button) return;
    const {overview:action,id}=button.dataset;
    if (action==='create') return create(button);
    if (action==='edit') return edit(read().task);
    if (action==='inbox') return byId('chatSidebarConsultation').click();
    if (action==='comments') return open('task','',action);
    if (['retry','retryRequests','handoff','decisions','approval'].includes(action)) return onDocument(action);
    open(action,id);
  }
  overview.addEventListener('click',handle);
  list.addEventListener('click',handle);
  for (const [id,mode] of [['chatSidebarAuto','auto'],['chatSidebarConsultation','consultation']]) {
    byId(id).onclick=event=>{
      origin=event.currentTarget;
      position=overview.scrollTop;
      select(mode);
      list.scrollTop=0;
      byId('conversationBack').focus({preventScroll:true});
    };
  }
  byId('conversationBack').onclick=()=>{
    select('detail');
    overview.scrollTop=position;
    origin?.focus({preventScroll:true});
  };
  return {
    render,
    active:()=>current?.get(active),
    tabs(hasFile) {
      syncOwner();
      if (hasFile) active='';
      const selected=current.get(active);
      main.classList.toggle('showing-document',Boolean(selected));
      for(const [kind,host] of Object.entries(hosts)) host.hidden=selected?.kind!==kind;
      return [...current].map(([path,page])=>({...page,path,selected:active===path}));
    },
    retain(path) {
      syncOwner();
      const page = current.get(path);
      if (!page) return;
      page.retained = !page.retained;
      if (!page.retained) {
        replacePreview(path);
        return open(page.kind,page.id,'restore');
      }
      globalThis.arcorbitChatFiles.sync();
    },
    choose(path,close) {
      syncOwner();
      const page=current.get(path);
      if (!page) return;
      if (!close) return open(page.kind,page.id,'restore');
      current.delete(path);
      if (active===path) active='';
      globalThis.arcorbitChatFiles.sync();
    },
    leave(){active='';},
    reset(){sets.clear();scope=undefined;active='';html.clear();}
  };
}
