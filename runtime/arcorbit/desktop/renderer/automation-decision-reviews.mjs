export function createAutomationDecisionReviews({ root, api, getScope, openChat }) {
  const list = root.querySelector('[data-decision-list]');
  const message = root.querySelector('[data-decision-status]');
  const refreshButton = root.querySelector('[data-decision-refresh]');
  const heading = root.querySelector('h2');
  const rows = new Map();
  const requests = new Map();
  let scopeKey = '';
  let generation = 0;
  let readVersion = 0;
  let loading = false;
  let stale = false;
  let loadError = '';
  let notice = '';

  function renderStatus() {
    refreshButton.disabled = loading;
    message.textContent = loadError || notice || (loading && !rows.size ? '正在读取 Auto 决策…'
      : !rows.size ? '当前范围没有待复核的 Auto 决策。' : '');
    message.hidden = !message.textContent;
    for (const row of rows.values()) {
      row.confirm.disabled = stale || row.busy;
      row.open.disabled = row.busy;
    }
  }

  function renderRow(record) {
    const node = root.ownerDocument.createElement('article');
    node.className = 'compact-row automation-decision-row';
    node.innerHTML = `<div><p data-task></p><h3 data-reason></h3><p data-selection></p></div>
      <div class="row-actions"><button type="button" data-confirm>确认当前选择</button>
      <button type="button" data-open>打开 Chat</button></div>`;
    const { project_name, task_title, reason, selected_label } = record;
    node.querySelector('[data-task]').textContent = `${project_name} · ${task_title}`;
    node.querySelector('[data-reason]').textContent = reason;
    node.querySelector('[data-selection]').textContent = `当前选择：${selected_label || '尚未选择'}`;
    const confirm = node.querySelector('[data-confirm]');
    const open = node.querySelector('[data-open]');
    confirm.hidden = !selected_label;
    const row = { record, node, confirm, open, busy: false };
    confirm.addEventListener('click', () => act(row, true));
    open.addEventListener('click', () => act(row, false));
    return row;
  }

  function renderRecords(records) {
    const focused = root.ownerDocument.activeElement;
    let focusReplacement;
    const ids = new Set(records.map(record => record.id));
    for (const [id, row] of rows) {
      if (ids.has(id)) continue;
      if (row.node.contains(focused)) focusReplacement = heading;
      row.node.remove();
      rows.delete(id);
      requests.delete(id);
    }
    let previous = null;
    for (const record of records) {
      const existing = rows.get(record.id);
      const row = existing && (existing.busy || (existing.record.revision === record.revision
        && existing.record.project_name === record.project_name && existing.record.task_title === record.task_title))
        ? existing : renderRow(record);
      if (row !== existing && existing) {
        if (existing.node.contains(focused)) focusReplacement = focused === existing.confirm && !row.confirm.hidden ? row.confirm : row.open;
        existing.node.replaceWith(row.node);
      }
      if ((previous ? previous.nextElementSibling : list.firstElementChild) !== row.node) {
        list.insertBefore(row.node, previous ? previous.nextElementSibling : list.firstElementChild);
      }
      rows.set(record.id, row);
      previous = row.node;
    }
    renderStatus();
    if (!focusReplacement && list.contains(focused) && focused !== root.ownerDocument.activeElement) focusReplacement = focused;
    focusReplacement?.focus({ preventScroll: true });
  }

  function isCurrent(version) {
    return version === generation && Boolean(scopeKey) && getScope()?.key === scopeKey;
  }

  async function refresh() {
    if (!scopeKey || getScope()?.key !== scopeKey) return;
    const version = generation;
    const request = ++readVersion;
    loading = true;
    renderStatus();
    try {
      const records = await api.automationDecisionReviews(getScope().projectIds);
      if (!isCurrent(version) || request !== readVersion) return;
      loading = false;
      stale = false;
      loadError = '';
      renderRecords(records);
    } catch (error) {
      if (!isCurrent(version) || request !== readVersion) return;
      loading = false;
      stale = true;
      loadError = `读取决策失败。${error.message}`;
      renderStatus();
    }
  }

  async function act(row, confirm) {
    const version = generation;
    if (!isCurrent(version) || row.busy || (confirm && (stale || !row.record.selected_label))) return;
    const { id, revision, task_id, project_id } = row.record;
    const button = confirm ? row.confirm : row.open;
    row.busy = true;
    loadError = '';
    notice = confirm ? '正在确认当前选择…' : '正在打开 Chat…';
    renderStatus();
    try {
      if (!confirm) {
        await openChat({ id: task_id, project_id }, () => isCurrent(version));
        return;
      }
      if (requests.get(id)?.revision !== revision) requests.set(id, { revision, id: crypto.randomUUID() });
      await api.projectWorkbenchCommand('decision.feedback', {
        task_id, request_id: requests.get(id).id,
        input: { decision_id: id, expected_revision: revision, input: { kind: 'accept' } }
      });
      if (!isCurrent(version)) return;
      notice = '已确认当前选择。';
      const next = row.node.nextElementSibling?.querySelector('[data-open]');
      const moveFocus = [button, root.ownerDocument.body].includes(root.ownerDocument.activeElement);
      row.node.remove();
      rows.delete(id);
      requests.delete(id);
      if (moveFocus) (next || heading).focus({ preventScroll: true });
      void refresh();
    } catch (error) {
      if (!isCurrent(version)) return;
      if (confirm) stale = true;
      notice = confirm ? `确认失败，请刷新并核对当前选择。${error.message}` : `打开 Chat 失败。${error.message}`;
      if (root.ownerDocument.activeElement === root.ownerDocument.body) {
        (confirm ? refreshButton : heading).focus({ preventScroll: true });
      }
    } finally {
      row.busy = false;
      if (isCurrent(version)) renderStatus();
    }
  }

  refreshButton.addEventListener('click', () => { notice = ''; void refresh(); });
  return {
    update() {
      const key = getScope()?.key || '';
      root.hidden = !key;
      if (key === scopeKey) return;
      scopeKey = key;
      generation++;
      loading = stale = false;
      notice = loadError = '';
      rows.clear();
      requests.clear();
      list.replaceChildren();
      if (key) void refresh();
    },
    refresh
  };
}
