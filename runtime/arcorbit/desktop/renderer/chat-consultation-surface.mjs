import { renderRestrictedMarkdown } from './restricted-markdown.mjs';

const text = value => String(value ?? '');

export function consultationLabel(request) {
  if (request.closed_at) return '已结束';
  return text(request.waiting_for_id) === text(request.viewer_id) ? '待我处理' : '等待同事';
}

export function createChatConsultationSurface({ api, pane, onAttention=()=>{}, onListChange=()=>{}, getSession, getAccount, openChat, openTask, performAction }) {
  if (!api.chatConsultationsList) return null;
  const dialog = document.createElement('dialog');
  dialog.className = 'chat-consultation-dialog';
  dialog.setAttribute('aria-label', '同事协同');
  dialog.innerHTML = '<div class="chat-consultation-heading"><h2>协同</h2><form method="dialog"><button class="secondary-button">关闭</button></form></div>';
  document.body.append(dialog);
  const body = document.createElement('div');
  body.className = 'chat-consultation-content';
  pane.append(body);
  const mounts = new Map();
  let rows = [];
  let account = '';
  let selected = '';
  let listError = '';
  let refreshPromise = null;
  let refreshAgain = false;
  let detailGeneration = 0;
  let detailResult = null;
  let snapshotGeneration = 0;
  let pendingUpdates = null;
  let lastRefresh = 0;
  let opener;
  let inlineSession = '';
  const sessionKey = () => {
    const session=getSession();
    return JSON.stringify([session?.id,session?.task_id,session?.remote_project_id]);
  };

  function element(tag, content, className) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    node.textContent = content;
    return node;
  }

  function button(label, action, className = 'secondary-button') {
    const node = element('button', label, className);
    node.type = 'button';
    node.addEventListener('click', action);
    return node;
  }

  const label = request => `${request.subject} · ${consultationLabel(request)}${request.unread ? ' · 未读' : ''}`;
  const detailButton = request => button(label(request), event => showExternal(request.id, event.currentTarget));

  function paintLinks() {
    onAttention(rows.filter(item => item.unread || (!item.closed_at && item.waiting_for_id != null && text(item.waiting_for_id) === text(item.viewer_id))).length);
    for (const [target, task] of mounts) {
      if (!target.isConnected) {
        mounts.delete(target);
        continue;
      }
      const requests = rows.filter(item => item.related_task_available && text(item.related_task_id) === text(task.id) &&
        text(item.project_id) === text(task.project_id));
      target.hidden = requests.length === 0;
      const targetKey = JSON.stringify(requests.map(item => [item.id, label(item)]));
      if (target.dataset.key !== targetKey) {
        target.dataset.key = targetKey;
        target.replaceChildren(element('h3', '同事协同'), ...requests.map(detailButton));
      }
    }
  }

  function paintList() {
    if (!account) {
      body.replaceChildren(element('p', '登录并连接任务源后可查看协同。', 'empty-state'));
      return;
    }
    const session = getSession();
    const current = session ? rows.filter(item => item.local_session_id === session.id ||
      (session.task_id && item.related_task_available && text(item.related_task_id) === text(session.task_id) &&
        text(item.project_id) === text(session.remote_project_id))) : [];
    const related = new Set(current.map(item => item.id));
    const remaining = rows.filter(item => !related.has(item.id));
    const sections = [
      ...(session ? [['当前会话', current]] : []),
      ['收到', remaining.filter(item => item.expert_id === item.viewer_id)],
      ['发出', remaining.filter(item => item.requester_id === item.viewer_id)],
    ];
    body.replaceChildren();
    if (listError) body.append(element('p', listError, 'chat-error'), button('重试', () => void refresh()));
    for (const [heading, items] of sections) {
      const section = element('section', '', 'chat-consultation-list');
      section.append(element('h3', heading));
      if (!items.length) section.append(element('p', '暂无请求'));
      for (const item of items) {
        const other = item.requester_id === item.viewer_id ? item.expert_name : item.requester_name;
        const node = button(label(item), () => select(item.id));
        node.title = other || '';
        section.append(node);
      }
      body.append(section);
    }
  }

  function backButton() {
    return button('返回列表', () => { ++detailGeneration; selected = ''; detailResult = null; paintList(); });
  }

  function paintDetail() {
    const { consultation, messages } = detailResult;
    const summary = rows.find(item => text(item.id) === selected);
    const request = summary && compareSummary(summary, consultation) >= 0 ? summary : consultation;
    const section = element('section', '', 'chat-consultation-detail');
    section.append(element('h3', request.subject));
    const other = request.requester_id === request.viewer_id ? request.expert_name : request.requester_name;
    section.append(element('p', [other, consultationLabel(request), request.unread && '未读'].filter(Boolean).join(' · ')));
    const actions = element('div', '', 'chat-consultation-actions');
    actions.append(button('打开本地 Chat', () => performAction(async () => {
      await openChat(request.id);
      if (dialog.open) dialog.close();
    })));
    if (request.related_task_available) {
      actions.append(button(`打开待办 #${request.related_task_id}`, () => performAction(async () => {
        await openTask({ id: request.related_task_id, project_id: request.project_id });
        if (dialog.open) dialog.close();
      })));
    } else if (request.related_task_id) {
      actions.append(element('span', '关联待办不可用'));
    }
    if (request.message_sequence > consultation.message_sequence) {
      actions.append(button('读取最新往来', () => void select(request.id)));
    } else if (request.unread) {
      actions.append(button('标为已读', () => void select(request.id)));
    }
    section.append(actions);
    const timeline = element('ol', '', 'chat-consultation-timeline');
    for (const message of messages) {
      const item = document.createElement('li');
      const time = new Date(message.created_at).toLocaleString();
      item.append(element('strong', message.author_name), element('small', time));
      const markdown = document.createElement('div');
      markdown.innerHTML = renderRestrictedMarkdown(message.content);
      item.append(markdown);
      timeline.append(item);
    }
    section.append(timeline);
    body.replaceChildren(...(dialog.open ? [backButton()] : []), section);
  }

  async function select(id) {
    const generation = ++detailGeneration;
    selected = text(id);
    detailResult = null;
    body.replaceChildren(element('p', '正在读取协同…'));
    try {
      const result = await api.chatConsultationsDetail({ id: selected, mark_read: true });
      if (generation !== detailGeneration) return;
      const current = rows.find(item => text(item.id) === selected);
      commitRows(mergeSummaries(rows, [{ ...current, ...result.consultation }], { preferIncomingOnTie: true }));
      detailResult = result;
      paintDetail();
    } catch (error) {
      if (generation !== detailGeneration) return;
      body.replaceChildren(element('p', error.message, 'chat-error'), button('重试', () => void select(id)));
    }
  }

  function showExternal(id, trigger) {
    opener = trigger;
    dialog.append(body);
    if (!dialog.open) dialog.showModal();
    void select(id);
  }

  function commitRows(next) {
    const previous = rows.find(item => text(item.id) === selected);
    rows = next;
    listError = '';
    paintLinks();
    onListChange();
    if (!selected) paintList();
    else if (detailResult && JSON.stringify(previous) !== JSON.stringify(rows.find(item => text(item.id) === selected))) paintDetail();
  }

  function replaceSnapshot(next) {
    ++snapshotGeneration;
    const current = new Map(rows.map(item => [text(item.id), item]));
    commitRows(next.map(item => {
      const previous = current.get(text(item.id));
      return previous && compareSummary(previous, item) > 0 ? previous : item;
    }));
    if (selected && !rows.some(item => text(item.id) === selected)) {
      ++detailGeneration;
      selected = '';
      detailResult = null;
      paintList();
    }
  }

  function receive({ scope, requests, snapshot } = {}) {
    render();
    if (!account || (scope && scope !== account)) return;
    if (snapshot) { replaceSnapshot(snapshot); return; }
    if (!requests) { void refresh(); return; }
    const next = mergeSummaries(rows, requests);
    if (pendingUpdates) pendingUpdates.push(...requests);
    commitRows(next);
  }

  function refresh() {
    refreshAgain = true;
    if (refreshPromise) return refreshPromise;
    refreshPromise = (async () => {
      while (refreshAgain) {
        refreshAgain = false;
        lastRefresh = Date.now();
        const startedFor = account;
        if (!startedFor) continue;
        const generation = snapshotGeneration;
        const updates = [];
        pendingUpdates = updates;
        try {
          const next = await api.chatConsultationsList();
          if (generation !== snapshotGeneration) continue;
          replaceSnapshot(mergeSummaries(next, updates));
        } catch (error) {
          if (generation !== snapshotGeneration) continue;
          listError = error.message;
          onListChange();
          if (!selected) paintList();
        } finally {
          pendingUpdates = null;
        }
      }
    })().finally(() => { refreshPromise = null; if (refreshAgain) void refresh(); });
    return refreshPromise;
  }

  function render() {
    const current = getAccount();
    const sessionId = sessionKey();
    if (account !== current) {
      account = current;
      ++snapshotGeneration;
      ++detailGeneration;
      rows = [];
      onListChange();
      detailResult = null;
      selected = '';
      listError = '';
      if (dialog.open) dialog.close();
      if (account) void refresh();
      if (!dialog.open) paintList();
    }
    if (!dialog.open && (inlineSession !== sessionId || !body.childElementCount)) {
      inlineSession = sessionId;
      ++detailGeneration;
      selected = '';
      detailResult = null;
      paintList();
    }
    paintLinks();
  }

  dialog.addEventListener('close', () => {
    ++detailGeneration;
    selected = '';
    detailResult = null;
    pane.append(body);
    inlineSession = sessionKey();
    paintList();
    if (opener?.isConnected) opener.focus();
  });
  window.addEventListener('focus', () => { if (account && Date.now() - lastRefresh > 10_000) void refresh(); });
  window.setInterval(() => { if (account && !document.hidden && Date.now() - lastRefresh > 55_000) void refresh(); }, 60_000);
  return {
    render,
    refresh,
    receive,
    error: () => listError,
    openDocument: id => select(id),
    requests: () => account === getAccount() ? rows : [],
    mountTaskLinks(target, task) {
      if (!target) return;
      mounts.set(target, task);
      paintLinks();
    },
  };
}

function compareSummary(first, second) {
  return Number(first.revision || 0) - Number(second.revision || 0) ||
    Number(first.read_sequence || 0) - Number(second.read_sequence || 0);
}

function mergeSummaries(rows, updates, { preferIncomingOnTie = false } = {}) {
  const byId = new Map(rows.map(item => [text(item.id), item]));
  for (const next of updates) {
    const key = text(next.id);
    const previous = byId.get(key);
    const ordering = previous ? compareSummary(next, previous) : 1;
    if (ordering > 0 || (ordering === 0 && preferIncomingOnTie)) byId.set(key, next);
  }
  return [...byId.values()].sort((a, b) => b.id - a.id);
}
