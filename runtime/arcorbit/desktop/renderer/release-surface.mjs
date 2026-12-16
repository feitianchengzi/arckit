import { publicationPanel, choosePublicationInputs, viewPublication, publicationResultMessage, publicationStatusLabel } from './publication-panel.mjs';
import { createConversationSurface } from './conversation-surface.mjs';
import { createConversationComposer } from './conversation-composer.mjs';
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
      <aside class="release-inspector" data-product-detail="release" aria-label="发布对话" hidden>
        <header><strong id="releaseAgentTitle"></strong><p id="releaseChatStatus" role="status"></p>
          <button id="releaseStopRun" type="button" class="secondary-button" hidden>停止运行</button></header>
        <section id="releaseCommandContext" hidden aria-label="本次命令">
          <code id="releaseCommandText"></code>
          <details><summary>运行日志</summary><pre id="releaseCommandLog"></pre></details>
        </section>
        <div id="releaseTranscript" class="release-transcript"></div>
        <button id="releaseJump" class="secondary-button hidden">回到最新</button>
        <section id="releaseAsk" class="release-ask" hidden aria-label="问 Agent">
          <textarea id="releaseQuestion" aria-label="关于本次运行的问题"></textarea>
          <div class="release-dialog-actions"><button id="releaseQuestionSend" type="button" class="primary-button">发送</button>
          <button id="releaseQuestionStop" type="button" class="secondary-button hidden">停止回答</button></div>
          <small id="releaseQuestionHint"></small>
        </section>
      </aside>
    </div>`;
  const main = root.querySelector('#releaseMain');
  const heading = root.querySelector('#releaseProjectTitle');
  const notice = root.querySelector('#releaseError');
  const inspector = root.querySelector('.release-inspector');
  const section = id => inspector.querySelector(`#${id}`);
  const filters = new Map();
  const preparations = new Map();
  const awaitingHistory = new Map();
  const preparationKey = (project,method) => JSON.stringify([project,method]);
  let selected = '';
  let visible = false;
  let detail;
  let generation = 0;
  let loading;
  let displayedMarkup;
  let refreshTimer;
  let chatTimer;
  let chatUpdating;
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
  const rowButton = (id,action='publication-detail') => [...main.querySelectorAll(`[data-release="${action}"]`)].find(element=>element.dataset.id===id);
  const records = () => [...[...awaitingHistory.values()].filter(item=>item.project_id===selected),...(detail?.publications || [])];

  function render() {
    heading.textContent = detail?.project.name || '';
    const filter = filters.get(selected) || '';
    const setup = detail && !detail.project.path
      ? '<div class="release-warning">此产品没有可用的本地工作区。 <button type="button" class="secondary-button" data-release="setup">打开项目设置</button></div>' : '';
    const markup = !selected ? '<p class="release-empty">选择产品后查看发布方式和发布记录。</p>'
      : !detail ? '<p class="release-empty">正在读取发布信息…</p>'
        : setup + publicationPanel({definitions:detail.definitions,runs:records(),filter,formatTime,
          preparations:[...preparations.values()].filter(item=>item.project_id===selected)});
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
      for (const record of detail.publications) awaitingHistory.delete(record.id);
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
    const commandRun = chatRun?.definition.executor.kind === 'command';
    const exitCode = commandRun ? chatRun.evidence?.find(item=>item.kind==='process')?.exit_code : null;
    const status = session?.status;
    section('releaseAgentTitle').textContent = chatRun?.definition.name || '';
    section('releaseChatStatus').textContent = [publicationStatusLabel(chatRun?.status),
      exitCode == null ? '' : `退出码 ${exitCode}`,status==='waiting_approval' ? '等待审批' : '',
      chatRun?.message,state?.error || session?.error].filter(Boolean).join(' · ');
    section('releaseStopRun').hidden = !chatRun || !active(chatRun.status) || chatRun.status==='stopping' || !(chatRun.process_id || chatRun.session_id);
    section('releaseCommandContext').hidden = !commandRun;
    section('releaseCommandText').textContent = commandRun ? chatRun.definition.executor.command : '';
    section('releaseCommandLog').textContent = commandRun ? (chatRun.log || '暂无命令日志') : '';
    section('releaseAsk').hidden = !commandRun;
    composer.render({draft:state?.draft || '',available:!!chat && commandRun && detail?.project.path===chatRun.workspace,
      active:['starting','running','waiting_approval','interrupting'].includes(status),sending:state?.sending,
      stopping:status==='interrupting',waiting:status==='waiting_approval',placeholder:'问 Agent 关于这次运行的问题…'});
    section('releaseQuestionStop').textContent = '停止回答';
    conversation.render({contextId:chatRun?.id || '',messages:state?.snapshot.messages || [],
      emptyHtml:commandRun ? '' : '<p class="release-empty">此运行暂无 Agent 消息。</p>'});
  }

  const composer = createConversationComposer({
    input:section('releaseQuestion'),sendButton:section('releaseQuestionSend'),stopButton:section('releaseQuestionStop'),hint:section('releaseQuestionHint'),
    onInput:value=>{chat?.setDraft(value);renderChat();},performAction:run,
    onSend:async()=>{const session=chat;if (!session) return;const sent=session.send();renderChat();try {await sent;} finally {if (chat===session) renderChat();}},
    onStop:async()=>{const session=chat;if (session) await session.interruptCurrentSession();}
  });

  function refreshConversation() {
    if (!chatRun || inspector.hidden || !visible) return Promise.resolve();
    const request = chatRequest;
    if (chatUpdating?.request === request) return chatUpdating.promise;
    const project = selected, id = chatRun.id;
    const call = (action,input={}) => api.releaseChat({...input,project_id:project,action,publication_id:id});
    const promise = Promise.all([command('publication.read',{id},project),chat ? chat.refresh({quiet:true}) : call('snapshot')])
      .then(async ([record,snapshot])=>{
        if (request!==chatRequest || inspector.hidden || !visible) return;
        chatRun=record;
        if (!chat && snapshot) {
          const unsupported = async () => {throw Error('此会话与该次发布绑定。');};
          const session = createChatStateCoordinator({
            api:{chatSnapshot:input=>call('snapshot',input),decideChatApproval:input=>call('approval',input),
              selectChat:input=>call('snapshot',input),createChat:input=>call('draft',input),deleteChat:unsupported,renameChat:unsupported,
              interruptChat:input=>call('stop',input),sendChatMessage:input=>call('send',input)},
            normalizeSnapshot:normalizeChatSnapshot,createRequestId:()=>crypto.randomUUID()
          });
          await session.initialize(snapshot);
          if (request!==chatRequest || inspector.hidden || !visible) return;
          chat=session;
        }
        renderChat();
      }).finally(()=>{if (chatUpdating?.request===request) chatUpdating=undefined;});
    chatUpdating={request,promise};
    return promise;
  }

  async function openConversation(record) {
    if (!record) return;
    if (chatRun?.id!==record.id) {
      if (!visible || selected!==String(record.project_id)) return;
      void chat?.flushDraft().catch(error=>feedback(error.message));
      chatRequest++;
      chatRun=record;
      chat=null;
    }
    openDetails?.(() => rowButton(record.id,'publication-conversation'));
    renderChat();
    await refreshConversation();
  }

  section('releaseStopRun').onclick=()=>run(async()=>{
    const id=chatRun?.id;
    if (!id) return;
    await command('publication.stop',{id});
    if (chatRun?.id===id) await refreshConversation();
  });

  async function start(method, previous) {
    const item = detail?.definitions.find(entry=>entry.definition?.id===method && !entry.definition.archived);
    if (!item) throw Error('当前工作区没有可用的发布方式。');
    const project = selected;
    const version = generation;
    const workspace = detail.project.path;
    const externalChecked = needsExternalCheck(previous);
    const prior = Object.fromEntries(item.definition.inputs.map(input=>[input.key,previous?.params?.[input.key] ?? input.default ?? '']));
    const key = preparationKey(project,method);
    if (preparations.has(key)) return;
    const request_id=crypto.randomUUID();
    const pending={request_id,project_id:project,definition:item.definition,created_at:new Date().toISOString(),
      status:item.definition.inputs.length||externalChecked?'confirming':'starting',preparation:true,origin:'release'};
    preparations.set(key,pending);
    render();
    try {
      const inputs = await choosePublicationInputs(item,prior,externalChecked);
      if (inputs === null || version !== generation || !visible) return;
      pending.status='starting';
      render();
      const result = await command('publication.start',{id:method,revision:item.revision,inputs,retry_of:previous?.id,
        request_id,background:true,external_checked:externalChecked,expected_workspace:workspace},project);
      if (result.cancelled || version !== generation) return;
      filters.delete(project);
      if (detail && !detail.publications.some(record=>record.id===result.id)) awaitingHistory.set(result.id,result);
      void refresh().catch(()=>{});
    } finally {
      if (preparations.get(key)===pending) preparations.delete(key);
      if (version===generation) render();
    }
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
      onOpenAgent:()=>run(()=>openConversation(record)),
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
        case 'publication-conversation': return openConversation(records().find(record=>record.id===id));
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
    if (visible && (!event.project_id || String(event.project_id) === selected) && !['output','chat'].includes(event.type)) {
      clearTimeout(refreshTimer);
      refreshTimer = setTimeout(()=>refresh().catch(()=>{}),150);
    }
    if (visible && chatRun && (!event.publication_id || event.publication_id===chatRun.id) &&
        (!event.id || event.id===chatRun.process_id || event.id===chatRun.id) && !chatTimer) {
      chatTimer=setTimeout(()=>{chatTimer=undefined;refreshConversation().catch(error=>feedback(error.message));},150);
    }
  });
  const polling = setInterval(()=>{if (visible) {refresh().catch(()=>{});refreshConversation().catch(()=>{});}},5000);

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
      preparations.clear();
      awaitingHistory.clear();
      select('');
      feedback();
      render();
    },
    destroy() {
      clearInterval(polling);
      clearTimeout(refreshTimer);
      clearTimeout(chatTimer);
      composer.destroy();
      unsubscribe?.();
      runDialog?.close();
    }
  };
}
