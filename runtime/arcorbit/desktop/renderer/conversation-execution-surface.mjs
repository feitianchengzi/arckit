import { conversationExecutionRows } from './conversation-executions.mjs';

export function createConversationExecutionSurface({
  document, storage, loadChat, getIdentity, getRuntime, getDecisions, onSnapshot, openChat, runAction, escapeHtml
}) {
  const menu = document.getElementById('globalRuntimeMenu');
  const summary = document.getElementById('globalRuntimeSummary');
  const statusSummary = document.getElementById('globalControlsSummary');
  const overviewTab = document.getElementById('runtimeOverviewTab');
  const executionTab = document.getElementById('conversationExecutionsTab');
  const tabs = [overviewTab, executionTab];
  const list = document.getElementById('conversationExecutionsList');
  const badges = [...document.querySelectorAll('[data-conversation-execution-count]')];
  const view = document.defaultView;
  let identity = '';
  let generation = 0;
  let preferences = {};
  let chat = null;
  let failed = false;
  let timer = null;
  let pending = false;
  let refreshing = false;
  let rendered = '';
  let rowsByKey = new Map();
  const storageKey = () => `arcorbit:conversation-executions:${identity}`;

  function activate(tab) {
    for (const item of tabs) {
      const active = item === tab;
      item.tabIndex = active ? 0 : -1;
      item.setAttribute('aria-selected', String(active));
      document.getElementById(item.getAttribute('aria-controls')).hidden = !active;
    }
  }

  function updatePreference(row, field, turns) {
    preferences[row.rowKey] ||= {};
    const target = preferences[row.rowKey][field] ||= {};
    for (const turn of turns) target[turn.source] = turn.key;
    try { storage.setItem(storageKey(), JSON.stringify(preferences)); } catch {}
  }

  function render({ focusRow = false } = {}) {
    const current = getIdentity();
    if (identity !== current) {
      identity = current;
      generation++;
      chat = null;
      failed = false;
      try { preferences = JSON.parse(storage.getItem(storageKey()) || '{}') || {}; } catch { preferences = {}; }
      if (current) scheduleRefresh();
    }
    const rows = identity && chat ? conversationExecutionRows({
      sessions: chat.sessions, projects: chat.projects, runtime: getRuntime() || {},
      decisions: getDecisions(), preferences,
    }) : [];
    onSnapshot?.(chat, getRuntime(), getDecisions());
    rowsByKey = new Map(rows.map(row => [row.rowKey, row]));
    const attention = rows.filter(row => row.needsAction).length;
    const unread = rows.filter(row => row.resultKeys.length).length;
    const count = rows.filter(row => row.needsAction || row.resultKeys.length).length;
    const badgeLabel = [attention && `${attention} 项待处理`, unread && `${unread} 条结果待查看`].filter(Boolean).join('，');
    for (const badge of badges) {
      badge.hidden = !count;
      badge.textContent = count > 99 ? '99+' : count || '';
      badge.title = badgeLabel;
    }
    summary.setAttribute('aria-label', [summary.querySelector('span').textContent, badgeLabel].filter(Boolean).join('，'));
    statusSummary.setAttribute('aria-label', ['同步状态与全局操作', badgeLabel].filter(Boolean).join('，'));
    executionTab.setAttribute('aria-label', ['会话执行', badgeLabel].filter(Boolean).join('，'));

    const groups = new Map();
    for (const row of rows) {
      if (!groups.has(row.projectId)) groups.set(row.projectId, []);
      groups.get(row.projectId).push(row);
    }
    const notice = failed ? '<p class="runtime-executions-empty">会话执行状态读取失败。<button type="button" data-execution-retry>重试</button></p>' : '';
    const markup = notice + [...groups.values()].map(group => `
      <section class="runtime-execution-group">
        <h3 title="${escapeHtml(group[0].project)}">${escapeHtml(group[0].project)}</h3>
        ${group.map(row => {
          const statuses = row.statuses.map(({ key, label }) => `<span class="chat-session-status ${key}">${label}</span>`).join('');
          const title = escapeHtml(row.title);
          const rowKey = escapeHtml(row.rowKey);
          const label = escapeHtml([row.project, row.title, ...row.statuses.map(status => status.label)].join(' · '));
          return `<div class="runtime-execution-row" data-execution-key="${rowKey}">
            <button type="button" class="runtime-execution-open" data-execution-open aria-label="${label}" title="${title}">
              <strong>${title}</strong><span class="runtime-execution-statuses">${statuses}</span>
            </button>
            <details data-execution-more>
              <summary aria-label="${title}的更多操作">⋯</summary>
              <button type="button" class="secondary-button" data-execution-remove>从跟踪列表移除</button>
            </details>
          </div>`;
        }).join('')}
      </section>`).join('') || '<p class="runtime-executions-empty">还没有触发执行的会话。</p>';
    const content = !chat && !failed && identity ? '<p class="runtime-executions-empty" role="status">正在读取会话执行…</p>' : markup;
    if (content === rendered) return;
    const scroll = list.scrollTop;
    const focused = document.activeElement;
    const focusedKey = focused?.closest('[data-execution-key]')?.dataset.executionKey;
    const focusedAction = focused?.matches('[data-execution-remove]') ? '[data-execution-remove]'
      : focused?.matches('[data-execution-more] summary') ? '[data-execution-more] summary' : '[data-execution-open]';
    const openKey = list.querySelector('[data-execution-more][open]')?.closest('[data-execution-key]').dataset.executionKey;
    list.innerHTML = content;
    rendered = content;
    const rowElements = [...list.querySelectorAll('[data-execution-key]')];
    const openMenu = rowElements.find(row => row.dataset.executionKey === openKey)?.querySelector('[data-execution-more]');
    if (openMenu) openMenu.open = true;
    if (focusedKey || focusRow) {
      const sameRow = rowElements.find(row => row.dataset.executionKey === focusedKey);
      const target = sameRow?.querySelector(focusedAction) || list.querySelector('[data-execution-open],[data-execution-retry]') || executionTab;
      target.focus({ preventScroll: true });
    }
    list.scrollTop = scroll;
  }

  function scheduleRefresh() {
    if (!getIdentity()) return;
    pending = true;
    if (timer !== null || refreshing) return;
    timer = view.setTimeout(async () => {
      timer = null;
      refreshing = true;
      try {
        while (pending) {
          pending = false;
          const sampledIdentity = getIdentity();
          const sampledGeneration = generation;
          try {
            const snapshot = await loadChat();
            if (sampledIdentity === getIdentity() && sampledGeneration === generation) {
              chat = snapshot;
              failed = false;
            }
          } catch {
            if (sampledIdentity === getIdentity() && sampledGeneration === generation) failed = true;
          }
          render();
        }
      } finally {
        refreshing = false;
      }
    }, 35);
  }

  for (const tab of tabs) {
    tab.addEventListener('click', () => activate(tab));
    tab.addEventListener('keydown', event => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const next = event.key === 'Home' ? overviewTab : event.key === 'End' ? executionTab : tabs.find(item => item !== tab);
      activate(next);
      next.focus();
    });
  }
  menu.addEventListener('toggle', () => {
    if (menu.open) scheduleRefresh();
    else for (const item of list.querySelectorAll('[data-execution-more][open]')) item.open = false;
  });
  menu.addEventListener('click', event => {
    for (const item of list.querySelectorAll('[data-execution-more][open]')) {
      if (!item.contains(event.target)) item.open = false;
    }
  });
  list.addEventListener('click', event => {
    if (event.target.closest('[data-execution-retry]')) return scheduleRefresh();
    const row = rowsByKey.get(event.target.closest('[data-execution-key]')?.dataset.executionKey);
    if (!row || identity !== getIdentity()) return;
    if (event.target.closest('[data-execution-remove]')) {
      updatePreference(row, 'removed', row.turns);
      render({ focusRow: true });
    } else if (event.target.closest('[data-execution-open]')) {
      const openedIdentity = identity;
      void runAction(async () => {
        if (!await openChat(row.sessionId, row.projectId) || openedIdentity !== getIdentity()) return;
        if (row.resultKeys.length) updatePreference(row, 'viewed', row.resultKeys);
        menu.open = false;
        render();
      });
    }
  });

  function markViewed(sessionId) {
    if (identity !== getIdentity()) return;
    const row = [...rowsByKey.values()].find(row => row.sessionId === sessionId);
    if (!row?.resultKeys.length) return;
    updatePreference(row, 'viewed', row.resultKeys);
    render();
  }

  return { render, scheduleRefresh, markViewed };
}
