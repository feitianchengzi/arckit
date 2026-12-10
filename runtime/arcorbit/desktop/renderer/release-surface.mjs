import { publicationPanel, choosePublicationInputs, viewPublication, publicationResultMessage } from './publication-panel.mjs';
import { createConversationSurface } from './conversation-surface.mjs';
import { createChatStateCoordinator } from './chat-state-coordinator.mjs';

const active = status => ['starting','running','stopping'].includes(status);
const needsExternalCheck = run => run?.status === 'awaiting_evidence'
  && ['external','git-ref'].includes(run.definition.completion.kind);

export function createReleaseSurface({api,normalizeChatSnapshot,formatTime,performAction,navigateSetup=()=>{},navigateChat=()=>{},openDetails,closeDetails=()=>{}}) {
  const root = document.getElementById('releaseView');
  root.innerHTML = `
    <div class="release-shell">
      <header class="release-toolbar"><h1>发布</h1><span id="releaseProjectTitle"></span></header>
      <p id="releaseError" class="release-error" role="status" hidden></p>
      <main id="releaseMain" class="release-main" aria-label="项目发布"></main>
      <aside class="release-inspector" data-product-detail="release" aria-label="发布 Agent 会话" hidden>
        <header><strong id="releaseAgentTitle"></strong><p id="releaseChatStatus" role="status"></p></header>
        <div id="releaseTranscript" class="release-transcript"></div>
        <button id="releaseJump" class="secondary-button hidden">回到最新</button>
      </aside>
    </div>`;
  const main = root.querySelector('#releaseMain');
  const heading = root.querySelector('#releaseProjectTitle');
  const notice = root.querySelector('#releaseError');
  const inspector = root.querySelector('.release-inspector');
  const filters = new Map();
  let selected = '';
  let visible = false;
  let detail;
  let generation = 0;
  let loading;
  let displayedMarkup;
  let refreshTimer;
  let runDialog;
  let chat;
  let chatRun;
  let chatRequest = 0;

  function feedback(message = '') {
    notice.textContent = message;
    notice.hidden = !message;
  }

  function run(action) {
    return performAction(async () => {
      feedback();
      try { return await action(); }
      catch (error) { feedback(error.message); throw error; }
    });
  }

  const command = (action,input={},project=selected) => api.releaseCommand(action,{...input,project_id:project});
  const rowButton = id => [...main.querySelectorAll('[data-release="publication-detail"]')].find(element=>element.dataset.id===id);

  function render() {
    heading.textContent = detail?.project.name || '';
    const filter = filters.get(selected) || '';
    const setup = detail && !detail.project.path
      ? '<div class="release-warning">此产品没有可用的本地工作区。 <button type="button" class="secondary-button" data-release="setup">打开项目设置</button></div>' : '';
    const markup = !selected ? '<p class="release-empty">选择产品后查看发布方式和发布记录。</p>'
      : !detail ? '<p class="release-empty">正在读取发布信息…</p>'
        : setup + publicationPanel({definitions:detail.definitions,runs:detail.publications,filter,formatTime});
    if (markup === displayedMarkup) return;
    const focused = main.contains(document.activeElement) ? document.activeElement : null;
    main.innerHTML = markup;
    displayedMarkup = markup;
    if (focused) {
      const next = focused.id ? main.querySelector('#releasePublicationFilter')
        : [...main.querySelectorAll('[data-release]')].find(element =>
          ['release','id','method','key'].every(key=>element.dataset[key]===focused.dataset[key]));
      next?.focus({preventScroll:true});
    }
  }

  function refresh() {
    if (!selected) return Promise.resolve();
    const owner = selected;
    const version = generation;
    if (loading?.version === version) return loading.promise;
    const promise = Promise.resolve().then(()=>command('publication.detail',{},owner)).then(value => {
      if (version !== generation) return;
      detail = value;
      render();
    }).catch(error => {
      if (version !== generation) return;
      feedback(error.message);
      if (!detail) {
        main.innerHTML = '<button type="button" class="secondary-button" data-release="refresh">重新读取</button>';
        displayedMarkup = undefined;
      }
      throw error;
    }).finally(() => {
      if (loading?.version === version) loading = undefined;
    });
    loading = {version,promise};
    return promise;
  }

  function select(id) {
    if (selected === id) return;
    selected = id;
    generation++;
    chatRequest++;
    detail = undefined;
    chat = null;
    chatRun = null;
    runDialog?.close();
    closeDetails();
    feedback();
    render();
    main.scrollTop = 0;
  }

  const conversation = createConversationSurface({
    element:inspector.querySelector('#releaseTranscript'),
    jumpButton:inspector.querySelector('#releaseJump'),
    formatTime,performAction,
    onApproval:(message,decision)=>run(async()=>{
      const session = chat;
      await session.decideApproval(message.approval_request_id,decision);
      if (chat === session) renderChat();
    }),
    onExternalLink:url=>api.openWorkExternalLink(url)
  });

  function renderChat() {
    const state = chat?.getState();
    const session = state?.snapshot.sessions.find(item=>item.id===state.owner.session_id);
    inspector.querySelector('#releaseAgentTitle').textContent = chatRun?.definition.name || '';
    inspector.querySelector('#releaseChatStatus').textContent = state?.error || session?.error || '';
    conversation.render({contextId:session?.id || '',messages:state?.snapshot.messages || [],
      emptyHtml:'<p class="release-empty">此运行暂无 Agent 消息。</p>'});
  }

  async function openAgent(publication) {
    const project = selected;
    const request = ++chatRequest;
    const call = (action,input={}) => api.releaseChat({...input,project_id:project,action,publication_id:publication.id});
    const readOnly = async () => {throw Error('发布会话仅支持查阅与处理审批。');};
    const session = createChatStateCoordinator({
      api:{chatSnapshot:input=>call('snapshot',input),decideChatApproval:input=>call('approval',input),
        selectChat:input=>call('snapshot',input),createChat:readOnly,deleteChat:readOnly,renameChat:readOnly,
        interruptChat:readOnly,sendChatMessage:readOnly},
      normalizeSnapshot:normalizeChatSnapshot,createRequestId:()=>crypto.randomUUID()
    });
    await session.initialize(await call('snapshot'));
    if (request !== chatRequest || selected !== project || !visible) return;
    chatRun = publication;
    chat = session;
    renderChat();
    openDetails?.(() => rowButton(publication.id));
  }

  async function start(method, previous) {
    const item = detail?.definitions.find(entry=>entry.definition?.id===method && !entry.definition.archived);
    if (!item) throw Error('当前工作区没有可用的发布方式。');
    const project = selected;
    const version = generation;
    const workspace = detail.project.path;
    const externalChecked = needsExternalCheck(previous);
    const prior = Object.fromEntries(item.definition.inputs.map(input=>[input.key,previous?.params?.[input.key] ?? input.default ?? '']));
    const inputs = await choosePublicationInputs(item,prior,externalChecked);
    if (inputs === null || version !== generation) return;
    const result = await command('publication.start',{id:method,revision:item.revision,inputs,retry_of:previous?.id,
      external_checked:externalChecked,expected_workspace:workspace},project);
    if (result.cancelled || version !== generation) return;
    filters.delete(project);
    await refresh();
    if (version === generation) await openRun(project,result.id);
  }

  async function openRun(project,id) {
    if (selected !== project) select(project);
    const version = generation;
    const record = await command('publication.read',{id},project);
    if (version !== generation || !visible) return;
    const activeRun = active(record.status);
    const sameWorkspace = !!detail?.project.path && record.workspace === detail.project.path;
    const canRetry = !activeRun && sameWorkspace && detail.definitions.some(item=>item.definition?.id===record.definition.id && !item.definition.archived);
    runDialog?.close();
    rowButton(id)?.focus({preventScroll:true});
    const reopen = () => run(()=>openRun(project,id));
    runDialog = viewPublication(record,{
      canRetry,canStop:activeRun && record.status!=='stopping' && (record.process_id || record.session_id),
      onRetry:()=>run(()=>start(record.definition.id,record)),
      onOpenAgent:()=>run(()=>openAgent(record)),
      onRefresh:reopen,
      onStop:()=>run(async()=>{
        await command('publication.stop',{id},project);
        if (version === generation) {await refresh();await openRun(project,id);}
      }),
      onResult:(key,reveal)=>command('publication.open-result',{id,key,reveal},project)
    });
  }

  main.addEventListener('change',event=>{
    if (event.target.id !== 'releasePublicationFilter') return;
    filters.set(selected,event.target.value);
    render();
  });
  main.addEventListener('click',event=>{
    const button = event.target.closest('[data-release]');
    if (!button) return;
    const {release:action,id,method,key,reveal} = button.dataset;
    run(async()=>{
      switch (action) {
        case 'refresh': return refresh();
        case 'setup': return navigateSetup(selected);
        case 'publication-chat': return detail?.project.path ? navigateChat(detail.project) : navigateSetup(selected);
        case 'publication-start': return start(method);
        case 'publication-detail': return openRun(selected,id);
        case 'publication-result': {
          const version = generation;
          const result = await command('publication.open-result',{id,key,reveal:!!reveal});
          if (version === generation) feedback(publicationResultMessage(result));
          return;
        }
      }
    });
  });

  const unsubscribe = api.onReleaseEvent?.(event=>{
    if (event.type === 'chat') {
      if (chat && chatRun.id === event.publication_id && selected === String(event.project_id)) {
        const session = chat;
        session.refresh().then(()=>{if (session === chat) renderChat();}).catch(error=>feedback(error.message));
      }
    } else if (visible && (!event.project_id || String(event.project_id) === selected) && event.type !== 'output') {
      clearTimeout(refreshTimer);
      refreshTimer = setTimeout(()=>refresh().catch(()=>{}),150);
    }
  });
  const polling = setInterval(()=>{if (visible) refresh().catch(()=>{});},5000);

  return {
    show({active:shown,projectId}) {
      const wasVisible = visible;
      visible = shown;
      if (!visible) {
        runDialog?.close();
        return;
      }
      const project = projectId && projectId !== 'all' ? String(projectId) : '';
      if (project !== selected) select(project);
      if (!wasVisible || !detail) {
        render();
        return refresh().catch(()=>{});
      }
    },
    async openRun(project,id) {
      select(String(project));
      await refresh();
      if (selected === String(project)) await openRun(selected,id);
    },
    reset() {
      filters.clear();
      select('');
      feedback();
      render();
    },
    destroy() {
      clearInterval(polling);
      clearTimeout(refreshTimer);
      unsubscribe?.();
      runDialog?.close();
    }
  };
}
