const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[char]);
const days = ['一', '二', '三', '四', '五', '六', '日'];
const statuses = {
  queued: '等待派发', dispatched: 'Chat 执行', followup_pending: '核验或续轮', resume_pending: '等待继续',
  completion_pending: '正在确认待办完成', completed: '已完成', interrupted: '已停止', waiting: '等待输入',
  blocked: '阻塞', skipped: '已跳过', failed: '失败', cancelled: '已取消',
  auto_pending: '等待交接 Auto', auto_running: '交由 Auto'
};
const reasons = { expired: '超过补跑时限', overlap: '上次运行尚未结束', superseded: '已有更近的触发时点' };
const timeText = (value, timeZone) => value == null ? '—' : new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone, hour12: false
}).format(value);
const planStatus = plan => !plan.enabled ? '已暂停' : plan.next_at == null ? '无后续运行' : '已启用';
const canStop = status => ['dispatched', 'followup_pending', 'resume_pending', 'waiting'].includes(status);
const canResume = status => ['interrupted', 'waiting', 'blocked'].includes(status);

export function createScheduledTasksPage({ root, command, openChat, getProjectIds = () => null }) {
  const list = root.querySelector('[data-plans]');
  const detail = root.querySelector('[data-plan-detail]');
  const create = root.querySelector('[data-new]');
  const message = root.querySelector('[data-message]');
  const dialog = root.querySelector('dialog');
  const form = dialog.querySelector('form');
  const fields = form.elements;
  let state = { projects: [], plans: [], runs: [] };
  let selected = '', editPlan = null, creationRequest = '', returnFocus;
  let refreshId = 0, timer, shown = false, busy = false;
  let scopeKey;
  const projectFor = id => state.projects.find(project => project.id === id);
  const inScope = id => getProjectIds()?.includes(String(id)) ?? true;
  const scopedPlans = () => state.plans.filter(plan => inScope(plan.definition.project_id));
  const availableProjects = () => state.projects.filter(project => project.workspace_id && inScope(project.id));
  const current = () => scopedPlans().find(plan => plan.id === selected);
  const runsFor = id => state.runs.filter(run => run.plan_id === id).sort((left, right) => right.scheduled_at - left.scheduled_at);

  async function refresh() {
    const id = ++refreshId;
    try {
      const next = await command('snapshot');
      if (id !== refreshId || !shown || busy) return;
      if (JSON.stringify(state) !== JSON.stringify(next)) {
        state = next;
        render();
      }
    } catch (error) {
      if (id !== refreshId || !shown) return;
      state = { projects: [], plans: [], runs: [] };
      render();
      message.textContent = error.message;
    }
  }

  function render() {
    create.disabled = !availableProjects().length;
    const plans = scopedPlans();
    if (!current()) selected = plans[0]?.id || '';
    const focus = document.activeElement;
    const focusKey = root.contains(focus) ? focus.dataset?.key : null;
    const definitionExpanded = Boolean(detail.querySelector('[data-plan-definition][open]'));
    const expandedRuns = new Set([...detail.querySelectorAll('[data-run] details[open]')].map(item => item.closest('[data-run]').dataset.run));
    list.innerHTML = plans.map(plan => {
      const recent = runsFor(plan.id)[0];
      const project = projectFor(plan.definition.project_id);
      return `<button type="button" class="scheduled-plan" aria-current="${plan.id === selected}" data-plan="${escape(plan.id)}" data-key="${escape(plan.id)}">
        <strong>${escape(plan.definition.name)}</strong>
        <span>${escape(project?.name)} · ${planStatus(plan)}</span>
        ${plan.next_at == null ? '' : `<span>下次 ${escape(timeText(plan.next_at, plan.definition.trigger.time_zone))} · ${escape(plan.definition.trigger.time_zone)}</span>`}
        ${recent ? `<small>最近 ${statuses[recent.status] || escape(recent.status)}</small>` : ''}
      </button>`;
    }).join('') || '<p>还没有定时计划。</p>';
    if (!availableProjects().length && getProjectIds()?.length !== 0) list.insertAdjacentHTML('beforeend', '<p>创建计划前，请为项目绑定本机工作区。</p>');

    const plan = current();
    detail.hidden = !plan;
    if (!plan) { detail.replaceChildren(); return; }
    const definition = plan.definition;
    const project = projectFor(definition.project_id);
    const trigger = definition.trigger;
    const recurrence = trigger.kind === 'once' ? trigger.date : trigger.weekdays.length === 7
      ? '每天' : trigger.weekdays.map(day => '周' + days[day - 1]).join('、');
    detail.innerHTML = `<header class="scheduled-heading"><div><h2>${escape(definition.name)}</h2>
      <p>${escape(project?.name)} · ${escape(project?.workspace_name || '工作区不可用')}</p></div>
      <div class="scheduled-actions"><button type="button" class="secondary-button" data-action="edit" data-key="edit">编辑</button>
      <button type="button" class="secondary-button" data-action="enable" data-key="enable">${plan.enabled ? '暂停计划' : '恢复计划'}</button></div>
      </header><p>${escape(recurrence)} · ${escape(trigger.time)} · ${escape(trigger.time_zone)}</p>
      <details data-plan-definition ${definitionExpanded ? 'open' : ''}><summary>任务说明</summary>${definitionMarkup(definition)}</details>
      <section aria-label="运行历史"><h3>运行历史</h3>${runsFor(plan.id).map(run => historyRow(run, expandedRuns.has(run.id))).join('') || '<p>尚未运行。</p>'}</section>`;
    if (focusKey) [...root.querySelectorAll('[data-key]')].find(node => node.dataset.key === focusKey)?.focus({ preventScroll: true });
  }

  function definitionMarkup(definition) {
    return `<dl class="scheduled-definition">
      <dt>任务内容</dt><dd>${escape(definition.content)}</dd><dt>预期产物</dt><dd>${escape(definition.output)}</dd>
      <dt>完成条件</dt><dd>${escape(definition.completion)}</dd>
      ${definition.instructions ? `<dt>执行说明</dt><dd>${escape(definition.instructions)}</dd>` : ''}
      ${definition.allow_auto ? '<dt>执行权限</dt><dd>允许在本计划运行中交给待办 Auto</dd>' : ''}</dl>`;
  }

  function historyRow(run, expanded) {
    const zone = run.definition.trigger.time_zone;
    const status = statuses[run.status] || escape(run.status);
    const reason = reasons[run.reason] || run.reason;
    const runId = escape(run.id);
    return `<article class="scheduled-run" data-run="${runId}"><div>
      <strong>${escape(timeText(run.scheduled_at, zone))} · ${escape(zone)}</strong>
      <span>${status}${run.task_id ? ` · 待办 #${escape(run.task_id)}` : ''}</span>
      ${run.triggered_at !== run.scheduled_at ? `<small>实际触发 ${escape(timeText(run.triggered_at, zone))}</small>` : ''}
      ${reason ? `<p>${escape(reason)}</p>` : ''}
      ${run.result?.summary ? `<p>${escape(run.result.summary)}</p>` : ''}
      <details ${expanded ? 'open' : ''}><summary>本次计划 · 版本 ${escape(run.plan_revision)}</summary>
        ${definitionMarkup(run.definition)}
        ${run.result?.evidence?.length ? `<p>结果证据</p><ul>${run.result.evidence.map(item => `<li>${escape(item)}</li>`).join('')}</ul>` : ''}
      </details></div>
      <div class="scheduled-actions">
        ${run.session_id ? `<button type="button" class="secondary-button" data-action="open-run" data-key="chat-${runId}">打开 Chat</button>` : ''}
        ${canStop(run.status) ? `<button type="button" class="secondary-button" data-action="stop" data-key="stop-${runId}">停止</button>` : ''}
        ${canResume(run.status) ? `<button type="button" class="secondary-button" data-action="resume" data-key="resume-${runId}">继续</button>` : ''}
      </div></article>`;
  }

  function updateFields() {
    const once = fields.kind.value === 'once';
    fields.date.closest('label').hidden = !once;
    fields.date.required = once;
    form.querySelector('fieldset').hidden = once;
    const project = projectFor(fields.project.value);
    form.querySelector('[data-workspace]').textContent = project?.workspace_name || '工作区不可用';
  }

  function openEditor(plan, opener) {
    returnFocus = opener;
    editPlan = plan;
    creationRequest = crypto.randomUUID();
    form.reset();
    const definition = plan?.definition;
    dialog.querySelector('h2').textContent = plan ? '编辑定时计划' : '新建定时计划';
    fields.project.replaceChildren(...availableProjects().map(project => {
      const option = document.createElement('option');
      option.value = project.id;
      option.textContent = project.name;
      return option;
    }));
    if (definition) fields.project.value = definition.project_id;
    fields.name.value = definition?.name || '';
    fields.kind.value = definition?.trigger.kind || 'once';
    fields.time.value = definition?.trigger.time || '09:00';
    fields.date.value = definition?.trigger.date || '';
    fields.zone.value = definition?.trigger.time_zone || Intl.DateTimeFormat().resolvedOptions().timeZone;
    for (const check of fields.weekday) check.checked = (definition?.trigger.weekdays || [1, 2, 3, 4, 5, 6, 7]).includes(Number(check.value));
    for (const name of ['content', 'output', 'completion', 'instructions']) fields[name].value = definition?.[name] || '';
    fields.allow_auto.checked = Boolean(definition?.allow_auto);
    form.querySelector('[data-form-error]').textContent = '';
    updateFields();
    dialog.showModal();
    fields.name.focus();
  }

  fields.project.addEventListener('change', updateFields);
  fields.kind.addEventListener('change', updateFields);
  dialog.addEventListener('close', () => (returnFocus?.isConnected ? returnFocus : create).focus());
  form.querySelector('[data-cancel]').onclick = () => dialog.close();
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (busy) return;
    const project = projectFor(fields.project.value);
    const trigger = {
      kind: fields.kind.value, time: fields.time.value, time_zone: fields.zone.value.trim(),
      ...(fields.kind.value === 'once' ? { date: fields.date.value } : {
        weekdays: [...fields.weekday].filter(day => day.checked).map(day => Number(day.value))
      })
    };
    const definition = {
      project_id: fields.project.value, workspace_id: project?.workspace_id,
      name: fields.name.value, trigger, content: fields.content.value, output: fields.output.value,
      completion: fields.completion.value, instructions: fields.instructions.value, allow_auto: fields.allow_auto.checked
    };
    busy = true;
    fields.save.disabled = true;
    try {
      if (editPlan) state = await command('edit', { definition, plan_id: editPlan.id, revision: editPlan.revision });
      else {
        const result = await command('create', { definition, request_id: creationRequest });
        selected = result.plan.id;
      }
      dialog.close();
      message.textContent = '计划已保存。';
      if (editPlan) render();
      busy = false;
      await refresh();
    } catch (error) { form.querySelector('[data-form-error]').textContent = error.message; }
    finally { fields.save.disabled = false; busy = false; }
  });

  create.onclick = () => openEditor(null, create);
  list.addEventListener('click', event => {
    const button = event.target.closest('[data-plan]');
    if (button) {
      detail.querySelector('details')?.removeAttribute('open');
      selected = button.dataset.plan;
      render();
    }
  });
  detail.addEventListener('click', async event => {
    const button = event.target.closest('[data-action]');
    if (!button || busy) return;
    const action = button.dataset.action;
    const plan = current();
    const run = button.closest('[data-run]')?.dataset.run;
    if (action === 'edit') { openEditor(plan, button); return; }
    busy = true;
    button.disabled = true;
    message.textContent = '';
    try {
      if (action === 'open-run') await openChat(await command('open-run', { run_id: run }));
      else {
        state = action === 'enable'
          ? await command('enable', { plan_id: plan.id, revision: plan.revision, enabled: !plan.enabled })
          : await command('control-run', { run_id: run, operation: action });
        render();
      }
    } catch (error) { message.textContent = error.message; }
    finally { button.disabled = false; busy = false; }
  });

  return {
    show(active, nextScopeKey) {
      if (active === shown && (!active || nextScopeKey === scopeKey)) return;
      scopeKey = nextScopeKey;
      shown = active;
      clearInterval(timer);
      if (dialog.open) dialog.close();
      if (active) { render(); void refresh(); timer = setInterval(refresh, 5000); }
    },
    async open(planId, snapshot) {
      const id = ++refreshId;
      const next = snapshot ?? await command('snapshot');
      if (id !== refreshId || !shown) return;
      if (!next.plans.some(plan => plan.id === planId && inScope(plan.definition.project_id))) throw new Error('该计划不可访问。');
      state = next;
      selected = planId;
      render();
    },
    clear() {
      ++refreshId;
      state = { projects: [], plans: [], runs: [] };
      if (dialog.open) dialog.close();
      render();
      if (shown) void refresh();
    }
  };
}
