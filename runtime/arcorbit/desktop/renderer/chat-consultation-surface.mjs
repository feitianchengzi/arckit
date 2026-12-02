import { renderRestrictedMarkdown } from './restricted-markdown.mjs';

const text = value => String(value ?? '');

export function consultationLabel(request) {
  if (request.closed_at) return '已结束';
  return text(request.waiting_for_id) === text(request.viewer_id) ? '待我处理' : '等待同事';
}

export function createChatConsultationSurface({ api, getSession, getAccount, openChat, openTask, performAction }) {
  if (!api.chatConsultationsList) return null;
  const header = document.querySelector('.chat-header');
  const entry = document.createElement('button');
  entry.className = 'secondary-button chat-consultation-entry';
  entry.type = 'button';
  const linked = document.createElement('div');
  linked.className = 'chat-consultation-linked';
  header.querySelector('.chat-header-actions').prepend(entry);
  header.after(linked);

  const dialog = document.createElement('dialog');
  dialog.className = 'chat-consultation-dialog';
  dialog.setAttribute('aria-label', '同事协同');
  dialog.innerHTML = '<div class="chat-consultation-heading"><h2>协同</h2><form method="dialog"><button class="secondary-button">关闭</button></form></div><div class="chat-consultation-content"></div>';
  document.body.append(dialog);
  const body = dialog.querySelector('.chat-consultation-content');
  const mounts = new Map();
  let rows = [];
  let account = '';
  let selected = '';
  let listError = '';
  let refreshPromise = null;
  let refreshAgain = false;
  let detailGeneration = 0;
  let lastRefresh = 0;
  let opener;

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
  const detailButton = request => button(label(request), event => show(request.id, event.currentTarget));

  function paintLinks() {
    const unread = rows.filter(item => item.unread).length;
    entry.textContent = unread ? `协同 · ${unread} 未读` : '协同';
    entry.hidden = !account;
    const session = getSession();
    const current = session ? rows.filter(item => item.local_session_id === session.id) : [];
    linked.hidden = current.length === 0;
    const linkedKey = JSON.stringify(current.map(item => [item.id, label(item)]));
    if (linked.dataset.key !== linkedKey) {
      linked.dataset.key = linkedKey;
      linked.replaceChildren(...current.map(detailButton));
    }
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
    const sections = [
      ['收到', rows.filter(item => item.expert_id === item.viewer_id)],
      ['发出', rows.filter(item => item.requester_id === item.viewer_id)],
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

  async function select(id, markRead = true) {
    const generation = ++detailGeneration;
    selected = text(id);
    const back = button('返回列表', () => { ++detailGeneration; selected = ''; paintList(); });
    if (markRead) body.replaceChildren(back, element('p', '正在读取协同…'));
    try {
      const { consultation: request, messages } = await api.chatConsultationsDetail({ id: selected, mark_read: markRead });
      if (generation !== detailGeneration || !dialog.open) return;
      const section = element('section', '', 'chat-consultation-detail');
      section.append(element('h3', request.subject));
      const other = request.requester_id === request.viewer_id ? request.expert_name : request.requester_name;
      section.append(element('p', [other, consultationLabel(request), request.unread && '未读'].filter(Boolean).join(' · ')));
      const actions = element('div', '', 'chat-consultation-actions');
      actions.append(button('打开本地 Chat', () => performAction(async () => {
        await openChat(request.id);
        dialog.close();
      })));
      if (request.related_task_available) {
        actions.append(button(`打开待办 #${request.related_task_id}`, () => performAction(async () => {
          await openTask({ id: request.related_task_id, project_id: request.project_id });
          dialog.close();
        })));
      } else if (request.related_task_id) {
        actions.append(element('span', '关联待办不可用'));
      }
      if (request.unread) actions.append(button('标为已读', () => void select(request.id)));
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
      body.replaceChildren(back, section);
    } catch (error) {
      if (generation !== detailGeneration || !dialog.open) return;
      body.replaceChildren(back, element('p', error.message, 'chat-error'), button('重试', () => void select(id)));
    }
  }

  function show(id, trigger = entry) {
    opener = trigger;
    if (!dialog.open) dialog.showModal();
    if (id) void select(id);
    else { selected = ''; paintList(); }
    void refresh();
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
        try {
          const next = await api.chatConsultationsList();
          if (startedFor !== account) continue;
          const before = rows.find(item => text(item.id) === selected);
          const after = next.find(item => text(item.id) === selected);
          rows = next;
          listError = '';
          paintLinks();
          if (dialog.open && !selected) paintList();
          else if (dialog.open && before && JSON.stringify(before) !== JSON.stringify(after)) void select(selected, false);
        } catch (error) {
          if (startedFor !== account) continue;
          listError = error.message;
          if (dialog.open && !selected) paintList();
        }
      }
    })().finally(() => { refreshPromise = null; if (refreshAgain) void refresh(); });
    return refreshPromise;
  }

  function render() {
    const current = getAccount();
    if (account !== current) {
      account = current;
      rows = [];
      listError = '';
      if (dialog.open) dialog.close();
      if (account) void refresh();
    }
    paintLinks();
  }

  entry.addEventListener('click', () => show(null));
  dialog.addEventListener('close', () => { ++detailGeneration; selected = ''; if (opener?.isConnected) opener.focus(); });
  window.addEventListener('focus', () => { if (account && Date.now() - lastRefresh > 10_000) void refresh(); });
  window.setInterval(() => { if (account && !document.hidden && Date.now() - lastRefresh > 55_000) void refresh(); }, 60_000);
  return {
    render,
    refresh,
    mountTaskLinks(target, task) {
      if (!target) return;
      mounts.set(target, task);
      paintLinks();
    },
  };
}
